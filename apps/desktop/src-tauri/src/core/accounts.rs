use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub static CONFIG_DIR: OnceLock<PathBuf> = OnceLock::new();

type HttpKeptListener = Box<dyn Fn(&str) + Send + Sync>;
pub static HTTP_KEPT_LISTENER: OnceLock<HttpKeptListener> = OnceLock::new();

const KEYRING_SERVICE: &str = "AngKorGit";

type TokenCache = Mutex<HashMap<String, Option<String>>>;
static TOKEN_CACHE: OnceLock<TokenCache> = OnceLock::new();

fn token_cache() -> &'static TokenCache {
    TOKEN_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    pub host: String,
    pub username: String,
    pub provider: String,
    #[serde(default)]
    pub verified: bool,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub verified_at: Option<i64>,
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_http: Option<bool>,
}

const HTTPS_ONLY_HOSTS: [&str; 3] = ["github.com", "gitlab.com", "bitbucket.org"];

impl AccountInfo {
    pub fn can_allow_http(&self) -> bool {
        let hostname = self.host.split(':').next().unwrap_or(&self.host);
        matches!(self.provider.as_str(), "gitlab-self" | "other")
            && !HTTPS_ONLY_HOSTS.contains(&hostname)
    }

    pub fn uses_http(&self) -> bool {
        self.allow_http == Some(true) && self.can_allow_http()
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Transport {
    Https,
    Http,
}

impl Transport {
    fn accepts(self, account: &AccountInfo) -> bool {
        self == Transport::Https || account.uses_http()
    }
}

#[derive(Clone, Deserialize)]
pub struct AccountRef {
    pub host: String,
    pub username: String,
}

impl AccountRef {
    pub fn with_token(&self) -> AppResult<(AccountInfo, String)> {
        self.resolve(&list(), token_of)
    }

    pub fn mark_rejected(&self, token: &str) -> AppResult<()> {
        let host = normalize_host(&self.host);
        let Ok(cache) = token_cache().lock() else {
            return Ok(());
        };
        if cache
            .get(&entry_name(&host, &self.username))
            .and_then(Option::as_deref)
            != Some(token)
        {
            return Ok(());
        }
        mark_matching_unverified(|account| {
            account.host == host
                && account.username == self.username
                && (account.verified || account.verified_at.is_none())
        })
    }

    fn resolve(
        &self,
        accounts: &[AccountInfo],
        token: impl FnOnce(&str, &str) -> Option<String>,
    ) -> AppResult<(AccountInfo, String)> {
        let host = normalize_host(&self.host);
        let account = find_in(accounts, &host, &self.username).ok_or_else(|| {
            AppError::other(format!(
                "The saved account {} on {host} no longer exists.",
                self.username
            ))
        })?;
        let token = token(&account.host, &account.username).ok_or_else(|| {
            AppError::other(format!(
                "The token for {} on {} is missing from the system keychain. Reconnect the account in Settings → Authentication.",
                account.username, account.host
            ))
        })?;
        Ok((account.clone(), token))
    }
}

pub fn account_origin(account: &AccountInfo) -> Option<reqwest::Url> {
    let scheme = if account.uses_http() { "http" } else { "https" };
    origin_of(scheme, &account.host)
}

fn origin_of(scheme: &str, host: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(&format!("{scheme}://{host}/")).ok()?;
    (url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none())
    .then_some(url)
}

pub fn clone_url(account: &AccountInfo, raw: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(raw).ok()?;
    let https = origin_of("https", &account.host)?;
    let own = account_origin(account)?;
    (matches!(
        account.provider.as_str(),
        "github" | "gitlab" | "gitlab-self" | "bitbucket"
    ) && (url.origin() == https.origin() || url.origin() == own.origin())
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() != "/")
        .then_some(url)
}

fn meta_path() -> Option<PathBuf> {
    CONFIG_DIR.get().map(|dir| dir.join("accounts.json"))
}

fn normalize_host(host: &str) -> String {
    host.trim()
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_lowercase()
}

fn entry_name(host: &str, username: &str) -> String {
    format!("acct:{host}:{username}")
}

fn now_epoch() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn hosts_match(a: &str, b: &str) -> bool {
    a == b || a == b.split(':').next().unwrap_or(b) || b == a.split(':').next().unwrap_or(a)
}

fn ensure_defaults(accounts: &mut [AccountInfo]) {
    let hosts: Vec<String> = accounts.iter().map(|a| a.host.clone()).collect();
    for host in hosts {
        let mut seen_default = false;
        for account in accounts.iter_mut().filter(|a| a.host == host) {
            if account.is_default && !seen_default {
                seen_default = true;
            } else {
                account.is_default = false;
            }
        }
        if !seen_default {
            if let Some(first) = accounts.iter_mut().find(|a| a.host == host) {
                first.is_default = true;
            }
        }
    }
}

fn upsert(accounts: &mut Vec<AccountInfo>, mut account: AccountInfo) {
    let existing = accounts
        .iter()
        .position(|a| a.host == account.host && a.username == account.username);
    let had_default = existing
        .map(|i| accounts[i].is_default)
        .unwrap_or_else(|| !accounts.iter().any(|a| a.host == account.host));
    account.is_default = had_default;
    if let Some(index) = existing {
        accounts.remove(index);
    }
    accounts.push(account);
    accounts.sort_by(|a, b| (&a.host, &a.username).cmp(&(&b.host, &b.username)));
    ensure_defaults(accounts);
}

fn ordered_for_host<'a>(
    accounts: &'a [AccountInfo],
    host: &str,
    preferred: Option<&str>,
) -> Vec<&'a AccountInfo> {
    let mut matching: Vec<&AccountInfo> = accounts
        .iter()
        .filter(|a| hosts_match(&a.host, host))
        .collect();
    matching.sort_by_key(|a| {
        let is_preferred = preferred == Some(a.username.as_str());
        (!is_preferred, !a.is_default)
    });
    matching
}

pub fn list() -> Vec<AccountInfo> {
    let Some(path) = meta_path() else {
        return Vec::new();
    };
    let mut accounts: Vec<AccountInfo> = std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    ensure_defaults(&mut accounts);
    accounts
}

fn save_list(accounts: &[AccountInfo]) -> AppResult<()> {
    let path = meta_path().ok_or_else(|| AppError::other("config dir not initialized"))?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(
        path,
        serde_json::to_string_pretty(accounts).unwrap_or_default(),
    )?;
    Ok(())
}

pub fn find(host: &str, username: &str) -> Option<AccountInfo> {
    let host = normalize_host(host);
    find_in(&list(), &host, username).cloned()
}

fn find_in<'a>(accounts: &'a [AccountInfo], host: &str, username: &str) -> Option<&'a AccountInfo> {
    accounts
        .iter()
        .find(|a| a.host == host && a.username == username)
}

pub fn token_of(host: &str, username: &str) -> Option<String> {
    let host = normalize_host(host);
    let name = entry_name(&host, username);
    if let Ok(mut cache) = token_cache().lock() {
        if let Some(hit) = cache.get(&name) {
            return hit.clone();
        }
        let result = read_or_migrate_token(&host, username, &name);
        cache.insert(name, result.clone());
        return result;
    }
    read_or_migrate_token(&host, username, &name)
}

fn read_or_migrate_token(host: &str, username: &str, name: &str) -> Option<String> {
    if let Some(token) = keyring::Entry::new(KEYRING_SERVICE, name)
        .ok()
        .and_then(|entry| entry.get_password().ok())
    {
        return Some(token);
    }
    let legacy = keyring::Entry::new(KEYRING_SERVICE, host).ok()?;
    let token = legacy.get_password().ok()?;
    let owner_matches = list()
        .iter()
        .filter(|a| a.host == host)
        .all(|a| a.username == username);
    if !owner_matches {
        return None;
    }
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, name) {
        if entry.set_password(&token).is_ok() {
            let _ = legacy.delete_credential();
        }
    }
    Some(token)
}

pub fn add(
    host: &str,
    username: &str,
    provider: &str,
    token: &str,
    verified: bool,
    email: Option<&str>,
    allow_http: bool,
) -> AppResult<Vec<AccountInfo>> {
    let host = normalize_host(host);
    if host.is_empty() || username.trim().is_empty() || token.trim().is_empty() {
        return Err(AppError::other("host, username and token are all required"));
    }
    let username = username.trim().to_string();

    let name = entry_name(&host, &username);
    let entry = keyring::Entry::new(KEYRING_SERVICE, &name)
        .map_err(|e| AppError::other(format!("keychain unavailable: {e}")))?;
    entry
        .set_password(token.trim())
        .map_err(|e| AppError::other(format!("could not store token in keychain: {e}")))?;
    if let Ok(mut cache) = token_cache().lock() {
        cache.insert(name, Some(token.trim().to_string()));
    }

    let mut accounts = list();
    let previous = accounts
        .iter()
        .find(|a| a.host == host && a.username == username)
        .cloned();
    upsert(
        &mut accounts,
        AccountInfo {
            host,
            username,
            provider: provider.to_string(),
            verified,
            email: email
                .map(|e| e.trim().to_string())
                .filter(|e| !e.is_empty())
                .or_else(|| previous.as_ref().and_then(|p| p.email.clone())),
            verified_at: verified.then(now_epoch),
            expires_at: None,
            is_default: false,
            allow_http: remembered_http(previous.as_ref(), allow_http),
        },
    );
    save_list(&accounts)?;
    Ok(accounts)
}

pub fn remove(host: &str, username: &str) -> AppResult<Vec<AccountInfo>> {
    let host = normalize_host(host);
    let name = entry_name(&host, username);
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &name) {
        let _ = entry.delete_credential();
    }
    if let Ok(mut cache) = token_cache().lock() {
        cache.remove(&name);
    }
    let mut accounts = list();
    accounts.retain(|a| !(a.host == host && a.username == username));
    if !accounts.iter().any(|a| a.host == host) {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &host) {
            let _ = entry.delete_credential();
        }
    }
    ensure_defaults(&mut accounts);
    save_list(&accounts)?;
    Ok(accounts)
}

pub fn set_default(host: &str, username: &str) -> AppResult<Vec<AccountInfo>> {
    let host = normalize_host(host);
    let mut accounts = list();
    for account in accounts.iter_mut() {
        if account.host == host {
            account.is_default = account.username == username;
        }
    }
    ensure_defaults(&mut accounts);
    save_list(&accounts)?;
    Ok(accounts)
}

pub fn set_allow_http(host: &str, username: &str, allowed: bool) -> AppResult<Vec<AccountInfo>> {
    let mut accounts = list();
    apply_allow_http(&mut accounts, &normalize_host(host), username, allowed)?;
    save_list(&accounts)?;
    Ok(accounts)
}

fn apply_allow_http(
    accounts: &mut [AccountInfo],
    host: &str,
    username: &str,
    allowed: bool,
) -> AppResult<()> {
    let account = accounts
        .iter_mut()
        .find(|a| a.host == host && a.username == username)
        .ok_or_else(|| AppError::other(format!("no account for {username} on {host}")))?;
    if allowed && !account.can_allow_http() {
        return Err(AppError::other(format!(
            "{host} is always reached over https, so its token cannot be sent over http"
        )));
    }
    account.allow_http = Some(allowed);
    Ok(())
}

fn remembered_http(previous: Option<&AccountInfo>, allowed: bool) -> Option<bool> {
    match previous {
        Some(account) if !allowed => account.allow_http,
        _ => Some(allowed),
    }
}

pub fn keep_http_for_older_accounts(remote_url: &str) {
    static DECIDING: Mutex<()> = Mutex::new(());
    let Some((host, Transport::Http)) = token_target(remote_url) else {
        return;
    };
    let _guard = DECIDING.lock();
    let mut accounts = list();
    if allow_undecided(&mut accounts, &host) && save_list(&accounts).is_ok() {
        if let Some(notify) = HTTP_KEPT_LISTENER.get() {
            notify(&host);
        }
    }
}

fn allow_undecided(accounts: &mut [AccountInfo], host: &str) -> bool {
    let mut changed = false;
    for account in accounts {
        if hosts_match(&account.host, host)
            && account.allow_http.is_none()
            && account.can_allow_http()
        {
            account.allow_http = Some(true);
            changed = true;
        }
    }
    changed
}

pub fn account_with_token(
    host: &str,
    preferred: Option<&str>,
    transport: Transport,
) -> Option<(AccountInfo, String)> {
    let host = normalize_host(host);
    let accounts = list();
    ordered_for_host(&accounts, &host, preferred)
        .into_iter()
        .filter(|account| transport.accepts(account))
        .find_map(|account| {
            token_of(&account.host, &account.username).map(|token| (account.clone(), token))
        })
}

pub fn has_account(host: &str) -> bool {
    let host = normalize_host(host);
    let accounts = list();
    !ordered_for_host(&accounts, &host, None).is_empty()
}

pub fn http_blocked_message(host: &str) -> Option<String> {
    let host = normalize_host(host);
    blocked_message_for(&list(), &host)
}

fn blocked_message_for(accounts: &[AccountInfo], host: &str) -> Option<String> {
    let matching = ordered_for_host(accounts, host, None);
    if matching.is_empty() || matching.iter().any(|a| a.uses_http()) {
        return None;
    }
    Some(if matching.iter().any(|a| a.can_allow_http()) {
        format!(
            "{host} is reached over plain http, so your saved account was not used: its token \
             would travel unencrypted. If you trust this network, turn on \"Allow http\" for the \
             account in Settings → Authentication."
        )
    } else {
        format!(
            "This remote uses http://{host}, and your saved account is only used over https. \
             Change the remote URL to https."
        )
    })
}

pub fn candidates(
    host: &str,
    preferred: Option<&str>,
    transport: Transport,
) -> Vec<(String, String)> {
    let host = normalize_host(host);
    let accounts = list();
    ordered_for_host(&accounts, &host, preferred)
        .into_iter()
        .filter(|account| transport.accepts(account))
        .filter_map(|account| {
            token_of(&account.host, &account.username)
                .map(|token| (account.username.clone(), token))
        })
        .collect()
}

pub fn mark_unverified(host: &str, username: &str) -> AppResult<()> {
    let host = normalize_host(host);
    mark_matching_unverified(|account| {
        account.verified && hosts_match(&account.host, &host) && account.username == username
    })
}

fn mark_matching_unverified(matches: impl Fn(&AccountInfo) -> bool) -> AppResult<()> {
    let mut accounts = list();
    let mut changed = false;
    for account in accounts.iter_mut() {
        if matches(account) {
            account.verified = false;
            account.verified_at = Some(now_epoch());
            changed = true;
        }
    }
    if changed {
        save_list(&accounts)?;
    }
    Ok(())
}

pub fn update_check(
    host: &str,
    username: &str,
    ok: bool,
    expires_at: Option<String>,
) -> AppResult<Vec<AccountInfo>> {
    let host = normalize_host(host);
    let mut accounts = list();
    for account in accounts.iter_mut() {
        if account.host == host && account.username == username {
            account.verified = ok;
            account.verified_at = Some(now_epoch());
            if ok {
                account.expires_at = expires_at.clone();
            }
        }
    }
    save_list(&accounts)?;
    Ok(accounts)
}

pub fn host_of_url(url: &str) -> Option<String> {
    let rest = url.split("://").nth(1)?; // http(s) URLs only
    let authority = rest.split('/').next()?;
    let host = authority.rsplit('@').next()?;
    if host.is_empty() {
        None
    } else {
        Some(host.to_lowercase())
    }
}

pub fn token_target(url: &str) -> Option<(String, Transport)> {
    let (scheme, _) = url.split_once("://")?;
    let transport = if scheme.eq_ignore_ascii_case("https") {
        Transport::Https
    } else if scheme.eq_ignore_ascii_case("http") {
        Transport::Http
    } else {
        return None;
    };
    Some((host_of_url(url)?, transport))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(host: &str, username: &str, is_default: bool) -> AccountInfo {
        AccountInfo {
            host: host.to_string(),
            username: username.to_string(),
            provider: "github".to_string(),
            verified: true,
            email: None,
            verified_at: None,
            expires_at: None,
            is_default,
            allow_http: None,
        }
    }

    #[test]
    fn upsert_keeps_both_accounts_on_the_same_host() {
        let mut accounts = vec![account("github.com", "work", true)];
        upsert(&mut accounts, account("github.com", "personal", false));
        assert_eq!(accounts.len(), 2);
        let default: Vec<&str> = accounts
            .iter()
            .filter(|a| a.is_default)
            .map(|a| a.username.as_str())
            .collect();
        assert_eq!(default, vec!["work"]);
    }

    #[test]
    fn upsert_replaces_the_same_account_and_keeps_its_default_flag() {
        let mut accounts = vec![
            account("github.com", "work", true),
            account("github.com", "personal", false),
        ];
        let mut refreshed = account("github.com", "work", false);
        refreshed.verified = false;
        upsert(&mut accounts, refreshed);
        assert_eq!(accounts.len(), 2);
        let work = accounts.iter().find(|a| a.username == "work").unwrap();
        assert!(work.is_default);
        assert!(!work.verified);
    }

    #[test]
    fn first_account_for_a_host_becomes_default() {
        let mut accounts = vec![account("gitlab.com", "solo", true)];
        upsert(&mut accounts, account("github.com", "first", false));
        let first = accounts.iter().find(|a| a.username == "first").unwrap();
        assert!(first.is_default);
    }

    #[test]
    fn ensure_defaults_promotes_exactly_one_per_host() {
        let mut accounts = vec![
            account("github.com", "a", false),
            account("github.com", "b", false),
            account("gitlab.com", "c", true),
        ];
        ensure_defaults(&mut accounts);
        assert_eq!(accounts.iter().filter(|a| a.is_default).count(), 2);
        assert!(accounts[0].is_default);
    }

    #[test]
    fn selecting_a_saved_account_never_uses_the_host_default() {
        let accounts = [
            account("github.com", "work", true),
            account("github.com", "personal", false),
        ];
        let selected = AccountRef {
            host: "github.com".into(),
            username: "personal".into(),
        };
        let (account, token) = selected
            .resolve(&accounts, |host, username| {
                assert_eq!((host, username), ("github.com", "personal"));
                Some("personal-token".into())
            })
            .unwrap();
        assert_eq!(account.username, "personal");
        assert_eq!(token, "personal-token");

        let missing = selected.resolve(&accounts, |_, username| {
            assert_eq!(username, "personal");
            None
        });
        assert!(
            matches!(missing, Err(error) if error.to_string().contains("missing from the system keychain"))
        );
        let removed = selected.resolve(&accounts[..1], |_, _| {
            panic!("must not look up another account's token")
        });
        assert!(matches!(removed, Err(error) if error.to_string().contains("no longer exists")));
    }

    #[test]
    fn account_clone_urls_are_credential_free_and_match_the_saved_origin() {
        let work = account("github.com", "work", true);
        assert!(clone_url(&work, "https://github.com:443/org/repo.git").is_some());
        for url in [
            "https://github.com.example.org/org/repo.git",
            "https://github.com:8443/org/repo.git",
            "https://api.github.com/org/repo.git",
            "https://user:secret@github.com/org/repo.git",
            "https://github.com/org/repo.git?token=secret",
            "http://github.com/org/repo.git",
            "git@github.com:org/repo.git",
        ] {
            assert!(clone_url(&work, url).is_none(), "{url}");
        }
        let self_hosted = AccountInfo {
            provider: "gitlab-self".into(),
            ..account("git.local:8080", "work", true)
        };
        assert!(clone_url(&self_hosted, "https://git.local:8080/org/subgroup/repo.git").is_some());
        assert!(clone_url(&self_hosted, "http://git.local:8080/org/subgroup/repo.git").is_none());
    }

    #[test]
    fn a_recorded_rejection_preserves_the_preferred_git_credential() {
        let dir = tempfile::tempdir().unwrap();
        CONFIG_DIR.set(dir.path().to_path_buf()).unwrap();
        let host = "git.example.test";
        let selected = AccountRef {
            host: host.into(),
            username: "work".into(),
        };
        let unchecked = AccountInfo {
            verified: false,
            ..account(host, "personal", false)
        };
        save_list(&[
            account(host, "work", true),
            account("git.example.test:8443", "work", true),
            unchecked,
        ])
        .unwrap();
        token_cache().lock().unwrap().extend([
            (entry_name(host, "work"), Some("current-token".into())),
            (
                entry_name("git.example.test:8443", "work"),
                Some("other-port-token".into()),
            ),
            (entry_name(host, "personal"), Some("unchecked-token".into())),
        ]);

        selected.mark_rejected("previous-token").unwrap();
        assert!(find(host, "work").unwrap().verified);
        selected.mark_rejected("current-token").unwrap();
        let rejected = find(host, "work").unwrap();
        assert!(!rejected.verified);
        assert!(rejected.verified_at.is_some());
        assert!(find("git.example.test:8443", "work").unwrap().verified);
        let usable = candidates(host, Some("work"), Transport::Https);
        assert_eq!(
            usable,
            [
                ("work".into(), "current-token".into()),
                ("work".into(), "other-port-token".into()),
                ("personal".into(), "unchecked-token".into()),
            ]
        );
    }

    #[test]
    fn ordered_for_host_puts_preferred_before_default() {
        let accounts = vec![
            account("github.com", "work", true),
            account("github.com", "personal", false),
        ];
        let ordered: Vec<&str> = ordered_for_host(&accounts, "github.com", Some("personal"))
            .iter()
            .map(|a| a.username.as_str())
            .collect();
        assert_eq!(ordered, vec!["personal", "work"]);
        let fallback: Vec<&str> = ordered_for_host(&accounts, "github.com", None)
            .iter()
            .map(|a| a.username.as_str())
            .collect();
        assert_eq!(fallback, vec!["work", "personal"]);
    }

    #[test]
    fn ordered_for_host_matches_hosts_with_ports() {
        let accounts = vec![account("gitlab.example.com", "dara", true)];
        assert_eq!(
            ordered_for_host(&accounts, "gitlab.example.com:8443", None).len(),
            1
        );
    }

    #[test]
    fn host_of_url_ignores_ssh_remotes() {
        assert_eq!(
            host_of_url("https://github.com/a/b.git"),
            Some("github.com".to_string())
        );
        assert_eq!(host_of_url("git@github.com:a/b.git"), None);
    }

    #[test]
    fn token_target_knows_only_https_and_http() {
        assert_eq!(
            token_target("https://github.com/a/b.git"),
            Some(("github.com".to_string(), Transport::Https))
        );
        assert_eq!(
            token_target("HTTPS://user@GitLab.example.com:8443/a/b.git"),
            Some(("gitlab.example.com:8443".to_string(), Transport::Https))
        );
        assert_eq!(
            token_target("http://gitlab.example.com/a/b.git"),
            Some(("gitlab.example.com".to_string(), Transport::Http))
        );
        for other in [
            "git://github.com/a/b.git",
            "ssh://git@github.com/a/b.git",
            "git@github.com:a/b.git",
            "https",
        ] {
            assert_eq!(token_target(other), None, "{other}");
        }
    }

    fn self_hosted(host: &str, allow_http: bool) -> AccountInfo {
        AccountInfo {
            provider: "gitlab-self".to_string(),
            allow_http: Some(allow_http),
            ..account(host, "dara", true)
        }
    }

    #[test]
    fn plain_http_needs_the_flag_on_a_self_hosted_account() {
        assert!(!Transport::Http.accepts(&self_hosted("gitlab.example.com", false)));
        assert!(Transport::Http.accepts(&self_hosted("gitlab.example.com", true)));
        assert!(Transport::Https.accepts(&self_hosted("gitlab.example.com", false)));

        for host in ["github.com", "gitlab.com", "gitlab.com:80", "bitbucket.org"] {
            assert!(
                !Transport::Http.accepts(&self_hosted(host, true)),
                "{host} must stay https"
            );
        }
        let mut hosted = account("github.com", "work", true);
        hosted.allow_http = Some(true);
        assert!(!Transport::Http.accepts(&hosted));
    }

    #[test]
    fn allow_http_is_set_per_account_and_refused_for_public_hosts() {
        let mut accounts = vec![
            account("github.com", "work", true),
            self_hosted("gitlab.example.com", false),
        ];
        apply_allow_http(&mut accounts, "gitlab.example.com", "dara", true).unwrap();
        assert!(accounts[1].uses_http());
        assert!(apply_allow_http(&mut accounts, "github.com", "work", true).is_err());
        assert!(apply_allow_http(&mut accounts, "gitlab.example.com", "nobody", true).is_err());
        assert_eq!(accounts[0].allow_http, None);
        apply_allow_http(&mut accounts, "gitlab.example.com", "dara", false).unwrap();
        assert!(!accounts[1].uses_http());
    }

    #[test]
    fn older_accounts_keep_http_only_once_a_remote_uses_it() {
        let saved: AccountInfo = serde_json::from_str(
            r#"{"host":"gitlab.example.com","username":"dara","provider":"gitlab-self"}"#,
        )
        .unwrap();
        assert!(!saved.uses_http());
        assert_eq!(
            account_origin(&saved).unwrap().as_str(),
            "https://gitlab.example.com/"
        );
        let raw = serde_json::to_string(&saved).unwrap();
        assert!(!raw.contains("allowHttp"), "{raw}");

        let mut accounts = vec![
            account("github.com", "work", true),
            saved,
            AccountInfo {
                username: "declined".to_string(),
                ..self_hosted("gitlab.example.com", false)
            },
        ];
        assert!(!allow_undecided(&mut accounts, "other.example.com"));
        assert!(!allow_undecided(&mut accounts, "github.com"));
        assert!(allow_undecided(&mut accounts, "gitlab.example.com"));
        let decided: Vec<_> = accounts.iter().map(|a| a.allow_http).collect();
        assert_eq!(decided, [None, Some(true), Some(false)]);
        assert!(!allow_undecided(&mut accounts, "gitlab.example.com"));
    }

    #[test]
    fn a_new_account_is_decided_and_a_reconnected_one_keeps_its_choice() {
        assert_eq!(remembered_http(None, false), Some(false));
        assert_eq!(remembered_http(None, true), Some(true));
        let undecided = account("gitlab.example.com", "dara", true);
        assert_eq!(remembered_http(Some(&undecided), false), None);
        assert_eq!(remembered_http(Some(&undecided), true), Some(true));
        let allowed = self_hosted("gitlab.example.com", true);
        assert_eq!(remembered_http(Some(&allowed), false), Some(true));
    }

    #[test]
    fn clone_urls_may_use_http_only_with_the_flag() {
        let http = "http://gitlab.example.com/team/app.git";
        let https = "https://gitlab.example.com/team/app.git";
        assert!(clone_url(&self_hosted("gitlab.example.com", false), http).is_none());
        assert!(clone_url(&self_hosted("gitlab.example.com", false), https).is_some());
        assert!(clone_url(&self_hosted("gitlab.example.com", true), http).is_some());
        assert!(clone_url(&self_hosted("gitlab.example.com", true), https).is_some());
        assert!(clone_url(
            &self_hosted("gitlab.example.com", true),
            "http://other.example.com/team/app.git"
        )
        .is_none());
    }

    #[test]
    fn a_blocked_http_account_says_where_to_allow_it() {
        let blocked = [self_hosted("gitlab.example.com", false)];
        let message = blocked_message_for(&blocked, "gitlab.example.com").unwrap();
        assert!(message.contains("Allow http"), "{message}");
        let public = [account("github.com", "work", true)];
        let message = blocked_message_for(&public, "github.com").unwrap();
        assert!(message.contains("to https"), "{message}");
        let allowed = [self_hosted("gitlab.example.com", true)];
        assert_eq!(blocked_message_for(&allowed, "gitlab.example.com"), None);
        assert_eq!(blocked_message_for(&blocked, "other.example.com"), None);
    }
}
