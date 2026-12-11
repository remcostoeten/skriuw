use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    time::{Duration, Instant},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use sha2::{Digest, Sha256};

const WAIT: Duration = Duration::from_secs(300);

/// Where one provider signs in, and the client this build uses there.
#[derive(Debug, Clone)]
pub(crate) struct ClientConfig {
    pub name: &'static str,
    pub id: String,
    pub secret: Option<String>,
    pub auth_url: &'static str,
    pub token_url: &'static str,
    pub scopes: &'static str,
    pub redirect_host: &'static str,
    pub extra: &'static [(&'static str, &'static str)],
}

impl ClientConfig {
    fn google(id: String, secret: String) -> Self {
        Self {
            name: "Google",
            id,
            secret: Some(secret),
            auth_url: "https://accounts.google.com/o/oauth2/v2/auth",
            token_url: "https://oauth2.googleapis.com/token",
            scopes: "openid email https://www.googleapis.com/auth/calendar",
            redirect_host: "127.0.0.1",
            extra: &[("access_type", "offline"), ("prompt", "consent")],
        }
    }

    fn microsoft(id: String) -> Self {
        Self {
            name: "Microsoft",
            id,
            secret: None,
            auth_url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
            token_url: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            scopes: "openid email profile offline_access Calendars.ReadWrite",
            redirect_host: "localhost",
            extra: &[("prompt", "select_account")],
        }
    }

    /// The form of a refresh: Microsoft wants the scopes again, Google its
    /// client secret.
    pub(crate) fn refresh_form(&self, refresh: &str) -> String {
        let mut pairs = vec![
            ("client_id", self.id.as_str()),
            ("refresh_token", refresh),
            ("grant_type", "refresh_token"),
        ];
        if let Some(secret) = &self.secret {
            pairs.push(("client_secret", secret));
        } else {
            pairs.push(("scope", self.scopes));
        }
        form(&pairs)
    }
}

#[derive(Debug, Deserialize)]
struct InstalledFile {
    installed: InstalledClient,
}

#[derive(Debug, Deserialize)]
struct InstalledClient {
    client_id: String,
    client_secret: String,
}

#[derive(Debug, Deserialize)]
pub(crate) struct TokenResponse {
    pub access_token: String,
    pub expires_in: Option<u64>,
    pub refresh_token: Option<String>,
    pub id_token: Option<String>,
}

pub(crate) struct Authorized {
    pub tokens: TokenResponse,
    pub email: String,
}

fn read_client_file(path: &std::path::Path) -> Option<ClientConfig> {
    let text = std::fs::read_to_string(path).ok()?;
    let file: InstalledFile = serde_json::from_str(&text).ok()?;
    Some(ClientConfig::google(
        file.installed.client_id,
        file.installed.client_secret,
    ))
}

/// The desktop OAuth client: built in by the release, set in the
/// environment, or in debug builds read from the developer's secrets folder.
pub(crate) fn client_config() -> Result<ClientConfig, String> {
    if let (Some(id), Some(secret)) = (
        option_env!("SKRIUW_GOOGLE_CLIENT_ID"),
        option_env!("SKRIUW_GOOGLE_CLIENT_SECRET"),
    ) {
        return Ok(ClientConfig::google(id.into(), secret.into()));
    }
    if let (Ok(id), Ok(secret)) = (
        std::env::var("SKRIUW_GOOGLE_CLIENT_ID"),
        std::env::var("SKRIUW_GOOGLE_CLIENT_SECRET"),
    ) {
        return Ok(ClientConfig::google(id, secret));
    }
    if let Some(config) = std::env::var_os("SKRIUW_GOOGLE_CLIENT_FILE")
        .and_then(|path| read_client_file(std::path::Path::new(&path)))
    {
        return Ok(config);
    }
    if cfg!(debug_assertions)
        && let Some(config) = std::env::var_os("HOME").and_then(|home| {
            read_client_file(
                &std::path::Path::new(&home).join(".config/skriuw-secrets/google-desktop-dev.json"),
            )
        })
    {
        return Ok(config);
    }
    Err("This build has no Google client. Set SKRIUW_GOOGLE_CLIENT_ID and SKRIUW_GOOGLE_CLIENT_SECRET.".into())
}

/// The Microsoft client: a public client, so an id is all it takes. Built in
/// by the release or set in the environment.
pub(crate) fn microsoft_client_config() -> Result<ClientConfig, String> {
    option_env!("SKRIUW_MICROSOFT_CLIENT_ID")
        .map(str::to_owned)
        .or_else(|| std::env::var("SKRIUW_MICROSOFT_CLIENT_ID").ok())
        .filter(|id| !id.trim().is_empty())
        .map(ClientConfig::microsoft)
        .ok_or_else(|| "This build has no Microsoft client. Set SKRIUW_MICROSOFT_CLIENT_ID.".into())
}

fn random_text() -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub(crate) fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' if index + 2 < bytes.len() => {
                if let Ok(byte) = u8::from_str_radix(&value[index + 1..index + 3], 16) {
                    out.push(byte);
                    index += 3;
                    continue;
                }
                out.push(b'%');
            }
            b'+' => out.push(b' '),
            byte => out.push(byte),
        }
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(crate) fn form(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(key, value)| format!("{}={}", encode(key), encode(value)))
        .collect::<Vec<_>>()
        .join("&")
}

fn query_value(query: &str, name: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == name).then(|| decode(value))
    })
}

fn accept(listeners: &[TcpListener], name: &str) -> Result<TcpStream, String> {
    for listener in listeners {
        listener
            .set_nonblocking(true)
            .map_err(|error| error.to_string())?;
    }
    let deadline = Instant::now() + WAIT;
    loop {
        for listener in listeners {
            match listener.accept() {
                Ok((stream, _)) => {
                    stream
                        .set_nonblocking(false)
                        .map_err(|error| error.to_string())?;
                    return Ok(stream);
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {}
                Err(error) => return Err(error.to_string()),
            }
        }
        if Instant::now() > deadline {
            return Err(format!("{name} sign-in took longer than five minutes."));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

fn answer(stream: &mut TcpStream, message: &str) {
    let body = format!(
        "<!doctype html><meta charset=utf-8><title>Skriuw</title>\
         <body style=\"font:15px system-ui;padding:3rem\">{message}</body>"
    );
    let _ = write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
}

fn email_of(id_token: Option<&str>) -> Option<String> {
    let payload = id_token?.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    let claims: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    claims
        .get("email")
        .or_else(|| claims.get("preferred_username"))?
        .as_str()
        .map(str::to_owned)
}

/// Signs in through the system browser with a loopback redirect and PKCE,
/// and returns the tokens with the account's address.
pub(crate) fn authorize(
    http: &reqwest::blocking::Client,
    client: &ClientConfig,
    open: impl FnOnce(&str) -> Result<(), String>,
) -> Result<Authorized, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let mut listeners = vec![listener];
    if client.redirect_host == "localhost"
        && let Ok(v6) = TcpListener::bind(("::1", port))
    {
        listeners.push(v6);
    }
    let redirect = format!("http://{}:{port}", client.redirect_host);
    let verifier = random_text()?;
    let state = random_text()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut pairs = vec![
        ("client_id", client.id.as_str()),
        ("redirect_uri", redirect.as_str()),
        ("response_type", "code"),
        ("scope", client.scopes),
        ("code_challenge", challenge.as_str()),
        ("code_challenge_method", "S256"),
        ("state", state.as_str()),
    ];
    pairs.extend_from_slice(client.extra);
    let url = format!("{}?{}", client.auth_url, form(&pairs));
    open(&url)?;
    let name = client.name;
    let mut stream = accept(&listeners, name)?;
    let mut line = String::new();
    BufReader::new(&stream)
        .read_line(&mut line)
        .map_err(|error| error.to_string())?;
    let target = line.split_whitespace().nth(1).unwrap_or_default();
    let query = target.split_once('?').map_or("", |(_, query)| query);
    if query_value(query, "state").as_deref() != Some(state.as_str()) {
        answer(
            &mut stream,
            "This sign-in did not come from Skriuw. Close this tab and try again.",
        );
        return Err("The sign-in answer did not match. Try again.".into());
    }
    let Some(code) = query_value(query, "code") else {
        answer(
            &mut stream,
            &format!("{name} did not grant access. You can close this tab."),
        );
        return Err(query_value(query, "error_description")
            .or_else(|| query_value(query, "error"))
            .unwrap_or_else(|| "Access was not granted.".into()));
    };
    answer(
        &mut stream,
        "Skriuw is connected to your calendar. You can close this tab.",
    );
    let mut exchange = vec![
        ("code", code.as_str()),
        ("client_id", client.id.as_str()),
        ("redirect_uri", redirect.as_str()),
        ("grant_type", "authorization_code"),
        ("code_verifier", verifier.as_str()),
    ];
    if let Some(secret) = &client.secret {
        exchange.push(("client_secret", secret));
    } else {
        exchange.push(("scope", client.scopes));
    }
    let response = http
        .post(client.token_url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form(&exchange))
        .send()
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "{name} refused the sign-in ({}).",
            response.status()
        ));
    }
    let tokens: TokenResponse = response.json().map_err(|error| error.to_string())?;
    let email = email_of(tokens.id_token.as_deref()).unwrap_or_else(|| format!("{name} account"));
    Ok(Authorized { tokens, email })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_values_are_decoded() {
        assert_eq!(
            query_value("state=a%2Bb&code=4%2F0Ab", "code").as_deref(),
            Some("4/0Ab")
        );
        assert_eq!(encode("a b/c"), "a%20b%2Fc");
    }
}
