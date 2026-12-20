//! Stops SpaceNinjaServer, warframe-irc-server, warframe-hub-server, and all child processes
//! launched from the OpenWF Server directory containing this executable.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

fn find_server_root() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("."));
    let mut cur = exe.parent().unwrap_or(Path::new(".")).to_path_buf();
    for _ in 0..5 {
        if cur.join("SpaceNinjaServer").is_dir() {
            return cur;
        }
        if !cur.pop() {
            break;
        }
    }
    exe.parent().unwrap_or(Path::new(".")).to_path_buf()
}

fn contains_ci(haystack: &str, needle: &str) -> bool {
    haystack.to_ascii_lowercase().contains(&needle.to_ascii_lowercase())
}

fn main() {
    let root = find_server_root();
    let server_path = root.join("SpaceNinjaServer").to_string_lossy().into_owned();
    let irc_path = root
        .join("warframe-irc-server")
        .join("warframe-irc-server.exe")
        .to_string_lossy()
        .into_owned();
    let hub_path = root
        .join("warframe-hub-server")
        .join("warframe-hub-server.exe")
        .to_string_lossy()
        .into_owned();
    let targets = [server_path, irc_path, hub_path];

    let mut sys = System::new();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_cmd(UpdateKind::Always)
            .with_exe(UpdateKind::Always),
    );

    let self_pid = Pid::from_u32(std::process::id());
    let mut ids: HashSet<Pid> = HashSet::new();

    for (&pid, proc_) in sys.processes() {
        if pid == self_pid {
            continue;
        }
        let cmdline = proc_
            .cmd()
            .iter()
            .map(|s| s.to_string_lossy())
            .collect::<Vec<_>>()
            .join(" ");
        let exe_str = proc_
            .exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        if targets
            .iter()
            .any(|t| contains_ci(&cmdline, t) || contains_ci(&exe_str, t))
        {
            ids.insert(pid);
        }
    }

    // Collect all descendant processes until fixed point.
    loop {
        let mut added = false;
        for (&pid, proc_) in sys.processes() {
            if pid == self_pid || ids.contains(&pid) {
                continue;
            }
            if let Some(parent) = proc_.parent() {
                if ids.contains(&parent) {
                    ids.insert(pid);
                    added = true;
                }
            }
        }
        if !added {
            break;
        }
    }

    let mut stopped = 0usize;
    for pid in &ids {
        if let Some(proc_) = sys.process(*pid) {
            if proc_.kill() {
                stopped += 1;
            }
        }
    }
    println!("Stopped {} OpenWF server process(es).", stopped);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_contains_ci() {
        assert!(contains_ci(
            r"C:\Users\Bartek\OpenWF\SpaceNinjaServer\build\index.js",
            r"c:\users\bartek\openwf\spaceninjaserver"
        ));
        assert!(!contains_ci("notepad.exe", "SpaceNinjaServer"));
    }
}
