import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Docker from 'dockerode';

import { getTfeEnvStatus } from '../../src/lifecycle/status.js';
import { writeState } from '../../src/state/store.js';
import type { TfeEnvStatus } from '../../src/state/schema.js';
import type { Logger } from '../../src/util/logger.js';

const silentLogger = { info() {}, debug() {}, warn() {}, error() {} } as unknown as Logger;

// client.ts holds a module-private Docker instance, so stub methods on the prototype.
// ping() is overloaded in dockerode's typings; the cast only satisfies TypeScript.
type PingCallback = (err: Error | null, data?: unknown) => void;

function stubDockerPing(err: Error | null = null) {
  mock.method(
    Docker.prototype,
    'ping',
    ((cb: PingCallback) => cb(err)) as unknown as typeof Docker.prototype.ping,
  );
}

type InspectResult = { State: { Status: string; Running: boolean; StartedAt: string } };

function stubContainerInspect(inspect: () => Promise<InspectResult>) {
  return mock.method(
    Docker.prototype,
    'getContainer',
    () => ({ inspect }) as unknown as Docker.Container,
  );
}

function containerState(status: string, startedAgoMs = 0): InspectResult {
  return {
    State: {
      Status: status,
      Running: status === 'running',
      StartedAt: new Date(Date.now() - startedAgoMs).toISOString(),
    },
  };
}

function stubFetch(impl: () => Promise<Response>) {
  return mock.method(globalThis, 'fetch', impl as unknown as typeof fetch);
}

function writeEnvState(status: TfeEnvStatus, containerName: string | null = 'tfe'): void {
  writeState({
    schemaVersion: 1,
    status,
    containerName,
    containerId: containerName ? 'id' : null,
    hostname: 'tfe.example.com',
    startedAt: null,
    updatedAt: new Date().toISOString(),
  });
}

describe('getTfeEnvStatus', () => {
  let dir: string;
  let savedStateHome: string | undefined;

  beforeEach(() => {
    savedStateHome = process.env.XDG_STATE_HOME;
    dir = mkdtempSync(join(tmpdir(), 'tfe-env-status-test-'));
    process.env.XDG_STATE_HOME = join(dir, 'state');
    stubDockerPing();
  });

  afterEach(() => {
    mock.restoreAll();
    if (savedStateHome === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = savedStateHome;
    rmSync(dir, { recursive: true, force: true });
  });

  it('rejects when Docker is not running', async () => {
    mock.restoreAll();
    stubDockerPing(new Error('connect ENOENT'));
    writeEnvState('running');
    await assert.rejects(getTfeEnvStatus(silentLogger), /Docker does not appear to be running/);
  });

  it('rejects when no environment state exists', async () => {
    await assert.rejects(getTfeEnvStatus(silentLogger), /environment does not exist\. Run 'tfe-env start'/);
  });

  it('rejects when the environment is destroyed', async () => {
    writeEnvState('destroyed');
    await assert.rejects(getTfeEnvStatus(silentLogger), /environment is destroyed\. Run 'tfe-env start'/);
  });

  it('reports a stopped environment without inspecting the container', async () => {
    writeEnvState('stopped');
    const getContainer = stubContainerInspect(async () => containerState('running'));
    const fetchMock = stubFetch(async () => new Response(null, { status: 200 }));

    const report = await getTfeEnvStatus(silentLogger);

    assert.deepEqual(report, { status: 'stopped', containerStatus: 'not found', health: 'unknown' });
    assert.equal(getContainer.mock.callCount(), 0);
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it('rejects when the state has no container name', async () => {
    writeEnvState('running', null);
    await assert.rejects(getTfeEnvStatus(silentLogger), /environment is not running/);
  });

  it('reports a healthy running environment with uptime', async () => {
    writeEnvState('running');
    stubContainerInspect(async () => containerState('running', 90_000));
    const fetchMock = stubFetch(async () => new Response(null, { status: 200 }));
    const progress: string[] = [];

    const report = await getTfeEnvStatus(silentLogger, (msg) => progress.push(msg));

    assert.equal(report.status, 'running');
    assert.equal(report.containerStatus, 'running');
    assert.equal(report.health, 'healthy');
    assert.match(report.uptime ?? '', /^1m 30s$/);
    assert.deepEqual(progress, [
      'Checking container state',
      'Gathering uptime and checking application health',
    ]);
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(fetchMock.mock.calls[0]?.arguments[0], 'http://127.0.0.1:80/api/v1/health/readiness');
  });

  it('reports unhealthy when the readiness endpoint returns a non-200 response', async () => {
    writeEnvState('running');
    stubContainerInspect(async () => containerState('running', 5_000));
    stubFetch(async () => new Response(null, { status: 503 }));

    const report = await getTfeEnvStatus(silentLogger);

    assert.equal(report.health, 'unhealthy');
    assert.equal(report.containerStatus, 'running');
  });

  it('reports unknown health when the readiness request fails', async () => {
    writeEnvState('running');
    stubContainerInspect(async () => containerState('running', 5_000));
    stubFetch(async () => {
      throw new TypeError('fetch failed');
    });

    const report = await getTfeEnvStatus(silentLogger);

    assert.equal(report.health, 'unknown');
    assert.ok(report.uptime);
  });

  it('skips uptime and health checks when the container is not running', async () => {
    writeEnvState('running');
    stubContainerInspect(async () => containerState('exited'));
    const fetchMock = stubFetch(async () => new Response(null, { status: 200 }));

    const report = await getTfeEnvStatus(silentLogger);

    assert.deepEqual(report, { status: 'running', containerStatus: 'exited', uptime: undefined, health: 'unknown' });
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it('reports "not found" when the container no longer exists', async () => {
    writeEnvState('starting');
    stubContainerInspect(async () => {
      throw Object.assign(new Error('no such container'), { statusCode: 404 });
    });
    const fetchMock = stubFetch(async () => new Response(null, { status: 200 }));

    const report = await getTfeEnvStatus(silentLogger);

    assert.deepEqual(report, { status: 'starting', containerStatus: 'not found', uptime: undefined, health: 'unknown' });
    assert.equal(fetchMock.mock.callCount(), 0);
  });

  it('rejects when inspecting the container fails for reasons other than 404', async () => {
    writeEnvState('running');
    stubContainerInspect(async () => {
      throw Object.assign(new Error('server error'), { statusCode: 500 });
    });

    await assert.rejects(getTfeEnvStatus(silentLogger), /Failed to get status for container tfe: server error/);
  });
});
