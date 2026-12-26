import { describe, expect, it } from 'vitest';
import { joinCommitMessage, splitCommitMessage, unwrapCommitBody } from '@angkorgit/core';

describe('splitCommitMessage', () => {
  it('separates the summary from a body after a blank line', () => {
    expect(splitCommitMessage('feat: add worktrees\n\nList, create and remove.\n')).toEqual({
      summary: 'feat: add worktrees',
      body: 'List, create and remove.\n',
    });
  });

  it('treats a second line without a blank line as body', () => {
    expect(splitCommitMessage('summary\nbody line')).toEqual({ summary: 'summary', body: 'body line' });
  });

  it('keeps a single line as summary only', () => {
    expect(splitCommitMessage('just a summary')).toEqual({ summary: 'just a summary', body: '' });
    expect(splitCommitMessage('')).toEqual({ summary: '', body: '' });
  });

  it('normalizes Windows line endings', () => {
    expect(splitCommitMessage('a\r\n\r\nb\r\nc')).toEqual({ summary: 'a', body: 'b\nc' });
  });
});

describe('joinCommitMessage', () => {
  it('writes git-style summary, blank line, body', () => {
    expect(joinCommitMessage('summary', 'body')).toBe('summary\n\nbody');
  });

  it('omits the blank line when there is no body', () => {
    expect(joinCommitMessage('summary', '')).toBe('summary');
  });

  it('never lets a newline into the summary line', () => {
    expect(joinCommitMessage('one\ntwo', 'body')).toBe('one two\n\nbody');
  });

  it('round-trips through split', () => {
    const message = 'fix(ui): wrap paths\n\nLong paths bled out of dialogs.\n\nFixes #2';
    const parts = splitCommitMessage(message);
    expect(joinCommitMessage(parts.summary, parts.body)).toBe(message);
  });
});

describe('unwrapCommitBody', () => {
  it('joins lines that were wrapped at about 72 columns and keeps paragraphs', () => {
    expect(
      unwrapCommitBody(
        'Text hidden in a diff could ask an agent to use its tools. Gemini also\nrefused to start in the shared temp folder.\n\nSecond paragraph.',
      ),
    ).toBe(
      'Text hidden in a diff could ask an agent to use its tools. Gemini also refused to start in the shared temp folder.\n\nSecond paragraph.',
    );
  });

  it('keeps short lines the author broke on purpose', () => {
    for (const body of ['one\ntwo\nthree', 'Before: 530 ms\nAfter: 19 ms', 'A short line.\nThis line is a good deal longer than the one above it.']) {
      expect(unwrapCommitBody(body)).toBe(body);
    }
  });

  it('joins a wrapped list item but never two items', () => {
    expect(
      unwrapCommitBody(
        '- keep the measured height of a row until its content changes, instead of\n  asking the browser again\n- skip rows that never mounted\n1. a numbered item that is long enough to have been wrapped by the author\n   goes on here',
      ),
    ).toBe(
      '- keep the measured height of a row until its content changes, instead of asking the browser again\n- skip rows that never mounted\n1. a numbered item that is long enough to have been wrapped by the author goes on here',
    );
  });

  it('leaves code, quotes, headings, trailers and issue lines alone', () => {
    const long = 'x'.repeat(70);
    for (const body of [
      `${long}\n    indented code`,
      `\`\`\`\n${long}\nplain looking code\n\`\`\``,
      `${long}\n> quoted`,
      `${long}\n# heading`,
      `${long}\nSigned-off-by: Ada <ada@example.com>\nReviewed-by: Bo <bo@example.com>`,
      `${long}\nFixes #12`,
      `${long}\n| a | b |`,
      `${long}\nhttps://example.com/a/b`,
    ]) {
      expect(unwrapCommitBody(body)).toBe(body);
    }
  });
});
