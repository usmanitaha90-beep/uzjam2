use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SmoothingMode {
    None,
    Oct24,
    Oct12,
    Oct6,
    Oct3,
}

impl SmoothingMode {
    pub fn octave_fraction(self) -> Option<f64> {
        match self {
            Self::None => None,
            Self::Oct24 => Some(1.0 / 24.0),
            Self::Oct12 => Some(1.0 / 12.0),
            Self::Oct6 => Some(1.0 / 6.0),
            Self::Oct3 => Some(1.0 / 3.0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CurvePoint {
    pub frequency_hz: f64,
    pub db: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeasurementDataset {
    pub source_label: String,
    pub imported_at_utc: String,
    pub rig: Option<String>,
    pub points: Vec<CurvePoint>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetCurve {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub source: String,
    pub is_custom: bool,
    pub points: Vec<CurvePoint>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadphoneModel {
    pub id: String,
    pub brand: String,
    pub model: String,
    pub form_factor: String,
    pub driver_type: String,
    pub impedance_ohms: Option<u32>,
    pub notes: String,
    /// Explicitly stores user-imported measurement data; never fabricated.
    pub measurement: Option<MeasurementDataset>,
    /// Associated Windows output device ID for automatic profile recall.
    pub linked_output_device_id: Option<String>,
    /// Active target curve ID (e.g. "harman-oe-2018").
    pub preferred_target_id: String,
    /// IDs of listening presets associated with this headphone (reference, bass, gaming, vocal, etc.).
    pub preset_ids: Vec<String>,
    pub active_preset_id: Option<String>,
}

/// Applies logarithmic fractional-octave Gaussian/triangular smoothing to a frequency-response curve.
pub fn smooth_curve(points: &[CurvePoint], mode: SmoothingMode) -> Vec<CurvePoint> {
    let Some(frac) = mode.octave_fraction() else {
        return points.to_vec();
    };
    if points.len() < 3 {
        return points.to_vec();
    }
    let half_oct = frac * 0.5;
    let logs: Vec<f64> = points
        .iter()
        .map(|p| p.frequency_hz.max(1.0).log2())
        .collect();

    points
        .iter()
        .enumerate()
        .map(|(i, pt)| {
            let center = logs[i];
            let mut weight_sum = 0.0_f64;
            let mut val_sum = 0.0_f64;
            for (j, other) in points.iter().enumerate() {
                let dist = (logs[j] - center).abs();
                if dist <= half_oct * 2.0 {
                    // Smooth Hann-like weighting over fractional octave window
                    let norm = dist / (half_oct * 2.0);
                    let w = 0.5 * (1.0 + (std::f64::consts::PI * norm).cos());
                    weight_sum += w;
                    val_sum += other.db * w;
                }
            }
            CurvePoint {
                frequency_hz: pt.frequency_hz,
                db: if weight_sum > 0.0 {
                    val_sum / weight_sum
                } else {
                    pt.db
                },
            }
        })
        .collect()
}

/// Interpolates a curve (log-frequency linear interpolation) at an arbitrary frequency.
pub fn interpolate_curve_db(points: &[CurvePoint], frequency_hz: f64) -> Option<f64> {
    if points.is_empty() || !frequency_hz.is_finite() || frequency_hz <= 0.0 {
        return None;
    }
    if frequency_hz <= points[0].frequency_hz {
        return Some(points[0].db);
    }
    let last = points.len() - 1;
    if frequency_hz >= points[last].frequency_hz {
        return Some(points[last].db);
    }
    let target_log = frequency_hz.log10();
    let idx = points.partition_point(|p| p.frequency_hz < frequency_hz);
    let p0 = points[idx.saturating_sub(1)];
    let p1 = points[idx.min(last)];
    let l0 = p0.frequency_hz.max(1.0).log10();
    let l1 = p1.frequency_hz.max(1.0).log10();
    if (l1 - l0).abs() < 1e-12 {
        return Some(p0.db);
    }
    let t = ((target_log - l0) / (l1 - l0)).clamp(0.0, 1.0);
    Some(p0.db + (p1.db - p0.db) * t)
}

/// Parses frequency response CSV/TXT measurement files (AutoEQ, Squiglink, REW).
/// Accepts comma, tab, or whitespace separated `frequency, spl_db[, phase]` rows.
pub fn parse_frequency_response_text(
    text: &str,
    source_label: &str,
) -> Result<MeasurementDataset, String> {
    let mut points = Vec::new();
    for raw_line in text.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with('#')
            || trimmed.starts_with('*')
            || trimmed.starts_with("//")
        {
            continue;
        }
        let cleaned = trimmed.replace([',', ';'], " ");
        let cols: Vec<f64> = cleaned
            .split_whitespace()
            .filter_map(|s| s.parse::<f64>().ok())
            .collect();
        if cols.len() >= 2 && cols[0].is_finite() && cols[1].is_finite() {
            let f = cols[0];
            let db = cols[1];
            if (5.0..=48_000.0).contains(&f) && (-120.0..=180.0).contains(&db) {
                points.push(CurvePoint {
                    frequency_hz: f,
                    db,
                });
            }
        }
    }

    if points.len() < 8 {
        return Err("Measurement file needs at least 8 valid (frequency_hz, db) data rows.".into());
    }
    points.sort_by(|a, b| a.frequency_hz.total_cmp(&b.frequency_hz));

    // Normalize relative to 1 kHz (0 dB reference) if raw SPL (> 30 dB at 1 kHz)
    if let Some(ref_1k) = interpolate_curve_db(&points, 1_000.0) {
        if ref_1k.abs() > 25.0 {
            for pt in &mut points {
                pt.db -= ref_1k;
            }
        }
    }

    Ok(MeasurementDataset {
        source_label: if source_label.trim().is_empty() {
            "User-imported FR measurement".into()
        } else {
            source_label.trim().into()
        },
        imported_at_utc: "2026-12-16T00:00:00Z".into(),
        rig: None,
        points,
    })
}

/// Built-in standard acoustic reference target curves (clearly labeled as mathematical references).
pub fn builtin_target_curves() -> Vec<TargetCurve> {
    vec![
        TargetCurve {
            id: "harman-oe-2018".into(),
            name: "Harman Over-Ear (2018)".into(),
            category: "Over-Ear".into(),
            description: "Published Harman AE/OE 2018 preference target normalized to 1 kHz."
                .into(),
            source: "Harman Research (AE/OE 2018 reference curve)".into(),
            is_custom: false,
            points: vec![
                CurvePoint {
                    frequency_hz: 20.0,
                    db: 5.5,
                },
                CurvePoint {
                    frequency_hz: 32.0,
                    db: 6.3,
                },
                CurvePoint {
                    frequency_hz: 50.0,
                    db: 6.0,
                },
                CurvePoint {
                    frequency_hz: 80.0,
                    db: 4.5,
                },
                CurvePoint {
                    frequency_hz: 125.0,
                    db: 2.3,
                },
                CurvePoint {
                    frequency_hz: 200.0,
                    db: 0.4,
                },
                CurvePoint {
                    frequency_hz: 315.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 500.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 1000.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 1500.0,
                    db: 1.5,
                },
                CurvePoint {
                    frequency_hz: 2000.0,
                    db: 4.2,
                },
                CurvePoint {
                    frequency_hz: 3000.0,
                    db: 7.4,
                },
                CurvePoint {
                    frequency_hz: 4000.0,
                    db: 6.1,
                },
                CurvePoint {
                    frequency_hz: 6000.0,
                    db: 3.5,
                },
                CurvePoint {
                    frequency_hz: 8000.0,
                    db: 1.5,
                },
                CurvePoint {
                    frequency_hz: 10000.0,
                    db: -0.5,
                },
                CurvePoint {
                    frequency_hz: 12500.0,
                    db: -2.0,
                },
                CurvePoint {
                    frequency_hz: 16000.0,
                    db: -4.2,
                },
                CurvePoint {
                    frequency_hz: 20000.0,
                    db: -6.8,
                },
            ],
        },
        TargetCurve {
            id: "harman-ie-2019".into(),
            name: "Harman In-Ear (2019)".into(),
            category: "In-Ear".into(),
            description: "Harman IE 2019 preference curve for in-ear monitors normalized to 1 kHz."
                .into(),
            source: "Harman Research (IE 2019 reference curve)".into(),
            is_custom: false,
            points: vec![
                CurvePoint {
                    frequency_hz: 20.0,
                    db: 8.8,
                },
                CurvePoint {
                    frequency_hz: 40.0,
                    db: 9.2,
                },
                CurvePoint {
                    frequency_hz: 80.0,
                    db: 6.4,
                },
                CurvePoint {
                    frequency_hz: 150.0,
                    db: 2.6,
                },
                CurvePoint {
                    frequency_hz: 250.0,
                    db: 0.6,
                },
                CurvePoint {
                    frequency_hz: 500.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 1000.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 2000.0,
                    db: 4.8,
                },
                CurvePoint {
                    frequency_hz: 3000.0,
                    db: 9.5,
                },
                CurvePoint {
                    frequency_hz: 4500.0,
                    db: 8.1,
                },
                CurvePoint {
                    frequency_hz: 6500.0,
                    db: 4.8,
                },
                CurvePoint {
                    frequency_hz: 8000.0,
                    db: 2.2,
                },
                CurvePoint {
                    frequency_hz: 10000.0,
                    db: -0.8,
                },
                CurvePoint {
                    frequency_hz: 16000.0,
                    db: -5.5,
                },
                CurvePoint {
                    frequency_hz: 20000.0,
                    db: -9.0,
                },
            ],
        },
        TargetCurve {
            id: "diffuse-field".into(),
            name: "Diffuse Field (Reference)".into(),
            category: "Studio".into(),
            description: "Neutral diffuse-field acoustic reference curve with gentle studio tilt."
                .into(),
            source: "ISO 11904 / Diffuse-Field acoustic model".into(),
            is_custom: false,
            points: vec![
                CurvePoint {
                    frequency_hz: 20.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 100.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 500.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 1000.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 2000.0,
                    db: 3.5,
                },
                CurvePoint {
                    frequency_hz: 3000.0,
                    db: 8.2,
                },
                CurvePoint {
                    frequency_hz: 4000.0,
                    db: 7.0,
                },
                CurvePoint {
                    frequency_hz: 6000.0,
                    db: 4.2,
                },
                CurvePoint {
                    frequency_hz: 8000.0,
                    db: 2.8,
                },
                CurvePoint {
                    frequency_hz: 10000.0,
                    db: 0.8,
                },
                CurvePoint {
                    frequency_hz: 16000.0,
                    db: -2.5,
                },
                CurvePoint {
                    frequency_hz: 20000.0,
                    db: -5.0,
                },
            ],
        },
        TargetCurve {
            id: "flat-reference".into(),
            name: "Flat Reference (0 dB)".into(),
            category: "Reference".into(),
            description: "Mathematically flat 0.0 dB target across 20 Hz–20 kHz.".into(),
            source: "Mathematical unity reference".into(),
            is_custom: false,
            points: vec![
                CurvePoint {
                    frequency_hz: 20.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 100.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 1000.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 10000.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 20000.0,
                    db: 0.0,
                },
            ],
        },
        TargetCurve {
            id: "bass-enhanced".into(),
            name: "Bass-Enhanced Studio".into(),
            category: "Musical".into(),
            description:
                "Harman-inspired curve with an additional +4 dB sub-bass shelf below 110 Hz.".into(),
            source: "UZjam reference curve (Harman OE + low-end shelf)".into(),
            is_custom: false,
            points: vec![
                CurvePoint {
                    frequency_hz: 20.0,
                    db: 9.5,
                },
                CurvePoint {
                    frequency_hz: 40.0,
                    db: 9.8,
                },
                CurvePoint {
                    frequency_hz: 80.0,
                    db: 7.4,
                },
                CurvePoint {
                    frequency_hz: 125.0,
                    db: 4.1,
                },
                CurvePoint {
                    frequency_hz: 200.0,
                    db: 1.2,
                },
                CurvePoint {
                    frequency_hz: 400.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 1000.0,
                    db: 0.0,
                },
                CurvePoint {
                    frequency_hz: 2000.0,
                    db: 4.0,
                },
                CurvePoint {
                    frequency_hz: 3000.0,
                    db: 7.2,
                },
                CurvePoint {
                    frequency_hz: 4000.0,
                    db: 5.9,
                },
                CurvePoint {
                    frequency_hz: 8000.0,
                    db: 1.5,
                },
                CurvePoint {
                    frequency_hz: 12500.0,
                    db: -1.8,
                },
                CurvePoint {
                    frequency_hz: 20000.0,
                    db: -6.5,
                },
            ],
        },
    ]
}

/// Initial headphone models for compatibility and personal collection setup.
/// Notice: `measurement` is `None` until the user imports a verified measurement dataset;
/// UZjam never fabricates headphone frequency-response measurements.
pub fn default_headphone_collection() -> Vec<HeadphoneModel> {
    vec![
        HeadphoneModel {
            id: "hp-hifiman-ananda-nano".into(),
            brand: "HIFIMAN".into(),
            model: "Ananda Nano".into(),
            form_factor: "Open-Back Over-Ear".into(),
            driver_type: "Nanometer Planar Magnetic".into(),
            impedance_ohms: Some(14),
            notes: "Import verified FR measurement or AutoEQ TXT to display stock response overlay.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-reference".into(),
                "builtin-deep-bass".into(),
                "builtin-vocal-clarity".into(),
                "builtin-gaming".into(),
            ],
            active_preset_id: Some("builtin-reference".into()),
        },
        HeadphoneModel {
            id: "hp-hifiman-edition-xs".into(),
            brand: "HIFIMAN".into(),
            model: "Edition XS".into(),
            form_factor: "Open-Back Over-Ear".into(),
            driver_type: "Stealth Magnets Planar Magnetic".into(),
            impedance_ohms: Some(18),
            notes: "Import verified FR measurement or AutoEQ TXT to display stock response overlay.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-reference".into(),
                "builtin-deep-bass".into(),
                "builtin-warm-analog".into(),
                "builtin-vocal-clarity".into(),
            ],
            active_preset_id: Some("builtin-reference".into()),
        },
        HeadphoneModel {
            id: "hp-hifiman-arya-stealth".into(),
            brand: "HIFIMAN".into(),
            model: "Arya Stealth".into(),
            form_factor: "Open-Back Over-Ear".into(),
            driver_type: "Stealth Magnets Planar Magnetic".into(),
            impedance_ohms: Some(32),
            notes: "Import verified FR measurement or AutoEQ TXT to display stock response overlay.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-reference".into(),
                "builtin-deep-bass".into(),
                "builtin-cinema".into(),
                "builtin-gaming".into(),
            ],
            active_preset_id: Some("builtin-reference".into()),
        },
        HeadphoneModel {
            id: "hp-hifiman-he1000-stealth".into(),
            brand: "HIFIMAN".into(),
            model: "HE1000 Stealth".into(),
            form_factor: "Open-Back Over-Ear".into(),
            driver_type: "Nanometer Stealth Planar Magnetic".into(),
            impedance_ohms: Some(32),
            notes: "Reference planar flagship profile slot. Import FR data or AutoEQ preset for target overlay.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-reference".into(),
                "builtin-warm-analog".into(),
                "builtin-deep-bass".into(),
                "builtin-acoustic".into(),
            ],
            active_preset_id: Some("builtin-reference".into()),
        },
        HeadphoneModel {
            id: "hp-asus-rog-kithara".into(),
            brand: "ASUS ROG".into(),
            model: "Kithara".into(),
            form_factor: "Open-Back Gaming / Hi-Fi".into(),
            driver_type: "Planar Magnetic".into(),
            impedance_ohms: None,
            notes: "Supports gaming imaging and reference music profiles. Import FR data when available.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-gaming".into(),
                "builtin-reference".into(),
                "builtin-cinema".into(),
                "builtin-vocal-clarity".into(),
            ],
            active_preset_id: Some("builtin-gaming".into()),
        },
        HeadphoneModel {
            id: "hp-sennheiser-momentum-4".into(),
            brand: "Sennheiser".into(),
            model: "Momentum 4".into(),
            form_factor: "Closed-Back Wireless ANC".into(),
            driver_type: "42 mm Dynamic".into(),
            impedance_ohms: None,
            notes: "Bluetooth / USB-C ANC headphone profile slot. Bind to Bluetooth output for auto-recall.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-reference".into(),
                "builtin-vocal-clarity".into(),
                "builtin-late-night".into(),
                "builtin-podcast".into(),
            ],
            active_preset_id: Some("builtin-vocal-clarity".into()),
        },
        HeadphoneModel {
            id: "hp-focal-elegia".into(),
            brand: "Focal".into(),
            model: "Elegia".into(),
            form_factor: "Closed-Back Over-Ear".into(),
            driver_type: "40 mm M-Dome Aluminum/Magnesium Dynamic".into(),
            impedance_ohms: Some(35),
            notes: "Closed-back dynamic profile slot. Import AutoEQ/FR dataset for target comparison.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-reference".into(),
                "builtin-deep-bass".into(),
                "builtin-warm-analog".into(),
                "builtin-acoustic".into(),
            ],
            active_preset_id: Some("builtin-deep-bass".into()),
        },
        HeadphoneModel {
            id: "hp-fiio-jt9".into(),
            brand: "FiiO".into(),
            model: "JT9".into(),
            form_factor: "Over-Ear".into(),
            driver_type: "Dynamic / Studio".into(),
            impedance_ohms: None,
            notes: "FiiO JT9 compatibility test profile slot. Import verified FR data or AutoEQ TXT.".into(),
            measurement: None,
            linked_output_device_id: None,
            preferred_target_id: "harman-oe-2018".into(),
            preset_ids: vec![
                "builtin-reference".into(),
                "builtin-basshead".into(),
                "builtin-bollywood".into(),
                "builtin-vocal-clarity".into(),
            ],
            active_preset_id: Some("builtin-reference".into()),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_csv_and_normalizes_raw_spl_to_1khz() {
        let csv = "# Demo Rig\nfrequency,raw\n20,82\n50,84\n100,83\n250,81\n500,80\n1000,80\n2000,82\n4000,85\n10000,78\n20000,72\n";
        let ds = parse_frequency_response_text(csv, "Test Rig").unwrap();
        assert_eq!(ds.points.len(), 10);
        let at_1k = interpolate_curve_db(&ds.points, 1000.0).unwrap();
        assert!(at_1k.abs() < 1e-6);
        let smoothed = smooth_curve(&ds.points, SmoothingMode::Oct6);
        assert_eq!(smoothed.len(), 10);
    }

    #[test]
    fn default_headphones_never_fabricate_measurements() {
        let list = default_headphone_collection();
        assert_eq!(list.len(), 8);
        assert!(list.iter().all(|h| h.measurement.is_none()));
    }
}
