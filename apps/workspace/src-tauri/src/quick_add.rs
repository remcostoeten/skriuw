//! Quick task capture from a system wide shortcut or the command line. The
//! task itself is created by the main window's renderer, which stays the only
//! writer, so capturing never focuses or raises that window.

use std::{fs, path::PathBuf, sync::Mutex, thread};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    plugin::TauriPlugin,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub(crate) const QUICK_ADD_WINDOW: &str = "quick-add";
const QUICK_ADD_EVENT: &str = "quick-add-task";
const CLI_FLAG: &str = "--quick-add";
const CONFIG_FILE: &str = "quick-add.json";
const DEFAULT_ACCELERATOR: &str = "CommandOrControl+Alt+T";
const MAX_ACCELERATOR_BYTES: usize = 64;
const MAX_TITLE_BYTES: usize = 512;

/// Titles captured before the renderer was ready, or since it last asked.
#[derive(Default)]
pub(crate) struct QuickAdds(Mutex<Vec<String>>);

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum QuickAddRequest {
    Window,
    Task(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct QuickAddConfig {
    enabled: bool,
    accelerator: String,
}

impl Default for QuickAddConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            accelerator: DEFAULT_ACCELERATOR.into(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QuickAddStatus {
    enabled: bool,
    accelerator: String,
    /// False when this session cannot register a system wide shortcut at all.
    available: bool,
    problem: Option<String>,
    command: String,
}

struct ShortcutRegistry {
    unavailable: Option<String>,
    problem: Mutex<Option<String>>,
}

/// Reads `--quick-add`, `--quick-add "title"` and `--quick-add=title`.
pub(crate) fn request_from_args(args: &[String]) -> Option<QuickAddRequest> {
    let position = args.iter().position(|argument| {
        argument == CLI_FLAG
            || argument
                .strip_prefix(CLI_FLAG)
                .is_some_and(|rest| rest.starts_with('='))
    })?;
    let inline = args[position]
        .strip_prefix(CLI_FLAG)
        .and_then(|rest| rest.strip_prefix('='));
    let title = match inline {
        Some(title) => title.trim().to_owned(),
        None => args[position + 1..]
            .iter()
            .take_while(|argument| !argument.starts_with("--"))
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join(" ")
            .trim()
            .to_owned(),
    };
    Some(if title.is_empty() {
        QuickAddRequest::Window
    } else {
        QuickAddRequest::Task(title)
    })
}

pub(crate) fn handle(app: &AppHandle, request: QuickAddRequest) {
    match request {
        QuickAddRequest::Window => open_window(app),
        QuickAddRequest::Task(title) => queue(app, title),
    }
}

fn queue(app: &AppHandle, title: String) {
    let Some(pending) = app.try_state::<QuickAdds>() else {
        return;
    };
    match pending.0.lock() {
        Ok(mut titles) => titles.push(title),
        Err(error) => eprintln!("quick add queue is unavailable: {error}"),
    }
    if let Err(error) = app.emit(QUICK_ADD_EVENT, ()) {
        eprintln!("quick add publication failed: {error}");
    }
}

fn open_window(app: &AppHandle) {
    let app = app.clone();
    // Building a window inside an event handler deadlocks on Windows.
    thread::spawn(move || {
        if let Some(window) = app.get_webview_window(QUICK_ADD_WINDOW) {
            if let Err(error) = window.set_focus() {
                eprintln!("quick add window focus failed: {error}");
            }
            return;
        }
        let built = WebviewWindowBuilder::new(
            &app,
            QUICK_ADD_WINDOW,
            WebviewUrl::App("quick-add.html".into()),
        )
        .title("Quick add task")
        .inner_size(520.0, 120.0)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .focused(true)
        .build();
        if let Err(error) = built {
            eprintln!("quick add window could not open: {error}");
        }
    });
}

fn plugin() -> TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::<tauri::Wry>::new()
        .with_handler(|app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                open_window(app);
            }
        })
        .build()
}

fn wayland_reason() -> Option<String> {
    let wayland = cfg!(target_os = "linux")
        && (std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").is_ok_and(|value| value == "wayland"));
    wayland.then(|| {
        "Wayland does not let apps register a system wide shortcut. Add a custom shortcut in \
         your desktop settings that runs the command below."
            .to_owned()
    })
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join(CONFIG_FILE))
        .map_err(|error| error.to_string())
}

fn read_config(app: &AppHandle) -> QuickAddConfig {
    config_path(app)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_config(app: &AppHandle, config: &QuickAddConfig) -> Result<(), String> {
    let path = config_path(app)?;
    if let Some(directory) = path.parent() {
        fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_string(config).map_err(|error| error.to_string())?;
    fs::write(path, text).map_err(|error| error.to_string())
}

fn register(app: &AppHandle, config: &QuickAddConfig) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    shortcuts
        .unregister_all()
        .map_err(|error| error.to_string())?;
    if !config.enabled {
        return Ok(());
    }
    shortcuts
        .register(config.accelerator.as_str())
        .map_err(|error| format!("{} could not be registered: {error}", config.accelerator))
}

/// Loads the plugin and registers the stored shortcut. A session that refuses
/// either keeps running and reports why in Settings.
pub(crate) fn setup(app: &AppHandle) {
    let unavailable = wayland_reason().or_else(|| {
        app.plugin(plugin())
            .err()
            .map(|error| format!("This system refused global shortcuts: {error}"))
    });
    let problem = if unavailable.is_none() {
        register(app, &read_config(app)).err()
    } else {
        None
    };
    app.manage(ShortcutRegistry {
        unavailable,
        problem: Mutex::new(problem),
    });
}

fn command_line() -> String {
    let executable = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .or_else(|| std::env::current_exe().ok())
        .map_or_else(|| "skriuw".to_owned(), |path| path.display().to_string());
    if executable.contains(' ') {
        format!("\"{executable}\" {CLI_FLAG}")
    } else {
        format!("{executable} {CLI_FLAG}")
    }
}

fn status(app: &AppHandle) -> QuickAddStatus {
    let config = read_config(app);
    let registry = app.try_state::<ShortcutRegistry>();
    let unavailable = registry
        .as_ref()
        .and_then(|registry| registry.unavailable.clone());
    let problem = registry
        .as_ref()
        .and_then(|registry| registry.problem.lock().ok().and_then(|value| value.clone()));
    QuickAddStatus {
        enabled: config.enabled,
        accelerator: config.accelerator,
        available: unavailable.is_none(),
        problem: unavailable.or(problem),
        command: command_line(),
    }
}

#[tauri::command]
pub(crate) async fn quick_add_shortcut_status(app: AppHandle) -> QuickAddStatus {
    status(&app)
}

#[tauri::command]
pub(crate) async fn configure_quick_add_shortcut(
    app: AppHandle,
    enabled: bool,
    accelerator: String,
) -> Result<QuickAddStatus, String> {
    let accelerator = accelerator.trim().to_owned();
    if accelerator.is_empty() || accelerator.len() > MAX_ACCELERATOR_BYTES {
        return Err("Enter a key combination such as CommandOrControl+Alt+T.".into());
    }
    let config = QuickAddConfig {
        enabled,
        accelerator,
    };
    write_config(&app, &config)?;
    if let Some(registry) = app.try_state::<ShortcutRegistry>()
        && registry.unavailable.is_none()
    {
        let outcome = register(&app, &config).err();
        if let Ok(mut problem) = registry.problem.lock() {
            *problem = outcome;
        }
    }
    Ok(status(&app))
}

#[tauri::command]
pub(crate) fn take_quick_add_tasks(pending: tauri::State<'_, QuickAdds>) -> Vec<String> {
    pending
        .0
        .lock()
        .map(|mut titles| std::mem::take(&mut *titles))
        .unwrap_or_default()
}

fn require_quick_add_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == QUICK_ADD_WINDOW {
        Ok(())
    } else {
        Err("only the quick add window may do this".into())
    }
}

#[tauri::command]
pub(crate) fn submit_quick_add_task(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
) -> Result<(), String> {
    require_quick_add_window(&window)?;
    let title = title.trim();
    if title.is_empty() || title.len() > MAX_TITLE_BYTES {
        return Err("A task needs between 1 and 512 bytes of text.".into());
    }
    queue(&app, title.to_owned());
    window.close().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn close_quick_add_window(window: WebviewWindow) -> Result<(), String> {
    require_quick_add_window(&window)?;
    window.close().map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::{QuickAddRequest, request_from_args};

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_owned()).collect()
    }

    #[test]
    fn reads_the_quick_add_flag_with_and_without_a_title() {
        assert_eq!(request_from_args(&args(&["skriuw"])), None);
        assert_eq!(
            request_from_args(&args(&["skriuw", "--quick-addition"])),
            None
        );
        assert_eq!(
            request_from_args(&args(&["skriuw", "--quick-add"])),
            Some(QuickAddRequest::Window)
        );
        assert_eq!(
            request_from_args(&args(&["skriuw", "--quick-add", "Buy", "milk"])),
            Some(QuickAddRequest::Task("Buy milk".into()))
        );
        assert_eq!(
            request_from_args(&args(&["skriuw", "--quick-add=Call Sam", "--other"])),
            Some(QuickAddRequest::Task("Call Sam".into()))
        );
    }
}
