const LINE_BREAK = /\r\n|\n|\r/g;

export function normalizeLineEndings(text: string): string {
  return text.replace(LINE_BREAK, '\n');
}

export function restoreLineEndings(original: string, edited: string): string {
  const breaks = original.match(LINE_BREAK) ?? [];
  const first = breaks[0] ?? '\n';
  if (breaks.every((br) => br === first)) {
    return first === '\n' ? edited : edited.replace(/\n/g, first);
  }
  const before = original.split(LINE_BREAK);
  const after = edited.split('\n');
  const shared = Math.min(before.length, after.length);
  let head = 0;
  while (head < shared && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < shared - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const nearby = breaks[head] ?? breaks[breaks.length - 1];
  const shift = before.length - after.length;
  let out = '';
  for (let i = 0; i < after.length - 1; i++) {
    out += after[i];
    if (i < head) out += breaks[i] ?? nearby;
    else if (i >= after.length - tail) out += breaks[i + shift] ?? nearby;
    else out += nearby;
  }
  return out + after[after.length - 1];
}
