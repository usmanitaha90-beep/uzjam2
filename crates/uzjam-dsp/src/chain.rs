//! Complete, modular, user-reorderable, real-time-safe stereo DSP signal chain.
//!
//! All memory buffers (biquad banks, delay lines, convolution buffers, limiter ring buffer)
//! are pre-allocated when constructing `DspChainProcessor::from_profile`. Calling
//! `process_stereo_frame` or `process_interleaved_stereo` performs zero heap allocations
//! and zero blocking synchronization.

use crate::{
    analyze_headroom, coefficients, db_to_linear, runtime_effective_filters, BiquadCoefficients,
    BiquadState, DspError, RuntimeFilter, StereoLimiter, HEADROOM_SCAN_POINTS,
};
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use uzjam_core::{
    filter_cascade_stages, BassEnhancerConfig, ChannelMode, ChannelRoutingConfig, CompressorConfig,
    ConvolutionConfig, CrossfeedConfig, DspModuleId, EqFilter, FilterKind, LoudnessCompConfig,
    StereoWidthConfig, UzjamProfile, GRAPHIC_EQ_FREQUENCIES_HZ,
};

const MAX_DELAY_MS: f64 = 50.0;
const MAX_CONVOLUTION_TAPS: usize = 4096;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DspChainTelemetry {
    pub input_peak_dbfs: [f32; 2],
    pub output_peak_dbfs: [f32; 2],
    pub compressor_gr_db: f32,
    pub limiter_gr_db: f32,
    pub latency_frames: u32,
}

impl Default for DspChainTelemetry {
    fn default() -> Self {
        Self {
            input_peak_dbfs: [-120.0; 2],
            output_peak_dbfs: [-120.0; 2],
            compressor_gr_db: 0.0,
            limiter_gr_db: 0.0,
            latency_frames: 0,
        }
    }
}

#[derive(Debug)]
pub struct SharedChainMeter {
    input_peak: [AtomicU32; 2],
    output_peak: [AtomicU32; 2],
    compressor_gr: AtomicU32,
    limiter_gr: AtomicU32,
    latency_frames: AtomicU32,
}

impl Default for SharedChainMeter {
    fn default() -> Self {
        Self::new()
    }
}

impl SharedChainMeter {
    pub fn new() -> Self {
        Self {
            input_peak: [
                AtomicU32::new((-120.0_f32).to_bits()),
                AtomicU32::new((-120.0_f32).to_bits()),
            ],
            output_peak: [
                AtomicU32::new((-120.0_f32).to_bits()),
                AtomicU32::new((-120.0_f32).to_bits()),
            ],
            compressor_gr: AtomicU32::new(0.0_f32.to_bits()),
            limiter_gr: AtomicU32::new(0.0_f32.to_bits()),
            latency_frames: AtomicU32::new(0),
        }
    }

    pub fn snapshot(&self) -> DspChainTelemetry {
        DspChainTelemetry {
            input_peak_dbfs: [
                f32::from_bits(self.input_peak[0].load(Ordering::Relaxed)),
                f32::from_bits(self.input_peak[1].load(Ordering::Relaxed)),
            ],
            output_peak_dbfs: [
                f32::from_bits(self.output_peak[0].load(Ordering::Relaxed)),
                f32::from_bits(self.output_peak[1].load(Ordering::Relaxed)),
            ],
            compressor_gr_db: f32::from_bits(self.compressor_gr.load(Ordering::Relaxed)),
            limiter_gr_db: f32::from_bits(self.limiter_gr.load(Ordering::Relaxed)),
            latency_frames: self.latency_frames.load(Ordering::Relaxed),
        }
    }
}

#[derive(Debug, Clone)]
struct BassEnhancerStage {
    enabled: bool,
    lp_coeff: BiquadCoefficients,
    hp_coeff: BiquadCoefficients,
    lp_l: BiquadState,
    lp_r: BiquadState,
    hp_l: BiquadState,
    hp_r: BiquadState,
    boost_gain: f64,
    harmonics_mix: f64,
    tightness: f64,
}

impl BassEnhancerStage {
    fn new(cfg: &BassEnhancerConfig, sr: f64) -> Self {
        let freq = cfg.frequency_hz.clamp(40.0, 220.0);
        let lp_filter = EqFilter {
            id: "bass-lp".into(),
            enabled: true,
            kind: FilterKind::LowPass,
            frequency_hz: freq,
            gain_db: 0.0,
            q: 0.707,
            channel: ChannelMode::Stereo,
            slope_db_per_oct: None,
        };
        let hp_freq = 18.0 + cfg.tightness.clamp(0.0, 1.0) * 18.0;
        let hp_filter = EqFilter {
            id: "bass-hp".into(),
            enabled: true,
            kind: FilterKind::HighPass,
            frequency_hz: hp_freq,
            gain_db: 0.0,
            q: 0.707,
            channel: ChannelMode::Stereo,
            slope_db_per_oct: None,
        };
        let lp_coeff = coefficients(&lp_filter, sr).unwrap_or(BiquadCoefficients {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
        });
        let hp_coeff = coefficients(&hp_filter, sr).unwrap_or(BiquadCoefficients {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
        });
        let boost_linear = db_to_linear(cfg.gain_db.clamp(0.0, 15.0)) - 1.0;
        Self {
            enabled: cfg.enabled && (cfg.gain_db.abs() > 0.01 || cfg.harmonics_mix > 0.01),
            lp_coeff,
            hp_coeff,
            lp_l: BiquadState::default(),
            lp_r: BiquadState::default(),
            hp_l: BiquadState::default(),
            hp_r: BiquadState::default(),
            boost_gain: boost_linear.max(0.0),
            harmonics_mix: cfg.harmonics_mix.clamp(0.0, 1.0),
            tightness: cfg.tightness.clamp(0.0, 1.0),
        }
    }

    #[inline]
    fn process(&mut self, left: f64, right: f64) -> (f64, f64) {
        if !self.enabled {
            return (left, right);
        }
        let clean_l = if self.tightness > 0.05 {
            self.hp_l.process(left, self.hp_coeff)
        } else {
            left
        };
        let clean_r = if self.tightness > 0.05 {
            self.hp_r.process(right, self.hp_coeff)
        } else {
            right
        };
        let sub_l = self.lp_l.process(clean_l, self.lp_coeff);
        let sub_r = self.lp_r.process(clean_r, self.lp_coeff);
        // Gentle warm harmonic generation (odd + subtle asymmetric soft clipping)
        let sat_l = (sub_l * 2.2).tanh() - sub_l;
        let sat_r = (sub_r * 2.2).tanh() - sub_r;
        let out_l = clean_l + sub_l * self.boost_gain + sat_l * self.harmonics_mix * 0.35;
        let out_r = clean_r + sub_r * self.boost_gain + sat_r * self.harmonics_mix * 0.35;
        (out_l, out_r)
    }
}

#[derive(Debug, Clone)]
struct CrossfeedStage {
    enabled: bool,
    // One-pole low-pass crossfeed network (BS2B-inspired Bauer stereophonic-to-binaural filter)
    a0_lo: f64,
    b1_lo: f64,
    a0_hi: f64,
    a1_hi: f64,
    b1_hi: f64,
    lo_l: f64,
    lo_r: f64,
    hi_in_l: f64,
    hi_in_r: f64,
    hi_out_l: f64,
    hi_out_r: f64,
}

impl CrossfeedStage {
    fn new(cfg: &CrossfeedConfig, sr: f64) -> Self {
        let fc = cfg.cutoff_hz.clamp(300.0, 2_000.0);
        let feed_db = cfg.feed_db.clamp(1.0, 15.0);
        let g_lo = db_to_linear(-feed_db);
        let g_hi = 1.0 - g_lo * 0.5;
        let x = (-2.0 * PI * fc / sr).exp();
        let b1_lo = x;
        let a0_lo = g_lo * (1.0 - x);
        // Complementary high-shelf direct path to preserve tonal balance
        let b1_hi = x;
        let a0_hi = 1.0 - g_hi * (1.0 - x) * 0.5;
        let a1_hi = -x * g_hi;
        Self {
            enabled: cfg.enabled,
            a0_lo,
            b1_lo,
            a0_hi,
            a1_hi,
            b1_hi,
            lo_l: 0.0,
            lo_r: 0.0,
            hi_in_l: 0.0,
            hi_in_r: 0.0,
            hi_out_l: 0.0,
            hi_out_r: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, left: f64, right: f64) -> (f64, f64) {
        if !self.enabled {
            return (left, right);
        }
        // Direct high-shelf weighted path
        let dir_l = self.a0_hi * left + self.a1_hi * self.hi_in_l + self.b1_hi * self.hi_out_l;
        let dir_r = self.a0_hi * right + self.a1_hi * self.hi_in_r + self.b1_hi * self.hi_out_r;
        self.hi_in_l = left;
        self.hi_in_r = right;
        self.hi_out_l = dir_l;
        self.hi_out_r = dir_r;

        // Low-passed cross-channel path
        let cross_from_r = self.a0_lo * right + self.b1_lo * self.lo_r;
        let cross_from_l = self.a0_lo * left + self.b1_lo * self.lo_l;
        self.lo_r = cross_from_r;
        self.lo_l = cross_from_l;

        // Normalize steady-state DC sum so tonal level remains transparent
        let norm = 1.0 / (1.0 + (self.a0_lo / (1.0 - self.b1_lo).max(1e-6)));
        ((left + cross_from_r) * norm, (right + cross_from_l) * norm)
    }
}

#[derive(Debug, Clone)]
struct StereoWidthStage {
    enabled: bool,
    width: f64,
}

impl StereoWidthStage {
    fn new(cfg: &StereoWidthConfig) -> Self {
        Self {
            enabled: cfg.enabled && (cfg.width - 1.0).abs() > 1e-4,
            width: cfg.width.clamp(0.0, 2.5),
        }
    }

    #[inline]
    fn process(&self, left: f64, right: f64) -> (f64, f64) {
        if !self.enabled {
            return (left, right);
        }
        let mid = 0.5 * (left + right);
        let side = 0.5 * (left - right) * self.width;
        (mid + side, mid - side)
    }
}

#[derive(Debug, Clone)]
struct LoudnessStage {
    enabled: bool,
    low_c: BiquadCoefficients,
    high_c: BiquadCoefficients,
    low_l: BiquadState,
    low_r: BiquadState,
    high_l: BiquadState,
    high_r: BiquadState,
}

impl LoudnessStage {
    fn new(cfg: &LoudnessCompConfig, sr: f64) -> Self {
        let delta = (cfg.reference_spl_db - cfg.listening_spl_db).clamp(0.0, 40.0);
        let strength = cfg.strength.clamp(0.0, 1.0);
        // ISO 226 approximate low-level loudness compensation: bass rises ~0.35 dB per dB below ref, treble ~0.12 dB
        let bass_boost = (delta * 0.35 * strength).clamp(0.0, 12.0);
        let treble_boost = (delta * 0.12 * strength).clamp(0.0, 6.0);
        let active = cfg.enabled && (bass_boost > 0.05 || treble_boost > 0.05);
        let low_f = EqFilter {
            id: "loud-low".into(),
            enabled: true,
            kind: FilterKind::LowShelf,
            frequency_hz: 110.0,
            gain_db: bass_boost,
            q: 0.707,
            channel: ChannelMode::Stereo,
            slope_db_per_oct: None,
        };
        let high_f = EqFilter {
            id: "loud-high".into(),
            enabled: true,
            kind: FilterKind::HighShelf,
            frequency_hz: 7500.0,
            gain_db: treble_boost,
            q: 0.707,
            channel: ChannelMode::Stereo,
            slope_db_per_oct: None,
        };
        let identity = BiquadCoefficients {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
        };
        Self {
            enabled: active,
            low_c: coefficients(&low_f, sr).unwrap_or(identity),
            high_c: coefficients(&high_f, sr).unwrap_or(identity),
            low_l: BiquadState::default(),
            low_r: BiquadState::default(),
            high_l: BiquadState::default(),
            high_r: BiquadState::default(),
        }
    }

    #[inline]
    fn process(&mut self, left: f64, right: f64) -> (f64, f64) {
        if !self.enabled {
            return (left, right);
        }
        let l = self.high_l.process(self.low_l.process(left, self.low_c), self.high_c);
        let r = self.high_r.process(self.low_r.process(right, self.low_c), self.high_c);
        (l, r)
    }
}

#[derive(Debug, Clone)]
struct CompressorStage {
    enabled: bool,
    threshold_db: f64,
    ratio: f64,
    knee_db: f64,
    attack_coeff: f64,
    release_coeff: f64,
    makeup_linear: f64,
    envelope_db: f64,
    last_gr_db: f64,
}

impl CompressorStage {
    fn new(cfg: &CompressorConfig, sr: f64) -> Self {
        let attack_s = (cfg.attack_ms.clamp(0.5, 250.0)) * 0.001;
        let release_s = (cfg.release_ms.clamp(10.0, 2000.0)) * 0.001;
        Self {
            enabled: cfg.enabled,
            threshold_db: cfg.threshold_db.clamp(-60.0, 0.0),
            ratio: cfg.ratio.clamp(1.0, 20.0),
            knee_db: cfg.knee_db.clamp(0.0, 24.0),
            attack_coeff: (-1.0 / (sr * attack_s)).exp(),
            release_coeff: (-1.0 / (sr * release_s)).exp(),
            makeup_linear: db_to_linear(cfg.makeup_gain_db.clamp(-12.0, 24.0)),
            envelope_db: 0.0,
            last_gr_db: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, left: f64, right: f64) -> (f64, f64) {
        if !self.enabled {
            self.last_gr_db = 0.0;
            return (left, right);
        }
        let level = left.abs().max(right.abs()).max(1.0e-6);
        let input_db = 20.0 * level.log10();

        // Soft-knee static gain computer (desired_gr_db <= 0.0)
        let over = input_db - self.threshold_db;
        let half_knee = self.knee_db * 0.5;
        let desired_gr_db = if self.knee_db > 0.01 && over > -half_knee && over < half_knee {
            let x = over + half_knee;
            ((1.0 / self.ratio) - 1.0) * (x * x) / (2.0 * self.knee_db)
        } else if over >= half_knee {
            ((1.0 / self.ratio) - 1.0) * over
        } else {
            0.0
        };

        // Smooth gain reduction envelope (0 dB = no reduction, negative = attenuation)
        if desired_gr_db < self.envelope_db {
            self.envelope_db =
                self.attack_coeff * self.envelope_db + (1.0 - self.attack_coeff) * desired_gr_db;
        } else {
            self.envelope_db =
                self.release_coeff * self.envelope_db + (1.0 - self.release_coeff) * desired_gr_db;
        }
        self.last_gr_db = self.envelope_db;
        let gain = db_to_linear(self.envelope_db) * self.makeup_linear;
        (left * gain, right * gain)
    }
}

#[derive(Debug, Clone)]
struct ConvolutionStage {
    enabled: bool,
    taps_l: Vec<f32>,
    taps_r: Vec<f32>,
    ring_l: Vec<f32>,
    ring_r: Vec<f32>,
    write_pos: usize,
    dry_wet: f64,
    gain_linear: f64,
}

impl ConvolutionStage {
    fn new(cfg: &ConvolutionConfig) -> Self {
        let mut taps_l = cfg.impulse_left.clone().unwrap_or_default();
        let mut taps_r = cfg
            .impulse_right
            .clone()
            .unwrap_or_else(|| taps_l.clone());
        taps_l.truncate(MAX_CONVOLUTION_TAPS);
        taps_r.truncate(MAX_CONVOLUTION_TAPS);
        let len = taps_l.len().max(taps_r.len());
        if taps_l.len() < len {
            taps_l.resize(len, 0.0);
        }
        if taps_r.len() < len {
            taps_r.resize(len, 0.0);
        }
        let enabled = cfg.enabled && len > 0;
        Self {
            enabled,
            taps_l,
            taps_r,
            ring_l: vec![0.0; len.max(1)],
            ring_r: vec![0.0; len.max(1)],
            write_pos: 0,
            dry_wet: cfg.dry_wet.clamp(0.0, 1.0),
            gain_linear: db_to_linear(cfg.gain_db.clamp(-24.0, 24.0)),
        }
    }

    #[inline]
    fn process(&mut self, left: f64, right: f64) -> (f64, f64) {
        if !self.enabled {
            return (left, right);
        }
        let n = self.taps_l.len();
        self.ring_l[self.write_pos] = left as f32;
        self.ring_r[self.write_pos] = right as f32;
        let mut acc_l = 0.0_f64;
        let mut acc_r = 0.0_f64;
        let mut idx = self.write_pos;
        for tap_i in 0..n {
            acc_l += f64::from(self.ring_l[idx]) * f64::from(self.taps_l[tap_i]);
            acc_r += f64::from(self.ring_r[idx]) * f64::from(self.taps_r[tap_i]);
            if idx == 0 {
                idx = n - 1;
            } else {
                idx -= 1;
            }
        }
        self.write_pos = (self.write_pos + 1) % n;
        let wet = self.dry_wet;
        let dry = 1.0 - wet;
        (
            (dry * left + wet * acc_l) * self.gain_linear,
            (dry * right + wet * acc_r) * self.gain_linear,
        )
    }
}

#[derive(Debug, Clone)]
struct ChannelRoutingStage {
    enabled: bool,
    left_gain: f64,
    right_gain: f64,
    mono: bool,
    swap_lr: bool,
    delay_l_buf: Vec<f64>,
    delay_r_buf: Vec<f64>,
    delay_l_frames: usize,
    delay_r_frames: usize,
    pos_l: usize,
    pos_r: usize,
}

impl ChannelRoutingStage {
    fn new(cfg: &ChannelRoutingConfig, sr: f64) -> Self {
        let bal = cfg.balance.clamp(-1.0, 1.0);
        // Constant-power balance attenuation
        let left_gain = if bal > 0.0 {
            ((1.0 - bal) * PI * 0.5).sin()
        } else {
            1.0
        };
        let right_gain = if bal < 0.0 {
            ((1.0 + bal) * PI * 0.5).sin()
        } else {
            1.0
        };
        let delay_l_frames = (cfg.left_delay_ms.clamp(0.0, MAX_DELAY_MS) * sr / 1000.0).round() as usize;
        let delay_r_frames = (cfg.right_delay_ms.clamp(0.0, MAX_DELAY_MS) * sr / 1000.0).round() as usize;
        Self {
            enabled: cfg.enabled && !cfg.is_neutral(),
            left_gain,
            right_gain,
            mono: cfg.mono,
            swap_lr: cfg.swap_lr,
            delay_l_buf: vec![0.0; delay_l_frames.max(1)],
            delay_r_buf: vec![0.0; delay_r_frames.max(1)],
            delay_l_frames,
            delay_r_frames,
            pos_l: 0,
            pos_r: 0,
        }
    }

    #[inline]
    fn process(&mut self, left: f64, right: f64) -> (f64, f64) {
        if !self.enabled {
            return (left, right);
        }
        let (mut l, mut r) = if self.swap_lr {
            (right, left)
        } else {
            (left, right)
        };
        if self.mono {
            let m = 0.5 * (l + r);
            l = m;
            r = m;
        }
        l *= self.left_gain;
        r *= self.right_gain;

        if self.delay_l_frames > 0 {
            let out_l = self.delay_l_buf[self.pos_l];
            self.delay_l_buf[self.pos_l] = l;
            self.pos_l = (self.pos_l + 1) % self.delay_l_frames;
            l = out_l;
        }
        if self.delay_r_frames > 0 {
            let out_r = self.delay_r_buf[self.pos_r];
            self.delay_r_buf[self.pos_r] = r;
            self.pos_r = (self.pos_r + 1) % self.delay_r_frames;
            r = out_r;
        }
        (l, r)
    }
}

/// Complete, user-reorderable, real-time-safe modular DSP chain processor.
#[derive(Debug, Clone)]
pub struct DspChainProcessor {
    bypassed: bool,
    module_order: Vec<DspModuleId>,
    preamp_linear: f64,
    graphic_filters: Vec<RuntimeFilter>,
    parametric_filters: Vec<RuntimeFilter>,
    bass_enhancer: BassEnhancerStage,
    crossfeed: CrossfeedStage,
    stereo_width: StereoWidthStage,
    loudness: LoudnessStage,
    compressor: CompressorStage,
    convolution: ConvolutionStage,
    channel_routing: ChannelRoutingStage,
    limiter: StereoLimiter,
    meter: Option<Arc<SharedChainMeter>>,
}

impl DspChainProcessor {
    pub fn from_profile(profile: &UzjamProfile, sample_rate_hz: f64) -> Result<Self, DspError> {
        Self::from_profile_with_meter(profile, sample_rate_hz, None)
    }

    pub fn from_profile_with_meter(
        profile: &UzjamProfile,
        sample_rate_hz: f64,
        meter: Option<Arc<SharedChainMeter>>,
    ) -> Result<Self, DspError> {
        let headroom = analyze_headroom(profile, sample_rate_hz, HEADROOM_SCAN_POINTS)?;
        let effective_filters = runtime_effective_filters(profile, headroom.smoothing_factor);

        // Build Graphic EQ + Basic macro filters
        let mut graphic_filters = Vec::new();
        if profile.dsp.enabled && profile.dsp.chain.graphic_eq.enabled {
            let geq = &profile.dsp.chain.graphic_eq;
            for (idx, &gain_db) in geq.bands_db.iter().enumerate() {
                if gain_db.abs() > 0.01 {
                    let f = EqFilter {
                        id: format!("geq-{idx}"),
                        enabled: true,
                        kind: FilterKind::Peak,
                        frequency_hz: GRAPHIC_EQ_FREQUENCIES_HZ[idx],
                        gain_db,
                        q: 1.414,
                        channel: ChannelMode::Stereo,
                        slope_db_per_oct: None,
                    };
                    graphic_filters.push(RuntimeFilter {
                        coefficients: coefficients(&f, sample_rate_hz)?,
                        channel: ChannelMode::Stereo,
                        left: BiquadState::default(),
                        right: BiquadState::default(),
                    });
                }
            }
            let macros = [
                (FilterKind::LowShelf, 55.0, geq.sub_bass_db, 0.707),
                (FilterKind::Peak, 110.0, geq.bass_db, 1.1),
                (FilterKind::Peak, 1000.0, geq.midrange_db, 0.9),
                (FilterKind::HighShelf, 8500.0, geq.treble_db, 0.707),
                (FilterKind::Peak, 2800.0, geq.vocal_clarity_db, 1.25),
            ];
            for (i, (kind, freq, gain_db, q)) in macros.into_iter().enumerate() {
                if gain_db.abs() > 0.01 {
                    let f = EqFilter {
                        id: format!("macro-{i}"),
                        enabled: true,
                        kind,
                        frequency_hz: freq,
                        gain_db,
                        q,
                        channel: ChannelMode::Stereo,
                        slope_db_per_oct: None,
                    };
                    graphic_filters.push(RuntimeFilter {
                        coefficients: coefficients(&f, sample_rate_hz)?,
                        channel: ChannelMode::Stereo,
                        left: BiquadState::default(),
                        right: BiquadState::default(),
                    });
                }
            }
        }

        // Build Parametric EQ filters with multi-stage slope cascading
        let mut parametric_filters = Vec::new();
        if profile.dsp.enabled {
            for filter in effective_filters.iter().filter(|f| f.enabled) {
                let stages = filter_cascade_stages(filter);
                let coeffs = coefficients(filter, sample_rate_hz)?;
                for _ in 0..stages {
                    parametric_filters.push(RuntimeFilter {
                        coefficients: coeffs,
                        channel: filter.channel,
                        left: BiquadState::default(),
                        right: BiquadState::default(),
                    });
                }
            }
        }

        let order = if profile.dsp.chain.module_order.is_empty() {
            DspModuleId::default_order()
        } else {
            profile.dsp.chain.module_order.clone()
        };

        let limiter = StereoLimiter::new(
            profile.dsp.enabled && profile.dsp.limiter_enabled,
            profile.dsp.safety_margin_db,
            sample_rate_hz,
        );
        if let Some(m) = &meter {
            m.latency_frames
                .store(limiter.latency_frames() as u32, Ordering::Relaxed);
        }

        Ok(Self {
            bypassed: !profile.dsp.enabled,
            module_order: order,
            preamp_linear: headroom.effective_preamp_linear,
            graphic_filters,
            parametric_filters,
            bass_enhancer: BassEnhancerStage::new(&profile.dsp.chain.bass_enhancer, sample_rate_hz),
            crossfeed: CrossfeedStage::new(&profile.dsp.chain.crossfeed, sample_rate_hz),
            stereo_width: StereoWidthStage::new(&profile.dsp.chain.stereo_width),
            loudness: LoudnessStage::new(&profile.dsp.chain.loudness_compensation, sample_rate_hz),
            compressor: CompressorStage::new(&profile.dsp.chain.compressor, sample_rate_hz),
            convolution: ConvolutionStage::new(&profile.dsp.chain.convolution),
            channel_routing: ChannelRoutingStage::new(
                &profile.dsp.chain.channel_routing,
                sample_rate_hz,
            ),
            limiter,
            meter,
        })
    }

    pub fn latency_frames(&self) -> usize {
        self.limiter.latency_frames()
    }

    pub fn compressor_gain_reduction_db(&self) -> f64 {
        self.compressor.last_gr_db
    }

    pub fn limiter_gain_reduction_db(&self) -> f64 {
        self.limiter.last_gain_reduction_db()
    }

    #[inline]
    pub fn process_stereo_frame(&mut self, left: f32, right: f32) -> (f32, f32) {
        if self.bypassed {
            return (left, right);
        }
        let mut l = f64::from(left);
        let mut r = f64::from(right);

        for i in 0..self.module_order.len() {
            match self.module_order[i] {
                DspModuleId::Preamp => {
                    l *= self.preamp_linear;
                    r *= self.preamp_linear;
                }
                DspModuleId::GraphicEq => {
                    for filter in &mut self.graphic_filters {
                        l = filter.left.process(l, filter.coefficients);
                        r = filter.right.process(r, filter.coefficients);
                    }
                }
                DspModuleId::ParametricEq => {
                    for filter in &mut self.parametric_filters {
                        if filter.channel.applies_to_left() {
                            l = filter.left.process(l, filter.coefficients);
                        }
                        if filter.channel.applies_to_right() {
                            r = filter.right.process(r, filter.coefficients);
                        }
                    }
                }
                DspModuleId::BassEnhancer => {
                    let out = self.bass_enhancer.process(l, r);
                    l = out.0;
                    r = out.1;
                }
                DspModuleId::Crossfeed => {
                    let out = self.crossfeed.process(l, r);
                    l = out.0;
                    r = out.1;
                }
                DspModuleId::StereoWidth => {
                    let out = self.stereo_width.process(l, r);
                    l = out.0;
                    r = out.1;
                }
                DspModuleId::LoudnessCompensation => {
                    let out = self.loudness.process(l, r);
                    l = out.0;
                    r = out.1;
                }
                DspModuleId::Compressor => {
                    let out = self.compressor.process(l, r);
                    l = out.0;
                    r = out.1;
                }
                DspModuleId::Convolution => {
                    let out = self.convolution.process(l, r);
                    l = out.0;
                    r = out.1;
                }
                DspModuleId::ChannelRouting => {
                    let out = self.channel_routing.process(l, r);
                    l = out.0;
                    r = out.1;
                }
                DspModuleId::Limiter => {
                    let (ll, rr) = self.limiter.process(l as f32, r as f32);
                    l = f64::from(ll);
                    r = f64::from(rr);
                }
            }
        }
        (l as f32, r as f32)
    }

    pub fn process_interleaved_stereo(&mut self, samples: &mut [f32]) {
        let mut in_peak = [0.0_f32; 2];
        let mut out_peak = [0.0_f32; 2];
        let (frames, _) = samples.as_chunks_mut::<2>();
        for frame in frames {
            in_peak[0] = in_peak[0].max(frame[0].abs());
            in_peak[1] = in_peak[1].max(frame[1].abs());
            let (l, r) = self.process_stereo_frame(frame[0], frame[1]);
            frame[0] = l;
            frame[1] = r;
            out_peak[0] = out_peak[0].max(l.abs());
            out_peak[1] = out_peak[1].max(r.abs());
        }
        if let Some(m) = &self.meter {
            for ch in 0..2 {
                let in_db = if in_peak[ch] > 1e-6 {
                    20.0 * in_peak[ch].log10()
                } else {
                    -120.0
                };
                let out_db = if out_peak[ch] > 1e-6 {
                    20.0 * out_peak[ch].log10()
                } else {
                    -120.0
                };
                m.input_peak[ch].store(in_db.to_bits(), Ordering::Relaxed);
                m.output_peak[ch].store(out_db.to_bits(), Ordering::Relaxed);
            }
            m.compressor_gr
                .store((self.compressor.last_gr_db as f32).to_bits(), Ordering::Relaxed);
            m.limiter_gr.store(
                (self.limiter.last_gain_reduction_db() as f32).to_bits(),
                Ordering::Relaxed,
            );
        }
    }
}

/// Parses a standard PCM/Float32 WAV impulse response file into stereo float taps (normalized).
pub fn parse_wav_impulse_response(bytes: &[u8]) -> Result<(Vec<f32>, Vec<f32>, u32), String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("File is not a valid RIFF WAVE impulse response.".into());
    }
    let mut offset = 12usize;
    let mut audio_format = 0u16;
    let mut channels = 0u16;
    let mut sample_rate = 0u32;
    let mut bits_per_sample = 0u16;
    let mut data_slice: Option<&[u8]> = None;

    while offset + 8 <= bytes.len() {
        let chunk_id = &bytes[offset..offset + 4];
        let chunk_size = u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().unwrap()) as usize;
        let data_start = offset + 8;
        let data_end = (data_start + chunk_size).min(bytes.len());
        if chunk_id == b"fmt " && chunk_size >= 16 {
            audio_format = u16::from_le_bytes(bytes[data_start..data_start + 2].try_into().unwrap());
            channels = u16::from_le_bytes(bytes[data_start + 2..data_start + 4].try_into().unwrap());
            sample_rate = u32::from_le_bytes(bytes[data_start + 4..data_start + 8].try_into().unwrap());
            bits_per_sample = u16::from_le_bytes(bytes[data_start + 14..data_start + 16].try_into().unwrap());
        } else if chunk_id == b"data" {
            data_slice = Some(&bytes[data_start..data_end]);
        }
        offset = data_start + chunk_size + (chunk_size % 2);
    }

    let data = data_slice.ok_or_else(|| "WAV file has no audio data chunk.".to_string())?;
    if channels == 0 || channels > 2 {
        return Err(format!("Impulse response must be mono or stereo (got {channels} channels)."));
    }

    let bytes_per_sample = (bits_per_sample / 8) as usize;
    if bytes_per_sample == 0 {
        return Err("Invalid WAV bit depth.".into());
    }
    let frame_stride = bytes_per_sample * channels as usize;
    let total_frames = (data.len() / frame_stride).min(MAX_CONVOLUTION_TAPS);
    let mut left = Vec::with_capacity(total_frames);
    let mut right = Vec::with_capacity(total_frames);

    for f in 0..total_frames {
        let base = f * frame_stride;
        let read_ch = |ch: usize| -> Result<f32, String> {
            let p = base + ch * bytes_per_sample;
            match (audio_format, bits_per_sample) {
                (1, 16) => {
                    let v = i16::from_le_bytes(data[p..p + 2].try_into().unwrap());
                    Ok(f32::from(v) / 32768.0)
                }
                (1, 24) => {
                    let b0 = data[p] as i32;
                    let b1 = (data[p + 1] as i32) << 8;
                    let b2 = (data[p + 2] as i8 as i32) << 16;
                    Ok((b0 | b1 | b2) as f32 / 8_388_608.0)
                }
                (1, 32) => {
                    let v = i32::from_le_bytes(data[p..p + 4].try_into().unwrap());
                    Ok(v as f32 / 2_147_483_648.0)
                }
                (3, 32) => Ok(f32::from_le_bytes(data[p..p + 4].try_into().unwrap())),
                _ => Err(format!(
                    "Unsupported WAV format {audio_format} / {bits_per_sample}-bit (use 16/24/32-bit PCM or 32-bit float)."
                )),
            }
        };
        let l = read_ch(0)?;
        let r = if channels == 2 { read_ch(1)? } else { l };
        left.push(l);
        right.push(r);
    }

    Ok((left, right, sample_rate))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;
    use uzjam_core::{DspSettings, HeadroomMode, ProfileMetadata, PROFILE_SCHEMA_VERSION};

    fn base_profile() -> UzjamProfile {
        UzjamProfile {
            schema_version: PROFILE_SCHEMA_VERSION,
            id: "chain-test".into(),
            name: "Chain Test".into(),
            filters: vec![],
            dsp: DspSettings {
                headroom_mode: HeadroomMode::Off,
                ..DspSettings::default()
            },
            target: None,
            device_binding: None,
            metadata: ProfileMetadata {
                created_at_utc: "2026-12-16T00:00:00Z".into(),
                modified_at_utc: "2026-12-16T00:00:00Z".into(),
                source: None,
            },
        }
    }

    #[test]
    fn channel_routing_swaps_and_delays_accurately() {
        let mut p = base_profile();
        p.dsp.chain.channel_routing.enabled = true;
        p.dsp.chain.channel_routing.swap_lr = true;
        p.dsp.chain.channel_routing.left_delay_ms = 1.0; // 48 frames at 48 kHz
        let mut proc = DspChainProcessor::from_profile(&p, 48_000.0).unwrap();
        // Send impulse on right channel (swapped to left, then delayed 48 frames)
        let mut out_l = Vec::new();
        for i in 0..64 {
            let (l, r) = proc.process_stereo_frame(0.0, if i == 0 { 1.0 } else { 0.0 });
            out_l.push(l);
            assert!(r.abs() < 1e-6);
        }
        assert!((out_l[48] - 1.0).abs() < 1e-5);
        assert!(out_l[0].abs() < 1e-6);
    }

    #[test]
    fn stereo_width_zero_collapses_to_mono() {
        let mut p = base_profile();
        p.dsp.chain.stereo_width.enabled = true;
        p.dsp.chain.stereo_width.width = 0.0;
        let mut proc = DspChainProcessor::from_profile(&p, 48_000.0).unwrap();
        let (l, r) = proc.process_stereo_frame(0.8, -0.2);
        assert!((l - 0.3).abs() < 1e-5);
        assert!((r - 0.3).abs() < 1e-5);
    }

    #[test]
    fn compressor_reduces_signal_above_threshold() {
        let mut p = base_profile();
        p.dsp.chain.compressor.enabled = true;
        p.dsp.chain.compressor.threshold_db = -18.0;
        p.dsp.chain.compressor.ratio = 4.0;
        p.dsp.chain.compressor.attack_ms = 1.0;
        p.dsp.chain.compressor.knee_db = 0.0;
        let mut proc = DspChainProcessor::from_profile(&p, 48_000.0).unwrap();
        let mut last_peak = 0.0_f32;
        for i in 0..4800 {
            let s = (TAU * 1_000.0 * i as f64 / 48_000.0).sin() as f32 * 0.5; // -6 dBFS (12 dB over -18)
            let (l, _) = proc.process_stereo_frame(s, s);
            if i > 4000 {
                last_peak = last_peak.max(l.abs());
            }
        }
        // 12 dB over at 4:1 => ~9 dB reduction => output peak around -15 dBFS (~0.178)
        let out_db = 20.0 * (last_peak as f64).log10();
        assert!(out_db < -12.0 && out_db > -18.0, "out_db was {out_db}");
        assert!(proc.compressor_gain_reduction_db() < -6.0);
    }

    #[test]
    fn crossfeed_blends_low_frequencies_to_opposite_ear() {
        let mut p = base_profile();
        p.dsp.chain.crossfeed.enabled = true;
        p.dsp.chain.crossfeed.cutoff_hz = 700.0;
        p.dsp.chain.crossfeed.feed_db = 4.5;
        let mut proc = DspChainProcessor::from_profile(&p, 48_000.0).unwrap();
        let mut right_peak = 0.0_f32;
        for i in 0..4000 {
            let s = (TAU * 150.0 * i as f64 / 48_000.0).sin() as f32 * 0.5;
            let (_, r) = proc.process_stereo_frame(s, 0.0);
            if i > 2000 {
                right_peak = right_peak.max(r.abs());
            }
        }
        assert!(right_peak > 0.1, "expected audible crossfeed on right channel, got {right_peak}");
    }

    #[test]
    fn convolution_impulse_unit_delay_matches_exact_sample() {
        let mut p = base_profile();
        p.dsp.chain.convolution.enabled = true;
        p.dsp.chain.convolution.dry_wet = 1.0;
        p.dsp.chain.convolution.impulse_left = Some(vec![0.0, 0.0, 0.5]);
        p.dsp.chain.convolution.impulse_right = Some(vec![0.0, 0.25, 0.0]);
        let mut proc = DspChainProcessor::from_profile(&p, 48_000.0).unwrap();
        let outs: Vec<(f32, f32)> = (0..5)
            .map(|i| proc.process_stereo_frame(if i == 0 { 1.0 } else { 0.0 }, if i == 0 { 1.0 } else { 0.0 }))
            .collect();
        assert!((outs[2].0 - 0.5).abs() < 1e-6);
        assert!((outs[1].1 - 0.25).abs() < 1e-6);
    }

    #[test]
    fn graphic_eq_boosts_1khz_accurately() {
        let mut p = base_profile();
        p.dsp.chain.graphic_eq.enabled = true;
        p.dsp.chain.graphic_eq.bands_db[5] = 6.0; // 1000 Hz band
        let mut proc = DspChainProcessor::from_profile(&p, 48_000.0).unwrap();
        let mut peak = 0.0_f32;
        for i in 0..4800 {
            let s = (TAU * 1_000.0 * i as f64 / 48_000.0).sin() as f32 * 0.25;
            let (l, _) = proc.process_stereo_frame(s, s);
            if i > 2400 {
                peak = peak.max(l.abs());
            }
        }
        let gain_db = 20.0 * (peak as f64 / 0.25).log10();
        assert!((gain_db - 6.0).abs() < 0.15, "expected ~+6 dB, got {gain_db}");
    }
}
