import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Docker from 'dockerode';

import { fakeContainer, stubDockerPing, stubRemoveVolume } from '../helpers/docker.js';
import { silentLogger } from '../helpers/logger.js';
import { writeEnvState } from '../helpers/state.js';
import { ENV_OVERRIDE_VARS, isolateEnv, XDG_VARS } from '../helpers/env.js';
import { destroyTfeEnv } from '../../src/lifecycle/destroy.js';
import { statePath, workingDirPath } from '../../src/util/paths.js';
import { readState } from '../../src/state/store.js';
import { writeConfig } from '../helpers/config.js';

describe('destroyTfeEnv', () => {
    let dir: string;
    let restoreEnv: () => void;

    beforeEach(() => {
        restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, ...XDG_VARS]);
        dir = mkdtempSync(join(tmpdir(), 'tfe-env-destroy-test-'));
        process.env.XDG_CONFIG_HOME = join(dir, 'config');
        process.env.XDG_DATA_HOME = join(dir, 'data');
        process.env.XDG_STATE_HOME = join(dir, 'state');
        mkdirSync(join(dir, 'config'), { recursive: true });
        mkdirSync(join(dir, 'data'), { recursive: true });
        mkdirSync(join(dir, 'state'), { recursive: true });
        writeConfig(join(dir, 'config'));
        stubRemoveVolume(async () => { });
        mock.method(Docker.prototype, 'getContainer', () => fakeContainer('test-tfe-env'));
        stubDockerPing();
    });

    afterEach(() => {
        mock.restoreAll();
        restoreEnv();
        rmSync(dir, { recursive: true, force: true });
    });

    it('rejects when Docker is not running', async () => {
        const ping = stubDockerPing(new Error('connect ENOENT'));
        writeEnvState('running');
        await assert.rejects(destroyTfeEnv(silentLogger), /Docker does not appear to be running/);
        assert.equal(ping.mock.callCount(), 1);
    });

    it('destroys the environment and cleans up state', async () => {
        mkdirSync(workingDirPath(), { recursive: true });
        writeFileSync(join(workingDirPath(), 'sentinel'), 'data');
        writeEnvState('running');
        const progress: string[] = [];
        await destroyTfeEnv(silentLogger, (msg) => {
            progress.push(msg);
        });
        assert.equal(existsSync(join(statePath(), 'state.json')), true);
        assert.equal(existsSync(workingDirPath()), false);
        assert.equal(readState()?.status, 'destroyed');
        assert.equal(readState()?.containerName, null);
        assert.equal(readState()?.containerId, null);
        assert.equal(readState()?.startedAt, null);
        assert.equal(existsSync(join(dir, 'config', 'config.json')), true);
        assert.equal(progress.length, 3);
        assert.equal(progress[0], 'Stopping Terraform Enterprise container');
        assert.equal(progress[1], 'Removing volumes');
        assert.equal(progress[2], 'Removing data directory');
    });

    it('destroys the volumes and data directory and cleans up state when container is not found', async () => {
        mkdirSync(workingDirPath(), { recursive: true });
        writeFileSync(join(workingDirPath(), 'sentinel'), 'data');
        writeEnvState('running', { containerName: null });
        const progress: string[] = [];
        const result = await destroyTfeEnv(silentLogger, (msg) => {
            progress.push(msg);
        });

        assert.equal(result.success, true);
        assert.equal(existsSync(join(statePath(), 'state.json')), true);
        assert.equal(existsSync(workingDirPath()), false);
        assert.equal(readState()?.status, 'destroyed');
        assert.equal(readState()?.containerName, null);
        assert.equal(readState()?.containerId, null);
        assert.equal(readState()?.startedAt, null);
        assert.equal(progress.length, 2);
        assert.equal(progress[0], 'Removing volumes');
        assert.equal(progress[1], 'Removing data directory');
    });
});
