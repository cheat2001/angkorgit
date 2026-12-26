import { describe, expect, it } from 'vitest';
import { normalizeLineEndings, restoreLineEndings } from '@angkorgit/core';

const roundTrip = (text: string) => restoreLineEndings(text, normalizeLineEndings(text));

describe('line endings through the text editor', () => {
  it('gives back an untouched file byte for byte', () => {
    for (const text of ['', 'a', 'a\n', 'a\r\nb\r\n', 'a\rb\r', 'a\r\nb\nc\r\n', '\r\n\n\r', 'x\n\r\ny']) {
      expect(roundTrip(text)).toBe(text);
    }
  });

  it('keeps Windows line endings on every line when one line is edited', () => {
    expect(restoreLineEndings('a\r\nb\r\nc\r\n', 'a\nB\nc\nd\n')).toBe('a\r\nB\r\nc\r\nd\r\n');
  });

  it('leaves the untouched lines of a mixed file alone', () => {
    expect(restoreLineEndings('a\nb\r\nc\r\nd\n', 'a\nb\nC\nnew\nd\n')).toBe('a\nb\r\nC\r\nnew\r\nd\n');
    expect(restoreLineEndings('a\nb\r\nc\r\nd\n', 'a\nb\nd\n')).toBe('a\nb\r\nd\n');
  });

  it('uses plain newlines for a file that had none', () => {
    expect(restoreLineEndings('a', 'a\nb\n')).toBe('a\nb\n');
  });
});
