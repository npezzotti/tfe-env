import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Docker from 'dockerode';

import { startTfeEnv } from '../../src/lifecycle/start.js';
import { loadConfig } from '../../src/config/loader.js';
import { computeConfigHash, readState, writeState } from '../../src/state/store.js';
import { stubDockerPing, stubImagePresent } from '../helpers/docker.js';
import { silentLogger } from '../helpers/logger.js';
import { stubFetch } from '../helpers/fetch.js';
import { ENV_OVERRIDE_VARS, XDG_VARS, isolateEnv } from '../helpers/env.js';
import { writeConfig } from '../helpers/config.js';

function fakeContainer(name: string): Docker.Container {
  return {
    start: async () => { },
    inspect: async () => ({
      Id: 'container-id',
      Name: `/${name}`,
      State: { Status: 'running', StartedAt: new Date().toISOString() },
      Config: { Image: 'hashicorp/terraform-enterprise:latest' },
    }),
  } as unknown as Docker.Container;
}

describe('startTfeEnv', () => {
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

  it('rejects when the Docker daemon is unreachable', async () => {
    stubDockerPing(new Error('connect ENOENT'));

    await assert.rejects(startTfeEnv(silentLogger), /Docker does not appear to be running/);
    // No state is written because the Docker check runs before config loading.
    assert.equal(existsSync(join(dir, 'state', 'tfe-env', 'state.json')), false);
  });

  it('returns early when TFE is already running with the current config', async () => {
    const configPath = writeConfig(dir);
    writeState({
      schemaVersion: 1,
      status: 'running',
      containerName: 'tfe',
      containerId: 'container-id',
      hostname: 'tfe.example.com',
      configHash: computeConfigHash(loadConfig({ configPath })),
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    stubDockerPing();
    mock.method(Docker.prototype, 'getContainer', () => ({
      inspect: async () => ({ State: { Status: 'running' } }),
    }) as unknown as Docker.Container);
    const createContainer = mock.method(Docker.prototype, 'createContainer', async () => {
      throw new Error('createContainer must not be called');
    });

    await startTfeEnv(silentLogger, configPath);

    assert.equal(createContainer.mock.callCount(), 0);
    assert.equal(readState()?.status, 'running');
  });

  it('marks the state as errored when the container fails to start', async () => {
    const configPath = writeConfig(dir);
    stubDockerPing();
    stubImagePresent(async () => ({ Id: 'sha256:img' }));
    mock.method(Docker.prototype, 'createContainer', async () => {
      throw new Error('create failed');
    });

    await assert.rejects(startTfeEnv(silentLogger, configPath), /create failed/);
    assert.equal(readState()?.status, 'errored');
  });

  it('starts the container and records running state', async () => {
    const configPath = writeConfig(dir);
    stubDockerPing();
    stubImagePresent(async () => ({ Id: 'sha256:img' }));
    mock.method(Docker.prototype, 'createContainer', async () => fakeContainer('tfe'));
    stubFetch(async () => new Response('ok', { status: 200 }));

    const progress: string[] = [];
    await startTfeEnv(silentLogger, configPath, (msg) => progress.push(msg));

    const state = readState();
    assert.equal(state?.status, 'running');
    assert.equal(state?.containerName, 'tfe');
    assert.equal(state?.containerId, 'container-id');
    assert.equal(state?.hostname, 'tfe.example.com');
    assert.ok(state?.startedAt);
    assert.deepEqual(progress, [
      'Ensuring TLS certificates',
      'Starting container(s)',
      'Waiting for Terraform Enterprise to become healthy (this can take a few minutes).',
    ]);
    assert.ok(existsSync(join(dir, 'data', 'tfe-env', 'certs', 'cert.pem')));
  });
});
