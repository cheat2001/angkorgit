use base64::Engine;

use crate::core::accounts;
use crate::error::{AppError, AppResult};
use crate::http::{HttpRequest, HttpResponse};

fn normalize(host: &str) -> String {
    host.trim().trim_end_matches('/').to_lowercase()
}

fn url_host_allowed(host: &str, url_host: &str) -> bool {
    let host = normalize(host);
    let url_host = normalize(url_host);
    url_host == host || url_host == format!("api.{host}")
}

pub(crate) fn auth_headers(
    provider: &str,
    token: &str,
    email: Option<&str>,
) -> AppResult<Vec<(String, String)>> {
    let mut headers = vec![("user-agent".to_string(), "AngKorGit".to_string())];
    match provider {
        "github" => {
            headers.push(("authorization".to_string(), format!("Bearer {token}")));
            headers.push((
                "accept".to_string(),
                "application/vnd.github+json".to_string(),
            ));
            headers.push(("x-github-api-version".to_string(), "2022-11-28".to_string()));
        }
        "gitlab" | "gitlab-self" => {
            headers.push(("private-token".to_string(), token.to_string()));
        }
        "bitbucket" => {
            let email = email.ok_or_else(|| {
                AppError::other(
                    "the Bitbucket account has no Atlassian email stored — reconnect it in \
                     Settings → Authentication",
                )
            })?;
            let basic =
                base64::engine::general_purpose::STANDARD.encode(format!("{email}:{token}"));
            headers.push(("authorization".to_string(), format!("Basic {basic}")));
        }
        other => {
            return Err(AppError::other(format!(
                "unsupported hosting provider '{other}'"
            )));
        }
    }
    Ok(headers)
}

fn bound_username(repo_path: Option<&str>, host: &str) -> Option<String> {
    let repo = crate::core::repo::open(repo_path?).ok()?;
    crate::core::remote::read_account_bindings(&repo)
        .get(&normalize(host))
        .cloned()
}

fn missing_account_message(host: &str, has_metadata: bool) -> String {
    if has_metadata {
        format!(
            "the token for {host} is missing from the system keychain — reconnect the account in Settings → Authentication"
        )
    } else {
        format!("no connected {host} account — connect one in Settings → Authentication")
    }
}

pub async fn request(
    repo_path: Option<String>,
    host: String,
    mut request: HttpRequest,
) -> AppResult<HttpResponse> {
    let url_host = accounts::https_host_of_url(&request.url).ok_or_else(|| {
        AppError::other(
            "a hosting account token is only sent over https, and this request is not https",
        )
    })?;
    if !url_host_allowed(&host, &url_host) {
        return Err(AppError::other(format!(
            "forge request to {url_host} does not match the remote host {host}"
        )));
    }

    let headers = tauri::async_runtime::spawn_blocking({
        let host = host.clone();
        move || -> AppResult<Vec<(String, String)>> {
            let preferred = bound_username(repo_path.as_deref(), &host);
            let (account, token) = accounts::account_with_token(&host, preferred.as_deref())
                .ok_or_else(|| {
                    AppError::other(missing_account_message(&host, accounts::has_account(&host)))
                })?;
            auth_headers(&account.provider, &token, account.email.as_deref())
        }
    })
    .await
    .map_err(|e| AppError::other(e.to_string()))??;

    for (name, value) in headers {
        request.headers.insert(name, value);
    }
    crate::http::request(request).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_request_over_plain_http_is_refused_before_any_lookup() {
        let refused = tauri::async_runtime::block_on(request(
            None,
            "gitlab.example.com".to_string(),
            HttpRequest {
                url: "http://gitlab.example.com/api/v4/user".to_string(),
                method: "GET".to_string(),
                headers: Default::default(),
                body: None,
            },
        ));
        let message = refused.err().map(|e| e.to_string()).unwrap_or_default();
        assert!(message.contains("only sent over https"), "{message}");
    }

    #[test]
    fn missing_token_is_reported_differently_from_no_account() {
        let missing = missing_account_message("gitlab.com", true);
        assert!(missing.contains("missing from the system keychain"));
        assert!(missing.contains("reconnect"));
        let none = missing_account_message("gitlab.com", false);
        assert!(none.starts_with("no connected gitlab.com account"));
    }

    #[test]
    fn github_com_requests_may_target_the_api_subdomain() {
        assert!(url_host_allowed("github.com", "api.github.com"));
        assert!(url_host_allowed("github.com", "github.com"));
        assert!(!url_host_allowed("github.com", "evilgithub.com"));
        assert!(!url_host_allowed("github.com", "api.github.com.evil.dev"));
    }

    #[test]
    fn enterprise_requests_stay_on_the_remote_host() {
        assert!(url_host_allowed(
            "github.corp.dev:8443",
            "github.corp.dev:8443"
        ));
        assert!(!url_host_allowed("github.corp.dev", "github.com"));
    }

    #[test]
    fn github_auth_uses_a_bearer_token_and_api_version() {
        let headers = auth_headers("github", "tok", None).unwrap();
        assert!(headers.contains(&("authorization".to_string(), "Bearer tok".to_string())));
        assert!(headers
            .iter()
            .any(|(name, _)| name == "x-github-api-version"));
        assert!(headers.contains(&("user-agent".to_string(), "AngKorGit".to_string())));
    }

    #[test]
    fn gitlab_auth_uses_the_private_token_header() {
        let headers = auth_headers("gitlab-self", "tok", None).unwrap();
        assert!(headers.contains(&("private-token".to_string(), "tok".to_string())));
    }

    #[test]
    fn bitbucket_auth_requires_the_stored_email() {
        assert!(auth_headers("bitbucket", "tok", None).is_err());
        let headers = auth_headers("bitbucket", "tok", Some("dev@example.com")).unwrap();
        let basic = base64::engine::general_purpose::STANDARD.encode("dev@example.com:tok");
        assert!(headers.contains(&("authorization".to_string(), format!("Basic {basic}"))));
    }

    #[test]
    fn unknown_providers_are_rejected() {
        assert!(auth_headers("sourcehut", "tok", None).is_err());
    }
}
