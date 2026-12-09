import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Docker from 'dockerode';

import { readState, resetState, writeState } from '../../src/state/store.js';
import { fakeContainer, stubDockerPing } from '../helpers/docker.js';
import { silentLogger } from '../helpers/logger.js';
import { ENV_OVERRIDE_VARS, XDG_VARS, isolateEnv } from '../helpers/env.js';
import { stopTfeEnv } from '../../src/lifecycle/stop.js';
import { assertWithinLast5Minutes } from '../helpers/state.js';

describe('stopTfeEnv', () => {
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
        mock.restoreAll();
        restoreEnv();
        rmSync(dir, { recursive: true, force: true });
    });

    it('throws when docker is not running', async () => {
        stubDockerPing(new Error('connect ENOENT'));
        await assert.rejects(stopTfeEnv(silentLogger), /Docker does not appear to be running/);
    });

    it('exits early when state is already stopped', async () => {
        writeState({
            schemaVersion: 1,
            status: 'stopped',
            hostname: 'tfe.example.com',
            containerName: null,
            containerId: null,
            startedAt: null,
            updatedAt: new Date().toISOString(),
        });
        stubDockerPing();
        mock.method(Docker.prototype, 'getContainer', () => fakeContainer('test-tfe-env'));

        const progress: string[] = [];
        await stopTfeEnv(silentLogger, (msg) => progress.push(msg));

        const state = readState();
        assert.equal(state?.status, 'stopped');
        assert.equal(state?.containerName, null);
        assert.equal(state?.containerId, null);
        assert.equal(state?.hostname, 'tfe.example.com');
        assert.equal(state?.startedAt, null);
        assert.deepEqual(progress, []);
    });

    it('throws when no state is found', async () => {
        stubDockerPing();

        await assert.rejects(stopTfeEnv(silentLogger), /No Terraform Enterprise environment found. Run 'tfe-env start' to create it./);
    });

    it('throws when status is terminal', async () => {
        stubDockerPing();
        resetState();
        await assert.rejects(stopTfeEnv(silentLogger), /Terraform Enterprise environment is destroyed. Run 'tfe-env start' to create it./);
    });

    it('throws when container name is missing from state', async () => {
        stubDockerPing();
        writeState({
            schemaVersion: 1,
            status: 'running',
            containerName: null,
            containerId: 'abc123',
            hostname: 'tfe.example.com',
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        });

        await assert.rejects(stopTfeEnv(silentLogger), /Missing container name in state. Run 'tfe-env start' to recreate the environment./);
    });

    it('updated state to "stopping" before stopping', async () => {
        writeState({
            schemaVersion: 1,
            status: 'running',
            containerName: 'test-tfe-env',
            containerId: 'abc123',
            hostname: 'tfe.example.com',
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        });

        stubDockerPing();

        const seenStatuses: (string | undefined)[] = [];
        mock.method(Docker.prototype, 'getContainer', () =>
            fakeContainer('test-tfe-env', {
                stop: async () => {
                    seenStatuses.push(readState()?.status);
                }
            })
        );

        const progress: string[] = [];
        await stopTfeEnv(silentLogger, (msg) => progress.push(msg));

        assert.deepEqual(seenStatuses, ['stopping']);
        assert.equal(readState()?.status, 'stopped');
        assert.deepEqual(progress, ['Stopping container']);
    });

    it('stops the container and records stopped state', async () => {
        writeState({
            schemaVersion: 1,
            status: 'running',
            containerName: 'test-tfe-env',
            containerId: 'abc123',
            hostname: 'tfe.example.com',
            startedAt: new Date(Date.now() - 360_000).toISOString(),
            updatedAt: new Date(Date.now() - 360_000).toISOString(),
        });

        stubDockerPing();
        mock.method(Docker.prototype, 'getContainer', () => fakeContainer('test-tfe-env'));

        const progress: string[] = [];
        await stopTfeEnv(silentLogger, (msg) => progress.push(msg));

        const state = readState();
        assert.equal(state?.status, 'stopped');
        assert.equal(state?.containerName, null);
        assert.equal(state?.containerId, null);
        assert.equal(state?.hostname, 'tfe.example.com');
        assert.equal(state?.startedAt, null);
        assertWithinLast5Minutes(state?.updatedAt)
        assert.deepEqual(progress, [
            'Stopping container',
        ]);
        assert.equal(state?.status, 'stopped');
    });
});
