import type { DiffLine, FileDiff } from '../git/types';

const LINE_PREFIX: Record<DiffLine['kind'], string> = {
  addition: '+',
  deletion: '-',
  context: ' ',
};

export function patchTextOf(diff: FileDiff): string {
  const header = `--- ${diff.oldPath ?? diff.path}\n+++ ${diff.path}`;
  const hunks = diff.hunks.map((hunk) =>
    [hunk.header, ...hunk.lines.map((line) => `${LINE_PREFIX[line.kind]}${line.content}`)].join('\n'),
  );
  return [header, ...hunks].join('\n');
}

export type PatchSelectionRow = string | DiffLine[];

export function selectedLinesPatch(rows: PatchSelectionRow[]): string {
  const out: string[] = [];
  let deletions: string[] = [];
  let additions: string[] = [];
  const flush = () => {
    out.push(...deletions, ...additions);
    deletions = [];
    additions = [];
  };
  for (const row of rows) {
    if (typeof row === 'string') {
      flush();
      out.push(row);
      continue;
    }
    for (const line of row) {
      const text = `${LINE_PREFIX[line.kind]}${line.content}`;
      if (line.kind === 'deletion') deletions.push(text);
      else if (line.kind === 'addition') additions.push(text);
      else {
        flush();
        out.push(text);
      }
    }
  }
  flush();
  return out.join('\n');
}

export function patchTextOfAll(diffs: FileDiff[]): string {
  return diffs.map(patchTextOf).join('\n\n');
}

export function hasReviewableText(diff: FileDiff | null): diff is FileDiff {
  return !!diff && !diff.isBinary && !diff.isImage && diff.hunks.some((hunk) => hunk.lines.length > 0);
}
