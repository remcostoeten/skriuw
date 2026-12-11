use std::sync::OnceLock;

use serde::Serialize;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UpdateInstallMethod {
    InApp,
    PackageManager,
}

/// Whether the in-app updater may replace this install. A binary without a
/// bundle marker (the released .deb, repackaged by AUR) falls back to the
/// AppImage path and fails to overwrite a root-owned file.
#[tauri::command]
pub async fn update_install_method() -> UpdateInstallMethod {
    static METHOD: OnceLock<UpdateInstallMethod> = OnceLock::new();
    if let Some(method) = METHOD.get() {
        return *method;
    }
    let method = tauri::async_runtime::spawn_blocking(detect_install_method)
        .await
        .unwrap_or(UpdateInstallMethod::InApp);
    *METHOD.get_or_init(|| method)
}

#[cfg(target_os = "linux")]
fn detect_install_method() -> UpdateInstallMethod {
    use std::process::{Command, Stdio};
    let exe = tauri::utils::platform::current_exe().ok();
    install_method_for(
        std::env::var_os("APPIMAGE").map(|path| directory_is_writable(std::path::Path::new(&path))),
        tauri::utils::platform::bundle_type(),
        |tool, flag| {
            exe.as_ref().is_some_and(|exe| {
                Command::new(tool)
                    .arg(flag)
                    .arg(exe)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .is_ok_and(|status| status.success())
            })
        },
    )
}

#[cfg(target_os = "linux")]
fn directory_is_writable(file: &std::path::Path) -> bool {
    let Some(directory) = file.parent() else {
        return false;
    };
    let probe = directory.join(format!(".skriuw-update-probe-{}", std::process::id()));
    let created = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .is_ok();
    if created {
        let _ = std::fs::remove_file(&probe);
    }
    created
}

#[cfg(not(target_os = "linux"))]
fn detect_install_method() -> UpdateInstallMethod {
    UpdateInstallMethod::InApp
}

#[cfg(any(target_os = "linux", test))]
fn install_method_for(
    appimage_writable: Option<bool>,
    bundle: Option<tauri::utils::config::BundleType>,
    owns_executable: impl Fn(&str, &str) -> bool,
) -> UpdateInstallMethod {
    use tauri::utils::config::BundleType;
    if let Some(writable) = appimage_writable {
        return if writable {
            UpdateInstallMethod::InApp
        } else {
            UpdateInstallMethod::PackageManager
        };
    }
    let owned = match bundle {
        Some(BundleType::Deb) => owns_executable("dpkg-query", "-S"),
        Some(BundleType::Rpm) => owns_executable("rpm", "-qf"),
        _ => false,
    };
    if owned {
        UpdateInstallMethod::InApp
    } else {
        UpdateInstallMethod::PackageManager
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::utils::config::BundleType;

    #[test]
    fn writable_appimage_updates_in_app() {
        assert_eq!(
            install_method_for(Some(true), None, |_, _| false),
            UpdateInstallMethod::InApp
        );
    }

    #[test]
    fn appimage_in_a_root_owned_directory_cannot_update_itself() {
        assert_eq!(
            install_method_for(Some(false), None, |_, _| true),
            UpdateInstallMethod::PackageManager
        );
    }

    #[test]
    fn deb_owned_by_dpkg_updates_in_app() {
        assert_eq!(
            install_method_for(None, Some(BundleType::Deb), |tool, _| tool == "dpkg-query"),
            UpdateInstallMethod::InApp
        );
    }

    #[test]
    fn repackaged_deb_defers_to_package_manager() {
        assert_eq!(
            install_method_for(None, Some(BundleType::Deb), |_, _| false),
            UpdateInstallMethod::PackageManager
        );
    }

    #[test]
    fn unknown_bundle_defers_to_package_manager() {
        assert_eq!(
            install_method_for(None, None, |_, _| true),
            UpdateInstallMethod::PackageManager
        );
    }
}
