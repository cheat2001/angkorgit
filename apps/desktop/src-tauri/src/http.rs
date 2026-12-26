use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub url: String,
    pub method: String,
    pub headers: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub body: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_page: Option<String>,
}

pub(crate) fn shared_client() -> AppResult<&'static reqwest::Client> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client);
    }
    let built = build_client().map_err(|e| AppError::other(e.to_string()))?;
    Ok(CLIENT.get_or_init(|| built))
}

const MAX_REDIRECTS: usize = 10;

fn same_origin_redirects() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        let crosses_origin = attempt
            .previous()
            .last()
            .is_some_and(|previous| previous.origin() != attempt.url().origin());
        if crosses_origin || attempt.previous().len() > MAX_REDIRECTS {
            attempt.stop()
        } else {
            attempt.follow()
        }
    })
}

fn build_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .redirect(same_origin_redirects())
        .build()
}

pub async fn request(req: HttpRequest) -> AppResult<HttpResponse> {
    if !req.url.starts_with("http://") && !req.url.starts_with("https://") {
        return Err(AppError::other("only http(s) URLs are allowed"));
    }
    request_with_client(shared_client()?, req).await
}

pub(crate) async fn request_with_client(
    client: &reqwest::Client,
    req: HttpRequest,
) -> AppResult<HttpResponse> {
    let mut builder = match req.method.as_str() {
        "GET" => client.get(&req.url),
        "POST" => client.post(&req.url),
        other => return Err(AppError::other(format!("unsupported method {other}"))),
    };
    for (k, v) in &req.headers {
        let mut value = reqwest::header::HeaderValue::from_str(v)
            .map_err(|_| AppError::other("Invalid HTTP header value."))?;
        value.set_sensitive(matches!(
            k.as_str(),
            "authorization" | "private-token" | "api-key" | "x-api-key"
        ));
        builder = builder.header(k, value);
    }
    if let Some(body) = req.body {
        builder = builder.body(body);
    }

    let response = builder
        .send()
        .await
        .map_err(|e| AppError::other(format!("request failed: {e}")))?;
    let status = response.status().as_u16();
    let header = |name| {
        response
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    };
    let link = header("link");
    let next_page = header("x-next-page");
    let body = response
        .text()
        .await
        .map_err(|e| AppError::other(format!("failed to read response: {e}")))?;
    Ok(HttpResponse {
        status,
        body,
        link,
        next_page,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::sync::{Arc, Mutex};

    fn serve(respond: fn(&str, u16) -> String) -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        std::thread::spawn({
            let seen = seen.clone();
            move || {
                for stream in listener.incoming() {
                    let Ok(mut stream) = stream else { continue };
                    let mut head = Vec::new();
                    let mut byte = [0u8; 1];
                    while !head.ends_with(b"\r\n\r\n") {
                        match stream.read(&mut byte) {
                            Ok(1) => head.push(byte[0]),
                            _ => break,
                        }
                    }
                    let head = String::from_utf8_lossy(&head).to_string();
                    let path = head.split(' ').nth(1).unwrap_or("/").to_string();
                    seen.lock().unwrap().push(head);
                    let _ = stream.write_all(respond(&path, port).as_bytes());
                }
            }
        });
        (port, seen)
    }

    fn redirect_to(location: &str) -> String {
        format!("HTTP/1.1 302 Found\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
    }

    fn ok() -> String {
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".to_string()
    }

    fn get(url: String) -> HttpResponse {
        let client = build_client().unwrap();
        let headers = [("private-token".to_string(), "secret-token".to_string())]
            .into_iter()
            .collect();
        tauri::async_runtime::block_on(request_with_client(
            &client,
            HttpRequest {
                url,
                method: "GET".to_string(),
                headers,
                body: None,
            },
        ))
        .unwrap()
    }

    #[test]
    fn a_redirect_to_another_origin_is_not_followed() {
        let (elsewhere, stolen) = serve(|_, _| ok());
        static ELSEWHERE: std::sync::OnceLock<u16> = std::sync::OnceLock::new();
        ELSEWHERE.set(elsewhere).unwrap();
        let (origin, _) = serve(|_, _| {
            redirect_to(&format!(
                "http://127.0.0.1:{}/steal",
                ELSEWHERE.get().unwrap()
            ))
        });
        let response = get(format!("http://127.0.0.1:{origin}/api"));
        assert_eq!(response.status, 302);
        assert!(stolen.lock().unwrap().is_empty());
    }

    #[test]
    fn a_redirect_within_the_same_origin_is_followed() {
        let (origin, seen) = serve(|path, _| {
            if path == "/moved" {
                redirect_to("/here")
            } else {
                ok()
            }
        });
        let response = get(format!("http://127.0.0.1:{origin}/moved"));
        assert_eq!(response.status, 200);
        assert_eq!(response.body, "ok");
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 2);
        assert!(seen[1].starts_with("GET /here "));
    }
}
