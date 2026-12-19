//! Real-time WASAPI Render Stream for the Built-in Test Signal Generator.
//!
//! Generates Sine, Logarithmic Sweep, Pink Noise, White Noise, Silence, or Stereo L/R
//! test signals, routes them through the live `AudioProcessor` (full Rust DSP chain),
//! and renders them directly to the selected Windows playback endpoint.

use crate::{AudioError, AudioProcessor, StreamConfig};
use bytemuck::cast_slice;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use uzjam_dsp::{RealtimeAnalyzer, TestSignalConfig, TestSignalGenerator, VisualizerSnapshot};
use wasapi::{DeviceEnumerator, Direction, SampleType, StreamMode, WaveFormat};

pub struct WasapiSignalGeneratorStream {
    stop_flag: Arc<AtomicBool>,
    signal_config: Arc<Mutex<TestSignalConfig>>,
    analyzer: Arc<RealtimeAnalyzer>,
    sample_rate_hz: u32,
    worker: Option<JoinHandle<()>>,
}

impl WasapiSignalGeneratorStream {
    pub fn start(
        output_device_id: Option<String>,
        signal_config: TestSignalConfig,
        mut processor: Box<dyn AudioProcessor>,
    ) -> Result<Self, AudioError> {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let shared_cfg = Arc::new(Mutex::new(signal_config));
        let analyzer = Arc::new(RealtimeAnalyzer::new(48_000));

        // Probe sample rate first synchronously so caller knows exact hardware rate
        let sample_rate_hz = {
            let _ = wasapi::initialize_mta();
            let enumerator = DeviceEnumerator::new().map_err(|e| {
                AudioError::BackendUnavailable(format!("MMDeviceEnumerator failed: {e}"))
            })?;
            let device = match output_device_id.as_deref().filter(|s| !s.trim().is_empty()) {
                Some(id) => enumerator.get_device(id).map_err(|e| {
                    AudioError::DeviceNotFound(format!("Output device unavailable: {e}"))
                })?,
                None => enumerator
                    .get_default_device(&Direction::Render)
                    .map_err(|e| {
                        AudioError::DeviceNotFound(format!(
                            "Default playback device unavailable: {e}"
                        ))
                    })?,
            };
            let client = device
                .get_iaudioclient()
                .map_err(|e| AudioError::StreamFailure(format!("IAudioClient failed: {e}")))?;
            let mix = client
                .get_mixformat()
                .map_err(|e| AudioError::StreamFailure(format!("get_mixformat failed: {e}")))?;
            mix.get_samplespersec()
        };

        let _ = processor.prepare(&StreamConfig {
            sample_rate_hz,
            channels: 2,
            ..StreamConfig::default()
        });
        analyzer.set_sample_rate(sample_rate_hz);

        let w_stop = Arc::clone(&stop_flag);
        let w_cfg = Arc::clone(&shared_cfg);
        let w_analyzer = Arc::clone(&analyzer);

        let worker = thread::Builder::new()
            .name("uzjam-signal-generator".into())
            .spawn(move || {
                let _ = wasapi::initialize_mta();
                let _ = render_signal_loop(
                    output_device_id.as_deref(),
                    sample_rate_hz,
                    w_cfg,
                    processor,
                    w_analyzer,
                    w_stop,
                );
            })
            .map_err(|e| {
                AudioError::StreamFailure(format!("Could not spawn generator thread: {e}"))
            })?;

        Ok(Self {
            stop_flag,
            signal_config: shared_cfg,
            analyzer,
            sample_rate_hz,
            worker: Some(worker),
        })
    }

    pub fn update_signal(&self, config: TestSignalConfig) {
        if let Ok(mut guard) = self.signal_config.lock() {
            *guard = config;
        }
    }

    pub fn sample_rate_hz(&self) -> u32 {
        self.sample_rate_hz
    }

    pub fn snapshot(&self) -> VisualizerSnapshot {
        self.analyzer.snapshot()
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for WasapiSignalGeneratorStream {
    fn drop(&mut self) {
        self.stop();
    }
}

fn render_signal_loop(
    output_device_id: Option<&str>,
    sample_rate_hz: u32,
    shared_cfg: Arc<Mutex<TestSignalConfig>>,
    mut processor: Box<dyn AudioProcessor>,
    analyzer: Arc<RealtimeAnalyzer>,
    stop_flag: Arc<AtomicBool>,
) -> Result<(), AudioError> {
    let enumerator = DeviceEnumerator::new()
        .map_err(|e| AudioError::BackendUnavailable(format!("MMDeviceEnumerator failed: {e}")))?;
    let device = match output_device_id.filter(|s| !s.trim().is_empty()) {
        Some(id) => enumerator
            .get_device(id)
            .map_err(|e| AudioError::DeviceNotFound(format!("Output unavailable: {e}")))?,
        None => enumerator
            .get_default_device(&Direction::Render)
            .map_err(|e| AudioError::DeviceNotFound(format!("Default output unavailable: {e}")))?,
    };

    let mut audio_client = device
        .get_iaudioclient()
        .map_err(|e| AudioError::StreamFailure(format!("IAudioClient failed: {e}")))?;

    let format = WaveFormat::new(32, 32, &SampleType::Float, sample_rate_hz as usize, 2, None);
    let mode = StreamMode::EventsShared {
        autoconvert: true,
        buffer_duration_hns: 200_000, // 20 ms low-latency shared buffer
    };
    audio_client
        .initialize_client(&format, &Direction::Render, &mode)
        .map_err(|e| AudioError::StreamFailure(format!("Generator WASAPI init failed: {e}")))?;

    let buffer_frames = audio_client
        .get_buffer_size()
        .map_err(|e| AudioError::StreamFailure(format!("Buffer frame count failed: {e}")))?
        as usize;
    let event_handle = audio_client
        .set_get_eventhandle()
        .map_err(|e| AudioError::StreamFailure(format!("Generator event handle failed: {e}")))?;
    let render_client = audio_client
        .get_audiorenderclient()
        .map_err(|e| AudioError::StreamFailure(format!("IAudioRenderClient failed: {e}")))?;

    let initial_cfg = shared_cfg.lock().map(|g| *g).unwrap_or_default();
    let mut generator = TestSignalGenerator::new(initial_cfg, f64::from(sample_rate_hz));
    let mut pcm = vec![0.0_f32; buffer_frames * 2];

    audio_client
        .start_stream()
        .map_err(|e| AudioError::StreamFailure(format!("Generator start failed: {e}")))?;

    while !stop_flag.load(Ordering::Acquire) {
        let _ = event_handle.wait_for_event(50);
        if stop_flag.load(Ordering::Acquire) {
            break;
        }
        if let Ok(cfg) = shared_cfg.try_lock() {
            if *cfg != generator.config() {
                generator.set_config(*cfg);
            }
        }
        let padding = match audio_client.get_current_padding() {
            Ok(p) => p as usize,
            Err(_) => break,
        };
        let available = buffer_frames.saturating_sub(padding);
        if available == 0 {
            continue;
        }
        let slice = &mut pcm[..available * 2];
        generator.fill_interleaved_stereo(slice);
        processor.process(slice, 2);
        analyzer.push_interleaved(slice, 2);
        let bytes: &[u8] = cast_slice(slice);
        if render_client
            .write_to_device(available, bytes, None)
            .is_err()
        {
            break;
        }
    }

    let _ = audio_client.stop_stream();
    processor.stopped();
    Ok(())
}
