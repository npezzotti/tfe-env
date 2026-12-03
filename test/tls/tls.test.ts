import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configSchema, TfeEnvConfig } from '../../src/config/schema.js';
import { assertCertIssuancePossible, certsNeedIssuance, ensureCerts } from '../../src/tls/tls.js';
import type { Logger } from '../../src/util/logger.js';

function makeConfig(overrides: Record<string, unknown> = {}): TfeEnvConfig {
  return configSchema.parse({
    image: 'tfe:latest',
    hostname: 'tfe.example.com',
    licenseKey: 'license',
    encryptionPassword: 'password',
    ...overrides,
  });
}

const manualDnsAcme = {
  enabled: true,
  challenge: 'dns-01',
  dnsProvider: 'manual',
  email: 'ops@example.com',
  staging: true,
};

describe('certsNeedIssuance', () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), 'tfe-env-tls-'));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  function writeCertFiles(hostname: string, files = ['cert.pem', 'key.pem', 'bundle.pem']) {
    const certsDir = join(workDir, 'certs');
    mkdirSync(certsDir, { recursive: true });
    writeFileSync(join(certsDir, 'hostname'), hostname);
    for (const f of files) writeFileSync(join(certsDir, f), 'pem');
  }

  it('is true when no certs exist', () => {
    assert.equal(certsNeedIssuance(makeConfig(), workDir), true);
  });

  it('is false when certs exist for the configured hostname', () => {
    writeCertFiles('tfe.example.com');
    assert.equal(certsNeedIssuance(makeConfig(), workDir), false);
  });

  it('is true when the hostname has changed', () => {
    writeCertFiles('old.example.com');
    assert.equal(certsNeedIssuance(makeConfig(), workDir), true);
  });

  it('is false when the saved hostname differs only in case', () => {
    writeCertFiles('TFE.Example.com');
    assert.equal(certsNeedIssuance(makeConfig(), workDir), false);
  });

  it('ensureCerts reuses certs whose saved hostname differs only in case', async () => {
    writeCertFiles('TFE.Example.com');
    const logger = { info() {}, debug() {}, warn() {}, error() {} } as unknown as Logger;
    await ensureCerts(makeConfig(), workDir, logger);
    assert.equal(readFileSync(join(workDir, 'certs', 'cert.pem'), 'utf-8'), 'pem');
    assert.equal(readFileSync(join(workDir, 'certs', 'hostname'), 'utf-8'), 'TFE.Example.com');
  });

  it('is true when a cert file is missing', () => {
    writeCertFiles('tfe.example.com', ['cert.pem', 'key.pem']);
    assert.equal(certsNeedIssuance(makeConfig(), workDir), true);
  });
});

describe('assertCertIssuancePossible', () => {
  it('does not throw for self-signed certs', () => {
    assert.doesNotThrow(() => assertCertIssuancePossible(makeConfig()));
  });

  it('does not throw for http-01', () => {
    const acme = { enabled: true, challenge: 'http-01', email: 'ops@example.com', staging: true };
    assert.doesNotThrow(() => assertCertIssuancePossible(makeConfig({ acme })));
  });

  it('throws for the manual DNS provider without an interactive terminal', () => {
    const tty = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
    process.stdin.isTTY = false;
    process.stdout.isTTY = false;
    try {
      assert.throws(
        () => assertCertIssuancePossible(makeConfig({ acme: manualDnsAcme })),
        /requires an interactive terminal/,
      );
    } finally {
      process.stdin.isTTY = tty.stdin;
      process.stdout.isTTY = tty.stdout;
    }
  });
});
