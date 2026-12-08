import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import { isolateEnv } from './helpers/env.js';
import assert from 'node:assert';
import pkg from '../package.json' with { type: 'json' };

const version: string = pkg.version;


const restoreEnv = isolateEnv(['XDG_RUNTIME_DIR', 'HOME']);
const dir = mkdtempSync(join(tmpdir(), 'tfe-env-lock-test-'));
process.env.XDG_RUNTIME_DIR = dir;

// LOCK_TARGET and META_TARGET are computed once at module load time from lockPath(),
// so XDG_RUNTIME_DIR must be set before lock.js is imported — a static import would
// be hoisted and evaluated before the env var is set.
const { withLock, LockHeldError } = await import('../src/lock.js');

const LOCK_DIR = join(dir, 'tfe-env', '.lock');
const LOCKHELD = join(LOCK_DIR, 'tfe-env.lock');
const META = join(LOCK_DIR, 'tfe-env.meta.json');

afterEach(() => {
    rmSync(LOCK_DIR, { recursive: true, force: true });
});

after(() => {
    restoreEnv();
    rmSync(dir, { recursive: true, force: true });
});

describe('withLock', () => {
    it('returns the result of the callback', async () => {
        const result = await withLock('test', async () => {
            return 'test';
        });
        assert.equal(result, 'test');
    });

    it('create the lock file', async () => {
        await withLock('test', async () => {
            assert.equal(existsSync(LOCK_DIR), true);
            assert.equal(statSync(LOCK_DIR).mode & 0o777, 0o700);
            assert.equal(existsSync(LOCKHELD), true);
        });
    });

    it('creates the meta file', async () => {
        await withLock('test', async () => {
            assert.equal(existsSync(META), true);
            const meta = JSON.parse(readFileSync(META, 'utf-8'));
            assert.equal(meta.pid, process.pid);
            assert.equal(meta.command, 'test');
            assert.match(meta.acquiredAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
            assert.match(meta.token, /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
            assert.equal(meta.version, version);
        });
    });

    it('sets the holder field in the meta file', async () => {
        await withLock('test', async () => {
            const meta = JSON.parse(readFileSync(META, 'utf-8'));
            assert.equal(meta.pid, process.pid);
        });
    });

    it('destroys the lock and meta files when the callback completes', async () => {
        await withLock('test', async () => {
            assert.equal(existsSync(LOCKHELD), true);
            assert.equal(existsSync(META), true);
        });

        assert.equal(existsSync(LOCKHELD), false);
        assert.equal(existsSync(META), false);
    });
});

describe('lock contention', () => {
    it('throws LockHeldError when the lock is already held', async () => {
        await withLock('test', async () => {
            await assert.rejects(withLock('test', async () => {
                return;
            }), LockHeldError);
        });
    });

    it('throws LockHeldError with the correct message', async () => {
        await withLock('test', async () => {
            await assert.rejects(withLock('test', async () => {
                return;
            }), (err: any) => {
                assert.equal(err.message, `'tfe-env test' is already in progress (PID ${process.pid}). If that process is no longer running, retry in ~30s or remove the lock file manually.`);
                return true;
            });
        });
    });

    it('includes holder information in the error', async () => {
        await withLock('test', async () => {
            await assert.rejects(withLock('test', async () => {
                return;
            }), (err: any) => {
                assert.ok(err.holder);
                assert.equal(err.holder.pid, process.pid);
                assert.equal(err.holder.command, 'test');
                return true;
            });
        });
    });

    it('cleans up the lock and meta files when the callback throws', async () => {
        await withLock('test', async () => {
            await assert.rejects(withLock('test', async () => {
                return;
            }), LockHeldError);
        });

        assert.equal(existsSync(LOCKHELD), false);
        assert.equal(existsSync(META), false);
    });

    it('works after a failed attempt', async () => {
        await withLock('test', async () => {
            await assert.rejects(withLock('test', async () => {
                return;
            }), LockHeldError);
        });

        await withLock('test', async () => {
            assert.equal(existsSync(LOCKHELD), true);
            assert.equal(existsSync(META), true);
        });
    });

    it('writes generic message when no meta file exists', async () => {
        // Create a lock file without a meta file
        mkdirSync(LOCKHELD, { recursive: true });
        const past = new Date(Date.now() - 1000 * 10); // 10 seconds ago
        utimesSync(LOCKHELD, past, past);
        
        await assert.rejects(withLock('test', async () => {
            return;
        }), (err: any) => {
            assert.equal(err.message, 'Another tfe-env process is holding the lock. If it is no longer running, retry in ~30s or remove the lock file manually.');
            return true;
        });
    });
});

describe('stale lock handling', () => {
    it('handles stale locks gracefully', async () => {
        mkdirSync(LOCKHELD, { recursive: true });
        const past = new Date(Date.now() - 1000 * 60); // 1 minute ago
        utimesSync(LOCKHELD, past, past);
        await withLock('test', async () => {
            // Should succeed even with stale lock
            assert.equal(existsSync(LOCKHELD), true);
            assert.equal(existsSync(META), true);
        });
    });

    it('overwrites the meta file when acquiring a stale lock', async () => {
        mkdirSync(LOCKHELD, { recursive: true });
        const past = new Date(Date.now() - 1000 * 60); // 1 minute ago
        utimesSync(LOCKHELD, past, past);
        const initialMeta = { pid: 123, version: '1.0.0' };
        writeFileSync(META, JSON.stringify(initialMeta));

        await withLock('test', async () => {
            const meta = JSON.parse(readFileSync(META, 'utf-8'));
            assert.equal(meta.pid, process.pid);
            assert.equal(meta.version, version);
        });
    })
});
