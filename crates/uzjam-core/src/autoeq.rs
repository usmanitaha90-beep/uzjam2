use crate::{
    ChannelMode, DspSettings, EqFilter, FilterKind, ProfileMetadata, UzjamProfile,
    PROFILE_SCHEMA_VERSION,
};

/// Parses Equalizer APO and AutoEQ ParametricEQ `.txt` files into a canonical `UzjamProfile`.
///
/// Supported directives:
/// - `Preamp: -4.2 dB`
/// - `Channel: L` / `Channel: R` / `Channel: all`
/// - `Filter 1: ON PK Fc 105 Hz Gain 3.4 dB Q 0.71`
/// - `Filter: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.71`
/// - `Filter: ON HSC Fc 10000 Hz Gain -2.0 dB Q 0.71`
/// - `Filter: ON LP/HP/NO/BP/AP ...`
/// - `GraphicEQ: 25 -1.2; 40 0.5; ...` (approximated as peaking filters)
/// - `Delay: 2.5 ms`
pub fn parse_equalizer_apo(text: &str, name: &str) -> Result<UzjamProfile, String> {
    let mut preamp_db = 0.0_f64;
    let mut filters: Vec<EqFilter> = Vec::new();
    let mut current_channel = ChannelMode::Stereo;
    let mut left_delay_ms = 0.0_f64;
    let mut right_delay_ms = 0.0_f64;
    let mut swap_lr = false;
    let mut mono = false;

    for raw_line in text.lines() {
        let line = raw_line.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let lower = line.to_ascii_lowercase();

        if let Some(rest) = strip_prefix_ci(line, "preamp:") {
            if let Some(val) = first_float(rest) {
                preamp_db += val;
            }
            continue;
        }

        if let Some(rest) = strip_prefix_ci(line, "channel:") {
            let token = rest.trim().to_ascii_lowercase();
            current_channel = match token.as_str() {
                "l" | "left" | "1" => ChannelMode::Left,
                "r" | "right" | "2" => ChannelMode::Right,
                _ => ChannelMode::Stereo,
            };
            continue;
        }

        if let Some(rest) = strip_prefix_ci(line, "delay:") {
            if let Some(val) = first_float(rest) {
                let ms = val.clamp(0.0, 50.0);
                match current_channel {
                    ChannelMode::Left => left_delay_ms = ms,
                    ChannelMode::Right => right_delay_ms = ms,
                    ChannelMode::Stereo => {
                        left_delay_ms = ms;
                        right_delay_ms = ms;
                    }
                }
            }
            continue;
        }

        if let Some(rest) = strip_prefix_ci(line, "copy:") {
            let compact = rest.replace(' ', "").to_ascii_uppercase();
            if compact.contains("L=R") && compact.contains("R=L") {
                swap_lr = true;
            } else if compact.contains("0.5*L+0.5*R") || compact.contains("L=0.5*L+0.5*R") {
                mono = true;
            }
            continue;
        }

        if let Some(rest) = strip_prefix_ci(line, "graphiceq:") {
            for (idx, pair) in rest.split(';').enumerate() {
                let nums: Vec<f64> = pair
                    .split_whitespace()
                    .filter_map(|t| t.parse::<f64>().ok())
                    .collect();
                if nums.len() >= 2 && nums[0] > 0.0 && nums[1].is_finite() {
                    filters.push(EqFilter {
                        id: format!("apo-geq-{}", idx + 1),
                        enabled: true,
                        kind: FilterKind::Peak,
                        frequency_hz: nums[0].clamp(10.0, 24_000.0),
                        gain_db: nums[1].clamp(-30.0, 30.0),
                        q: 2.2,
                        channel: current_channel,
                        slope_db_per_oct: None,
                    });
                }
            }
            continue;
        }

        if lower.starts_with("filter") {
            if let Some(colon_pos) = line.find(':') {
                let spec = line[colon_pos + 1..].trim();
                if let Some(filter) =
                    parse_apo_filter_spec(spec, filters.len() + 1, current_channel)
                {
                    filters.push(filter);
                }
            }
        }
    }

    if filters.is_empty() && preamp_db.abs() < 1e-6 && left_delay_ms == 0.0 && right_delay_ms == 0.0
    {
        return Err(
            "No Equalizer APO / AutoEQ directives (Preamp, Filter, GraphicEQ) were found.".into(),
        );
    }

    let mut dsp = DspSettings {
        preamp_db: preamp_db.clamp(-30.0, 24.0),
        ..DspSettings::default()
    };
    if left_delay_ms > 0.0 || right_delay_ms > 0.0 || swap_lr || mono {
        dsp.chain.channel_routing.enabled = true;
        dsp.chain.channel_routing.left_delay_ms = left_delay_ms;
        dsp.chain.channel_routing.right_delay_ms = right_delay_ms;
        dsp.chain.channel_routing.swap_lr = swap_lr;
        dsp.chain.channel_routing.mono = mono;
    }

    let safe_name = if name.trim().is_empty() {
        "Imported AutoEQ / APO".to_string()
    } else {
        name.trim().to_string()
    };
    let id = format!(
        "apo-{}",
        safe_name
            .to_ascii_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect::<String>()
            .trim_matches('-')
    );

    Ok(UzjamProfile {
        schema_version: PROFILE_SCHEMA_VERSION,
        id: if id.len() > 4 {
            id
        } else {
            "apo-imported".into()
        },
        name: safe_name,
        filters,
        dsp,
        target: None,
        device_binding: None,
        metadata: ProfileMetadata {
            created_at_utc: "2026-12-16T00:00:00Z".into(),
            modified_at_utc: "2026-12-16T00:00:00Z".into(),
            source: Some("equalizer-apo-import".into()),
        },
    })
}

/// Serializes a `UzjamProfile` into clean Equalizer APO configuration syntax using
/// the engine's exact effective (smoothed) gains, effective preamp, and optional Solo filter.
pub fn export_equalizer_apo(
    profile: &UzjamProfile,
    effective_preamp_db: f64,
    device_selector: Option<&str>,
) -> String {
    export_equalizer_apo_effective(profile, effective_preamp_db, 1.0, None, device_selector)
}

pub fn export_equalizer_apo_effective(
    profile: &UzjamProfile,
    effective_preamp_db: f64,
    smoothing_factor: f64,
    audition_filter_id: Option<&str>,
    device_selector: Option<&str>,
) -> String {
    let mut out = String::new();
    out.push_str("# Generated by UZjam 2.0\n");
    out.push_str(&format!("# Profile: {}\n", profile.name));
    if let Some(solo) = audition_filter_id {
        out.push_str(&format!("# Solo Audition Filter: {solo}\n"));
    }
    if let Some(dev) = device_selector.filter(|s| !s.trim().is_empty()) {
        out.push_str(&format!("Device: {dev}\n"));
    } else {
        out.push_str("Device: all\n");
    }

    if !profile.dsp.enabled {
        out.push_str("# UZjam DSP is currently bypassed\n");
        out.push_str("Preamp: 0.00 dB\n");
        return out;
    }

    out.push_str("Channel: all\n");
    out.push_str(&format!("Preamp: {:.2} dB\n", effective_preamp_db));

    // Graphic EQ + six canonical Basic tone controls (using exact smoothed gains)
    if audition_filter_id.is_none() {
        let geq_filters = profile
            .dsp
            .chain
            .graphic_eq
            .effective_filters(smoothing_factor);
        if !geq_filters.is_empty() {
            for (idx, f) in geq_filters.iter().enumerate() {
                let kind_code = match f.kind {
                    FilterKind::LowShelf => "LSC",
                    FilterKind::HighShelf => "HSC",
                    _ => "PK",
                };
                out.push_str(&format!(
                    "Filter {}: ON {kind_code} Fc {:.2} Hz Gain {:.2} dB Q {:.3}\n",
                    idx + 1,
                    f.frequency_hz,
                    f.gain_db,
                    f.q
                ));
            }
        }
    }

    // Parametric EQ filters grouped by channel with exact smoothing & Solo audition parity
    let factor = smoothing_factor.clamp(0.0, 1.0);
    for channel_group in [ChannelMode::Stereo, ChannelMode::Left, ChannelMode::Right] {
        let group: Vec<&EqFilter> = profile
            .filters
            .iter()
            .filter(|f| f.channel == channel_group)
            .collect();
        if group.is_empty() {
            continue;
        }
        let ch_line = match channel_group {
            ChannelMode::Stereo => "Channel: all",
            ChannelMode::Left => "Channel: L",
            ChannelMode::Right => "Channel: R",
        };
        out.push_str(ch_line);
        out.push('\n');

        let mut filter_num = 1usize;
        for filter in group {
            let active =
                filter.enabled && audition_filter_id.is_none_or(|solo_id| solo_id == filter.id);
            let state = if active { "ON" } else { "OFF" };
            let eff_gain = if filter.gain_db > 0.0 {
                filter.gain_db * factor
            } else {
                filter.gain_db
            };
            let passes = filter_cascade_stages(filter);
            for _ in 0..passes {
                let line = match filter.kind {
                    FilterKind::Peak => format!(
                        "Filter {filter_num}: {state} PK Fc {:.2} Hz Gain {:.2} dB Q {:.3}",
                        filter.frequency_hz, eff_gain, filter.q
                    ),
                    FilterKind::LowShelf => format!(
                        "Filter {filter_num}: {state} LSC Fc {:.2} Hz Gain {:.2} dB Q {:.3}",
                        filter.frequency_hz, eff_gain, filter.q
                    ),
                    FilterKind::HighShelf => format!(
                        "Filter {filter_num}: {state} HSC Fc {:.2} Hz Gain {:.2} dB Q {:.3}",
                        filter.frequency_hz, eff_gain, filter.q
                    ),
                    FilterKind::LowPass => format!(
                        "Filter {filter_num}: {state} LPQ Fc {:.2} Hz Q {:.3}",
                        filter.frequency_hz, filter.q
                    ),
                    FilterKind::HighPass => format!(
                        "Filter {filter_num}: {state} HPQ Fc {:.2} Hz Q {:.3}",
                        filter.frequency_hz, filter.q
                    ),
                    FilterKind::Notch => format!(
                        "Filter {filter_num}: {state} NO Fc {:.2} Hz Q {:.3}",
                        filter.frequency_hz, filter.q
                    ),
                    FilterKind::BandPass => format!(
                        "Filter {filter_num}: {state} BP Fc {:.2} Hz Q {:.3}",
                        filter.frequency_hz, filter.q
                    ),
                    FilterKind::AllPass => format!(
                        "Filter {filter_num}: {state} AP Fc {:.2} Hz Q {:.3}",
                        filter.frequency_hz, filter.q
                    ),
                };
                out.push_str(&line);
                out.push('\n');
                filter_num += 1;
            }
        }
    }

    // Channel routing: balance, delay, mono, swap
    let routing = &profile.dsp.chain.channel_routing;
    if routing.enabled && !routing.is_neutral() {
        if routing.mono {
            out.push_str("Copy: L=0.5*L+0.5*R R=0.5*L+0.5*R\n");
        } else if routing.swap_lr {
            out.push_str("Copy: L=R R=L\n");
        }
        if routing.balance.abs() >= 0.005 {
            let bal = routing.balance.clamp(-1.0, 1.0);
            let left_gain = if bal > 0.0 { 1.0 - bal } else { 1.0 };
            let right_gain = if bal < 0.0 { 1.0 + bal } else { 1.0 };
            out.push_str(&format!(
                "Copy: L={:.4}*L R={:.4}*R\n",
                left_gain, right_gain
            ));
        }
        if routing.left_delay_ms > 0.01 {
            out.push_str("Channel: L\n");
            out.push_str(&format!("Delay: {:.2} ms\n", routing.left_delay_ms));
        }
        if routing.right_delay_ms > 0.01 {
            out.push_str("Channel: R\n");
            out.push_str(&format!("Delay: {:.2} ms\n", routing.right_delay_ms));
        }
        out.push_str("Channel: all\n");
    }

    // Convolution if path set
    let conv = &profile.dsp.chain.convolution;
    if conv.enabled {
        if let Some(path) = &conv.ir_path {
            if !path.trim().is_empty() {
                out.push_str(&format!("Convolution: {}\n", path.trim()));
            }
        }
    }

    out
}

pub fn filter_cascade_stages(filter: &EqFilter) -> usize {
    match (filter.kind, filter.slope_db_per_oct) {
        (FilterKind::LowPass | FilterKind::HighPass, Some(24)) => 2,
        (FilterKind::LowPass | FilterKind::HighPass, Some(36)) => 3,
        (FilterKind::LowPass | FilterKind::HighPass, Some(48)) => 4,
        _ => 1,
    }
}

fn parse_apo_filter_spec(spec: &str, index: usize, channel: ChannelMode) -> Option<EqFilter> {
    let tokens: Vec<&str> = spec.split_whitespace().collect();
    if tokens.len() < 4 {
        return None;
    }
    let enabled = match tokens[0].to_ascii_uppercase().as_str() {
        "ON" => true,
        "OFF" => false,
        _ => return None,
    };
    let kind_token = tokens[1].to_ascii_uppercase();
    let kind = match kind_token.as_str() {
        "PK" | "PEQ" => FilterKind::Peak,
        "LS" | "LSC" | "LSQ" => FilterKind::LowShelf,
        "HS" | "HSC" | "HSQ" => FilterKind::HighShelf,
        "LP" | "LPQ" => FilterKind::LowPass,
        "HP" | "HPQ" => FilterKind::HighPass,
        "NO" | "NOTCH" => FilterKind::Notch,
        "BP" => FilterKind::BandPass,
        "AP" => FilterKind::AllPass,
        "NONE" => return None,
        _ => return None,
    };

    let mut freq: Option<f64> = None;
    let mut gain: f64 = 0.0;
    let mut q: f64 = 0.707;
    let mut i = 2;
    while i < tokens.len() {
        let key = tokens[i].to_ascii_uppercase();
        match key.as_str() {
            "FC" if i + 1 < tokens.len() => {
                if let Ok(v) = tokens[i + 1].parse::<f64>() {
                    freq = Some(v);
                }
                i += 2;
            }
            "GAIN" if i + 1 < tokens.len() => {
                if let Ok(v) = tokens[i + 1].parse::<f64>() {
                    gain = v;
                }
                i += 2;
            }
            "Q" if i + 1 < tokens.len() => {
                if let Ok(v) = tokens[i + 1].parse::<f64>() {
                    q = v;
                }
                i += 2;
            }
            "BW" if i + 2 < tokens.len() => {
                // BW Oct <val> -> approximate Q
                if let Ok(bw) = tokens[i + 2].parse::<f64>() {
                    if bw > 0.01 {
                        let two_bw = 2.0_f64.powf(bw);
                        q = (two_bw.sqrt()) / (two_bw - 1.0);
                    }
                }
                i += 3;
            }
            _ => i += 1,
        }
    }

    let frequency_hz = freq?.clamp(5.0, 48_000.0);
    Some(EqFilter {
        id: format!("apo-{index}"),
        enabled,
        kind,
        frequency_hz,
        gain_db: gain.clamp(-36.0, 36.0),
        q: q.clamp(0.05, 40.0),
        channel,
        slope_db_per_oct: None,
    })
}

fn strip_prefix_ci<'a>(line: &'a str, prefix: &str) -> Option<&'a str> {
    if line.len() >= prefix.len() && line[..prefix.len()].eq_ignore_ascii_case(prefix) {
        Some(&line[prefix.len()..])
    } else {
        None
    }
}

fn first_float(text: &str) -> Option<f64> {
    text.split_whitespace()
        .find_map(|tok| tok.trim_end_matches(',').parse::<f64>().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_real_autoeq_and_peace_configs() {
        let text = r#"
Device: all
Preamp: -6.4 dB
Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.71
Filter 2: ON PK Fc 1850 Hz Gain 3.2 dB Q 1.85
Filter 3: OFF HSC Fc 10000 Hz Gain -1.5 dB Q 0.71
Channel: L
Filter 4: ON NO Fc 60 Hz Q 12.0
"#;
        let profile = parse_equalizer_apo(text, "Edition XS AutoEQ").unwrap();
        assert!((profile.dsp.preamp_db + 6.4).abs() < 1e-6);
        assert_eq!(profile.filters.len(), 4);
        assert_eq!(profile.filters[0].kind, FilterKind::LowShelf);
        assert_eq!(profile.filters[1].kind, FilterKind::Peak);
        assert!(!profile.filters[2].enabled);
        assert_eq!(profile.filters[3].channel, ChannelMode::Left);
        assert_eq!(profile.filters[3].kind, FilterKind::Notch);

        let exported = export_equalizer_apo(&profile, -6.4, None);
        assert!(exported.contains("Preamp: -6.40 dB"));
        assert!(exported.contains("LSC Fc 105.00 Hz Gain 5.50 dB"));
        assert!(exported.contains("Channel: L"));
    }
}
