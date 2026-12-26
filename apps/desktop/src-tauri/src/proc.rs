use std::ffi::OsStr;
use std::process::Command;

#[cfg(windows)]
pub(crate) const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
pub fn hidden<S: AsRef<OsStr>>(program: S) -> Command {
    use std::os::windows::process::CommandExt;
    let mut command = Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(not(windows))]
pub fn hidden<S: AsRef<OsStr>>(program: S) -> Command {
    Command::new(program)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    fn rust_sources(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
        for entry in std::fs::read_dir(dir).expect("read src dir").flatten() {
            let path = entry.path();
            if path.is_dir() {
                rust_sources(&path, out);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                out.push(path);
            }
        }
    }

    fn outside_test_modules(text: &str) -> Vec<(usize, &str)> {
        let mut kept = Vec::new();
        let mut skipping = false;
        let mut opened = false;
        let mut depth = 0i64;
        for (index, line) in text.lines().enumerate() {
            if !skipping && line.trim() == "#[cfg(test)]" {
                skipping = true;
                opened = false;
                depth = 0;
                continue;
            }
            if skipping {
                for c in line.chars() {
                    match c {
                        '{' => {
                            depth += 1;
                            opened = true;
                        }
                        '}' => depth -= 1,
                        _ => {}
                    }
                }
                if (opened && depth <= 0) || (!opened && line.trim_end().ends_with(';')) {
                    skipping = false;
                }
                continue;
            }
            kept.push((index, line));
        }
        kept
    }

    #[test]
    fn no_production_code_launches_cmd() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files = Vec::new();
        rust_sources(&src, &mut files);
        let mut offenders = Vec::new();
        for file in files {
            let text = std::fs::read_to_string(&file).expect("read source");
            for (index, line) in outside_test_modules(&text) {
                let lower = line.to_ascii_lowercase();
                if lower.contains("hidden(\"cmd\")") || lower.contains("hidden(\"cmd.exe\")") {
                    offenders.push(format!("{}:{}", file.display(), index + 1));
                }
            }
        }
        assert!(
            offenders.is_empty(),
            "cmd.exe re-parses its command line, so a path holding & or % runs commands: {}",
            offenders.join(", ")
        );
    }

    #[test]
    fn test_modules_are_left_out_of_the_cmd_scan() {
        let text = "fn a() {}\n#[cfg(test)]\nmod tests {\n    fn b() { hidden(\"cmd\"); }\n}\nfn c() { hidden(\"cmd\"); }\n";
        let kept: Vec<usize> = outside_test_modules(text)
            .into_iter()
            .map(|(index, _)| index)
            .collect();
        assert_eq!(kept, vec![0, 5]);
    }

    #[test]
    fn every_spawn_goes_through_hidden() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files = Vec::new();
        rust_sources(&src, &mut files);
        let mut offenders = Vec::new();
        for file in files {
            if file.file_name().is_some_and(|name| name == "proc.rs") {
                continue;
            }
            let text = std::fs::read_to_string(&file).expect("read source");
            for (index, line) in text.lines().enumerate() {
                if line.contains("Command::new(") {
                    offenders.push(format!("{}:{}", file.display(), index + 1));
                }
            }
        }
        assert!(
            offenders.is_empty(),
            "spawn without proc::hidden (flashes a console window on Windows): {}",
            offenders.join(", ")
        );
    }
}
