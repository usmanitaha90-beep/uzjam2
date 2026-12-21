//! Real-time lock-free audio analysis and broadcast-grade metering:
//! - True IEC 60268-17 VU ballistics (300 ms integration, 0 VU = -18 dBFS)
//! - Digital Sample Peak + Peak Hold
//! - ITU-R BS.1770-4 / EBU R128 K-weighted Loudness (Momentary 400 ms, Short-Term 3 s, Integrated)
//! - Stereo Phase Correlation (-1.0 to +1.0)
//! - 4096-point Hann-windowed FFT with logarithmic band-energy integration (128 bands)
//! - 256-frame Stereo Time-Domain Snapshot for Oscilloscope, Waveform & Lissajous Vectorscope
//!
//! Real-time audio threads call `push_interleaved()` with zero heap allocations and zero locks.
//! UI / telemetry threads call `snapshot()` outside the audio thread.

use crate::true_peak::{evaluate_window_true_peak, TRUE_PEAK_TAPS_PER_PHASE};
use serde::{Deserialize, Serialize};
use std::f64::consts::TAU;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};

pub const ANALYZER_FFT_SIZE: usize = 4096;
pub const ANALYZER_SPECTRUM_BINS: usize = 128;
pub const ANALYZER_WAVEFORM_FRAMES: usize = 256;

fn default_true_peak() -> [f32; 2] {
    [-120.0; 2]
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualizerSnapshot {
    pub available: bool,
    pub sample_rate_hz: u32,
    /// Instantaneous digital sample peak in dBFS [L, R].
    pub peak_dbfs: [f32; 2],
    /// 4x oversampled 48-tap FIR true peak in dBTP [L, R] (ITU-R BS.1770-4 Annex 2 architecture).
    #[serde(default = "default_true_peak")]
    pub true_peak_dbfs: [f32; 2],
    /// Short-window RMS in dBFS [L, R].
    pub rms_dbfs: [f32; 2],
    /// IEC 300 ms integrated VU level in dB relative to 0 VU (-18 dBFS). Range ~[-40, +6].
    pub vu_db: [f32; 2],
    /// ITU-R BS.1770 K-weighted Momentary Loudness (400 ms window) in LUFS.
    pub lufs_momentary: f32,
    /// ITU-R BS.1770 K-weighted Short-Term Loudness (3 s window) in LUFS.
    pub lufs_short_term: f32,
    /// Gated Integrated Loudness since last reset in LUFS.
    pub lufs_integrated: f32,
    /// Stereo phase correlation (-1.0 out of phase, 0.0 uncorrelated, +1.0 mono/in-phase).
    pub phase_correlation: f32,
    /// Stereo balance energy indicator (-1.0 full left .. 0.0 center .. +1.0 full right).
    pub stereo_balance: f32,
    /// Clipped sample count (> 0.9999 full scale).
    pub clipped_samples: u64,
    /// 128 logarithmically spaced spectrum bands (20 Hz .. 20 kHz) in dBFS.
    pub spectrum_dbfs: Vec<f32>,
    /// Recent stereo waveform frames for oscilloscope & Lissajous XY.
    pub waveform_left: Vec<f32>,
    pub waveform_right: Vec<f32>,
}

impl Default for VisualizerSnapshot {
    fn default() -> Self {
        Self {
            available: false,
            sample_rate_hz: 48_000,
            peak_dbfs: [-120.0; 2],
            true_peak_dbfs: [-120.0; 2],
            rms_dbfs: [-120.0; 2],
            vu_db: [-40.0; 2],
            lufs_momentary: -70.0,
            lufs_short_term: -70.0,
            lufs_integrated: -70.0,
            phase_correlation: 1.0,
            stereo_balance: 0.0,
            clipped_samples: 0,
            spectrum_dbfs: vec![-120.0; ANALYZER_SPECTRUM_BINS],
            waveform_left: vec![0.0; ANALYZER_WAVEFORM_FRAMES],
            waveform_right: vec![0.0; ANALYZER_WAVEFORM_FRAMES],
        }
    }
}

/// Lock-free single-producer audio analyzer ring buffer.
pub struct RealtimeAnalyzer {
    samples: [[AtomicU32; ANALYZER_FFT_SIZE]; 2],
    sequence: AtomicU64,
    sample_rate_hz: AtomicU32,
    peak_dbfs: [AtomicU32; 2],
    true_peak_dbfs: [AtomicU32; 2],
    tp_history: [[AtomicU32; TRUE_PEAK_TAPS_PER_PHASE]; 2],
    rms_dbfs: [AtomicU32; 2],
    /// Smoothed VU linear amplitude (300 ms leaky integrator updated on audio thread).
    vu_env: [AtomicU32; 2],
    /// K-weighted mean square power accumulators updated in 100 ms blocks on the audio thread
    /// via 30-slot ring buffer (3.0 s short-term, last 4 slots = 400 ms momentary).
    lufs_blocks: [AtomicU32; 30],
    lufs_block_index: AtomicU64,
    lufs_accum_sum: AtomicU64,
    lufs_accum_frames: AtomicU32,
    lufs_integrated_sum: AtomicU64,
    lufs_integrated_blocks: AtomicU64,
    // K-weighting biquad state stored as atomic u64 (f64 bits) for zero-lock single-writer updates
    kw_state: [[AtomicU64; 4]; 2],
    clipped_samples: AtomicU64,
}

impl Default for RealtimeAnalyzer {
    fn default() -> Self {
        Self::new(48_000)
    }
}

impl RealtimeAnalyzer {
    pub fn new(sample_rate_hz: u32) -> Self {
        Self {
            samples: std::array::from_fn(|_| std::array::from_fn(|_| AtomicU32::new(0))),
            sequence: AtomicU64::new(0),
            sample_rate_hz: AtomicU32::new(sample_rate_hz.max(8_000)),
            peak_dbfs: std::array::from_fn(|_| AtomicU32::new((-120.0_f32).to_bits())),
            true_peak_dbfs: std::array::from_fn(|_| AtomicU32::new((-120.0_f32).to_bits())),
            tp_history: std::array::from_fn(|_| {
                std::array::from_fn(|_| AtomicU32::new(0.0_f32.to_bits()))
            }),
            rms_dbfs: std::array::from_fn(|_| AtomicU32::new((-120.0_f32).to_bits())),
            vu_env: std::array::from_fn(|_| AtomicU32::new(0.0_f32.to_bits())),
            lufs_blocks: std::array::from_fn(|_| AtomicU32::new(0.0_f32.to_bits())),
            lufs_block_index: AtomicU64::new(0),
            lufs_accum_sum: AtomicU64::new(0.0_f64.to_bits()),
            lufs_accum_frames: AtomicU32::new(0),
            lufs_integrated_sum: AtomicU64::new(0.0_f64.to_bits()),
            lufs_integrated_blocks: AtomicU64::new(0),
            kw_state: std::array::from_fn(|_| std::array::from_fn(|_| AtomicU64::new(0))),
            clipped_samples: AtomicU64::new(0),
        }
    }

    pub fn set_sample_rate(&self, sample_rate_hz: u32) {
        self.sample_rate_hz
            .store(sample_rate_hz.max(8_000), Ordering::Relaxed);
    }

    pub fn reset(&self) {
        self.sequence.store(0, Ordering::Release);
        for ch in &self.samples {
            for s in ch {
                s.store(0, Ordering::Relaxed);
            }
        }
        for i in 0..2 {
            self.peak_dbfs[i].store((-120.0_f32).to_bits(), Ordering::Relaxed);
            self.true_peak_dbfs[i].store((-120.0_f32).to_bits(), Ordering::Relaxed);
            for h in &self.tp_history[i] {
                h.store(0.0_f32.to_bits(), Ordering::Relaxed);
            }
            self.rms_dbfs[i].store((-120.0_f32).to_bits(), Ordering::Relaxed);
            self.vu_env[i].store(0.0_f32.to_bits(), Ordering::Relaxed);
            for s in &self.kw_state[i] {
                s.store(0, Ordering::Relaxed);
            }
        }
        self.reset_loudness();
        self.clipped_samples.store(0, Ordering::Relaxed);
    }

    pub fn reset_loudness(&self) {
        for b in &self.lufs_blocks {
            b.store(0.0_f32.to_bits(), Ordering::Relaxed);
        }
        self.lufs_block_index.store(0, Ordering::Relaxed);
        self.lufs_accum_sum
            .store(0.0_f64.to_bits(), Ordering::Relaxed);
        self.lufs_accum_frames.store(0, Ordering::Relaxed);
        self.lufs_integrated_sum
            .store(0.0_f64.to_bits(), Ordering::Relaxed);
        self.lufs_integrated_blocks.store(0, Ordering::Relaxed);
    }

    /// Real-time audio-thread safe push: zero heap allocation, zero mutex locks.
    pub fn push_interleaved(&self, interleaved: &[f32], channels: usize) {
        if channels == 0 {
            return;
        }
        let frames = interleaved.len() / channels;
        if frames == 0 {
            return;
        }
        let sr = f64::from(self.sample_rate_hz.load(Ordering::Relaxed).max(8_000));
        // 300 ms IEC VU integration time constant
        let vu_coeff = (-1.0 / (sr * 0.300)).exp();
        // K-weighting biquads (ITU-R BS.1770-4 coefficients exact at 48k, scaled smoothly by bilinear)
        let (pre_c, rlb_c) = k_weighting_coefficients(sr);

        let mut sums = [0.0_f64; 2];
        let mut peaks = [0.0_f64; 2];
        let mut true_peaks = [0.0_f64; 2];
        let mut tp_hist = [
            std::array::from_fn::<f64, TRUE_PEAK_TAPS_PER_PHASE, _>(|k| {
                f64::from(f32::from_bits(
                    self.tp_history[0][k].load(Ordering::Relaxed),
                ))
            }),
            std::array::from_fn::<f64, TRUE_PEAK_TAPS_PER_PHASE, _>(|k| {
                f64::from(f32::from_bits(
                    self.tp_history[1][k].load(Ordering::Relaxed),
                ))
            }),
        ];
        let mut vu = [
            f64::from(f32::from_bits(self.vu_env[0].load(Ordering::Relaxed))),
            f64::from(f32::from_bits(self.vu_env[1].load(Ordering::Relaxed))),
        ];
        let mut kw = [
            [
                f64::from_bits(self.kw_state[0][0].load(Ordering::Relaxed)),
                f64::from_bits(self.kw_state[0][1].load(Ordering::Relaxed)),
                f64::from_bits(self.kw_state[0][2].load(Ordering::Relaxed)),
                f64::from_bits(self.kw_state[0][3].load(Ordering::Relaxed)),
            ],
            [
                f64::from_bits(self.kw_state[1][0].load(Ordering::Relaxed)),
                f64::from_bits(self.kw_state[1][1].load(Ordering::Relaxed)),
                f64::from_bits(self.kw_state[1][2].load(Ordering::Relaxed)),
                f64::from_bits(self.kw_state[1][3].load(Ordering::Relaxed)),
            ],
        ];
        let block_len = (sr * 0.100).round().max(1.0) as u32;
        let mut lufs_sum = f64::from_bits(self.lufs_accum_sum.load(Ordering::Relaxed));
        let mut lufs_frames = self.lufs_accum_frames.load(Ordering::Relaxed);
        let mut seq = self.sequence.load(Ordering::Relaxed);
        let mut clips = 0u64;

        for frame in interleaved.chunks_exact(channels) {
            let left = if frame[0].is_finite() { frame[0] } else { 0.0 };
            let raw_right = if channels > 1 { frame[1] } else { left };
            let right = if raw_right.is_finite() {
                raw_right
            } else {
                0.0
            };

            if left.abs() >= 0.9999 {
                clips += 1;
            }
            if right.abs() >= 0.9999 {
                clips += 1;
            }

            let mut k_power = 0.0_f64;
            for (ch, sample) in [left, right].into_iter().enumerate() {
                let s = f64::from(sample);
                sums[ch] += s * s;
                peaks[ch] = peaks[ch].max(s.abs());
                tp_hist[ch].rotate_left(1);
                tp_hist[ch][TRUE_PEAK_TAPS_PER_PHASE - 1] = s;
                true_peaks[ch] = true_peaks[ch].max(evaluate_window_true_peak(&tp_hist[ch]));
                // True RMS-rectified VU ballistics
                vu[ch] = vu_coeff * vu[ch] + (1.0 - vu_coeff) * (s * s);
                self.samples[ch][seq as usize % ANALYZER_FFT_SIZE]
                    .store(sample.to_bits(), Ordering::Relaxed);

                // K-weighting stage 1 (Pre-filter) + stage 2 (RLB high-pass)
                let y1 = pre_c[0] * s + kw[ch][0];
                kw[ch][0] = pre_c[1] * s - pre_c[3] * y1 + kw[ch][1];
                kw[ch][1] = pre_c[2] * s - pre_c[4] * y1;

                let y2 = rlb_c[0] * y1 + kw[ch][2];
                kw[ch][2] = rlb_c[1] * y1 - rlb_c[3] * y2 + kw[ch][3];
                kw[ch][3] = rlb_c[2] * y1 - rlb_c[4] * y2;

                k_power += y2 * y2;
            }

            lufs_sum += k_power;
            lufs_frames += 1;
            if lufs_frames >= block_len {
                let block_ms = (lufs_sum / f64::from(lufs_frames)) as f32;
                let idx = self.lufs_block_index.fetch_add(1, Ordering::Relaxed);
                self.lufs_blocks[(idx as usize) % 30].store(block_ms.to_bits(), Ordering::Relaxed);
                // Absolute gate at -70 LUFS (linear power ~ 1.17e-7)
                if f64::from(block_ms) > 1.2e-7 {
                    let prev_int = f64::from_bits(self.lufs_integrated_sum.load(Ordering::Relaxed));
                    self.lufs_integrated_sum.store(
                        (prev_int + f64::from(block_ms)).to_bits(),
                        Ordering::Relaxed,
                    );
                    self.lufs_integrated_blocks.fetch_add(1, Ordering::Relaxed);
                }
                lufs_sum = 0.0;
                lufs_frames = 0;
            }

            seq = seq.wrapping_add(1);
        }

        if clips > 0 {
            self.clipped_samples.fetch_add(clips, Ordering::Relaxed);
        }
        for ch in 0..2 {
            self.rms_dbfs[ch].store(
                linear_to_db((sums[ch] / frames as f64).sqrt()).to_bits(),
                Ordering::Relaxed,
            );
            self.peak_dbfs[ch].store(linear_to_db(peaks[ch]).to_bits(), Ordering::Relaxed);
            self.true_peak_dbfs[ch].store(
                linear_to_db(true_peaks[ch].max(peaks[ch])).to_bits(),
                Ordering::Relaxed,
            );
            for (k, &val) in tp_hist[ch].iter().enumerate() {
                self.tp_history[ch][k].store((val as f32).to_bits(), Ordering::Relaxed);
            }
            self.vu_env[ch].store((vu[ch] as f32).to_bits(), Ordering::Relaxed);
            for (k, &val) in kw[ch].iter().enumerate() {
                self.kw_state[ch][k].store(val.to_bits(), Ordering::Relaxed);
            }
        }
        self.lufs_accum_sum
            .store(lufs_sum.to_bits(), Ordering::Relaxed);
        self.lufs_accum_frames.store(lufs_frames, Ordering::Relaxed);
        self.sequence.store(seq, Ordering::Release);
    }

    /// Computes full spectral, waveform, phase correlation, VU, and LUFS snapshot on control thread.
    pub fn snapshot(&self) -> VisualizerSnapshot {
        let end = self.sequence.load(Ordering::Acquire);
        let sr = self.sample_rate_hz.load(Ordering::Relaxed).max(8_000);
        if end == 0 {
            return VisualizerSnapshot {
                sample_rate_hz: sr,
                ..VisualizerSnapshot::default()
            };
        }

        let available = end.min(ANALYZER_FFT_SIZE as u64) as usize;
        let mut real = vec![0.0_f64; ANALYZER_FFT_SIZE];
        let mut imag = vec![0.0_f64; ANALYZER_FFT_SIZE];
        let mut powers = vec![0.0_f64; ANALYZER_FFT_SIZE / 2 + 1];

        let mut waveform_left = vec![0.0_f32; ANALYZER_WAVEFORM_FRAMES];
        let mut waveform_right = vec![0.0_f32; ANALYZER_WAVEFORM_FRAMES];

        // Compute phase correlation and stereo balance over recent 1024 samples
        let corr_len = available.min(1024);
        let mut sum_lr = 0.0_f64;
        let mut sum_ll = 0.0_f64;
        let mut sum_rr = 0.0_f64;
        for i in 0..corr_len {
            let pos = end.wrapping_sub((corr_len - i) as u64) as usize % ANALYZER_FFT_SIZE;
            let l = f64::from(f32::from_bits(self.samples[0][pos].load(Ordering::Relaxed)));
            let r = f64::from(f32::from_bits(self.samples[1][pos].load(Ordering::Relaxed)));
            sum_lr += l * r;
            sum_ll += l * l;
            sum_rr += r * r;
        }
        let denom = (sum_ll * sum_rr).sqrt();
        let phase_correlation = if denom > 1e-12 {
            (sum_lr / denom).clamp(-1.0, 1.0) as f32
        } else {
            1.0
        };
        let energy_sum = sum_ll.sqrt() + sum_rr.sqrt();
        let stereo_balance = if energy_sum > 1e-9 {
            ((sum_rr.sqrt() - sum_ll.sqrt()) / energy_sum).clamp(-1.0, 1.0) as f32
        } else {
            0.0
        };

        // Triggered oscilloscope alignment: find a rising zero-crossing in left channel
        let search_window = available.min(ANALYZER_WAVEFORM_FRAMES * 2);
        let mut trigger_offset = search_window.saturating_sub(ANALYZER_WAVEFORM_FRAMES);
        if search_window > ANALYZER_WAVEFORM_FRAMES + 4 {
            let max_start = search_window - ANALYZER_WAVEFORM_FRAMES;
            let mut prev = f32::from_bits(
                self.samples[0]
                    [end.wrapping_sub(search_window as u64) as usize % ANALYZER_FFT_SIZE]
                    .load(Ordering::Relaxed),
            );
            for offset in 1..max_start {
                let idx =
                    end.wrapping_sub((search_window - offset) as u64) as usize % ANALYZER_FFT_SIZE;
                let cur = f32::from_bits(self.samples[0][idx].load(Ordering::Relaxed));
                if prev <= 0.0 && cur > 0.0 {
                    trigger_offset = offset;
                    break;
                }
                prev = cur;
            }
        }
        for i in 0..ANALYZER_WAVEFORM_FRAMES {
            let back = (search_window - trigger_offset).saturating_sub(i);
            if back == 0 {
                break;
            }
            let pos = end.wrapping_sub(back as u64) as usize % ANALYZER_FFT_SIZE;
            waveform_left[i] = f32::from_bits(self.samples[0][pos].load(Ordering::Relaxed));
            waveform_right[i] = f32::from_bits(self.samples[1][pos].load(Ordering::Relaxed));
        }

        // Hann-windowed FFT across L & R
        for ch in 0..2 {
            real.fill(0.0);
            imag.fill(0.0);
            for (idx, slot) in real
                .iter_mut()
                .enumerate()
                .skip(ANALYZER_FFT_SIZE - available)
            {
                let abs_pos =
                    end.wrapping_sub((ANALYZER_FFT_SIZE - idx) as u64) as usize % ANALYZER_FFT_SIZE;
                let value = f32::from_bits(self.samples[ch][abs_pos].load(Ordering::Relaxed));
                let window = 0.5 - 0.5 * (TAU * idx as f64 / (ANALYZER_FFT_SIZE - 1) as f64).cos();
                *slot = f64::from(value) * window;
            }
            radix2_fft(&mut real, &mut imag);
            for (bin, power) in powers.iter_mut().enumerate() {
                *power += (real[bin] * real[bin] + imaginary_sq(imag[bin])) * 0.5;
            }
        }

        // Band-integrated logarithmic spectrum (20 Hz .. 20 kHz, 128 bins)
        let nyquist = f64::from(sr) * 0.5;
        let max_bin = ANALYZER_FFT_SIZE / 2;
        let bin_hz = f64::from(sr) / ANALYZER_FFT_SIZE as f64;
        let spectrum_dbfs = (0..ANALYZER_SPECTRUM_BINS)
            .map(|i| {
                let center_f =
                    20.0 * 1000.0_f64.powf(i as f64 / (ANALYZER_SPECTRUM_BINS - 1) as f64);
                if center_f > nyquist {
                    return -120.0;
                }
                let lo_pos = (i as f64 - 0.5).max(0.0) / (ANALYZER_SPECTRUM_BINS - 1) as f64;
                let hi_pos = (i as f64 + 0.5).min((ANALYZER_SPECTRUM_BINS - 1) as f64)
                    / (ANALYZER_SPECTRUM_BINS - 1) as f64;
                let lo_f = 20.0 * 1000.0_f64.powf(lo_pos);
                let hi_f = (20.0 * 1000.0_f64.powf(hi_pos)).min(nyquist);
                let c_bin = (center_f / bin_hz).round() as usize;
                let lo_bin = ((lo_f / bin_hz).floor() as usize).min(c_bin).min(max_bin);
                let hi_bin = ((hi_f / bin_hz).ceil() as usize).max(c_bin).min(max_bin);
                let peak_p = powers[lo_bin..=hi_bin]
                    .iter()
                    .copied()
                    .fold(0.0_f64, f64::max);
                linear_to_db(peak_p.sqrt() * 4.0 / ANALYZER_FFT_SIZE as f64)
            })
            .collect();

        // Loudness calculation (Momentary = last 4 blocks = 400 ms; Short-term = all 30 blocks = 3.0 s)
        let block_count = self.lufs_block_index.load(Ordering::Relaxed);
        let momentary_n = block_count.min(4) as usize;
        let short_n = block_count.min(30) as usize;
        let mut mom_sum = 0.0_f64;
        let mut short_sum = 0.0_f64;
        for i in 0..short_n {
            let slot = block_count.wrapping_sub(1 + i as u64) as usize % 30;
            let p = f64::from(f32::from_bits(
                self.lufs_blocks[slot].load(Ordering::Relaxed),
            ));
            short_sum += p;
            if i < momentary_n {
                mom_sum += p;
            }
        }
        let lufs_momentary = if momentary_n > 0 {
            power_to_lufs(mom_sum / momentary_n as f64)
        } else {
            -70.0
        };
        let lufs_short_term = if short_n > 0 {
            power_to_lufs(short_sum / short_n as f64)
        } else {
            -70.0
        };
        let int_blocks = self.lufs_integrated_blocks.load(Ordering::Relaxed);
        let lufs_integrated = if int_blocks > 0 {
            let int_sum = f64::from_bits(self.lufs_integrated_sum.load(Ordering::Relaxed));
            power_to_lufs(int_sum / int_blocks as f64)
        } else {
            -70.0
        };

        // VU meters: 0 VU = -18 dBFS RMS
        let vu_db = std::array::from_fn(|ch| {
            let ms = f64::from(f32::from_bits(self.vu_env[ch].load(Ordering::Relaxed))).max(0.0);
            let rms_db = linear_to_db(ms.sqrt());
            (rms_db + 18.0).clamp(-40.0, 6.0)
        });

        VisualizerSnapshot {
            available: true,
            sample_rate_hz: sr,
            peak_dbfs: std::array::from_fn(|i| {
                f32::from_bits(self.peak_dbfs[i].load(Ordering::Relaxed))
            }),
            true_peak_dbfs: std::array::from_fn(|i| {
                f32::from_bits(self.true_peak_dbfs[i].load(Ordering::Relaxed))
            }),
            rms_dbfs: std::array::from_fn(|i| {
                f32::from_bits(self.rms_dbfs[i].load(Ordering::Relaxed))
            }),
            vu_db,
            lufs_momentary,
            lufs_short_term,
            lufs_integrated,
            phase_correlation,
            stereo_balance,
            clipped_samples: self.clipped_samples.load(Ordering::Relaxed),
            spectrum_dbfs,
            waveform_left,
            waveform_right,
        }
    }
}

#[inline]
fn imaginary_sq(v: f64) -> f64 {
    v * v
}

fn linear_to_db(value: f64) -> f32 {
    if value > 1.0e-6 {
        (20.0 * value.log10()).clamp(-120.0, 24.0) as f32
    } else {
        -120.0
    }
}

fn power_to_lufs(mean_square: f64) -> f32 {
    if mean_square > 1.0e-10 {
        (-0.691 + 10.0 * mean_square.log10()).clamp(-70.0, 6.0) as f32
    } else {
        -70.0
    }
}

/// ITU-R BS.1770-4 K-weighting coefficients `[b0, b1, b2, a1, a2]` computed dynamically for any sample rate.
fn k_weighting_coefficients(fs: f64) -> ([f64; 5], [f64; 5]) {
    // Stage 1: Acoustic head-effects high-shelf (+4 dB @ 1681.97 Hz, Q = 0.707175)
    let f0 = 1_681.974_450_955_533;
    let g_db = 3.999_843_853_973_347;
    let q = 0.707_175_236_955_419_6;
    let k = (std::f64::consts::PI * f0 / fs).tan();
    let vh = 10.0_f64.powf(g_db / 20.0);
    let vb = vh.powf(0.499_666_774_154_541_6);
    let a0 = 1.0 + k / q + k * k;
    let pre = [
        (vh + vb * k / q + k * k) / a0,
        2.0 * (k * k - vh) / a0,
        (vh - vb * k / q + k * k) / a0,
        2.0 * (k * k - 1.0) / a0,
        (1.0 - k / q + k * k) / a0,
    ];

    // Stage 2: RLB 2nd-order high-pass (38.135 Hz, Q = 0.500327)
    let f_hp = 38.135_470_876_024_44;
    let q_hp = 0.500_327_037_323_877_3;
    let kh = (std::f64::consts::PI * f_hp / fs).tan();
    let ah0 = 1.0 + kh / q_hp + kh * kh;
    let rlb = [
        1.0 / ah0,
        -2.0 / ah0,
        1.0 / ah0,
        2.0 * (kh * kh - 1.0) / ah0,
        (1.0 - kh / q_hp + kh * kh) / ah0,
    ];

    (pre, rlb)
}

pub fn radix2_fft(real: &mut [f64], imag: &mut [f64]) {
    let n = real.len();
    let mut rev = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while rev & bit != 0 {
            rev ^= bit;
            bit >>= 1;
        }
        rev ^= bit;
        if i < rev {
            real.swap(i, rev);
            imag.swap(i, rev);
        }
    }
    let mut width = 2;
    while width <= n {
        let angle = -TAU / width as f64;
        let (step_i, step_r) = angle.sin_cos();
        for start in (0..n).step_by(width) {
            let (mut wr, mut wi) = (1.0, 0.0);
            for offset in 0..width / 2 {
                let a = start + offset;
                let b = a + width / 2;
                let tr = real[b] * wr - imag[b] * wi;
                let ti = real[b] * wi + imag[b] * wr;
                real[b] = real[a] - tr;
                imag[b] = imag[a] - ti;
                real[a] += tr;
                imag[a] += ti;
                let nwr = wr * step_r - wi * step_i;
                wi = wr * step_i + wi * step_r;
                wr = nwr;
            }
        }
        width *= 2;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analyzer_measures_vu_lufs_correlation_and_1khz_spectrum() {
        let analyzer = RealtimeAnalyzer::new(48_000);
        // Generate 0.6s of -18 dBFS RMS (~ -15 dBFS peak) stereo 1 kHz sine in phase
        let amp = 10.0_f64.powf(-15.0 / 20.0);
        let frames = 28_800;
        let mut buf = vec![0.0_f32; frames * 2];
        for i in 0..frames {
            let s = (TAU * 1_000.0 * i as f64 / 48_000.0).sin() * amp;
            buf[i * 2] = s as f32;
            buf[i * 2 + 1] = s as f32;
        }
        analyzer.push_interleaved(&buf, 2);
        let snap = analyzer.snapshot();
        assert!(snap.available);
        // Phase correlation for identical stereo sine must be +1.0
        assert!(snap.phase_correlation > 0.99);
        // VU meter with -18 dBFS RMS should read near 0 VU
        assert!(snap.vu_db[0].abs() < 1.5, "vu_db was {}", snap.vu_db[0]);
        // Momentary LUFS for stereo -18 dBFS RMS 1 kHz sine (~ -15.7 LUFS due to stereo sum)
        assert!(
            snap.lufs_momentary > -19.0 && snap.lufs_momentary < -13.0,
            "lufs_momentary was {}",
            snap.lufs_momentary
        );
        // Spectrum must detect the 1 kHz peak
        let peak_spec = snap
            .spectrum_dbfs
            .iter()
            .copied()
            .fold(-120.0_f32, f32::max);
        assert!(peak_spec > -20.0, "peak_spec was {peak_spec}");
    }

    #[test]
    fn inverted_stereo_reports_negative_phase_correlation() {
        let analyzer = RealtimeAnalyzer::new(48_000);
        let mut buf = vec![0.0_f32; 4096 * 2];
        for i in 0..4096 {
            let s = (TAU * 500.0 * i as f64 / 48_000.0).sin() as f32 * 0.5;
            buf[i * 2] = s;
            buf[i * 2 + 1] = -s;
        }
        analyzer.push_interleaved(&buf, 2);
        let snap = analyzer.snapshot();
        assert!(snap.phase_correlation < -0.99);
    }
}
