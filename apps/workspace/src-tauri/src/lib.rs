mod agent_server;
mod ai;
mod ai_catalog;
mod ai_credentials;
mod ai_history;
mod ai_models;
mod auth;
mod calendar_accounts;
mod commands;
mod image_text;
mod maintenance;
mod ollama;
mod opened_files;
mod quick_add;
mod remote_media;
mod semantic;
#[cfg(test)]
mod smoke_tests;
mod speech_models;
mod state;
mod sync;
mod updates;
mod window;
mod workspace_slots;

use std::{sync::Arc, time::Duration};

use maintenance::{MaintenanceCoordinator, spawn_backup_rotation};
use skriuw_ai_ollama::OllamaRuntime;
use skriuw_domain::HistoryHeader;
use skriuw_images::ImageStore;
use state::{
    AppState, WorkspaceEventEpoch, database_path, history_repository_path, image_blob_path,
    now_millis,
};
use tauri::{Emitter, Manager, RunEvent};

const ROTATION_START_DELAY: Duration = Duration::from_secs(60);
const ROTATION_RETRY_DELAY: Duration = Duration::from_secs(60);
const HISTORY_HEADER_PUBLISHED_EVENT: &str = "history-header-published";
pub(crate) const SYNC_WORKSPACE_CHANGED_EVENT: &str = "sync-workspace-changed";
const SYNC_SESSION_EXPIRED_EVENT: &str = "sync-session-expired";
/// Excludes StateFlags::VISIBLE: the main window ships hidden and is revealed
/// by the renderer or the failsafe in `window.rs`, so the plugin must never
/// show it early.
const WINDOW_STATE_FLAGS: tauri_plugin_window_state::StateFlags =
    tauri_plugin_window_state::StateFlags::SIZE
        .union(tauri_plugin_window_state::StateFlags::POSITION)
        .union(tauri_plugin_window_state::StateFlags::MAXIMIZED);

// Dev builds and AppImages carry no bundle metadata, so they register the scheme at runtime.
fn register_sign_in_scheme(app: &tauri::AppHandle) {
    #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
    {
        use tauri_plugin_deep_link::DeepLinkExt;
        if (cfg!(debug_assertions) || std::env::var_os("APPIMAGE").is_some())
            && let Err(error) = app.deep_link().register("skriuw")
        {
            eprintln!("skriuw:// scheme registration failed: {error}");
        }
    }
    #[cfg(not(any(target_os = "linux", all(debug_assertions, windows))))]
    let _ = app;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // reqwest and tungstenite enable both ring and aws-lc-rs, so rustls cannot
    // pick a process-wide provider on its own and panics on the first handshake.
    // TODO: move to aws_lc_rs; ring is deprecated but switching changes the TLS stack.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let builder = tauri::Builder::default();
    // Two processes on one workspace would race the serialized SQLite writer,
    // backup rotation, and sync outbox. A SKRIUW_DB override points at its own
    // database (e2e harnesses), so it may run beside the real app.
    let builder = if std::env::var_os("SKRIUW_DB").is_none() {
        builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(request) = quick_add::request_from_args(&args) {
                quick_add::handle(app, request);
                return;
            }
            opened_files::enqueue(
                app,
                opened_files::openable_paths_from_args(&args, std::path::Path::new(&cwd)),
            );
            focus_main_window(app);
        }))
    } else {
        builder
    };
    builder
        .manage(opened_files::OpenedFiles::default())
        .manage(quick_add::QuickAdds::default())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(WINDOW_STATE_FLAGS)
                .with_denylist(&[quick_add::QUICK_ADD_WINDOW])
                .build(),
        )
        .setup(|app| {
            register_sign_in_scheme(app.handle());
            if let Ok(cwd) = std::env::current_dir() {
                let args: Vec<String> = std::env::args_os()
                    .filter_map(|argument| argument.into_string().ok())
                    .collect();
                opened_files::enqueue(
                    app.handle(),
                    opened_files::openable_paths_from_args(&args, &cwd),
                );
            }
            let path = database_path(app.handle())?;
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())?;
            let ollama_runtime = Arc::new(OllamaRuntime::with_endpoint_override(
                app_data_dir.join("ollama"),
                std::env::var("SKRIUW_OLLAMA_ENDPOINT").ok().as_deref(),
            )?);
            let ollama = Arc::new(ollama::OllamaManager::new(Arc::clone(&ollama_runtime)));
            let ai_credentials = Arc::new(ai_credentials::AiCredentialStore::new(&app_data_dir));
            let speech_model_store = Arc::new(skriuw_transcribe_local::LocalSpeechModelStore::new(
                app_data_dir.join("speech-models"),
            ));
            let ai_models = Arc::new(ai_models::FetchedModelStore::new(&app_data_dir));
            let workspace_events = Arc::new(WorkspaceEventEpoch::default());
            let repository_path = history_repository_path(&path);
            let maintenance = Arc::new(MaintenanceCoordinator::start(
                path.clone(),
                repository_path,
                now_millis,
                {
                    let app_handle = app.handle().clone();
                    let workspace_events = Arc::clone(&workspace_events);
                    Arc::new(move |header: HistoryHeader| {
                        workspace_events.advance();
                        if let Err(error) = app_handle.emit(HISTORY_HEADER_PUBLISHED_EVENT, header)
                        {
                            eprintln!("history header publication failed: {error}");
                        }
                    })
                },
            )?);
            let history_reader = maintenance.history_materializer();
            let rotation = spawn_backup_rotation(
                Arc::clone(&maintenance),
                ROTATION_START_DELAY,
                ROTATION_RETRY_DELAY,
            )?;
            let image_store = Arc::new(
                ImageStore::open(image_blob_path(&path)).map_err(|error| error.to_string())?,
            );
            // The blobs directory is only known at runtime (SKRIUW_DB override,
            // storage pointer), so the asset-protocol scope is extended here
            // instead of in the static config.
            if let Err(error) = app
                .asset_protocol_scope()
                .allow_directory(image_store.root(), false)
            {
                eprintln!("asset scope extension failed: {error}");
            }
            // Only an installed desktop entry gives Wayland an icon, so `tauri
            // dev` and un-integrated AppImages fall back to a generic tile.
            // X11 and Windows read the window's own icon instead, which the
            // bundled brand mark can supply at runtime on every build.
            if let Some(icon) = app.default_window_icon().cloned()
                && let Some(window) = app.get_webview_window("main")
                && let Err(error) = window.set_icon(icon)
            {
                eprintln!("window icon could not be applied: {error}");
            }
            // WebKitGTK's default answer to a permission request is denial, so
            // without this handler `getUserMedia` on Linux fails silently and
            // dictation can never reach the microphone. Only audio-only
            // capture is granted; camera or combined requests stay denied.
            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                let granted = window.with_webview(|webview| {
                    use webkit2gtk::{
                        PermissionRequestExt, UserMediaPermissionRequest,
                        UserMediaPermissionRequestExt, WebViewExt, glib::Cast,
                    };
                    webview.inner().connect_permission_request(|_, request| {
                        let Some(media) = request.dynamic_cast_ref::<UserMediaPermissionRequest>()
                        else {
                            return false;
                        };
                        if media.is_for_audio_device() && !media.is_for_video_device() {
                            media.allow();
                            return true;
                        }
                        false
                    });
                });
                if let Err(error) = granted {
                    eprintln!("microphone permission handler unavailable: {error}");
                }
            }
            window::spawn_reveal_failsafe(app.handle());
            let sync = Arc::new(sync::SyncRuntime::with_observers(
                path.clone(),
                {
                    let app_handle = app.handle().clone();
                    let maintenance = Arc::clone(&maintenance);
                    let workspace_events = Arc::clone(&workspace_events);
                    Arc::new(move |changes: &skriuw_sync::RemoteChangeSet| {
                        workspace_events.advance();
                        maintenance.wake_history();
                        if let Err(error) =
                            app_handle.emit(SYNC_WORKSPACE_CHANGED_EVENT, changes.clone())
                        {
                            eprintln!("sync workspace publication failed: {error}");
                        }
                    })
                },
                {
                    let app_handle = app.handle().clone();
                    Arc::new(move || {
                        if let Err(error) = auth::clear_auth_token_blocking() {
                            eprintln!(
                                "expired cloud session credential could not be cleared: {error}"
                            );
                        }
                        if let Err(error) = app_handle.emit(SYNC_SESSION_EXPIRED_EVENT, ()) {
                            eprintln!("sync session expiry publication failed: {error}");
                        }
                    })
                },
            ));
            app.manage(Arc::new(agent_server::AgentServer::start(
                app.handle().clone(),
                &app_data_dir,
            )?));
            let calendars = Arc::new(calendar_accounts::CalendarAccounts::new());
            app.manage(semantic::SemanticIndexer::start(
                Arc::clone(&ollama_runtime),
                Arc::clone(&maintenance),
                &app_data_dir,
            ));
            let image_text = Arc::new(image_text::ImageTextIndexer::new(
                app_data_dir.join("ocr-models"),
            ));
            image_text::spawn_image_text_worker(
                Arc::clone(&image_text),
                Arc::clone(&maintenance),
                Arc::clone(&image_store),
            );
            app.manage(AppState {
                image_text,
                ai: ai::LazyAiCompletion::new(
                    ollama_runtime,
                    Arc::clone(&ai_credentials),
                    Arc::new(ai_history::AiHistoryRecorder::new(&path, now_millis)),
                    Arc::clone(&ai_models),
                ),
                transcription: Arc::new(ai::LazyAiTranscription::new(
                    Arc::clone(&ai_credentials),
                    Arc::clone(&speech_model_store),
                )),
                speech_models: Arc::new(speech_models::SpeechModelManager::new(speech_model_store)),
                ai_credentials,
                ai_models,
                ollama,
                maintenance,
                rotation,
                storage_path: path.clone(),
                history_reader,
                image_store,
                sync: Arc::clone(&sync),
                workspace_events,
                calendars: Arc::clone(&calendars),
            });
            quick_add::setup(app.handle());
            let launch_arguments: Vec<String> = std::env::args_os()
                .filter_map(|argument| argument.into_string().ok())
                .collect();
            if let Some(request) = quick_add::request_from_args(&launch_arguments) {
                quick_add::handle(app.handle(), request);
            }
            {
                let maintenance = Arc::clone(&app.state::<AppState>().maintenance);
                let app_handle = app.handle().clone();
                calendars.start(
                    move || maintenance.runtime().ok(),
                    move || commands::calendar::publish_calendar_change(&app_handle),
                );
            }
            let _ = std::thread::Builder::new()
                .name("skriuw-sync-resume".into())
                .spawn(move || match auth::load_auth_token_blocking() {
                    Ok(Some(token)) => {
                        if let Err(error) = sync.connect(token, sync::default_cloud_base_url()) {
                            eprintln!("background sync resume failed: {error}");
                        }
                    }
                    Ok(None) => {}
                    Err(error) => eprintln!("cloud session credential load failed: {error}"),
                });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates::update_install_method,
            agent_server::agent_server_status,
            agent_server::configure_agent_server,
            agent_server::rotate_agent_server_token,
            agent_server::configure_web_clipper,
            agent_server::rotate_web_clip_token,
            agent_server::attach_agent_bridge,
            agent_server::detach_agent_bridge,
            agent_server::answer_agent_request,
            commands::ai::start_ai_completion,
            commands::ai::cancel_ai_completion,
            commands::ai::ollama_runtime_status,
            commands::ai::start_ollama_runtime,
            commands::ai::stop_ollama_runtime,
            commands::ai::install_ollama_runtime,
            commands::ai::list_ollama_models,
            commands::ai::pull_ollama_model,
            commands::ai::cancel_ollama_operation,
            commands::ai::delete_ollama_model,
            commands::ai::remote_ai_providers,
            commands::ai::credential_vault_state,
            commands::ai::remote_ai_catalogue,
            commands::ai::remote_ai_models,
            commands::ai::refresh_remote_ai_models,
            commands::ai::refresh_remote_ai_sources,
            commands::ai::save_remote_ai_key,
            commands::ai::remove_remote_ai_key,
            commands::ai::accept_remote_ai_disclosure,
            commands::ai::revoke_remote_ai_provider,
            commands::ai::verify_remote_ai_key,
            commands::ai::ai_transcription_catalogue,
            commands::ai::stage_transcription_audio,
            commands::ai::transcribe_staged_audio,
            commands::ai::installed_speech_models,
            commands::ai::install_speech_model,
            commands::ai::cancel_speech_model_install,
            commands::ai::delete_speech_model,
            commands::ai::ai_run_history,
            commands::ai::ai_history_settings,
            commands::ai::set_ai_history_settings,
            commands::ai::clear_ai_run_history,
            auth::load_auth_token,
            auth::store_auth_token,
            auth::clear_auth_token,
            commands::links::open_link_window,
            commands::workspace::bootstrap_workspace,
            commands::workspace::bootstrap_workspace_at_epoch,
            commands::workspace::workspace_event_epoch,
            commands::workspace::load_sidebar_expansion,
            commands::workspace::save_sidebar_expansion,
            commands::workspace::load_pane_layout,
            commands::workspace::save_pane_layout,
            commands::workspace::apply_workspace_operations,
            commands::workspace::close_workspace_window,
            window::reveal_main_window_command,
            commands::workspace::search_workspace,
            commands::workspace::search_index_status,
            commands::workspace::rebuild_search_index,
            commands::workspace::read_workspace_delta,
            commands::workspace::read_calendar_range,
            commands::workspace::read_calendar_event,
            commands::calendar::google_calendar_connections,
            commands::calendar::google_calendar_connect,
            commands::calendar::caldav_calendar_connect,
            commands::calendar::ics_calendar_connect,
            commands::calendar::google_calendar_disconnect,
            commands::calendar::google_calendar_sync,
            commands::calendar::google_calendar_write,
            commands::calendar::read_calendar_file,
            commands::calendar::write_calendar_file,
            commands::calendar::plan_calendar_split,
            commands::calendar::google_calendar_event,
            commands::lock::note_lock_state,
            commands::lock::configure_note_lock,
            commands::lock::unlock_note_lock,
            commands::lock::recover_note_lock,
            commands::lock::change_note_lock_secret,
            commands::lock::relock_note_lock,
            commands::lock::read_locked_documents,
            commands::lock::remove_note_lock,
            commands::history::read_history_version,
            commands::maintenance::export_workspace_archive,
            commands::maintenance::import_workspace_archive,
            commands::maintenance::create_workspace_backup,
            commands::maintenance::list_workspace_recovery,
            commands::maintenance::restore_workspace_backup,
            commands::maintenance::cancel_workspace_maintenance,
            commands::maintenance::workspace_maintenance_status,
            commands::maintenance::workspace_storage_path,
            commands::maintenance::reveal_workspace_storage,
            commands::maintenance::reveal_workspace_images,
            commands::maintenance::relocate_workspace_storage,
            commands::maintenance::clear_all_data,
            commands::image_text::image_text_status,
            commands::image_text::set_image_text_search,
            commands::transfer::export_markdown_tree,
            commands::transfer::export_static_site,
            commands::transfer::read_markdown_tree,
            commands::transfer::prepare_import_source,
            commands::transfer::prepare_import_sources,
            commands::transfer::cleanup_import_source,
            commands::pickers::pick_directory,
            commands::pickers::pick_import_file,
            commands::pickers::pick_import_files,
            commands::pickers::save_text_file,
            commands::pickers::save_media_copy,
            commands::pickers::save_binary_file,
            commands::media::store_note_image,
            commands::media::note_media_path,
            commands::media::read_note_image_blob,
            commands::media::import_markdown_image,
            commands::media::download_remote_media,
            commands::media::list_media_blobs,
            commands::media::delete_media_blob,
            commands::media::reveal_media_blob,
            commands::media::sweep_unused_media_blobs,
            commands::sync::workspace_sync_status,
            commands::sync::connect_workspace_sync,
            commands::sync::disconnect_workspace_sync,
            commands::sync::retry_workspace_sync,
            commands::sync::refresh_workspace_sync,
            commands::sync::list_blocked_sync_operations,
            commands::sync::read_sync_capability,
            commands::sync::accept_older_device_pause,
            commands::sync::retry_blocked_sync_operation,
            commands::sync::discard_blocked_sync_operation,
            commands::sync::workspace_encryption_state,
            commands::sync::enable_workspace_encryption,
            commands::sync::unlock_workspace_encryption,
            commands::sync::set_workspace_sync_online,
            commands::sync::set_workspace_sync_visibility,
            commands::sync::adopt_workspace_slot,
            commands::sync::leave_account_workspace,
            commands::sync::active_workspace_slot,
            opened_files::take_opened_files,
            quick_add::quick_add_shortcut_status,
            quick_add::configure_quick_add_shortcut,
            quick_add::take_quick_add_tasks,
            quick_add::submit_quick_add_task,
            quick_add::close_quick_add_window,
            semantic::semantic_search_status,
            semantic::configure_semantic_search,
            semantic::rebuild_semantic_index,
            semantic::semantic_search
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event
                && window.label() == "main"
                && let Some(capture) = window
                    .app_handle()
                    .get_webview_window(quick_add::QUICK_ADD_WINDOW)
                && let Err(error) = capture.close()
            {
                eprintln!("quick add window close failed: {error}");
            }
            if let tauri::WindowEvent::Focused(true) = event
                && let Some(state) = window.app_handle().try_state::<AppState>()
            {
                state.sync.notify_focus();
            }
        })
        .build(tauri::generate_context!())
        .expect("skriuw app must build")
        .run(|app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let RunEvent::Opened { urls } = &event {
                opened_files::enqueue(app, opened_files::openable_paths_from_urls(urls));
            }
            if let RunEvent::Exit = event
                && let Some(state) = app.try_state::<AppState>()
            {
                if let Some(server) = app.try_state::<Arc<agent_server::AgentServer>>() {
                    server.shutdown();
                }
                state.ai.shutdown();
                state.ollama.shutdown();
                state.sync.shutdown_within(Duration::from_secs(5));
                state.rotation.shutdown();
                state.maintenance.shutdown();
            }
        });
}

fn focus_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    for result in [window.unminimize(), window.show(), window.set_focus()] {
        if let Err(error) = result {
            eprintln!("focusing the running instance failed: {error}");
        }
    }
}
