export interface OutputSink { stdout: NodeJS.WritableStream; stderr: NodeJS.WritableStream }

import { Writable } from 'node:stream';

export class TailBuffer extends Writable {
  private buf = Buffer.alloc(0);
  dropped = 0;
  private cutAtLineStart = true;
  constructor(private readonly maxBytes = 20_000) { super(); }
  override _write(chunk: Buffer, _enc: BufferEncoding, cb: (err?: Error | null) => void) {
    this.buf = Buffer.concat([this.buf, chunk]);
    if (this.buf.length > this.maxBytes) {
      this.dropped += this.buf.length - this.maxBytes;
      this.cutAtLineStart = this.buf[this.buf.length - this.maxBytes - 1] === 0x0a;
      this.buf = this.buf.subarray(this.buf.length - this.maxBytes);
    }
    cb();
  }
  text(): string {
    return this.buf.toString('utf8');
  }
  /** The buffered text, prefixed with a notice when older output was dropped.
   *  If truncation cut a line in half, that partial line is discarded as well. */
  textWithNotice(): string {
    if (this.dropped === 0) return this.text();
    const nl = this.cutAtLineStart ? -1 : this.buf.indexOf(0x0a);
    const kept = nl === -1 ? this.buf : this.buf.subarray(nl + 1);
    const dropped = this.dropped + (this.buf.length - kept.length);
    return `[truncated: ${dropped} earlier bytes omitted]\n` + kept.toString('utf8');
  }
}
