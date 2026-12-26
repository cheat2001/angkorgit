use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use git2::ConfigLevel;

const SLOW_STATUS: Duration = Duration::from_millis(300);
const COOLDOWN: Duration = Duration::from_secs(120);

fn claim(attempts: &mut HashMap<String, Instant>, path: &str, now: Instant) -> bool {
    let recent = attempts
        .get(path)
        .is_some_and(|last| now.duration_since(*last) < COOLDOWN);
    if !recent {
        attempts.insert(path.to_string(), now);
    }
    !recent
}

pub fn after_status(path: &str, took: Duration) {
    static ATTEMPTS: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    if took < SLOW_STATUS {
        return;
    }
    let claimed = ATTEMPTS
        .get_or_init(Default::default)
        .lock()
        .is_ok_and(|mut attempts| claim(&mut attempts, path, Instant::now()));
    if claimed {
        let path = path.to_string();
        std::thread::spawn(move || refresh(&path));
    }
}

fn brings_its_own_filters(path: &str) -> bool {
    let Ok(config) = super::repo::open(path).and_then(|repo| Ok(repo.config()?.snapshot()?)) else {
        return true;
    };
    let Ok(mut entries) = config.entries(Some(r"^filter\..*\.(clean|process)$")) else {
        return true;
    };
    while let Some(entry) = entries.next() {
        match entry {
            Ok(entry)
                if !matches!(
                    entry.level(),
                    ConfigLevel::ProgramData
                        | ConfigLevel::System
                        | ConfigLevel::XDG
                        | ConfigLevel::Global
                ) =>
            {
                return true
            }
            Ok(_) => {}
            Err(_) => return true,
        }
    }
    false
}

pub fn refresh(path: &str) -> bool {
    if brings_its_own_filters(path) {
        return false;
    }
    let mut command = crate::proc::hidden("git");
    command
        .args([
            "-c",
            "core.fsmonitor=false",
            "status",
            "--porcelain",
            "--untracked-files=no",
            "--ignore-submodules=all",
        ])
        .current_dir(path)
        .env("PATH", crate::ai_cli::search_path(None))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    for var in super::hooks::REPO_ENV {
        command.env_remove(var);
    }
    command.status().is_ok_and(|status| status.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repository_is_refreshed_at_most_once_per_cooldown() {
        let mut attempts = HashMap::new();
        let start = Instant::now();
        assert!(claim(&mut attempts, "/a", start));
        assert!(!claim(&mut attempts, "/a", start + COOLDOWN / 2));
        assert!(claim(&mut attempts, "/b", start));
        assert!(claim(&mut attempts, "/a", start + COOLDOWN));
    }
}
