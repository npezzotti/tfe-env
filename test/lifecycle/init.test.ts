import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "assert";
import { tmpdir } from "os";
import { join } from "path";

import { initializeTfeEnv } from "../../src/lifecycle/init.js";
import { ENV_OVERRIDE_VARS, isolateEnv, XDG_VARS } from "../helpers/env.js";
import { xdgConfigHome, xdgDataHome } from "../../src/util/xdg.js";

describe('initializeTfeEnv', () => {
    let dir: string;
    let restoreEnv: () => void;

    beforeEach(() => {
        restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, ...XDG_VARS]);
        dir = mkdtempSync(join(tmpdir(), 'tfe-env-start-test-'));
        process.env.XDG_CONFIG_HOME = join(dir, 'config');
        process.env.XDG_DATA_HOME = join(dir, 'data');
        process.env.XDG_STATE_HOME = join(dir, 'state');
    });

    afterEach(() => {
        restoreEnv();
        rmSync(dir, { recursive: true, force: true });
    });

    it('should initialize TFE env when no config exists', async () => {
        const progress: string[] = [];
        const prompt = (prompt: string) => {
            return Promise.resolve(
                prompt.includes('Enter image') ? 'hashicorp/tfe:latest' :
                    prompt.includes('Enter hostname') ? 'localhost' :
                        prompt.includes('Enter license') ? 'license' : ''
            );
        };

        const res = await initializeTfeEnv(false, (msg) => progress.push(msg), prompt);
        assert.equal(res.alreadyInitialized, false);
        assert.equal(res.configFilePath, join(xdgConfigHome(), 'tfe-env', 'config.json'));
        assert.equal(existsSync(join(xdgConfigHome(), 'tfe-env')), true);
        assert.equal(existsSync(join(xdgDataHome(), 'tfe-env')), true);
        assert.equal(existsSync(join(xdgDataHome(), 'tfe-env', 'certs')), true);
        assert.equal(existsSync(join(xdgDataHome(), 'tfe-env', 'data')), true);
        assert.equal(existsSync(join(xdgConfigHome(), 'tfe-env', 'config.json')), true);
        assert.deepEqual(progress, [
            'Saving configuration'
        ]);
        const config = JSON.parse(readFileSync(join(xdgConfigHome(), 'tfe-env', 'config.json'), 'utf-8'));
        assert.equal(config.image, 'hashicorp/tfe:latest');
        assert.equal(config.hostname, 'localhost');
        assert.equal(config.licenseKey, 'license');
        assert.match(config.encryptionPassword, /^[a-f0-9]{32}$/);
        assert.match(config.iactToken, /^[a-f0-9]{32}$/);
    });

    it('should skip initialization when config already exists', async () => {
        // Create existing config
        const configDir = join(xdgConfigHome(), 'tfe-env');
        mkdirSync(configDir, { recursive: true });
        writeFileSync(join(configDir, 'config.json'), JSON.stringify({
            image: 'hashicorp/tfe:latest',
            hostname: 'localhost',
            licenseKey: 'license',
            encryptionPassword: 'password',
            iactToken: 'token'
        }, null, 2));

        const progress: string[] = [];
        const prompt = (prompt: string) => Promise.resolve('');

        const res = await initializeTfeEnv(false, (msg) => progress.push(msg), prompt);
        assert.equal(res.alreadyInitialized, true);
        assert.equal(res.configFilePath, join(configDir, 'config.json'));
        assert.deepEqual(progress, []);
    });

    it('fixes file permissions if config file exists with wrong permissions', async () => {
        // Create existing config with wrong permissions
        const configDir = join(xdgConfigHome(), 'tfe-env');
        mkdirSync(configDir, { recursive: true });
        writeFileSync(join(configDir, 'config.json'), JSON.stringify({}, null, 2), { mode: 0o777 });

        const progress: string[] = [];
        const prompt = (_prompt: string) => Promise.resolve('');

        const res = await initializeTfeEnv(false, (msg) => progress.push(msg), prompt);
        assert.equal(res.alreadyInitialized, true);
        assert.equal(res.configFilePath, join(configDir, 'config.json'));
        assert.equal(statSync(join(configDir, 'config.json')).mode & 0o777, 0o600);
    });

    it('throws when image is not provided', async () => {
        const progress: string[] = [];
        const prompt = (prompt: string) => Promise.resolve('');

        await assert.rejects(initializeTfeEnv(false, (msg) => progress.push(msg), prompt), /Image is required/);
    });

    it('throws when hostname is not provided', async () => {
        const progress: string[] = [];
        const prompt = (prompt: string) => Promise.resolve(
            prompt.includes('Enter image') ? 'hashicorp/tfe:latest' : '');

        await assert.rejects(initializeTfeEnv(false, (msg) => progress.push(msg), prompt), /Hostname is required/);
    });

    it('throws when license key is not provided', async () => {
        const progress: string[] = [];
        const prompt = (prompt: string) => Promise.resolve(
            prompt.includes('Enter image') ? 'hashicorp/tfe:latest' :
                prompt.includes('Enter hostname') ? 'localhost' : '');

        await assert.rejects(initializeTfeEnv(false, (msg) => progress.push(msg), prompt), /License key is required/);
    });

    it('reconfigures with reconfigure flag', async () => {
        const configDir = join(xdgConfigHome(), 'tfe-env');
        mkdirSync(configDir, { recursive: true });
        writeFileSync(join(configDir, 'config.json'), JSON.stringify({
            image: 'hashicorp/tfe:latest',
            hostname: 'localhost',
            licenseKey: 'license',
            encryptionPassword: 'password',
            iactToken: 'token'
        }, null, 2));

        const progress: string[] = [];
        const prompt = (prompt: string) => Promise.resolve(
            prompt.includes('Enter image') ? 'new-image' :
                prompt.includes('Enter hostname') ? 'new-hostname' :
                    prompt.includes('Enter license') ? 'new-license' : '');

        const res = await initializeTfeEnv(true, (msg) => progress.push(msg), prompt);
        assert.equal(res.alreadyInitialized, false);
        assert.equal(res.configFilePath, join(configDir, 'config.json'));

        const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8'));
        assert.equal(config.image, 'new-image');
        assert.equal(config.hostname, 'new-hostname');
        assert.equal(config.licenseKey, 'new-license');
    });
}) 