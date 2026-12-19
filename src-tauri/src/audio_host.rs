use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, TryLockError};
use uzjam_audio::{
    AudioBackend, AudioDevice, AudioError, AudioProcessor, AudioRoute, AudioSource,
    AudioSourceKind, AudioStream, PlatformCapabilities, SampleFormat, StreamConfig, StreamState,
    StreamTelemetry,
};
use uzjam_core::{UzjamProfile, ValidationSeverity};
use uzjam_dsp::{
    DspChainProcessor, DspChainTelemetry, RealtimeAnalyzer, SharedChainMeter, TestSignalConfig,
    VisualizerSnapshot,
};

#[cfg(windows)]
use uzjam_audio::{
    ExternalPcmInput, WasapiBackend, WasapiLoopbackMonitor, WasapiSignalGeneratorStream,
};

const DEFAULT_SAMPLE_RATE_HZ: u32 = 48_000;
const DEFAULT_BUFFER_FRAMES: u32 = 256;
const PROFILE_CROSSFADE_MS: u32 = 12;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioInventory {
    pub backend: String,
    pub input_devices: Vec<AudioSource>,
    pub output_devices: Vec<AudioDevice>,
    pub default_input_id: Option<String>,
    pub default_output_id: Option<String>,
    pub recommended_input_id: Option<String>,
    pub capabilities: PlatformCapabilities,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStartRequest {
    pub source_device_id: String,
    pub output_device_id: String,
    pub preferred_buffer_frames: Option<u32>,
    pub profile: UzjamProfile,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionAudioStartRequest {
    pub output_device_id: String,
    pub preferred_buffer_frames: Option<u32>,
    pub profile: UzjamProfile,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAudioStatus {
    pub available: bool,
    pub running: bool,
    pub state: StreamState,
    pub backend: String,
    pub status_detail: String,
    pub source_device_id: Option<String>,
    pub output_device_id: Option<String>,
    pub sample_rate_hz: u32,
    pub channels: u16,
    pub sample_format: &'static str,
    pub buffer_frames: u32,
    pub estimated_latency_ms: f64,
    pub queue_fill_frames: u32,
    pub queue_capacity_frames: u32,
    pub clock_adjustments: u64,
    pub xruns: u64,
    pub dropped_frames: u64,
    pub underrun_frames: u64,
    pub discontinuities: u64,
    pub clipped_samples: u64,
    pub input_peak_dbfs: f32,
    pub output_peak_dbfs: f32,
    pub output_rms_dbfs: [f32; 2],
    pub output_channel_peak_dbfs: [f32; 2],
    pub spectrum_dbfs: Vec<f32>,
    pub monitor_available: bool,
    pub last_error: Option<String>,
}

impl NativeAudioStatus {
    fn idle(available: bool, backend: &str, last_error: Option<String>) -> Self {
        Self {
            available,
            running: false,
            state: StreamState::Idle,
            backend: backend.into(),
            status_detail: if available {
                "Choose a source and listening output.".into()
            } else {
                "Native audio is available on Windows.".into()
            },
            source_device_id: None,
            output_device_id: None,
            sample_rate_hz: 0,
            channels: 0,
            sample_format: "f32",
            buffer_frames: 0,
            estimated_latency_ms: 0.0,
            queue_fill_frames: 0,
            queue_capacity_frames: 0,
            clock_adjustments: 0,
            xruns: 0,
            dropped_frames: 0,
            underrun_frames: 0,
            discontinuities: 0,
            clipped_samples: 0,
            input_peak_dbfs: -120.0,
            output_peak_dbfs: -120.0,
            output_rms_dbfs: [-120.0; 2],
            output_channel_peak_dbfs: [-120.0; 2],
            spectrum_dbfs: vec![-120.0; 96],
            monitor_available: false,
            last_error,
        }
    }
}

enum ProcessorPhase {
    Stable(Box<DspChainProcessor>),
    Crossfading {
        from: Box<DspChainProcessor>,
        to: Box<DspChainProcessor>,
        completed_frames: u32,
        total_frames: u32,
    },
    LatencyTransition {
        from: Box<DspChainProcessor>,
        to: Box<DspChainProcessor>,
        completed_frames: u32,
        total_frames: u32,
    },
}

struct LiveEqProcessor {
    phase: Option<ProcessorPhase>,
    pending: Arc<Mutex<Option<Box<DspChainProcessor>>>>,
    meter: Arc<SharedChainMeter>,
    analyzer: Arc<RealtimeAnalyzer>,
    crossfade_frames: u32,
}

impl LiveEqProcessor {
    fn new(
        initial: DspChainProcessor,
        pending: Arc<Mutex<Option<Box<DspChainProcessor>>>>,
        meter: Arc<SharedChainMeter>,
        analyzer: Arc<RealtimeAnalyzer>,
        sample_rate_hz: u32,
    ) -> Self {
        meter.set_latency_frames(initial.latency_frames() as u32);
        analyzer.set_sample_rate(sample_rate_hz);
        Self {
            phase: Some(ProcessorPhase::Stable(Box::new(initial))),
            pending,
            meter,
            analyzer,
            crossfade_frames: (sample_rate_hz.saturating_mul(PROFILE_CROSSFADE_MS) / 1_000).max(1),
        }
    }

    fn take_pending(&self) -> Option<Box<DspChainProcessor>> {
        match self.pending.try_lock() {
            Ok(mut slot) => slot.take(),
            Err(TryLockError::Poisoned(error)) => error.into_inner().take(),
            Err(TryLockError::WouldBlock) => None,
        }
    }

    fn install(&mut self, next: Box<DspChainProcessor>) {
        let current = self
            .phase
            .take()
            .expect("processor phase is always present");
        let from = match current {
            ProcessorPhase::Stable(processor) => processor,
            ProcessorPhase::Crossfading { to, .. } => to,
            ProcessorPhase::LatencyTransition { to, .. } => to,
        };
        self.phase = if from.latency_frames() == next.latency_frames() {
            Some(ProcessorPhase::Crossfading {
                from,
                to: next,
                completed_frames: 0,
                total_frames: self.crossfade_frames,
            })
        } else {
            Some(ProcessorPhase::LatencyTransition {
                from,
                to: next,
                completed_frames: 0,
                total_frames: self.crossfade_frames,
            })
        };
    }

    fn finish_crossfade_if_ready(&mut self) {
        let finished = matches!(
            self.phase,
            Some(ProcessorPhase::Crossfading {
                completed_frames,
                total_frames,
                ..
            } | ProcessorPhase::LatencyTransition {
                completed_frames,
                total_frames,
                ..
            }) if completed_frames >= total_frames
        );
        if !finished {
            return;
        }
        if let Some(phase) = self.phase.take() {
            match phase {
                ProcessorPhase::Crossfading { to, .. }
                | ProcessorPhase::LatencyTransition { to, .. } => {
                    self.phase = Some(ProcessorPhase::Stable(to));
                }
                ProcessorPhase::Stable(processor) => {
                    self.phase = Some(ProcessorPhase::Stable(processor));
                }
            }
        }
    }
}

impl AudioProcessor for LiveEqProcessor {
    fn process(&mut self, interleaved: &mut [f32], channels: u16) {
        if let Some(next) = self.take_pending() {
            self.meter.set_latency_frames(next.latency_frames() as u32);
            self.install(next);
        }
        if channels < 2 {
            return;
        }

        let mut in_peak = [0.0_f32; 2];
        let mut out_peak = [0.0_f32; 2];

        for frame in interleaved.chunks_exact_mut(channels as usize) {
            let left = if frame[0].is_finite() { frame[0] } else { 0.0 };
            let right = if frame[1].is_finite() { frame[1] } else { 0.0 };
            in_peak[0] = in_peak[0].max(left.abs());
            in_peak[1] = in_peak[1].max(right.abs());
            match self
                .phase
                .as_mut()
                .expect("processor phase is always present")
            {
                ProcessorPhase::Stable(processor) => {
                    let (processed_left, processed_right) =
                        processor.process_stereo_frame(left, right);
                    frame[0] = finite_or_silence(processed_left);
                    frame[1] = finite_or_silence(processed_right);
                }
                ProcessorPhase::Crossfading {
                    from,
                    to,
                    completed_frames,
                    total_frames,
                } => {
                    let (old_left, old_right) = from.process_stereo_frame(left, right);
                    let (new_left, new_right) = to.process_stereo_frame(left, right);
                    let mix = (*completed_frames as f32 / *total_frames as f32).clamp(0.0, 1.0);
                    frame[0] = finite_or_silence(old_left + (new_left - old_left) * mix);
                    frame[1] = finite_or_silence(old_right + (new_right - old_right) * mix);
                    *completed_frames = completed_frames.saturating_add(1);
                }
                ProcessorPhase::LatencyTransition {
                    from,
                    to,
                    completed_frames,
                    total_frames,
                } => {
                    let old = from.process_stereo_frame(left, right);
                    let new = to.process_stereo_frame(left, right);
                    let midpoint = (*total_frames / 2).max(1);
                    let (output, gain) = if *completed_frames < midpoint {
                        (old, 1.0 - *completed_frames as f32 / midpoint as f32)
                    } else {
                        let rise_frames = total_frames.saturating_sub(midpoint).max(1);
                        (
                            new,
                            (completed_frames.saturating_sub(midpoint) as f32 / rise_frames as f32)
                                .clamp(0.0, 1.0),
                        )
                    };
                    frame[0] = finite_or_silence(output.0 * gain);
                    frame[1] = finite_or_silence(output.1 * gain);
                    *completed_frames = completed_frames.saturating_add(1);
                }
            }
            out_peak[0] = out_peak[0].max(frame[0].abs());
            out_peak[1] = out_peak[1].max(frame[1].abs());
            self.finish_crossfade_if_ready();
        }

        // Publish real-time block telemetry (input/output peaks + live compressor/limiter GR)
        // directly from the active audio processing path with zero heap allocations.
        let (comp_gr, lim_gr) = match self.phase.as_ref() {
            Some(ProcessorPhase::Stable(p)) => (
                p.compressor_gain_reduction_db() as f32,
                p.limiter_gain_reduction_db() as f32,
            ),
            Some(ProcessorPhase::Crossfading { to, .. })
            | Some(ProcessorPhase::LatencyTransition { to, .. }) => (
                to.compressor_gain_reduction_db() as f32,
                to.limiter_gain_reduction_db() as f32,
            ),
            None => (0.0, 0.0),
        };
        self.meter.record_block(in_peak, out_peak, comp_gr, lim_gr);
        self.analyzer
            .push_interleaved(interleaved, channels as usize);
    }

    fn stopped(&mut self) {
        self.meter.reset();
        self.analyzer.reset();
    }
}

fn finite_or_silence(sample: f32) -> f32 {
    if sample.is_finite() {
        sample
    } else {
        0.0
    }
}

pub struct AudioHost {
    #[cfg(windows)]
    backend: WasapiBackend,
    stream: Option<Box<dyn AudioStream>>,
    #[cfg(windows)]
    external_input: Option<ExternalPcmInput>,
    #[cfg(windows)]
    loopback_monitor: Option<WasapiLoopbackMonitor>,
    #[cfg(windows)]
    signal_generator: Option<WasapiSignalGeneratorStream>,
    #[cfg(windows)]
    generator_pending: Option<Arc<Mutex<Option<Box<DspChainProcessor>>>>>,
    chain_meter: Arc<SharedChainMeter>,
    route_analyzer: Arc<RealtimeAnalyzer>,
    pending_processor: Option<Arc<Mutex<Option<Box<DspChainProcessor>>>>>,
    active_sample_rate_hz: u32,
    active_dsp_latency_frames: u32,
    last_request: Option<NativeStartRequest>,
    last_external_request: Option<ExtensionAudioStartRequest>,
    last_error: Option<String>,
}

impl Default for AudioHost {
    fn default() -> Self {
        Self::new()
    }
}

impl AudioHost {
    pub fn new() -> Self {
        Self {
            #[cfg(windows)]
            backend: WasapiBackend::new(),
            stream: None,
            #[cfg(windows)]
            external_input: None,
            #[cfg(windows)]
            loopback_monitor: None,
            #[cfg(windows)]
            signal_generator: None,
            #[cfg(windows)]
            generator_pending: None,
            chain_meter: Arc::new(SharedChainMeter::new()),
            route_analyzer: Arc::new(RealtimeAnalyzer::new(DEFAULT_SAMPLE_RATE_HZ)),
            pending_processor: None,
            active_sample_rate_hz: 0,
            active_dsp_latency_frames: 0,
            last_request: None,
            last_external_request: None,
            last_error: None,
        }
    }

    pub fn ensure_monitor_running(&mut self, device_id: Option<String>) {
        #[cfg(windows)]
        {
            if let Some(existing) = &self.loopback_monitor {
                if device_id.is_none() {
                    return;
                }
                let (cur_id, _) = existing.active_device();
                if cur_id == device_id {
                    return;
                }
            }
            if let Some(mut old) = self.loopback_monitor.take() {
                old.stop();
            }
            self.loopback_monitor = Some(WasapiLoopbackMonitor::start(device_id));
        }
        #[cfg(not(windows))]
        {
            let _ = device_id;
        }
    }

    pub fn active_sample_rate_hz(&self) -> u32 {
        if self.active_sample_rate_hz > 0 {
            return self.active_sample_rate_hz;
        }
        #[cfg(windows)]
        if let Some(gen) = &self.signal_generator {
            return gen.sample_rate_hz();
        }
        #[cfg(windows)]
        if let Some(mon) = &self.loopback_monitor {
            let sr = mon.snapshot().sample_rate_hz;
            if sr >= 8_000 {
                return sr;
            }
        }
        DEFAULT_SAMPLE_RATE_HZ
    }

    pub fn visualizer_snapshot_with_source(&mut self) -> (VisualizerSnapshot, &'static str) {
        #[cfg(windows)]
        {
            if let Some(gen) = &self.signal_generator {
                return (gen.snapshot(), "signal-generator");
            }
            if let Some(stream) = &self.stream {
                if stream.is_running() {
                    return (self.route_analyzer.snapshot(), "dsp-route");
                }
            }
            if self.loopback_monitor.is_none() {
                self.loopback_monitor = Some(WasapiLoopbackMonitor::start(None));
            }
            if let Some(mon) = &self.loopback_monitor {
                return (mon.snapshot(), "loopback-monitor");
            }
        }
        (VisualizerSnapshot::default(), "idle")
    }

    pub fn reset_loudness(&self) {
        self.route_analyzer.reset_loudness();
        #[cfg(windows)]
        if let Some(mon) = &self.loopback_monitor {
            mon.reset_loudness();
        }
    }

    pub fn chain_telemetry(&self) -> DspChainTelemetry {
        self.chain_meter.snapshot()
    }

    pub fn start_signal_generator(
        &mut self,
        output_device_id: Option<String>,
        signal_config: TestSignalConfig,
        profile: &UzjamProfile,
    ) -> Result<u32, String> {
        #[cfg(not(windows))]
        {
            let _ = (output_device_id, signal_config, profile);
            Err("Hardware signal generator is available on Windows.".into())
        }
        #[cfg(windows)]
        {
            self.stop_signal_generator();
            validate_profile(profile)?;
            // Probe target output sample rate (fallback 48k)
            let outputs = self.backend.output_devices().map_err(audio_error)?;
            let sr = output_device_id
                .as_deref()
                .and_then(|id| outputs.iter().find(|d| d.id == id))
                .or_else(|| outputs.iter().find(|d| d.is_default))
                .and_then(|d| d.supported_sample_rates.first().copied())
                .filter(|r| (8_000..=384_000).contains(r))
                .unwrap_or(DEFAULT_SAMPLE_RATE_HZ);
            let initial = DspChainProcessor::from_profile_with_meter(
                profile,
                f64::from(sr),
                Some(Arc::clone(&self.chain_meter)),
            )
            .map_err(|e| format!("Could not initialize DSP chain for signal generator: {e:?}"))?;
            let pending = Arc::new(Mutex::new(None));
            let proc = LiveEqProcessor::new(
                initial,
                Arc::clone(&pending),
                Arc::clone(&self.chain_meter),
                Arc::clone(&self.route_analyzer),
                sr,
            );
            let stream =
                WasapiSignalGeneratorStream::start(output_device_id, signal_config, Box::new(proc))
                    .map_err(audio_error)?;
            let actual_sr = stream.sample_rate_hz();
            self.generator_pending = Some(pending);
            self.signal_generator = Some(stream);
            Ok(actual_sr)
        }
    }

    pub fn update_signal_generator(&self, signal_config: TestSignalConfig) -> bool {
        #[cfg(windows)]
        if let Some(gen) = &self.signal_generator {
            gen.update_signal(signal_config);
            return true;
        }
        #[cfg(not(windows))]
        let _ = signal_config;
        false
    }

    pub fn stop_signal_generator(&mut self) {
        #[cfg(windows)]
        {
            if let Some(mut gen) = self.signal_generator.take() {
                gen.stop();
            }
            self.generator_pending = None;
            if self.stream.is_none() {
                self.chain_meter.reset();
                self.route_analyzer.reset();
            }
        }
    }

    pub fn signal_generator_running(&self) -> bool {
        #[cfg(windows)]
        {
            self.signal_generator.is_some()
        }
        #[cfg(not(windows))]
        {
            false
        }
    }

    pub fn inventory(&self) -> Result<NativeAudioInventory, String> {
        #[cfg(not(windows))]
        {
            Err("The WASAPI audio host is only available on Windows.".into())
        }
        #[cfg(windows)]
        {
            let input_devices = self.backend.audio_sources().map_err(audio_error)?;
            let output_devices = self.backend.output_devices().map_err(audio_error)?;
            let default_input_id = self
                .backend
                .default_audio_source(AudioSourceKind::SystemLoopback)
                .map_err(audio_error)?
                .map(|device| device.id);
            let default_output_id = self
                .backend
                .default_output_device()
                .map_err(audio_error)?
                .map(|device| device.id);
            let recommended_input_id = input_devices
                .iter()
                .find(|source| {
                    source.kind == AudioSourceKind::SystemLoopback
                        && source.transport == uzjam_audio::DeviceTransport::Virtual
                        && Some(source.id.as_str()) != default_output_id.as_deref()
                })
                .map(|source| source.id.clone());
            Ok(NativeAudioInventory {
                backend: self.backend.backend_name().into(),
                input_devices,
                output_devices,
                default_input_id,
                default_output_id,
                recommended_input_id,
                capabilities: self.backend.capabilities(),
            })
        }
    }

    pub fn start(&mut self, request: NativeStartRequest) -> Result<NativeAudioStatus, String> {
        #[cfg(not(windows))]
        {
            let _ = request;
            Err("The WASAPI audio host is only available on Windows.".into())
        }
        #[cfg(windows)]
        {
            // A failed worker returns its terminal error while joining. Its handles are
            // still released, so recovery must continue instead of treating that prior
            // route error as a failure to stop the replacement route.
            let _ = self.stop_stream();
            validate_profile(&request.profile)?;
            let sources = self.backend.audio_sources().map_err(audio_error)?;
            let source = sources
                .into_iter()
                .find(|source| source.id == request.source_device_id)
                .ok_or_else(|| "The selected capture source is no longer available.".to_string())?;
            let outputs = self.backend.output_devices().map_err(audio_error)?;
            let output = outputs
                .into_iter()
                .find(|device| device.id == request.output_device_id)
                .ok_or_else(|| {
                    "The selected listening output is no longer available.".to_string()
                })?;
            let sample_rate_hz = output
                .supported_sample_rates
                .first()
                .copied()
                .filter(|rate| (8_000..=384_000).contains(rate))
                .unwrap_or(DEFAULT_SAMPLE_RATE_HZ);
            let preferred_buffer_frames = request
                .preferred_buffer_frames
                .unwrap_or(DEFAULT_BUFFER_FRAMES)
                .clamp(64, 4_096);
            let config = StreamConfig {
                sample_rate_hz,
                channels: 2,
                format: SampleFormat::F32,
                exclusive: false,
                preferred_buffer_frames: Some(preferred_buffer_frames),
            };
            let route = AudioRoute {
                source_device_id: source.id,
                source_kind: source.kind,
                output_device_id: output.id,
            };
            let initial = DspChainProcessor::from_profile_with_meter(
                &request.profile,
                sample_rate_hz as f64,
                Some(Arc::clone(&self.chain_meter)),
            )
            .map_err(|error| {
                format!("The EQ profile cannot run at {sample_rate_hz} Hz: {error:?}")
            })?;
            let dsp_latency_frames = initial.latency_frames() as u32;
            let pending = Arc::new(Mutex::new(None));
            let processor = LiveEqProcessor::new(
                initial,
                Arc::clone(&pending),
                Arc::clone(&self.chain_meter),
                Arc::clone(&self.route_analyzer),
                sample_rate_hz,
            );
            let mut stream = self
                .backend
                .open_processing_stream(route, config, Box::new(processor))
                .map_err(audio_error)?;
            if let Err(error) = stream.start() {
                self.last_error = Some(error.to_string());
                return Err(error.to_string());
            }
            self.active_sample_rate_hz = sample_rate_hz;
            self.active_dsp_latency_frames = dsp_latency_frames;
            self.pending_processor = Some(pending);
            self.external_input = None;
            self.stream = Some(stream);
            self.last_request = Some(request);
            self.last_external_request = None;
            self.last_error = None;
            Ok(self.status())
        }
    }

    pub fn start_external(
        &mut self,
        request: ExtensionAudioStartRequest,
    ) -> Result<NativeAudioStatus, String> {
        #[cfg(not(windows))]
        {
            let _ = request;
            Err("Chrome tab audio is currently available on Windows only.".into())
        }
        #[cfg(windows)]
        {
            let _ = self.stop_stream();
            validate_profile(&request.profile)?;
            let output = self
                .backend
                .output_devices()
                .map_err(audio_error)?
                .into_iter()
                .find(|device| device.id == request.output_device_id)
                .ok_or_else(|| {
                    "The selected listening output is no longer available.".to_string()
                })?;
            let sample_rate_hz = output
                .supported_sample_rates
                .first()
                .copied()
                .filter(|rate| (8_000..=384_000).contains(rate))
                .unwrap_or(DEFAULT_SAMPLE_RATE_HZ);
            let preferred_buffer_frames = request
                .preferred_buffer_frames
                .unwrap_or(DEFAULT_BUFFER_FRAMES)
                .clamp(64, 4_096);
            let config = StreamConfig {
                sample_rate_hz,
                channels: 2,
                format: SampleFormat::F32,
                exclusive: false,
                preferred_buffer_frames: Some(preferred_buffer_frames),
            };
            let initial = DspChainProcessor::from_profile_with_meter(
                &request.profile,
                sample_rate_hz as f64,
                Some(Arc::clone(&self.chain_meter)),
            )
            .map_err(|error| {
                format!("The EQ profile cannot run at {sample_rate_hz} Hz: {error:?}")
            })?;
            let dsp_latency_frames = initial.latency_frames() as u32;
            let pending = Arc::new(Mutex::new(None));
            let processor = LiveEqProcessor::new(
                initial,
                Arc::clone(&pending),
                Arc::clone(&self.chain_meter),
                Arc::clone(&self.route_analyzer),
                sample_rate_hz,
            );
            let (mut stream, input) = self
                .backend
                .open_external_processing_stream(output.id, config, Box::new(processor))
                .map_err(audio_error)?;
            if let Err(error) = stream.start() {
                self.last_error = Some(error.to_string());
                return Err(error.to_string());
            }
            self.active_sample_rate_hz = sample_rate_hz;
            self.active_dsp_latency_frames = dsp_latency_frames;
            self.pending_processor = Some(pending);
            self.external_input = Some(input);
            self.stream = Some(stream);
            self.last_request = None;
            self.last_external_request = Some(request);
            self.last_error = None;
            Ok(self.status())
        }
    }

    pub fn push_external_pcm(
        &self,
        samples: Vec<f32>,
        sample_rate_hz: u32,
        channels: u16,
    ) -> Result<(), String> {
        #[cfg(not(windows))]
        {
            let _ = (samples, sample_rate_hz, channels);
            Err("Chrome tab audio is currently available on Windows only.".into())
        }
        #[cfg(windows)]
        {
            let input = self.external_input.as_ref().ok_or_else(|| {
                "Choose Browser tab in UZjam before starting capture in Chrome.".to_string()
            })?;
            input
                .push_interleaved(samples, sample_rate_hz, channels)
                .map_err(audio_error)
        }
    }

    pub fn recover(&mut self) -> Result<NativeAudioStatus, String> {
        if let Some(request) = self.last_external_request.clone() {
            return self.start_external(request);
        }
        let request = self.last_request.clone().ok_or_else(|| {
            "There is no previously working Windows audio route to recover.".to_string()
        })?;
        self.start(request)
    }

    pub fn update_profile(&mut self, profile: UzjamProfile) -> Result<NativeAudioStatus, String> {
        validate_profile(&profile)?;
        #[cfg(windows)]
        if let (Some(gen), Some(pending)) = (&self.signal_generator, &self.generator_pending) {
            let sr = gen.sample_rate_hz();
            if let Ok(next_gen) = DspChainProcessor::from_profile_with_meter(
                &profile,
                f64::from(sr),
                Some(Arc::clone(&self.chain_meter)),
            ) {
                let mut slot = pending
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner);
                *slot = Some(Box::new(next_gen));
            }
        }

        let sample_rate_hz = self.active_sample_rate_hz;
        if sample_rate_hz == 0 || self.stream.is_none() {
            // Keep pending recovery requests aligned with the latest valid profile (Audit #7/#15).
            if let Some(request) = self.last_request.as_mut() {
                request.profile = profile.clone();
            }
            if let Some(request) = self.last_external_request.as_mut() {
                request.profile = profile;
            }
            return Ok(self.status());
        }
        let next = DspChainProcessor::from_profile_with_meter(
            &profile,
            sample_rate_hz as f64,
            Some(Arc::clone(&self.chain_meter)),
        )
        .map_err(|error| {
            format!("The EQ profile cannot run at {sample_rate_hz} Hz: {error:?}")
        })?;
        self.active_dsp_latency_frames = next.latency_frames() as u32;
        let pending = self
            .pending_processor
            .as_ref()
            .ok_or_else(|| "The real-time processor is unavailable.".to_string())?;
        let mut slot = pending
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        *slot = Some(Box::new(next));
        drop(slot);
        if let Some(request) = self.last_request.as_mut() {
            request.profile = profile.clone();
        }
        if let Some(request) = self.last_external_request.as_mut() {
            request.profile = profile;
        }
        Ok(self.status())
    }

    pub fn stop(&mut self) -> Result<(), String> {
        self.last_request = None;
        self.last_external_request = None;
        self.stop_signal_generator();
        #[cfg(windows)]
        if let Some(mut mon) = self.loopback_monitor.take() {
            mon.stop();
        }
        self.stop_stream()
    }

    fn stop_stream(&mut self) -> Result<(), String> {
        let Some(mut stream) = self.stream.take() else {
            self.pending_processor = None;
            #[cfg(windows)]
            {
                self.external_input = None;
            }
            self.active_sample_rate_hz = 0;
            self.active_dsp_latency_frames = 0;
            return Ok(());
        };
        let result = stream.stop().map_err(audio_error);
        self.pending_processor = None;
        #[cfg(windows)]
        {
            self.external_input = None;
        }
        self.active_sample_rate_hz = 0;
        self.active_dsp_latency_frames = 0;
        self.chain_meter.reset();
        self.route_analyzer.reset();
        if let Err(error) = &result {
            self.last_error = Some(error.clone());
        }
        result
    }

    pub fn stop_with_status(&mut self) -> Result<NativeAudioStatus, String> {
        self.stop()?;
        Ok(self.status())
    }

    pub fn status(&mut self) -> NativeAudioStatus {
        let backend_name = self.backend_name().to_string();
        let Some(stream) = self.stream.as_mut() else {
            return NativeAudioStatus::idle(cfg!(windows), &backend_name, self.last_error.clone());
        };
        if let Some(error) = stream.take_error() {
            self.last_error = Some(error.to_string());
        }
        let state = stream.state();
        let telemetry = stream.telemetry();
        let route = stream.route().clone();
        let config = stream.config();
        status_from_stream(
            &backend_name,
            state,
            telemetry,
            route,
            config,
            self.active_dsp_latency_frames,
            self.last_error.clone(),
        )
    }

    fn backend_name(&self) -> &str {
        #[cfg(windows)]
        {
            self.backend.backend_name()
        }
        #[cfg(not(windows))]
        {
            "Native audio unavailable"
        }
    }
}

impl Drop for AudioHost {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

fn validate_profile(profile: &UzjamProfile) -> Result<(), String> {
    if profile.schema_version != uzjam_core::PROFILE_SCHEMA_VERSION {
        return Err("The EQ profile uses an unsupported schema version.".into());
    }
    let errors: Vec<String> = profile
        .validate()
        .into_iter()
        .filter(|issue| issue.severity == ValidationSeverity::Error)
        .map(|issue| format!("{}: {}", issue.path, issue.message))
        .collect();
    if errors.is_empty() {
        Ok(())
    } else {
        Err(format!("The EQ profile is invalid: {}", errors.join("; ")))
    }
}

fn status_from_stream(
    backend: &str,
    state: StreamState,
    telemetry: StreamTelemetry,
    route: AudioRoute,
    config: StreamConfig,
    dsp_latency_frames: u32,
    last_error: Option<String>,
) -> NativeAudioStatus {
    let buffer_frames = telemetry
        .capture_buffer_frames
        .max(telemetry.render_buffer_frames)
        .max(config.preferred_buffer_frames.unwrap_or(0));
    let estimated_frames = telemetry.capture_buffer_frames as u64
        + telemetry.render_buffer_frames as u64
        + telemetry.queue_fill_frames as u64
        + dsp_latency_frames as u64;
    let estimated_latency_ms = if telemetry.sample_rate_hz == 0 {
        0.0
    } else {
        estimated_frames as f64 * 1_000.0 / telemetry.sample_rate_hz as f64
    };
    let running = state == StreamState::Running;
    NativeAudioStatus {
        available: true,
        running,
        state,
        backend: backend.into(),
        status_detail: if running && route.source_kind == AudioSourceKind::ExternalStream {
            "Chrome tab audio is passing through Rust DSP to the selected output.".into()
        } else if running {
            "Rust DSP is inserted between the selected Windows endpoints.".into()
        } else if state == StreamState::Failed {
            "The Windows audio route needs attention.".into()
        } else {
            "The Windows audio route is not running.".into()
        },
        source_device_id: Some(route.source_device_id),
        output_device_id: Some(route.output_device_id),
        sample_rate_hz: telemetry.sample_rate_hz,
        channels: telemetry.channels,
        sample_format: "f32",
        buffer_frames,
        estimated_latency_ms,
        queue_fill_frames: telemetry.queue_fill_frames,
        queue_capacity_frames: telemetry.queue_capacity_frames,
        clock_adjustments: telemetry.clock_adjustments,
        xruns: telemetry
            .discontinuities
            .saturating_add(telemetry.dropped_frames)
            .saturating_add(telemetry.underrun_frames),
        dropped_frames: telemetry.dropped_frames,
        underrun_frames: telemetry.underrun_frames,
        discontinuities: telemetry.discontinuities,
        clipped_samples: telemetry.clipped_samples,
        input_peak_dbfs: telemetry.input_peak_dbfs,
        output_peak_dbfs: telemetry.output_peak_dbfs,
        output_rms_dbfs: telemetry.output_rms_dbfs,
        output_channel_peak_dbfs: telemetry.output_channel_peak_dbfs,
        spectrum_dbfs: telemetry.spectrum_dbfs,
        monitor_available: telemetry.monitor_available,
        last_error,
    }
}

fn audio_error(error: AudioError) -> String {
    error.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FailedStream {
        route: AudioRoute,
    }
    impl AudioStream for FailedStream {
        fn route(&self) -> &AudioRoute {
            &self.route
        }
        fn config(&self) -> StreamConfig {
            StreamConfig::default()
        }
        fn start(&mut self) -> Result<(), AudioError> {
            Ok(())
        }
        fn stop(&mut self) -> Result<(), AudioError> {
            Ok(())
        }
        fn state(&self) -> StreamState {
            StreamState::Failed
        }
        fn telemetry(&self) -> StreamTelemetry {
            StreamTelemetry::default()
        }
        fn take_error(&mut self) -> Option<AudioError> {
            None
        }
    }

    #[test]
    fn live_profile_updates_are_retained_for_exact_route_recovery() {
        let profile: UzjamProfile =
            serde_json::from_str(include_str!("../../examples/he1000-reference.uzjam.json"))
                .unwrap();
        let mut host = AudioHost::new();
        host.stream = Some(Box::new(FailedStream {
            route: AudioRoute {
                source_device_id: "exact-source".into(),
                source_kind: AudioSourceKind::SystemLoopback,
                output_device_id: "exact-output".into(),
            },
        }));
        host.active_sample_rate_hz = 48_000;
        host.pending_processor = Some(Arc::new(Mutex::new(None)));
        host.last_request = Some(NativeStartRequest {
            source_device_id: "exact-source".into(),
            output_device_id: "exact-output".into(),
            preferred_buffer_frames: Some(256),
            profile: profile.clone(),
        });
        host.last_external_request = Some(ExtensionAudioStartRequest {
            output_device_id: "exact-output".into(),
            preferred_buffer_frames: Some(256),
            profile: profile.clone(),
        });
        let mut updated = profile;
        updated.dsp.preamp_db = -7.5;
        host.update_profile(updated.clone()).unwrap();
        assert_eq!(host.last_request.as_ref().unwrap().profile, updated);
        assert_eq!(
            host.last_external_request.as_ref().unwrap().profile,
            updated
        );
        assert_eq!(
            host.last_request.as_ref().unwrap().output_device_id,
            "exact-output"
        );
        host.stop().unwrap();
        assert!(host.last_request.is_none());
        assert!(host.last_external_request.is_none());
    }

    #[test]
    fn rejected_profile_update_preserves_recovery_profile_and_idle_updates_sync_pending_recovery() {
        let profile: UzjamProfile =
            serde_json::from_str(include_str!("../../examples/he1000-reference.uzjam.json"))
                .unwrap();
        let mut host = AudioHost::new();
        host.last_request = Some(NativeStartRequest {
            source_device_id: "src".into(),
            output_device_id: "dst".into(),
            preferred_buffer_frames: Some(256),
            profile: profile.clone(),
        });

        // Invalid profile must be rejected without mutating pending recovery state
        let mut bad = profile.clone();
        bad.schema_version = 999;
        assert!(host.update_profile(bad).is_err());
        assert_eq!(host.last_request.as_ref().unwrap().profile, profile);

        // Valid profile edited while disconnected must still update recovery request
        let mut good = profile;
        good.dsp.preamp_db = -4.25;
        host.update_profile(good.clone()).unwrap();
        assert_eq!(host.last_request.as_ref().unwrap().profile, good);
    }

    #[test]
    fn live_eq_processor_populates_chain_meter_and_route_analyzer() {
        let mut profile: UzjamProfile =
            serde_json::from_str(include_str!("../../examples/he1000-reference.uzjam.json"))
                .unwrap();
        profile.dsp.chain.compressor.enabled = true;
        profile.dsp.chain.compressor.threshold_db = -24.0;
        profile.dsp.chain.compressor.ratio = 4.0;
        profile.dsp.chain.compressor.attack_ms = 1.0;

        let meter = Arc::new(SharedChainMeter::new());
        let analyzer = Arc::new(RealtimeAnalyzer::new(48_000));
        let initial = DspChainProcessor::from_profile_with_meter(
            &profile,
            48_000.0,
            Some(Arc::clone(&meter)),
        )
        .unwrap();
        let mut live = LiveEqProcessor::new(
            initial,
            Arc::new(Mutex::new(None)),
            Arc::clone(&meter),
            Arc::clone(&analyzer),
            48_000,
        );

        let mut samples = vec![0.0_f32; 2048 * 2];
        for i in 0..2048 {
            let s = (std::f64::consts::TAU * 1_000.0 * i as f64 / 48_000.0).sin() as f32 * 0.5;
            samples[i * 2] = s;
            samples[i * 2 + 1] = s;
        }
        live.process(&mut samples, 2);

        let chain_snap = meter.snapshot();
        let viz_snap = analyzer.snapshot();
        assert!(chain_snap.input_peak_dbfs[0] > -7.0);
        assert!(chain_snap.output_peak_dbfs[0] > -20.0);
        assert!(chain_snap.compressor_gr_db < -0.5);
        assert!(viz_snap.available);
        assert!(viz_snap.peak_dbfs[0] > -20.0);
    }
}
