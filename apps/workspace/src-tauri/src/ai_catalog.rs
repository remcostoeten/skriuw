//! The model catalog the cloud serves, kept beside the fetched listings so new
//! models and prices arrive without a release. The shipped catalog remains the
//! offline and first-run fallback, and a stored document that does not validate
//! is treated as absent.

use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use reqwest::{StatusCode, blocking::Client, header, redirect::Policy};
use serde::{Deserialize, Serialize};
use skriuw_ai_remote::remote_ai_catalog;
use skriuw_domain::{RemoteAiCatalog, RemoteAiCatalogError};

const CATALOG_FILE: &str = "ai-catalog.json";
const CATALOG_ROUTE: &str = "/catalog/ai/v1";
const MAX_CATALOG_BYTES: u64 = 1024 * 1024;
const FETCH_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct StoredCatalog {
    etag: Option<String>,
    checked_at_ms: i64,
    catalog: RemoteAiCatalog,
}

pub(crate) struct ServedCatalog {
    path: PathBuf,
    stored: Mutex<Option<Option<StoredCatalog>>>,
}

impl ServedCatalog {
    pub(crate) fn new(app_data_dir: &Path) -> Self {
        Self {
            path: app_data_dir.join(CATALOG_FILE),
            stored: Mutex::new(None),
        }
    }

    pub(crate) fn effective(&self) -> Result<RemoteAiCatalog, RemoteAiCatalogError> {
        let shipped = remote_ai_catalog()?;
        Ok(match self.stored() {
            Some(stored) => shipped.overlaid(&stored.catalog),
            None => shipped,
        })
    }

    pub(crate) fn checked_at_ms(&self) -> Option<i64> {
        self.stored().map(|stored| stored.checked_at_ms)
    }

    pub(crate) fn refresh(&self, base_url: &str, now_ms: i64) -> Result<(), String> {
        let client = Client::builder()
            .timeout(FETCH_TIMEOUT)
            .redirect(Policy::none())
            .user_agent(skriuw_ai_remote::USER_AGENT)
            .build()
            .map_err(|_| "the model catalog client could not start".to_owned())?;
        let url = format!("{}{CATALOG_ROUTE}", base_url.trim_end_matches('/'));
        let mut request = client.get(url);
        if let Some(etag) = self.stored().and_then(|stored| stored.etag) {
            request = request.header(header::IF_NONE_MATCH, etag);
        }
        let response = request
            .send()
            .map_err(|_| "the model catalog could not be reached".to_owned())?;
        let status = response.status();
        let etag = response
            .headers()
            .get(header::ETAG)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let mut body = Vec::new();
        response
            .take(MAX_CATALOG_BYTES + 1)
            .read_to_end(&mut body)
            .map_err(|_| "the model catalog download was interrupted".to_owned())?;
        self.accept(status, etag, &body, now_ms)
    }

    fn accept(
        &self,
        status: StatusCode,
        etag: Option<String>,
        body: &[u8],
        now_ms: i64,
    ) -> Result<(), String> {
        if status == StatusCode::NOT_MODIFIED {
            let Some(mut stored) = self.stored() else {
                return Err("the model catalog answered without a stored copy".to_owned());
            };
            stored.checked_at_ms = now_ms;
            return self.save(stored);
        }
        if status != StatusCode::OK {
            return Err(format!("the model catalog answered {}", status.as_u16()));
        }
        if u64::try_from(body.len()).unwrap_or(u64::MAX) > MAX_CATALOG_BYTES {
            return Err("the model catalog is too large".to_owned());
        }
        let catalog: RemoteAiCatalog = serde_json::from_slice(body)
            .map_err(|_| "the model catalog is not readable".to_owned())?;
        catalog.validate().map_err(|error| error.to_string())?;
        self.save(StoredCatalog {
            etag,
            checked_at_ms: now_ms,
            catalog,
        })
    }

    fn stored(&self) -> Option<StoredCatalog> {
        lock(&self.stored)
            .get_or_insert_with(|| read_stored(&self.path))
            .clone()
    }

    fn save(&self, stored: StoredCatalog) -> Result<(), String> {
        let failed = || "the model catalog could not be saved on this device".to_owned();
        let serialized = serde_json::to_vec(&stored).map_err(|_| failed())?;
        let mut guard = lock(&self.stored);
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|_| failed())?;
        }
        let pending = self.path.with_extension("json.pending");
        fs::write(&pending, serialized).map_err(|_| failed())?;
        fs::rename(&pending, &self.path).map_err(|_| failed())?;
        *guard = Some(Some(stored));
        Ok(())
    }
}

fn read_stored(path: &Path) -> Option<StoredCatalog> {
    let raw = fs::read(path).ok()?;
    serde_json::from_slice::<StoredCatalog>(&raw)
        .ok()
        .filter(|stored| stored.catalog.validate().is_ok())
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(test)]
mod tests {
    use reqwest::StatusCode;
    use tempfile::tempdir;

    use super::ServedCatalog;

    const BODY: &[u8] = br#"{"version":9,"pricingAsOf":"2026-12-26","models":[{"providerId":"groq","modelId":"served-model","label":"Served","contextWindowTokens":1000,"inputPriceMicrosPerMtok":1,"outputPriceMicrosPerMtok":2}]}"#;

    fn has_served_model(catalog: &ServedCatalog) -> bool {
        catalog
            .effective()
            .expect("catalog")
            .models
            .iter()
            .any(|model| model.model_id == "served-model")
    }

    #[test]
    fn a_served_catalog_survives_a_reopen_and_keeps_shipped_models() {
        let directory = tempdir().expect("tempdir");
        let catalog = ServedCatalog::new(directory.path());
        catalog
            .accept(StatusCode::OK, Some("\"a\"".to_owned()), BODY, 5)
            .expect("accept");

        let reopened = ServedCatalog::new(directory.path());

        assert!(has_served_model(&reopened));
        assert!(reopened.effective().expect("catalog").models.len() > 1);
        assert_eq!(reopened.checked_at_ms(), Some(5));
        reopened
            .accept(StatusCode::NOT_MODIFIED, None, b"", 8)
            .expect("unchanged");
        assert_eq!(reopened.checked_at_ms(), Some(8));
    }

    #[test]
    fn an_unusable_payload_keeps_the_last_good_catalog() {
        let directory = tempdir().expect("tempdir");
        let catalog = ServedCatalog::new(directory.path());
        catalog
            .accept(StatusCode::OK, None, BODY, 5)
            .expect("accept");

        assert!(catalog.accept(StatusCode::OK, None, b"{}", 6).is_err());
        assert!(
            catalog
                .accept(StatusCode::INTERNAL_SERVER_ERROR, None, b"", 7)
                .is_err()
        );
        assert!(has_served_model(&catalog));
    }

    #[test]
    fn a_corrupt_stored_catalog_is_treated_as_absent() {
        let directory = tempdir().expect("tempdir");
        std::fs::write(directory.path().join("ai-catalog.json"), "{ not json").expect("write");
        let catalog = ServedCatalog::new(directory.path());

        assert_eq!(catalog.checked_at_ms(), None);
        assert!(!catalog.effective().expect("shipped").models.is_empty());
    }
}
