//! Streaming, band-limited stereo sample-rate conversion for browser PCM.
//! Fractional phase and FIR history survive packet boundaries. Kernels are
//! prepared on format changes; each output frame is only multiply/add work.
use std::collections::VecDeque;

const TAPS: usize = 64;
const HALF: i64 = TAPS as i64 / 2;
const PHASES: usize = 1024;

pub(crate) struct StreamingStereoResampler {
    output_rate: u32,
    input_rate: u32,
    history: VecDeque<[f32; 2]>,
    first_index: i64,
    input_frames: i64,
    output_frames: u64,
    kernels: Vec<[f64; TAPS]>,
}

impl StreamingStereoResampler {
    pub fn new(output_rate: u32) -> Self {
        Self {
            output_rate,
            input_rate: 0,
            history: VecDeque::new(),
            first_index: -HALF,
            input_frames: 0,
            output_frames: 0,
            kernels: Vec::new(),
        }
    }

    fn configure(&mut self, input_rate: u32) {
        self.input_rate = input_rate;
        self.history.clear();
        self.history
            .extend(std::iter::repeat_n([0.0; 2], HALF as usize));
        self.first_index = -HALF;
        self.input_frames = 0;
        self.output_frames = 0;
        self.kernels.clear();
        if input_rate == self.output_rate {
            return;
        }
        let cutoff = 0.94 * (self.output_rate as f64 / input_rate as f64).min(1.0);
        self.kernels = (0..=PHASES)
            .map(|phase| {
                let fraction = phase as f64 / PHASES as f64;
                let mut kernel = [0.0; TAPS];
                let mut sum = 0.0;
                for (tap, value) in kernel.iter_mut().enumerate() {
                    let distance = (tap as i64 - HALF + 1) as f64 - fraction;
                    let argument = std::f64::consts::PI * cutoff * distance;
                    let sinc = if argument.abs() < 1.0e-12 {
                        1.0
                    } else {
                        argument.sin() / argument
                    };
                    let window_position = distance / HALF as f64;
                    let window = if window_position.abs() <= 1.0 {
                        0.42 + 0.5 * (std::f64::consts::PI * window_position).cos()
                            + 0.08 * (std::f64::consts::TAU * window_position).cos()
                    } else {
                        0.0
                    };
                    *value = cutoff * sinc * window;
                    sum += *value;
                }
                for value in &mut kernel {
                    *value /= sum;
                }
                kernel
            })
            .collect();
    }

    pub fn convert(&mut self, samples: &[f32], input_rate: u32, channels: u16) -> Vec<f32> {
        if input_rate == 0 || self.output_rate == 0 || channels == 0 {
            return Vec::new();
        }
        if input_rate != self.input_rate {
            self.configure(input_rate);
        }
        let channels = channels as usize;
        let frame_count = samples.len() / channels;
        let stereo = samples.chunks_exact(channels).map(|frame| {
            let left = if frame[0].is_finite() { frame[0] } else { 0.0 };
            let right = if channels == 1 {
                left
            } else if frame[1].is_finite() {
                frame[1]
            } else {
                0.0
            };
            [left, right]
        });
        if input_rate == self.output_rate {
            return stereo.flatten().collect();
        }
        self.history.extend(stereo);
        self.input_frames += frame_count as i64;
        let reserve =
            ((frame_count as u64 * self.output_rate as u64) / input_rate as u64 + 2) as usize;
        let mut output = Vec::with_capacity(reserve * 2);
        loop {
            // Integer phase accumulation avoids cumulative floating-point timing drift.
            let numerator = self.output_frames as u128 * input_rate as u128;
            let center = (numerator / self.output_rate as u128) as i64;
            if center + HALF >= self.input_frames {
                break;
            }
            let fraction = (numerator % self.output_rate as u128) as f64 / self.output_rate as f64;
            let phase = fraction * PHASES as f64;
            let phase_index = (phase.floor() as usize).min(PHASES - 1);
            let mix = phase - phase_index as f64;
            let start = center - HALF + 1;
            let mut frame = [0.0_f64; 2];
            for tap in 0..TAPS {
                let index = (start + tap as i64 - self.first_index) as usize;
                let sample = self.history[index];
                let weight = self.kernels[phase_index][tap]
                    + (self.kernels[phase_index + 1][tap] - self.kernels[phase_index][tap]) * mix;
                frame[0] += f64::from(sample[0]) * weight;
                frame[1] += f64::from(sample[1]) * weight;
            }
            output.extend(frame.map(|value| if value.is_finite() { value as f32 } else { 0.0 }));
            self.output_frames += 1;
        }
        let next_center =
            (self.output_frames as u128 * input_rate as u128 / self.output_rate as u128) as i64;
        let keep_from = next_center - HALF + 1;
        while self.first_index < keep_from && !self.history.is_empty() {
            self.history.pop_front();
            self.first_index += 1;
        }
        output
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn equal_rate_is_exact_and_duplicates_mono() {
        let mut resampler = StreamingStereoResampler::new(48_000);
        assert_eq!(
            resampler.convert(&[0.25, -0.5], 48_000, 1),
            vec![0.25, 0.25, -0.5, -0.5]
        );
    }
    #[test]
    fn packet_boundaries_preserve_phase_and_filter_history() {
        let input: Vec<f32> = (0..48_000)
            .flat_map(|i| {
                let sample = (std::f64::consts::TAU * 997.0 * i as f64 / 48_000.0).sin() as f32;
                [sample, -sample]
            })
            .collect();
        let whole = StreamingStereoResampler::new(44_100).convert(&input, 48_000, 2);
        let mut chunked = StreamingStereoResampler::new(44_100);
        let output: Vec<f32> = input
            .chunks(512 * 2)
            .flat_map(|block| chunked.convert(block, 48_000, 2))
            .collect();
        assert_eq!(whole, output);
        // FIR look-ahead withholds ~29 output frames, rather than losing 37.5
        // frames every second through independent packet rounding.
        assert!((44_068..=44_072).contains(&(output.len() / 2)));
        assert!(output
            .as_chunks::<2>()
            .0
            .iter()
            .all(|frame| (frame[0] + frame[1]).abs() < 1.0e-6));
    }
    #[test]
    fn downsampling_rejects_out_of_band_tones() {
        let input: Vec<f32> = (0..9600)
            .flat_map(|i| {
                let sample = (std::f64::consts::TAU * 30_000.0 * i as f64 / 96_000.0).sin() as f32;
                [sample, sample]
            })
            .collect();
        let output = StreamingStereoResampler::new(48_000).convert(&input, 96_000, 2);
        let rms = (output[512..]
            .iter()
            .map(|x| f64::from(*x).powi(2))
            .sum::<f64>()
            / (output.len() - 512) as f64)
            .sqrt();
        assert!(rms < 0.005, "aliased out-of-band RMS {rms}");
    }
}
