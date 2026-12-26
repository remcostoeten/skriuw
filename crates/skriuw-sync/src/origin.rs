//! Which cloud origins and session credentials a runtime trusts.
//!
//! Every runtime that holds a bearer credential re-checks the origin it is
//! told to send it to, so a compromised renderer or JavaScript message cannot
//! point the credential at an arbitrary host. The pinned hosts are shared; each
//! platform only names the development hosts its builds may reach.

use thiserror::Error;

/// Longest session credential any runtime accepts.
pub const MAX_SESSION_TOKEN_BYTES: usize = 4_096;
/// Longest cloud base URL any runtime accepts.
pub const MAX_CLOUD_BASE_URL_BYTES: usize = 2_048;

/// The production and preview Workers in `apps/sync/wrangler.jsonc`.
const HOSTED_CLOUD_HOSTS: [&str; 2] = [
    "skriuw-v2-cloud.remcostoeten.workers.dev",
    "skriuw-v2-cloud-preview.remcostoeten.workers.dev",
];

// A self-hosted or preview build names its own Worker when it is compiled.
const BUILD_CLOUD_URLS: [Option<&str>; 2] = [
    option_env!("VITE_SKRIUW_CLOUD_URL"),
    option_env!("EXPO_PUBLIC_SKRIUW_CLOUD_URL"),
];

/// Development origins a build may send the credential to over plain HTTP, in
/// addition to the `https` hosts every build trusts. Release builds pass
/// [`CloudOriginPolicy::RELEASE`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CloudOriginPolicy {
    pub development_origins: &'static [&'static str],
}

impl CloudOriginPolicy {
    pub const RELEASE: Self = Self {
        development_origins: &[],
    };
    pub const LOCALHOST: Self = Self {
        development_origins: &["http://localhost"],
    };
    /// `10.0.2.2` is the Android emulator's route to the host machine.
    pub const MOBILE_DEVELOPMENT: Self = Self {
        development_origins: &["http://localhost", "http://127.0.0.1", "http://10.0.2.2"],
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Error)]
#[error("the cloud sync URL is not trusted")]
pub struct UntrustedCloudOrigin;

/// A cloud base URL a runtime may send the bearer credential to. Only
/// [`trusted_cloud_base_url`] and the explicit developer override produce one,
/// so holding one proves the check ran.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustedCloudOrigin(String);

impl TrustedCloudOrigin {
    /// Trusts `base_url` without checking it. Only for an origin a developer
    /// configured in a debug build, never for one a shell message named.
    #[must_use]
    pub fn developer_override(base_url: String) -> Self {
        Self(base_url)
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Returns the normalized origin when `base_url` is one this policy trusts
/// with the bearer credential: `https` on a hosted Skriuw Worker or on the
/// Worker this build was compiled for, or one of the policy's development
/// origins.
pub fn trusted_cloud_base_url(
    base_url: &str,
    policy: CloudOriginPolicy,
) -> Result<TrustedCloudOrigin, UntrustedCloudOrigin> {
    trusted_among(base_url, policy, &BUILD_CLOUD_URLS)
}

fn trusted_among(
    base_url: &str,
    policy: CloudOriginPolicy,
    build_urls: &[Option<&str>],
) -> Result<TrustedCloudOrigin, UntrustedCloudOrigin> {
    let trimmed = base_url.trim().trim_end_matches('/');
    let trusted = trimmed.len() <= MAX_CLOUD_BASE_URL_BYTES
        && !trimmed.contains(['?', '#', '@', ' '])
        && (is_trusted_https_origin(trimmed, build_urls)
            || is_development_origin(trimmed, policy.development_origins));
    if trusted {
        Ok(TrustedCloudOrigin(trimmed.to_string()))
    } else {
        Err(UntrustedCloudOrigin)
    }
}

/// A credential is non-blank, bounded and free of control characters, so it
/// can travel as a header without being reinterpreted.
#[must_use]
pub fn is_well_formed_session_token(token: &str) -> bool {
    !token.trim().is_empty()
        && token.len() <= MAX_SESSION_TOKEN_BYTES
        && !token.chars().any(char::is_control)
}

fn is_trusted_https_origin(base_url: &str, build_urls: &[Option<&str>]) -> bool {
    let Some(authority) = https_authority(base_url) else {
        return false;
    };
    HOSTED_CLOUD_HOSTS.contains(&authority)
        || build_urls
            .iter()
            .flatten()
            .filter_map(|url| https_authority(url.trim()))
            .any(|configured| configured == authority)
}

/// The host and optional port of an `https` URL.
fn https_authority(url: &str) -> Option<&str> {
    url.strip_prefix("https://")?
        .split(['/', '?', '#'])
        .next()
        .filter(|authority| !authority.is_empty() && !authority.contains('@'))
}

fn is_development_origin(base_url: &str, origins: &[&str]) -> bool {
    origins.iter().any(|origin| {
        base_url
            .strip_prefix(origin)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(':') || rest.starts_with('/'))
    })
}

#[cfg(test)]
mod tests {
    use super::{
        CloudOriginPolicy, is_well_formed_session_token, trusted_among, trusted_cloud_base_url,
    };

    const PRODUCTION: &str = "https://skriuw-v2-cloud.remcostoeten.workers.dev";

    fn trusted(url: &str, policy: CloudOriginPolicy) -> bool {
        trusted_among(url, policy, &[]).is_ok()
    }

    fn trusted_by_build(url: &str, configured: &str) -> bool {
        trusted_among(url, CloudOriginPolicy::RELEASE, &[Some(configured)]).is_ok()
    }

    #[test]
    fn only_the_hosted_workers_are_trusted_in_release() {
        let release = CloudOriginPolicy::RELEASE;
        assert!(trusted(PRODUCTION, release));
        assert!(trusted(
            "https://skriuw-v2-cloud-preview.remcostoeten.workers.dev",
            release
        ));
        assert!(!trusted("https://other.remcostoeten.workers.dev", release));
        assert!(!trusted("https://anyone.workers.dev", release));
        assert!(!trusted("https://sync.skriuw.app", release));
        assert!(!trusted("https://evil.example", release));
        assert!(!trusted(
            "https://skriuw-v2-cloud.remcostoeten.workers.dev.evil.example",
            release
        ));
        assert!(!trusted(
            "http://skriuw-v2-cloud.remcostoeten.workers.dev",
            release
        ));
        assert!(!trusted(
            "https://skriuw-v2-cloud.remcostoeten.workers.dev?x=1",
            release
        ));
        assert!(!trusted(
            "https://user@skriuw-v2-cloud.remcostoeten.workers.dev",
            release
        ));
        assert!(!trusted("http://localhost:8787", release));
    }

    #[test]
    fn a_build_trusts_the_worker_it_was_compiled_for() {
        let own = "https://sync.example.net";
        assert!(trusted_by_build("https://sync.example.net", own));
        assert!(trusted_by_build(
            "https://sync.example.net",
            "https://sync.example.net/"
        ));
        assert!(trusted_by_build(PRODUCTION, own));
        assert!(!trusted_by_build("https://other.example.net", own));
        assert!(!trusted_by_build(
            "https://sync.example.net.evil.example",
            own
        ));
        assert!(!trusted_by_build("https://sync.example.net:8443", own));
        assert!(!trusted_by_build("http://sync.example.net", own));
        assert!(!trusted_by_build(
            "http://sync.example.net",
            "http://sync.example.net"
        ));
    }

    #[test]
    fn development_origins_are_matched_as_whole_hosts() {
        let local = CloudOriginPolicy::LOCALHOST;
        assert!(trusted("http://localhost", local));
        assert!(trusted("http://localhost:8787", local));
        assert!(!trusted("http://localhost.evil.example", local));
        assert!(!trusted("http://10.0.2.2:8787", local));

        let mobile = CloudOriginPolicy::MOBILE_DEVELOPMENT;
        assert!(trusted("http://10.0.2.2:8787", mobile));
        assert!(trusted("http://127.0.0.1:8787", mobile));
        assert!(!trusted("http://10.0.2.20:8787", mobile));
    }

    #[test]
    fn a_trusted_origin_is_normalized() {
        assert_eq!(
            trusted_cloud_base_url(&format!(" {PRODUCTION}/ "), CloudOriginPolicy::RELEASE)
                .expect("trusted")
                .as_str(),
            PRODUCTION,
        );
    }

    #[test]
    fn a_malformed_credential_is_refused() {
        assert!(!is_well_formed_session_token(""));
        assert!(!is_well_formed_session_token("   "));
        assert!(!is_well_formed_session_token("with\nnewline"));
        assert!(!is_well_formed_session_token(&"a".repeat(4_097)));
        assert!(is_well_formed_session_token("token"));
    }
}
