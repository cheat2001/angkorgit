use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use tauri::{AppHandle, Emitter, State};

use crate::core::accounts::AccountRef;
use crate::core::post_hooks::{self, Hooked};
use crate::core::types::*;
use crate::core::{
    branch, commit, conflict, diff, files, history, hooks, misc, pull_preview, remote, repo, scan,
    stage, submodule, worktree,
};
use crate::error::{AppError, AppResult};
use crate::terminal::TerminalState;

fn report<T>(app: &AppHandle, repo_path: &str, hooked: Hooked<T>) -> T {
    for warning in hooked.warnings {
        let _ = app.emit(
            "hook-warning",
            HookWarningEvent {
                repo_path: repo_path.to_string(),
                warning,
            },
        );
    }
    hooked.value
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| crate::error::AppError::other(e.to_string()))?
}

static HOOKED_OPERATIONS: OnceLock<Mutex<HashMap<PathBuf, Option<String>>>> = OnceLock::new();

struct HookedOperation(PathBuf);

fn operation_path(path: PathBuf) -> AppResult<PathBuf> {
    let absolute = if path.is_absolute() {
        path
    } else {
        std::env::current_dir()?.join(path)
    };
    let mut parent = absolute.as_path();
    let mut missing = Vec::new();
    loop {
        match parent.canonicalize() {
            Ok(mut root) => {
                for part in missing.into_iter().rev() {
                    root.push(part);
                }
                return Ok(root);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                missing.push(parent.file_name().ok_or(error)?);
                parent = parent
                    .parent()
                    .ok_or_else(|| AppError::other("invalid operation path"))?;
            }
            Err(error) => return Err(error.into()),
        }
    }
}

impl HookedOperation {
    fn start(path: PathBuf) -> AppResult<Self> {
        let path = operation_path(path)?;
        let mut active = HOOKED_OPERATIONS
            .get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(hook) = active.get(&path) {
            return Err(AppError::Busy {
                hook: hook.clone(),
                repo: path
                    .file_name()
                    .unwrap_or(path.as_os_str())
                    .to_string_lossy()
                    .into_owned(),
            });
        }
        active.insert(path.clone(), None);
        Ok(Self(path))
    }
}

impl Drop for HookedOperation {
    fn drop(&mut self) {
        HOOKED_OPERATIONS
            .get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&self.0);
    }
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PostHookProgress<'a> {
    repo_path: &'a str,
    hook: &'a str,
    running: bool,
}

async fn blocking_post_hooks<T: Send + 'static>(
    app: &AppHandle,
    path: String,
    action: impl FnOnce(&str) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let app = app.clone();
    blocking(move || {
        let operation = HookedOperation::start(PathBuf::from(&path))?;
        let operation_path = operation.0.clone();
        hooks::observe_post_hooks(
            move |workdir, hook, running| {
                let mut active = HOOKED_OPERATIONS
                    .get_or_init(Mutex::default)
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                if let Some(active_hook) = active.get_mut(&operation_path) {
                    *active_hook = running.then(|| hook.to_string());
                }
                if let Ok(hook_path) = workdir.canonicalize() {
                    if let Some(active_hook) = active.get_mut(&hook_path) {
                        *active_hook = running.then(|| hook.to_string());
                    }
                }
                drop(active);
                let workdir = workdir.to_string_lossy();
                let _ = app.emit(
                    "post-hook-progress",
                    PostHookProgress {
                        repo_path: workdir.trim_end_matches(['/', '\\']),
                        hook,
                        running,
                    },
                );
            },
            || action(&path),
        )
    })
    .await
}

async fn run_hooked<T: Send + 'static>(
    app: AppHandle,
    path: String,
    action: impl FnOnce(&str) -> AppResult<Hooked<T>> + Send + 'static,
) -> AppResult<T> {
    let hooked = blocking_post_hooks(&app, path.clone(), action).await?;
    Ok(report(&app, &path, hooked))
}

#[tauri::command]
pub async fn repo_open(app: AppHandle, path: String) -> AppResult<RepositoryInfo> {
    let info = blocking(move || {
        let root = repo::discover(&path)?;
        repo::info(&root)
    })
    .await?;
    crate::state::recent_add(&app, &info.path)?;
    Ok(info)
}

#[tauri::command]
pub async fn repo_info(path: String) -> AppResult<RepositoryInfo> {
    blocking(move || repo::info(&path)).await
}

#[tauri::command]
pub async fn repo_ref_fingerprint(path: String) -> AppResult<String> {
    blocking(move || repo::ref_fingerprint(&path)).await
}

#[tauri::command]
pub async fn repo_init(app: AppHandle, path: String) -> AppResult<RepositoryInfo> {
    let info = blocking(move || repo::init(&path)).await?;
    crate::state::recent_add(&app, &info.path)?;
    Ok(info)
}

#[tauri::command]
pub async fn repo_status(path: String) -> AppResult<StatusSummary> {
    blocking(move || {
        let started = std::time::Instant::now();
        let summary = repo::status(&path)?;
        crate::core::index_refresh::after_status(&path, started.elapsed());
        Ok(summary)
    })
    .await
}

#[tauri::command]
pub async fn state_cleanup(path: String) -> AppResult<()> {
    blocking(move || repo::cleanup_state(&path)).await
}

#[tauri::command]
pub async fn repo_clone(
    app: AppHandle,
    url: String,
    into: String,
    branch: Option<String>,
    account: Option<AccountRef>,
) -> AppResult<String> {
    let emitter = app.clone();
    let rejected_account = account.clone();
    let url = match account {
        Some(_) => crate::http::prefer_https(&url).await,
        None => url,
    };
    let cloned = blocking_post_hooks(&app, into, move |into| {
        post_hooks::clone(
            &url,
            into,
            branch.as_deref(),
            account.as_ref(),
            move |pct| {
                let _ = emitter.emit("clone-progress", pct);
            },
            false,
        )
    })
    .await;
    if matches!(&cloned, Err(AppError::Git(error)) if error.code() == git2::ErrorCode::Auth) {
        if let Some(account) = rejected_account {
            confirm_clone_account_rejection(account).await;
        }
    }
    let cloned = cloned?;
    let root = cloned.value.clone();
    report(&app, &root, cloned);
    crate::state::recent_add(&app, &root)?;
    Ok(root)
}

async fn confirm_clone_account_rejection(account: AccountRef) {
    let selected = account.clone();
    let Ok((info, token)) = blocking(move || selected.with_token()).await else {
        return;
    };
    if crate::forge_repositories::account_token_rejected(&info, &token).await {
        let _ = blocking(move || account.mark_rejected(&token)).await;
    }
}

#[tauri::command]
pub fn recent_repositories(app: AppHandle) -> AppResult<Vec<RecentRepository>> {
    crate::state::recent_list(&app)
}

#[tauri::command]
pub fn recent_add_many(app: AppHandle, paths: Vec<String>) -> AppResult<Vec<RecentRepository>> {
    crate::state::recent_add_many(&app, &paths)
}

#[tauri::command]
pub async fn repositories_scan(root: String) -> AppResult<RepositoryScan> {
    blocking(move || scan::scan(&root, scan::SCAN_MAX_DEPTH)).await
}

#[tauri::command]
pub fn recent_remove(app: AppHandle, path: String) -> AppResult<Vec<RecentRepository>> {
    crate::state::recent_remove(&app, &path)
}

#[tauri::command]
pub async fn config_get(
    path: Option<String>,
    key: String,
    local: Option<bool>,
) -> AppResult<Option<String>> {
    blocking(move || {
        if let (true, Some(path)) = (local.unwrap_or(false), path.as_deref()) {
            return repo::get_local_config(path, &key);
        }
        repo::get_config(path.as_deref(), &key)
    })
    .await
}

#[tauri::command]
pub async fn config_set(
    path: Option<String>,
    key: String,
    value: String,
    global: bool,
) -> AppResult<()> {
    blocking(move || repo::set_config(path.as_deref(), &key, &value, global)).await
}

#[tauri::command]
pub async fn stage_file(path: String, file: String) -> AppResult<()> {
    blocking(move || stage::stage_file(&path, &file)).await
}

#[tauri::command]
pub async fn stage_files(path: String, files: Vec<String>) -> AppResult<()> {
    blocking(move || stage::stage_files(&path, &files)).await
}

#[tauri::command]
pub async fn unstage_file(path: String, file: String) -> AppResult<()> {
    blocking(move || stage::unstage_file(&path, &file)).await
}

#[tauri::command]
pub async fn unstage_files(path: String, files: Vec<String>) -> AppResult<()> {
    blocking(move || stage::unstage_files(&path, &files)).await
}

#[tauri::command]
pub async fn stage_all(path: String) -> AppResult<()> {
    blocking(move || stage::stage_all(&path)).await
}

#[tauri::command]
pub async fn unstage_all(path: String) -> AppResult<()> {
    blocking(move || stage::unstage_all(&path)).await
}

#[tauri::command]
pub async fn discard_file(app: AppHandle, path: String, file: String) -> AppResult<bool> {
    run_hooked(app, path, move |path| {
        post_hooks::discard_file(path, &file, false)
    })
    .await
}

#[tauri::command]
pub async fn discard_files(
    app: AppHandle,
    path: String,
    files: Vec<String>,
    staged: bool,
) -> AppResult<DiscardBatch> {
    run_hooked(app, path, move |path| {
        post_hooks::discard_files(path, &files, staged, false)
    })
    .await
}

#[tauri::command]
pub async fn discard_all(app: AppHandle, path: String) -> AppResult<Vec<String>> {
    run_hooked(app, path, move |path| post_hooks::discard_all(path, false)).await
}

#[tauri::command]
pub async fn discard_staged_file(app: AppHandle, path: String, file: String) -> AppResult<bool> {
    run_hooked(app, path, move |path| {
        post_hooks::discard_staged_file(path, &file, false)
    })
    .await
}

#[tauri::command]
pub async fn discard_staged_all(app: AppHandle, path: String) -> AppResult<DiscardBatch> {
    run_hooked(app, path, move |path| {
        post_hooks::discard_staged_all(path, false)
    })
    .await
}

#[tauri::command]
pub async fn stage_hunk(path: String, file: String, hunkIndex: usize) -> AppResult<()> {
    blocking(move || stage::stage_hunk(&path, &file, hunkIndex)).await
}

#[tauri::command]
pub async fn stage_line(path: String, file: String, kind: String, lineNo: u32) -> AppResult<()> {
    blocking(move || stage::stage_line(&path, &file, &kind, lineNo)).await
}

#[tauri::command]
pub async fn unstage_line(path: String, file: String, kind: String, lineNo: u32) -> AppResult<()> {
    blocking(move || stage::unstage_line(&path, &file, &kind, lineNo)).await
}

#[tauri::command]
pub async fn discard_line(path: String, file: String, kind: String, lineNo: u32) -> AppResult<()> {
    blocking(move || stage::discard_line(&path, &file, &kind, lineNo)).await
}

const MAX_EDITABLE_BYTES: u64 = 5 * 1024 * 1024;

#[tauri::command]
pub async fn read_file(path: String, file: String) -> AppResult<String> {
    blocking(move || {
        let full =
            crate::core::worktree_path::contained_target(std::path::Path::new(&path), &file)?;
        let meta = std::fs::metadata(&full)?;
        if meta.len() > MAX_EDITABLE_BYTES {
            return Err(crate::error::AppError::other(
                "file is larger than 5 MB — open it in an external editor",
            ));
        }
        let bytes = std::fs::read(&full)?;
        String::from_utf8(bytes)
            .map_err(|_| crate::error::AppError::other("file is not valid UTF-8 text"))
    })
    .await
}

#[tauri::command]
pub async fn write_file(
    path: String,
    file: String,
    content: String,
    expected: Option<String>,
) -> AppResult<()> {
    blocking(move || {
        crate::core::worktree_path::write_edited(
            std::path::Path::new(&path),
            &file,
            &content,
            expected.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn open_path(path: String) -> AppResult<()> {
    blocking(move || {
        #[cfg(target_os = "windows")]
        {
            tauri_plugin_opener::open_path(&path, None::<&str>)
                .map_err(|_| crate::error::AppError::other("could not open path"))
        }
        #[cfg(not(target_os = "windows"))]
        {
            open_with_system(&path)
        }
    })
    .await
}

#[cfg(not(target_os = "windows"))]
fn open_with_system(path: &str) -> AppResult<()> {
    let status = {
        #[cfg(target_os = "macos")]
        {
            crate::proc::hidden("open").arg(path).status()
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            crate::proc::hidden("xdg-open").arg(path).status()
        }
    }?;
    if !status.success() {
        return Err(crate::error::AppError::other("could not open path"));
    }
    Ok(())
}

#[tauri::command]
pub async fn paths_exist(paths: Vec<String>) -> AppResult<Vec<bool>> {
    blocking(move || {
        Ok(paths
            .iter()
            .map(|p| std::path::Path::new(p).is_dir())
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn reveal_path(path: String) -> AppResult<()> {
    blocking(move || {
        let status = {
            #[cfg(target_os = "macos")]
            {
                crate::proc::hidden("open").args(["-R", &path]).status()
            }
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                let native = path.replace('/', "\\");
                crate::proc::hidden("explorer")
                    .raw_arg(format!("/select,\"{native}\""))
                    .status()
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                let parent = std::path::Path::new(&path)
                    .parent()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| path.clone());
                crate::proc::hidden("xdg-open").arg(parent).status()
            }
        }?;
        let _ = status;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn delete_file(path: String, file: String) -> AppResult<()> {
    blocking(move || {
        let full = crate::core::worktree_path::contained(std::path::Path::new(&path), &file)?;
        if crate::core::worktree_path::is_present(&full) {
            crate::core::worktree_path::remove_entry(&full)?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn unstage_hunk(path: String, file: String, hunkIndex: usize) -> AppResult<()> {
    blocking(move || stage::unstage_hunk(&path, &file, hunkIndex)).await
}

#[tauri::command]
pub async fn commit_create(
    path: String,
    message: String,
    noVerify: Option<bool>,
) -> AppResult<CommitOutcome> {
    blocking(move || commit::commit(&path, &message, noVerify.unwrap_or(false))).await
}

#[tauri::command]
pub async fn commit_amend(
    app: AppHandle,
    path: String,
    message: Option<String>,
    noVerify: Option<bool>,
) -> AppResult<CommitOutcome> {
    run_hooked(app, path, move |path| {
        post_hooks::amend(path, message.as_deref(), noVerify.unwrap_or(false))
    })
    .await
}

#[tauri::command]
pub async fn repo_hooks(path: String) -> AppResult<RepoHooks> {
    blocking(move || hooks::repo_hooks(&path)).await
}

#[tauri::command]
pub async fn commit_reword(
    app: AppHandle,
    path: String,
    oid: String,
    message: String,
) -> AppResult<String> {
    run_hooked(app, path, move |path| {
        post_hooks::reword(path, &oid, &message, false)
    })
    .await
}

#[tauri::command]
pub async fn fonts_list() -> AppResult<Vec<crate::fonts::FontFamily>> {
    blocking(|| Ok(crate::fonts::list())).await
}

#[tauri::command]
pub async fn history_unpushed(path: String) -> AppResult<Vec<String>> {
    blocking(move || history::unpushed(&path)).await
}

#[tauri::command]
pub async fn merge_message(path: String) -> AppResult<Option<String>> {
    blocking(move || commit::merge_message(&path)).await
}

#[tauri::command]
pub async fn merge_can_ff(path: String, target: String, source: String) -> AppResult<bool> {
    blocking(move || branch::can_fast_forward(&path, &target, &source)).await
}

#[tauri::command]
pub async fn commit_revert(path: String, oid: String) -> AppResult<OpOutcome> {
    blocking(move || submodule::synced(&path, || commit::revert(&path, &oid))).await
}

#[tauri::command]
pub async fn history_list(path: String, query: HistoryQuery) -> AppResult<HistoryPage> {
    blocking(move || history::list(&path, query)).await
}

#[tauri::command]
pub async fn history_search(path: String, query: HistorySearchQuery) -> AppResult<HistorySearch> {
    blocking(move || history::search(&path, query)).await
}

#[tauri::command]
pub async fn history_commit(path: String, oid: String) -> AppResult<CommitInfo> {
    blocking(move || history::single(&path, &oid)).await
}

#[tauri::command]
pub async fn history_position(path: String, rev: String) -> AppResult<Option<HistoryPosition>> {
    blocking(move || history::position(&path, &rev)).await
}

#[tauri::command]
pub async fn history_file(
    path: String,
    file: String,
    limit: Option<usize>,
    skip: Option<usize>,
) -> AppResult<HistoryPage> {
    blocking(move || history::file_history(&path, &file, limit.unwrap_or(200), skip.unwrap_or(0)))
        .await
}

#[tauri::command]
pub async fn repo_files(path: String) -> AppResult<Vec<String>> {
    blocking(move || repo::list_files(&path)).await
}

#[tauri::command]
pub async fn branch_list(path: String) -> AppResult<Vec<BranchInfo>> {
    blocking(move || branch::list(&path)).await
}

#[tauri::command]
pub async fn branch_create(
    app: AppHandle,
    path: String,
    name: String,
    fromOid: Option<String>,
    checkout: bool,
) -> AppResult<()> {
    run_hooked(app, path, move |path| {
        post_hooks::branch_create(path, &name, fromOid.as_deref(), checkout, false)
    })
    .await
}

#[tauri::command]
pub async fn branch_delete(path: String, name: String, remote: bool) -> AppResult<()> {
    blocking(move || branch::delete(&path, &name, remote)).await
}

#[tauri::command]
pub async fn branch_rename(path: String, oldName: String, newName: String) -> AppResult<()> {
    blocking(move || branch::rename(&path, &oldName, &newName)).await
}

#[tauri::command]
pub async fn branch_checkout(app: AppHandle, path: String, name: String) -> AppResult<()> {
    run_hooked(app, path, move |path| {
        post_hooks::checkout_branch(path, &name, false)
    })
    .await
}

#[tauri::command]
pub async fn checkout_detached(app: AppHandle, path: String, rev: String) -> AppResult<()> {
    run_hooked(app, path, move |path| {
        post_hooks::checkout_detached(path, &rev, false)
    })
    .await
}

#[tauri::command]
pub async fn branch_merge(
    app: AppHandle,
    path: String,
    name: String,
    noFf: Option<bool>,
) -> AppResult<OpOutcome> {
    run_hooked(app, path, move |path| {
        post_hooks::merge(path, &name, noFf.unwrap_or(false), false)
    })
    .await
}

#[tauri::command]
pub async fn merge_abort(path: String) -> AppResult<()> {
    blocking(move || submodule::synced(&path, || branch::abort_merge(&path))).await
}

#[tauri::command]
pub async fn branch_rebase(app: AppHandle, path: String, upstream: String) -> AppResult<OpOutcome> {
    run_hooked(app, path, move |path| {
        Ok(post_hooks::rebase(path, &upstream, false))
    })
    .await?
}

#[tauri::command]
pub async fn rebase_continue(app: AppHandle, path: String) -> AppResult<OpOutcome> {
    run_hooked(app, path, move |path| {
        post_hooks::rebase_continue(path, false)
    })
    .await
}

#[tauri::command]
pub async fn rebase_abort(path: String) -> AppResult<()> {
    blocking(move || submodule::synced(&path, || branch::rebase_abort(&path))).await
}

#[tauri::command]
pub async fn rebase_commits(path: String, baseOid: String) -> AppResult<Vec<CommitInfo>> {
    blocking(move || branch::rebase_commits(&path, &baseOid)).await
}

#[tauri::command]
pub async fn rebase_interactive(
    app: AppHandle,
    path: String,
    baseOid: String,
    todo: Vec<RebaseTodoEntry>,
) -> AppResult<String> {
    run_hooked(app, path, move |path| {
        post_hooks::rebase_interactive(path, &baseOid, &todo, false)
    })
    .await
}

#[tauri::command]
pub async fn cherry_pick(path: String, oid: String, recordOrigin: bool) -> AppResult<OpOutcome> {
    blocking(move || submodule::synced(&path, || branch::cherry_pick(&path, &oid, recordOrigin)))
        .await
}

#[tauri::command]
pub async fn cherry_pick_many(
    path: String,
    oids: Vec<String>,
    recordOrigin: bool,
) -> AppResult<OpOutcome> {
    blocking(move || {
        submodule::synced(&path, || {
            branch::cherry_pick_many(&path, &oids, recordOrigin)
        })
    })
    .await
}

#[tauri::command]
pub async fn reset_to(path: String, oid: String, mode: String) -> AppResult<()> {
    blocking(move || {
        if mode == "hard" {
            submodule::synced(&path, || branch::reset(&path, &oid, &mode))
        } else {
            branch::reset(&path, &oid, &mode)
        }
    })
    .await
}

#[tauri::command]
pub async fn remote_list(path: String) -> AppResult<Vec<RemoteInfo>> {
    blocking(move || remote::list(&path)).await
}

#[tauri::command]
pub async fn remote_add(path: String, name: String, url: String) -> AppResult<()> {
    blocking(move || remote::add(&path, &name, &url)).await
}

#[tauri::command]
pub async fn remote_edit(
    path: String,
    name: String,
    newName: String,
    url: String,
) -> AppResult<()> {
    blocking(move || remote::edit(&path, &name, &newName, &url)).await
}

#[tauri::command]
pub async fn remote_remove(path: String, name: String) -> AppResult<()> {
    blocking(move || remote::remove(&path, &name)).await
}

#[tauri::command]
pub async fn remote_fetch(
    path: String,
    remote: String,
    tags: bool,
    prune: bool,
) -> AppResult<OpOutcome> {
    blocking(move || remote::fetch(&path, &remote, tags, prune)).await
}

#[tauri::command]
pub async fn repository_group_update(
    app: AppHandle,
    path: String,
    pull: bool,
    runId: String,
) -> AppResult<crate::core::types::GroupUpdateResult> {
    let control = crate::core::group_update::control(&runId)?;
    if !pull {
        return blocking(move || remote::group_update_controlled(&path, false, &control)).await;
    }
    blocking_post_hooks(&app, path, move |path| {
        remote::group_update_controlled(path, true, &control)
    })
    .await
}

#[tauri::command]
pub fn repository_group_start(runId: String, noVerify: Option<bool>) -> AppResult<()> {
    crate::core::group_update::start(&runId, noVerify.unwrap_or(false))
}

#[tauri::command]
pub async fn repository_group_cancel(runId: String) -> AppResult<Vec<GroupUpdateReceipt>> {
    blocking(move || crate::core::group_update::cancel(&runId)).await
}

#[tauri::command]
pub async fn repository_group_finish(runId: String) -> AppResult<()> {
    blocking(move || crate::core::group_update::finish(&runId)).await
}

#[tauri::command]
pub async fn remote_pull(
    app: AppHandle,
    path: String,
    remote: String,
    mode: Option<String>,
    noVerify: Option<bool>,
) -> AppResult<OpOutcome> {
    run_hooked(app, path, move |path| {
        Ok(post_hooks::pull(
            path,
            &remote,
            mode.as_deref(),
            noVerify.unwrap_or(false),
        ))
    })
    .await?
}

#[tauri::command]
pub async fn remote_push(
    path: String,
    remote: String,
    branch: Option<String>,
    force: bool,
    withTags: bool,
    setUpstream: bool,
    noVerify: Option<bool>,
) -> AppResult<OpOutcome> {
    blocking(move || {
        remote::push(
            &path,
            &remote,
            branch.as_deref(),
            force,
            withTags,
            setUpstream,
            noVerify.unwrap_or(false),
        )
    })
    .await
}

#[tauri::command]
pub async fn pull_preview(path: String, remote: String) -> AppResult<Option<PullPreview>> {
    blocking(move || pull_preview::pull_preview(&path, &remote)).await
}

#[tauri::command]
pub async fn remote_pull_branch(
    app: AppHandle,
    path: String,
    branch: String,
) -> AppResult<OpOutcome> {
    run_hooked(app, path, move |path| {
        post_hooks::pull_branch(path, &branch, false)
    })
    .await
}

#[tauri::command]
pub async fn remote_push_tag(
    path: String,
    remote: String,
    tag: String,
    noVerify: Option<bool>,
) -> AppResult<OpOutcome> {
    blocking(move || remote::push_tag(&path, &remote, &tag, noVerify.unwrap_or(false))).await
}

#[tauri::command]
pub async fn stash_list(path: String) -> AppResult<Vec<StashInfo>> {
    blocking(move || misc::stash_list(&path)).await
}

#[tauri::command]
pub async fn stash_create(
    path: String,
    message: Option<String>,
    includeUntracked: bool,
    paths: Option<Vec<String>>,
) -> AppResult<()> {
    blocking(move || {
        misc::stash_create(
            &path,
            message.as_deref(),
            includeUntracked,
            &paths.unwrap_or_default(),
        )
    })
    .await
}

#[tauri::command]
pub async fn stash_apply(path: String, index: usize) -> AppResult<()> {
    blocking(move || submodule::synced(&path, || misc::stash_apply(&path, index))).await
}

#[tauri::command]
pub async fn stash_pop(path: String, index: usize) -> AppResult<()> {
    blocking(move || submodule::synced(&path, || misc::stash_pop(&path, index))).await
}

#[tauri::command]
pub async fn stash_drop(path: String, index: usize) -> AppResult<()> {
    blocking(move || misc::stash_drop(&path, index)).await
}

#[tauri::command]
pub async fn stash_files(path: String, index: usize) -> AppResult<Vec<CommitFileInfo>> {
    blocking(move || misc::stash_files(&path, index)).await
}

#[tauri::command]
pub async fn stash_restore_files(
    app: AppHandle,
    path: String,
    index: usize,
    paths: Vec<String>,
) -> AppResult<Vec<String>> {
    run_hooked(app, path, move |path| {
        post_hooks::stash_restore_files(path, index, &paths, false)
    })
    .await
}

#[tauri::command]
pub async fn tag_list(path: String) -> AppResult<Vec<TagInfo>> {
    blocking(move || misc::tag_list(&path)).await
}

#[tauri::command]
pub async fn tag_create(
    path: String,
    name: String,
    target: Option<String>,
    message: Option<String>,
) -> AppResult<()> {
    blocking(move || misc::tag_create(&path, &name, target.as_deref(), message.as_deref())).await
}

#[tauri::command]
pub async fn tag_delete(path: String, name: String) -> AppResult<()> {
    blocking(move || misc::tag_delete(&path, &name)).await
}

#[tauri::command]
pub async fn submodule_list(path: String) -> AppResult<Vec<SubmoduleInfo>> {
    blocking(move || submodule::list(&path)).await
}

#[tauri::command]
pub async fn submodule_update(path: String, name: String) -> AppResult<()> {
    blocking(move || submodule::update(&path, &name)).await
}

#[tauri::command]
pub async fn worktree_list(path: String) -> AppResult<Vec<WorktreeInfo>> {
    blocking(move || worktree::list(&path)).await
}

#[tauri::command]
pub async fn worktree_add(
    app: AppHandle,
    path: String,
    request: WorktreeAddRequest,
) -> AppResult<String> {
    let added =
        blocking_post_hooks(&app, path, move |path| guarded_worktree_add(path, &request)).await?;
    let created = added.value.clone();
    Ok(report(&app, &created, added))
}

fn guarded_worktree_add(path: &str, request: &WorktreeAddRequest) -> AppResult<Hooked<String>> {
    let _target = HookedOperation::start(PathBuf::from(request.directory.trim()))?;
    post_hooks::worktree_add(path, request, false)
}

#[tauri::command]
pub async fn worktree_remove(path: String, name: String, force: bool) -> AppResult<()> {
    blocking(move || worktree::remove(&path, &name, force)).await
}

#[tauri::command]
pub async fn worktree_prune(path: String) -> AppResult<Vec<String>> {
    blocking(move || worktree::prune(&path)).await
}

#[tauri::command]
pub async fn diff_file(
    path: String,
    file: String,
    staged: bool,
    contextLines: Option<u32>,
    ignoreWhitespace: Option<bool>,
) -> AppResult<FileDiff> {
    let ignore = ignoreWhitespace.unwrap_or(false);
    blocking(move || diff::file_diff_with(&path, &file, staged, contextLines.unwrap_or(3), ignore))
        .await
}

#[tauri::command]
pub async fn diff_commit(
    path: String,
    oid: String,
    contextLines: Option<u32>,
    ignoreWhitespace: Option<bool>,
) -> AppResult<Vec<FileDiff>> {
    let ignore = ignoreWhitespace.unwrap_or(false);
    blocking(move || diff::commit_diff_with(&path, &oid, contextLines.unwrap_or(3), ignore)).await
}

#[tauri::command]
pub async fn diff_commit_files(
    path: String,
    oid: String,
    base: Option<String>,
) -> AppResult<Vec<CommitFileInfo>> {
    blocking(move || match base {
        Some(base) => diff::compare_files(&path, &base, &oid),
        None => diff::commit_files(&path, &oid),
    })
    .await
}

#[tauri::command]
pub async fn diff_commit_file(
    path: String,
    oid: String,
    file: String,
    oldPath: Option<String>,
    contextLines: Option<u32>,
    ignoreWhitespace: Option<bool>,
    base: Option<String>,
) -> AppResult<FileDiff> {
    let ignore = ignoreWhitespace.unwrap_or(false);
    blocking(move || match base {
        Some(base) => diff::compare_file_diff_with(
            &path,
            &base,
            &oid,
            &file,
            oldPath.as_deref(),
            contextLines.unwrap_or(3),
            ignore,
        ),
        None => diff::commit_file_diff_with(
            &path,
            &oid,
            &file,
            oldPath.as_deref(),
            contextLines.unwrap_or(3),
            ignore,
        ),
    })
    .await
}

#[tauri::command]
pub async fn staged_patch(path: String) -> AppResult<String> {
    blocking(move || diff::staged_patch_text(&path)).await
}

#[tauri::command]
pub async fn conflict_list(path: String) -> AppResult<Vec<String>> {
    blocking(move || conflict::list(&path)).await
}

#[tauri::command]
pub async fn conflict_read(path: String, file: String) -> AppResult<ConflictFile> {
    blocking(move || conflict::read(&path, &file)).await
}

#[tauri::command]
pub async fn conflict_resolve(path: String, file: String, content: String) -> AppResult<()> {
    blocking(move || conflict::resolve(&path, &file, &content)).await
}

#[tauri::command]
pub async fn term_create(
    app: AppHandle,
    state: State<'_, TerminalState>,
    cwd: String,
    cols: u16,
    rows: u16,
) -> AppResult<u32> {
    let sessions = state.sessions();
    blocking(move || crate::terminal::create(&app, &sessions, &cwd, cols, rows)).await
}

#[tauri::command]
pub async fn term_write(state: State<'_, TerminalState>, id: u32, data: String) -> AppResult<()> {
    let sessions = state.sessions();
    blocking(move || crate::terminal::write(&sessions, id, &data)).await
}

#[tauri::command]
pub async fn term_resize(
    state: State<'_, TerminalState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    let sessions = state.sessions();
    blocking(move || crate::terminal::resize(&sessions, id, cols, rows)).await
}

#[tauri::command]
pub async fn term_kill(state: State<'_, TerminalState>, id: u32) -> AppResult<()> {
    let sessions = state.sessions();
    blocking(move || crate::terminal::kill(&sessions, id)).await
}

#[tauri::command]
pub async fn watch_repo(
    app: AppHandle,
    state: State<'_, crate::watcher::WatcherState>,
    path: String,
) -> AppResult<()> {
    let slot = state.slot();
    blocking(move || crate::watcher::watch(&app, &slot, &path)).await
}

#[tauri::command]
pub async fn watch_stop(
    state: State<'_, crate::watcher::WatcherState>,
    path: String,
) -> AppResult<()> {
    let slot = state.slot();
    blocking(move || {
        crate::watcher::stop(&slot, &path);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn credential_store(host: String, username: String, password: String) -> AppResult<()> {
    blocking(move || remote::credential_approve(&host, &username, &password)).await
}

#[tauri::command]
pub fn credential_prefs_set(sshKeyPath: Option<String>, useAgent: bool, useCredentialHelper: bool) {
    remote::set_credential_prefs(sshKeyPath, useAgent, useCredentialHelper);
}

#[tauri::command]
pub async fn ssh_public_key(path: String) -> AppResult<String> {
    blocking(move || remote::ssh_public_key(&path)).await
}

#[tauri::command]
pub async fn ssh_key_generate(path: String, comment: String) -> AppResult<GeneratedKey> {
    blocking(move || remote::ssh_key_generate(&path, &comment)).await
}

#[tauri::command]
pub fn account_list() -> Vec<crate::core::accounts::AccountInfo> {
    crate::core::accounts::list()
}

#[tauri::command]
pub async fn account_forge_request(
    host: String,
    username: String,
    url: String,
) -> AppResult<crate::http::HttpResponse> {
    let (account, token) = blocking(move || AccountRef { host, username }.with_token()).await?;
    crate::forge_repositories::request(&account, &token, url).await
}

#[tauri::command]
pub async fn account_add(
    host: String,
    username: String,
    provider: String,
    token: String,
    verified: bool,
    email: Option<String>,
    allowHttp: bool,
) -> AppResult<Vec<crate::core::accounts::AccountInfo>> {
    blocking(move || {
        crate::core::accounts::add(
            &host,
            &username,
            &provider,
            &token,
            verified,
            email.as_deref(),
            allowHttp,
        )
    })
    .await
}

#[tauri::command]
pub async fn account_set_allow_http(
    host: String,
    username: String,
    allowed: bool,
) -> AppResult<Vec<crate::core::accounts::AccountInfo>> {
    blocking(move || crate::core::accounts::set_allow_http(&host, &username, allowed)).await
}

#[tauri::command]
pub async fn account_remove(
    host: String,
    username: String,
) -> AppResult<Vec<crate::core::accounts::AccountInfo>> {
    blocking(move || crate::core::accounts::remove(&host, &username)).await
}

#[tauri::command]
pub async fn account_set_default(
    host: String,
    username: String,
) -> AppResult<Vec<crate::core::accounts::AccountInfo>> {
    blocking(move || crate::core::accounts::set_default(&host, &username)).await
}

#[tauri::command]
pub async fn account_check(
    host: String,
    username: String,
) -> AppResult<crate::account_check::AccountCheckResult> {
    crate::account_check::check(host, username).await
}

#[tauri::command]
pub async fn ai_key_get(provider: String) -> AppResult<Option<String>> {
    blocking(move || crate::core::ai_keys::get(&provider)).await
}

#[tauri::command]
pub async fn ai_key_set(provider: String, key: String) -> AppResult<()> {
    blocking(move || crate::core::ai_keys::set(&provider, &key)).await
}

#[tauri::command]
pub async fn ai_key_delete(provider: String) -> AppResult<()> {
    blocking(move || crate::core::ai_keys::delete(&provider)).await
}

#[tauri::command]
pub async fn http_request(
    request: crate::http::HttpRequest,
) -> AppResult<crate::http::HttpResponse> {
    crate::http::request(request).await
}

#[tauri::command]
pub async fn forge_request(
    repoPath: Option<String>,
    host: String,
    request: crate::http::HttpRequest,
) -> AppResult<crate::http::HttpResponse> {
    crate::forge::request(repoPath, host, request).await
}

#[tauri::command]
pub async fn pr_checkout(
    app: AppHandle,
    path: String,
    remote: String,
    sourceRef: String,
    branch: String,
    track: bool,
) -> AppResult<()> {
    run_hooked(app, path, move |path| {
        post_hooks::checkout_remote_ref(path, &remote, &sourceRef, &branch, track, false)
    })
    .await
}

#[tauri::command]
pub async fn ai_cli_detect() -> AppResult<Vec<crate::ai_cli::CliAgentInfo>> {
    blocking(|| Ok(crate::ai_cli::detect())).await
}

#[tauri::command]
pub async fn ai_cli_run(
    request: crate::ai_cli::CliRunRequest,
) -> AppResult<crate::ai_cli::CliRunResult> {
    blocking(move || crate::ai_cli::run(request)).await
}

#[tauri::command]
pub fn cli_pending_open() -> Option<crate::cli::CliRequest> {
    crate::cli::take_pending()
}

#[tauri::command]
pub fn cli_status() -> Option<crate::cli::CliToolStatus> {
    crate::cli::status()
}

#[tauri::command]
pub async fn cli_install() -> AppResult<crate::cli::CliToolStatus> {
    blocking(crate::cli::install).await
}

#[tauri::command]
pub async fn cli_uninstall() -> AppResult<()> {
    blocking(crate::cli::uninstall).await
}

#[tauri::command]
pub async fn editors_detect() -> AppResult<Vec<crate::editors::EditorInfo>> {
    blocking(|| Ok(crate::editors::detect())).await
}

#[tauri::command]
pub async fn editor_open(editorId: String, path: String) -> AppResult<crate::editors::EditorInfo> {
    blocking(move || crate::editors::open(&editorId, &path)).await
}

#[tauri::command]
pub async fn file_blame(
    path: String,
    file: String,
    rev: Option<String>,
) -> AppResult<crate::core::blame::FileBlame> {
    blocking(move || crate::core::blame::blame_file(&path, &file, rev.as_deref())).await
}

#[tauri::command]
pub async fn tree_files(path: String, oid: String) -> AppResult<Vec<String>> {
    blocking(move || files::tree_files(&path, &oid)).await
}

#[tauri::command]
pub async fn index_files(path: String) -> AppResult<Vec<String>> {
    blocking(move || files::index_files(&path)).await
}

#[tauri::command]
pub async fn file_contents(path: String, file: String, oid: Option<String>) -> AppResult<FileDiff> {
    blocking(move || files::file_contents(&path, &file, oid.as_deref())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn a_new_worktree_is_locked_through_its_canonical_path_until_its_hook_finishes() {
        if !hooks::runner_available() {
            return;
        }
        let root = tempfile::tempdir().unwrap();
        let main = root.path().join("main");
        let repo = git2::Repository::init(&main).unwrap();
        let signature = git2::Signature::now("Test", "test@example.com").unwrap();
        let tree = repo.index().unwrap().write_tree().unwrap();
        let oid = repo
            .commit(
                Some("HEAD"),
                &signature,
                &signature,
                "base",
                &repo.find_tree(tree).unwrap(),
                &[],
            )
            .unwrap();
        repo.branch("topic", &repo.find_commit(oid).unwrap(), false)
            .unwrap();
        let hooks_dir = repo.path().join("hooks");
        std::fs::create_dir_all(&hooks_dir).unwrap();
        repo.config()
            .unwrap()
            .set_str("core.hooksPath", hooks_dir.to_str().unwrap())
            .unwrap();
        let started = root.path().join("started");
        let release = root.path().join("release");
        let hook = hooks_dir.join("post-checkout");
        let shell_path = |path: &std::path::Path| path.to_string_lossy().replace('\\', "/");
        std::fs::write(&hook, format!("#!/bin/sh\necho started > '{}'\nattempts=0\nwhile [ ! -f '{}' ] && [ \"$attempts\" -lt 200 ]; do sleep 0.05; attempts=$((attempts + 1)); done\n", shell_path(&started), shell_path(&release))).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let target = root.path().join("real/new/target");
        std::fs::create_dir(root.path().join("real")).unwrap();
        #[cfg(unix)]
        let requested = {
            std::os::unix::fs::symlink(root.path().join("real"), root.path().join("alias"))
                .unwrap();
            root.path().join("alias/new/target")
        };
        #[cfg(not(unix))]
        let requested = target.clone();
        let request = WorktreeAddRequest {
            directory: requested.to_string_lossy().into_owned(),
            branch: "topic".into(),
            create_branch: false,
            base: None,
        };
        let (saw_hook, blocked, outcome) = std::thread::scope(|scope| {
            let running = scope.spawn(|| guarded_worktree_add(main.to_str().unwrap(), &request));
            let deadline = Instant::now() + Duration::from_secs(5);
            while !started.exists() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(10));
            }
            let saw_hook = started.exists();
            let blocked = HookedOperation::start(target.join("."));
            std::fs::write(&release, "").unwrap();
            (saw_hook, blocked, running.join().unwrap())
        });
        assert!(saw_hook);
        assert!(matches!(blocked, Err(AppError::Busy { .. })));
        let outcome = outcome.unwrap();
        assert!(outcome.warnings.is_empty(), "{:?}", outcome.warnings);
        assert_eq!(
            git2::Repository::open(&target)
                .unwrap()
                .head()
                .unwrap()
                .target(),
            Some(oid)
        );
        let _released = HookedOperation::start(target).unwrap();
    }

    #[test]
    fn a_target_lock_conflict_does_not_create_a_worktree_or_branch() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("missing/target");
        let guard = HookedOperation::start(target.clone()).unwrap();
        let request = WorktreeAddRequest {
            directory: target.to_string_lossy().into_owned(),
            branch: "topic".into(),
            create_branch: true,
            base: None,
        };
        let result = guarded_worktree_add(root.path().to_str().unwrap(), &request);
        assert!(matches!(result, Err(AppError::Busy { .. })));
        assert!(!target.exists());
        drop(guard);
        let _released = HookedOperation::start(target).unwrap();
    }
}
