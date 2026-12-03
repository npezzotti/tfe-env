import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { renewTfeEnvCert } from '../../src/lifecycle/renew.js';
import { writeState } from '../../src/state/store.js';
import type { TfeEnvStatus } from '../../src/state/schema.js';
import type { Logger } from '../../src/util/logger.js';

const ENV_KEYS = [
  'TFE_ENV_IMAGE',
  'TFE_ENV_HOSTNAME',
  'TFE_ENV_LICENSE',
  'TFE_ENV_ENCRYPTION_PASSWORD',
  'TFE_ENV_CAPACITY_CONCURRENCY',
  'TFE_ENV_CAPACITY_MEMORY',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
] as const;

const silentLogger = { info() {}, debug() {}, warn() {}, error() {} } as unknown as Logger;

describe('renewTfeEnvCert', () => {
  let dir: string;
  let savedEnv: Record<string, string | undefined>;
  let savedTty: { stdin: boolean; stdout: boolean };

  beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
    dir = mkdtempSync(join(tmpdir(), 'tfe-env-renew-test-'));
    process.env.XDG_CONFIG_HOME = join(dir, 'config');
    process.env.XDG_DATA_HOME = join(dir, 'data');
    process.env.XDG_STATE_HOME = join(dir, 'state');
    // The manual DNS provider rejects non-TTY stdio, so issuance fails without touching the network.
    savedTty = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
    process.stdin.isTTY = false;
    process.stdout.isTTY = false;
  });

  afterEach(() => {
    process.stdin.isTTY = savedTty.stdin;
    process.stdout.isTTY = savedTty.stdout;
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function writeConfig(hostname: string): string {
    const file = join(dir, `${hostname}.json`);
    writeFileSync(file, JSON.stringify({
      image: 'hashicorp/terraform-enterprise:latest',
      hostname,
      licenseKey: 'license',
      encryptionPassword: 'secret',
      acme: { enabled: true, challenge: 'dns-01', dnsProvider: 'manual', email: 'ops@example.com', staging: true },
    }));
    return file;
  }

  function writeEnvState(hostname: string, status: TfeEnvStatus = 'running'): void {
    writeState({
      schemaVersion: 1,
      status,
      containerName: 'tfe',
      containerId: 'id',
      hostname,
      startedAt: null,
      updatedAt: new Date().toISOString(),
    });
  }

  it('rejects a hostname that differs from the current environment without writing certs', async () => {
    writeEnvState('b.example.com');
    await assert.rejects(
      renewTfeEnvCert(silentLogger, writeConfig('a.example.com')),
      /a\.example\.com does not match .* b\.example\.com/,
    );
    assert.equal(existsSync(join(dir, 'data', 'tfe-env', 'certs')), false);
  });

  it('proceeds to issuance when the hostname matches the current environment', async () => {
    writeEnvState('a.example.com');
    await assert.rejects(renewTfeEnvCert(silentLogger, writeConfig('a.example.com')), /interactive terminal/);
  });

  it('proceeds to issuance when the hostname differs only in case', async () => {
    writeEnvState('TFE.Example.com');
    await assert.rejects(renewTfeEnvCert(silentLogger, writeConfig('tfe.example.com')), /interactive terminal/);
  });

  it('proceeds to issuance for a new hostname when the environment is stopped', async () => {
    writeEnvState('b.example.com', 'stopped');
    await assert.rejects(renewTfeEnvCert(silentLogger, writeConfig('a.example.com')), /interactive terminal/);
  });

  it('proceeds to issuance when the environment was destroyed', async () => {
    writeEnvState('b.example.com', 'destroyed');
    await assert.rejects(renewTfeEnvCert(silentLogger, writeConfig('a.example.com')), /interactive terminal/);
  });
});
