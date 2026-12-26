export interface CommitMessageParts {
  summary: string;
  body: string;
}

export function splitCommitMessage(message: string): CommitMessageParts {
  const normalized = message.replace(/\r\n/g, '\n');
  const newline = normalized.indexOf('\n');
  if (newline === -1) return { summary: normalized, body: '' };
  const summary = normalized.slice(0, newline);
  const rest = normalized.slice(newline + 1);
  return { summary, body: rest.startsWith('\n') ? rest.slice(1) : rest };
}

export function joinCommitMessage(summary: string, body: string): string {
  const line = summary.replace(/\r?\n/g, ' ');
  if (body.length === 0) return line;
  return `${line}\n\n${body}`;
}

const WRAP_FLOOR = 50;
const FENCE = /^\s*(```|~~~)/;
const LIST_ITEM = /^(\s*)([-*+•]|\d+[.)])\s+\S/;
const STANDS_ALONE = /^(\s|#|>|\||[-=*_]{3,}\s*$|[A-Za-z][\w-]*: |\[[^\]]+\]: |https?:\/\/\S+$|(fix(es|ed)?|close[sd]?|resolve[sd]?|refs?) \S*#\d+)/i;

export function unwrapCommitBody(body: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let fenced = false;
  let width = 0;
  let hang: number | null = null;
  let previous: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE.test(line);
    if (fence) fenced = !fenced;
    if (fence || fenced || !line.trim()) {
      out.push(line);
      previous = null;
      hang = null;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    const indent = line.length - line.trimStart().length;
    const startsBlock = previous === null;
    if (startsBlock) {
      width = WRAP_FLOOR;
      for (let j = i; j < lines.length && lines[j].trim(); j++) width = Math.max(width, lines[j].trimEnd().length);
    }
    const text = line.trim();
    const wrapped =
      previous !== null && previous.trimEnd().length + 1 + text.split(/\s/, 1)[0].length > width;
    const continues = hang === null ? !STANDS_ALONE.test(line) : indent > 0 && indent <= hang;
    if (!item && wrapped && continues) {
      out[out.length - 1] = `${out[out.length - 1].trimEnd()} ${text}`;
      previous = line;
      continue;
    }
    out.push(line);
    hang = item ? line.length - line.slice(item[1].length + item[2].length).trimStart().length : null;
    previous = item || !STANDS_ALONE.test(line) ? line : null;
  }
  return out.join('\n');
}
