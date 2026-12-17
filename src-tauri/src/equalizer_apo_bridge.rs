//! Optional, explicitly user-consented Equalizer APO live bridge for Windows system-wide EQ.
//!
//! Safety principles:
//! - Never installs unsigned drivers or modifies registry keys.
//! - Read-only detection by default; `config.txt` is NEVER touched until the user explicitly clicks Connect.
//! - Creates a non-destructive backup (`config.uzjam.backup.txt`) before adding `Include: uzjam_active.txt`.
//! - Writes EQ parameters atomically to `uzjam_active.txt` so Equalizer APO hot-reloads in real time
//!   across Chrome, Edge, Firefox, YouTube, YouTube Music, Spotify, Games, and desktop apps.
//! - Clean one-click Disconnect removes the include line and zeroes `uzjam_active.txt`.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use uzjam_core::{export_equalizer_apo, UzjamProfile};
use uzjam_dsp::analyze_headroom;

const INCLUDE_LINE: &str = "Include: uzjam_active.txt";
const ACTIVE_FILENAME: &str = "uzjam_active.txt";
const BACKUP_FILENAME: &str = "config.uzjam.backup.txt";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqualizerApoStatus {
    pub installed: bool,
    pub linked: bool,
    pub backup_exists: bool,
    pub config_dir: Option<String>,
    pub config_path: Option<String>,
    pub active_file_path: Option<String>,
    pub status_detail: String,
    pub last_error: Option<String>,
}

fn detect_config_dir() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from(r"C:\Program Files\EqualizerAPO\config"),
        PathBuf::from(r"C:\Program Files (x86)\EqualizerAPO\config"),
    ];
    candidates.into_iter().find(|p| p.join("config.txt").exists())
}

pub fn status() -> EqualizerApoStatus {
    let Some(dir) = detect_config_dir() else {
        return EqualizerApoStatus {
            installed: false,
            linked: false,
            backup_exists: false,
            config_dir: None,
            config_path: None,
            active_file_path: None,
            status_detail: "Equalizer APO was not detected in Program Files. You can still use WASAPI Routing, Chrome Tab Bridge, or Native Endpoint APO.".into(),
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
        backup_exists: backup_path.exists(),
        config_dir: Some(dir.to_string_lossy().into_owned()),
        config_path: Some(config_path.to_string_lossy().into_owned()),
        active_file_path: Some(active_path.to_string_lossy().into_owned()),
        status_detail: if linked {
            "Equalizer APO Live Bridge is connected. System-wide EQ changes sync instantaneously to uzjam_active.txt.".into()
        } else {
            "Equalizer APO detected on this PC. Click Connect to enable live system-wide EQ with automatic config.txt backup.".into()
        },
        last_error: None,
    }
}

pub fn connect(
    profile: &UzjamProfile,
    device_selector: Option<&str>,
) -> Result<EqualizerApoStatus, String> {
    let Some(dir) = detect_config_dir() else {
        return Err("Equalizer APO is not installed in C:\\Program Files\\EqualizerAPO\\config.".into());
    };
    let config_path = dir.join("config.txt");
    let backup_path = dir.join(BACKUP_FILENAME);

    let existing = fs::read_to_string(&config_path)
        .map_err(|e| format!("Could not read Equalizer APO config.txt: {e}"))?;

    // Preserve a one-time clean backup before modifying config.txt
    if !backup_path.exists() {
        fs::write(&backup_path, &existing).map_err(|e| {
            format!("Could not create Equalizer APO config backup (check folder write permissions): {e}")
        })?;
    }

    // Write uzjam_active.txt first so the include target always exists
    write_active_file(&dir, profile, device_selector)?;

    let already_linked = existing
        .lines()
        .any(|l| l.trim().eq_ignore_ascii_case(INCLUDE_LINE));

    if !already_linked {
        let mut updated = existing;
        if !updated.is_empty() && !updated.ends_with('\n') {
            updated.push_str("\r\n");
        }
        updated.push_str("# Managed by UZjam 2.0 (remove or click Disconnect in UZjam to disable)\r\n");
        updated.push_str(INCLUDE_LINE);
        updated.push_str("\r\n");
        atomic_write(&config_path, &updated).map_err(|e| {
            format!("Could not update Equalizer APO config.txt (run UZjam with write access to EqualizerAPO\\config): {e}")
        })?;
    }

    Ok(status())
}

pub fn sync(
    profile: &UzjamProfile,
    device_selector: Option<&str>,
) -> Result<EqualizerApoStatus, String> {
    let current = status();
    if !current.installed {
        return Ok(current);
    }
    let Some(dir) = current.config_dir.as_deref().map(PathBuf::from) else {
        return Ok(current);
    };
    if current.linked {
        write_active_file(&dir, profile, device_selector)?;
    }
    Ok(status())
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
            !t.eq_ignore_ascii_case(INCLUDE_LINE)
                && !t.starts_with("# Managed by UZjam 2.0")
        })
        .collect();
    let mut restored = filtered.join("\r\n");
    if !restored.is_empty() {
        restored.push_str("\r\n");
    }
    atomic_write(&config_path, &restored)
        .map_err(|e| format!("Could not update config.txt on disconnect: {e}"))?;

    if active_path.exists() {
        let _ = atomic_write(&active_path, "# UZjam 2.0 disconnected\r\nPreamp: 0.00 dB\r\n");
    }
    Ok(status())
}

fn write_active_file(
    dir: &Path,
    profile: &UzjamProfile,
    device_selector: Option<&str>,
) -> Result<(), String> {
    let headroom = analyze_headroom(profile, 48_000.0, 1024)
        .map_err(|e| format!("DSP headroom analysis failed: {e:?}"))?;
    let apo_text = export_equalizer_apo(profile, headroom.effective_preamp_db, device_selector);
    let active_path = dir.join(ACTIVE_FILENAME);
    atomic_write(&active_path, &apo_text)
        .map_err(|e| format!("Could not write Equalizer APO active config ({}): {e}", active_path.display()))
}

fn atomic_write(target: &Path, content: &str) -> std::io::Result<()> {
    let tmp = target.with_extension("uzjam.tmp");
    fs::write(&tmp, content)?;
    if fs::rename(&tmp, target).is_err() {
        // Fallback direct overwrite on Windows if Equalizer APO briefly holds read lock
        let _ = fs::remove_file(&tmp);
        fs::write(target, content)?;
    }
    Ok(())
}
