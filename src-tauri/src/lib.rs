#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod db;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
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

    builder
        .invoke_handler(tauri::generate_handler![
            db::db_info,
            db::db_load_workspace,
            db::db_save_company,
            db::db_save_company_delta,
            db::db_save_workspace_meta,
            db::db_search_fts,
            db::db_page_journals,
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
                path: db_path,
            });

            #[cfg(desktop)]
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_icon(tauri::include_image!("icons/icon.png"));
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Prowtege")
        .run(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                if let Some(state) = app.try_state::<db::DbState>() {
                    if let Ok(conn) = state.conn.lock() {
                        let _ = db::checkpoint_wal_tx(&conn, Some(&state.path));
                    }
                }
            }
        });
}
