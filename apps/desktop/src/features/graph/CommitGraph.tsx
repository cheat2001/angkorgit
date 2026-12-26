import { toastActionError } from '../../components/actionError';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { toast } from 'sonner';
import { toastOutcome } from '@/shared/toastOutcome';
import { Archive, ArchiveRestore, ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown, ChevronUp, Cloud, Combine, Copy, FastForward, Filter, FolderTree, GitCompareArrows, ListFilter, GitBranchPlus, GitCommitHorizontal, Settings2, GitMerge, ListOrdered, ListRestart, Pencil, RotateCcw, Search, Tag as TagIcon, Trash2, Undo2, User, X } from 'lucide-react';
import { pickRemote, type CommitInfo, type RefInfo } from '@angkorgit/core';
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Hint,
  Input,
  PaneEmpty,
  Spinner,
  cn,
} from '@angkorgit/design-system';
import { ipc } from '@/core/ipc';
import { ensureRepoProfile } from '@/features/settings/profiles';
import { useRepo } from '@/features/repository/store';
import { useGraph } from './store';
import { useUi } from '@/features/ui/store';
import { useUndo, type UndoKind } from '@/features/history/undoStore';
import { AUTHOR_COL_WIDTH, CommitRow, GUTTER_GAP, GraphTailDefs, GUTTER_DEFAULT_WIDTH, LANE_WIDTH, REF_COL_WIDTH, ROW_HEIGHT, clampGraphWidth, gutterOverflowFor, gutterWidthFor } from './GraphRow';
import { GraphScrollbar } from './GraphScrollbar';
import { WipRow } from './WipRow';
import { confirmDialog } from '@/components/confirm';
import { isHookFailure, reportHookFailure } from '@/components/hookFailure';
import { useShortcuts } from '@/shared/useShortcuts';

interface MenuState {
  x: number;
  y: number;
  commit: CommitInfo;
}

interface RefMenuState {
  x: number;
  y: number;
  ref: RefInfo;
  commit: CommitInfo;
}

const localNameOf = (remote: RefInfo) => remote.shorthand.split('/').slice(1).join('/');

const stashIndexOf = (ref: RefInfo) => Number(/\{(\d+)\}/.exec(ref.name)?.[1] ?? 0);

const GRAPH_LEFT_WITH_REFS = 4 + REF_COL_WIDTH;
const GRAPH_LEFT_WITHOUT_REFS = 16;

export function CommitGraph() {
  const repo = useRepo((s) => s.repo);
  const refresh = useRepo((s) => s.refresh);
  const worktrees = useRepo((s) => s.worktrees);
  const branches = useRepo((s) => s.branches);
  const remotes = useRepo((s) => s.remotes);
  const { rows, commits, maxLane, hasMore, total, loading, error, filters, find, matchesOnly, onlyMatches, setOnlyMatches, locatedOid, selectedOid, selectedOids, pendingScrollIndex, loadMore, reload, setFilters, setFind, stepFind, select, toggleSelect, rangeSelect, clearPendingScroll } =
    useGraph();
  const openDialog = useUi((s) => s.openDialog);
  const requestEditMessage = useUi((s) => s.requestEditMessage);
  const graphColumns = useUi((s) => s.graphColumns);
  const graphTail = useUi((s) => s.graphTail);
  const graphWidth = useUi((s) => s.graphWidth);
  const setGraphWidth = useUi((s) => s.setGraphWidth);
  const widthDrag = useRef<{ x: number; width: number } | null>(null);
  const [resizingGraph, setResizingGraph] = useState(false);
  const setGraphTail = useUi((s) => s.setGraphTail);
  const setGraphColumn = useUi((s) => s.setGraphColumn);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [refMenu, setRefMenu] = useState<RefMenuState | null>(null);
  const [refMenuFf, setRefMenuFf] = useState<boolean | null>(null);
  const [searchDraft, setSearchDraft] = useState(find?.text ?? '');
  const [authorDraft, setAuthorDraft] = useState(find?.author ?? '');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const path = repo?.path ?? '';
  const refMenuSource =
    refMenu && (refMenu.ref.kind === 'localBranch' || refMenu.ref.kind === 'remoteBranch') ? refMenu.ref.shorthand : null;
  useEffect(() => {
    setRefMenuFf(null);
    if (!refMenuSource) return;
    const head = useRepo.getState().repo?.headBranch;
    if (!head || head === refMenuSource) {
      setRefMenuFf(false);
      return;
    }
    let cancelled = false;
    void ipc
      .mergeCanFastForward(path, head, refMenuSource)
      .then((ok) => !cancelled && setRefMenuFf(ok))
      .catch(() => !cancelled && setRefMenuFf(false));
    return () => {
      cancelled = true;
    };
  }, [path, refMenuSource]);
  const graphFocusSeq = useUi((s) => s.graphFocusSeq);
  useEffect(() => {
    if (graphFocusSeq > 0) scrollRef.current?.focus();
  }, [graphFocusSeq]);

  const worktreeBranches = useMemo(() => {
    const map = new Map<string, string>();
    for (const wt of worktrees) if (wt.branch && !wt.isCurrent) map.set(wt.branch, wt.name);
    return map;
  }, [worktrees]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  });

  const items = virtualizer.getVirtualItems();
  useEffect(() => {
    const last = items[items.length - 1];
    if (last && last.index >= rows.length - 40 && hasMore && !loading && !error && path) {
      void loadMore(path);
    }
  }, [items, rows.length, hasMore, loading, error, path, loadMore]);

  useEffect(() => {
    const text = searchDraft.trim();
    const author = authorDraft.trim();
    const current = useGraph.getState().find;
    if ((current?.text ?? '') === text && (current?.author ?? '') === author) return;
    const selectedAt = useGraph.getState().selectionEpoch();
    const timer = setTimeout(() => {
      void setFind(path, { text, author }, selectedAt);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchDraft, authorDraft, path, setFind]);

  const onFindKeyDown = (draft: string, clear: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (!draft) return;
      e.preventDefault();
      clear();
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const backwards = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey);
    void stepFind(path, backwards ? -1 : 1);
  };

  const matchOids = useMemo(() => new Set(find?.matches.map((m) => m.oid) ?? []), [find]);

  useEffect(() => {
    if (pendingScrollIndex === null || pendingScrollIndex >= rows.length) return;
    virtualizer.scrollToIndex(pendingScrollIndex, { align: 'center' });
    clearPendingScroll();
  }, [pendingScrollIndex, rows.length, virtualizer, clearPendingScroll]);

  const laneWidth = LANE_WIDTH;
  const graphLimit = graphWidth ?? GUTTER_DEFAULT_WIDTH;
  const gutterWidth = gutterWidthFor(maxLane, laneWidth, graphLimit);
  const graphOverflow = gutterOverflowFor(maxLane, laneWidth, graphLimit);
  const filtersActive = Boolean(filters.branch) || matchesOnly !== null;

  const moveSelection = useCallback(
    (step: 1 | -1 | 'home' | 'end') => {
      const ui = useUi.getState();
      if (ui.centerDiff || ui.centerEditor || ui.centerFileHistory || ui.paletteOpen || ui.dialog || ui.conflictFile) return;
      if (commits.length === 0) return;
      const current = commits.findIndex((c) => c.oid === selectedOid);
      const next =
        step === 'home'
          ? 0
          : step === 'end'
            ? commits.length - 1
            : current === -1
              ? step === 1
                ? 0
                : commits.length - 1
              : Math.min(commits.length - 1, Math.max(0, current + step));
      select(commits[next].oid);
      virtualizer.scrollToIndex(next, { align: 'auto' });
    },
    [commits, selectedOid, select, virtualizer],
  );

  const keyNav = useMemo(
    () => [
      { combo: 'arrowdown', handler: () => moveSelection(1) },
      { combo: 'arrowup', handler: () => moveSelection(-1) },
      { combo: 'home', handler: () => moveSelection('home') },
      { combo: 'end', handler: () => moveSelection('end') },
      {
        combo: 'arrowright',
        handler: () => {
          const ui = useUi.getState();
          if (ui.centerDiff || ui.centerEditor || ui.centerFileHistory || ui.paletteOpen || ui.dialog || ui.conflictFile) return;
          ui.focusInspector();
        },
      },
      {
        combo: 'mod+f',
        handler: () => {
          const ui = useUi.getState();
          if (ui.centerDiff || ui.centerEditor || ui.centerFileHistory || ui.paletteOpen || ui.dialog || ui.conflictFile) return;
          searchInputRef.current?.select();
        },
      },
    ],
    [moveSelection],
  );
  useShortcuts(keyNav);

  const act = useCallback(
    async (
      label: string,
      op: () => Promise<unknown>,
      undoable?: { kind: UndoKind; extra?: Record<string, string> },
      retryWithoutHooks?: () => void,
    ) => {
      try {
        const run = undoable
          ? () =>
              useUndo.getState().tracked({
                path,
                kind: undoable.kind,
                label,
                extra: undoable.extra,
                action: op,
                shouldRecord: (r) => {
                  const status = (r as { status?: string } | undefined)?.status;
                  return status === undefined || status === 'ok' || status === 'fast_forward';
                },
              })
          : op;
        const result = (await run()) as { status?: string; message?: string } | undefined;
        toastOutcome(result, `${label} done`);
        await refresh();
        await reload(path);
      } catch (error) {
        if (retryWithoutHooks && isHookFailure(error)) {
          reportHookFailure({ repoPath: path, operation: 'push', error, retry: retryWithoutHooks });
          return;
        }
        toastActionError(`${label} failed`, error);
      }
    },
    [refresh, reload, path],
  );

  const pushRemoteFor = (branch: string): string =>
    pickRemote(remotes, branches.find((b) => !b.isRemote && b.name === branch)?.upstream)?.name ?? 'origin';

  const pushBranch = async (branch: string, noVerify = false): Promise<void> => {
    await ensureRepoProfile(path);
    await act(
      `Push ${branch}`,
      () => ipc.push(path, pushRemoteFor(branch), false, false, true, branch, noVerify),
      undefined,
      () => void pushBranch(branch, true),
    );
    void import('@/features/forge/store').then(({ useForge }) => useForge.getState().load(true));
  };

  const aheadOf = (branch: string): number => branches.find((b) => !b.isRemote && b.name === branch)?.ahead ?? 0;

  const onContextMenu = useCallback((event: React.MouseEvent, commit: CommitInfo) => {
    event.preventDefault();
    const stashRef = commit.refs.find((ref) => ref.kind === 'stash');
    if (stashRef) {
      setRefMenu({ x: event.clientX, y: event.clientY, ref: stashRef, commit });
      return;
    }
    setMenu({ x: event.clientX, y: event.clientY, commit });
  }, []);

  const onRowSelect = useCallback(
    (oid: string, event: React.MouseEvent) => {
      if (event.shiftKey) rangeSelect(oid);
      else if (event.metaKey || event.ctrlKey) toggleSelect(oid);
      else select(oid);
    },
    [select, toggleSelect, rangeSelect],
  );

  const multiSelection = useMemo(() => {
    if (!menu || selectedOids.length < 2 || !selectedOids.includes(menu.commit.oid)) return null;
    const indices = selectedOids.map((oid) => commits.findIndex((c) => c.oid === oid));
    if (indices.some((i) => i < 0)) return null;
    if (indices.some((i) => commits[i].parents.length > 1)) return null;
    const min = Math.min(...indices);
    const max = Math.max(...indices);
    const baseOid = commits[max].parents[0];
    if (!baseOid) return null;
    return {
      baseOid,
      count: selectedOids.length,
      contiguous: max - min === selectedOids.length - 1,
    };
  }, [menu, selectedOids, commits]);

  const compareSelection = useMemo(() => {
    if (!menu || selectedOids.length !== 2 || !selectedOids.includes(menu.commit.oid)) return null;
    const [first, second] = selectedOids.map((oid) => commits.findIndex((c) => c.oid === oid));
    if (first < 0 || second < 0) return null;
    const [newer, older] = first < second ? [first, second] : [second, first];
    return { from: commits[older].oid, to: commits[newer].oid };
  }, [menu, selectedOids, commits]);

  const pickSelection = useMemo(() => {
    if (!menu || selectedOids.length < 2 || !selectedOids.includes(menu.commit.oid)) return null;
    const indices = selectedOids.map((oid) => commits.findIndex((c) => c.oid === oid));
    if (indices.some((i) => i < 0)) return null;
    if (indices.some((i) => commits[i].parents.length > 1)) return null;
    return [...indices].sort((a, b) => b - a).map((i) => commits[i].oid);
  }, [menu, selectedOids, commits]);

  const checkoutRef = useCallback(
    (ref: RefInfo) => {
      const held = ref.kind === 'localBranch' ? worktrees.find((w) => w.branch === ref.shorthand && !w.isCurrent) : undefined;
      if (held && !held.isMissing) {
        void useRepo
          .getState()
          .open(held.path)
          .catch((error) =>
            toast.error(`Could not open ${held.name}: ${(error as { message?: string }).message ?? error}`),
          );
        return;
      }
      void act(`Checkout ${ref.shorthand}`, () => ipc.checkout(path, ref.shorthand), {
        kind: 'checkout',
      });
    },
    [act, path, worktrees],
  );

  const onRefMenu = useCallback((event: React.MouseEvent, ref: RefInfo, commit: CommitInfo) => {
    setRefMenu({ x: event.clientX, y: event.clientY, ref, commit });
  }, []);

  const resetToRemote = useCallback(
    (ref: RefInfo, commit: CommitInfo) => {
      const name = ref.shorthand.split('/').slice(1).join('/');
      const local = branches.find((b) => !b.isRemote && b.name === name);
      if (!local) return;
      const held = worktrees.find((w) => w.branch === name && !w.isCurrent);
      if (held) {
        toast.error(`${name} is checked out in worktree ${held.name} — reset it from there`);
        return;
      }
      const losing =
        local.upstream === ref.shorthand && local.ahead > 0
          ? ` ${local.ahead} commit${local.ahead === 1 ? '' : 's'} only on the local branch will be lost.`
          : '';
      void confirmDialog({
        title: 'Reset branch to its remote?',
        description: local.isHead
          ? `Hard reset to ${ref.shorthand} (${commit.shortOid}).${losing} Uncommitted changes are discarded and cannot be recovered.`
          : `This branch is not checked out. It is checked out first, then hard reset to ${ref.shorthand} (${commit.shortOid}).${losing} Uncommitted changes are discarded and cannot be recovered.`,
        path: name,
        confirmLabel: 'Reset branch',
        destructive: true,
      }).then(async (ok) => {
        if (!ok) return;
        if (!local.isHead) {
          try {
            await useUndo.getState().tracked({
              path,
              kind: 'checkout',
              label: `Checkout ${name}`,
              action: () => ipc.checkout(path, name),
            });
          } catch (error) {
            toastActionError(`Checkout ${name} failed`, error);
            return;
          }
        }
        await act(`Reset ${name} to ${ref.shorthand}`, () => ipc.reset(path, commit.oid, 'hard'), {
          kind: 'reset',
        });
      });
    },
    [act, branches, path, worktrees],
  );

  const localBranchNames = useMemo(
    () => new Set(branches.filter((b) => !b.isRemote && b.ahead > 0).map((b) => b.name)),
    [branches],
  );

  const headBranch = useMemo(() => branches.find((b) => b.isHead && !b.isRemote)?.name ?? null, [branches]);

  const refMenuIsHead = refMenu?.ref.kind === 'localBranch' && refMenu.ref.shorthand === headBranch;
  const refMenuBranch =
    refMenu?.ref.kind === 'localBranch' ? branches.find((b) => !b.isRemote && b.name === refMenu.ref.shorthand) : undefined;
  const refMenuCanOpenWorktree =
    !!refMenu &&
    (refMenu.ref.kind === 'localBranch' || refMenu.ref.kind === 'remoteBranch') &&
    !refMenuIsHead &&
    !(refMenu.ref.kind === 'localBranch' && worktreeBranches.has(refMenu.ref.shorthand));

  const pushTag = (tag: string, noVerify = false): void =>
    void act(
      `Push tag ${tag}`,
      () => ipc.pushTag(path, pickRemote(remotes, branches.find((b) => b.isHead && !b.isRemote)?.upstream)?.name ?? 'origin', tag, noVerify),
      undefined,
      () => pushTag(tag, true),
    );

  const refMenuResetTarget = (() => {
    if (!refMenu || refMenu.ref.kind !== 'remoteBranch') return null;
    const name = localNameOf(refMenu.ref);
    if (!localBranchNames.has(name)) return null;
    if (refMenu.commit.refs.some((r) => r.kind === 'localBranch' && r.shorthand === name)) return null;
    return name;
  })();

  return (
    <section className="relative flex h-full flex-col bg-background" aria-label="Commit history">
      <GraphTailDefs />
      <div className="flex shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-3 py-2">
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
          <Input
            ref={searchInputRef}
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            onKeyDown={onFindKeyDown(searchDraft, () => setSearchDraft(''))}
            placeholder="Search commits…"
            className="h-7 pl-8 text-xs"
          />
        </div>
        {find &&
          (find.loading && find.matches.length === 0 ? (
            <Spinner className="size-3.5 text-faint" />
          ) : find.matches.length === 0 ? (
            <span className="text-xs text-danger">No matches</span>
          ) : (
            <span
              className="flex items-center gap-0.5 rounded-md border border-border-subtle bg-surface-raised/60 px-1"
              aria-label={`Match ${find.active + 1} of ${find.matches.length}${find.truncated ? ' or more' : ''}`}
            >
              <Hint label="Previous match (Shift+Enter)">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="h-5 w-5"
                  aria-label="Previous match"
                  onClick={() => void stepFind(path, -1)}
                >
                  <ChevronUp className="size-3.5" />
                </Button>
              </Hint>
              <span className="whitespace-nowrap px-1 text-[10px] font-medium tabular-nums text-muted">
                {find.active + 1} of {find.matches.length}
                {find.truncated ? '+' : ''}
              </span>
              <Hint label="Next match (Enter)">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="h-5 w-5"
                  aria-label="Next match"
                  onClick={() => void stepFind(path, 1)}
                >
                  <ChevronDown className="size-3.5" />
                </Button>
              </Hint>
            </span>
          ))}
        {find && (
          <Hint label={onlyMatches ? 'Show the full graph' : 'Show only the matching commits'}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Show only matching commits"
              aria-pressed={onlyMatches}
              data-only-matches={onlyMatches ? 'on' : 'off'}
              className={cn(onlyMatches && 'bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary')}
              onClick={() => void setOnlyMatches(path, !onlyMatches)}
            >
              <ListFilter className="size-3.5" />
            </Button>
          </Hint>
        )}
        <div className="relative w-44">
          <User className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-faint" />
          <Input
            value={authorDraft}
            onChange={(e) => setAuthorDraft(e.target.value)}
            onKeyDown={onFindKeyDown(authorDraft, () => setAuthorDraft(''))}
            placeholder="Find author…"
            className="h-7 pl-8 text-xs"
          />
        </div>
        {filters.branch && (
          <span className="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs text-primary">
            <Filter className="size-3" />
            {filters.branch}
            <button aria-label="Clear branch filter" onClick={() => setFilters(path, { branch: '' })}>
              <X className="size-3" />
            </button>
          </span>
        )}
        <div className="ml-auto flex items-center gap-2 whitespace-nowrap text-xs text-faint">
          {loading && <Spinner className="size-3.5" />}
          {matchesOnly && find && !find.loading ? (
            <span data-matching-count>
              {find.matches.length.toLocaleString()}
              {find.truncated ? '+' : ''} matching commit{find.matches.length === 1 && !find.truncated ? '' : 's'}
            </span>
          ) : (
            <span data-commit-count>
              {(total ?? commits.length).toLocaleString()}
              {hasMore && total === null ? '+' : ''} commit
              {(total ?? commits.length) === 1 && (total !== null || !hasMore) ? '' : 's'}
            </span>
          )}
          <DropdownMenu>
            <Hint label="Graph display">
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Graph display options">
                  <Settings2 className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
            </Hint>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>Show in graph</DropdownMenuLabel>
              {(
                [
                  ['refs', 'Branches and tags'],
                  ['message', 'Commit message'],
                  ['author', 'Author'],
                  ['hash', 'Hash'],
                  ['date', 'Date'],
                ] as const
              ).map(([key, label]) => (
                <DropdownMenuCheckboxItem
                  key={key}
                  checked={graphColumns[key]}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(checked) => setGraphColumn(key, checked === true)}
                >
                  {label}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuCheckboxItem
                checked={graphTail}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(checked) => setGraphTail(checked === true)}
              >
                Lane color band
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div
        className={cn(
          'flex h-6 shrink-0 select-none items-center gap-2 border-b border-border-subtle bg-surface pr-4 text-[10px] font-semibold uppercase tracking-wide text-faint',
          graphColumns.refs ? 'pl-1' : 'pl-4',
        )}
        aria-hidden
      >
        {graphColumns.refs && (
          <span className="-mr-2 shrink-0 truncate" style={{ width: REF_COL_WIDTH }}>
            Branch / tag
          </span>
        )}
        <span className="relative shrink-0" style={{ width: gutterWidth, marginRight: GUTTER_GAP }}>
          <span className="block truncate">Graph</span>
          <span
            data-graph-resize
            className="group/resize absolute inset-y-0 z-10 flex w-2 cursor-col-resize justify-center"
            style={{ right: -GUTTER_GAP / 2 - 4 }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              widthDrag.current = { x: event.clientX, width: gutterWidth };
              setResizingGraph(true);
            }}
            onPointerMove={(event) => {
              if (!widthDrag.current) return;
              setGraphWidth(clampGraphWidth(widthDrag.current.width + event.clientX - widthDrag.current.x));
            }}
            onPointerUp={(event) => {
              widthDrag.current = null;
              setResizingGraph(false);
              event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={() => {
              widthDrag.current = null;
              setResizingGraph(false);
            }}
            onDoubleClick={() => setGraphWidth(null)}
          >
            <span
              className={cn(
                'h-full w-0.5 rounded-full bg-border transition-colors group-hover/resize:bg-primary/60',
                resizingGraph && '!bg-primary',
              )}
            />
          </span>
        </span>
        {graphColumns.message && (
          <span className="min-w-0 flex-1 truncate">
            Message
          </span>
        )}
        {graphColumns.author && (
          <span className="shrink-0 truncate" style={{ width: AUTHOR_COL_WIDTH }}>
            Author
          </span>
        )}
        {graphColumns.hash && (
          <span className={cn('w-14 shrink-0', graphColumns.message ? 'text-right' : 'text-left')}>Hash</span>
        )}
        {graphColumns.date && (
          <span className={cn('w-[4.5rem] shrink-0', graphColumns.message ? 'text-right' : 'text-left')}>Date</span>
        )}
        {!graphColumns.message && <span className="min-w-0 flex-1" />}
      </div>
      <div ref={scrollRef} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none" role="table" aria-label="Commits">
        <WipRow gutterWidth={gutterWidth} showRefs={graphColumns.refs} />
        {rows.length === 0 && !loading ? (
          error ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm text-danger">
              <span className="[overflow-wrap:anywhere]">Could not load the history: {error}</span>
              <Button variant="ghost" size="sm" onClick={() => void reload(path)}>
                Retry
              </Button>
            </div>
          ) : (
            <PaneEmpty
              icon={filtersActive ? <Filter /> : <GitCommitHorizontal />}
              title={filtersActive ? 'No matching commits' : 'No commits yet'}
              description={
                filtersActive
                  ? 'Nothing matches the current filters.'
                  : 'The first commit will appear here.'
              }
            >
              {matchesOnly ? (
                <Button variant="ghost" size="sm" onClick={() => void setOnlyMatches(path, false)}>
                  Show the full graph
                </Button>
              ) : filtersActive ? (
                <Button variant="ghost" size="sm" onClick={() => setFilters(path, { branch: '' })}>
                  Clear filters
                </Button>
              ) : null}
            </PaneEmpty>
          )
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {items.map((item) => {
              const row = rows[item.index];
              const commit = commits[item.index];
              if (!row || !commit) return null;
              return (
                <div
                  key={commit.oid}
                  className={cn(
                    locatedOid === commit.oid
                      ? 'animate-locate rounded-md bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]'
                      : !matchesOnly && matchOids.has(commit.oid) && 'shadow-[inset_2px_0_0_hsl(var(--primary)/0.45)]',
                  )}
                  data-search-match={matchOids.has(commit.oid) ? (locatedOid === commit.oid ? 'active' : 'true') : undefined}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: item.size,
                    transform: `translateY(${item.start}px)`,
                  }}
                >
                  <CommitRow
                    commit={commit}
                    row={row}
                    gutterWidth={gutterWidth}
                    selected={selectedOid === commit.oid || selectedOids.includes(commit.oid)}
                    laneWidth={laneWidth}
                    columns={graphColumns}
                    showTail={graphTail}
                    graphOverflow={graphOverflow}
                    headBranch={headBranch}
                    worktrees={worktreeBranches}
                    resettableBranches={localBranchNames}
                    onSelect={onRowSelect}
                    onContextMenu={onContextMenu}
                    onCheckoutRef={checkoutRef}
                    onRefMenu={onRefMenu}
                    onResetToRemote={resetToRemote}
                  />
                </div>
              );
            })}
          </div>
        )}
        {error && rows.length > 0 && !loading && (
          <div className="flex items-center justify-center gap-2 px-3 py-2 text-xs text-danger">
            <span className="[overflow-wrap:anywhere]">Could not load more commits: {error}</span>
            <button className="shrink-0 underline underline-offset-2" onClick={() => void reload(path)}>
              Retry
            </button>
          </div>
        )}
      </div>
      <GraphScrollbar
        scrollRef={scrollRef}
        overflow={graphOverflow}
        left={graphColumns.refs ? GRAPH_LEFT_WITH_REFS : GRAPH_LEFT_WITHOUT_REFS}
        width={gutterWidth}
        resetKey={path}
      />

      {refMenu && (
        <DropdownMenu open onOpenChange={(o) => !o && setRefMenu(null)}>
          <DropdownMenuTrigger asChild>
            <span style={{ position: 'fixed', left: refMenu.x, top: refMenu.y }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuLabel className={cn('max-w-64 truncate', refMenu.ref.kind === 'stash' ? 'font-normal' : 'font-mono')}>
              {refMenu.ref.shorthand}
            </DropdownMenuLabel>
            {refMenu.ref.kind === 'stash' && (
              <>
                <DropdownMenuItem
                  onClick={() => void act('Apply stash', () => ipc.stashApply(path, stashIndexOf(refMenu.ref)))}
                >
                  <Archive /> Apply stash (keep it)
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => void act('Pop stash', () => ipc.stashPop(path, stashIndexOf(refMenu.ref)))}
                >
                  <ArchiveRestore /> Pop stash
                </DropdownMenuItem>
                <DropdownMenuItem
                  destructive
                  onClick={() => {
                    const ref = refMenu.ref;
                    void confirmDialog({
                      title: 'Drop this stash?',
                      description: 'The stashed changes are deleted and cannot be recovered.',
                      path: ref.shorthand,
                      confirmLabel: 'Drop stash',
                      destructive: true,
                    }).then((ok) => {
                      if (ok) void act('Drop stash', () => ipc.stashDrop(path, stashIndexOf(ref)));
                    });
                  }}
                >
                  <Trash2 /> Drop stash…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {refMenu.ref.kind === 'tag' && (
              <>
                <DropdownMenuItem
                  onClick={() =>
                    void act(`Checkout ${refMenu.ref.shorthand}`, () => ipc.checkoutDetached(path, refMenu.ref.shorthand), {
                      kind: 'checkout',
                    })
                  }
                >
                  <Check /> Checkout (detached)
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => pushTag(refMenu.ref.shorthand)}>
                  <Cloud /> Push to remote
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  destructive
                  onClick={() => {
                    const tag = refMenu.ref.shorthand;
                    void act(`Delete tag ${tag}`, () => ipc.tagDelete(path, tag));
                  }}
                >
                  <Trash2 /> Delete
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {refMenu.ref.kind !== 'tag' && refMenu.ref.kind !== 'stash' && (
              <>
                <DropdownMenuItem disabled={refMenuIsHead} onClick={() => checkoutRef(refMenu.ref)}>
                  <Check /> Checkout {refMenu.ref.shorthand}
                </DropdownMenuItem>
                {refMenuCanOpenWorktree && (
                  <DropdownMenuItem onClick={() => openDialog('createWorktree', { branch: refMenu.ref.shorthand })}>
                    <FolderTree /> Open in new worktree…
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={refMenuIsHead}
                  onClick={() =>
                    void act(`Merge ${refMenu.ref.shorthand}`, () => ipc.merge(path, refMenu.ref.shorthand, true), {
                      kind: 'merge',
                      extra: { branch: refMenu.ref.shorthand },
                    })
                  }
                >
                  <GitMerge /> Merge into current branch
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={refMenuIsHead || refMenuFf !== true}
                  onClick={() =>
                    void act(`Fast-forward to ${refMenu.ref.shorthand}`, () => ipc.merge(path, refMenu.ref.shorthand, false), {
                      kind: 'merge',
                      extra: { branch: refMenu.ref.shorthand },
                    })
                  }
                >
                  <FastForward /> Fast-forward current branch to this
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={refMenuIsHead}
                  onClick={() =>
                    void act(`Rebase onto ${refMenu.ref.shorthand}`, () => ipc.rebase(path, refMenu.ref.shorthand), {
                      kind: 'rebase',
                    })
                  }
                >
                  <ListRestart /> Rebase current branch onto this
                </DropdownMenuItem>
                {refMenuResetTarget && (
                  <DropdownMenuItem destructive onClick={() => resetToRemote(refMenu.ref, refMenu.commit)}>
                    <RotateCcw /> Reset {refMenuResetTarget} to this…
                  </DropdownMenuItem>
                )}
                {refMenu.ref.kind === 'localBranch' && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={!refMenuBranch?.upstream}
                      onClick={() =>
                        void act(`Pull ${refMenu.ref.shorthand}`, () =>
                          ipc.pullBranch(path, refMenu.ref.shorthand),
                        )
                      }
                    >
                      <ArrowDownToLine /> Pull
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void pushBranch(refMenu.ref.shorthand)}>
                      <ArrowUpFromLine /> Push
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => openDialog('createBranch', refMenu.commit.oid)}>
                  <GitBranchPlus /> Create branch here…
                </DropdownMenuItem>
                {refMenu.ref.kind === 'localBranch' && (
                  <>
                    <DropdownMenuItem onClick={() => openDialog('rename', refMenu.ref.shorthand)}>
                      <Pencil /> Rename…
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      destructive
                      disabled={refMenuIsHead}
                      onClick={() => {
                        const branch = refMenu.ref.shorthand;
                        void act(`Delete branch ${branch}`, () => ipc.deleteBranch(path, branch, false), {
                          kind: 'branchDelete',
                          extra: { branch, oid: refMenu.commit.oid },
                        });
                      }}
                    >
                      <Trash2 /> Delete
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              onClick={() => {
                void navigator.clipboard.writeText(refMenu.ref.shorthand);
                toast.success('Name copied');
              }}
            >
              <Copy /> Copy name
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {menu && (
        <DropdownMenu open onOpenChange={(o) => !o && setMenu(null)}>
          <DropdownMenuTrigger asChild>
            <span style={{ position: 'fixed', left: menu.x, top: menu.y }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuLabel className="font-mono">{menu.commit.shortOid}</DropdownMenuLabel>
            <DropdownMenuItem
              onClick={() => void act(`Checkout ${menu.commit.shortOid}`, () => ipc.checkoutDetached(path, menu.commit.oid), { kind: 'checkout' })}
            >
              Checkout commit (detached)
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                select(menu.commit.oid);
                requestEditMessage(menu.commit.oid);
              }}
            >
              <Pencil /> Edit commit message…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openDialog('createBranch', menu.commit.oid)}>
              <GitBranchPlus /> Create branch here…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openDialog('createTag', menu.commit.oid)}>
              <TagIcon /> Create tag here…
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openDialog('createWorktree', { oid: menu.commit.oid })}>
              <FolderTree /> New worktree from here…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {menu.commit.refs.some((ref) => ref.kind === 'localBranch') && (
              <>
                {menu.commit.refs
                  .filter((ref) => ref.kind === 'localBranch')
                  .map((ref) => (
                    <DropdownMenuItem key={ref.name} onClick={() => void pushBranch(ref.shorthand)}>
                      <ArrowUpFromLine />
                      <span className="max-w-64 truncate">Push {ref.shorthand}</span>
                      {aheadOf(ref.shorthand) > 0 && (
                        <span className="ml-auto pl-3 text-[11px] tabular-nums text-muted">↑{aheadOf(ref.shorthand)}</span>
                      )}
                    </DropdownMenuItem>
                  ))}
                <DropdownMenuSeparator />
              </>
            )}
            {compareSelection && (
              <>
                <DropdownMenuItem
                  data-compare-commits
                  onClick={() => {
                    useUi.getState().closeCenterDiff();
                    useGraph.getState().setCompare(compareSelection);
                  }}
                >
                  <GitCompareArrows /> Compare these commits
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {pickSelection ? (
              <DropdownMenuItem onClick={() => openDialog('cherryPick', { oids: pickSelection })}>
                <ListRestart /> Cherry-pick {pickSelection.length} commits onto current branch…
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => openDialog('cherryPick', menu.commit.oid)}>
                <ListRestart /> Cherry-pick onto current branch…
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={() =>
                void act(`Revert ${menu.commit.shortOid}`, () => ipc.revert(path, menu.commit.oid), {
                  kind: 'revert',
                })
              }
            >
              <Undo2 /> Revert commit
            </DropdownMenuItem>
            {multiSelection?.contiguous && (
              <DropdownMenuItem
                onClick={() =>
                  openDialog('interactiveRebase', {
                    baseOid: multiSelection.baseOid,
                    squashOids: selectedOids,
                  })
                }
              >
                <Combine /> Squash {multiSelection.count} commits
              </DropdownMenuItem>
            )}
            {multiSelection && (
              <DropdownMenuItem
                destructive
                onClick={() =>
                  openDialog('interactiveRebase', {
                    baseOid: multiSelection.baseOid,
                    dropOids: selectedOids,
                  })
                }
              >
                <Trash2 /> Drop {multiSelection.count} commits
              </DropdownMenuItem>
            )}
            {!menu.commit.isHead && (
              <DropdownMenuItem onClick={() => openDialog('interactiveRebase', menu.commit.oid)}>
                <ListOrdered /> Interactively rebase onto here…
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => void act(`Soft reset to ${menu.commit.shortOid}`, () => ipc.reset(path, menu.commit.oid, 'soft'), { kind: 'reset' })}>
              <RotateCcw /> Reset here (soft)
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void act(`Mixed reset to ${menu.commit.shortOid}`, () => ipc.reset(path, menu.commit.oid, 'mixed'), { kind: 'reset' })}>
              <RotateCcw /> Reset here (mixed)
            </DropdownMenuItem>
            <DropdownMenuItem
              destructive
              onClick={() => {
                void confirmDialog({
                  title: `Hard reset to ${menu.commit.shortOid}?`,
                  description:
                    'HEAD, the index and your working tree will all move to this commit. Uncommitted work is discarded and cannot be recovered.',
                  confirmLabel: 'Hard reset',
                  destructive: true,
                }).then((ok) => {
                  if (ok)
                    void act(`Hard reset to ${menu.commit.shortOid}`, () => ipc.reset(path, menu.commit.oid, 'hard'), {
                      kind: 'reset',
                    });
                });
              }}
            >
              <RotateCcw /> Reset here (hard)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </section>
  );
}
