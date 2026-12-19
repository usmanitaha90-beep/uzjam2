use crate::{
    dsp_chain::GraphicEqConfig, ChannelMode, DspSettings, EqFilter, FilterKind, ProfileMetadata,
    UzjamProfile, PROFILE_SCHEMA_VERSION,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetEntry {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub is_builtin: bool,
    pub is_favorite: bool,
    pub profile: UzjamProfile,
}

fn filter(id: &str, kind: FilterKind, freq: f64, gain: f64, q: f64) -> EqFilter {
    EqFilter {
        id: id.into(),
        enabled: true,
        kind,
        frequency_hz: freq,
        gain_db: gain,
        q,
        channel: ChannelMode::Stereo,
        slope_db_per_oct: None,
    }
}

fn make_preset(
    id: &str,
    name: &str,
    category: &str,
    description: &str,
    bands_db: [f64; 10],
    filters: Vec<EqFilter>,
) -> PresetEntry {
    let mut dsp = DspSettings::default();
    let has_graphic = bands_db.iter().any(|g| g.abs() > 1e-4);
    dsp.chain.graphic_eq = GraphicEqConfig {
        enabled: has_graphic,
        bands_db,
        ..GraphicEqConfig::default()
    };

    PresetEntry {
        id: id.into(),
        name: name.into(),
        category: category.into(),
        description: description.into(),
        is_builtin: true,
        is_favorite: matches!(
            id,
            "builtin-reference" | "builtin-deep-bass" | "builtin-vocal-clarity"
        ),
        profile: UzjamProfile {
            schema_version: PROFILE_SCHEMA_VERSION,
            id: id.into(),
            name: name.into(),
            filters,
            dsp,
            target: None,
            device_binding: None,
            metadata: ProfileMetadata {
                created_at_utc: "2026-12-16T00:00:00Z".into(),
                modified_at_utc: "2026-12-16T00:00:00Z".into(),
                source: Some("uzjam-2.0-builtin".into()),
            },
        },
    }
}

/// Returns all 13 built-in Basic & Studio presets backed by real DSP parameters.
pub fn builtin_presets() -> Vec<PresetEntry> {
    vec![
        make_preset(
            "builtin-reference",
            "Reference",
            "Studio",
            "Mathematically flat 0.0 dB reference chain with transparent auto-headroom.",
            [0.0; 10],
            vec![],
        ),
        make_preset(
            "builtin-deep-bass",
            "Deep Bass",
            "Bass",
            "Sub-bass extension and tactile punch without clouding midrange clarity.",
            [4.5, 3.8, 1.5, -0.5, 0.0, 0.0, 0.5, 1.0, 0.8, 0.5],
            vec![
                filter("db-1", FilterKind::LowShelf, 75.0, 4.5, 0.71),
                filter("db-2", FilterKind::Peak, 240.0, -1.0, 1.2),
                filter("db-3", FilterKind::HighShelf, 10000.0, 0.8, 0.71),
            ],
        ),
        make_preset(
            "builtin-basshead",
            "Basshead",
            "Bass",
            "High-impact sub and mid-bass shelf calibrated with automatic headroom protection.",
            [7.5, 6.8, 3.5, 0.5, -1.0, -0.5, 0.5, 1.5, 2.0, 1.5],
            vec![
                filter("bh-1", FilterKind::LowShelf, 95.0, 7.0, 0.71),
                filter("bh-2", FilterKind::Peak, 55.0, 2.5, 1.1),
                filter("bh-3", FilterKind::Peak, 320.0, -1.5, 1.1),
                filter("bh-4", FilterKind::HighShelf, 9000.0, 1.5, 0.71),
            ],
        ),
        make_preset(
            "builtin-hip-hop",
            "Hip Hop",
            "Genre",
            "Deep 808 sub weight, crisp snare transient snap, and forward vocal articulation.",
            [5.5, 4.5, 1.8, -0.8, -0.5, 0.8, 2.0, 1.8, 1.2, 1.5],
            vec![
                filter("hh-1", FilterKind::LowShelf, 80.0, 5.2, 0.71),
                filter("hh-2", FilterKind::Peak, 280.0, -1.2, 1.3),
                filter("hh-3", FilterKind::Peak, 2600.0, 1.8, 1.4),
                filter("hh-4", FilterKind::HighShelf, 11000.0, 1.5, 0.71),
            ],
        ),
        make_preset(
            "builtin-bollywood",
            "Bollywood",
            "Genre",
            "Rich dhol/tabla low-end warmth, lush expressive lead vocals, and airy strings.",
            [4.0, 3.2, 1.5, 0.8, 0.5, 1.5, 2.8, 1.6, 1.8, 2.2],
            vec![
                filter("bw-1", FilterKind::LowShelf, 90.0, 3.8, 0.71),
                filter("bw-2", FilterKind::Peak, 2200.0, 2.4, 1.2),
                filter("bw-3", FilterKind::Peak, 5500.0, -0.8, 2.2),
                filter("bw-4", FilterKind::HighShelf, 10500.0, 2.2, 0.71),
            ],
        ),
        make_preset(
            "builtin-vocal-clarity",
            "Vocal Clarity",
            "Vocal",
            "Tightens low-frequency rumble and brings vocals forward with controlled sibilance.",
            [-2.0, -1.0, -0.5, 0.5, 1.8, 2.8, 3.4, 2.0, 0.5, 0.8],
            vec![
                filter("vc-1", FilterKind::HighPass, 45.0, 0.0, 0.71),
                filter("vc-2", FilterKind::Peak, 240.0, -1.5, 1.1),
                filter("vc-3", FilterKind::Peak, 2500.0, 3.2, 1.15),
                filter("vc-4", FilterKind::Peak, 6800.0, -1.2, 3.0),
            ],
        ),
        make_preset(
            "builtin-warm-analog",
            "Warm Analog",
            "Studio",
            "Vintage tube-console warmth with gentle upper-mid body and silky treble roll-off.",
            [2.2, 2.8, 2.2, 1.4, 0.4, -0.3, -0.8, -1.4, -2.0, -2.5],
            vec![
                filter("wa-1", FilterKind::LowShelf, 140.0, 2.5, 0.71),
                filter("wa-2", FilterKind::Peak, 280.0, 1.2, 0.9),
                filter("wa-3", FilterKind::HighShelf, 6500.0, -2.2, 0.71),
            ],
        ),
        make_preset(
            "builtin-gaming",
            "Gaming",
            "Gaming",
            "Reduces muddy explosion bloat while emphasizing footsteps, reloads, and spatial cues.",
            [1.0, -1.0, -2.2, -1.5, 0.5, 1.8, 3.2, 3.8, 2.2, 1.0],
            vec![
                filter("gm-1", FilterKind::Peak, 150.0, -2.5, 1.1),
                filter("gm-2", FilterKind::Peak, 2800.0, 3.0, 1.3),
                filter("gm-3", FilterKind::Peak, 5200.0, 2.5, 1.5),
                filter("gm-4", FilterKind::LowShelf, 50.0, 1.8, 0.71),
            ],
        ),
        make_preset(
            "builtin-cinema",
            "Cinema",
            "Cinema",
            "Wide theatrical LFE sub extension, clear dialogue intelligibility, and open room air.",
            [5.0, 3.5, 1.0, -0.5, 0.8, 2.2, 2.5, 1.2, 1.5, 2.0],
            vec![
                filter("cn-1", FilterKind::LowShelf, 65.0, 4.8, 0.71),
                filter("cn-2", FilterKind::Peak, 2000.0, 2.2, 1.2),
                filter("cn-3", FilterKind::HighShelf, 9500.0, 1.8, 0.71),
            ],
        ),
        make_preset(
            "builtin-podcast",
            "Podcast",
            "Vocal",
            "Removes HVAC/desk rumble and maximizes spoken-word clarity and listening comfort.",
            [-6.0, -3.5, -1.5, 0.5, 1.5, 2.5, 3.0, 1.5, -0.5, -1.5],
            vec![
                filter("pd-1", FilterKind::HighPass, 75.0, 0.0, 0.71),
                filter("pd-2", FilterKind::Peak, 220.0, -2.0, 1.2),
                filter("pd-3", FilterKind::Peak, 3000.0, 2.8, 1.3),
                filter("pd-4", FilterKind::Peak, 7200.0, -1.8, 3.5),
            ],
        ),
        make_preset(
            "builtin-late-night",
            "Late Night",
            "Listening",
            "Low-volume Fletcher-Munson contour: gentle bass and treble fullness at quiet levels.",
            [3.5, 2.8, 1.2, 0.0, -0.5, 0.0, 0.8, 1.5, 2.2, 2.5],
            vec![
                filter("ln-1", FilterKind::LowShelf, 110.0, 3.5, 0.71),
                filter("ln-2", FilterKind::HighShelf, 7500.0, 2.4, 0.71),
            ],
        ),
        make_preset(
            "builtin-acoustic",
            "Acoustic",
            "Genre",
            "Natural timbre for strings, piano, jazz, and live recordings with airy hall sheen.",
            [1.0, 1.5, 1.2, 0.6, 0.2, 0.8, 1.6, 2.0, 2.2, 2.0],
            vec![
                filter("ac-1", FilterKind::LowShelf, 100.0, 1.2, 0.71),
                filter("ac-2", FilterKind::Peak, 3200.0, 1.5, 1.1),
                filter("ac-3", FilterKind::HighShelf, 10000.0, 2.0, 0.71),
            ],
        ),
        make_preset(
            "builtin-custom",
            "Custom",
            "Custom",
            "Clean starting slot for your own custom graphic and parametric tuning.",
            [0.0; 10],
            vec![],
        ),
    ]
}
