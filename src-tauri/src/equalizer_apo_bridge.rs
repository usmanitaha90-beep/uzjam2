//! Optional, explicitly user-consented Equalizer APO live bridge for Windows system-wide EQ.
//!
//! Safety & honesty principles:
//! - Never installs unsigned drivers or modifies registry keys.
//! - Read-only detection by default; `config.txt` is NEVER touched until the user explicitly clicks Connect.
//! - Creates a non-destructive backup (`config.uzjam.backup.txt`) before adding `Include: uzjam_active.txt`.
//! - Writes exact effective (smoothed) EQ parameters, Solo audition, and headroom-adjusted preamp at the
//!   actual device sample rate atomically to `uzjam_active.txt`.
//! - Explicitly reports `runtime_verified: false` (writing a config file does NOT prove Windows is invoking
//!   Equalizer APO on an exclusive/offload/unconfigured endpoint) and lists any active DSP rack modules
//!   that Equalizer APO cannot reproduce.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use uzjam_core::{export_equalizer_apo_effective, UzjamProfile};
use uzjam_dsp::analyze_headroom;

const INCLUDE_LINE: &str = "Include: uzjam_active.txt";
const ACTIVE_FILENAME: &str = "uzjam_active.txt";
const BACKUP_FILENAME: &str = "config.uzjam.backup.txt";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqualizerApoStatus {
    pub installed: bool,
    pub linked: bool,
    /// Explicitly false: writing config.txt cannot verify that Windows is invoking the APO at runtime.
    pub runtime_verified: bool,
    pub backup_exists: bool,
    pub config_dir: Option<String>,
    pub config_path: Option<String>,
    pub active_file_path: Option<String>,
    pub unsupported_modules: Vec<String>,
    pub status_detail: String,
    pub last_error: Option<String>,
}

fn detect_config_dir() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from(r"C:\Program Files\EqualizerAPO\config"),
        PathBuf::from(r"C:\Program Files (x86)\EqualizerAPO\config"),
    ];
    candidates
        .into_iter()
        .find(|p| p.join("config.txt").exists())
}

pub fn status() -> EqualizerApoStatus {
    status_for_profile(None)
}

pub fn status_for_profile(profile: Option<&UzjamProfile>) -> EqualizerApoStatus {
    let unsupported_modules = profile
        .map(|p| {
            p.dsp
                .chain
                .unsupported_in_equalizer_apo(p.dsp.limiter_enabled)
                .into_iter()
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();

    let Some(dir) = detect_config_dir() else {
        return EqualizerApoStatus {
            installed: false,
            linked: false,
            runtime_verified: false,
            backup_exists: false,
            config_dir: None,
            config_path: None,
            active_file_path: None,
            unsupported_modules,
            status_detail: "Equalizer APO was not detected in Program Files. You can still use WASAPI Rust DSP Routing, Chrome Tab Bridge, or Native Endpoint APO.".into(),
            last_error: None,
        };
    };

    let config_path = dir.join("config.txt");
    let active_path = dir.join(ACTIVE_FILENAME);
    let backup_path = dir.join(BACKUP_FILENAME);

    let linked = fs::read_to_string(&config_path)
        .map(|txt| {
            txt.lines()
                .any(|l| l.trim().eq_ignore_ascii_case(INCLUDE_LINE))
        })
        .unwrap_or(false);

    EqualizerApoStatus {
        installed: true,
        linked,
        runtime_verified: false,
        backup_exists: backup_path.exists(),
        config_dir: Some(dir.to_string_lossy().into_owned()),
        config_path: Some(config_path.to_string_lossy().into_owned()),
        active_file_path: Some(active_path.to_string_lossy().into_owned()),
        unsupported_modules,
        status_detail: if linked {
            "Equalizer APO Bridge is configured (runtime processing is not verified; exclusive/offload apps or disabled Windows enhancements can bypass Equalizer APO).".into()
        } else {
            "Equalizer APO detected on this PC. Click Connect to enable live config sync with automatic config.txt backup.".into()
        },
        last_error: None,
    }
}

pub fn connect(
    profile: &UzjamProfile,
    sample_rate_hz: f64,
    audition_filter_id: Option<&str>,
    device_selector: Option<&str>,
) -> Result<EqualizerApoStatus, String> {
    let Some(dir) = detect_config_dir() else {
        return Err(
            "Equalizer APO is not installed in C:\\Program Files\\EqualizerAPO\\config.".into(),
        );
    };
    let config_path = dir.join("config.txt");
    let backup_path = dir.join(BACKUP_FILENAME);

    let existing = fs::read_to_string(&config_path)
        .map_err(|e| format!("Could not read Equalizer APO config.txt: {e}"))?;

    if !backup_path.exists() {
        fs::write(&backup_path, &existing).map_err(|e| {
            format!("Could not create Equalizer APO config backup (check folder write permissions): {e}")
        })?;
    }

    write_active_file(
        &dir,
        profile,
        sample_rate_hz,
        audition_filter_id,
        device_selector,
    )?;

    let already_linked = existing
        .lines()
        .any(|l| l.trim().eq_ignore_ascii_case(INCLUDE_LINE));

    if !already_linked {
        let mut updated = existing;
        if !updated.is_empty() && !updated.ends_with('\n') {
            updated.push_str("\r\n");
        }
        updated.push_str(
            "# Managed by UZjam 2.0 (remove or click Disconnect in UZjam to disable)\r\n",
        );
        updated.push_str(INCLUDE_LINE);
        updated.push_str("\r\n");
        atomic_write(&config_path, &updated).map_err(|e| {
            format!("Could not update Equalizer APO config.txt (run UZjam with write access to EqualizerAPO\\config): {e}")
        })?;
    }

    Ok(status_for_profile(Some(profile)))
}

pub fn sync(
    profile: &UzjamProfile,
    sample_rate_hz: f64,
    audition_filter_id: Option<&str>,
    device_selector: Option<&str>,
) -> Result<EqualizerApoStatus, String> {
    let current = status_for_profile(Some(profile));
    if !current.installed {
        return Ok(current);
    }
    let Some(dir) = current.config_dir.as_deref().map(PathBuf::from) else {
        return Ok(current);
    };
    if current.linked {
        write_active_file(
            &dir,
            profile,
            sample_rate_hz,
            audition_filter_id,
            device_selector,
        )?;
    }
    Ok(status_for_profile(Some(profile)))
}

pub fn disconnect() -> Result<EqualizerApoStatus, String> {
    let Some(dir) = detect_config_dir() else {
        return Ok(status());
    };
    let config_path = dir.join("config.txt");
    let active_path = dir.join(ACTIVE_FILENAME);

    let existing = fs::read_to_string(&config_path)
        .map_err(|e| format!("Could not read Equalizer APO config.txt: {e}"))?;

    let filtered: Vec<&str> = existing
        .lines()
        .filter(|line| {
            let t = line.trim();
            !t.eq_ignore_ascii_case(INCLUDE_LINE) && !t.starts_with("# Managed by UZjam 2.0")
        })
        .collect();
    let mut restored = filtered.join("\r\n");
    if !restored.is_empty() {
        restored.push_str("\r\n");
    }
    atomic_write(&config_path, &restored)
        .map_err(|e| format!("Could not update config.txt on disconnect: {e}"))?;

    if active_path.exists() {
        let _ = atomic_write(
            &active_path,
            "# UZjam 2.0 disconnected\r\nPreamp: 0.00 dB\r\n",
        );
    }
    Ok(status())
}

fn write_active_file(
    dir: &Path,
    profile: &UzjamProfile,
    sample_rate_hz: f64,
    audition_filter_id: Option<&str>,
    device_selector: Option<&str>,
) -> Result<(), String> {
    let sr = sample_rate_hz.clamp(8_000.0, 384_000.0);
    let headroom = analyze_headroom(profile, sr, 1024)
        .map_err(|e| format!("DSP headroom analysis failed: {e:?}"))?;
    let apo_text = export_equalizer_apo_effective(
        profile,
        headroom.effective_preamp_db,
        headroom.smoothing_factor,
        audition_filter_id,
        device_selector,
    );
    let active_path = dir.join(ACTIVE_FILENAME);
    atomic_write(&active_path, &apo_text).map_err(|e| {
        format!(
            "Could not write Equalizer APO active config ({}): {e}",
            active_path.display()
        )
    })
}

fn atomic_write(target: &Path, content: &str) -> std::io::Result<()> {
    let tmp = target.with_extension("uzjam.tmp");
    fs::write(&tmp, content)?;
    if fs::rename(&tmp, target).is_err() {
        let _ = fs::remove_file(&tmp);
        fs::write(target, content)?;
    }
    Ok(())
}
