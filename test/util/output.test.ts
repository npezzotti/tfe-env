import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { TailBuffer } from '../../src/util/output.js';

const write = (buf: TailBuffer, s: string) =>
  new Promise<void>((resolve, reject) => buf.write(s, (err) => (err ? reject(err) : resolve())));

describe('TailBuffer.textWithNotice', () => {
  it('returns the text unchanged when nothing was dropped', async () => {
    const buf = new TailBuffer(100);
    await write(buf, 'line1\nline2\n');
    assert.equal(buf.textWithNotice(), 'line1\nline2\n');
  });

  it('keeps whole lines when the cut falls on a line boundary', async () => {
    const buf = new TailBuffer(10);
    await write(buf, 'aaaa\nbbbb\ncccc\n');
    assert.equal(buf.textWithNotice(), '[truncated: 5 earlier bytes omitted]\nbbbb\ncccc\n');
  });

  it('drops the partial first line when the cut splits a line', async () => {
    const buf = new TailBuffer(8);
    await write(buf, 'aaaa\nbbbb\ncccc\n');
    assert.equal(buf.textWithNotice(), '[truncated: 10 earlier bytes omitted]\ncccc\n');
  });

  it('handles truncation across multiple writes', async () => {
    const buf = new TailBuffer(10);
    for (const line of ['one\n', 'two\n', 'three\n', 'four\n']) await write(buf, line);
    assert.equal(buf.textWithNotice(), '[truncated: 14 earlier bytes omitted]\nfour\n');
  });

  it('returns only the notice when the kept buffer has no newline', async () => {
    const buf = new TailBuffer(5);
    await write(buf, 'abcdefgh'); // no newlines at all
    assert.equal(buf.textWithNotice(), '[truncated: 8 earlier bytes omitted]\n');
  });
  
  it('keeps the buffer when the cut lands on a boundary even without a trailing newline', async () => {
    const buf = new TailBuffer(5);
    await write(buf, 'abc\ndefgh');
    assert.equal(buf.textWithNotice(), '[truncated: 4 earlier bytes omitted]\ndefgh');
  });
});
