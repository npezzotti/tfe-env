import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { ENV_OVERRIDE_VARS, isolateEnv, XDG_VARS } from "../helpers/env.js";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { testConfig, writeConfig } from "../helpers/config.js";
import { showConfig } from "../../src/lifecycle/config.js";
import assert from "node:assert";
import { fileURLToPath } from "node:url";

describe('showConfig', () => {
    let dir: string;
    let restoreEnv: () => void;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'tfe-env-config-test-'));
        restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, ...XDG_VARS, 'EDITOR', 'EDITOR_ARGS_FILE', 'HOME']);
    });

    afterEach(() => {
        mock.restoreAll();
        restoreEnv();
        rmSync(dir, { recursive: true });
    });

    it('returns the config from an explicit path', async () => {
        const configPath = writeConfig(dir, testConfig());
        const config = await showConfig(false, configPath);
        assert.equal(config.image, 'hashicorp/terraform-enterprise:latest');
        assert.equal(config.hostname, 'tfe.example.com');
        assert.equal(config.licenseKey, 'license');
        assert.equal(config.encryptionPassword, 'secret');
        assert.equal(config.iactToken, null);
    });

    it('resolve the default path under XDG_CONFIG_HOME', async () => {
        process.env.XDG_CONFIG_HOME = dir;
        mkdirSync(join(dir, 'tfe-env'), { recursive: true });
        writeConfig(join(dir, 'tfe-env'), testConfig());
        const config = await showConfig(false);
        assert.equal(config.image, 'hashicorp/terraform-enterprise:latest');
        assert.equal(config.hostname, 'tfe.example.com');
        assert.equal(config.licenseKey, 'license');
        assert.equal(config.encryptionPassword, 'secret');
        assert.equal(config.iactToken, null);
    });

    it('treates empty string as the default path', async () => {
        process.env.XDG_CONFIG_HOME = dir;
        mkdirSync(join(dir, 'tfe-env'), { recursive: true });
        writeConfig(join(dir, 'tfe-env'), testConfig());
        const config = await showConfig(false, '');
        assert.equal(config.image, 'hashicorp/terraform-enterprise:latest');
        assert.equal(config.hostname, 'tfe.example.com');
        assert.equal(config.licenseKey, 'license');
        assert.equal(config.encryptionPassword, 'secret');
        assert.equal(config.iactToken, null);
    });

    it('rejects if the config file does not exist', async () => {
        await assert.rejects(showConfig(false, join(dir, 'nonexistent.json')), /Config file not found/);
    });

    it('applied TFE_ENV_* overrides', async () => {
        process.env.XDG_CONFIG_HOME = dir;
        mkdirSync(join(dir, 'tfe-env'), { recursive: true });
        writeConfig(join(dir, 'tfe-env'), testConfig());
        process.env.TFE_ENV_IMAGE = 'custom/image:tag';
        process.env.TFE_ENV_HOSTNAME = 'custom.example.com';
        process.env.TFE_ENV_LICENSE = 'custom-license';
        process.env.TFE_ENV_ENCRYPTION_PASSWORD = 'custom-secret';
        process.env.TFE_ENV_CAPACITY_CONCURRENCY = '5';
        process.env.TFE_ENV_CAPACITY_MEMORY = '2048';
        const config = await showConfig(false);
        assert.equal(config.image, 'custom/image:tag');
        assert.equal(config.hostname, 'custom.example.com');
        assert.equal(config.licenseKey, 'custom-license');
        assert.equal(config.encryptionPassword, 'custom-secret');
        assert.equal(config.capacityConcurrency, 5);
        assert.equal(config.capacityMemory, 2048);
    });


    it('spawns editor on resolved path and loads config', async () => {
        const editor = fileURLToPath(new URL('../fixtures/editor.sh', import.meta.url));
        const argsFile = join(dir, 'editor-args.txt');
        const configPath = writeConfig(dir, testConfig());

        process.env.EDITOR = `${editor}`;
        process.env.EDITOR_ARGS_FILE = argsFile;

        const config = await showConfig(true, configPath);

        assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), [resolve(configPath)]);
        assert.equal(config.image, 'hashicorp/terraform-enterprise:latest');
        assert.equal(config.hostname, 'tfe.example.com');
        assert.equal(config.licenseKey, 'license');
        assert.equal(config.encryptionPassword, 'secret');
        assert.equal(config.iactToken, null);
    });

    it('spawns EDITOR on spaces and forwards extra args', async () => {
        const editor = fileURLToPath(new URL('../fixtures/editor.sh', import.meta.url));
        const argsFile = join(dir, 'editor-args.txt');
        const configPath = writeConfig(dir, testConfig());

        process.env.EDITOR = `${editor} --some-flag`;
        process.env.EDITOR_ARGS_FILE = argsFile;

        const config = await showConfig(true, configPath);

        assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), ['--some-flag', resolve(configPath)]);
        assert.equal(config.image, 'hashicorp/terraform-enterprise:latest');
        assert.equal(config.hostname, 'tfe.example.com');
        assert.equal(config.licenseKey, 'license');
        assert.equal(config.encryptionPassword, 'secret');
        assert.equal(config.iactToken, null);
    });

    it('passes the default XDG_CONFIG_HOME path to editor when no path is provided', async () => {
        const editor = fileURLToPath(new URL('../fixtures/editor.sh', import.meta.url));
        const argsFile = join(dir, 'editor-args.txt');
        mkdirSync(join(dir, 'tfe-env'), { recursive: true });
        const configPath = writeConfig(join(dir, 'tfe-env'), testConfig());

        process.env.EDITOR = `${editor}`;
        process.env.EDITOR_ARGS_FILE = argsFile;
        process.env.XDG_CONFIG_HOME = dir;

        const config = await showConfig(true);

        assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), [resolve(configPath)]);
        assert.equal(config.image, 'hashicorp/terraform-enterprise:latest');
        assert.equal(config.hostname, 'tfe.example.com');
        assert.equal(config.licenseKey, 'license');
        assert.equal(config.encryptionPassword, 'secret');
        assert.equal(config.iactToken, null);
    });

    it('expands ~ in config path', async () => {
        const editor = fileURLToPath(new URL('../fixtures/editor.sh', import.meta.url));
        const argsFile = join(dir, 'editor-args.txt');

        process.env.EDITOR = `${editor}`;
        process.env.EDITOR_ARGS_FILE = argsFile;
        process.env.XDG_CONFIG_HOME = dir;
        process.env.HOME = dir;

        await assert.rejects(showConfig(true, '~/config.json'), /Config file not found/);
        assert.deepEqual(readFileSync(argsFile, 'utf8').trim().split('\n'), [resolve(join(dir, 'config.json'))]);
    });

    it('calls process.exit with the editor\'s exit code', async () => {
        const editor = fileURLToPath(new URL('../fixtures/editor-non-zero-exit.sh', import.meta.url));
        process.env.EDITOR = editor;
        const exit = mock.method(
            process,
            'exit',
            ((_code: number) => { }) as unknown as typeof process.exit,
        );
        const configPath = join(dir, 'config.json');
        writeConfig(dir, testConfig());
        await showConfig(true, configPath);
        assert.equal(exit.mock.callCount(), 1);
        assert.equal(exit.mock.calls[0]?.arguments[0], 3);
    });

    it('calls process.exit with exit code 1 when the editor doesn\'t exist', async () => {
        process.env.XDG_CONFIG_HOME = dir;
        const configPath = writeConfig(dir, testConfig());
        process.env.EDITOR = 'nonexistent-editor';
        const exit = mock.method(
            process,
            'exit',
            ((_code: number) => { }) as unknown as typeof process.exit,
        );
        
        await showConfig(true, configPath);

        assert.equal(exit.mock.callCount(), 1);
        assert.equal(exit.mock.calls[0]?.arguments[0], 1);
    });
});
