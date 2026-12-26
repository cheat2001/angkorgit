use std::path::{Component, Path, PathBuf};

use crate::error::{AppError, AppResult};

fn outside(file: &str) -> AppError {
    AppError::other(format!(
        "{file} points outside this repository, so AngKorGit left it alone"
    ))
}

pub fn is_present(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}

pub fn contained(workdir: &Path, file: &str) -> AppResult<PathBuf> {
    let rel = Path::new(file);
    let plain = !file.is_empty()
        && rel
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
    if !plain {
        return Err(outside(file));
    }
    let root = workdir.canonicalize()?;
    let full = workdir.join(rel);
    let nearest = full
        .ancestors()
        .skip(1)
        .find(|dir| is_present(dir))
        .ok_or_else(|| outside(file))?;
    let nearest = nearest.canonicalize().map_err(|_| outside(file))?;
    if !nearest.starts_with(&root) {
        return Err(outside(file));
    }
    Ok(full)
}

pub fn contained_target(workdir: &Path, file: &str) -> AppResult<PathBuf> {
    let full = contained(workdir, file)?;
    if full.is_symlink() {
        let target = full.canonicalize().map_err(|_| outside(file))?;
        if !target.starts_with(workdir.canonicalize()?) {
            return Err(outside(file));
        }
    }
    Ok(full)
}

pub fn read_as_git(workdir: &Path, file: &str, limit: Option<u64>) -> AppResult<Vec<u8>> {
    let full = contained(workdir, file)?;
    let meta = full.symlink_metadata()?;
    if meta.file_type().is_symlink() {
        let target = std::fs::read_link(&full)?;
        return Ok(target.to_string_lossy().into_owned().into_bytes());
    }
    if let Some(limit) = limit.filter(|limit| meta.len() > *limit) {
        return Err(AppError::other(format!(
            "{file} is larger than {} MB",
            limit / 1024 / 1024
        )));
    }
    Ok(std::fs::read(full)?)
}

pub fn remove_entry(path: &Path) -> std::io::Result<()> {
    let meta = path.symlink_metadata()?;
    if meta.file_type().is_symlink() {
        return std::fs::remove_file(path).or_else(|_| std::fs::remove_dir(path));
    }
    if meta.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

pub fn remove_file_entry(path: &Path) -> std::io::Result<()> {
    if path.symlink_metadata()?.is_dir() {
        return Err(std::io::Error::other(format!(
            "{} is a folder now, so it was left alone",
            path.display()
        )));
    }
    remove_entry(path)
}

pub fn write_edited(
    workdir: &Path,
    file: &str,
    content: &str,
    expected: Option<&str>,
) -> AppResult<()> {
    let full = contained_target(workdir, file)?;
    if let Some(expected) = expected {
        let unchanged = match std::fs::read(&full) {
            Ok(bytes) => bytes == expected.as_bytes(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(error) => return Err(error.into()),
        };
        if !unchanged {
            return Err(AppError::FileChanged(file.to_string()));
        }
    }
    std::fs::write(full, content)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_plain_paths_inside_the_working_copy_are_accepted() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join("src")).unwrap();
        assert!(contained(root.path(), "src/new/file.txt").is_ok());
        for bad in ["", "../x", "src/../../x", "/etc/hosts", "."] {
            assert!(contained(root.path(), bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_save_is_refused_when_the_file_changed_or_vanished_since_it_was_read() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("a.txt");
        std::fs::write(&file, "one\r\n").unwrap();
        write_edited(root.path(), "a.txt", "two\r\n", Some("one\r\n")).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"two\r\n");

        std::fs::write(&file, "someone else").unwrap();
        let refused = write_edited(root.path(), "a.txt", "mine", Some("two\r\n"));
        assert!(matches!(refused, Err(AppError::FileChanged(_))));
        assert_eq!(std::fs::read(&file).unwrap(), b"someone else");

        std::fs::remove_file(&file).unwrap();
        let refused = write_edited(root.path(), "a.txt", "mine", Some("someone else"));
        assert!(matches!(refused, Err(AppError::FileChanged(_))));
        assert!(!file.exists());

        write_edited(root.path(), "a.txt", "mine", None).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"mine");
    }

    #[cfg(unix)]
    #[test]
    fn links_that_leave_the_working_copy_are_never_followed() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let secret = elsewhere.path().join("secret");
        std::fs::write(&secret, "private").unwrap();
        symlink(&secret, root.path().join("link")).unwrap();
        symlink(elsewhere.path(), root.path().join("folder")).unwrap();
        symlink(elsewhere.path().join("new"), root.path().join("dangling")).unwrap();
        std::fs::write(root.path().join("real"), "ok").unwrap();
        symlink("real", root.path().join("inner")).unwrap();

        for bad in ["link", "folder/secret", "dangling"] {
            assert!(contained_target(root.path(), bad).is_err(), "{bad}");
            assert!(write_edited(root.path(), bad, "x", None).is_err(), "{bad}");
        }
        assert!(contained_target(root.path(), "inner").is_ok());
        assert_eq!(std::fs::read(&secret).unwrap(), b"private");
        assert!(!elsewhere.path().join("new").exists());
        assert_eq!(
            read_as_git(root.path(), "link", None).unwrap(),
            secret.to_string_lossy().as_bytes()
        );

        remove_entry(&root.path().join("dangling")).unwrap();
        remove_entry(&root.path().join("folder")).unwrap();
        assert!(!is_present(&root.path().join("dangling")));
        assert!(secret.exists());
    }
}
