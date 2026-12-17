use serde::{Deserialize, Serialize};

pub const GRAPHIC_EQ_FREQUENCIES_HZ: [f64; 10] = [
    31.5, 63.0, 125.0, 250.0, 500.0, 1_000.0, 2_000.0, 4_000.0, 8_000.0, 16_000.0,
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
    /// Musical Basic-mode macro shelves/peaks (dB).
    pub sub_bass_db: f64,
    pub bass_db: f64,
    pub midrange_db: f64,
    pub treble_db: f64,
    pub vocal_clarity_db: f64,
}

impl Default for GraphicEqConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            bands_db: [0.0; 10],
            sub_bass_db: 0.0,
            bass_db: 0.0,
            midrange_db: 0.0,
            treble_db: 0.0,
            vocal_clarity_db: 0.0,
        }
    }
}

impl GraphicEqConfig {
    pub fn is_flat(&self) -> bool {
        self.bands_db.iter().all(|g| g.abs() < 1e-4)
            && self.sub_bass_db.abs() < 1e-4
            && self.bass_db.abs() < 1e-4
            && self.midrange_db.abs() < 1e-4
            && self.treble_db.abs() < 1e-4
            && self.vocal_clarity_db.abs() < 1e-4
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BassEnhancerConfig {
    pub enabled: bool,
    /// Crossover frequency below which low-end enhancement operates (40..200 Hz).
    pub frequency_hz: f64,
    /// Low-end boost gain in dB (0..12 dB).
    pub gain_db: f64,
    /// Controlled harmonic richness blend (0.0..1.0).
    pub harmonics_mix: f64,
    /// High-pass tightness control to prevent sub-20 Hz mud (0.0..1.0).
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
    /// BS2B-style low-pass cutoff frequency (500..1200 Hz).
    pub cutoff_hz: f64,
    /// Cross-channel feed level in dB (1.0..15.0 dB, lower = stronger feed).
    pub feed_db: f64,
    /// Named preset hint ("default", "cmoy", "jmeier", "custom").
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
    /// 0.0 = mono, 1.0 = natural stereo, 2.0 = wide stereo.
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
    /// Reference calibration level in dB SPL (default 80 dB).
    pub reference_spl_db: f64,
    /// Current listening level in dB SPL (40..90 dB); lower levels add Fletcher-Munson contour.
    pub listening_spl_db: f64,
    /// Compensation scaling strength (0.0..1.0).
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
    /// Threshold in dBFS (-48..0).
    pub threshold_db: f64,
    /// Compression ratio (1.0..20.0).
    pub ratio: f64,
    /// Attack time in milliseconds (0.5..100).
    pub attack_ms: f64,
    /// Release time in milliseconds (20..1000).
    pub release_ms: f64,
    /// Soft knee width in dB (0..24).
    pub knee_db: f64,
    /// Makeup gain in dB (-6..24).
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
    /// Dry/wet mix (0.0 = dry, 1.0 = 100% convolved).
    pub dry_wet: f64,
    /// Output trim in dB (-24..24).
    pub gain_db: f64,
    /// Optional mono/stereo impulse response taps loaded into memory (interleaved stereo, max 16384 frames).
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
    /// Stereo balance: -1.0 = full left, 0.0 = center, +1.0 = full right.
    pub balance: f64,
    /// Left channel delay in milliseconds (0.0..50.0).
    pub left_delay_ms: f64,
    /// Right channel delay in milliseconds (0.0..50.0).
    pub right_delay_ms: f64,
    /// Sum stereo to mono (0.5*(L+R)).
    pub mono: bool,
    /// Swap left and right channels.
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
