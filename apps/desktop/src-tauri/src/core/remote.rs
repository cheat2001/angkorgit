use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use git2::{
    build::CheckoutBuilder, AutotagOption, Cred, CredentialType, FetchOptions, PushOptions,
    RemoteCallbacks, RemoteRedirect, Repository,
};

use crate::error::{AppError, AppResult};

use super::accounts::{self, AccountInfo, AccountRef};
use super::group_update::{FetchProgress, GroupUpdateControl};
use super::hooks::{pre_push_input, PostHook, PostHooks, PrePush, PushedRef};
use super::types::{GeneratedKey, GroupUpdateResult, OpOutcome, RefMovement, RemoteInfo};

static CREDENTIAL_PREFS: OnceLock<RwLock<CredentialPrefs>> = OnceLock::new();

const DEFAULT_SSH_KEYS: [&str; 2] = ["id_ed25519", "id_rsa"];

#[derive(Clone)]
pub struct CredentialPrefs {
    pub ssh_key_path: Option<String>,
    pub use_agent: bool,
    pub use_credential_helper: bool,
}

impl Default for CredentialPrefs {
    fn default() -> Self {
        Self {
            ssh_key_path: None,
            use_agent: true,
            use_credential_helper: true,
        }
    }
}

fn credential_prefs() -> &'static RwLock<CredentialPrefs> {
    CREDENTIAL_PREFS.get_or_init(|| RwLock::new(CredentialPrefs::default()))
}

pub fn set_credential_prefs(
    ssh_key_path: Option<String>,
    use_agent: bool,
    use_credential_helper: bool,
) {
    let cleaned = ssh_key_path
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if let Ok(mut slot) = credential_prefs().write() {
        *slot = CredentialPrefs {
            ssh_key_path: cleaned,
            use_agent,
            use_credential_helper,
        };
    }
}

fn prefs_snapshot() -> CredentialPrefs {
    credential_prefs()
        .read()
        .map(|prefs| prefs.clone())
        .unwrap_or_default()
}

pub(crate) fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

pub(crate) fn expand_home(path: &str, home: Option<&Path>) -> PathBuf {
    if let Some(rest) = path.strip_prefix("~/") {
        if let Some(home) = home {
            return home.join(rest.trim_start_matches('/'));
        }
    }
    PathBuf::from(path)
}

const MAX_SSH_KEYS: usize = 5;

pub(crate) fn ssh_key_candidates(
    configured: Option<&str>,
    home: Option<&Path>,
    discovered: &[PathBuf],
) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    let push = |path: PathBuf, candidates: &mut Vec<PathBuf>| {
        if !candidates.contains(&path) && candidates.len() < MAX_SSH_KEYS {
            candidates.push(path);
        }
    };
    if let Some(configured) = configured.map(str::trim).filter(|value| !value.is_empty()) {
        push(expand_home(configured, home), &mut candidates);
    }
    if let Some(home) = home {
        for name in DEFAULT_SSH_KEYS {
            push(home.join(".ssh").join(name), &mut candidates);
        }
    }
    for path in discovered {
        push(path.clone(), &mut candidates);
    }
    candidates
}

fn discover_ssh_keys(home: Option<&Path>) -> Vec<PathBuf> {
    let Some(dir) = home.map(|home| home.join(".ssh")) else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "pub"))
        .map(|path| PathBuf::from(path.display().to_string().trim_end_matches(".pub")))
        .filter(|path| path.is_file())
        .collect();
    found.sort();
    found
}

fn resolved_key_path(path: &str) -> AppResult<PathBuf> {
    let resolved = expand_home(path.trim(), home_dir().as_deref());
    if resolved.as_os_str().is_empty() {
        return Err(AppError::other("choose a path for the key"));
    }
    Ok(resolved)
}

pub fn ssh_public_key(path: &str) -> AppResult<String> {
    let private = resolved_key_path(path)?;
    let public = PathBuf::from(format!("{}.pub", private.display()));
    if !public.exists() {
        return Err(AppError::other(format!(
            "no public key next to {} — expected {}",
            private.display(),
            public.display()
        )));
    }
    Ok(std::fs::read_to_string(public)?.trim().to_string())
}

pub(crate) fn free_key_path(base: &Path, taken: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let candidate = base.to_path_buf();
    if !taken(&candidate) {
        return Some(candidate);
    }
    (2..100).find_map(|suffix| {
        let candidate = PathBuf::from(format!("{}_{suffix}", base.display()));
        (!taken(&candidate)).then_some(candidate)
    })
}

fn path_in_use(path: &Path) -> bool {
    path.exists() || PathBuf::from(format!("{}.pub", path.display())).exists()
}

pub fn ssh_key_generate(base: &str, comment: &str) -> AppResult<GeneratedKey> {
    let requested = resolved_key_path(base)?;
    let private = free_key_path(&requested, path_in_use).ok_or_else(|| {
        AppError::other(format!(
            "could not find a free name next to {} — remove some old keys first",
            requested.display()
        ))
    })?;
    if let Some(parent) = private.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let output = crate::proc::hidden("ssh-keygen")
        .args(["-t", "ed25519", "-N", "", "-C", comment, "-f"])
        .arg(&private)
        .output()
        .map_err(|e| AppError::other(format!("could not run ssh-keygen: {e}")))?;
    if !output.status.success() {
        return Err(AppError::other(format!(
            "ssh-keygen failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    let path = private.to_string_lossy().to_string();
    Ok(GeneratedKey {
        public_key: ssh_public_key(&path)?,
        path,
    })
}

pub fn credential_approve(host: &str, username: &str, password: &str) -> AppResult<()> {
    use std::io::Write;
    use std::process::Stdio;

    let mut child = crate::proc::hidden("git")
        .args(["credential", "approve"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let input =
        format!("protocol=https\nhost={host}\nusername={username}\npassword={password}\n\n");
    child
        .stdin
        .as_mut()
        .ok_or_else(|| AppError::other("could not write to git credential"))?
        .write_all(input.as_bytes())?;
    let status = child.wait()?;
    if !status.success() {
        return Err(AppError::other(
            "git credential approve failed — is a credential helper configured?",
        ));
    }
    Ok(())
}

fn credentials_from_git_cli(url: &str, username: Option<&str>) -> Option<(String, String)> {
    use std::io::Write;
    use std::process::Stdio;

    let mut input = format!("url={url}\n");
    if let Some(user) = username {
        input.push_str(&format!("username={user}\n"));
    }
    input.push('\n');

    let mut child = crate::proc::hidden("git")
        .args(["credential", "fill"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    child.stdin.as_mut()?.write_all(input.as_bytes()).ok()?;
    let output = child.wait_with_output().ok()?;
    if !output.status.success() {
        return None;
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let mut user = None;
    let mut pass = None;
    for line in text.lines() {
        if let Some(v) = line.strip_prefix("username=") {
            user = Some(v.to_string());
        } else if let Some(v) = line.strip_prefix("password=") {
            pass = Some(v.to_string());
        }
    }
    Some((user?, pass?))
}

thread_local! {
    static REPO_ACCOUNT_BINDINGS: RefCell<HashMap<String, String>> =
        RefCell::new(HashMap::new());
}

pub(crate) fn parse_account_bindings(raw: &str) -> HashMap<String, String> {
    raw.split(',')
        .filter_map(|pair| pair.trim().split_once('='))
        .map(|(host, user)| (host.trim().to_lowercase(), user.trim().to_string()))
        .filter(|(host, user)| !host.is_empty() && !user.is_empty())
        .collect()
}

pub(crate) fn read_account_bindings(repo: &Repository) -> HashMap<String, String> {
    repo.config()
        .ok()
        .and_then(|c| c.get_string("angkorgit.accounts").ok())
        .map(|raw| parse_account_bindings(&raw))
        .unwrap_or_default()
}

fn prime_account_bindings(repo: Option<&Repository>) {
    let map = repo.map(read_account_bindings).unwrap_or_default();
    REPO_ACCOUNT_BINDINGS.with(|slot| *slot.borrow_mut() = map);
}

fn bound_account(host: &str) -> Option<String> {
    REPO_ACCOUNT_BINDINGS.with(|slot| slot.borrow().get(host).cloned())
}

fn refused_account_hint(offered: &Mutex<Option<(String, String)>>) -> String {
    let Some((host, username)) = offered.lock().ok().and_then(|guard| guard.clone()) else {
        return String::new();
    };
    let _ = super::accounts::mark_unverified(&host, &username);
    format!(" {}", refused_account_message(&host, &username))
}

fn refused_account_message(host: &str, username: &str) -> String {
    format!(
        "The connected {host} account '{username}' was refused — its token may have expired \
         or been revoked. Reconnect it in Settings → Authentication."
    )
}

fn callbacks_for<'a>(remote_url: Option<&str>) -> RemoteCallbacks<'a> {
    if let Some(url) = remote_url {
        super::accounts::keep_http_for_older_accounts(url);
    }
    make_callbacks()
}

pub(crate) fn make_callbacks<'a>() -> RemoteCallbacks<'a> {
    let mut callbacks = RemoteCallbacks::new();
    let attempts = AtomicUsize::new(0);
    let offered_account: Mutex<Option<(String, String)>> = Mutex::new(None);
    let offered_usernames: Mutex<HashSet<String>> = Mutex::new(HashSet::new());
    callbacks.credentials(move |url, username_from_url, allowed| {
        let attempt = attempts.fetch_add(1, Ordering::SeqCst);
        if attempt > 6 {
            return Err(git2::Error::from_str(&format!(
                "authentication rejected for {url} — the server refused the credentials \
                 offered by your SSH agent / git credential helper.{}",
                refused_account_hint(&offered_account)
            )));
        }
        let prefs = prefs_snapshot();
        if allowed.contains(CredentialType::SSH_KEY) {
            let user = username_from_url.unwrap_or("git");
            if attempt == 0 && prefs.use_agent {
                if let Ok(cred) = Cred::ssh_key_from_agent(user) {
                    return Ok(cred);
                }
            }
            let home = home_dir();
            let discovered = discover_ssh_keys(home.as_deref());
            let usable: Vec<PathBuf> =
                ssh_key_candidates(prefs.ssh_key_path.as_deref(), home.as_deref(), &discovered)
                    .into_iter()
                    .filter(|path| path.exists())
                    .collect();
            let index = if prefs.use_agent {
                attempt.saturating_sub(1)
            } else {
                attempt
            };
            if let Some(private) = usable.get(index) {
                let pubkey = PathBuf::from(format!("{}.pub", private.display()));
                let pubkey = if pubkey.exists() { Some(pubkey) } else { None };
                if let Ok(cred) = Cred::ssh_key(user, pubkey.as_deref(), private, None) {
                    return Ok(cred);
                }
            }
        }
        if allowed.contains(CredentialType::USER_PASS_PLAINTEXT) {
            if let Some((host, transport)) = super::accounts::token_target(url) {
                let preferred = bound_account(&host);
                let candidates =
                    super::accounts::candidates(&host, preferred.as_deref(), transport);
                if let Ok(mut offered) = offered_usernames.lock() {
                    if let Some((user, token)) = candidates
                        .into_iter()
                        .find(|(user, _)| !offered.contains(user))
                    {
                        if let Ok(cred) = Cred::userpass_plaintext(&user, &token) {
                            offered.insert(user.clone());
                            if let Ok(mut guard) = offered_account.lock() {
                                *guard = Some((host, user));
                            }
                            return Ok(cred);
                        }
                    }
                }
            }
            if prefs.use_credential_helper {
                if let Some((user, pass)) = credentials_from_git_cli(url, username_from_url) {
                    if let Ok(cred) = Cred::userpass_plaintext(&user, &pass) {
                        return Ok(cred);
                    }
                }
                if let Ok(config) = git2::Config::open_default() {
                    if let Ok(cred) = Cred::credential_helper(&config, url, username_from_url) {
                        return Ok(cred);
                    }
                }
            }
        }
        if allowed.contains(CredentialType::DEFAULT) {
            if let Ok(cred) = Cred::default() {
                return Ok(cred);
            }
        }
        if let Some((host, super::accounts::Transport::Http)) = super::accounts::token_target(url) {
            if let Some(message) = super::accounts::http_blocked_message(&host) {
                return Err(git2::Error::from_str(&message));
            }
        }
        Err(git2::Error::from_str(&format!(
            "no usable authentication for {url} — tried SSH agent, ~/.ssh keys and git \
             credential helpers. Check `git credential fill` works for this remote, or add \
             your key to the SSH agent (ssh-add).{}",
            refused_account_hint(&offered_account)
        )))
    });
    callbacks
}

pub fn list(path: &str) -> AppResult<Vec<RemoteInfo>> {
    let repo = super::repo::open(path)?;
    let names = repo.remotes()?;
    let mut result = Vec::new();
    for name in names.iter().flatten() {
        if let Ok(remote) = repo.find_remote(name) {
            result.push(RemoteInfo {
                name: name.to_string(),
                url: remote.url().unwrap_or("").to_string(),
            });
        }
    }
    Ok(result)
}

pub fn add(path: &str, name: &str, url: &str) -> AppResult<()> {
    let name = name.trim();
    let url = url.trim();
    if name.is_empty() || url.is_empty() {
        return Err(crate::error::AppError::other(
            "remote name and URL are both required",
        ));
    }
    let repo = super::repo::open(path)?;
    if repo.find_remote(name).is_ok() {
        return Err(crate::error::AppError::other(format!(
            "a remote named '{name}' already exists"
        )));
    }
    repo.remote(name, url)?;
    Ok(())
}

pub fn edit(path: &str, name: &str, new_name: &str, url: &str) -> AppResult<()> {
    let new_name = new_name.trim();
    let url = url.trim();
    if new_name.is_empty() || url.is_empty() {
        return Err(crate::error::AppError::other(
            "remote name and URL are both required",
        ));
    }
    let repo = super::repo::open(path)?;
    let mut current = name.to_string();
    if new_name != name {
        let _ = repo.remote_rename(name, new_name)?;
        current = new_name.to_string();
    }
    repo.remote_set_url(&current, url)?;
    Ok(())
}

pub fn remove(path: &str, name: &str) -> AppResult<()> {
    let repo = super::repo::open(path)?;
    repo.remote_delete(name)?;
    Ok(())
}

pub fn fetch(path: &str, remote_name: &str, tags: bool, prune: bool) -> AppResult<OpOutcome> {
    let repo = super::repo::open(path)?;
    prime_account_bindings(Some(&repo));
    let mut remote = repo.find_remote(remote_name)?;
    let mut opts = FetchOptions::new();
    opts.remote_callbacks(callbacks_for(remote.url()));
    if tags {
        opts.download_tags(AutotagOption::All);
    }
    if prune {
        opts.prune(git2::FetchPrune::On);
    }
    remote.fetch(&[] as &[&str], Some(&mut opts), None)?;
    Ok(OpOutcome {
        status: "ok".into(),
        message: format!("Fetched {remote_name}"),
    })
}

pub fn group_update(path: &str, pull: bool) -> AppResult<GroupUpdateResult> {
    group_update_controlled(path, pull, &GroupUpdateControl::default())
}

pub fn group_update_controlled(
    path: &str,
    pull: bool,
    control: &GroupUpdateControl,
) -> AppResult<GroupUpdateResult> {
    let result = group_update_inner(path, pull, control);
    match result {
        Ok(result) => {
            let _ = control.with_active_result(path, || Ok(result.clone()));
            Ok(result)
        }
        Err(_) if control.is_cancelled() && !control.has_completed(path) => Ok(GroupUpdateResult {
            status: "cancelled".into(),
            message: "Cancelled before completing the repository update".into(),
            changes: Vec::new(),
            ..Default::default()
        }),
        Err(error) => Err(error),
    }
}

fn group_update_inner(
    path: &str,
    pull: bool,
    control: &GroupUpdateControl,
) -> AppResult<GroupUpdateResult> {
    control.ensure_active()?;
    let result = |status: &str, message: String| GroupUpdateResult {
        status: status.into(),
        message,
        changes: Vec::new(),
        ..Default::default()
    };
    if pull && super::submodule::is_registered_checkout(Path::new(path))? {
        return Ok(result(
            "skipped",
            "Submodules aren’t updated separately in group operations.".into(),
        ));
    }
    if !Path::new(path).is_dir() {
        return Ok(result(
            "skipped",
            "Repository folder no longer exists".into(),
        ));
    }
    let repo = super::repo::open(path)?;
    if !pull {
        let names: Vec<String> = repo.remotes()?.iter().flatten().map(String::from).collect();
        if names.is_empty() {
            return Ok(result("skipped", "No remotes configured".into()));
        }
        let mut progress = FetchProgress {
            before: Arc::new(fetched_refs(&repo)?),
            succeeded: 0,
            total: names.len(),
            failures: Vec::new(),
        };
        for name in &names {
            if control.is_cancelled() {
                break;
            }
            match group_fetch(&repo, path, name, control, None, Some(&progress)) {
                Ok(_) => progress.succeeded += 1,
                Err(error) => {
                    if !control.is_cancelled() {
                        progress.failures.push(format!("{name}: {error}"));
                    }
                }
            }
            if control.is_cancelled() {
                if let Some(saved) = control.fetch_progress(path) {
                    progress = saved;
                }
                break;
            }
            control.record_fetch(path, progress.clone())?;
        }
        return fetch_progress_result(&repo, &progress, control.is_cancelled());
    }

    if repo.is_bare() {
        return Ok(result(
            "skipped",
            "Bare repository has no working tree".into(),
        ));
    }
    if repo.state() != git2::RepositoryState::Clean {
        return Ok(result(
            "skipped",
            "An unfinished Git operation is in progress".into(),
        ));
    }
    if repo.head_detached()? {
        return Ok(result("skipped", "HEAD is detached".into()));
    }
    let head = match repo.head() {
        Ok(head) => head,
        Err(error) if error.code() == git2::ErrorCode::UnbornBranch => {
            return Ok(result("skipped", "Branch has no commits yet".into()));
        }
        Err(error) => return Err(error.into()),
    };
    let refname = head
        .name()
        .ok_or_else(|| AppError::other("Invalid HEAD name"))?
        .to_string();
    let branch_name = head.shorthand().unwrap_or(&refname).to_string();
    let merge_ref = match repo.branch_upstream_merge(&refname) {
        Ok(name) => name
            .as_str()
            .ok_or_else(|| AppError::other("Invalid upstream merge ref"))?
            .to_string(),
        Err(error) if error.code() == git2::ErrorCode::NotFound => {
            return Ok(result(
                "skipped",
                format!("{branch_name} has no upstream configured"),
            ));
        }
        Err(error) => return Err(error.into()),
    };
    let remote = match repo.branch_upstream_remote(&refname) {
        Ok(remote) => remote,
        Err(error) if error.code() == git2::ErrorCode::NotFound => {
            return Ok(result(
                "skipped",
                format!("{branch_name} has no upstream configured"),
            ));
        }
        Err(error) => return Err(error.into()),
    };
    let remote = remote
        .as_str()
        .ok_or_else(|| AppError::other("Invalid upstream remote"))?;
    let tracking_ref = if remote == "." {
        Some(merge_ref.clone())
    } else {
        match repo.find_remote(remote) {
            Ok(_) => match repo.branch_upstream_name(&refname) {
                Ok(name) => Some(
                    name.as_str()
                        .ok_or_else(|| AppError::other("Invalid upstream name"))?
                        .to_string(),
                ),
                Err(error) if error.code() == git2::ErrorCode::NotFound => None,
                Err(error) => return Err(error.into()),
            },
            Err(error)
                if matches!(
                    error.code(),
                    git2::ErrorCode::NotFound | git2::ErrorCode::InvalidSpec
                ) =>
            {
                None
            }
            Err(error) => return Err(error.into()),
        }
    };
    let upstream_ref = tracking_ref.as_deref().unwrap_or(&merge_ref);
    let old = head.peel_to_commit()?.id();
    let submodules = super::submodule::at_recorded_commit(&repo);
    let fetched = if remote != "." {
        match group_fetch(
            &repo,
            path,
            remote,
            control,
            Some((&merge_ref, tracking_ref.as_deref())),
            None,
        ) {
            Ok(oid) => oid,
            Err(error) => {
                if matches!(&error, AppError::Git(error) if error.code() == git2::ErrorCode::NotFound)
                {
                    return Ok(result(
                        "skipped",
                        format!("Configured upstream {upstream_ref} is missing on remote {remote}"),
                    ));
                }
                return Err(error);
            }
        }
    } else {
        None
    };
    control.ensure_active()?;
    let target = match fetched {
        Some(oid) => repo.find_commit(oid)?,
        None => match repo.find_reference(upstream_ref) {
            Ok(reference) => reference.peel_to_commit()?,
            Err(error) if error.code() == git2::ErrorCode::NotFound => {
                return Ok(result(
                    "skipped",
                    format!("Configured upstream {upstream_ref} is missing after fetch"),
                ));
            }
            Err(error) => return Err(error.into()),
        },
    };
    let new = target.id();
    let (ahead, behind) = repo.graph_ahead_behind(old, new)?;
    if behind == 0 {
        return Ok(result(
            "up_to_date",
            if ahead == 0 {
                format!("{branch_name} is already up to date")
            } else {
                format!("{branch_name} is ahead by {ahead} commit(s); nothing to pull")
            },
        ));
    }
    if ahead > 0 {
        return Ok(result("skipped", format!("{branch_name} has diverged ({ahead} ahead, {behind} behind); fast-forward unavailable")));
    }
    if !submodules.is_empty() {
        super::submodule::download_missing(&repo, &target.tree()?, &submodules, &|| {
            !control.is_cancelled()
        });
        control.ensure_active()?;
    }
    let current = repo.head()?;
    if current.name() != Some(refname.as_str())
        || current.target() != Some(old)
        || repo.state() != git2::RepositoryState::Clean
    {
        return Ok(result(
            "skipped",
            "Repository changed during fetch; try again".into(),
        ));
    }
    let checkout = control.with_active_result(path, || {
        super::branch::set_orig_head(&repo, old)?;
        let mut checkout = CheckoutBuilder::new();
        checkout.safe();
        if let Err(error) = repo.checkout_tree(target.as_object(), Some(&mut checkout)) {
            if error.code() == git2::ErrorCode::Conflict {
                return Ok(result(
                    "skipped",
                    format!("Local changes prevent checkout: {error}"),
                ));
            }
            return Err(error.into());
        }
        repo.find_reference(&refname)
            .and_then(|mut reference| {
                reference.set_target(new, &format!("pull: fast-forward to {upstream_ref}"))
            })
            .map_err(|error| {
                AppError::other(format!(
                    "Checkout completed, but branch update failed for {branch_name}: {error}. \
                 The working tree is at {new}; the branch may still point at {old}. \
                 Inspect HEAD and working-tree changes before retrying."
                ))
            })?;
        super::submodule::follow_recorded(path, &submodules, false);
        let hook_warnings = super::hooks::run_post_watched(
            &repo,
            &[PostHook::Merge],
            control.skips_hooks(),
            super::hooks::Watch::track_background(&|hook| {
                control.record_background_hook(path, hook);
            }),
        );
        Ok(GroupUpdateResult {
            status: "ok".into(),
            message: format!("Fast-forwarded {branch_name} by {behind} commit(s)"),
            changes: vec![RefMovement {
                name: branch_name,
                old_oid: Some(old.to_string()),
                new_oid: Some(new.to_string()),
                commits: Some(behind),
            }],
            hook_warnings,
        })
    });
    checkout
}

fn group_fetch(
    repo: &Repository,
    path: &str,
    name: &str,
    control: &GroupUpdateControl,
    upstream: Option<(&str, Option<&str>)>,
    progress: Option<&FetchProgress>,
) -> AppResult<Option<git2::Oid>> {
    control.ensure_active()?;
    prime_account_bindings(Some(repo));
    let (mut remote, anonymous) = match repo.find_remote(name) {
        Ok(remote) => (remote, false),
        Err(error)
            if matches!(
                error.code(),
                git2::ErrorCode::NotFound | git2::ErrorCode::InvalidSpec
            ) && upstream.is_some() =>
        {
            (repo.remote_anonymous(name)?, true)
        }
        Err(error) => return Err(error.into()),
    };
    static NEXT_FETCH: AtomicUsize = AtomicUsize::new(0);
    let temporary = upstream
        .is_some_and(|(_, target)| target.is_none())
        .then(|| {
            format!(
                "refs/angkorgit/group-pull/{}-{}",
                std::process::id(),
                NEXT_FETCH.fetch_add(1, Ordering::Relaxed)
            )
        });
    let upstream = upstream.map(|(source, target)| {
        let target = target
            .or(temporary.as_deref())
            .expect("upstream fetch has a destination");
        (source, target)
    });
    let mut callbacks = callbacks_for(remote.url());
    callbacks.transfer_progress(|_| !control.is_cancelled());
    callbacks.sideband_progress(|_| !control.is_cancelled());
    let mut options = FetchOptions::new();
    options.remote_callbacks(callbacks);
    let refspecs: Vec<String> = upstream
        .map(|(source, target)| format!("+{source}:{target}"))
        .into_iter()
        .collect();
    remote.download(&refspecs, Some(&mut options))?;
    remote.disconnect()?;
    let mut apply = || -> AppResult<()> {
        let received = AtomicBool::new(upstream.is_none());
        let mut updates = RemoteCallbacks::new();
        updates.update_tips(|name, _, _| {
            if upstream.is_some_and(|(_, target)| name == target) {
                received.store(true, Ordering::SeqCst);
            }
            true
        });
        remote.update_tips(
            Some(&mut updates),
            git2::RemoteUpdateFlags::UPDATE_FETCHHEAD | git2::RemoteUpdateFlags::REPORT_UNCHANGED,
            AutotagOption::Unspecified,
            None,
        )?;
        if !received.load(Ordering::SeqCst) {
            return Err(git2::Error::new(
                git2::ErrorCode::NotFound,
                git2::ErrorClass::Reference,
                "Configured upstream was not received from the remote",
            )
            .into());
        }
        if !anonymous {
            let config = repo.config()?;
            let prune = match config.get_bool(&format!("remote.{name}.prune")) {
                Ok(prune) => prune,
                Err(error) if error.code() == git2::ErrorCode::NotFound => {
                    config.get_bool("fetch.prune").unwrap_or(false)
                }
                Err(error) => return Err(error.into()),
            };
            if prune {
                remote.prune(None)?;
            }
        }
        Ok(())
    };
    control.with_active(|| {
        let applied = apply();
        let oid = upstream.and_then(|(_, target)| {
            repo.find_reference(target)
                .ok()
                .and_then(|reference| reference.target())
        });
        if let Some(temporary) = &temporary {
            match repo.find_reference(temporary) {
                Ok(mut reference) => reference.delete()?,
                Err(error) if error.code() == git2::ErrorCode::NotFound => {}
                Err(error) => return Err(error.into()),
            }
        }
        if let Some(progress) = progress {
            let mut progress = progress.clone();
            match &applied {
                Ok(()) => progress.succeeded += 1,
                Err(error) => progress.failures.push(format!("{name}: {error}")),
            }
            control.record_fetch(path, progress)?;
        }
        applied?;
        Ok(oid)
    })
}

pub(super) fn fetch_progress_result(
    repo: &Repository,
    progress: &FetchProgress,
    cancelled: bool,
) -> AppResult<GroupUpdateResult> {
    let changes = ref_movements(repo, &progress.before)?;
    Ok(fetch_progress_summary(progress, cancelled, changes))
}

pub(super) fn fetch_progress_summary(
    progress: &FetchProgress,
    cancelled: bool,
    changes: Vec<RefMovement>,
) -> GroupUpdateResult {
    let status = if progress.succeeded == progress.total {
        "ok"
    } else if progress.succeeded > 0 || !changes.is_empty() {
        "partial"
    } else if !progress.failures.is_empty() {
        "failed"
    } else if cancelled {
        "cancelled"
    } else {
        "failed"
    };
    let mut message = format!(
        "Fetched {} of {} remotes",
        progress.succeeded, progress.total
    );
    if cancelled && progress.succeeded < progress.total {
        message.push_str(" before cancellation");
    }
    if !progress.failures.is_empty() {
        message.push_str(&format!(". Failed: {}", progress.failures.join("; ")));
    }
    GroupUpdateResult {
        status: status.into(),
        message,
        changes,
        ..Default::default()
    }
}

fn ref_movements(
    repo: &Repository,
    before: &HashMap<String, git2::Oid>,
) -> AppResult<Vec<RefMovement>> {
    let after = fetched_refs(repo)?;
    let mut keys: Vec<_> = before.keys().chain(after.keys()).cloned().collect();
    keys.sort();
    keys.dedup();
    let changes = keys
        .into_iter()
        .filter_map(|name| {
            let old = before.get(&name).copied();
            let new = after.get(&name).copied();
            if old == new {
                return None;
            }
            Some(RefMovement {
                name,
                old_oid: old.map(|oid| oid.to_string()),
                new_oid: new.map(|oid| oid.to_string()),
                commits: old
                    .zip(new)
                    .and_then(|(old, new)| repo.graph_ahead_behind(new, old).ok())
                    .map(|(ahead, _)| ahead),
            })
        })
        .collect();
    Ok(changes)
}

fn fetched_refs(repo: &Repository) -> AppResult<HashMap<String, git2::Oid>> {
    let mut refs = HashMap::new();
    for reference in repo.references()? {
        let reference = reference?;
        if reference.is_remote() || reference.is_tag() {
            if let (Some(name), Some(oid)) = (reference.name(), reference.target()) {
                refs.insert(name.to_string(), oid);
            }
        }
    }
    Ok(refs)
}

pub fn pull(path: &str, remote_name: &str, mode: Option<&str>) -> AppResult<OpOutcome> {
    pull_with_hooks(path, remote_name, mode, &mut PostHooks::off())
}

pub(crate) fn pull_with_hooks(
    path: &str,
    remote_name: &str,
    mode: Option<&str>,
    hooks: &mut PostHooks,
) -> AppResult<OpOutcome> {
    fetch(path, remote_name, false, false)?;

    let repo = super::repo::open(path)?;
    let head = repo.head()?;
    let branch_name = head
        .shorthand()
        .ok_or_else(|| AppError::other("HEAD is detached; cannot pull"))?
        .to_string();
    let branch = repo.find_branch(&branch_name, git2::BranchType::Local)?;
    let upstream_name = pull_source(&repo, &branch, &branch_name, remote_name)?;
    let upstream = repo.find_branch(&upstream_name, git2::BranchType::Remote)?;
    let local_oid = branch
        .get()
        .target()
        .ok_or_else(|| AppError::other("branch has no target"))?;
    let upstream_oid = upstream
        .get()
        .target()
        .ok_or_else(|| AppError::other("upstream has no target"))?;
    let (ahead, behind) = repo.graph_ahead_behind(local_oid, upstream_oid)?;
    let rebase = match mode {
        Some("rebase") => true,
        Some(_) => false,
        None => pull_rebase_configured(&repo),
    };
    drop(upstream);
    drop(branch);
    drop(head);
    drop(repo);

    if rebase && ahead > 0 && behind > 0 {
        return super::branch::rebase_with_hooks(path, &upstream_name, hooks);
    }
    let outcome = super::branch::merge(path, &upstream_name, false)?;
    if let Some(hook) = PostHook::merged(&outcome) {
        hooks.later(hook);
    }
    Ok(outcome)
}

pub(super) fn pull_source(
    repo: &Repository,
    branch: &git2::Branch,
    branch_name: &str,
    remote_name: &str,
) -> AppResult<String> {
    if let Ok(upstream) = branch.upstream() {
        let tracked_remote = branch
            .get()
            .name()
            .and_then(|refname| repo.branch_upstream_remote(refname).ok())
            .and_then(|buf| buf.as_str().map(str::to_string));
        if tracked_remote.as_deref() == Some(remote_name) {
            return Ok(upstream
                .name()?
                .ok_or_else(|| AppError::other("invalid upstream name"))?
                .to_string());
        }
    }
    let same_name = format!("{remote_name}/{branch_name}");
    if repo
        .find_branch(&same_name, git2::BranchType::Remote)
        .is_ok()
    {
        return Ok(same_name);
    }
    Err(AppError::other(format!(
        "{remote_name} has no branch {branch_name}"
    )))
}

pub(super) fn pull_rebase_configured(repo: &Repository) -> bool {
    repo.config()
        .ok()
        .and_then(|config| config.get_string("pull.rebase").ok())
        .map(|value| {
            let value = value.trim().to_ascii_lowercase();
            !(value.is_empty() || matches!(value.as_str(), "false" | "no" | "off" | "0"))
        })
        .unwrap_or(false)
}

fn local_tag_names(repo: &Repository) -> AppResult<Vec<String>> {
    let mut names = Vec::new();
    repo.tag_foreach(|_oid, name_bytes| {
        let full = String::from_utf8_lossy(name_bytes);
        if let Some(name) = full.strip_prefix("refs/tags/") {
            if !name.is_empty() && !name.contains(':') && !name.contains('\0') {
                names.push(name.to_string());
            }
        }
        true
    })?;
    Ok(names)
}

pub(crate) fn push_refspecs(branch: &str, force: bool, tags: &[String]) -> Vec<String> {
    let prefix = if force { "+" } else { "" };
    let mut refspecs = vec![format!("{prefix}refs/heads/{branch}:refs/heads/{branch}")];
    for tag in tags {
        refspecs.push(format!("refs/tags/{tag}:refs/tags/{tag}"));
    }
    refspecs
}

pub fn push(
    path: &str,
    remote_name: &str,
    branch: Option<&str>,
    force: bool,
    with_tags: bool,
    set_upstream: bool,
    no_verify: bool,
) -> AppResult<OpOutcome> {
    let repo = super::repo::open(path)?;
    let branch_name = match branch {
        Some(name) => name.to_string(),
        None => repo
            .head()?
            .shorthand()
            .ok_or_else(|| AppError::other("HEAD is detached; cannot push"))?
            .to_string(),
    };

    let tags = if with_tags {
        local_tag_names(&repo)?
    } else {
        Vec::new()
    };
    let refspecs = push_refspecs(&branch_name, force, &tags);

    let track_upstream = |repo: &Repository| -> AppResult<()> {
        if set_upstream {
            let mut branch = repo.find_branch(&branch_name, git2::BranchType::Local)?;
            branch.set_upstream(Some(&format!("{remote_name}/{branch_name}")))?;
        }
        Ok(())
    };
    let mut remote = repo.find_remote(remote_name)?;
    let pre_push = PrePush::prepare(&repo, &remote, no_verify)?;
    if !with_tags && tracking_ref_matches(&repo, remote_name, &branch_name) {
        pre_push.run(&repo, &[])?;
        track_upstream(&repo)?;
        return Ok(with_hook_warning(
            OpOutcome {
                status: "up_to_date".into(),
                message: format!("{branch_name} is already up to date on {remote_name}"),
            },
            &pre_push,
        ));
    }

    send(&repo, &mut remote, remote_name, &refspecs, &pre_push)?;
    track_upstream(&repo)?;

    Ok(with_hook_warning(
        OpOutcome {
            status: "ok".into(),
            message: format!(
                "Pushed {branch_name} to {remote_name}{}",
                if force { " (forced)" } else { "" }
            ),
        },
        &pre_push,
    ))
}

pub fn push_specs(
    path: &str,
    remote_name: &str,
    refspecs: &[String],
    no_verify: bool,
) -> AppResult<OpOutcome> {
    push_specs_as(
        path,
        remote_name,
        refspecs,
        no_verify,
        format!("Pushed to {remote_name}"),
    )
}

fn push_specs_as(
    path: &str,
    remote_name: &str,
    refspecs: &[String],
    no_verify: bool,
    done: String,
) -> AppResult<OpOutcome> {
    let repo = super::repo::open(path)?;
    let mut remote = repo.find_remote(remote_name)?;
    let pre_push = PrePush::prepare(&repo, &remote, no_verify)?;
    send(&repo, &mut remote, remote_name, refspecs, &pre_push)?;
    Ok(with_hook_warning(
        OpOutcome {
            status: "ok".into(),
            message: done,
        },
        &pre_push,
    ))
}

fn with_hook_warning(outcome: OpOutcome, pre_push: &PrePush) -> OpOutcome {
    match &pre_push.warning {
        Some(warning) => OpOutcome {
            status: "hooks_skipped".into(),
            message: format!("{}. {warning}", outcome.message),
        },
        None => outcome,
    }
}

fn forced_refs(refspecs: &[String]) -> HashSet<String> {
    refspecs
        .iter()
        .filter_map(|spec| spec.strip_prefix('+'))
        .filter_map(|spec| spec.split_once(':').map(|(_, dst)| dst.to_string()))
        .collect()
}

fn send(
    repo: &Repository,
    remote: &mut git2::Remote<'_>,
    remote_name: &str,
    refspecs: &[String],
    pre_push: &PrePush,
) -> AppResult<()> {
    prime_account_bindings(Some(repo));
    let hook_failure: RefCell<Option<AppError>> = RefCell::new(None);
    let approved: RefCell<Option<String>> = RefCell::new(None);
    let mut sent = send_once(repo, remote, refspecs, pre_push, &hook_failure, &approved);
    if sent.as_ref().is_err_and(connection_broke) && approved.borrow().is_some() {
        sent = send_once(repo, remote, refspecs, pre_push, &hook_failure, &approved);
    }
    if let Some(error) = hook_failure.take() {
        return Err(error);
    }
    let (rejected, server_said) = sent?;
    if !rejected.is_empty() {
        return Err(AppError::other(rejection_message(
            remote_name,
            &rejected,
            &server_lines(&server_said),
        )));
    }
    Ok(())
}

fn connection_broke(error: &git2::Error) -> bool {
    matches!(
        error.class(),
        git2::ErrorClass::Net
            | git2::ErrorClass::Os
            | git2::ErrorClass::Ssh
            | git2::ErrorClass::Http
            | git2::ErrorClass::Ssl
    )
}

fn already_approved(approved: &Option<String>, input: &str) -> bool {
    approved
        .as_deref()
        .is_some_and(|seen| input.lines().all(|line| seen.lines().any(|ok| ok == line)))
}

type Sent = (Vec<(String, String)>, Vec<u8>);

fn send_once(
    repo: &Repository,
    remote: &mut git2::Remote<'_>,
    refspecs: &[String],
    pre_push: &PrePush,
    hook_failure: &RefCell<Option<AppError>>,
    approved: &RefCell<Option<String>>,
) -> Result<Sent, git2::Error> {
    let rejected: Arc<Mutex<Vec<(String, String)>>> = Default::default();
    let server_said: Arc<Mutex<Vec<u8>>> = Default::default();
    let forced = forced_refs(refspecs);
    let mut callbacks = callbacks_for(remote.pushurl().or(remote.url()));
    {
        let rejected = Arc::clone(&rejected);
        callbacks.push_update_reference(move |refname, status| {
            if let Some(reason) = status {
                rejected
                    .lock()
                    .unwrap()
                    .push((refname.to_string(), reason.to_string()));
            }
            Ok(())
        });
        let server_said = Arc::clone(&server_said);
        callbacks.sideband_progress(move |data| {
            let mut buffer = server_said.lock().unwrap();
            if buffer.len() < SERVER_MESSAGE_CAP {
                buffer.extend_from_slice(data);
            }
            true
        });
    }
    if pre_push.active() {
        callbacks.push_negotiation(|updates| {
            let refs: Vec<PushedRef> = updates
                .iter()
                .map(|update| {
                    let remote_ref =
                        String::from_utf8_lossy(update.dst_refname_bytes()).into_owned();
                    PushedRef {
                        local_ref: String::from_utf8_lossy(update.src_refname_bytes()).into_owned(),
                        local: update.dst(),
                        force: forced.contains(&remote_ref),
                        remote_ref,
                        remote: update.src(),
                    }
                })
                .collect();
            let input = pre_push_input(repo, &refs);
            if already_approved(&approved.borrow(), &input) {
                return Ok(());
            }
            pre_push.run_input(repo, &input).map_err(|error| {
                *hook_failure.borrow_mut() = Some(error);
                git2::Error::from_str("the pre-push hook stopped the push")
            })?;
            *approved.borrow_mut() = Some(input);
            Ok(())
        });
    }
    let mut opts = PushOptions::new();
    opts.remote_callbacks(callbacks);
    let specs: Vec<&str> = refspecs.iter().map(String::as_str).collect();
    remote.push(&specs, Some(&mut opts))?;
    let rejected = std::mem::take(&mut *rejected.lock().unwrap());
    let server_said = std::mem::take(&mut *server_said.lock().unwrap());
    Ok((rejected, server_said))
}

const SERVER_MESSAGE_CAP: usize = 8 * 1024;
const SERVER_MESSAGE_LINES: usize = 12;

pub(crate) fn server_lines(raw: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(raw);
    let mut lines: Vec<String> = Vec::new();
    for line in text.split(['\n', '\r']) {
        let line = line.trim();
        let line = line.strip_prefix("remote:").map(str::trim).unwrap_or(line);
        let line = line.trim_matches(|c: char| c == '=' || c == '-' || c == '*' || c == '!');
        let line = line.trim();
        if line.is_empty() || lines.last().is_some_and(|last| last == line) {
            continue;
        }
        lines.push(line.to_string());
        if lines.len() == SERVER_MESSAGE_LINES {
            break;
        }
    }
    lines
}

pub(crate) fn rejection_message(
    remote_name: &str,
    rejected: &[(String, String)],
    server_said: &[String],
) -> String {
    let describe = |(refname, reason): &(String, String)| {
        let (kind, name) = if let Some(tag) = refname.strip_prefix("refs/tags/") {
            ("tag", tag)
        } else if let Some(branch) = refname.strip_prefix("refs/heads/") {
            ("branch", branch)
        } else {
            ("ref", refname.as_str())
        };
        format!("{kind} {name} ({reason})")
    };
    let list = rejected.iter().map(describe).collect::<Vec<_>>().join(", ");
    let mut message = format!(
        "{remote_name} rejected {list}. Nothing else from this push was rolled back; fix the \
         rejected ref and push again."
    );
    if !server_said.is_empty() {
        message.push_str("\nThe server said:\n");
        message.push_str(&server_said.join("\n"));
    }
    message
}

fn tracking_ref_matches(repo: &Repository, remote_name: &str, branch_name: &str) -> bool {
    let tip = |name: String| repo.find_reference(&name).ok().and_then(|r| r.target());
    let local = tip(format!("refs/heads/{branch_name}"));
    local.is_some() && local == tip(format!("refs/remotes/{remote_name}/{branch_name}"))
}

pub(crate) fn pull_branch_with_hooks(
    path: &str,
    branch_name: &str,
    hooks: &mut PostHooks,
) -> AppResult<OpOutcome> {
    let (upstream_name, remote_name) = {
        let repo = super::repo::open(path)?;
        let branch = repo.find_branch(branch_name, git2::BranchType::Local)?;
        let upstream = branch.upstream().map_err(|_| {
            AppError::other(format!("branch {branch_name} has no upstream to pull from"))
        })?;
        let upstream_name = upstream
            .name()?
            .ok_or_else(|| AppError::other("invalid upstream name"))?
            .to_string();
        let remote_name = upstream_name
            .split('/')
            .next()
            .unwrap_or("origin")
            .to_string();
        (upstream_name, remote_name)
    };

    fetch(path, &remote_name, false, false)?;

    let repo = super::repo::open(path)?;
    let is_head = repo
        .head()
        .ok()
        .and_then(|h| h.shorthand().map(String::from))
        .as_deref()
        == Some(branch_name);
    if is_head {
        let outcome = super::branch::merge(path, &upstream_name, false)?;
        if let Some(hook) = PostHook::merged(&outcome) {
            hooks.later(hook);
        }
        return Ok(outcome);
    }

    let branch = repo.find_branch(branch_name, git2::BranchType::Local)?;
    let upstream = branch.upstream()?;
    let local_oid = branch
        .get()
        .target()
        .ok_or_else(|| AppError::other("branch has no target"))?;
    let upstream_oid = upstream
        .get()
        .target()
        .ok_or_else(|| AppError::other("upstream has no target"))?;

    if local_oid == upstream_oid {
        return Ok(OpOutcome {
            status: "up_to_date".into(),
            message: format!("{branch_name} is already up to date"),
        });
    }
    let (ahead, behind) = repo.graph_ahead_behind(local_oid, upstream_oid)?;
    if behind == 0 {
        return Ok(OpOutcome {
            status: "up_to_date".into(),
            message: format!("{branch_name} is ahead of {upstream_name} — nothing to pull"),
        });
    }
    if ahead > 0 {
        return Err(AppError::other(format!(
            "{branch_name} has diverged from {upstream_name} — check it out to merge"
        )));
    }
    let mut reference = repo.find_reference(&format!("refs/heads/{branch_name}"))?;
    reference.set_target(
        upstream_oid,
        &format!("pull: fast-forward to {upstream_name}"),
    )?;
    Ok(OpOutcome {
        status: "fast_forward".into(),
        message: format!("Fast-forwarded {branch_name} to {upstream_name}"),
    })
}

const PR_HEAD_TMP_REF: &str = "refs/angkorgit/pr-head";

pub fn checkout_remote_ref(
    path: &str,
    remote_name: &str,
    source_ref: &str,
    local_branch: &str,
    track: bool,
) -> AppResult<()> {
    if !source_ref.starts_with("refs/") {
        return Err(AppError::other(
            "the source ref must be fully qualified (refs/…)",
        ));
    }
    let branch_ref = format!("refs/heads/{local_branch}");
    if !git2::Reference::is_valid_name(&branch_ref) {
        return Err(AppError::other(format!(
            "'{local_branch}' is not a valid branch name"
        )));
    }

    let repo = super::repo::open(path)?;
    prime_account_bindings(Some(&repo));

    if track {
        let refspec = format!("+{source_ref}:refs/remotes/{remote_name}/{local_branch}");
        let mut remote = repo.find_remote(remote_name)?;
        let mut opts = FetchOptions::new();
        opts.remote_callbacks(callbacks_for(remote.url()));
        remote.fetch(&[refspec.as_str()], Some(&mut opts), None)?;
        drop(remote);
        let target = repo
            .find_reference(&format!("refs/remotes/{remote_name}/{local_branch}"))?
            .peel_to_commit()?
            .id();
        point_branch_and_checkout(&repo, local_branch, target)?;
        let mut branch = repo.find_branch(local_branch, git2::BranchType::Local)?;
        branch.set_upstream(Some(&format!("{remote_name}/{local_branch}")))?;
        return Ok(());
    }

    {
        let refspec = format!("+{source_ref}:{PR_HEAD_TMP_REF}");
        let mut remote = repo.find_remote(remote_name)?;
        let mut opts = FetchOptions::new();
        opts.remote_callbacks(callbacks_for(remote.url()));
        remote.fetch(&[refspec.as_str()], Some(&mut opts), None)?;
    }
    let target = repo.find_reference(PR_HEAD_TMP_REF)?.peel_to_commit()?.id();
    let result = point_branch_and_checkout(&repo, local_branch, target);
    if let Ok(mut tmp) = repo.find_reference(PR_HEAD_TMP_REF) {
        let _ = tmp.delete();
    }
    result
}

fn point_branch_and_checkout(
    repo: &Repository,
    local_branch: &str,
    target: git2::Oid,
) -> AppResult<()> {
    let branch_ref = format!("refs/heads/{local_branch}");
    if let Some(current) = repo
        .find_reference(&branch_ref)
        .ok()
        .and_then(|reference| reference.target())
    {
        if current != target && !repo.graph_descendant_of(target, current)? {
            return Err(AppError::other(format!(
                "local branch {local_branch} has commits that are not on the pull request — \
                 delete or rename it first"
            )));
        }
    }
    let commit = repo.find_commit(target)?;
    let mut builder = CheckoutBuilder::new();
    builder.safe();
    repo.checkout_tree(commit.as_object(), Some(&mut builder))?;
    repo.reference(&branch_ref, target, true, "pull request checkout")?;
    repo.set_head(&branch_ref)?;
    Ok(())
}

pub fn push_tag(path: &str, remote_name: &str, tag: &str, no_verify: bool) -> AppResult<OpOutcome> {
    push_specs_as(
        path,
        remote_name,
        &[format!("refs/tags/{tag}:refs/tags/{tag}")],
        no_verify,
        format!("Pushed tag {tag} to {remote_name}"),
    )
}

pub fn clone(
    url: &str,
    into: &str,
    branch: Option<&str>,
    account: Option<&AccountRef>,
    on_progress: impl Fn(u32) + Send,
) -> AppResult<String> {
    prime_account_bindings(None);
    let saved = account
        .map(|account| {
            let (account, token) = account.with_token()?;
            SavedClone::new(&account, token, url)
        })
        .transpose()?;
    let repo = clone_repository(url, Path::new(into), branch, saved, on_progress)?;
    let root = repo
        .workdir()
        .unwrap_or_else(|| repo.path())
        .to_string_lossy()
        .trim_end_matches('/')
        .to_string();
    Ok(root)
}

struct SavedClone {
    url: reqwest::Url,
    account: AccountRef,
    token: String,
}

impl SavedClone {
    fn new(account: &AccountInfo, token: String, url: &str) -> AppResult<Self> {
        let url = accounts::clone_url(account, url).ok_or_else(|| {
            AppError::other("The clone URL does not match the selected saved account.")
        })?;
        Ok(Self {
            url,
            account: AccountRef {
                host: account.host.clone(),
                username: account.username.clone(),
            },
            token,
        })
    }

    fn callbacks(self) -> RemoteCallbacks<'static> {
        let mut callbacks = RemoteCallbacks::new();
        let mut offered = false;
        callbacks.credentials(move |url, _, allowed| {
            if reqwest::Url::parse(url).is_ok_and(|url| url.origin() == self.url.origin())
                && allowed.contains(CredentialType::USER_PASS_PLAINTEXT)
            {
                if offered {
                    return Err(git2::Error::new(
                        git2::ErrorCode::Auth,
                        git2::ErrorClass::Http,
                        format!(
                            "This repository refused the saved account {} on {}. Check repository access or reconnect the account in Settings → Authentication.",
                            self.account.username, self.account.host
                        ),
                    ));
                }
                let credential = Cred::userpass_plaintext(&self.account.username, &self.token)?;
                offered = true;
                return Ok(credential);
            }
            Err(git2::Error::from_str(&format!(
                "Could not authenticate with {} on {}. Check repository access or reconnect the account in Settings → Authentication.",
                self.account.username, self.account.host
            )))
        });
        callbacks
    }
}

fn clone_repository(
    url: &str,
    into: &Path,
    branch: Option<&str>,
    saved: Option<SavedClone>,
    on_progress: impl Fn(u32) + Send,
) -> AppResult<Repository> {
    let mut builder = git2::build::RepoBuilder::new();
    let mut opts = FetchOptions::new();
    let saved_url = saved.as_ref().map(|saved| saved.url.to_string());
    let mut callbacks = if let Some(saved) = saved {
        let host = accounts::host_of_url(saved.url.as_str()).expect("saved clone URL has a host");
        let binding = format!("{host}={}", saved.account.username);
        builder.remote_create(move |repo, name, url| {
            repo.config()?
                .open_level(git2::ConfigLevel::Local)?
                .set_str("angkorgit.accounts", &binding)?;
            repo.remote(name, url)
        });
        opts.follow_redirects(RemoteRedirect::None);
        saved.callbacks()
    } else {
        callbacks_for(Some(url))
    };
    let mut last_pct: Option<u32> = None;
    callbacks.transfer_progress(move |stats| {
        let total = stats.total_objects().max(1);
        let pct = (stats.received_objects() * 100 / total) as u32;
        if last_pct != Some(pct) {
            last_pct = Some(pct);
            on_progress(pct);
        }
        true
    });
    opts.remote_callbacks(callbacks);
    builder.fetch_options(opts);
    if let Some(branch) = branch {
        builder.branch(branch);
    }

    Ok(builder.clone(saved_url.as_deref().unwrap_or(url), into)?)
}

#[allow(dead_code)]
pub fn checkout_head_force(repo: &Repository) -> AppResult<()> {
    let mut builder = CheckoutBuilder::new();
    builder.force();
    repo.checkout_head(Some(&mut builder))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejection_message_names_each_ref_like_git_does() {
        let message = super::rejection_message(
            "origin",
            &[
                ("refs/tags/v1.0".to_string(), "already exists".to_string()),
                (
                    "refs/heads/main".to_string(),
                    "non-fast-forward".to_string(),
                ),
            ],
            &[],
        );
        assert!(
            message.starts_with(
                "origin rejected tag v1.0 (already exists), branch main (non-fast-forward)"
            ),
            "{message}"
        );
        assert!(!message.contains("refs/"));
        assert!(!message.contains("The server said"));
    }

    #[test]
    fn rejection_message_quotes_what_the_server_said() {
        let said = super::server_lines(
            b"remote: \nremote: error: GH006: Protected branch update failed for refs/heads/main.\r\n\
              remote: error: GH006: Protected branch update failed for refs/heads/main.\n\
              remote: ----------------------------------------------------------\n\
              remote: error: Changes must be made through a pull request.\n\n",
        );
        assert_eq!(
            said,
            vec![
                "error: GH006: Protected branch update failed for refs/heads/main.".to_string(),
                "error: Changes must be made through a pull request.".to_string(),
            ]
        );
        let message = super::rejection_message(
            "origin",
            &[(
                "refs/heads/main".to_string(),
                "pre-receive hook declined".to_string(),
            )],
            &said,
        );
        assert!(message.starts_with("origin rejected branch main (pre-receive hook declined)."));
        assert!(message.ends_with(
            "The server said:\nerror: GH006: Protected branch update failed for refs/heads/main.\n\
             error: Changes must be made through a pull request."
        ));
    }

    #[test]
    fn server_lines_cap_the_quoted_output() {
        let noisy = (0..40).map(|i| format!("line {i}\n")).collect::<String>();
        let said = super::server_lines(noisy.as_bytes());
        assert_eq!(said.len(), super::SERVER_MESSAGE_LINES);
        assert_eq!(said[0], "line 0");
        assert!(super::server_lines(b"\n   \n=====\n").is_empty());
    }

    use super::*;

    fn home() -> PathBuf {
        PathBuf::from("/Users/tester")
    }

    #[test]
    fn parses_account_bindings_from_repo_config() {
        let map = parse_account_bindings("github.com=dara-work, gitlab.com=dara");
        assert_eq!(map.get("github.com"), Some(&"dara-work".to_string()));
        assert_eq!(map.get("gitlab.com"), Some(&"dara".to_string()));
    }

    #[test]
    fn ignores_malformed_account_bindings() {
        let map = parse_account_bindings("nonsense,=user,host=, GitHub.com=Dara ");
        assert_eq!(map.len(), 1);
        assert_eq!(map.get("github.com"), Some(&"Dara".to_string()));
    }

    #[test]
    fn generation_uses_the_base_name_when_it_is_free() {
        let base = PathBuf::from("/Users/tester/.ssh/angkorgit_rsa");
        assert_eq!(free_key_path(&base, |_| false), Some(base.clone()));
    }

    #[test]
    fn generation_never_targets_an_existing_key() {
        let base = PathBuf::from("/Users/tester/.ssh/angkorgit_rsa");
        let taken = |p: &Path| p == base || p.ends_with("angkorgit_rsa_2");
        assert_eq!(
            free_key_path(&base, taken),
            Some(PathBuf::from("/Users/tester/.ssh/angkorgit_rsa_3"))
        );
    }

    #[test]
    fn expands_a_leading_tilde() {
        assert_eq!(
            expand_home("~/.ssh/work_key", Some(&home())),
            PathBuf::from("/Users/tester/.ssh/work_key")
        );
    }

    #[test]
    fn expands_a_leading_tilde_with_repeated_slashes() {
        assert_eq!(
            expand_home("~//src/repo/project.gitconfig", Some(&home())),
            home().join("src/repo/project.gitconfig")
        );
    }

    #[test]
    fn leaves_absolute_paths_alone() {
        assert_eq!(
            expand_home("/etc/keys/deploy", Some(&home())),
            PathBuf::from("/etc/keys/deploy")
        );
    }

    #[test]
    fn configured_key_is_tried_before_the_defaults() {
        let candidates = ssh_key_candidates(Some("~/.ssh/id_ed25519_work"), Some(&home()), &[]);
        assert_eq!(
            candidates[0],
            PathBuf::from("/Users/tester/.ssh/id_ed25519_work")
        );
        assert_eq!(candidates.len(), 3);
    }

    #[test]
    fn defaults_are_used_when_nothing_is_configured() {
        let candidates = ssh_key_candidates(None, Some(&home()), &[]);
        assert_eq!(
            candidates,
            vec![
                PathBuf::from("/Users/tester/.ssh/id_ed25519"),
                PathBuf::from("/Users/tester/.ssh/id_rsa"),
            ]
        );
    }

    #[test]
    fn a_configured_default_is_not_offered_twice() {
        let candidates = ssh_key_candidates(Some("~/.ssh/id_rsa"), Some(&home()), &[]);
        assert_eq!(candidates.len(), 2);
        assert_eq!(candidates[0], PathBuf::from("/Users/tester/.ssh/id_rsa"));
        assert_eq!(
            candidates[1],
            PathBuf::from("/Users/tester/.ssh/id_ed25519")
        );
    }

    #[test]
    fn other_keys_in_dot_ssh_are_tried_after_the_defaults() {
        let discovered = vec![
            PathBuf::from("/Users/tester/.ssh/id_ed25519"),
            PathBuf::from("/Users/tester/.ssh/work_gitlab"),
        ];
        let candidates = ssh_key_candidates(None, Some(&home()), &discovered);
        assert_eq!(
            candidates,
            vec![
                PathBuf::from("/Users/tester/.ssh/id_ed25519"),
                PathBuf::from("/Users/tester/.ssh/id_rsa"),
                PathBuf::from("/Users/tester/.ssh/work_gitlab"),
            ]
        );
    }

    #[test]
    fn the_candidate_list_is_capped() {
        let discovered: Vec<PathBuf> = (0..10)
            .map(|n| PathBuf::from(format!("/Users/tester/.ssh/key_{n}")))
            .collect();
        assert_eq!(
            ssh_key_candidates(Some("~/.ssh/chosen"), Some(&home()), &discovered).len(),
            5
        );
    }

    #[test]
    fn blank_configuration_is_ignored() {
        assert_eq!(ssh_key_candidates(Some("   "), Some(&home()), &[]).len(), 2);
    }

    fn git_auth_server(accepts_token: bool) -> (SavedClone, std::thread::JoinHandle<()>) {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpListener;
        use std::time::Duration;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let host = listener.local_addr().unwrap().to_string();
        let url = format!("http://{host}/origin.git");
        let server = std::thread::spawn(move || {
            for authorized in [false, true] {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let headers: Vec<_> = BufReader::new(&stream)
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|line| !line.is_empty())
                    .collect();
                let authorization = headers.iter().find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    name.eq_ignore_ascii_case("authorization")
                        .then(|| value.trim())
                });
                if authorized {
                    assert_eq!(
                        authorization,
                        Some("Basic cGVyc29uYWw6c2VsZWN0ZWQtdG9rZW4=")
                    );
                } else {
                    assert!(authorization.is_none());
                }
                if authorized && accepts_token {
                    let service = "# service=git-upload-pack\n";
                    let ref_line = format!(
                        "{} capabilities^{{}}\0symref=HEAD:refs/heads/main\n",
                        "0".repeat(40)
                    );
                    let body = format!(
                        "{:04x}{service}0000{:04x}{ref_line}0000",
                        service.len() + 4,
                        ref_line.len() + 4
                    );
                    write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/x-git-upload-pack-advertisement\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
                } else {
                    write!(stream, "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"test\"\r\nConnection: close\r\nContent-Length: 0\r\n\r\n").unwrap();
                }
            }
        });
        let saved = SavedClone {
            url: reqwest::Url::parse(&url).unwrap(),
            account: AccountRef {
                host,
                username: "personal".into(),
            },
            token: "selected-token".into(),
        };
        (saved, server)
    }

    #[test]
    fn saved_account_clone_authenticates_and_records_the_local_binding() {
        let target = tempfile::tempdir().unwrap();
        let (saved, server) = git_auth_server(true);
        let host = saved.account.host.clone();
        let url = saved.url.to_string();
        let repo = clone_repository(
            &url,
            &target.path().join("cloned"),
            None,
            Some(saved),
            |_| {},
        )
        .unwrap();
        server.join().unwrap();
        assert_eq!(
            read_account_bindings(&repo).get(&host).map(String::as_str),
            Some("personal")
        );
        assert_eq!(
            repo.find_remote("origin").unwrap().url(),
            Some(url.as_str())
        );
    }

    #[test]
    fn saved_account_clone_reports_a_refusal_as_a_repository_auth_error() {
        let target = tempfile::tempdir().unwrap();
        let (saved, server) = git_auth_server(false);
        let url = saved.url.to_string();
        let result = clone_repository(
            &url,
            &target.path().join("cloned"),
            None,
            Some(saved),
            |_| {},
        );
        let Err(AppError::Git(error)) = result else {
            panic!("expected clone authentication to fail")
        };
        server.join().unwrap();
        assert_eq!(error.code(), git2::ErrorCode::Auth);
        assert!(error
            .message()
            .contains("This repository refused the saved account"));
    }

    #[test]
    fn plain_push_refspecs_have_no_force_prefix() {
        assert_eq!(
            push_refspecs("main", false, &["v1".into()]),
            vec![
                "refs/heads/main:refs/heads/main".to_string(),
                "refs/tags/v1:refs/tags/v1".to_string(),
            ]
        );
    }

    #[test]
    fn force_push_forces_only_the_branch_refspec() {
        assert_eq!(
            push_refspecs("main", true, &["v1".into()]),
            vec![
                "+refs/heads/main:refs/heads/main".to_string(),
                "refs/tags/v1:refs/tags/v1".to_string(),
            ]
        );
    }

    #[test]
    fn push_without_tags_sends_only_the_branch() {
        assert_eq!(
            push_refspecs("feature/x", true, &[]),
            vec!["+refs/heads/feature/x:refs/heads/feature/x".to_string()]
        );
    }

    #[test]
    fn a_retried_push_skips_only_updates_the_pre_push_hook_already_saw() {
        let seen =
            Some("refs/heads/a 1 refs/heads/a 0\nrefs/tags/v1 1 refs/tags/v1 0\n".to_string());
        assert!(super::already_approved(
            &seen,
            "refs/heads/a 1 refs/heads/a 0\nrefs/tags/v1 1 refs/tags/v1 0\n"
        ));
        assert!(super::already_approved(
            &seen,
            "refs/tags/v1 1 refs/tags/v1 0\n"
        ));
        assert!(super::already_approved(&seen, ""));
        assert!(!super::already_approved(
            &seen,
            "refs/heads/a 1 refs/heads/a 2\n"
        ));
        assert!(!super::already_approved(&None, ""));
    }
}
