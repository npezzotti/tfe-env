import { afterEach, beforeEach, describe, it } from "node:test";
import { isolateEnv, XDG_VARS } from "../helpers/env.js";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ensureDir, lockPath, resolveWorkingDir, statePath, workingDirPath } from "../../src/util/paths.js";
import assert from "node:assert";

let dir: string;
let restoreEnv: () => void;

beforeEach(() => {
    restoreEnv = isolateEnv([...XDG_VARS, 'XDG_RUNTIME_DIR', 'HOME']);
    dir = mkdtempSync(join(tmpdir(), 'tfe-env-paths-test-'));
    process.env.HOME = dir;
})

afterEach(() => {
    restoreEnv();
    rmdirSync(dir, { recursive: true });
})

describe('workingDirPath', () => {
    it('returns the correct path when XDG_DATA_HOME is set', () => {
        process.env.XDG_DATA_HOME = dir;
        assert.equal(workingDirPath(), join(dir, 'tfe-env'));
    });

    it('falls back to HOME/.local/share when XDG_DATA_HOME is not set', () => {
        process.env.HOME = dir;
        assert.equal(workingDirPath(), join(dir, '.local', 'share', 'tfe-env'));
    });

    it('is independent of other XDG variables', () => {
        process.env.XDG_DATA_HOME = dir;
        process.env.XDG_CONFIG_HOME = '/test/config';
        process.env.XDG_CACHE_HOME = '/test/cache';
        process.env.XDG_STATE_HOME = '/test/state';
        process.env.XDG_RUNTIME_DIR = undefined;
        assert.equal(workingDirPath(), join(dir, 'tfe-env'));
    });

    it('does not create the directory', () => {
        process.env.XDG_DATA_HOME = dir;
        assert.equal(workingDirPath(), join(dir, 'tfe-env'));
        assert.equal(existsSync(workingDirPath()), false);
    });
})

describe('statePath', () => {
    it('returns the correct path with XDG_STATE_HOME set', () => {
        process.env.XDG_STATE_HOME = dir;
        assert.equal(statePath(), join(dir, 'tfe-env'));
    });

    it('returns the path in HOME/.local/state when XDG_STATE_HOME is unset', () => {
        process.env.HOME = dir;
        assert.equal(statePath(), join(dir, '.local', 'state', 'tfe-env'));
    });

    it('is not affected by other XDG variables', () => {
        process.env.XDG_STATE_HOME = dir;
        process.env.XDG_CONFIG_HOME = '/test/config';
        process.env.XDG_CACHE_HOME = '/test/cache';
        process.env.XDG_DATA_HOME = '/test/data';
        process.env.XDG_RUNTIME_DIR = '/test/runtime';
        assert.equal(statePath(), join(dir, 'tfe-env'));
    });
})

describe('lockPath', () => {
    it('returns the correct path with XDG_RUNTIME_DIR set', () => {
        process.env.XDG_RUNTIME_DIR = dir;
        assert.equal(lockPath(), join(dir, 'tfe-env', '.lock'));
    });

    it('builds path on XDG_STATE_HOME when set and XDG_RUNTIME_DIR is unset', () => {
        process.env.XDG_STATE_HOME = dir;
        assert.equal(lockPath(), join(dir, 'tfe-env', '.lock'));
    });
    
    it('falls back to HOME/.local/state when XDG_RUNTIME_DIR and XDG_STATE_HOME are unset', () => {
        process.env.HOME = dir;
        assert.equal(lockPath(), join(dir, '.local', 'state', 'tfe-env', '.lock'));
    });

    it('is not affected by XDG_DATA_HOME', () => {
        process.env.XDG_RUNTIME_DIR = dir;
        process.env.XDG_DATA_HOME = '/test/data';
        assert.equal(lockPath(), join(dir, 'tfe-env', '.lock'));
    });  
})

describe('resolveWorkingDir', () => {
    it('returns the correct path when XDG_DATA_HOME is set', () => {
        process.env.XDG_DATA_HOME = dir;
        assert.equal(resolveWorkingDir(), join(dir, 'tfe-env'));
        assert.equal(existsSync(join(dir, 'tfe-env', 'certs')), true);
        assert.equal(existsSync(join(dir, 'tfe-env', 'data')), true);
        assert.equal(existsSync(join(dir, 'tfe-env', 'logs')), true);
    });

    it('falls back to HOME/.local/share when XDG_DATA_HOME is unset', () => {
        process.env.HOME = dir;
        assert.equal(resolveWorkingDir(), join(dir, '.local', 'share', 'tfe-env'));
        assert.equal(existsSync(join(dir, '.local', 'share', 'tfe-env', 'certs')), true);
        assert.equal(existsSync(join(dir, '.local', 'share', 'tfe-env', 'data')), true);
        assert.equal(existsSync(join(dir, '.local', 'share', 'tfe-env', 'logs')), true);
    });

    it('creates missing parent directories', () => {
        process.env.XDG_DATA_HOME = dir;
        // Remove the tfe-env directory if it exists
        rmSync(join(dir, 'tfe-env'), { recursive: true, force: true });
        assert.equal(resolveWorkingDir(), join(dir, 'tfe-env'));
        assert.equal(existsSync(join(dir, 'tfe-env', 'certs')), true);
        assert.equal(existsSync(join(dir, 'tfe-env', 'data')), true);
        assert.equal(existsSync(join(dir, 'tfe-env', 'logs')), true);
    });

    it('is idempotent', () => {
        process.env.XDG_DATA_HOME = dir;
        assert.equal(resolveWorkingDir(), join(dir, 'tfe-env'));
        assert.equal(resolveWorkingDir(), join(dir, 'tfe-env'));
    });

    it('preserves existing content', () => {
        process.env.XDG_DATA_HOME = dir;
        const dirs: string[] = ['certs', 'data', 'logs'];
        for (const d of dirs) {
            mkdirSync(join(dir, d, 'tfe-env'), { recursive: true });
            writeFileSync(join(dir, d, 'tfe-env', '.test'), 'test', 'utf8');
        };
        resolveWorkingDir();
        for (const d of dirs) {
            assert(existsSync(join(dir, d, 'tfe-env', '.test')));
            assert(readFileSync(join(dir, d, 'tfe-env', '.test'), 'utf8') === 'test');
        };
    })
});

describe('ensureDir', () => {
    it('creates a directory if it does not exist', () => {
        const testDir = join(dir, 'test-dir');
        ensureDir(testDir, 0o755);
        assert(existsSync(testDir));
    });

    it('creates parent directories if they do not exist', () => {
        const testDir = join(dir, 'test-dir-1', 'test-dir-2');
        ensureDir(testDir, 0o755);
        assert(existsSync(testDir));
    });

    it('creates a directory with the correct permissions', () => {
        const testDir = join(dir, 'test-dir-2');
        ensureDir(testDir, 0o755);
        assert(existsSync(testDir));
        assert.equal(statSync(testDir).mode & 0o777, 0o755);
    });

    it('is idempotent', () => {
        const testDir = join(dir, 'test-dir-3');
        ensureDir(testDir, 0o755);
        ensureDir(testDir, 0o755);
        assert(existsSync(testDir));
        assert.equal(statSync(testDir).mode & 0o777, 0o755);
    });
});