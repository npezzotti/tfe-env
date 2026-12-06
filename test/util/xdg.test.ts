import assert from "node:assert";
import { afterEach, beforeEach, describe, it } from "node:test";
import { xdgConfigHome, xdgDataHome, xdgRuntimeDir, xdgStateHome } from "../../src/util/xdg.js";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { XDG_VARS, isolateEnv } from "../helpers/env.js";

let restoreEnv: () => void;

beforeEach(() => {
    restoreEnv = isolateEnv([...XDG_VARS, 'XDG_RUNTIME_DIR', 'HOME']);
});

afterEach(() => {
    restoreEnv();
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