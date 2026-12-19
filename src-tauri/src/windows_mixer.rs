//! Native Windows Core Audio controls:
//! - Master endpoint volume & mute (`IAudioEndpointVolume`)
//! - Windows default output/input switching (`IPolicyConfig`)
//! - Per-application Audio Session Mixer (`IAudioSessionManager2`, `ISimpleAudioVolume`, `IAudioMeterInformation`)
//! - Windows Global System Media Transport Controls (GSMTC) Now Playing & Play/Pause/Prev/Next
//! - Process CPU% and Working-Set RAM telemetry
//! - Start with Windows registry integration (HKCU Run)
//! - Manufacturer audio software discovery & quick-launch (e.g., TOPPING Tune)

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MasterVolumeState {
    pub device_id: Option<String>,
    pub volume_scalar: f32,
    pub muted: bool,
    pub available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppAudioSession {
    pub session_id: String,
    pub pid: u32,
    pub app_name: String,
    pub process_name: String,
    pub executable_path: Option<String>,
    pub volume_scalar: f32,
    pub muted: bool,
    pub peak_level: f32,
    pub state: String,
    pub is_system_sounds: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionInfo {
    pub available: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub source_app: String,
    pub status: String,
    pub playing: bool,
}

impl Default for MediaSessionInfo {
    fn default() -> Self {
        Self {
            available: false,
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            source_app: String::new(),
            status: "stopped".into(),
            playing: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessResourceUsage {
    pub cpu_percent: f32,
    pub memory_mb: f32,
    pub private_mb: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManufacturerSoftware {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub executable_path: String,
    pub installed: bool,
}

#[cfg(not(windows))]
pub mod platform {
    use super::*;
    pub fn get_master_volume(_device_id: Option<&str>) -> Result<MasterVolumeState, String> {
        Ok(MasterVolumeState {
            device_id: None,
            volume_scalar: 1.0,
            muted: false,
            available: false,
        })
    }
    pub fn set_master_volume(
        _device_id: Option<&str>,
        _scalar: Option<f32>,
        _muted: Option<bool>,
    ) -> Result<MasterVolumeState, String> {
        get_master_volume(None)
    }
    pub fn set_default_device(_device_id: &str) -> Result<(), String> {
        Err("Default device switching is implemented for Windows.".into())
    }
    pub fn list_audio_sessions(_device_id: Option<&str>) -> Result<Vec<AppAudioSession>, String> {
        Ok(Vec::new())
    }
    pub fn set_session_volume(
        _device_id: Option<&str>,
        _session_id: &str,
        _scalar: Option<f32>,
        _muted: Option<bool>,
    ) -> Result<(), String> {
        Ok(())
    }
    pub fn get_media_session_info() -> MediaSessionInfo {
        MediaSessionInfo::default()
    }
    pub fn send_media_command(_action: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn get_process_resources() -> ProcessResourceUsage {
        ProcessResourceUsage {
            cpu_percent: 0.0,
            memory_mb: 0.0,
            private_mb: 0.0,
        }
    }
    pub fn detect_manufacturer_apps() -> Vec<ManufacturerSoftware> {
        Vec::new()
    }
    pub fn launch_external_app(_path: &str) -> Result<(), String> {
        Err("External app launcher is implemented for Windows.".into())
    }
    pub fn get_autostart_enabled() -> bool {
        false
    }
    pub fn set_autostart_enabled(_enabled: bool) -> Result<bool, String> {
        Ok(false)
    }
}

#[cfg(windows)]
pub mod platform {
    use super::*;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::process::Command;
    use std::sync::Mutex;
    use std::time::Instant;
    use windows::core::{Interface, GUID, HSTRING, PCWSTR, PWSTR};
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };
    use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
    use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioMeterInformation};
    use windows::Win32::Media::Audio::{
        eCommunications, eConsole, eMultimedia, eRender, AudioSessionStateActive,
        AudioSessionStateExpired, AudioSessionStateInactive, IAudioSessionControl2,
        IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator, ISimpleAudioVolume,
        MMDeviceEnumerator,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_SZ,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetProcessTimes, OpenProcess, QueryFullProcessImageNameW,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        keybd_event, KEYEVENTF_KEYUP, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK,
    };

    struct ComScope(bool);
    impl ComScope {
        fn init() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            Self(hr.is_ok())
        }
    }
    impl Drop for ComScope {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    fn resolve_render_device(device_id: Option<&str>) -> Result<(IMMDevice, String), String> {
        let enumerator: IMMDeviceEnumerator = unsafe {
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("MMDeviceEnumerator failed: {e}"))?
        };
        let device = match device_id.filter(|s| !s.trim().is_empty()) {
            Some(id) => unsafe {
                enumerator
                    .GetDevice(&HSTRING::from(id))
                    .map_err(|e| format!("Audio endpoint not found: {e}"))?
            },
            None => unsafe {
                enumerator
                    .GetDefaultAudioEndpoint(eRender, eMultimedia)
                    .map_err(|e| format!("No default playback device: {e}"))?
            },
        };
        let id_str = unsafe {
            device
                .GetId()
                .ok()
                .and_then(|p| p.to_string().ok())
                .unwrap_or_default()
        };
        Ok((device, id_str))
    }

    pub fn get_master_volume(device_id: Option<&str>) -> Result<MasterVolumeState, String> {
        let _com = ComScope::init();
        let Ok((device, resolved_id)) = resolve_render_device(device_id) else {
            return Ok(MasterVolumeState {
                device_id: device_id.map(String::from),
                volume_scalar: 1.0,
                muted: false,
                available: false,
            });
        };
        let vol: IAudioEndpointVolume = unsafe {
            device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("IAudioEndpointVolume activation failed: {e}"))?
        };
        let scalar = unsafe { vol.GetMasterVolumeLevelScalar().unwrap_or(1.0) };
        let muted = unsafe { vol.GetMute().map(|b| b.as_bool()).unwrap_or(false) };
        Ok(MasterVolumeState {
            device_id: Some(resolved_id),
            volume_scalar: scalar.clamp(0.0, 1.0),
            muted,
            available: true,
        })
    }

    pub fn set_master_volume(
        device_id: Option<&str>,
        scalar: Option<f32>,
        muted: Option<bool>,
    ) -> Result<MasterVolumeState, String> {
        let _com = ComScope::init();
        let (device, resolved_id) = resolve_render_device(device_id)?;
        let vol: IAudioEndpointVolume = unsafe {
            device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("IAudioEndpointVolume activation failed: {e}"))?
        };
        if let Some(level) = scalar {
            unsafe {
                vol.SetMasterVolumeLevelScalar(level.clamp(0.0, 1.0), std::ptr::null())
                    .map_err(|e| format!("Failed to set volume: {e}"))?;
            }
        }
        if let Some(m) = muted {
            unsafe {
                vol.SetMute(m, std::ptr::null())
                    .map_err(|e| format!("Failed to toggle mute: {e}"))?;
            }
        }
        let cur_vol = unsafe { vol.GetMasterVolumeLevelScalar().unwrap_or(1.0) };
        let cur_mute = unsafe { vol.GetMute().map(|b| b.as_bool()).unwrap_or(false) };
        Ok(MasterVolumeState {
            device_id: Some(resolved_id),
            volume_scalar: cur_vol.clamp(0.0, 1.0),
            muted: cur_mute,
            available: true,
        })
    }

    // Minimal documented-layout COM binding for Windows IPolicyConfig::SetDefaultEndpoint
    const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_POLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    #[repr(C)]
    struct PolicyConfigVtbl {
        // IUnknown
        query_interface: usize,
        add_ref: usize,
        release: unsafe extern "system" fn(*mut std::ffi::c_void) -> u32,
        // IPolicyConfig slots 3..12 before SetDefaultEndpoint (slot 13)
        _reserved: [usize; 10],
        set_default_endpoint:
            unsafe extern "system" fn(*mut std::ffi::c_void, PCWSTR, i32) -> windows::core::HRESULT,
    }

    pub fn set_default_device(device_id: &str) -> Result<(), String> {
        let _com = ComScope::init();
        if device_id.trim().is_empty() {
            return Err("Device ID is empty.".into());
        }
        let mut raw_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
        let hr = unsafe {
            windows::Win32::System::Com::CoCreateInstance::<_, windows::core::IUnknown>(
                &CLSID_POLICY_CONFIG,
                None,
                CLSCTX_ALL,
            )
            .and_then(|unk| {
                let hr = unk.query(&IID_POLICY_CONFIG, &mut raw_ptr);
                if hr.is_ok() && !raw_ptr.is_null() {
                    Ok(())
                } else {
                    Err(windows::core::Error::from(hr))
                }
            })
        };
        if let Err(e) = hr {
            return Err(format!(
                "Windows default audio switching interface unavailable: {e}"
            ));
        }

        let wide: Vec<u16> = OsStr::new(device_id)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let result = unsafe {
            let vtbl = *(raw_ptr as *const *const PolicyConfigVtbl);
            let mut last_err = Ok(());
            for role in [eConsole.0, eMultimedia.0, eCommunications.0] {
                let r = ((*vtbl).set_default_endpoint)(raw_ptr, PCWSTR(wide.as_ptr()), role);
                if r.is_err() {
                    last_err = Err(format!(
                        "SetDefaultEndpoint failed: {}",
                        windows::core::Error::from(r)
                    ));
                }
            }
            ((*vtbl).release)(raw_ptr);
            last_err
        };
        result
    }

    pub fn list_audio_sessions(device_id: Option<&str>) -> Result<Vec<AppAudioSession>, String> {
        let _com = ComScope::init();
        let Ok((device, _)) = resolve_render_device(device_id) else {
            return Ok(Vec::new());
        };
        let manager: IAudioSessionManager2 = unsafe {
            device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("IAudioSessionManager2 activation failed: {e}"))?
        };
        let enumerator = unsafe {
            manager
                .GetSessionEnumerator()
                .map_err(|e| format!("GetSessionEnumerator failed: {e}"))?
        };
        let count = unsafe { enumerator.GetCount().unwrap_or(0) };
        let mut sessions = Vec::new();

        for i in 0..count {
            let Ok(ctrl) = (unsafe { enumerator.GetSession(i) }) else {
                continue;
            };
            let state_raw = unsafe { ctrl.GetState().unwrap_or(AudioSessionStateExpired) };
            if state_raw == AudioSessionStateExpired {
                continue;
            }
            let state = if state_raw == AudioSessionStateActive {
                "active"
            } else if state_raw == AudioSessionStateInactive {
                "inactive"
            } else {
                "expired"
            }
            .to_string();

            let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                continue;
            };
            let is_system_sounds = unsafe { ctrl2.IsSystemSoundsSession().is_ok() };
            let pid = unsafe { ctrl2.GetProcessId().unwrap_or(0) };
            let session_id = unsafe {
                ctrl2
                    .GetSessionInstanceIdentifier()
                    .ok()
                    .and_then(|p| p.to_string().ok())
                    .unwrap_or_else(|| format!("pid-{pid}-{i}"))
            };
            let display_raw = unsafe {
                ctrl.GetDisplayName()
                    .ok()
                    .and_then(|p| p.to_string().ok())
                    .unwrap_or_default()
            };

            let exe_path = if pid > 0 {
                process_image_path(pid)
            } else {
                None
            };
            let process_name = exe_path
                .as_deref()
                .and_then(|p| Path::new(p).file_stem())
                .and_then(|s| s.to_str())
                .map(String::from)
                .unwrap_or_else(|| {
                    if is_system_sounds {
                        "System Sounds".into()
                    } else {
                        format!("Process {pid}")
                    }
                });

            let app_name = friendly_app_name(&process_name, &display_raw, is_system_sounds);

            let (volume_scalar, muted) = if let Ok(simple_vol) = ctrl.cast::<ISimpleAudioVolume>() {
                let v = unsafe { simple_vol.GetMasterVolume().unwrap_or(1.0) };
                let m = unsafe { simple_vol.GetMute().map(|b| b.as_bool()).unwrap_or(false) };
                (v.clamp(0.0, 1.0), m)
            } else {
                (1.0, false)
            };

            let peak_level = if let Ok(meter) = ctrl.cast::<IAudioMeterInformation>() {
                unsafe { meter.GetPeakValue().unwrap_or(0.0) }.clamp(0.0, 1.0)
            } else {
                0.0
            };

            sessions.push(AppAudioSession {
                session_id,
                pid,
                app_name,
                process_name,
                executable_path: exe_path,
                volume_scalar,
                muted,
                peak_level,
                state,
                is_system_sounds,
            });
        }

        // Active sessions first, then alphabetical
        sessions.sort_by(|a, b| {
            let a_active = a.state == "active";
            let b_active = b.state == "active";
            b_active
                .cmp(&a_active)
                .then_with(|| a.is_system_sounds.cmp(&b.is_system_sounds))
                .then_with(|| a.app_name.to_lowercase().cmp(&b.app_name.to_lowercase()))
        });
        Ok(sessions)
    }

    pub fn set_session_volume(
        device_id: Option<&str>,
        session_id: &str,
        scalar: Option<f32>,
        muted: Option<bool>,
    ) -> Result<(), String> {
        let _com = ComScope::init();
        let (device, _) = resolve_render_device(device_id)?;
        let manager: IAudioSessionManager2 = unsafe {
            device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| format!("IAudioSessionManager2 activation failed: {e}"))?
        };
        let enumerator = unsafe {
            manager
                .GetSessionEnumerator()
                .map_err(|e| format!("GetSessionEnumerator failed: {e}"))?
        };
        let count = unsafe { enumerator.GetCount().unwrap_or(0) };

        for i in 0..count {
            let Ok(ctrl) = (unsafe { enumerator.GetSession(i) }) else {
                continue;
            };
            let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                continue;
            };
            let id = unsafe {
                ctrl2
                    .GetSessionInstanceIdentifier()
                    .ok()
                    .and_then(|p| p.to_string().ok())
                    .unwrap_or_default()
            };
            if id == session_id {
                let simple_vol: ISimpleAudioVolume = ctrl
                    .cast()
                    .map_err(|e| format!("ISimpleAudioVolume unavailable: {e}"))?;
                if let Some(level) = scalar {
                    unsafe {
                        simple_vol
                            .SetMasterVolume(level.clamp(0.0, 1.0), std::ptr::null())
                            .map_err(|e| format!("Failed to set app volume: {e}"))?;
                    }
                }
                if let Some(m) = muted {
                    unsafe {
                        simple_vol
                            .SetMute(m, std::ptr::null())
                            .map_err(|e| format!("Failed to toggle app mute: {e}"))?;
                    }
                }
                return Ok(());
            }
        }
        Err("Audio session is no longer active.".into())
    }

    pub fn get_media_session_info() -> MediaSessionInfo {
        let _com = ComScope::init();
        let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() else {
            return MediaSessionInfo::default();
        };
        let Ok(manager) = op.join() else {
            return MediaSessionInfo::default();
        };
        let Ok(session) = manager.GetCurrentSession() else {
            return MediaSessionInfo::default();
        };
        let source_app = session
            .SourceAppUserModelId()
            .map(|s| clean_source_app_id(&s.to_string()))
            .unwrap_or_default();
        let (playing, status) = session
            .GetPlaybackInfo()
            .and_then(|info| info.PlaybackStatus())
            .map(|st| {
                if st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing {
                    (true, "playing".to_string())
                } else if st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused {
                    (false, "paused".to_string())
                } else {
                    (false, "stopped".to_string())
                }
            })
            .unwrap_or((false, "stopped".into()));

        let (title, artist, album) = session
            .TryGetMediaPropertiesAsync()
            .ok()
            .and_then(|props_op| props_op.join().ok())
            .map(|props| {
                let t = props.Title().map(|s| s.to_string()).unwrap_or_default();
                let a = props
                    .Artist()
                    .ok()
                    .map(|s| s.to_string())
                    .filter(|s| !s.is_empty())
                    .or_else(|| props.AlbumArtist().ok().map(|s| s.to_string()))
                    .unwrap_or_default();
                let alb = props
                    .AlbumTitle()
                    .map(|s| s.to_string())
                    .unwrap_or_default();
                (t, a, alb)
            })
            .unwrap_or_default();

        MediaSessionInfo {
            available: !title.is_empty() || playing || !source_app.is_empty(),
            title,
            artist,
            album,
            source_app,
            status,
            playing,
        }
    }

    pub fn send_media_command(action: &str) -> Result<(), String> {
        let vk = match action {
            "play_pause" | "play" | "pause" => VK_MEDIA_PLAY_PAUSE.0 as u8,
            "next" => VK_MEDIA_NEXT_TRACK.0 as u8,
            "previous" | "prev" => VK_MEDIA_PREV_TRACK.0 as u8,
            _ => return Err(format!("Unknown media command: {action}")),
        };
        unsafe {
            keybd_event(vk, 0, Default::default(), 0);
            keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
        }
        Ok(())
    }

    struct CpuSample {
        last_wall: Instant,
        last_proc_100ns: u64,
        last_cpu_pct: f32,
    }

    static CPU_STATE: Mutex<Option<CpuSample>> = Mutex::new(None);

    pub fn get_process_resources() -> ProcessResourceUsage {
        let mut memory_mb = 0.0_f32;
        let mut private_mb = 0.0_f32;
        let mut cpu_percent = 0.0_f32;

        unsafe {
            let proc_handle = GetCurrentProcess();
            let mut mem = PROCESS_MEMORY_COUNTERS::default();
            mem.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
            if K32GetProcessMemoryInfo(proc_handle, &mut mem, mem.cb).as_bool() {
                memory_mb = mem.WorkingSetSize as f32 / (1024.0 * 1024.0);
                private_mb = mem.PagefileUsage as f32 / (1024.0 * 1024.0);
            }

            let mut create = FILETIME::default();
            let mut exit = FILETIME::default();
            let mut kernel = FILETIME::default();
            let mut user = FILETIME::default();
            if GetProcessTimes(proc_handle, &mut create, &mut exit, &mut kernel, &mut user).is_ok()
            {
                let total_100ns = filetime_to_u64(kernel) + filetime_to_u64(user);
                let now = Instant::now();
                let cores = std::thread::available_parallelism()
                    .map(|n| n.get() as f64)
                    .unwrap_or(1.0);
                if let Ok(mut guard) = CPU_STATE.lock() {
                    if let Some(prev) = guard.as_mut() {
                        let wall_secs = now.duration_since(prev.last_wall).as_secs_f64();
                        if wall_secs >= 0.25 {
                            let proc_secs =
                                total_100ns.saturating_sub(prev.last_proc_100ns) as f64 * 1e-7;
                            let pct = ((proc_secs / (wall_secs * cores)) * 100.0).clamp(0.0, 100.0);
                            prev.last_wall = now;
                            prev.last_proc_100ns = total_100ns;
                            prev.last_cpu_pct = pct as f32;
                        }
                        cpu_percent = prev.last_cpu_pct;
                    } else {
                        *guard = Some(CpuSample {
                            last_wall: now,
                            last_proc_100ns: total_100ns,
                            last_cpu_pct: 0.0,
                        });
                    }
                }
            }
        }

        ProcessResourceUsage {
            cpu_percent,
            memory_mb,
            private_mb,
        }
    }

    pub fn detect_manufacturer_apps() -> Vec<ManufacturerSoftware> {
        let candidates: [(&str, &str, &str, &[&str]); 4] = [
            (
                "topping-tune",
                "TOPPING Tune",
                "TOPPING Audio (DX5 II / DAC Control)",
                &[
                    r"C:\Program Files\Topping\ToppingTune\ToppingTune.exe",
                    r"C:\Program Files\Topping\TOPPING Tune\TOPPING Tune.exe",
                    r"C:\Program Files (x86)\Topping\ToppingTune\ToppingTune.exe",
                    r"C:\Program Files\Topping\Topping Control Panel\ToppingControlPanel.exe",
                ],
            ),
            (
                "equalizer-apo-editor",
                "Equalizer APO Configuration Editor",
                "Equalizer APO",
                &[r"C:\Program Files\EqualizerAPO\Editor.exe"],
            ),
            (
                "corsair-icue",
                "Corsair iCUE",
                "Corsair (XENEON EDGE Display)",
                &[
                    r"C:\Program Files\Corsair\Corsair iCUE5 Software\iCUE.exe",
                    r"C:\Program Files\Corsair\CORSAIR iCUE 4 Software\iCUE.exe",
                ],
            ),
            (
                "razer-synapse",
                "Razer Synapse",
                "Razer Audio",
                &[
                    r"C:\Program Files\Razer\RazerAppEngine\RazerAppEngine.exe",
                    r"C:\Program Files (x86)\Razer\Synapse3\WPFUI\Framework\Razer Synapse 3 Host\Razer Synapse 3.exe",
                ],
            ),
        ];

        let mut results = Vec::new();
        for (id, name, vendor, paths) in candidates {
            let mut found = paths
                .iter()
                .find(|p| Path::new(p).exists())
                .map(|s| s.to_string());
            // Also scan C:\Program Files\Topping recursively 2 levels for TOPPING Tune executables
            if found.is_none() && id == "topping-tune" {
                found = find_exe_in_dir(Path::new(r"C:\Program Files\Topping"), 2);
            }
            results.push(ManufacturerSoftware {
                id: id.into(),
                name: name.into(),
                vendor: vendor.into(),
                executable_path: found.clone().unwrap_or_default(),
                installed: found.is_some(),
            });
        }
        results
    }

    pub fn launch_external_app(path: &str) -> Result<(), String> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err("No application path configured.".into());
        }
        let target = Path::new(trimmed);
        if !target.exists() {
            return Err(format!("Application not found at {trimmed}"));
        }
        let ext = target
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .unwrap_or_default();
        if ext != "exe" && ext != "lnk" {
            return Err("Only .exe and .lnk desktop application shortcuts can be launched.".into());
        }
        Command::new(trimmed)
            .spawn()
            .map_err(|e| format!("Could not launch application: {e}"))?;
        Ok(())
    }

    const RUN_KEY_PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const RUN_VALUE_NAME: &str = "UZjam";

    pub fn get_autostart_enabled() -> bool {
        let key_w = to_wide(RUN_KEY_PATH);
        let val_w = to_wide(RUN_VALUE_NAME);
        let mut hkey = HKEY::default();
        unsafe {
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(key_w.as_ptr()),
                Some(0),
                KEY_READ,
                &mut hkey,
            )
            .is_err()
            {
                return false;
            }
            let mut size = 0u32;
            let exists = RegQueryValueExW(
                hkey,
                PCWSTR(val_w.as_ptr()),
                None,
                None,
                None,
                Some(&mut size),
            )
            .is_ok();
            let _ = RegCloseKey(hkey);
            exists && size > 0
        }
    }

    pub fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
        let key_w = to_wide(RUN_KEY_PATH);
        let val_w = to_wide(RUN_VALUE_NAME);
        let mut hkey = HKEY::default();
        unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(key_w.as_ptr()),
                Some(0),
                KEY_WRITE,
                &mut hkey,
            )
            .ok()
            .map_err(|e| format!("Could not open Windows startup registry key: {e}"))?;

            let res = if enabled {
                let exe = std::env::current_exe()
                    .map_err(|e| format!("Could not determine UZjam executable path: {e}"))?;
                let cmd = format!("\"{}\" --minimized", exe.display());
                let cmd_w = to_wide(&cmd);
                let bytes = std::slice::from_raw_parts(
                    cmd_w.as_ptr() as *const u8,
                    cmd_w.len() * std::mem::size_of::<u16>(),
                );
                RegSetValueExW(hkey, PCWSTR(val_w.as_ptr()), Some(0), REG_SZ, Some(bytes))
                    .ok()
                    .map(|_| true)
                    .map_err(|e| format!("Failed to register startup entry: {e}"))
            } else {
                let _ = RegDeleteValueW(hkey, PCWSTR(val_w.as_ptr()));
                Ok(false)
            };
            let _ = RegCloseKey(hkey);
            res
        }
    }

    fn find_exe_in_dir(dir: &Path, depth: usize) -> Option<String> {
        if !dir.exists() {
            return None;
        }
        let entries = std::fs::read_dir(dir).ok()?;
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                    if ext.eq_ignore_ascii_case("exe") {
                        let name = p
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("")
                            .to_ascii_lowercase();
                        if !name.contains("unins") && !name.contains("setup") {
                            return Some(p.to_string_lossy().into_owned());
                        }
                    }
                }
            } else if p.is_dir() && depth > 0 {
                if let Some(hit) = find_exe_in_dir(&p, depth - 1) {
                    return Some(hit);
                }
            }
        }
        None
    }

    fn process_image_path(pid: u32) -> Option<String> {
        unsafe {
            let handle: HANDLE = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = vec![0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if ok && len > 0 {
                Some(String::from_utf16_lossy(&buf[..len as usize]))
            } else {
                None
            }
        }
    }

    fn friendly_app_name(process_name: &str, display_raw: &str, is_system: bool) -> String {
        if is_system {
            return "Windows System Sounds".into();
        }
        let lower = process_name.to_ascii_lowercase();
        let known = match lower.as_str() {
            "chrome" => Some("Google Chrome"),
            "msedge" => Some("Microsoft Edge"),
            "firefox" => Some("Mozilla Firefox"),
            "spotify" => Some("Spotify"),
            "discord" => Some("Discord"),
            "vlc" => Some("VLC Media Player"),
            "foobar2000" => Some("foobar2000"),
            "tidal" => Some("TIDAL"),
            "qobuz" => Some("Qobuz"),
            "roon" | "raatserver" => Some("Roon"),
            "musicbee" => Some("MusicBee"),
            "uzjam" => Some("UZjam 2.0"),
            "steam" | "steamwebhelper" => Some("Steam"),
            _ => None,
        };
        if let Some(name) = known {
            return name.into();
        }
        if !display_raw.trim().is_empty() && !display_raw.starts_with('@') {
            return display_raw.trim().into();
        }
        process_name.into()
    }

    fn clean_source_app_id(raw: &str) -> String {
        let lower = raw.to_ascii_lowercase();
        if lower.contains("chrome") {
            "Google Chrome".into()
        } else if lower.contains("edge") {
            "Microsoft Edge".into()
        } else if lower.contains("firefox") {
            "Firefox".into()
        } else if lower.contains("spotify") {
            "Spotify".into()
        } else if lower.contains("tidal") {
            "TIDAL".into()
        } else if lower.contains("music") {
            "Media Player".into()
        } else {
            raw.split('!').next().unwrap_or(raw).into()
        }
    }

    fn filetime_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }
}

pub use platform::*;
