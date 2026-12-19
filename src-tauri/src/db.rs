//! Local SQLite persistence for UZjam 2.0.
//!
//! Stores user presets, headphone collection, custom target curves, device profiles,
//! customizable dashboard layouts, XENEON EDGE companion config, and application settings
//! in an ACID local SQLite database (`uzjam2.db`) with WAL mode and JSON backup/restore.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use uzjam_core::{
    builtin_presets, builtin_target_curves, default_headphone_collection, HeadphoneModel,
    PresetEntry, TargetCurve, ValidationSeverity,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceProfileBinding {
    pub device_id: String,
    pub device_name: String,
    pub headphone_id: Option<String>,
    pub preset_id: Option<String>,
    pub auto_restore: bool,
    pub manufacturer_app_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardLayoutEntry {
    pub id: String,
    pub name: String,
    pub widgets_json: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceBundle {
    pub presets: Vec<PresetEntry>,
    pub headphones: Vec<HeadphoneModel>,
    pub targets: Vec<TargetCurve>,
    pub device_bindings: Vec<DeviceProfileBinding>,
    pub dashboard_layouts: Vec<DashboardLayoutEntry>,
    pub preferences: Value,
}

pub struct UzjamDb {
    db_path: PathBuf,
}

impl UzjamDb {
    pub fn open(data_directory: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&data_directory)
            .map_err(|e| format!("Could not create UZjam data directory: {e}"))?;
        let db_path = data_directory.join("uzjam2.db");
        let store = Self { db_path };
        store.init_schema()?;
        store.seed_defaults()?;
        Ok(store)
    }

    fn conn(&self) -> Result<Connection, String> {
        let conn = Connection::open(&self.db_path)
            .map_err(|e| format!("Could not open UZjam SQLite database: {e}"))?;
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");
        Ok(conn)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn()?;
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS presets (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                description TEXT NOT NULL,
                is_builtin INTEGER NOT NULL DEFAULT 0,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                profile_json TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS headphones (
                id TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );
            CREATE TABLE IF NOT EXISTS target_curves (
                id TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS device_bindings (
                device_id TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS dashboard_layouts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                widgets_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS kv_settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );
            "#,
        )
        .map_err(|e| format!("Failed to initialize UZjam SQLite schema: {e}"))?;
        Ok(())
    }

    fn seed_defaults(&self) -> Result<(), String> {
        let conn = self.conn()?;
        let preset_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM presets", [], |r| r.get(0))
            .unwrap_or(0);
        if preset_count == 0 {
            for preset in builtin_presets() {
                let profile_json = serde_json::to_string(&preset.profile)
                    .map_err(|e| format!("Failed to serialize built-in preset: {e}"))?;
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO presets (id, name, category, description, is_builtin, is_favorite, profile_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        preset.id,
                        preset.name,
                        preset.category,
                        preset.description,
                        i32::from(preset.is_builtin),
                        i32::from(preset.is_favorite),
                        profile_json,
                    ],
                );
            }
        }

        let hp_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM headphones", [], |r| r.get(0))
            .unwrap_or(0);
        if hp_count == 0 {
            for hp in default_headphone_collection() {
                let json = serde_json::to_string(&hp)
                    .map_err(|e| format!("Failed to serialize default headphone: {e}"))?;
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO headphones (id, payload_json) VALUES (?1, ?2)",
                    params![hp.id, json],
                );
            }
        }

        let target_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM target_curves", [], |r| r.get(0))
            .unwrap_or(0);
        if target_count == 0 {
            for target in builtin_target_curves() {
                let json = serde_json::to_string(&target)
                    .map_err(|e| format!("Failed to serialize target curve: {e}"))?;
                let _ = conn.execute(
                    "INSERT OR IGNORE INTO target_curves (id, payload_json) VALUES (?1, ?2)",
                    params![target.id, json],
                );
            }
        }
        Ok(())
    }

    pub fn load_workspace(&self) -> Result<WorkspaceBundle, String> {
        let conn = self.conn()?;

        let mut presets = Vec::new();
        {
            let mut stmt = conn
                .prepare("SELECT id, name, category, description, is_builtin, is_favorite, profile_json FROM presets ORDER BY is_builtin DESC, name ASC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| {
                    let profile_json: String = row.get(6)?;
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, i32>(4)? != 0,
                        row.get::<_, i32>(5)? != 0,
                        profile_json,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for r in rows.flatten() {
                if let Ok(profile) = serde_json::from_str(&r.6) {
                    presets.push(PresetEntry {
                        id: r.0,
                        name: r.1,
                        category: r.2,
                        description: r.3,
                        is_builtin: r.4,
                        is_favorite: r.5,
                        profile,
                    });
                }
            }
        }

        let mut headphones = Vec::new();
        {
            let mut stmt = conn
                .prepare("SELECT payload_json FROM headphones ORDER BY id ASC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            for json in rows.flatten() {
                if let Ok(hp) = serde_json::from_str::<HeadphoneModel>(&json) {
                    headphones.push(hp);
                }
            }
        }

        let mut targets = Vec::new();
        {
            let mut stmt = conn
                .prepare("SELECT payload_json FROM target_curves ORDER BY id ASC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            for json in rows.flatten() {
                if let Ok(t) = serde_json::from_str::<TargetCurve>(&json) {
                    targets.push(t);
                }
            }
        }

        let mut device_bindings = Vec::new();
        {
            let mut stmt = conn
                .prepare("SELECT payload_json FROM device_bindings")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            for json in rows.flatten() {
                if let Ok(b) = serde_json::from_str::<DeviceProfileBinding>(&json) {
                    device_bindings.push(b);
                }
            }
        }

        let mut dashboard_layouts = Vec::new();
        {
            let mut stmt = conn
                .prepare("SELECT id, name, widgets_json FROM dashboard_layouts ORDER BY name ASC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for r in rows.flatten() {
                if let Ok(widgets_json) = serde_json::from_str(&r.2) {
                    dashboard_layouts.push(DashboardLayoutEntry {
                        id: r.0,
                        name: r.1,
                        widgets_json,
                    });
                }
            }
        }

        let prefs_str: Option<String> = conn
            .query_row(
                "SELECT value_json FROM kv_settings WHERE key = 'preferences'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        let preferences = prefs_str
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| serde_json::json!({}));

        Ok(WorkspaceBundle {
            presets,
            headphones,
            targets,
            device_bindings,
            dashboard_layouts,
            preferences,
        })
    }

    pub fn upsert_preset(&self, preset: &PresetEntry) -> Result<(), String> {
        let errors: Vec<String> = preset
            .profile
            .validate()
            .into_iter()
            .filter(|issue| issue.severity == ValidationSeverity::Error)
            .map(|issue| format!("{}: {}", issue.path, issue.message))
            .collect();
        if !errors.is_empty() {
            return Err(format!(
                "Invalid profile cannot be saved: {}",
                errors.join("; ")
            ));
        }
        let conn = self.conn()?;
        let profile_json = serde_json::to_string(&preset.profile).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO presets (id, name, category, description, is_builtin, is_favorite, profile_json, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, CURRENT_TIMESTAMP)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               category = excluded.category,
               description = excluded.description,
               is_builtin = excluded.is_builtin,
               is_favorite = excluded.is_favorite,
               profile_json = excluded.profile_json,
               updated_at = CURRENT_TIMESTAMP",
            params![
                preset.id,
                preset.name,
                preset.category,
                preset.description,
                i32::from(preset.is_builtin),
                i32::from(preset.is_favorite),
                profile_json,
            ],
        )
        .map_err(|e| format!("Failed to save preset: {e}"))?;
        Ok(())
    }

    pub fn delete_preset(&self, id: &str) -> Result<(), String> {
        let conn = self.conn()?;
        conn.execute("DELETE FROM presets WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete preset: {e}"))?;
        Ok(())
    }

    pub fn restore_default_presets(&self) -> Result<Vec<PresetEntry>, String> {
        for preset in builtin_presets() {
            self.upsert_preset(&preset)?;
        }
        Ok(self.load_workspace()?.presets)
    }

    pub fn upsert_headphone(&self, headphone: &HeadphoneModel) -> Result<(), String> {
        let conn = self.conn()?;
        let json = serde_json::to_string(headphone).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO headphones (id, payload_json, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP)
             ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = CURRENT_TIMESTAMP",
            params![headphone.id, json],
        )
        .map_err(|e| format!("Failed to save headphone: {e}"))?;
        Ok(())
    }

    pub fn delete_headphone(&self, id: &str) -> Result<(), String> {
        let conn = self.conn()?;
        conn.execute("DELETE FROM headphones WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete headphone: {e}"))?;
        Ok(())
    }

    pub fn upsert_target(&self, target: &TargetCurve) -> Result<(), String> {
        let conn = self.conn()?;
        let json = serde_json::to_string(target).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO target_curves (id, payload_json) VALUES (?1, ?2)
             ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json",
            params![target.id, json],
        )
        .map_err(|e| format!("Failed to save target curve: {e}"))?;
        Ok(())
    }

    pub fn upsert_device_binding(&self, binding: &DeviceProfileBinding) -> Result<(), String> {
        let conn = self.conn()?;
        let json = serde_json::to_string(binding).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO device_bindings (device_id, payload_json) VALUES (?1, ?2)
             ON CONFLICT(device_id) DO UPDATE SET payload_json = excluded.payload_json",
            params![binding.device_id, json],
        )
        .map_err(|e| format!("Failed to save device binding: {e}"))?;
        Ok(())
    }

    pub fn upsert_dashboard_layout(&self, layout: &DashboardLayoutEntry) -> Result<(), String> {
        let conn = self.conn()?;
        let json = serde_json::to_string(&layout.widgets_json).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO dashboard_layouts (id, name, widgets_json) VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, widgets_json = excluded.widgets_json",
            params![layout.id, layout.name, json],
        )
        .map_err(|e| format!("Failed to save dashboard layout: {e}"))?;
        Ok(())
    }

    pub fn delete_dashboard_layout(&self, id: &str) -> Result<(), String> {
        let conn = self.conn()?;
        conn.execute("DELETE FROM dashboard_layouts WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed to delete dashboard layout: {e}"))?;
        Ok(())
    }

    pub fn save_preferences(&self, preferences: &Value) -> Result<(), String> {
        let conn = self.conn()?;
        let json = serde_json::to_string(preferences).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO kv_settings (key, value_json) VALUES ('preferences', ?1)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![json],
        )
        .map_err(|e| format!("Failed to save preferences: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlite_seeds_and_persists_presets_and_headphones() {
        let tmp = tempfile::tempdir().unwrap();
        let db = UzjamDb::open(tmp.path().to_path_buf()).unwrap();
        let ws = db.load_workspace().unwrap();
        assert_eq!(ws.presets.len(), 13);
        assert_eq!(ws.headphones.len(), 8);
        assert_eq!(ws.targets.len(), 5);

        let mut custom = ws.presets[0].clone();
        custom.id = "user-custom-1".into();
        custom.name = "My Mastering Curve".into();
        custom.is_builtin = false;
        db.upsert_preset(&custom).unwrap();

        let reloaded = db.load_workspace().unwrap();
        assert!(reloaded.presets.iter().any(|p| p.id == "user-custom-1"));
    }
}
