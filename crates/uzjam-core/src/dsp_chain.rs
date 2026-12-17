use crate::{ChannelMode, EqFilter, FilterKind};
use serde::{Deserialize, Serialize};

pub const GRAPHIC_EQ_FREQUENCIES_HZ: [f64; 10] = [
    31.5, 63.0, 125.0, 250.0, 500.0, 1_000.0, 2_000.0, 4_000.0, 8_000.0, 16_000.0,
];

/// Canonical filter definitions for the six Basic-mode musical tone controls.
/// Shared by analysis, headroom scanning, real-time Rust DSP, APO export, and browser engine.
#[derive(Debug, Clone, Copy)]
pub struct BasicToneSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub kind: FilterKind,
    pub frequency_hz: f64,
    pub q: f64,
}

pub const BASIC_TONE_SPECS: [BasicToneSpec; 6] = [
    BasicToneSpec {
        id: "tone-sub",
        label: "Sub-bass",
        kind: FilterKind::LowShelf,
        frequency_hz: 55.0,
        q: 0.707,
    },
    BasicToneSpec {
        id: "tone-punch",
        label: "Punch",
        kind: FilterKind::Peak,
        frequency_hz: 106.0,
        q: 1.70,
    },
    BasicToneSpec {
        id: "tone-warmth",
        label: "Warmth",
        kind: FilterKind::Peak,
        frequency_hz: 230.0,
        q: 1.15,
    },
    BasicToneSpec {
        id: "tone-vocal",
        label: "Vocal focus",
        kind: FilterKind::Peak,
        frequency_hz: 2_300.0,
        q: 1.15,
    },
    BasicToneSpec {
        id: "tone-energy",
        label: "Treble energy",
        kind: FilterKind::Peak,
        frequency_hz: 6_300.0,
        q: 2.10,
    },
    BasicToneSpec {
        id: "tone-air",
        label: "Air",
        kind: FilterKind::HighShelf,
        frequency_hz: 10_500.0,
        q: 0.707,
    },
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DspModuleId {
    Preamp,
    GraphicEq,
    ParametricEq,
    BassEnhancer,
    Crossfeed,
    StereoWidth,
    LoudnessCompensation,
    Compressor,
    Convolution,
    ChannelRouting,
    Limiter,
}

impl DspModuleId {
    pub fn default_order() -> Vec<Self> {
        vec![
            Self::Preamp,
            Self::GraphicEq,
            Self::ParametricEq,
            Self::BassEnhancer,
            Self::Crossfeed,
            Self::StereoWidth,
            Self::LoudnessCompensation,
            Self::Compressor,
            Self::Convolution,
            Self::ChannelRouting,
            Self::Limiter,
        ]
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GraphicEqConfig {
    pub enabled: bool,
    /// Gains in dB for the 10 ISO bands: 31.5, 63, 125, 250, 500, 1k, 2k, 4k, 8k, 16k Hz.
    pub bands_db: [f64; 10],
    /// Six canonical Basic-mode musical tone controls (dB):
    /// Weight below 60 Hz (Low-shelf @ 55 Hz).
    pub sub_bass_db: f64,
    /// Impact around 80–140 Hz (Peak @ 106 Hz).
    #[serde(alias = "bassDb")]
    pub punch_db: f64,
    /// Body around 150–350 Hz (Peak @ 230 Hz).
    #[serde(alias = "midrangeDb")]
    pub warmth_db: f64,
    /// Presence around 1.5–3.5 kHz (Peak @ 2300 Hz).
    #[serde(alias = "vocalClarityDb")]
    pub vocal_focus_db: f64,
    /// Brightness around 5–8 kHz (Peak @ 6300 Hz).
    #[serde(alias = "trebleDb")]
    pub treble_energy_db: f64,
    /// Openness above 10 kHz (High-shelf @ 10500 Hz).
    pub air_db: f64,
}

impl Default for GraphicEqConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            bands_db: [0.0; 10],
            sub_bass_db: 0.0,
            punch_db: 0.0,
            warmth_db: 0.0,
            vocal_focus_db: 0.0,
            treble_energy_db: 0.0,
            air_db: 0.0,
        }
    }
}

impl GraphicEqConfig {
    pub fn tone_gains_db(&self) -> [f64; 6] {
        [
            self.sub_bass_db,
            self.punch_db,
            self.warmth_db,
            self.vocal_focus_db,
            self.treble_energy_db,
            self.air_db,
        ]
    }

    pub fn is_flat(&self) -> bool {
        self.bands_db.iter().all(|g| g.abs() < 1e-4)
            && self.tone_gains_db().iter().all(|g| g.abs() < 1e-4)
    }

    /// Expands active 10-band graphic sliders and the six Basic tone controls into canonical
    /// `EqFilter` entries with positive-gain smoothing applied consistently across analysis,
    /// real-time Rust processing, APO export, and browser playback.
    pub fn effective_filters(&self, smoothing_factor: f64) -> Vec<EqFilter> {
        if !self.enabled {
            return Vec::new();
        }
        let factor = smoothing_factor.clamp(0.0, 1.0);
        let mut out = Vec::new();

        for (idx, &raw_gain) in self.bands_db.iter().enumerate() {
            if raw_gain.is_finite() && raw_gain.abs() > 1e-4 {
                let gain_db = if raw_gain > 0.0 {
                    raw_gain * factor
                } else {
                    raw_gain
                };
                out.push(EqFilter {
                    id: format!("geq-{idx}"),
                    enabled: true,
                    kind: FilterKind::Peak,
                    frequency_hz: GRAPHIC_EQ_FREQUENCIES_HZ[idx],
                    gain_db,
                    q: 1.414,
                    channel: ChannelMode::Stereo,
                    slope_db_per_oct: None,
                });
            }
        }

        for (spec, raw_gain) in BASIC_TONE_SPECS.iter().zip(self.tone_gains_db()) {
            if raw_gain.is_finite() && raw_gain.abs() > 1e-4 {
                let gain_db = if raw_gain > 0.0 {
                    raw_gain * factor
                } else {
                    raw_gain
                };
                out.push(EqFilter {
                    id: spec.id.into(),
                    enabled: true,
                    kind: spec.kind,
                    frequency_hz: spec.frequency_hz,
                    gain_db,
                    q: spec.q,
                    channel: ChannelMode::Stereo,
                    slope_db_per_oct: None,
                });
            }
        }

        out
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BassEnhancerConfig {
    pub enabled: bool,
    pub frequency_hz: f64,
    pub gain_db: f64,
    pub harmonics_mix: f64,
    pub tightness: f64,
}

impl Default for BassEnhancerConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            frequency_hz: 85.0,
            gain_db: 3.0,
            harmonics_mix: 0.25,
            tightness: 0.35,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CrossfeedConfig {
    pub enabled: bool,
    pub cutoff_hz: f64,
    pub feed_db: f64,
    pub preset: String,
}

impl Default for CrossfeedConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            cutoff_hz: 700.0,
            feed_db: 4.5,
            preset: "default".into(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StereoWidthConfig {
    pub enabled: bool,
    pub width: f64,
}

impl Default for StereoWidthConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            width: 1.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LoudnessCompConfig {
    pub enabled: bool,
    pub reference_spl_db: f64,
    pub listening_spl_db: f64,
    pub strength: f64,
}

impl Default for LoudnessCompConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            reference_spl_db: 80.0,
            listening_spl_db: 68.0,
            strength: 0.65,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CompressorConfig {
    pub enabled: bool,
    pub threshold_db: f64,
    pub ratio: f64,
    pub attack_ms: f64,
    pub release_ms: f64,
    pub knee_db: f64,
    pub makeup_gain_db: f64,
}

impl Default for CompressorConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            threshold_db: -18.0,
            ratio: 3.0,
            attack_ms: 10.0,
            release_ms: 120.0,
            knee_db: 6.0,
            makeup_gain_db: 0.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ConvolutionConfig {
    pub enabled: bool,
    pub ir_name: Option<String>,
    pub ir_path: Option<String>,
    pub dry_wet: f64,
    pub gain_db: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub impulse_left: Option<Vec<f32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub impulse_right: Option<Vec<f32>>,
}

impl Default for ConvolutionConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            ir_name: None,
            ir_path: None,
            dry_wet: 1.0,
            gain_db: 0.0,
            impulse_left: None,
            impulse_right: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChannelRoutingConfig {
    pub enabled: bool,
    pub balance: f64,
    pub left_delay_ms: f64,
    pub right_delay_ms: f64,
    pub mono: bool,
    pub swap_lr: bool,
}

impl Default for ChannelRoutingConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            balance: 0.0,
            left_delay_ms: 0.0,
            right_delay_ms: 0.0,
            mono: false,
            swap_lr: false,
        }
    }
}

impl ChannelRoutingConfig {
    pub fn is_neutral(&self) -> bool {
        self.balance.abs() < 1e-4
            && self.left_delay_ms.abs() < 1e-4
            && self.right_delay_ms.abs() < 1e-4
            && !self.mono
            && !self.swap_lr
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DspChainConfig {
    pub module_order: Vec<DspModuleId>,
    pub graphic_eq: GraphicEqConfig,
    pub bass_enhancer: BassEnhancerConfig,
    pub crossfeed: CrossfeedConfig,
    pub stereo_width: StereoWidthConfig,
    pub loudness_compensation: LoudnessCompConfig,
    pub compressor: CompressorConfig,
    pub convolution: ConvolutionConfig,
    pub channel_routing: ChannelRoutingConfig,
}

impl Default for DspChainConfig {
    fn default() -> Self {
        Self {
            module_order: DspModuleId::default_order(),
            graphic_eq: GraphicEqConfig::default(),
            bass_enhancer: BassEnhancerConfig::default(),
            crossfeed: CrossfeedConfig::default(),
            stereo_width: StereoWidthConfig::default(),
            loudness_compensation: LoudnessCompConfig::default(),
            compressor: CompressorConfig::default(),
            convolution: ConvolutionConfig::default(),
            channel_routing: ChannelRoutingConfig::default(),
        }
    }
}

impl DspChainConfig {
    /// Lists enabled rack modules that Equalizer APO cannot reproduce identically.
    pub fn unsupported_in_equalizer_apo(&self, limiter_enabled: bool) -> Vec<&'static str> {
        let mut out = Vec::new();
        if self.bass_enhancer.enabled {
            out.push("Bass Enhancer (harmonic synthesis)");
        }
        if self.crossfeed.enabled {
            out.push("BS2B Binaural Crossfeed");
        }
        if self.stereo_width.enabled && (self.stereo_width.width - 1.0).abs() > 1e-3 {
            out.push("Stereo Width (M/S matrix)");
        }
        if self.loudness_compensation.enabled {
            out.push("Dynamic Loudness Compensation");
        }
        if self.compressor.enabled {
            out.push("Dynamic Soft-Knee Compressor");
        }
        if limiter_enabled {
            out.push("5 ms Look-Ahead Limiter");
        }
        out
    }

    /// Lists enabled rack modules not implemented inside the fixed-ABI native endpoint APO.
    pub fn unsupported_in_native_apo(&self) -> Vec<&'static str> {
        let mut out = Vec::new();
        if self.bass_enhancer.enabled {
            out.push("Bass Enhancer");
        }
        if self.crossfeed.enabled {
            out.push("BS2B Crossfeed");
        }
        if self.stereo_width.enabled && (self.stereo_width.width - 1.0).abs() > 1e-3 {
            out.push("Stereo Width");
        }
        if self.loudness_compensation.enabled {
            out.push("Loudness Compensation");
        }
        if self.compressor.enabled {
            out.push("Dynamic Compressor");
        }
        if self.convolution.enabled {
            out.push("FIR Convolution");
        }
        if self.channel_routing.enabled && !self.channel_routing.is_neutral() {
            out.push("Channel Balance/Delay/Mono/Swap");
        }
        out
    }
}
