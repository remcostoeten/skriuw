use std::{
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    time::{Duration, Instant},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Deserialize;
use sha2::{Digest, Sha256};

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub(crate) const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const SCOPES: &str = "openid email https://www.googleapis.com/auth/calendar";
const WAIT: Duration = Duration::from_secs(300);

#[derive(Debug, Clone)]
pub(crate) struct ClientConfig {
    pub id: String,
    pub secret: String,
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
    Some(ClientConfig {
        id: file.installed.client_id,
        secret: file.installed.client_secret,
    })
}

/// The desktop OAuth client: built in by the release, set in the
/// environment, or in debug builds read from the developer's secrets folder.
pub(crate) fn client_config() -> Result<ClientConfig, String> {
    if let (Some(id), Some(secret)) = (
        option_env!("SKRIUW_GOOGLE_CLIENT_ID"),
        option_env!("SKRIUW_GOOGLE_CLIENT_SECRET"),
    ) {
        return Ok(ClientConfig {
            id: id.into(),
            secret: secret.into(),
        });
    }
    if let (Ok(id), Ok(secret)) = (
        std::env::var("SKRIUW_GOOGLE_CLIENT_ID"),
        std::env::var("SKRIUW_GOOGLE_CLIENT_SECRET"),
    ) {
        return Ok(ClientConfig { id, secret });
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

fn accept(listener: &TcpListener) -> Result<TcpStream, String> {
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    let deadline = Instant::now() + WAIT;
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                stream
                    .set_nonblocking(false)
                    .map_err(|error| error.to_string())?;
                return Ok(stream);
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() > deadline {
                    return Err("Google sign-in took longer than five minutes.".into());
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            Err(error) => return Err(error.to_string()),
        }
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
    claims.get("email")?.as_str().map(str::to_owned)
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
    let redirect = format!("http://127.0.0.1:{port}");
    let verifier = random_text()?;
    let state = random_text()?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let url = format!(
        "{AUTH_URL}?{}",
        form(&[
            ("client_id", &client.id),
            ("redirect_uri", &redirect),
            ("response_type", "code"),
            ("scope", SCOPES),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("state", &state),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ])
    );
    open(&url)?;
    let mut stream = accept(&listener)?;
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
            "Google did not grant access. You can close this tab.",
        );
        return Err(query_value(query, "error").unwrap_or_else(|| "Access was not granted.".into()));
    };
    answer(
        &mut stream,
        "Skriuw is connected to Google Calendar. You can close this tab.",
    );
    let response = http
        .post(TOKEN_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form(&[
            ("code", &code),
            ("client_id", &client.id),
            ("client_secret", &client.secret),
            ("redirect_uri", &redirect),
            ("grant_type", "authorization_code"),
            ("code_verifier", &verifier),
        ]))
        .send()
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "Google refused the sign-in ({}).",
            response.status()
        ));
    }
    let tokens: TokenResponse = response.json().map_err(|error| error.to_string())?;
    let email = email_of(tokens.id_token.as_deref()).unwrap_or_else(|| "Google account".into());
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
