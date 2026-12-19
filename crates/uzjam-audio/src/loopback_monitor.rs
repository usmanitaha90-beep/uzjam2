//! Non-intrusive Windows WASAPI Loopback Visualization Monitor.
//!
//! Captures live shared-mode playback audio from the active or selected Windows
//! output endpoint purely for metering & visualization (VU, Peak, LUFS, Spectrum,
//! Oscilloscope, Lissajous, Phase Correlation, Waterfall). Does NOT render or modify
//! audio, cannot cause feedback loops, and works independently of whether DSP is active.

use crate::AudioError;
use bytemuck::cast_slice;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use uzjam_dsp::{RealtimeAnalyzer, VisualizerSnapshot};
use wasapi::{DeviceEnumerator, Direction, SampleType, StreamMode, WaveFormat};

const IDLE_DECAY_MS: u64 = 180;

pub struct WasapiLoopbackMonitor {
    analyzer: Arc<RealtimeAnalyzer>,
    active_device_id: Arc<Mutex<Option<String>>>,
    active_device_name: Arc<Mutex<Option<String>>>,
    stop_flag: Arc<AtomicBool>,
    worker: Option<JoinHandle<()>>,
}

impl WasapiLoopbackMonitor {
    pub fn start(target_device_id: Option<String>) -> Self {
        let analyzer = Arc::new(RealtimeAnalyzer::new(48_000));
        let active_device_id = Arc::new(Mutex::new(None));
        let active_device_name = Arc::new(Mutex::new(None));
        let stop_flag = Arc::new(AtomicBool::new(false));

        let w_analyzer = Arc::clone(&analyzer);
        let w_dev_id = Arc::clone(&active_device_id);
        let w_dev_name = Arc::clone(&active_device_name);
        let w_stop = Arc::clone(&stop_flag);

        let worker = thread::Builder::new()
            .name("uzjam-loopback-monitor".into())
            .spawn(move || {
                let _ = wasapi::initialize_mta();
                run_monitor_loop(target_device_id, w_analyzer, w_dev_id, w_dev_name, w_stop);
            })
            .ok();

        Self {
            analyzer,
            active_device_id,
            active_device_name,
            stop_flag,
            worker,
        }
    }

    pub fn snapshot(&self) -> VisualizerSnapshot {
        self.analyzer.snapshot()
    }

    pub fn reset_loudness(&self) {
        self.analyzer.reset_loudness();
    }

    pub fn active_device(&self) -> (Option<String>, Option<String>) {
        let id = self.active_device_id.lock().ok().and_then(|g| g.clone());
        let name = self.active_device_name.lock().ok().and_then(|g| g.clone());
        (id, name)
    }

    pub fn stop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for WasapiLoopbackMonitor {
    fn drop(&mut self) {
        self.stop();
    }
}

fn run_monitor_loop(
    target_device_id: Option<String>,
    analyzer: Arc<RealtimeAnalyzer>,
    active_device_id: Arc<Mutex<Option<String>>>,
    active_device_name: Arc<Mutex<Option<String>>>,
    stop_flag: Arc<AtomicBool>,
) {
    while !stop_flag.load(Ordering::Acquire) {
        let result = capture_session(
            target_device_id.as_deref(),
            &analyzer,
            &active_device_id,
            &active_device_name,
            &stop_flag,
        );
        if stop_flag.load(Ordering::Acquire) {
            break;
        }
        // If endpoint disappeared or reset, pause briefly before re-acquiring cleanly
        if result.is_err() {
            analyzer.reset();
            for _ in 0..10 {
                if stop_flag.load(Ordering::Acquire) {
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
        }
    }
}

fn capture_session(
    target_device_id: Option<&str>,
    analyzer: &RealtimeAnalyzer,
    active_device_id: &Mutex<Option<String>>,
    active_device_name: &Mutex<Option<String>>,
    stop_flag: &AtomicBool,
) -> Result<(), AudioError> {
    let enumerator = DeviceEnumerator::new()
        .map_err(|e| AudioError::BackendUnavailable(format!("MMDeviceEnumerator failed: {e}")))?;

    let device = match target_device_id.filter(|s| !s.trim().is_empty()) {
        Some(id) => enumerator
            .get_device(id)
            .or_else(|_| enumerator.get_default_device(&Direction::Render))
            .map_err(|e| {
                AudioError::DeviceNotFound(format!("Loopback endpoint unavailable: {e}"))
            })?,
        None => enumerator
            .get_default_device(&Direction::Render)
            .map_err(|e| {
                AudioError::DeviceNotFound(format!("Default render endpoint unavailable: {e}"))
            })?,
    };

    let dev_id = device.get_id().ok();
    let dev_name = device.get_friendlyname().ok();
    if let Ok(mut guard) = active_device_id.lock() {
        *guard = dev_id.clone();
    }
    if let Ok(mut guard) = active_device_name.lock() {
        *guard = dev_name;
    }

    let mut audio_client = device
        .get_iaudioclient()
        .map_err(|e| AudioError::StreamFailure(format!("IAudioClient failed: {e}")))?;

    let mix_format = audio_client
        .get_mixformat()
        .map_err(|e| AudioError::StreamFailure(format!("get_mixformat failed: {e}")))?;
    let sample_rate = mix_format.get_samplespersec();
    let channels = mix_format.get_nchannels().max(1);
    let desired_format = WaveFormat::new(
        32,
        32,
        &SampleType::Float,
        sample_rate as usize,
        channels as usize,
        None,
    );

    analyzer.set_sample_rate(sample_rate);

    let mode = StreamMode::EventsShared {
        autoconvert: true,
        buffer_duration_hns: 400_000, // 40 ms shared buffer
    };
    // Capture loopback from render endpoint: Direction::Capture on a Render device
    audio_client
        .initialize_client(&desired_format, &Direction::Capture, &mode)
        .map_err(|e| AudioError::StreamFailure(format!("WASAPI loopback init failed: {e}")))?;

    let event_handle = audio_client
        .set_get_eventhandle()
        .map_err(|e| AudioError::StreamFailure(format!("Loopback event handle failed: {e}")))?;

    let capture_client = audio_client
        .get_audiocaptureclient()
        .map_err(|e| AudioError::StreamFailure(format!("IAudioCaptureClient failed: {e}")))?;

    audio_client
        .start_stream()
        .map_err(|e| AudioError::StreamFailure(format!("Loopback start failed: {e}")))?;

    let block_align = (channels as usize) * 4;
    let mut raw_buf = Vec::<u8>::with_capacity(4096 * block_align);
    let silence_chunk = vec![0.0_f32; 512 * channels as usize];
    let mut last_packet_at = Instant::now();
    let mut last_default_check = Instant::now();

    while !stop_flag.load(Ordering::Acquire) {
        // Wait up to 40ms for audio buffer event so idle CPU stays near 0%
        let _ = event_handle.wait_for_event(40);

        let mut got_packets = false;
        loop {
            let next_frames = match capture_client.get_next_packet_size() {
                Ok(Some(frames)) if frames > 0 => frames,
                Ok(_) => break,
                Err(_) => {
                    let _ = audio_client.stop_stream();
                    return Err(AudioError::StreamFailure("Loopback endpoint reset".into()));
                }
            };
            let byte_len = (next_frames as usize) * block_align;
            raw_buf.resize(byte_len, 0);
            match capture_client.read_from_device(&mut raw_buf) {
                Ok((frames_read, info)) => {
                    got_packets = true;
                    last_packet_at = Instant::now();
                    if info.flags.silent {
                        let zeros = (frames_read as usize).min(512) * channels as usize;
                        analyzer.push_interleaved(&silence_chunk[..zeros], channels as usize);
                    } else if frames_read > 0 {
                        let sample_bytes = (frames_read as usize) * block_align;
                        let samples: &[f32] = cast_slice(&raw_buf[..sample_bytes]);
                        analyzer.push_interleaved(samples, channels as usize);
                    }
                }
                Err(_) => {
                    let _ = audio_client.stop_stream();
                    return Err(AudioError::StreamFailure("Loopback read failed".into()));
                }
            }
        }

        // In Windows WASAPI loopback, when nothing is playing on an endpoint, no events fire.
        // Push gentle silence blocks after IDLE_DECAY_MS so meters decay naturally to -infinity.
        if !got_packets && last_packet_at.elapsed() > Duration::from_millis(IDLE_DECAY_MS) {
            analyzer.push_interleaved(&silence_chunk, channels as usize);
            last_packet_at = Instant::now();
        }

        // If tracking the Windows default output, periodically check whether the default endpoint changed
        if target_device_id.is_none() && last_default_check.elapsed() > Duration::from_secs(2) {
            last_default_check = Instant::now();
            if let Ok(current_default) = enumerator.get_default_device(&Direction::Render) {
                if current_default.get_id().ok() != dev_id {
                    let _ = audio_client.stop_stream();
                    return Ok(()); // Re-acquire the new default device seamlessly
                }
            }
        }
    }

    let _ = audio_client.stop_stream();
    Ok(())
}
