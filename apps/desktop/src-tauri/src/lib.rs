#![allow(non_snake_case)] // command args mirror camelCase IPC payloads

mod account_check;
mod ai_cli;
mod cli;
mod commands;
mod core;
mod editors;
mod error;
mod fonts;
mod forge;
mod forge_repositories;
mod http;
mod proc;
mod state;
mod terminal;
mod watcher;

pub mod test_api {
    #[cfg(unix)]
    pub use crate::ai_cli::background_process_signals_available;
    pub use crate::core::accounts::{self, AccountRef};
    pub use crate::core::blame::blame_file;
    pub use crate::core::branch::{
        can_fast_forward, checkout_branch, checkout_detached, cherry_pick, cherry_pick_many,
        create as branch_create, list as branches, merge, rebase, rebase_abort, rebase_commits,
        rebase_continue, rebase_interactive, reset,
    };
    pub use crate::core::commit::{amend, commit, merge_message, revert, reword};
    pub use crate::core::conflict::{
        list as conflict_list, read as conflict_read, resolve as conflict_resolve,
    };
    pub use crate::core::diff::{
        commit_diff_with, commit_file_diff, commit_file_diff_with, commit_files,
        compare_file_diff_with, compare_files, file_diff, file_diff_with,
    };
    pub use crate::core::files::{file_contents, index_files, tree_files};
    pub use crate::core::group_update::{
        cancel as group_update_cancel, control as group_update_control,
        finish as group_update_finish, start as group_update_start, GroupUpdateControl,
    };
    pub use crate::core::history::{
        file_history, list as history, position as history_position, search as history_search,
        unpushed,
    };
    pub use crate::core::hooks::{repo_hooks, runner_available as hook_runner_available};
    pub use crate::core::index_refresh::refresh as refresh_index;
    pub use crate::core::misc::{
        stash_create, stash_files, stash_list, stash_pop, stash_restore_files, tag_create,
        tag_delete, tag_list,
    };
    pub use crate::core::post_hooks;
    pub use crate::core::pull_preview::pull_preview;
    pub use crate::core::remote::{
        add as remote_add, checkout_remote_ref, fetch, group_update, group_update_controlled,
        list as remote_list, pull, push, push_specs, push_tag, set_credential_prefs,
    };
    pub use crate::core::repo::get_local_config;
    pub use crate::core::repo::{
        cleanup_state, discover, info as repo_info, init, ref_fingerprint, set_config, status,
    };
    pub use crate::core::scan::{scan as scan_repositories, SCAN_MAX_DEPTH};
    pub use crate::core::stage::{
        discard_all, discard_file, discard_line, discard_staged_all, discard_staged_file,
        stage_all, stage_file, stage_files, stage_hunk, stage_line, unstage_all, unstage_file,
        unstage_files, unstage_hunk, unstage_line,
    };
    pub use crate::core::submodule::{
        list as submodule_list, synced as submodule_synced, update as submodule_update,
    };
    pub use crate::core::types::HistoryQuery;
    pub use crate::core::types::HistorySearchQuery;
    pub use crate::core::types::PullPreview;
    pub use crate::core::types::RebaseTodoEntry;
    pub use crate::core::types::WorktreeAddRequest;
    pub use crate::core::worktree::{
        add as worktree_add, list as worktree_list, prune as worktree_prune,
        remove as worktree_remove,
    };
}

#[cfg(target_os = "linux")]
fn compact_wayland_titlebar(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use gtk::prelude::{CssProviderExt, GtkWindowExt, StyleContextExt, WidgetExt};
    use tauri::Manager;

    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    let gtk_window = window.gtk_window()?;
    let Some(titlebar) = gtk_window.titlebar() else {
        return Ok(());
    };
    let provider = gtk::CssProvider::new();
    provider.load_from_data(
        b".angkorgit-compact-titlebar headerbar { min-height: 28px; padding: 0; }\
          .angkorgit-compact-titlebar headerbar button.titlebutton { min-height: 24px; min-width: 24px; padding: 0; margin: 0; }",
    )?;
    titlebar
        .style_context()
        .add_class("angkorgit-compact-titlebar");
    if let Some(screen) = titlebar.screen() {
        gtk::StyleContext::add_provider_for_screen(
            &screen,
            &provider,
            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
    }
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            cli::on_second_instance(app, argv, cwd);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            use tauri::Manager;
            #[cfg(target_os = "linux")]
            let _ = compact_wayland_titlebar(app);
            if let Ok(dir) = app.path().app_config_dir() {
                let _ = core::accounts::CONFIG_DIR.set(dir);
            }
            let notifier = app.handle().clone();
            let _ = core::accounts::HTTP_KEPT_LISTENER.set(Box::new(move |host| {
                use tauri::Emitter;
                let _ = notifier.emit("account-http-kept", host);
            }));
            let args: Vec<String> = std::env::args().collect();
            if let Some(request) = cli::parse_args(&args, None) {
                cli::queue(request);
            }
            Ok(())
        })
        .manage(terminal::TerminalState::default())
        .manage(watcher::WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            commands::repo_open,
            commands::repo_info,
            commands::repo_ref_fingerprint,
            commands::repo_init,
            commands::repo_status,
            commands::state_cleanup,
            commands::repo_clone,
            commands::recent_repositories,
            commands::recent_remove,
            commands::recent_add_many,
            commands::repositories_scan,
            commands::config_get,
            commands::config_set,
            commands::stage_file,
            commands::stage_files,
            commands::unstage_file,
            commands::unstage_files,
            commands::stage_all,
            commands::unstage_all,
            commands::discard_file,
            commands::discard_files,
            commands::discard_all,
            commands::discard_staged_file,
            commands::discard_staged_all,
            commands::stage_hunk,
            commands::unstage_hunk,
            commands::stage_line,
            commands::unstage_line,
            commands::discard_line,
            commands::open_path,
            commands::read_file,
            commands::write_file,
            commands::reveal_path,
            commands::paths_exist,
            commands::delete_file,
            commands::commit_create,
            commands::commit_amend,
            commands::repo_hooks,
            commands::commit_reword,
            commands::history_unpushed,
            commands::fonts_list,
            commands::merge_message,
            commands::merge_can_ff,
            commands::commit_revert,
            commands::history_list,
            commands::history_position,
            commands::history_search,
            commands::history_commit,
            commands::history_file,
            commands::repo_files,
            commands::branch_list,
            commands::branch_create,
            commands::branch_delete,
            commands::branch_rename,
            commands::branch_checkout,
            commands::checkout_detached,
            commands::branch_merge,
            commands::merge_abort,
            commands::branch_rebase,
            commands::rebase_continue,
            commands::rebase_abort,
            commands::rebase_commits,
            commands::rebase_interactive,
            commands::cherry_pick,
            commands::cherry_pick_many,
            commands::reset_to,
            commands::remote_list,
            commands::remote_add,
            commands::remote_edit,
            commands::remote_remove,
            commands::remote_fetch,
            commands::remote_pull,
            commands::pull_preview,
            commands::repository_group_update,
            commands::repository_group_start,
            commands::repository_group_cancel,
            commands::repository_group_finish,
            commands::remote_pull_branch,
            commands::remote_push,
            commands::remote_push_tag,
            commands::stash_list,
            commands::stash_create,
            commands::stash_apply,
            commands::stash_pop,
            commands::stash_drop,
            commands::stash_files,
            commands::stash_restore_files,
            commands::tag_list,
            commands::tag_create,
            commands::tag_delete,
            commands::submodule_list,
            commands::submodule_update,
            commands::worktree_list,
            commands::worktree_add,
            commands::worktree_remove,
            commands::worktree_prune,
            commands::diff_file,
            commands::diff_commit,
            commands::diff_commit_files,
            commands::diff_commit_file,
            commands::tree_files,
            commands::index_files,
            commands::file_contents,
            commands::staged_patch,
            commands::conflict_list,
            commands::conflict_read,
            commands::conflict_resolve,
            commands::term_create,
            commands::term_write,
            commands::term_resize,
            commands::term_kill,
            commands::watch_repo,
            commands::watch_stop,
            commands::credential_store,
            commands::credential_prefs_set,
            commands::ssh_public_key,
            commands::ssh_key_generate,
            commands::account_list,
            commands::account_forge_request,
            commands::account_add,
            commands::account_remove,
            commands::account_set_default,
            commands::account_set_allow_http,
            commands::account_check,
            commands::ai_key_get,
            commands::ai_key_set,
            commands::ai_key_delete,
            commands::http_request,
            commands::forge_request,
            commands::pr_checkout,
            commands::ai_cli_detect,
            commands::ai_cli_run,
            commands::cli_pending_open,
            commands::cli_status,
            commands::cli_install,
            commands::cli_uninstall,
            commands::editors_detect,
            commands::editor_open,
            commands::file_blame,
        ])
        .build(tauri::generate_context!())
        .expect("error while running AngKorGit");

    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    cli::request_open(app, path.to_string_lossy().into_owned());
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app, event);
    });
}
