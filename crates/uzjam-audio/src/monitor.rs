//! Bounded single-writer monitor. The render path only writes atomics; FFT work
//! and allocations are confined to the control-thread snapshot.
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};

const FFT_SIZE: usize = 4096;
pub(crate) const SPECTRUM_BINS: usize = 96;

pub(crate) struct OutputMonitor {
    samples: [[AtomicU32; FFT_SIZE]; 2],
    sequence: AtomicU64,
    rms: [AtomicU32; 2],
    peaks: [AtomicU32; 2],
}

pub(crate) struct MonitorSnapshot {
    pub rms_dbfs: [f32; 2],
    pub peak_dbfs: [f32; 2],
    pub spectrum_dbfs: Vec<f32>,
    pub available: bool,
}

fn db(value: f64) -> f32 {
    if value > 1.0e-6 {
        (20.0 * value.log10()).clamp(-120.0, 48.0) as f32
    } else {
        -120.0
    }
}

impl OutputMonitor {
    pub fn new() -> Self {
        Self {
            samples: std::array::from_fn(|_| std::array::from_fn(|_| AtomicU32::new(0))),
            sequence: AtomicU64::new(0),
            rms: std::array::from_fn(|_| AtomicU32::new((-120.0_f32).to_bits())),
            peaks: std::array::from_fn(|_| AtomicU32::new((-120.0_f32).to_bits())),
        }
    }

    pub fn reset(&self) {
        self.sequence.store(0, Ordering::Release);
        for sample in self.samples.iter().flatten() {
            sample.store(0, Ordering::Relaxed);
        }
        for level in self.rms.iter().chain(self.peaks.iter()) {
            level.store((-120.0_f32).to_bits(), Ordering::Relaxed);
        }
    }

    pub fn push(&self, interleaved: &[f32], channels: usize) {
        if channels == 0 {
            return;
        }
        let frames = interleaved.len() / channels;
        if frames == 0 {
            return;
        }
        let mut sums = [0.0_f64; 2];
        let mut peaks = [0.0_f64; 2];
        let mut sequence = self.sequence.load(Ordering::Relaxed);
        for frame in interleaved.chunks_exact(channels) {
            let left = if frame[0].is_finite() { frame[0] } else { 0.0 };
            let raw_right = if channels > 1 { frame[1] } else { left };
            let right = if raw_right.is_finite() {
                raw_right
            } else {
                0.0
            };
            for (channel, sample) in [left, right].into_iter().enumerate() {
                sums[channel] += f64::from(sample) * f64::from(sample);
                peaks[channel] = peaks[channel].max(f64::from(sample.abs()));
                self.samples[channel][sequence as usize % FFT_SIZE]
                    .store(sample.to_bits(), Ordering::Relaxed);
            }
            sequence = sequence.wrapping_add(1);
        }
        for channel in 0..2 {
            self.rms[channel].store(
                db((sums[channel] / frames as f64).sqrt()).to_bits(),
                Ordering::Relaxed,
            );
            self.peaks[channel].store(db(peaks[channel]).to_bits(), Ordering::Relaxed);
        }
        self.sequence.store(sequence, Ordering::Release);
    }

    pub fn snapshot(&self, sample_rate: u32) -> MonitorSnapshot {
        let end = self.sequence.load(Ordering::Acquire);
        let mut real = vec![0.0_f64; FFT_SIZE];
        let mut imaginary = vec![0.0_f64; FFT_SIZE];
        let mut powers = vec![0.0_f64; FFT_SIZE / 2 + 1];
        let available = end.min(FFT_SIZE as u64) as usize;
        for channel in 0..2 {
            real.fill(0.0);
            imaginary.fill(0.0);
            for (index, sample) in real.iter_mut().enumerate().skip(FFT_SIZE - available) {
                let absolute = end.wrapping_sub((FFT_SIZE - index) as u64);
                let value = f32::from_bits(
                    self.samples[channel][absolute as usize % FFT_SIZE].load(Ordering::Relaxed),
                );
                let window = 0.5
                    - 0.5 * (std::f64::consts::TAU * index as f64 / (FFT_SIZE - 1) as f64).cos();
                *sample = f64::from(value) * window;
            }
            fft(&mut real, &mut imaginary);
            for (bin, power) in powers.iter_mut().enumerate() {
                *power += (real[bin] * real[bin] + imaginary[bin] * imaginary[bin]) / 2.0;
            }
        }
        let nyquist = f64::from(sample_rate) / 2.0;
        let max_bin = FFT_SIZE / 2;
        let bin_hz = f64::from(sample_rate.max(1)) / FFT_SIZE as f64;
        let spectrum_dbfs = (0..SPECTRUM_BINS)
            .map(|index| {
                let center_freq = 20.0 * 1000.0_f64.powf(index as f64 / (SPECTRUM_BINS - 1) as f64);
                if center_freq > nyquist {
                    return -120.0;
                }
                let lo_pos = (index as f64 - 0.5).max(0.0) / (SPECTRUM_BINS - 1) as f64;
                let hi_pos = (index as f64 + 0.5).min((SPECTRUM_BINS - 1) as f64)
                    / (SPECTRUM_BINS - 1) as f64;
                let lo_freq = 20.0 * 1000.0_f64.powf(lo_pos);
                let hi_freq = (20.0 * 1000.0_f64.powf(hi_pos)).min(nyquist);
                let center_bin = (center_freq / bin_hz).round() as usize;
                let lo_bin = ((lo_freq / bin_hz).floor() as usize)
                    .min(center_bin)
                    .min(max_bin);
                let hi_bin = ((hi_freq / bin_hz).ceil() as usize)
                    .max(center_bin)
                    .min(max_bin);
                let peak_power = powers[lo_bin..=hi_bin]
                    .iter()
                    .copied()
                    .fold(0.0_f64, f64::max);
                db(peak_power.sqrt() * 4.0 / FFT_SIZE as f64)
            })
            .collect();
        MonitorSnapshot {
            rms_dbfs: std::array::from_fn(|i| f32::from_bits(self.rms[i].load(Ordering::Relaxed))),
            peak_dbfs: std::array::from_fn(|i| {
                f32::from_bits(self.peaks[i].load(Ordering::Relaxed))
            }),
            spectrum_dbfs,
            available: end > 0,
        }
    }
}

fn fft(real: &mut [f64], imaginary: &mut [f64]) {
    let n = real.len();
    let mut reversed = 0;
    for index in 1..n {
        let mut bit = n >> 1;
        while reversed & bit != 0 {
            reversed ^= bit;
            bit >>= 1;
        }
        reversed ^= bit;
        if index < reversed {
            real.swap(index, reversed);
            imaginary.swap(index, reversed);
        }
    }
    let mut width = 2;
    while width <= n {
        let angle = -std::f64::consts::TAU / width as f64;
        let (step_imaginary, step_real) = angle.sin_cos();
        for start in (0..n).step_by(width) {
            let (mut twiddle_real, mut twiddle_imaginary) = (1.0, 0.0);
            for offset in 0..width / 2 {
                let a = start + offset;
                let b = a + width / 2;
                let r = real[b] * twiddle_real - imaginary[b] * twiddle_imaginary;
                let i = real[b] * twiddle_imaginary + imaginary[b] * twiddle_real;
                real[b] = real[a] - r;
                imaginary[b] = imaginary[a] - i;
                real[a] += r;
                imaginary[a] += i;
                let next_real = twiddle_real * step_real - twiddle_imaginary * step_imaginary;
                twiddle_imaginary = twiddle_real * step_imaginary + twiddle_imaginary * step_real;
                twiddle_real = next_real;
            }
        }
        width *= 2;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn monitor_separates_channels_and_finds_a_tone() {
        let monitor = OutputMonitor::new();
        let samples: Vec<f32> = (0..FFT_SIZE)
            .flat_map(|i| {
                let sample = (std::f64::consts::TAU * 1000.0 * i as f64 / 48_000.0).sin() as f32;
                [sample * 0.5, sample * 0.25]
            })
            .collect();
        monitor.push(&samples, 2);
        let snapshot = monitor.snapshot(48_000);
        assert!(snapshot.available);
        assert!((snapshot.rms_dbfs[0] + 9.03).abs() < 0.1);
        assert!((snapshot.rms_dbfs[1] + 15.05).abs() < 0.1);
        assert!(
            snapshot
                .spectrum_dbfs
                .iter()
                .copied()
                .fold(-120.0, f32::max)
                > -12.0
        );
        monitor.reset();
        assert!(!monitor.snapshot(48_000).available);
    }
}
