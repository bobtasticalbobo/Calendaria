mod fixups;
mod lan;
mod spell;

use tauri_plugin_sql::{Migration, MigrationKind};

/// Database file name, resolved by tauri-plugin-sql inside the app's data directory.
pub const DB_URL: &str = "sqlite:calendaria.db";

/// Schema migrations. The SQL files are the single source of truth: the
/// TypeScript tests apply the same files, so the schema is tested as shipped.
/// Never edit a released migration; add a new one instead. Rows with fixed
/// ids must be inserted with INSERT OR IGNORE: sync can bring them first.
fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "calendars",
            sql: include_str!("../migrations/0001_calendars.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "events",
            sql: include_str!("../migrations/0002_events.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "event source uid",
            sql: include_str!("../migrations/0003_event_source_uid.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "notes",
            sql: include_str!("../migrations/0004_notes.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "settings",
            sql: include_str!("../migrations/0005_settings.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "tags",
            sql: include_str!("../migrations/0006_tags.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "event tags",
            sql: include_str!("../migrations/0007_event_tags.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "notebooks",
            sql: include_str!("../migrations/0008_notebooks.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "tasks",
            sql: include_str!("../migrations/0009_tasks.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "task events",
            sql: include_str!("../migrations/0010_task_events.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "note board time",
            sql: include_str!("../migrations/0011_note_board_time.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "calendar notebook",
            sql: include_str!("../migrations/0012_calendar_notebook.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    spell::preload();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(lan::Lan::default())
        .invoke_handler(tauri::generate_handler![
            lan::lan_serve,
            lan::lan_reply,
            lan::lan_post,
            lan::lan_advertise,
            lan::lan_browse,
            lan::lan_addresses,
            lan::lan_device_name,
            spell::spell_check,
        ]);
    // Self-update is desktop only; phones install the newer APK instead.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    builder
        .plugin(fixups::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations())
                .build(),
        )
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
