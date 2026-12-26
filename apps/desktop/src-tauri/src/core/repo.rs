use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use git2::{Repository, RepositoryState, StatusOptions};

use crate::error::{AppError, AppResult};

use super::types::{FileStatus, RepositoryInfo, StatusSummary};

pub fn open(path: &str) -> AppResult<Repository> {
    Ok(Repository::open(path)?)
}

pub fn discover(path: &str) -> AppResult<String> {
    if !Path::new(path).exists() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("{path}: no such file or directory"),
        )
        .into());
    }
    let repo = Repository::discover(path)?;
    Ok(root_path(&repo))
}

pub fn root_path(repo: &Repository) -> String {
    repo.workdir()
        .unwrap_or_else(|| repo.path())
        .to_string_lossy()
        .trim_end_matches('/')
        .to_string()
}

pub fn repo_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string())
}

fn state_name(state: RepositoryState) -> &'static str {
    match state {
        RepositoryState::Merge => "merge",
        RepositoryState::Rebase
        | RepositoryState::RebaseInteractive
        | RepositoryState::RebaseMerge => "rebase",
        RepositoryState::CherryPick | RepositoryState::CherryPickSequence => "cherrypick",
        RepositoryState::Revert | RepositoryState::RevertSequence => "revert",
        RepositoryState::Bisect => "bisect",
        _ => "clean",
    }
}

pub fn cleanup_state(path: &str) -> AppResult<()> {
    let repo = open(path)?;
    repo.cleanup_state()?;
    Ok(())
}

pub fn info(path: &str) -> AppResult<RepositoryInfo> {
    let repo = open(path)?;
    let (head_branch, head_oid, is_detached) = match repo.head() {
        Ok(head) => {
            let oid = head.target().map(|o| o.to_string());
            let detached = repo.head_detached().unwrap_or(false);
            let branch = if detached {
                None
            } else {
                head.shorthand().map(String::from)
            };
            (branch, oid, detached)
        }
        Err(_) => (None, None, false), // unborn HEAD (fresh repo)
    };
    let is_worktree = repo.is_worktree();
    Ok(RepositoryInfo {
        path: path.to_string(),
        name: repo_name(path),
        head_branch,
        head_oid,
        is_detached,
        is_bare: repo.is_bare(),
        state: state_name(repo.state()).to_string(),
        is_worktree,
        main_path: if is_worktree {
            super::worktree::main_workdir(&repo)
        } else {
            None
        },
    })
}

fn status_kind(status: git2::Status, staged: bool) -> Option<String> {
    let kind = if staged {
        if status.is_index_new() {
            "new"
        } else if status.is_index_modified() {
            "modified"
        } else if status.is_index_deleted() {
            "deleted"
        } else if status.is_index_renamed() {
            "renamed"
        } else if status.is_index_typechange() {
            "typechange"
        } else {
            return None;
        }
    } else {
        if status.is_conflicted() {
            "conflicted"
        } else if status.is_wt_new() {
            "untracked"
        } else if status.is_wt_modified() {
            "modified"
        } else if status.is_wt_deleted() {
            "deleted"
        } else if status.is_wt_renamed() {
            "renamed"
        } else if status.is_wt_typechange() {
            "typechange"
        } else {
            return None;
        }
    };
    Some(kind.to_string())
}

pub fn status(path: &str) -> AppResult<StatusSummary> {
    let repo = open(path)?;
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .renames_head_to_index(true)
        .include_ignored(false);

    let statuses = repo.statuses(Some(&mut opts))?;
    let mut files = Vec::with_capacity(statuses.len());
    for entry in statuses.iter() {
        let s = entry.status();
        let path = entry
            .index_to_workdir()
            .and_then(|d| d.new_file().path())
            .or_else(|| entry.head_to_index().and_then(|d| d.new_file().path()))
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| entry.path().unwrap_or_default().to_string());
        let orig_path = entry
            .head_to_index()
            .and_then(|d| d.old_file().path())
            .map(|p| p.to_string_lossy().to_string())
            .filter(|old| *old != path);
        let unstaged = status_kind(s, false);
        let submodule = entry
            .index_to_workdir()
            .filter(|delta| unstaged.is_some() && delta.new_file().mode() == git2::FileMode::Commit)
            .and_then(|_| super::submodule::commits(&repo, &path));
        files.push(FileStatus {
            path,
            orig_path,
            staged: status_kind(s, true),
            unstaged,
            submodule,
        });
    }

    let (branch, ahead, behind) = upstream_divergence(&repo);
    Ok(StatusSummary {
        files,
        branch,
        ahead,
        behind,
    })
}

const AHEAD_BEHIND_CAP: usize = 4096;

pub fn ahead_behind(repo: &Repository, local: git2::Oid, upstream: git2::Oid) -> (usize, usize) {
    type Counts = HashMap<(git2::Oid, git2::Oid), (usize, usize)>;
    static KNOWN: OnceLock<Mutex<Counts>> = OnceLock::new();
    if local == upstream {
        return (0, 0);
    }
    if repo.is_shallow() {
        return repo.graph_ahead_behind(local, upstream).unwrap_or((0, 0));
    }
    let known = KNOWN.get_or_init(Default::default);
    if let Some(counts) = known
        .lock()
        .ok()
        .and_then(|k| k.get(&(local, upstream)).copied())
    {
        return counts;
    }
    let Ok(counts) = repo.graph_ahead_behind(local, upstream) else {
        return (0, 0);
    };
    if let Ok(mut known) = known.lock() {
        if known.len() >= AHEAD_BEHIND_CAP {
            known.clear();
        }
        known.insert((local, upstream), counts);
    }
    counts
}

pub fn upstream_divergence(repo: &Repository) -> (Option<String>, usize, usize) {
    let head = match repo.head() {
        Ok(h) => h,
        Err(_) => return (None, 0, 0),
    };
    let branch_name = head.shorthand().map(String::from);
    let local_oid = match head.target() {
        Some(o) => o,
        None => return (branch_name, 0, 0),
    };
    let upstream_oid = head
        .shorthand()
        .and_then(|name| repo.find_branch(name, git2::BranchType::Local).ok())
        .and_then(|b| b.upstream().ok())
        .and_then(|u| u.get().target());
    match upstream_oid {
        Some(up) => {
            let (ahead, behind) = ahead_behind(repo, local_oid, up);
            (branch_name, ahead, behind)
        }
        None => (branch_name, 0, 0),
    }
}

pub fn ref_fingerprint(path: &str) -> AppResult<String> {
    let repo = open(path)?;
    let mut parts: Vec<String> = Vec::new();
    parts.push(format!("state:{}", state_name(repo.state())));
    match repo.head() {
        Ok(head) => parts.push(format!(
            "HEAD:{}:{}",
            head.shorthand().unwrap_or(""),
            head.target().map(|o| o.to_string()).unwrap_or_default()
        )),
        Err(_) => parts.push("HEAD:unborn".to_string()),
    }
    for reference in repo.references()?.flatten() {
        let name = reference.name().unwrap_or("").to_string();
        let target = reference
            .target()
            .map(|o| o.to_string())
            .or_else(|| reference.symbolic_target().map(String::from))
            .unwrap_or_default();
        parts.push(format!("{name}:{target}"));
    }
    parts.extend(super::worktree::fingerprint_parts(&repo));
    parts.sort();
    Ok(parts.join("\n"))
}

pub fn init(path: &str) -> AppResult<RepositoryInfo> {
    Repository::init(path)?;
    info(path)
}

pub fn list_files(path: &str) -> AppResult<Vec<String>> {
    let repo = open(path)?;
    let index = repo.index()?;
    Ok(index
        .iter()
        .filter_map(|entry| String::from_utf8(entry.path).ok())
        .collect())
}

pub fn get_config(repo_path: Option<&str>, key: &str) -> AppResult<Option<String>> {
    let config = match repo_path {
        Some(p) => open(p)?.config()?,
        None => git2::Config::open_default()?,
    };
    match config.get_string(key) {
        Ok(v) => Ok(Some(v)),
        Err(e) if e.code() == git2::ErrorCode::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn get_local_config(repo_path: &str, key: &str) -> AppResult<Option<String>> {
    let config = open(repo_path)?
        .config()?
        .open_level(git2::ConfigLevel::Local)?;
    let mut entries = config.entries(None)?;
    let mut value = None;
    while let Some(entry) = entries.next() {
        let entry = entry?;
        if entry.include_depth() == 0 && entry.name() == Some(key) {
            value = entry.value().map(str::to_owned);
        }
    }
    Ok(value)
}

pub fn set_config(repo_path: Option<&str>, key: &str, value: &str, global: bool) -> AppResult<()> {
    if let (false, Some(path), "angkorgit.accounts") = (global, repo_path, key) {
        open(path)?
            .config()?
            .open_level(git2::ConfigLevel::Local)?
            .set_multivar(key, ".*", value)?;
        return Ok(());
    }
    let mut config = match (global, repo_path) {
        (false, Some(path)) => open(path)?.config()?,
        _ => git2::Config::open_default()?
            .open_level(git2::ConfigLevel::Global)
            .map_err(AppError::from)?,
    };
    config.set_str(key, value)?;
    Ok(())
}
