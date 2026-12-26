import type {
  GroupUpdateResult,
  GroupUpdateReceipt,
  BranchInfo,
  CliAgentInfo,
  CliRunRequest,
  CliRunResult,
  CommitFileInfo,
  CommitInfo,
  ConflictFile,
  FileDiff,
  HistoryPage,
  HistoryPosition,
  HistorySearch,
  HistorySearchQuery,
  HistoryQuery,
  HttpRequest,
  HttpResponse,
  AccountRepositoryPage,
  RepositoryCursor,
  RebaseTodoEntry,
  RecentRepository,
  RepositoryScan,
  RemoteInfo,
  RepositoryInfo,
  StashInfo,
  PullPreview,
  StatusSummary,
  SubmoduleInfo,
  TagInfo,
  WorktreeAddRequest,
  WorktreeInfo,
  HookWarningEvent,
  RepoHooks,
  DiscardBatch,
} from '@angkorgit/core';
import { listAccountRepositories } from '@angkorgit/core';
import type { FileBlame } from '@angkorgit/core';
let demo = null as unknown as typeof import('./demo');

export interface OpOutcome {
  status: 'ok' | 'conflicts' | 'up_to_date' | 'fast_forward' | 'hooks_skipped';
  message: string;
}

export interface IpcError {
  code: string;
  message: string;
  detail?: string;
}

export interface PostHookProgress {
  repoPath: string;
  hook: string;
  running: boolean;
}

export interface CommitOutcome {
  oid: string;
  hookWarning: string | null;
}

export interface GeneratedKey {
  path: string;
  publicKey: string;
}

export interface HostingAccountRef {
  host: string;
  username: string;
}

export interface HostingAccount extends HostingAccountRef {
  provider: string;
  verified: boolean;
  email?: string | null;
  verifiedAt?: number | null;
  expiresAt?: string | null;
  isDefault?: boolean;
  allowHttp?: boolean;
}

export interface CliToolStatus {
  path: string;
  aliasPath?: string;
}

export interface EditorInfo {
  id: string;
  label: string;
  path: string;
  launch: 'binary' | 'app';
}

export interface FontFamily {
  family: string;
  monospaced: boolean;
}

export type CliRequest =
  | { kind: 'open'; path: string }
  | { kind: 'clone'; url: string; into: string; branch?: string };

export type AccountCheckStatus = 'ok' | 'unauthorized' | 'unreachable' | 'unsupported' | 'no_token';

export interface AccountCheckResult {
  status: AccountCheckStatus;
  expiresAt: string | null;
  accounts: HostingAccount[];
}

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

if (!isTauri()) {
  demo = await import('./demo');
}

async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

export const overlayTitleBar =
  isTauri() && typeof navigator !== 'undefined' && navigator.platform.toUpperCase().includes('MAC');

export async function fullscreenState(): Promise<boolean> {
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow()
    .isFullscreen()
    .catch(() => false);
}

const demoListeners = new Map<string, Set<(payload: unknown) => void>>();

function demoEmit(event: string, payload: unknown): void {
  for (const handler of demoListeners.get(event) ?? []) handler(payload);
}

export async function listen(event: string, handler: (payload: unknown) => void): Promise<() => void> {
  if (!isTauri()) {
    const handlers = demoListeners.get(event) ?? new Set();
    handlers.add(handler);
    demoListeners.set(event, handlers);
    return () => handlers.delete(handler);
  }
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen(event, (e) => handler(e.payload));
  return unlisten;
}

const delay = (ms = 120) => new Promise((r) => setTimeout(r, ms));

const DEMO_AI_KEYS = 'angkorgit-demo-ai-keys';
const DEMO_SEARCH_DELAY = 'angkorgit-demo-search-delay';
const DEMO_NOTHING_STAGED = 'angkorgit-demo-nothing-staged';

function demoNothingStaged(): boolean {
  try {
    return localStorage.getItem(DEMO_NOTHING_STAGED) === '1';
  } catch {
    return false;
  }
}
const DEMO_HOOKS = 'angkorgit-demo-hooks';
const DEMO_HOOKS_DELAY = 'angkorgit-demo-hooks-delay';

function demoHooks(): 'pass' | 'fail' | null {
  try {
    const value = localStorage.getItem(DEMO_HOOKS);
    return value === 'pass' || value === 'fail' ? value : null;
  } catch {
    return null;
  }
}

function demoHooksDelay(): number {
  try {
    const ms = Number(localStorage.getItem(DEMO_HOOKS_DELAY));
    return ms > 0 ? ms : 200;
  } catch {
    return 200;
  }
}

const DEMO_POST_HOOK_OUTPUT: Record<string, string[]> = {
  'post-checkout': [
    'Installing dependencies for the checked-out branch…',
    '\u001b[31mnpm ERR!\u001b[39m network request to registry.npmjs.org failed',
    'husky - post-checkout script failed (code 1)',
  ],
  'post-merge': [
    'Installing dependencies after the merge…',
    '\u001b[31mnpm ERR!\u001b[39m network request to registry.npmjs.org failed',
    'husky - post-merge script failed (code 1)',
  ],
};

const DEMO_POST_HOOKS = 'angkorgit-demo-post-hooks';

function demoPostHooks(): 'pass' | 'fail' | null {
  try {
    const value = localStorage.getItem(DEMO_POST_HOOKS);
    return value === 'pass' || value === 'fail' ? value : null;
  } catch {
    return null;
  }
}

function demoPostHookWarning(path: string, hook: string): HookWarningEvent {
  return {
    repoPath: path,
    hook,
    status: 1,
    timedOut: false,
    message: `The ${hook} hook failed (exit code 1).`,
    output: (DEMO_POST_HOOK_OUTPUT[hook] ?? []).join('\n'),
  };
}

const demoRunningPostHooks = new Map<string, string>();

async function demoRunPostHook(path: string, hook: string, noVerify = false, reportWarning = true): Promise<HookWarningEvent | null> {
  const runningHook = demoRunningPostHooks.get(path);
  if (runningHook) throw { code: 'operation_running', message: `${runningHook} is still running in ${path.split(/[\\/]/).filter(Boolean).pop() ?? path}` };
  const mode = demoPostHooks();
  if (!mode || noVerify) return null;
  const progress: PostHookProgress = { repoPath: path, hook, running: true };
  demoRunningPostHooks.set(path, hook);
  demoEmit('post-hook-progress', progress);
  try {
    await delay(demoHooksDelay());
  } finally {
    demoRunningPostHooks.delete(path);
    demoEmit('post-hook-progress', { ...progress, running: false });
  }
  const warning = mode === 'fail' ? demoPostHookWarning(path, hook) : null;
  if (warning && reportWarning) demoEmit('hook-warning', warning);
  return warning;
}

const demoGroupRunsSkippingHooks = new Set<string>();

const DEMO_DISCARD_FAILS = 'angkorgit-demo-discard-fails';

function demoDiscardFails(): string | null {
  try {
    return localStorage.getItem(DEMO_DISCARD_FAILS);
  } catch {
    return null;
  }
}

const DEMO_HOOKS_IN_WORKTREE = 'angkorgit-demo-hooks-in-worktree';

function demoHooksInWorktree(): boolean {
  try {
    return localStorage.getItem(DEMO_HOOKS_IN_WORKTREE) === '1';
  } catch {
    return false;
  }
}

const DEMO_PUSH_REJECTED = 'angkorgit-demo-push-rejected';
const DEMO_CHECKOUT = 'angkorgit-demo-checkout';

const DEMO_FILE_CHANGED = 'angkorgit-demo-file-changed';

function demoFileChanged(): boolean {
  try {
    const changed = localStorage.getItem(DEMO_FILE_CHANGED) === '1';
    localStorage.removeItem(DEMO_FILE_CHANGED);
    return changed;
  } catch {
    return false;
  }
}

function demoCheckoutMovesHead(): boolean {
  try {
    return localStorage.getItem(DEMO_CHECKOUT) === '1';
  } catch {
    return false;
  }
}

function demoPushRejected(): boolean {
  try {
    return localStorage.getItem(DEMO_PUSH_REJECTED) === '1';
  } catch {
    return false;
  }
}

async function demoPushOutcome(message: string, noVerify: boolean, rejectable: boolean): Promise<OpOutcome> {
  await delay(demoHooks() && !noVerify ? demoHooksDelay() : 400);
  if (demoHooks() === 'fail' && !noVerify) {
    const failure: IpcError = {
      code: 'hook_failed',
      message: 'The pre-push hook failed (exit code 1).',
      detail: [
        'Running the test suite before pushing…',
        '\u001b[31mFAIL\u001b[39m tests/unit/graphLayout.test.ts > keeps lanes stable across pages',
        '',
        'Tests  1 failed | 286 passed (287)',
        'husky - pre-push script failed (code 1)',
      ].join('\n'),
    };
    throw failure;
  }
  if (rejectable && demoPushRejected()) {
    const rejected: IpcError = {
      code: 'non_fast_forward',
      message:
        'The remote has commits this branch does not have yet. Pull with rebase to bring them in first, or force push if you rewrote commits that were already pushed (amend or rebase).',
    };
    throw rejected;
  }
  return { status: 'ok', message };
}

async function demoCommitOutcome(oid: string, noVerify: boolean): Promise<CommitOutcome> {
  await delay(demoHooksDelay());
  if (demoHooks() === 'fail' && !noVerify) {
    const failure: IpcError = {
      code: 'hook_failed',
      message: 'The pre-commit hook failed (exit code 1).',
      detail: [
        '\u001b[31m✖\u001b[39m eslint --fix:',
        '',
        'src/features/graph/CommitGraph.tsx',
        "  42:7  error  'unusedLane' is assigned a value but never used  no-unused-vars",
        '',
        '✖ 1 problem (1 error, 0 warnings)',
        'husky - pre-commit script failed (code 1)',
      ].join('\n'),
    };
    throw failure;
  }
  return { oid, hookWarning: null };
}

const DEMO_SUBMODULE_DRIFT = 'angkorgit-demo-submodule-drift';

function demoSubmoduleDrift(): boolean {
  try {
    return localStorage.getItem(DEMO_SUBMODULE_DRIFT) === '1';
  } catch {
    return false;
  }
}

function clearDemoSubmoduleDrift(): void {
  try {
    localStorage.removeItem(DEMO_SUBMODULE_DRIFT);
  } catch {
    return;
  }
}

const DEMO_PULL_PREVIEW = 'angkorgit-demo-pull-preview';

function demoPullScenario(): 'conflicts' | 'local' | null {
  try {
    const value = localStorage.getItem(DEMO_PULL_PREVIEW);
    return value === 'conflicts' || value === 'local' ? value : null;
  } catch {
    return null;
  }
}

function demoStatusNow(): StatusSummary {
  const base = demoNothingStaged() ? demo.demoUnstagedStatus() : demo.demoStatus;
  const status = demoPullScenario() ? { ...base, behind: 3 } : base;
  return demoSubmoduleDrift() ? { ...status, files: [...status.files, demo.demoDriftedSubmodule] } : status;
}

let demoCli: CliToolStatus | null = null;

function demoAiKeys(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DEMO_AI_KEYS) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

function demoAiKeysSave(keys: Record<string, string>): void {
  localStorage.setItem(DEMO_AI_KEYS, JSON.stringify(keys));
}

function demoSearchDelay(): number {
  try {
    const ms = Number(localStorage.getItem(DEMO_SEARCH_DELAY));
    return ms > 0 ? ms : 40;
  } catch {
    return 40;
  }
}

export const ipc = {
  async openRepository(path: string): Promise<RepositoryInfo> {
    if (!isTauri()) {
      await delay();
      return demo.demoRepoAt(path);
    }
    return invoke('repo_open', { path });
  },
  async repoInfo(path: string): Promise<RepositoryInfo> {
    if (!isTauri()) return demo.demoRepoAt(path);
    return invoke('repo_info', { path });
  },
  async refFingerprint(path: string): Promise<string> {
    if (!isTauri()) return 'demo';
    return invoke('repo_ref_fingerprint', { path });
  },
  async initRepository(path: string): Promise<RepositoryInfo> {
    if (!isTauri()) return demo.demoRepo;
    return invoke('repo_init', { path });
  },
  async cloneRepository(
    url: string,
    into: string,
    branch?: string | null,
    account?: HostingAccountRef | null,
  ): Promise<string> {
    if (!isTauri()) {
      await delay(600);
      return demo.demoRepo.path;
    }
    return invoke('repo_clone', { url, into, branch: branch ?? null, account: account ?? null });
  },
  async status(path: string): Promise<StatusSummary> {
    if (!isTauri()) return demoStatusNow();
    return invoke('repo_status', { path });
  },
  async stateCleanup(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('state_cleanup', { path });
  },
  async recentRepositories(): Promise<RecentRepository[]> {
    if (!isTauri()) return demo.demoRecents;
    return invoke('recent_repositories');
  },
  async addRecents(paths: string[]): Promise<RecentRepository[]> {
    if (!isTauri()) return demo.demoAddRecents(paths);
    return invoke('recent_add_many', { paths });
  },
  async scanRepositories(root: string): Promise<RepositoryScan> {
    if (!isTauri()) return demo.demoScan(root);
    return invoke('repositories_scan', { root });
  },
  async removeRecent(path: string): Promise<RecentRepository[]> {
    if (!isTauri()) return demo.demoRecents.filter((r) => r.path !== path);
    return invoke('recent_remove', { path });
  },

  async configGet(path: string | null, key: string, local = false): Promise<string | null> {
    if (!isTauri()) return key === 'user.name' ? 'Demo User' : key === 'user.email' ? 'demo@angkorgit.dev' : null;
    return invoke('config_get', { path, key, local });
  },
  async configSet(path: string | null, key: string, value: string, global: boolean): Promise<void> {
    if (!isTauri()) return;
    return invoke('config_set', { path, key, value, global });
  },

  async stageFile(path: string, file: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('stage_file', { path, file });
  },
  async stageFiles(path: string, files: string[]): Promise<void> {
    if (!isTauri()) return;
    return invoke('stage_files', { path, files });
  },
  async unstageFile(path: string, file: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('unstage_file', { path, file });
  },
  async unstageFiles(path: string, files: string[]): Promise<void> {
    if (!isTauri()) return;
    return invoke('unstage_files', { path, files });
  },
  async stageAll(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('stage_all', { path });
  },
  async unstageAll(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('unstage_all', { path });
  },
  async discardFile(path: string, file: string): Promise<boolean> {
    if (!isTauri()) return true;
    return invoke('discard_file', { path, file });
  },
  async discardAll(path: string): Promise<string[]> {
    if (!isTauri()) return [];
    return invoke('discard_all', { path });
  },
  async discardFiles(path: string, files: string[], staged: boolean): Promise<DiscardBatch> {
    if (!isTauri()) {
      await demoRunPostHook(path, 'post-checkout');
      const failing = demoDiscardFails();
      return {
        leftovers: [],
        failed: files.filter((file) => file === failing).map((file) => ({ path: file, message: 'Permission denied (os error 13)' })),
      };
    }
    return invoke('discard_files', { path, files, staged });
  },
  async discardStagedFile(path: string, file: string): Promise<boolean> {
    if (!isTauri()) return true;
    return invoke('discard_staged_file', { path, file });
  },
  async discardStagedAll(path: string): Promise<DiscardBatch> {
    if (!isTauri()) {
      const failing = demoDiscardFails();
      return { leftovers: [], failed: failing ? [{ path: failing, message: 'Permission denied (os error 13)' }] : [] };
    }
    return invoke('discard_staged_all', { path });
  },
  async stageHunk(path: string, file: string, hunkIndex: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('stage_hunk', { path, file, hunkIndex });
  },
  async unstageHunk(path: string, file: string, hunkIndex: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('unstage_hunk', { path, file, hunkIndex });
  },
  async stageLine(path: string, file: string, kind: string, lineNo: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('stage_line', { path, file, kind, lineNo });
  },
  async unstageLine(path: string, file: string, kind: string, lineNo: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('unstage_line', { path, file, kind, lineNo });
  },
  async discardLine(path: string, file: string, kind: string, lineNo: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('discard_line', { path, file, kind, lineNo });
  },
  async readFile(path: string, file: string): Promise<string> {
    if (!isTauri()) return demo.demoReadFile(file);
    return invoke('read_file', { path, file });
  },
  async writeFile(path: string, file: string, content: string, expected: string | null): Promise<void> {
    if (!isTauri()) {
      if (demoFileChanged()) demo.demoWriteFile(file, 'edited somewhere else\n', null);
      return demo.demoWriteFile(file, content, expected);
    }
    return invoke('write_file', { path, file, content, expected });
  },
  async openPath(target: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('open_path', { path: target });
  },
  async pathsExist(paths: string[]): Promise<boolean[]> {
    if (!isTauri()) return paths.map((p) => !p.includes('api-gateway'));
    return invoke('paths_exist', { paths });
  },
  async revealPath(target: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('reveal_path', { path: target });
  },
  async deleteFile(path: string, file: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('delete_file', { path, file });
  },
  async commit(path: string, message: string, noVerify = false): Promise<CommitOutcome> {
    if (!isTauri()) return demoCommitOutcome('demo-commit-oid', noVerify);
    return invoke('commit_create', { path, message, noVerify });
  },
  async amend(path: string, message: string | null, noVerify = false): Promise<CommitOutcome> {
    if (!isTauri()) return demoCommitOutcome('demo-amend-oid', noVerify);
    return invoke('commit_amend', { path, message, noVerify });
  },
  async repoHooks(path: string): Promise<RepoHooks> {
    if (!isTauri()) {
      return {
        found: [...(demoHooks() ? ['pre-commit', 'pre-push'] : []), ...(demoPostHooks() ? ['post-checkout', 'post-merge'] : [])],
        inWorktree: demoHooksInWorktree(),
      };
    }
    return invoke('repo_hooks', { path });
  },
  async reword(path: string, oid: string, message: string): Promise<string> {
    if (!isTauri()) {
      await delay(120);
      return demo.demoReword(oid, message);
    }
    return invoke('commit_reword', { path, oid, message });
  },
  async unpushedCommits(path: string): Promise<string[]> {
    if (!isTauri()) return demo.demoUnpushed();
    return invoke('history_unpushed', { path });
  },
  async revert(path: string, oid: string): Promise<OpOutcome> {
    if (!isTauri()) return { status: 'ok', message: 'Reverted (demo)' };
    return invoke('commit_revert', { path, oid });
  },

  async history(path: string, query: HistoryQuery): Promise<HistoryPage> {
    if (!isTauri()) {
      await delay(60);
      return demo.demoHistory(query);
    }
    return invoke('history_list', { path, query });
  },
  async historyPosition(path: string, rev: string): Promise<HistoryPosition | null> {
    if (!isTauri()) return demo.demoHistoryPosition(rev);
    return invoke('history_position', { path, rev });
  },
  async historySearch(path: string, query: HistorySearchQuery): Promise<HistorySearch> {
    if (!isTauri()) {
      await delay(demoSearchDelay());
      return demo.demoHistorySearch(query);
    }
    return invoke('history_search', { path, query });
  },
  async commitInfo(path: string, oid: string): Promise<CommitInfo> {
    if (!isTauri()) return demo.demoHistory({ skip: 0, limit: 1 }).commits[0];
    return invoke('history_commit', { path, oid });
  },
  async fileHistory(
    path: string,
    file: string,
    limit?: number,
    skip?: number,
  ): Promise<HistoryPage> {
    if (!isTauri()) {
      await delay(60);
      return demo.demoHistory({ skip: skip ?? 0, limit: limit ?? 25 });
    }
    return invoke('history_file', { path, file, limit, skip });
  },
  async fileBlame(path: string, file: string, rev?: string | null): Promise<FileBlame> {
    if (!isTauri()) {
      await delay(150);
      return demo.demoBlame(file, rev ?? null);
    }
    return invoke('file_blame', { path, file, rev: rev ?? null });
  },
  async repoFiles(path: string): Promise<string[]> {
    if (!isTauri()) {
      return ['src/main.ts', 'src/app/App.tsx', 'src/graph/layout.ts', 'README.md', 'package.json'];
    }
    return invoke('repo_files', { path });
  },

  async branches(path: string): Promise<BranchInfo[]> {
    if (!isTauri()) return demo.demoBranchList();
    return invoke('branch_list', { path });
  },
  async createBranch(path: string, name: string, fromOid: string | null, checkout: boolean): Promise<void> {
    if (!isTauri()) return;
    return invoke('branch_create', { path, name, fromOid, checkout });
  },
  async deleteBranch(path: string, name: string, remote: boolean): Promise<void> {
    if (!isTauri()) return;
    return invoke('branch_delete', { path, name, remote });
  },
  async renameBranch(path: string, oldName: string, newName: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('branch_rename', { path, oldName, newName });
  },
  async checkout(path: string, name: string): Promise<void> {
    if (!isTauri()) {
      await demoRunPostHook(path, 'post-checkout');
      if (demoCheckoutMovesHead()) demo.demoCheckout(name);
      return;
    }
    return invoke('branch_checkout', { path, name });
  },
  async checkoutDetached(path: string, rev: string): Promise<void> {
    if (!isTauri()) {
      await demoRunPostHook(path, 'post-checkout');
      return;
    }
    return invoke('checkout_detached', { path, rev });
  },
  async merge(path: string, name: string, noFf = false): Promise<OpOutcome> {
    if (!isTauri()) {
      await demoRunPostHook(path, 'post-merge');
      return { status: 'ok', message: `Merged ${name} (demo)` };
    }
    return invoke('branch_merge', { path, name, noFf });
  },
  async mergeAbort(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('merge_abort', { path });
  },
  async mergeMessage(path: string): Promise<string | null> {
    if (!isTauri()) return null;
    return invoke('merge_message', { path });
  },
  async mergeCanFastForward(path: string, target: string, source: string): Promise<boolean> {
    if (!isTauri()) return demo.demoCanFastForward(target, source);
    return invoke('merge_can_ff', { path, target, source });
  },
  async rebase(path: string, upstream: string): Promise<OpOutcome> {
    if (!isTauri()) return { status: 'ok', message: `Rebased onto ${upstream} (demo)` };
    return invoke('branch_rebase', { path, upstream });
  },
  async rebaseContinue(path: string): Promise<OpOutcome> {
    if (!isTauri()) return { status: 'ok', message: 'Rebase complete (demo)' };
    return invoke('rebase_continue', { path });
  },
  async rebaseAbort(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('rebase_abort', { path });
  },
  async rebaseCommits(path: string, baseOid: string): Promise<CommitInfo[]> {
    if (!isTauri()) {
      await delay(60);
      const all = demo.demoHistory({ skip: 0, limit: 200 }).commits;
      const end = all.findIndex((c) => c.oid === baseOid);
      return all.slice(0, end === -1 ? 5 : end).filter((c) => c.parents.length <= 1);
    }
    return invoke('rebase_commits', { path, baseOid });
  },
  async rebaseInteractive(
    path: string,
    baseOid: string,
    todo: RebaseTodoEntry[],
  ): Promise<string> {
    if (!isTauri()) {
      await delay(200);
      return baseOid;
    }
    return invoke('rebase_interactive', { path, baseOid, todo });
  },
  async cherryPick(path: string, oid: string, recordOrigin: boolean): Promise<OpOutcome> {
    if (!isTauri()) return { status: 'ok', message: 'Cherry-picked (demo)' };
    return invoke('cherry_pick', { path, oid, recordOrigin });
  },
  async cherryPickMany(path: string, oids: string[], recordOrigin: boolean): Promise<OpOutcome> {
    if (!isTauri()) return { status: 'ok', message: `Cherry-picked ${oids.length} commits (demo)` };
    return invoke('cherry_pick_many', { path, oids, recordOrigin });
  },
  async reset(path: string, oid: string, mode: 'soft' | 'mixed' | 'hard'): Promise<void> {
    if (!isTauri()) return;
    return invoke('reset_to', { path, oid, mode });
  },

  async remotes(path: string): Promise<RemoteInfo[]> {
    if (!isTauri()) return [{ name: 'origin', url: 'git@github.com:demo/angkorgit.git' }];
    return invoke('remote_list', { path });
  },
  async remoteAdd(path: string, name: string, url: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('remote_add', { path, name, url });
  },
  async remoteEdit(path: string, name: string, newName: string, url: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('remote_edit', { path, name, newName, url });
  },
  async remoteRemove(path: string, name: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('remote_remove', { path, name });
  },
  async fetch(path: string, remote: string, tags: boolean, prune: boolean): Promise<OpOutcome> {
    if (!isTauri()) {
      await delay(400);
      const host = demo.demoKeepsHttp();
      if (host) demoEmit('account-http-kept', host);
      return { status: 'ok', message: `Fetched ${remote} (demo)` };
    }
    return invoke('remote_fetch', { path, remote, tags, prune });
  },
  async groupStart(runId: string, noVerify = false): Promise<void> {
    if (!isTauri()) {
      if (noVerify) demoGroupRunsSkippingHooks.add(runId);
      return;
    }
    return invoke('repository_group_start', { runId, noVerify });
  },
  async groupCancel(runId: string): Promise<GroupUpdateReceipt[]> {
    if (!isTauri()) return [];
    return invoke('repository_group_cancel', { runId });
  },
  async groupFinish(runId: string): Promise<void> {
    if (!isTauri()) {
      demoGroupRunsSkippingHooks.delete(runId);
      return;
    }
    return invoke('repository_group_finish', { runId });
  },
  async groupUpdate(path: string, pull: boolean, runId: string): Promise<GroupUpdateResult> {
    if (!isTauri()) {
      await delay(400);
      if (pull && demoPostHooks()) {
        const skipping = demoGroupRunsSkippingHooks.has(runId);
        const warning = await demoRunPostHook(path, 'post-merge', skipping, false);
        return {
          status: 'ok',
          message: 'Fast-forwarded main by 2 commit(s) (demo)',
          changes: [{ name: 'main', oldOid: 'a1b2c3d4e5f6', newOid: 'f6e5d4c3b2a1', commits: 2 }],
          hookWarnings: warning
            ? [{ hook: warning.hook, status: warning.status, timedOut: warning.timedOut, message: warning.message, output: warning.output }]
            : [],
        };
      }
      return { status: 'up_to_date', message: pull ? 'main is already up to date (demo)' : 'Fetched origin; no refs moved (demo)', changes: [] };
    }
    return invoke('repository_group_update', { path, pull, runId });
  },
  async pullPreview(path: string, remote: string): Promise<PullPreview | null> {
    if (!isTauri()) return demo.demoPullPreview(demoPullScenario(), remote);
    return invoke('pull_preview', { path, remote });
  },
  async pull(path: string, remote: string, mode?: 'merge' | 'rebase', noVerify = false): Promise<OpOutcome> {
    if (!isTauri()) {
      await delay(400);
      if (!demoPostHooks()) return { status: 'ok', message: 'Already up to date (demo)' };
      await demoRunPostHook(path, 'post-merge', noVerify);
      return { status: 'fast_forward', message: `Fast-forwarded main to ${remote}/main (demo)` };
    }
    return invoke('remote_pull', { path, remote, mode: mode ?? null, noVerify });
  },
  async push(
    path: string,
    remote: string,
    force: boolean,
    withTags: boolean,
    setUpstream: boolean,
    branch?: string,
    noVerify = false,
  ): Promise<OpOutcome> {
    if (!isTauri()) {
      return demoPushOutcome(`Pushed ${branch ?? 'the current branch'} to ${remote}${force ? ' (forced)' : ''} (demo)`, noVerify, !force);
    }
    return invoke('remote_push', { path, remote, branch: branch ?? null, force, withTags, setUpstream, noVerify });
  },
  async pullBranch(path: string, branch: string): Promise<OpOutcome> {
    if (!isTauri()) return { status: 'ok', message: `Pulled ${branch} (demo)` };
    return invoke('remote_pull_branch', { path, branch });
  },
  async pushTag(path: string, remote: string, tag: string, noVerify = false): Promise<OpOutcome> {
    if (!isTauri()) return demoPushOutcome(`Pushed tag ${tag} (demo)`, noVerify, false);
    return invoke('remote_push_tag', { path, remote, tag, noVerify });
  },

  async stashes(path: string): Promise<StashInfo[]> {
    if (!isTauri()) return demo.demoStashes;
    return invoke('stash_list', { path });
  },
  async stashCreate(
    path: string,
    message: string | null,
    includeUntracked: boolean,
    paths: string[] = [],
  ): Promise<void> {
    if (!isTauri()) return;
    return invoke('stash_create', { path, message, includeUntracked, paths });
  },
  async stashApply(path: string, index: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('stash_apply', { path, index });
  },
  async stashPop(path: string, index: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('stash_pop', { path, index });
  },
  async stashDrop(path: string, index: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('stash_drop', { path, index });
  },
  async stashFiles(path: string, index: number): Promise<CommitFileInfo[]> {
    if (!isTauri()) return demo.demoCommitFiles();
    return invoke('stash_files', { path, index });
  },
  async stashRestoreFiles(path: string, index: number, paths: string[]): Promise<string[]> {
    if (!isTauri()) return paths;
    return invoke('stash_restore_files', { path, index, paths });
  },

  async tags(path: string): Promise<TagInfo[]> {
    if (!isTauri()) return demo.demoTags;
    return invoke('tag_list', { path });
  },
  async tagCreate(path: string, name: string, target: string | null, message: string | null): Promise<void> {
    if (!isTauri()) return;
    return invoke('tag_create', { path, name, target, message });
  },
  async tagDelete(path: string, name: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('tag_delete', { path, name });
  },

  async submodules(path: string): Promise<SubmoduleInfo[]> {
    if (!isTauri()) return [{ name: 'vendor/libfoo', path: 'vendor/libfoo', url: 'https://github.com/demo/libfoo', headOid: 'abc123' }];
    return invoke('submodule_list', { path });
  },
  async submoduleUpdate(path: string, name: string): Promise<void> {
    if (!isTauri()) return clearDemoSubmoduleDrift();
    return invoke('submodule_update', { path, name });
  },

  async worktrees(path: string): Promise<WorktreeInfo[]> {
    if (!isTauri()) return demo.demoWorktrees;
    return invoke('worktree_list', { path });
  },
  async worktreeAdd(path: string, request: WorktreeAddRequest): Promise<string> {
    if (!isTauri()) {
      await delay(300);
      return request.directory;
    }
    return invoke('worktree_add', { path, request });
  },
  async worktreeRemove(path: string, name: string, force: boolean): Promise<void> {
    if (!isTauri()) return;
    return invoke('worktree_remove', { path, name, force });
  },
  async worktreePrune(path: string): Promise<string[]> {
    if (!isTauri()) return demo.demoWorktrees.filter((w) => w.isMissing).map((w) => w.name);
    return invoke('worktree_prune', { path });
  },

  async diffFile(
    path: string,
    file: string,
    staged: boolean,
    contextLines?: number,
    ignoreWhitespace?: boolean,
  ): Promise<FileDiff> {
    if (!isTauri()) return demo.demoFileDiffFor(file, ignoreWhitespace);
    return invoke('diff_file', {
      path,
      file,
      staged,
      contextLines: contextLines ?? null,
      ignoreWhitespace: ignoreWhitespace ?? null,
    });
  },
  async diffCommit(
    path: string,
    oid: string,
    contextLines?: number,
    ignoreWhitespace?: boolean,
  ): Promise<FileDiff[]> {
    if (!isTauri()) return demo.demoCommitDiff(ignoreWhitespace);
    return invoke('diff_commit', {
      path,
      oid,
      contextLines: contextLines ?? null,
      ignoreWhitespace: ignoreWhitespace ?? null,
    });
  },
  async commitFiles(path: string, oid: string, base?: string | null): Promise<CommitFileInfo[]> {
    if (!isTauri()) return demo.demoCommitFiles();
    return invoke('diff_commit_files', { path, oid, base: base ?? null });
  },
  async treeFiles(path: string, oid: string): Promise<string[]> {
    if (!isTauri()) return demo.demoTreeFiles();
    return invoke('tree_files', { path, oid });
  },
  async indexFiles(path: string): Promise<string[]> {
    if (!isTauri()) return demo.demoIndexFiles();
    return invoke('index_files', { path });
  },
  async fileContents(path: string, file: string, oid: string | null): Promise<FileDiff> {
    if (!isTauri()) return demo.demoFileContents(file);
    return invoke('file_contents', { path, file, oid });
  },
  async commitFileDiff(
    path: string,
    oid: string,
    file: string,
    oldPath?: string | null,
    contextLines?: number,
    ignoreWhitespace?: boolean,
    base?: string | null,
  ): Promise<FileDiff> {
    if (!isTauri()) return demo.demoFileDiffFor(file, ignoreWhitespace);
    return invoke('diff_commit_file', {
      path,
      oid,
      file,
      oldPath: oldPath ?? null,
      contextLines: contextLines ?? null,
      ignoreWhitespace: ignoreWhitespace ?? null,
      base: base ?? null,
    });
  },
  async stagedPatch(path: string): Promise<string> {
    if (!isTauri()) return '--- demo staged patch ---';
    return invoke('staged_patch', { path });
  },

  async conflicts(path: string): Promise<string[]> {
    if (!isTauri()) return demo.demoConflicts();
    return invoke('conflict_list', { path });
  },
  async conflictRead(path: string, file: string): Promise<ConflictFile> {
    if (!isTauri()) return { path: file, content: demo.demoConflictFile(file), hasMarkers: true };
    return invoke('conflict_read', { path, file });
  },
  async conflictResolve(path: string, file: string, content: string): Promise<void> {
    if (!isTauri()) {
      demo.resolveDemoConflict(file);
      return;
    }
    return invoke('conflict_resolve', { path, file, content });
  },

  async termCreate(cwd: string, cols: number, rows: number): Promise<number> {
    if (!isTauri()) return -1;
    return invoke('term_create', { cwd, cols, rows });
  },
  async termWrite(id: number, data: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('term_write', { id, data });
  },
  async termResize(id: number, cols: number, rows: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('term_resize', { id, cols, rows });
  },
  async termKill(id: number): Promise<void> {
    if (!isTauri()) return;
    return invoke('term_kill', { id });
  },

  async watchRepo(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('watch_repo', { path });
  },
  async watchStop(path: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('watch_stop', { path });
  },

  async credentialStore(host: string, username: string, password: string): Promise<void> {
    if (!isTauri()) return;
    return invoke('credential_store', { host, username, password });
  },
  async setCredentialPrefs(
    sshKeyPath: string | null,
    useAgent: boolean,
    useCredentialHelper: boolean,
  ): Promise<void> {
    if (!isTauri()) return;
    return invoke('credential_prefs_set', { sshKeyPath, useAgent, useCredentialHelper });
  },
  async sshPublicKey(path: string): Promise<string> {
    if (!isTauri()) return 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5DEMO demo@angkorgit';
    return invoke('ssh_public_key', { path });
  },
  async sshKeyGenerate(path: string, comment: string): Promise<GeneratedKey> {
    if (!isTauri()) {
      return { path, publicKey: 'ssh-rsa AAAAB3NzaC1yc2EDEMO demo@angkorgit' };
    }
    return invoke('ssh_key_generate', { path, comment });
  },
  async accountList(): Promise<HostingAccount[]> {
    if (!isTauri()) return demo.demoAccounts();
    return invoke('account_list');
  },
  async accountRepositories(account: HostingAccount, cursor?: RepositoryCursor | null): Promise<AccountRepositoryPage> {
    if (!isTauri()) return { repositories: demo.demoAccountRepositories, next: null, skipped: 0 };
    const { host, username } = account;
    return listAccountRepositories(account, ({ url }) => invoke('account_forge_request', { host, username, url }), cursor);
  },
  async accountAdd(
    host: string,
    username: string,
    provider: string,
    token: string,
    verified: boolean,
    email?: string | null,
    allowHttp = false,
  ): Promise<HostingAccount[]> {
    if (!isTauri()) return [{ host, username, provider, verified, email, allowHttp, isDefault: true }];
    return invoke('account_add', { host, username, provider, token, verified, email: email ?? null, allowHttp });
  },
  async accountSetAllowHttp(host: string, username: string, allowed: boolean): Promise<HostingAccount[]> {
    if (!isTauri()) return demo.demoAllowHttp(host, username, allowed);
    return invoke('account_set_allow_http', { host, username, allowed });
  },
  async accountRemove(host: string, username: string): Promise<HostingAccount[]> {
    if (!isTauri()) return [];
    return invoke('account_remove', { host, username });
  },
  async accountSetDefault(host: string, username: string): Promise<HostingAccount[]> {
    if (!isTauri()) return [];
    return invoke('account_set_default', { host, username });
  },
  async accountCheck(host: string, username: string): Promise<AccountCheckResult> {
    if (!isTauri()) return demo.demoAccountCheck(host, username);
    return invoke('account_check', { host, username });
  },

  async aiKeyGet(provider: string): Promise<string | null> {
    if (!isTauri()) return demoAiKeys()[provider] ?? null;
    return invoke('ai_key_get', { provider });
  },
  async aiKeySet(provider: string, key: string): Promise<void> {
    if (!isTauri()) {
      const keys = demoAiKeys();
      if (key.trim()) keys[provider] = key.trim();
      else delete keys[provider];
      demoAiKeysSave(keys);
      return;
    }
    return invoke('ai_key_set', { provider, key });
  },
  async aiKeyDelete(provider: string): Promise<void> {
    if (!isTauri()) {
      const keys = demoAiKeys();
      delete keys[provider];
      demoAiKeysSave(keys);
      return;
    }
    return invoke('ai_key_delete', { provider });
  },

  async aiCliDetect(): Promise<CliAgentInfo[]> {
    if (!isTauri()) {
      await delay(300);
      return demo.demoCliAgents;
    }
    return invoke('ai_cli_detect');
  },
  async aiCliRun(request: CliRunRequest): Promise<CliRunResult> {
    if (!isTauri()) {
      await delay(600);
      return demo.demoCliRun();
    }
    return invoke('ai_cli_run', { request });
  },

  async forgeRequest(repoPath: string | null, host: string, request: HttpRequest): Promise<HttpResponse> {
    if (!isTauri()) {
      await delay(200);
      return demo.demoForgeResponse(request);
    }
    return invoke('forge_request', { repoPath, host, request });
  },
  async prCheckout(
    path: string,
    remote: string,
    sourceRef: string,
    branch: string,
    track: boolean,
  ): Promise<void> {
    if (!isTauri()) {
      await delay(300);
      return;
    }
    return invoke('pr_checkout', { path, remote, sourceRef, branch, track });
  },

  async httpRequest(request: HttpRequest): Promise<HttpResponse> {
    if (!isTauri()) {
      const res = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
      });
      return { status: res.status, body: await res.text() };
    }
    return invoke('http_request', { request });
  },

  async cliPendingOpen(): Promise<CliRequest | null> {
    if (!isTauri()) return null;
    return invoke('cli_pending_open');
  },
  async cliStatus(): Promise<CliToolStatus | null> {
    if (!isTauri()) return demoCli;
    return invoke('cli_status');
  },
  async cliInstall(): Promise<CliToolStatus> {
    if (!isTauri()) {
      demoCli = { path: '/usr/local/bin/angkorgit', aliasPath: '/usr/local/bin/akg' };
      return demoCli;
    }
    return invoke('cli_install');
  },
  async cliUninstall(): Promise<void> {
    if (!isTauri()) {
      demoCli = null;
      return;
    }
    return invoke('cli_uninstall');
  },
  async fontsList(): Promise<FontFamily[]> {
    if (!isTauri()) {
      await delay(80);
      return demo.demoFonts;
    }
    return invoke('fonts_list');
  },
  async editorsDetect(): Promise<EditorInfo[]> {
    if (!isTauri()) {
      await delay(200);
      return demo.demoEditors;
    }
    return invoke('editors_detect');
  },
  async editorOpen(editorId: string, target: string): Promise<EditorInfo> {
    if (!isTauri()) {
      await delay(120);
      const editor = demo.demoEditors.find((e) => e.id === editorId);
      if (!editor) throw new Error(`${editorId} is not installed`);
      return editor;
    }
    return invoke('editor_open', { editorId, path: target });
  },
};

export async function openExternal(url: string): Promise<void> {
  if (!isTauri()) {
    window.open(url, '_blank');
    return;
  }
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(url);
}

export async function appVersion(): Promise<string> {
  if (!isTauri()) return 'dev';
  const { getVersion } = await import('@tauri-apps/api/app');
  return getVersion();
}

export async function pickDirectory(title: string): Promise<string | null> {
  if (!isTauri()) {
    return window.prompt(`${title} — enter a path (demo mode)`) || null;
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const result = await open({ directory: true, multiple: false, title });
  return typeof result === 'string' ? result : null;
}

export async function pickFile(title: string, defaultPath?: string): Promise<string | null> {
  if (!isTauri()) {
    return window.prompt(`${title} — enter a path (demo mode)`) || null;
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const result = await open({ directory: false, multiple: false, title, defaultPath });
  return typeof result === 'string' ? result : null;
}
