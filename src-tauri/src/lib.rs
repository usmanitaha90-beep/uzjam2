mod audio_host;
mod db;
mod endpoint_apo;
mod equalizer_apo_bridge;
mod extension_bridge;
mod storage;
mod windows_mixer;

use audio_host::{
    AudioHost, ExtensionAudioStartRequest, NativeAudioInventory, NativeAudioStatus,
    NativeStartRequest,
};
use db::{DashboardLayoutEntry, DeviceProfileBinding, UzjamDb, WorkspaceBundle};
use endpoint_apo::DirectAudioStatus;
use equalizer_apo_bridge::EqualizerApoStatus;
use extension_bridge::{ExtensionBridge, ExtensionBridgeStatus};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use storage::StateStore;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};
use uzjam_core::{
    export_equalizer_apo_effective, parse_equalizer_apo, parse_frequency_response_text,
    smooth_curve, CurvePoint, HeadphoneModel, MeasurementDataset, PresetEntry, SmoothingMode,
    TargetCurve, UzjamProfile,
};
use uzjam_dsp::{
    analyze_headroom, analyze_profile, filter_magnitude_db, parse_wav_impulse_response,
    DspChainProcessor, DspChainTelemetry, EngineAnalysis, TestSignalConfig, TestSignalGenerator,
    TestSignalKind, VisualizerSnapshot,
};
use windows_mixer::{
    AppAudioSession, ManufacturerSoftware, MasterVolumeState, MediaSessionInfo,
    ProcessResourceUsage,
};

struct AppState {
    audio: Arc<Mutex<AudioHost>>,
    store: Arc<Mutex<StateStore>>,
    db: Arc<Mutex<UzjamDb>>,
    bridge: ExtensionBridge,
    minimize_to_tray: Arc<AtomicBool>,
    latest_sync_state: Arc<Mutex<Value>>,
}

impl AppState {
    fn new(data_directory: PathBuf) -> Self {
        let mut host = AudioHost::new();
        host.ensure_monitor_running(None);
        let audio = Arc::new(Mutex::new(host));
        let bridge = ExtensionBridge::start(&data_directory, Arc::clone(&audio));
        let db = UzjamDb::open(data_directory.clone()).expect("UZjam SQLite store initialized");
        Self {
            audio,
            store: Arc::new(Mutex::new(StateStore::new(data_directory))),
            db: Arc::new(Mutex::new(db)),
            bridge,
            minimize_to_tray: Arc::new(AtomicBool::new(false)),
            latest_sync_state: Arc::new(Mutex::new(serde_json::json!({}))),
        }
    }

    fn stop_audio(&self) {
        self.bridge.shutdown();
        if let Ok(mut audio) = self.audio.lock() {
            let _ = audio.stop();
        }
    }
}

fn join_error(error: impl std::fmt::Display) -> String {
    format!("The desktop worker could not complete: {error}")
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MonitorInfo {
    index: usize,
    name: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
    is_primary: bool,
    is_xeneon_edge: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EdgeWindowStatus {
    open: bool,
    monitor_index: Option<usize>,
    xeneon_detected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FullVisualizerPayload {
    visualizer: VisualizerSnapshot,
    chain: DspChainTelemetry,
    signal_gen_running: bool,
    /// Identifies where meter samples originate: "dsp-route" | "signal-generator" | "loopback-monitor" | "idle"
    meter_source: String,
    active_sample_rate_hz: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct IndividualFilterCurve {
    id: String,
    points: Vec<CurvePoint>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct FullDspAnalysis {
    analysis: EngineAnalysis,
    individual_curves: Vec<IndividualFilterCurve>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DspSelfTestItem {
    name: String,
    passed: bool,
    measured: String,
    expected: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DspSelfTestReport {
    passed_all: bool,
    duration_ms: f64,
    items: Vec<DspSelfTestItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EdgeLaunchRequest {
    monitor_index: Option<usize>,
    borderless: bool,
    always_on_top: bool,
}

// ---------- Existing Native Audio & Persistence Commands ----------

#[tauri::command]
async fn native_audio_devices(state: State<'_, AppState>) -> Result<NativeAudioInventory, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?
            .inventory()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_audio_status(state: State<'_, AppState>) -> Result<NativeAudioStatus, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        let mut audio = audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?;
        Ok(audio.status())
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_audio_start(
    request: NativeStartRequest,
    state: State<'_, AppState>,
) -> Result<NativeAudioStatus, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?
            .start(request)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_audio_stop(state: State<'_, AppState>) -> Result<NativeAudioStatus, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?
            .stop_with_status()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_audio_recover(state: State<'_, AppState>) -> Result<NativeAudioStatus, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?
            .recover()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_audio_update_profile(
    profile: UzjamProfile,
    audition_filter_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<NativeAudioStatus, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        let mut effective = profile.clone();
        if let Some(solo_id) = audition_filter_id.as_deref() {
            effective.dsp.chain.graphic_eq.enabled = false;
            for f in &mut effective.filters {
                f.enabled = f.enabled && f.id == solo_id;
            }
        }
        let mut guard = audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?;
        let sr = f64::from(guard.active_sample_rate_hz());
        let res = guard.update_profile(effective)?;
        // If Equalizer APO bridge is actively linked, live-sync exact effective/smoothed profile + Solo at actual sample rate
        let _ = equalizer_apo_bridge::sync(&profile, sr, audition_filter_id.as_deref(), None);
        Ok(res)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
fn native_extension_bridge_status(state: State<'_, AppState>) -> ExtensionBridgeStatus {
    state.bridge.status()
}

#[tauri::command]
async fn native_extension_audio_start(
    request: ExtensionAudioStartRequest,
    state: State<'_, AppState>,
) -> Result<NativeAudioStatus, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?
            .start_external(request)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_extension_audio_stop(
    state: State<'_, AppState>,
) -> Result<NativeAudioStatus, String> {
    state.bridge.stop_capture();
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?
            .stop_with_status()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_direct_audio_status(
    output_device_id: Option<String>,
) -> Result<DirectAudioStatus, String> {
    tauri::async_runtime::spawn_blocking(move || endpoint_apo::status(output_device_id))
        .await
        .map_err(join_error)?
}

#[tauri::command]
async fn native_direct_audio_apply(
    profile: UzjamProfile,
    output_device_id: Option<String>,
    previous_output_device_id: Option<String>,
) -> Result<DirectAudioStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        endpoint_apo::apply(profile, output_device_id, previous_output_device_id)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_load_state(state: State<'_, AppState>) -> Result<Option<Value>, String> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        store
            .lock()
            .map_err(|_| "The settings store is unavailable.".to_string())?
            .load()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_persist_state(snapshot: Value, state: State<'_, AppState>) -> Result<(), String> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        store
            .lock()
            .map_err(|_| "The settings store is unavailable.".to_string())?
            .persist(&snapshot)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_clear_state(state: State<'_, AppState>) -> Result<(), String> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        store
            .lock()
            .map_err(|_| "The settings store is unavailable.".to_string())?
            .clear()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn native_prepare_shutdown(
    snapshot: Value,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.bridge.shutdown();
    let audio = Arc::clone(&state.audio);
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        let persist_result = store
            .lock()
            .map_err(|_| "The settings store is unavailable.".to_string())?
            .persist(&snapshot);
        let stop_result = audio
            .lock()
            .map_err(|_| "The audio engine state is unavailable.".to_string())?
            .stop();
        persist_result.and(stop_result)
    })
    .await
    .map_err(join_error)?
}

// ---------- UZjam 2.0 DSP Analysis, Import/Export & Verification Commands ----------

#[tauri::command]
async fn dsp_analyze_profile(
    profile: UzjamProfile,
    sample_rate_hz: Option<f64>,
    point_count: Option<usize>,
) -> Result<FullDspAnalysis, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let sr = sample_rate_hz.unwrap_or(48_000.0).clamp(8_000.0, 384_000.0);
        let pts = point_count.unwrap_or(280).clamp(32, 1024);
        let analysis = analyze_profile(&profile, sr, pts)
            .map_err(|e| format!("DSP analysis failed: {e:?}"))?;

        let frequencies: Vec<f64> = analysis
            .effective_response
            .stereo
            .iter()
            .map(|p| p.frequency_hz)
            .collect();

        let mut individual_curves = Vec::new();
        for filter in &profile.filters {
            let mut effective = filter.clone();
            if effective.gain_db > 0.0 {
                effective.gain_db *= analysis.headroom.smoothing_factor;
            }
            let mut points = Vec::with_capacity(frequencies.len());
            for &f in &frequencies {
                let db = if profile.dsp.enabled && filter.enabled {
                    filter_magnitude_db(&effective, sr, f).unwrap_or(0.0)
                } else {
                    0.0
                };
                points.push(CurvePoint {
                    frequency_hz: f,
                    db,
                });
            }
            individual_curves.push(IndividualFilterCurve {
                id: filter.id.clone(),
                points,
            });
        }

        Ok(FullDspAnalysis {
            analysis,
            individual_curves,
        })
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
fn dsp_parse_autoeq(text: String, name: String) -> Result<UzjamProfile, String> {
    parse_equalizer_apo(&text, &name)
}

#[tauri::command]
fn dsp_export_autoeq(
    profile: UzjamProfile,
    sample_rate_hz: Option<f64>,
    audition_filter_id: Option<String>,
    device_selector: Option<String>,
) -> Result<String, String> {
    let sr = sample_rate_hz.unwrap_or(48_000.0).clamp(8_000.0, 384_000.0);
    let headroom = analyze_headroom(&profile, sr, 1024)
        .map_err(|e| format!("Headroom analysis failed: {e:?}"))?;
    Ok(export_equalizer_apo_effective(
        &profile,
        headroom.effective_preamp_db,
        headroom.smoothing_factor,
        audition_filter_id.as_deref(),
        device_selector.as_deref(),
    ))
}

#[tauri::command]
fn dsp_parse_measurement(text: String, source_label: String) -> Result<MeasurementDataset, String> {
    parse_frequency_response_text(&text, &source_label)
}

#[tauri::command]
fn dsp_smooth_curve(points: Vec<CurvePoint>, mode: SmoothingMode) -> Vec<CurvePoint> {
    smooth_curve(&points, mode)
}

#[tauri::command]
fn dsp_load_convolution_wav(file_path: String) -> Result<(Vec<f32>, Vec<f32>, u32), String> {
    let bytes = std::fs::read(&file_path)
        .map_err(|e| format!("Could not read impulse response file: {e}"))?;
    parse_wav_impulse_response(&bytes)
}

#[tauri::command]
async fn dsp_self_test() -> Result<DspSelfTestReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let mut items = Vec::new();
        let sr = 48_000.0;

        // 1. Peaking filter gain accuracy at 1 kHz (+6.0 dB)
        {
            let mut p = uzjam_core::builtin_presets()[0].profile.clone();
            p.dsp.headroom_mode = uzjam_core::HeadroomMode::Off;
            p.filters.push(uzjam_core::EqFilter {
                id: "t1".into(),
                enabled: true,
                kind: uzjam_core::FilterKind::Peak,
                frequency_hz: 1_000.0,
                gain_db: 6.0,
                q: 1.414,
                channel: uzjam_core::ChannelMode::Stereo,
                slope_db_per_oct: None,
            });
            let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
            let mut gen = TestSignalGenerator::new(
                TestSignalConfig {
                    kind: TestSignalKind::Sine,
                    frequency_hz: 1_000.0,
                    level_dbfs: -18.0,
                    sweep_duration_secs: 4.0,
                },
                sr,
            );
            let mut buf = vec![0.0_f32; 9600];
            gen.fill_interleaved_stereo(&mut buf);
            let in_pk = buf[4800..].iter().map(|v| v.abs()).fold(0.0_f32, f32::max);
            proc.process_interleaved_stereo(&mut buf);
            let out_pk = buf[4800..].iter().map(|v| v.abs()).fold(0.0_f32, f32::max);
            let gain_db = 20.0 * (f64::from(out_pk) / f64::from(in_pk).max(1e-9)).log10();
            items.push(DspSelfTestItem {
                name: "Parametric Bell +6.0 dB @ 1 kHz (Sine)".into(),
                passed: (gain_db - 6.0).abs() < 0.1,
                measured: format!("{gain_db:+.3} dB"),
                expected: "+6.000 ± 0.100 dB".into(),
            });
        }

        // 2. Auto-headroom prevents digital clipping on +9 dB boost
        {
            let mut p = uzjam_core::builtin_presets()[0].profile.clone();
            p.dsp.headroom_mode = uzjam_core::HeadroomMode::Auto;
            p.dsp.safety_margin_db = 0.5;
            p.filters.push(uzjam_core::EqFilter {
                id: "t2".into(),
                enabled: true,
                kind: uzjam_core::FilterKind::LowShelf,
                frequency_hz: 120.0,
                gain_db: 9.0,
                q: 0.71,
                channel: uzjam_core::ChannelMode::Stereo,
                slope_db_per_oct: None,
            });
            let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
            let mut gen = TestSignalGenerator::new(
                TestSignalConfig {
                    kind: TestSignalKind::Sine,
                    frequency_hz: 50.0,
                    level_dbfs: 0.0,
                    sweep_duration_secs: 4.0,
                },
                sr,
            );
            let mut buf = vec![0.0_f32; 9600];
            gen.fill_interleaved_stereo(&mut buf);
            proc.process_interleaved_stereo(&mut buf);
            let max_sample = buf[2400..].iter().map(|v| v.abs()).fold(0.0_f32, f32::max);
            let peak_dbfs = 20.0 * f64::from(max_sample.max(1e-9)).log10();
            items.push(DspSelfTestItem {
                name: "Auto Headroom Clip Prevention (+9 dB Shelf, 0 dBFS Input)".into(),
                passed: peak_dbfs <= -0.35,
                measured: format!("{peak_dbfs:+.2} dBFS"),
                expected: "≤ -0.35 dBFS (0 clips)".into(),
            });
        }

        // 3. Look-Ahead Limiter ceiling enforcement
        {
            let mut p = uzjam_core::builtin_presets()[0].profile.clone();
            p.dsp.headroom_mode = uzjam_core::HeadroomMode::Off;
            p.dsp.preamp_db = 12.0;
            p.dsp.safety_margin_db = 1.0;
            p.dsp.limiter_enabled = true;
            let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
            let mut buf = vec![0.75_f32; 8000];
            proc.process_interleaved_stereo(&mut buf);
            let ceiling = 10.0_f32.powf(-1.0 / 20.0);
            let max_sample = buf.iter().map(|v| v.abs()).fold(0.0_f32, f32::max);
            items.push(DspSelfTestItem {
                name: "5 ms Look-Ahead Limiter Ceiling (-1.0 dBFS)".into(),
                passed: max_sample <= ceiling + 1e-5,
                measured: format!(
                    "{:.2} dBFS ({} fr latency)",
                    20.0 * (max_sample.max(1e-9) as f64).log10(),
                    proc.latency_frames()
                ),
                expected: "≤ -1.00 dBFS".into(),
            });
        }

        // 4. Stereo Left-Only Filter Isolation
        {
            let mut p = uzjam_core::builtin_presets()[0].profile.clone();
            p.dsp.headroom_mode = uzjam_core::HeadroomMode::Off;
            p.filters.push(uzjam_core::EqFilter {
                id: "t4".into(),
                enabled: true,
                kind: uzjam_core::FilterKind::Peak,
                frequency_hz: 1_000.0,
                gain_db: -12.0,
                q: 1.0,
                channel: uzjam_core::ChannelMode::Left,
                slope_db_per_oct: None,
            });
            let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
            let mut gen = TestSignalGenerator::new(
                TestSignalConfig {
                    kind: TestSignalKind::Sine,
                    frequency_hz: 1_000.0,
                    level_dbfs: -12.0,
                    sweep_duration_secs: 4.0,
                },
                sr,
            );
            let mut buf = vec![0.0_f32; 9600];
            gen.fill_interleaved_stereo(&mut buf);
            proc.process_interleaved_stereo(&mut buf);
            let mut l_pk = 0.0_f32;
            let mut r_pk = 0.0_f32;
            for frame in buf[4800..].as_chunks::<2>().0 {
                l_pk = l_pk.max(frame[0].abs());
                r_pk = r_pk.max(frame[1].abs());
            }
            let diff_db = 20.0 * (f64::from(l_pk) / f64::from(r_pk).max(1e-9)).log10();
            items.push(DspSelfTestItem {
                name: "Independent L/R Channel Isolation (-12 dB Left Only)".into(),
                passed: (diff_db + 12.0).abs() < 0.15,
                measured: format!("L vs R = {diff_db:+.2} dB"),
                expected: "-12.00 ± 0.15 dB".into(),
            });
        }

        // 5. Pink Noise + Compressor Dynamic Reduction
        {
            let mut p = uzjam_core::builtin_presets()[0].profile.clone();
            p.dsp.headroom_mode = uzjam_core::HeadroomMode::Off;
            p.dsp.chain.compressor.enabled = true;
            p.dsp.chain.compressor.threshold_db = -24.0;
            p.dsp.chain.compressor.ratio = 4.0;
            p.dsp.chain.compressor.attack_ms = 2.0;
            let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
            let mut gen = TestSignalGenerator::new(
                TestSignalConfig {
                    kind: TestSignalKind::PinkNoise,
                    frequency_hz: 1_000.0,
                    level_dbfs: -6.0,
                    sweep_duration_secs: 4.0,
                },
                sr,
            );
            let mut buf = vec![0.0_f32; 16384];
            gen.fill_interleaved_stereo(&mut buf);
            proc.process_interleaved_stereo(&mut buf);
            let gr = proc.compressor_gain_reduction_db();
            items.push(DspSelfTestItem {
                name: "Soft-Knee Compressor on Pink Noise (-24 dB Thr, 4:1)".into(),
                passed: gr < -1.0 && buf.iter().all(|s| s.is_finite()),
                measured: format!("GR {gr:+.2} dB"),
                expected: "< -1.0 dB, finite output".into(),
            });
        }

        // 6. Throughput benchmark (1 second of stereo 48 kHz through 20 active biquads)
        {
            let mut p = uzjam_core::builtin_presets()[0].profile.clone();
            for i in 0..20 {
                let freq = 30.0 * (16_000.0 / 30.0_f64).powf(i as f64 / 19.0);
                p.filters.push(uzjam_core::EqFilter {
                    id: format!("bench-{i}"),
                    enabled: true,
                    kind: uzjam_core::FilterKind::Peak,
                    frequency_hz: freq,
                    gain_db: if i % 2 == 0 { 2.5 } else { -2.0 },
                    q: 1.8,
                    channel: uzjam_core::ChannelMode::Stereo,
                    slope_db_per_oct: None,
                });
            }
            let mut proc = DspChainProcessor::from_profile(&p, sr).unwrap();
            let mut buf = vec![0.1_f32; 48_000 * 2];
            let t0 = std::time::Instant::now();
            proc.process_interleaved_stereo(&mut buf);
            let ms = t0.elapsed().as_secs_f64() * 1000.0;
            let cpu_pct = (ms / 1000.0) * 100.0;
            items.push(DspSelfTestItem {
                name: "20-Band Real-Time DSP Throughput (1s @ 48 kHz Stereo)".into(),
                passed: ms < 50.0,
                measured: format!("{ms:.2} ms ({cpu_pct:.2}% of 1 core)"),
                expected: "< 50.0 ms (< 5% real-time)".into(),
            });
        }

        let passed_all = items.iter().all(|i| i.passed);
        Ok(DspSelfTestReport {
            passed_all,
            duration_ms: started.elapsed().as_secs_f64() * 1000.0,
            items,
        })
    })
    .await
    .map_err(join_error)?
}

// ---------- Live Loopback Visualizer & Signal Generator Commands ----------

#[tauri::command]
fn visualizer_snapshot(state: State<'_, AppState>) -> Result<FullVisualizerPayload, String> {
    let mut audio = state
        .audio
        .lock()
        .map_err(|_| "Audio engine unavailable.".to_string())?;
    let (visualizer, meter_source) = audio.visualizer_snapshot_with_source();
    let chain = audio.chain_telemetry();
    let signal_gen_running = audio.signal_generator_running();
    let active_sample_rate_hz = audio.active_sample_rate_hz();
    Ok(FullVisualizerPayload {
        visualizer,
        chain,
        signal_gen_running,
        meter_source: meter_source.to_string(),
        active_sample_rate_hz,
    })
}

#[tauri::command]
fn visualizer_set_device(
    device_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut audio = state
        .audio
        .lock()
        .map_err(|_| "Audio engine unavailable.".to_string())?;
    audio.ensure_monitor_running(device_id);
    Ok(())
}

#[tauri::command]
fn visualizer_reset_loudness(state: State<'_, AppState>) -> Result<(), String> {
    let audio = state
        .audio
        .lock()
        .map_err(|_| "Audio engine unavailable.".to_string())?;
    audio.reset_loudness();
    Ok(())
}

#[tauri::command]
async fn signal_gen_start(
    output_device_id: Option<String>,
    config: TestSignalConfig,
    profile: UzjamProfile,
    state: State<'_, AppState>,
) -> Result<u32, String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        audio
            .lock()
            .map_err(|_| "Audio engine unavailable.".to_string())?
            .start_signal_generator(output_device_id, config, &profile)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
fn signal_gen_update(config: TestSignalConfig, state: State<'_, AppState>) -> Result<bool, String> {
    let audio = state
        .audio
        .lock()
        .map_err(|_| "Audio engine unavailable.".to_string())?;
    Ok(audio.update_signal_generator(config))
}

#[tauri::command]
async fn signal_gen_stop(state: State<'_, AppState>) -> Result<(), String> {
    let audio = Arc::clone(&state.audio);
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(mut guard) = audio.lock() {
            guard.stop_signal_generator();
        }
    })
    .await
    .map_err(join_error)
}

// ---------- Windows Mixer, Device Switching, Media & System Commands ----------

#[tauri::command]
async fn win_get_master_volume(device_id: Option<String>) -> Result<MasterVolumeState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        windows_mixer::get_master_volume(device_id.as_deref())
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn win_set_master_volume(
    device_id: Option<String>,
    volume_scalar: Option<f32>,
    muted: Option<bool>,
) -> Result<MasterVolumeState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        windows_mixer::set_master_volume(device_id.as_deref(), volume_scalar, muted)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn win_set_default_device(device_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || windows_mixer::set_default_device(&device_id))
        .await
        .map_err(join_error)?
}

#[tauri::command]
async fn win_list_audio_sessions(
    device_id: Option<String>,
) -> Result<Vec<AppAudioSession>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        windows_mixer::list_audio_sessions(device_id.as_deref())
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn win_set_session_volume(
    device_id: Option<String>,
    session_id: String,
    volume_scalar: Option<f32>,
    muted: Option<bool>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        windows_mixer::set_session_volume(device_id.as_deref(), &session_id, volume_scalar, muted)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn win_get_media_info() -> Result<MediaSessionInfo, String> {
    tauri::async_runtime::spawn_blocking(windows_mixer::get_media_session_info)
        .await
        .map_err(join_error)
}

#[tauri::command]
fn win_send_media_command(action: String) -> Result<(), String> {
    windows_mixer::send_media_command(&action)
}

#[tauri::command]
fn win_get_process_resources() -> ProcessResourceUsage {
    windows_mixer::get_process_resources()
}

#[tauri::command]
async fn win_detect_manufacturer_apps() -> Result<Vec<ManufacturerSoftware>, String> {
    tauri::async_runtime::spawn_blocking(windows_mixer::detect_manufacturer_apps)
        .await
        .map_err(join_error)
}

#[tauri::command]
fn win_launch_external_app(path: String) -> Result<(), String> {
    windows_mixer::launch_external_app(&path)
}

#[tauri::command]
fn win_get_autostart() -> bool {
    windows_mixer::get_autostart_enabled()
}

#[tauri::command]
fn win_set_autostart(enabled: bool) -> Result<bool, String> {
    windows_mixer::set_autostart_enabled(enabled)
}

#[tauri::command]
fn set_minimize_to_tray(enabled: bool, state: State<'_, AppState>) {
    state.minimize_to_tray.store(enabled, Ordering::Relaxed);
}

// ---------- Equalizer APO Live System-Wide Bridge Commands ----------

#[tauri::command]
async fn eq_apo_status() -> Result<EqualizerApoStatus, String> {
    tauri::async_runtime::spawn_blocking(equalizer_apo_bridge::status)
        .await
        .map_err(join_error)
}

#[tauri::command]
async fn eq_apo_connect(
    profile: UzjamProfile,
    sample_rate_hz: Option<f64>,
    audition_filter_id: Option<String>,
    device_selector: Option<String>,
    state: State<'_, AppState>,
) -> Result<EqualizerApoStatus, String> {
    let sr = sample_rate_hz.unwrap_or_else(|| {
        state
            .audio
            .lock()
            .map(|a| f64::from(a.active_sample_rate_hz()))
            .unwrap_or(48_000.0)
    });
    tauri::async_runtime::spawn_blocking(move || {
        equalizer_apo_bridge::connect(
            &profile,
            sr,
            audition_filter_id.as_deref(),
            device_selector.as_deref(),
        )
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn eq_apo_sync(
    profile: UzjamProfile,
    sample_rate_hz: Option<f64>,
    audition_filter_id: Option<String>,
    device_selector: Option<String>,
    state: State<'_, AppState>,
) -> Result<EqualizerApoStatus, String> {
    let sr = sample_rate_hz.unwrap_or_else(|| {
        state
            .audio
            .lock()
            .map(|a| f64::from(a.active_sample_rate_hz()))
            .unwrap_or(48_000.0)
    });
    tauri::async_runtime::spawn_blocking(move || {
        equalizer_apo_bridge::sync(
            &profile,
            sr,
            audition_filter_id.as_deref(),
            device_selector.as_deref(),
        )
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn eq_apo_disconnect() -> Result<EqualizerApoStatus, String> {
    tauri::async_runtime::spawn_blocking(equalizer_apo_bridge::disconnect)
        .await
        .map_err(join_error)?
}

// ---------- SQLite Database Commands ----------

#[tauri::command]
async fn db_load_workspace(state: State<'_, AppState>) -> Result<WorkspaceBundle, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .load_workspace()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_save_preset(preset: PresetEntry, state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .upsert_preset(&preset)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_delete_preset(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .delete_preset(&id)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_restore_default_presets(
    state: State<'_, AppState>,
) -> Result<Vec<PresetEntry>, String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .restore_default_presets()
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_save_headphone(
    headphone: HeadphoneModel,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .upsert_headphone(&headphone)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_delete_headphone(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .delete_headphone(&id)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_save_target(target: TargetCurve, state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .upsert_target(&target)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_save_device_binding(
    binding: DeviceProfileBinding,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .upsert_device_binding(&binding)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_save_dashboard_layout(
    layout: DashboardLayoutEntry,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .upsert_dashboard_layout(&layout)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_delete_dashboard_layout(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .delete_dashboard_layout(&id)
    })
    .await
    .map_err(join_error)?
}

#[tauri::command]
async fn db_save_preferences(preferences: Value, state: State<'_, AppState>) -> Result<(), String> {
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        db.lock()
            .map_err(|_| "Database lock unavailable.".to_string())?
            .save_preferences(&preferences)
    })
    .await
    .map_err(join_error)?
}

// ---------- Corsair XENEON EDGE Companion Multi-Window Commands ----------

fn is_xeneon_edge_dimensions(width: u32, height: u32, scale_factor: f64) -> bool {
    let physical_match = (width == 2560 && height == 720) || (width == 720 && height == 2560);
    if physical_match {
        return true;
    }
    if scale_factor.is_finite() && scale_factor > 0.25 {
        let logical_w = (f64::from(width) / scale_factor).round() as u32;
        let logical_h = (f64::from(height) / scale_factor).round() as u32;
        if (logical_w == 2560 && logical_h == 720) || (logical_w == 720 && logical_h == 2560) {
            return true;
        }
    }
    false
}

fn collect_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let primary_pos = app.primary_monitor().ok().flatten().map(|m| *m.position());
    let monitors = app.available_monitors().unwrap_or_default();
    monitors
        .into_iter()
        .enumerate()
        .map(|(index, m)| {
            let pos = m.position();
            let size = m.size();
            let scale = m.scale_factor();
            let is_primary = primary_pos.map_or(index == 0, |p| p.x == pos.x && p.y == pos.y);
            let is_xeneon_edge = is_xeneon_edge_dimensions(size.width, size.height, scale);
            MonitorInfo {
                index,
                name: m
                    .name()
                    .cloned()
                    .unwrap_or_else(|| format!("Display {}", index + 1)),
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                scale_factor: scale,
                is_primary,
                is_xeneon_edge,
            }
        })
        .collect()
}

fn apply_exact_physical_bounds(win: &tauri::WebviewWindow, x: i32, y: i32, w: u32, h: u32) {
    // Moving across mixed-DPI Windows monitors triggers WM_DPICHANGED right after set_position.
    // Re-applying position and size ensures exact physical pixel geometry on target displays
    // such as a 100%-scaled 2560x720 XENEON EDGE attached alongside a 125%-scaled primary display.
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let _ = win.set_size(PhysicalSize::new(w, h));
    let _ = win.show();
    let _ = win.set_position(PhysicalPosition::new(x, y));
    let _ = win.set_size(PhysicalSize::new(w, h));
    let _ = win.set_focus();
}

#[tauri::command]
fn list_monitors(app: AppHandle) -> Vec<MonitorInfo> {
    collect_monitors(&app)
}

#[tauri::command]
fn get_edge_window_status(app: AppHandle) -> EdgeWindowStatus {
    let monitors = collect_monitors(&app);
    let xeneon_idx = monitors.iter().find(|m| m.is_xeneon_edge).map(|m| m.index);
    EdgeWindowStatus {
        open: app.get_webview_window("edge").is_some(),
        monitor_index: xeneon_idx,
        xeneon_detected: xeneon_idx.is_some(),
    }
}

#[tauri::command]
fn open_edge_window(
    app: AppHandle,
    request: EdgeLaunchRequest,
) -> Result<EdgeWindowStatus, String> {
    let monitors = collect_monitors(&app);
    let target = request
        .monitor_index
        .and_then(|idx| monitors.iter().find(|m| m.index == idx))
        .or_else(|| monitors.iter().find(|m| m.is_xeneon_edge))
        .or_else(|| monitors.first());

    let (x, y, w, h) = if let Some(m) = target {
        if request.borderless {
            (m.x, m.y, m.width, m.height)
        } else {
            let win_w = m.width.min(1600);
            let win_h = m.height.min(480);
            (
                m.x + ((m.width.saturating_sub(win_w)) / 2) as i32,
                m.y + ((m.height.saturating_sub(win_h)) / 2) as i32,
                win_w,
                win_h,
            )
        }
    } else {
        (100, 100, 1600, 450)
    };

    if let Some(existing) = app.get_webview_window("edge") {
        let _ = existing.set_decorations(!request.borderless);
        let _ = existing.set_always_on_top(request.always_on_top);
        apply_exact_physical_bounds(&existing, x, y, w, h);
    } else {
        let builder = WebviewWindowBuilder::new(
            &app,
            "edge",
            WebviewUrl::App("index.html?window=edge".into()),
        )
        .title("UZjam 2.0 — XENEON EDGE Companion")
        .decorations(!request.borderless)
        .always_on_top(request.always_on_top)
        .resizable(!request.borderless)
        .skip_taskbar(false)
        .visible(false);

        let win = builder
            .build()
            .map_err(|e| format!("Could not create XENEON EDGE companion window: {e}"))?;
        apply_exact_physical_bounds(&win, x, y, w, h);
    }

    Ok(EdgeWindowStatus {
        open: true,
        monitor_index: target.map(|m| m.index),
        xeneon_detected: monitors.iter().any(|m| m.is_xeneon_edge),
    })
}

#[tauri::command]
fn close_edge_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("edge") {
        win.close()
            .map_err(|e| format!("Could not close XENEON EDGE companion window: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn broadcast_sync_state(
    app: AppHandle,
    payload: Value,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if let Ok(mut guard) = state.latest_sync_state.lock() {
        *guard = payload.clone();
    }
    app.emit("uzjam:state-sync", payload)
        .map_err(|e| format!("Could not sync state across windows: {e}"))
}

#[tauri::command]
fn get_latest_sync_state(state: State<'_, AppState>) -> Value {
    state
        .latest_sync_state
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| serde_json::json!({}))
}

#[tauri::command]
fn send_edge_action(app: AppHandle, action: Value) -> Result<(), String> {
    app.emit("uzjam:edge-action", action)
        .map_err(|e| format!("Could not send action from EDGE window: {e}"))
}

// ---------- System Tray & App Bootstrap ----------

fn setup_system_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "tray_show", "Show UZjam 2.0", true, None::<&str>)?;
    let bypass_item =
        MenuItem::with_id(app, "tray_bypass", "Toggle DSP Bypass", true, None::<&str>)?;
    let edge_item = MenuItem::with_id(
        app,
        "tray_edge",
        "Toggle XENEON EDGE Companion",
        true,
        None::<&str>,
    )?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Quit UZjam", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[&show_item, &bypass_item, &edge_item, &sep, &quit_item],
    )?;

    let mut tray_builder = TrayIconBuilder::with_id("uzjam-tray")
        .menu(&menu)
        .tooltip("UZjam 2.0 — Audio Studio")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "tray_bypass" => {
                let _ = app.emit(
                    "uzjam:tray-action",
                    serde_json::json!({ "type": "toggleBypass" }),
                );
            }
            "tray_edge" => {
                if app.get_webview_window("edge").is_some() {
                    let _ = close_edge_window(app.clone());
                } else {
                    let _ = open_edge_window(
                        app.clone(),
                        EdgeLaunchRequest {
                            monitor_index: None,
                            borderless: true,
                            always_on_top: false,
                        },
                    );
                }
            }
            "tray_quit" => {
                app.state::<AppState>().stop_audio();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        tray_builder = tray_builder.icon(icon);
    }
    let _ = tray_builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let data_directory = app.path().app_data_dir()?;
            app.manage(AppState::new(data_directory));
            let _ = setup_system_tray(app);
            // Honor --minimized launch argument for Windows startup
            let start_minimized = std::env::args().any(|a| a == "--minimized");
            if start_minimized {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let minimize = window
                        .app_handle()
                        .state::<AppState>()
                        .minimize_to_tray
                        .load(Ordering::Relaxed);
                    if minimize {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            // Core audio routing & legacy compatibility
            native_audio_devices,
            native_audio_status,
            native_audio_start,
            native_audio_stop,
            native_audio_recover,
            native_audio_update_profile,
            native_extension_bridge_status,
            native_extension_audio_start,
            native_extension_audio_stop,
            native_direct_audio_status,
            native_direct_audio_apply,
            native_load_state,
            native_persist_state,
            native_clear_state,
            native_prepare_shutdown,
            // UZjam 2.0 DSP & analysis
            dsp_analyze_profile,
            dsp_parse_autoeq,
            dsp_export_autoeq,
            dsp_parse_measurement,
            dsp_smooth_curve,
            dsp_load_convolution_wav,
            dsp_self_test,
            // Loopback visualizer & test signal generator
            visualizer_snapshot,
            visualizer_set_device,
            visualizer_reset_loudness,
            signal_gen_start,
            signal_gen_update,
            signal_gen_stop,
            // Windows mixer, devices, GSMTC, resources, autostart
            win_get_master_volume,
            win_set_master_volume,
            win_set_default_device,
            win_list_audio_sessions,
            win_set_session_volume,
            win_get_media_info,
            win_send_media_command,
            win_get_process_resources,
            win_detect_manufacturer_apps,
            win_launch_external_app,
            win_get_autostart,
            win_set_autostart,
            set_minimize_to_tray,
            // Equalizer APO live bridge
            eq_apo_status,
            eq_apo_connect,
            eq_apo_sync,
            eq_apo_disconnect,
            // SQLite persistence
            db_load_workspace,
            db_save_preset,
            db_delete_preset,
            db_restore_default_presets,
            db_save_headphone,
            db_delete_headphone,
            db_save_target,
            db_save_device_binding,
            db_save_dashboard_layout,
            db_delete_dashboard_layout,
            db_save_preferences,
            // Corsair XENEON EDGE companion & window sync
            list_monitors,
            get_edge_window_status,
            open_edge_window,
            close_edge_window,
            broadcast_sync_state,
            get_latest_sync_state,
            send_edge_action
        ])
        .build(tauri::generate_context!())
        .expect("UZjam 2.0 desktop could not initialize");

    app.run(|app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
        ) {
            app_handle.state::<AppState>().stop_audio();
        }
    });
}

#[cfg(test)]
mod xeneon_edge_tests {
    use super::is_xeneon_edge_dimensions;

    #[test]
    fn detects_xeneon_edge_across_orientation_and_dpi_scaling() {
        assert!(is_xeneon_edge_dimensions(2560, 720, 1.0));
        assert!(is_xeneon_edge_dimensions(720, 2560, 1.0));
        assert!(is_xeneon_edge_dimensions(3200, 900, 1.25));
        assert!(!is_xeneon_edge_dimensions(4096, 1152, 1.25));
        assert!(!is_xeneon_edge_dimensions(5120, 1440, 1.0));
        assert!(!is_xeneon_edge_dimensions(1920, 1080, 1.0));
    }
}
