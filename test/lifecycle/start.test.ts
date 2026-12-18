import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Docker from 'dockerode';

import { startTfeEnv } from '../../src/lifecycle/start.js';
import { loadConfig } from '../../src/config/loader.js';
import { computeConfigHash, readState, writeState } from '../../src/state/store.js';
import { stubDockerPing, stubImagePresent, fakeContainer, stubCreateContainer } from '../helpers/docker.js';
import { silentLogger } from '../helpers/logger.js';
import { stubFetch } from '../helpers/fetch.js';
import { ENV_OVERRIDE_VARS, XDG_VARS, isolateEnv } from '../helpers/env.js';
import { writeConfig } from '../helpers/config.js';

describe('startTfeEnv', () => {
  let dir: string;
  let restoreEnv: () => void;

  beforeEach(() => {
    restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, ...XDG_VARS]);
    dir = mkdtempSync(join(tmpdir(), 'tfe-env-start-test-'));
    process.env.XDG_CONFIG_HOME = join(dir, 'config');
    process.env.XDG_DATA_HOME = join(dir, 'data');
    process.env.XDG_STATE_HOME = join(dir, 'state');
    stubDockerPing();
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
    stubImagePresent(async () => ({ Id: 'sha256:img' }));
    mock.method(Docker.prototype, 'createContainer', async () => {
      throw new Error('create failed');
    });

    await assert.rejects(startTfeEnv(silentLogger, configPath), /create failed/);
    assert.equal(readState()?.status, 'errored');
  });

  it('starts the container and records running state', async () => {
    const configPath = writeConfig(dir);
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

  it('passes extraEnv to the container and omits metrics port bindings when metricsEnable is false', async () => {
    const configPath = writeConfig(dir, {
      image: 'hashicorp/terraform-enterprise:latest',
      hostname: 'tfe.example.com',
      licenseKey: 'license',
      encryptionPassword: 'secret',
      extraEnv: {
        TFE_ATLAS_YJIT_ENABLED: true,
        TFE_ATLAS_DB_POOL: 32,
        http_proxy: 'http://proxy.example.com:8080',
      },
    });
    stubImagePresent(async () => ({ Id: 'sha256:img' }));
    const createCalls = stubCreateContainer(fakeContainer('tfe'));
    stubFetch(async () => new Response('ok', { status: 200 }));

    await startTfeEnv(silentLogger, configPath);

    assert.equal(createCalls.length, 1);
    const opts = createCalls[0]!;
    const env = opts.Env ?? [];
    assert.ok(env.includes('TFE_ATLAS_YJIT_ENABLED=true'));
    assert.ok(env.includes('TFE_ATLAS_DB_POOL=32'));
    assert.ok(env.includes('http_proxy=http://proxy.example.com:8080'));
    assert.ok(env.includes('TFE_METRICS_ENABLE=false'));
    assert.equal(env.some((e) => e.startsWith('TFE_METRICS_HTTP_PORT=')), false);
    assert.equal(env.some((e) => e.startsWith('TFE_METRICS_HTTPS_PORT=')), false);
    assert.deepEqual(opts.HostConfig?.PortBindings, {
      '443/tcp': [{ HostPort: '443' }],
      '80/tcp': [{ HostPort: '80' }],
    });
    assert.equal(opts.ExposedPorts, undefined);
  });

  it('configures metrics env vars and port bindings when metricsEnable is true', async () => {
    const configPath = writeConfig(dir, {
      image: 'hashicorp/terraform-enterprise:latest',
      hostname: 'tfe.example.com',
      licenseKey: 'license',
      encryptionPassword: 'secret',
      metricsEnable: true,
      metricsHttpPort: 9190,
      metricsHttpsPort: 9191,
    });
    stubImagePresent(async () => ({ Id: 'sha256:img' }));
    const createCalls = stubCreateContainer(fakeContainer('tfe'));
    stubFetch(async () => new Response('ok', { status: 200 }));

    await startTfeEnv(silentLogger, configPath);

    assert.equal(createCalls.length, 1);
    const opts = createCalls[0]!;
    const env = opts.Env ?? [];
    assert.ok(env.includes('TFE_METRICS_ENABLE=true'));
    assert.ok(env.includes('TFE_METRICS_HTTP_PORT=9190'));
    assert.ok(env.includes('TFE_METRICS_HTTPS_PORT=9191'));
    assert.deepEqual(opts.HostConfig?.PortBindings, {
      '443/tcp': [{ HostPort: '443' }],
      '80/tcp': [{ HostPort: '80' }],
      '9190/tcp': [{ HostPort: '9190' }],
      '9191/tcp': [{ HostPort: '9191' }],
    });
    assert.deepEqual(opts.ExposedPorts, {
      '9190/tcp': {},
      '9191/tcp': {},
    });
  });

  it('recreates the container when extraEnv changes, but ignores key order in configHash', async () => {
    const configPathA = writeConfig(
      dir,
      {
        image: 'hashicorp/terraform-enterprise:latest',
        hostname: 'tfe.example.com',
        licenseKey: 'license',
        encryptionPassword: 'secret',
        extraEnv: { TFE_ATLAS_DB_POOL: 32, TFE_ATLAS_YJIT_ENABLED: true },
      },
      'a.json',
    );
    const configPathB = writeConfig(
      dir,
      {
        image: 'hashicorp/terraform-enterprise:latest',
        hostname: 'tfe.example.com',
        licenseKey: 'license',
        encryptionPassword: 'secret',
        extraEnv: { TFE_ATLAS_YJIT_ENABLED: true, TFE_ATLAS_DB_POOL: 32 },
      },
      'b.json',
    );
    const configPathC = writeConfig(
      dir,
      {
        image: 'hashicorp/terraform-enterprise:latest',
        hostname: 'tfe.example.com',
        licenseKey: 'license',
        encryptionPassword: 'secret',
        extraEnv: { TFE_ATLAS_DB_POOL: 64, TFE_ATLAS_YJIT_ENABLED: true },
      },
      'c.json',
    );

    const hashA = computeConfigHash(loadConfig({ configPath: configPathA }));
    const hashB = computeConfigHash(loadConfig({ configPath: configPathB }));
    const hashC = computeConfigHash(loadConfig({ configPath: configPathC }));
    assert.equal(hashA, hashB);
    assert.notEqual(hashA, hashC);

    writeState({
      schemaVersion: 1,
      status: 'running',
      containerName: 'tfe',
      containerId: 'old-id',
      hostname: 'tfe.example.com',
      configHash: hashA,
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    mock.method(Docker.prototype, 'getContainer', () => fakeContainer('tfe'));
    stubImagePresent(async () => ({ Id: 'sha256:img' }));
    const createCalls = stubCreateContainer(fakeContainer('tfe-new'));
    stubFetch(async () => new Response('ok', { status: 200 }));

    await startTfeEnv(silentLogger, configPathC);

    assert.equal(createCalls.length, 1);
    assert.ok(createCalls[0]!.Env?.includes('TFE_ATLAS_DB_POOL=64'));
    assert.equal(readState()?.containerName, 'tfe-new');
    assert.equal(readState()?.configHash, hashC);
  });

  it('invalidates the pre-upgrade configHash so disabled metrics take effect and ignores unused metrics ports', () => {
    const defaultPath = writeConfig(dir, undefined, 'default.json');
    const customUnusedPortsPath = writeConfig(
      dir,
      {
        image: 'hashicorp/terraform-enterprise:latest',
        hostname: 'tfe.example.com',
        licenseKey: 'license',
        encryptionPassword: 'secret',
        metricsEnable: false,
        metricsHttpPort: 9190,
        metricsHttpsPort: 9191,
      },
      'unused-ports.json',
    );
    const enabledPath = writeConfig(
      dir,
      {
        image: 'hashicorp/terraform-enterprise:latest',
        hostname: 'tfe.example.com',
        licenseKey: 'license',
        encryptionPassword: 'secret',
        metricsEnable: true,
      },
      'enabled.json',
    );

    const defaultConfig = loadConfig({ configPath: defaultPath });
    const legacyHash = createHash('sha256')
      .update(
        JSON.stringify({
          hostname: defaultConfig.hostname,
          image: defaultConfig.image,
          licenseKey: defaultConfig.licenseKey,
          capacityConcurrency: defaultConfig.capacityConcurrency,
          capacityMemory: defaultConfig.capacityMemory,
        }),
      )
      .digest('hex');

    const defaultHash = computeConfigHash(defaultConfig);
    assert.notEqual(defaultHash, legacyHash);
    assert.equal(defaultHash, computeConfigHash(loadConfig({ configPath: customUnusedPortsPath })));
    assert.notEqual(defaultHash, computeConfigHash(loadConfig({ configPath: enabledPath })));
  });
});
