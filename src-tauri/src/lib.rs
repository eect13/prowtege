#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod db;

use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

fn crash_log_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    if let Ok(appdata) = std::env::var("APPDATA") {
        let dir = PathBuf::from(appdata).join("app.prowtege.desktop");
        if std::fs::create_dir_all(&dir).is_ok() {
            return dir.join("crash.log");
        }
    }
    std::env::temp_dir().join("prowtege-crash.log")
}

fn write_crash_log(detail: &str) -> PathBuf {
    let path = crash_log_path();
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    {
        let _ = writeln!(f, "[{ts}] {detail}");
    }
    path
}

#[cfg(target_os = "windows")]
fn show_native_error_dialog(title: &str, body: &str) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut std::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            utype: u32,
        ) -> i32;
    }
    const MB_OK: u32 = 0x0000_0000;
    const MB_ICONERROR: u32 = 0x0000_0010;
    let wide_title: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
    let wide_body: Vec<u16> = body.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: wide_title and wide_body are NUL-terminated UTF-16 buffers valid for the call duration.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide_body.as_ptr(),
            wide_title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

fn report_fatal_error(title: &str, detail: &str) {
    let log_path = write_crash_log(detail);
    let body = format!("{detail}\n\nCrash log saved to:\n{}", log_path.display());
    eprintln!("{title}: {body}");
    #[cfg(target_os = "windows")]
    show_native_error_dialog(title, &body);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::panic::set_hook(Box::new(|info| {
        report_fatal_error(
            "Prowtege encountered an unexpected error",
            &format!("Panic: {info}"),
        );
    }));

    #[cfg_attr(not(desktop), allow(unused_mut))]
    let mut builder = tauri::Builder::default();

    // First plugin: a second desktop launch focuses the existing main window.
    // Gated so Android / mobile builds stay a normal single-activity launch.
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }))
            .plugin(tauri_plugin_dialog::init())
            .plugin(tauri_plugin_fs::init())
            .plugin(tauri_plugin_persisted_scope::init());
    }

    let app = match builder
        .invoke_handler(tauri::generate_handler![
            db::db_info,
            db::db_load_workspace,
            db::db_save_company,
            db::db_save_company_delta,
            db::db_save_workspace_meta,
            db::db_export_audit_log,
            db::db_search_fts,
            db::db_checkpoint,
        ])
        .setup(|app| {
            let db_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed resolving app data dir: {e}"))?;
            let db_path = db_dir.join("prowtege.db");
            let conn = db::init_connection(&db_path)?;
            app.manage(db::DbState {
                conn: std::sync::Arc::new(std::sync::Mutex::new(conn)),
                write_gate: std::sync::Arc::new(tauri::async_runtime::Mutex::new(())),
                path: db_path,
            });

            #[cfg(desktop)]
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_icon(tauri::include_image!("icons/icon.png"));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
    {
        Ok(app) => app,
        Err(err) => {
            report_fatal_error(
                "Prowtege could not start",
                &format!(
                    "Startup failed: {err}\n\nIf prowtege.db is locked by another process or cloud-sync tool, close it and retry."
                ),
            );
            std::process::exit(1);
        }
    };

    app.run(|app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            if let Some(state) = app.try_state::<db::DbState>() {
                if let Ok(conn) = state.conn.lock() {
                    let _ = db::checkpoint_wal_tx(&conn, Some(&state.path));
                }
            }
        }
    });
}
