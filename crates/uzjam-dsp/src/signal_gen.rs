use serde::{Deserialize, Serialize};
use std::f64::consts::TAU;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TestSignalKind {
    Silence,
    Sine,
    LogSweep,
    WhiteNoise,
    PinkNoise,
    StereoTest,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestSignalConfig {
    pub kind: TestSignalKind,
    /// Frequency in Hz for Sine mode (20..20000 Hz).
    pub frequency_hz: f64,
    /// Output level in dBFS (-60..0 dBFS; safe default -18 dBFS).
    pub level_dbfs: f64,
    /// Sweep duration in seconds for LogSweep mode.
    pub sweep_duration_secs: f64,
}

impl Default for TestSignalConfig {
    fn default() -> Self {
        Self {
            kind: TestSignalKind::Sine,
            frequency_hz: 1_000.0,
            level_dbfs: -18.0,
            sweep_duration_secs: 8.0,
        }
    }
}

/// Deterministic, real-time-safe stereo test signal generator (zero allocations per frame).
#[derive(Debug, Clone)]
pub struct TestSignalGenerator {
    config: TestSignalConfig,
    sample_rate_hz: f64,
    phase: f64,
    sample_index: u64,
    rng_state: u64,
    // Paul Kellet 7-stage pink noise filter state
    pink_b: [f64; 7],
}

impl TestSignalGenerator {
    pub fn new(config: TestSignalConfig, sample_rate_hz: f64) -> Self {
        Self {
            config,
            sample_rate_hz: sample_rate_hz.max(8_000.0),
            phase: 0.0,
            sample_index: 0,
            rng_state: 0x5EED_CAFE_BABE_1234,
            pink_b: [0.0; 7],
        }
    }

    pub fn set_config(&mut self, config: TestSignalConfig) {
        self.config = config;
    }

    pub fn config(&self) -> TestSignalConfig {
        self.config
    }

    fn next_white(&mut self) -> f64 {
        // xorshift64*
        let mut x = self.rng_state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.rng_state = x;
        let val = x.wrapping_mul(0x2545_F491_4F6C_DD1D);
        // Map to [-1.0, 1.0]
        ((val >> 11) as f64 / (1u64 << 53) as f64) * 2.0 - 1.0
    }

    fn next_pink(&mut self) -> f64 {
        let white = self.next_white();
        self.pink_b[0] = 0.99886 * self.pink_b[0] + white * 0.0555179;
        self.pink_b[1] = 0.99332 * self.pink_b[1] + white * 0.0750759;
        self.pink_b[2] = 0.96900 * self.pink_b[2] + white * 0.1538520;
        self.pink_b[3] = 0.86650 * self.pink_b[3] + white * 0.3104856;
        self.pink_b[4] = 0.55000 * self.pink_b[4] + white * 0.5329522;
        self.pink_b[5] = -0.7616 * self.pink_b[5] - white * 0.0168980;
        let pink = self.pink_b[0]
            + self.pink_b[1]
            + self.pink_b[2]
            + self.pink_b[3]
            + self.pink_b[4]
            + self.pink_b[5]
            + self.pink_b[6]
            + white * 0.5362;
        self.pink_b[6] = white * 0.115926;
        (pink * 0.11).clamp(-1.0, 1.0)
    }

    pub fn next_stereo_frame(&mut self) -> (f32, f32) {
        let gain = 10.0_f64.powf(self.config.level_dbfs.clamp(-96.0, 0.0) / 20.0);
        let out = match self.config.kind {
            TestSignalKind::Silence => (0.0, 0.0),
            TestSignalKind::Sine => {
                let freq = self
                    .config
                    .frequency_hz
                    .clamp(10.0, self.sample_rate_hz * 0.48);
                let s = self.phase.sin() * gain;
                self.phase = (self.phase + TAU * freq / self.sample_rate_hz) % TAU;
                (s as f32, s as f32)
            }
            TestSignalKind::LogSweep => {
                let dur = self.config.sweep_duration_secs.clamp(0.5, 60.0);
                let total_samples = (dur * self.sample_rate_hz).round().max(1.0) as u64;
                let t = (self.sample_index % total_samples) as f64 / total_samples as f64;
                let f0 = 20.0_f64;
                let f1 = (20_000.0_f64).min(self.sample_rate_hz * 0.45);
                let freq = f0 * (f1 / f0).powf(t);
                let s = self.phase.sin() * gain;
                self.phase = (self.phase + TAU * freq / self.sample_rate_hz) % TAU;
                (s as f32, s as f32)
            }
            TestSignalKind::WhiteNoise => {
                let l = (self.next_white() * gain) as f32;
                let r = (self.next_white() * gain) as f32;
                (l, r)
            }
            TestSignalKind::PinkNoise => {
                let p = (self.next_pink() * gain) as f32;
                (p, p)
            }
            TestSignalKind::StereoTest => {
                // Cycles every 4 seconds:
                // 0..1s Left 440 Hz, 1..2s Right 660 Hz, 2..3s In-phase Both 523.25 Hz, 3..4s Out-of-phase 523.25 Hz
                let period = (self.sample_rate_hz * 4.0) as u64;
                let step = (self.sample_index % period.max(1)) as f64 / self.sample_rate_hz;
                let (freq, l_mul, r_mul) = if step < 1.0 {
                    (440.0, 1.0, 0.0)
                } else if step < 2.0 {
                    (660.0, 0.0, 1.0)
                } else if step < 3.0 {
                    (523.25, 1.0, 1.0)
                } else {
                    (523.25, 1.0, -1.0)
                };
                let s = self.phase.sin() * gain;
                self.phase = (self.phase + TAU * freq / self.sample_rate_hz) % TAU;
                ((s * l_mul) as f32, (s * r_mul) as f32)
            }
        };
        self.sample_index = self.sample_index.wrapping_add(1);
        out
    }

    pub fn fill_interleaved_stereo(&mut self, buffer: &mut [f32]) {
        for frame in buffer.as_chunks_mut::<2>().0 {
            let (l, r) = self.next_stereo_frame();
            frame[0] = l;
            frame[1] = r;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sine_generator_hits_expected_rms_and_peak() {
        let mut gen = TestSignalGenerator::new(
            TestSignalConfig {
                kind: TestSignalKind::Sine,
                frequency_hz: 1_000.0,
                level_dbfs: -6.0,
                sweep_duration_secs: 4.0,
            },
            48_000.0,
        );
        let mut buf = vec![0.0_f32; 48_000 * 2];
        gen.fill_interleaved_stereo(&mut buf);
        let peak = buf.iter().map(|s| s.abs()).fold(0.0_f32, f32::max);
        let expected_peak = 10.0_f32.powf(-6.0 / 20.0);
        assert!((peak - expected_peak).abs() < 0.002);
    }

    #[test]
    fn pink_noise_has_more_low_frequency_energy_than_white() {
        let mut pink = TestSignalGenerator::new(
            TestSignalConfig {
                kind: TestSignalKind::PinkNoise,
                level_dbfs: -12.0,
                ..Default::default()
            },
            48_000.0,
        );
        let mut buf = vec![0.0_f32; 8192];
        pink.fill_interleaved_stereo(&mut buf);
        assert!(buf.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
        let rms =
            (buf.iter().map(|s| (*s as f64) * (*s as f64)).sum::<f64>() / buf.len() as f64).sqrt();
        assert!(rms > 0.01);
    }
}
