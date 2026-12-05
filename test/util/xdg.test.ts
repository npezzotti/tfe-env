import assert from "node:assert";
import { afterEach, beforeEach, describe, it } from "node:test";
import { xdgConfigHome, xdgDataHome, xdgRuntimeDir, xdgStateHome } from "../../src/util/xdg.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const ENV_KEYS = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'HOME'] as const;

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
});

afterEach(() => {
    for (const k of ENV_KEYS) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
    }
});

describe('xdg', () => {

    it('should return the correct paths when environment variables are set', () => {
        process.env.XDG_CONFIG_HOME = '/tmp/config';
        process.env.XDG_DATA_HOME = '/tmp/data';
        process.env.XDG_STATE_HOME = '/tmp/state';
        assert.equal(xdgConfigHome(), '/tmp/config');
        assert.equal(xdgDataHome(), '/tmp/data');
        assert.equal(xdgStateHome(), '/tmp/state');
    });

    it("should return the default paths when no environment variables are set", () => {
        const dir = mkdtempSync(join(tmpdir(), 'tfe-env-xdg-test-'));
        process.env.HOME = dir;
        assert.equal(xdgConfigHome(), `${dir}/.config`);
        assert.equal(xdgDataHome(), `${dir}/.local/share`);
        assert.equal(xdgStateHome(), `${dir}/.local/state`);
    });

    it("falls back to default paths when environment variables are empty strings", () => {
        process.env.XDG_CONFIG_HOME = "";
        process.env.XDG_DATA_HOME = "";
        process.env.XDG_STATE_HOME = "";
        const dir = mkdtempSync(join(tmpdir(), 'tfe-env-xdg-test-'));
        process.env.HOME = dir;
        assert.equal(xdgConfigHome(), `${dir}/.config`);
        assert.equal(xdgDataHome(), `${dir}/.local/share`);
        assert.equal(xdgStateHome(), `${dir}/.local/state`);
    });
});

describe('xdg runtime', () => {
    it('returns XDG_RUNTIME_DIR when set', () => {
        process.env.XDG_RUNTIME_DIR = '/tmp/runtime';
        assert.equal(xdgRuntimeDir(), '/tmp/runtime');
    });

    it('falls back to xdg state home when XDG_RUNTIME_DIR is not set', () => {
        delete process.env.XDG_RUNTIME_DIR;
        const dir = mkdtempSync(join(tmpdir(), 'tfe-env-xdg-test-'));
        process.env.HOME = dir;
        assert.equal(xdgRuntimeDir(), `${dir}/.local/state`);
    });
});