import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import forge from 'node-forge';

import pkg from '../../package.json' with { type: 'json' };
import { tfeEnvInfo } from '../../src/lifecycle/info.js';
import { writeConfig } from '../helpers/config.js';
import { stubDockerPing, stubDockerVersion } from '../helpers/docker.js';
import { ENV_OVERRIDE_VARS, XDG_VARS, isolateEnv } from '../helpers/env.js';

function writeSelfSignedCert(certsDir: string, notAfter: Date): void {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = notAfter;
  const attrs = [{ name: 'commonName', value: 'tfe.example.com' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey);

  mkdirSync(certsDir, { recursive: true });
  writeFileSync(join(certsDir, 'cert.pem'), forge.pki.certificateToPem(cert));
}

describe('tfeEnvInfo', () => {
  let dir: string;
  let restoreEnv: () => void;

  beforeEach(() => {
    restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, ...XDG_VARS]);
    dir = mkdtempSync(join(tmpdir(), 'tfe-env-info-test-'));
    process.env.XDG_DATA_HOME = join(dir, 'data');
    stubDockerPing();
    stubDockerVersion({ Version: '27.1.0', ApiVersion: '1.46' });
  });

  afterEach(() => {
    mock.restoreAll();
    restoreEnv();
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns versions, configuration, and data paths with no warnings', async () => {
    const configFile = writeConfig(dir);
    const workDir = join(dir, 'data', 'tfe-env');

    const info = await tfeEnvInfo(configFile);

    assert.deepEqual(info.versions, {
      tfeEnvCliVersion: pkg.version,
      image: 'hashicorp/terraform-enterprise:latest',
      dockerVersion: '27.1.0',
      dockerApiVersion: '1.46',
      nodeVersion: process.version,
    });
    assert.deepEqual(info.configuration, {
      configFile,
      configSource: 'default',
      hostname: 'tfe.example.com',
      overrides: '',
    });
    assert.deepEqual(info.data, {
      WorkingDirectory: workDir,
      CertsDirectory: `${workDir}/certs`,
      DataDirectory: `${workDir}/data`,
      LogsDirectory: `${workDir}/logs`,
    });
    assert.equal(info.warnings, undefined);
  });

  it('reports XDG_CONFIG_HOME and active environment overrides', async () => {
    const configFile = writeConfig(dir);
    process.env.XDG_CONFIG_HOME = join(dir, 'config');
    process.env.TFE_ENV_HOSTNAME = 'override.example.com';

    const info = await tfeEnvInfo(configFile);

    assert.equal(info.configuration.configSource, join(dir, 'config'));
    assert.equal(info.configuration.hostname, 'override.example.com');
    assert.equal(info.configuration.overrides, 'TFE_ENV_HOSTNAME');
    assert.equal(info.warnings, undefined);
  });

  it('collects warnings when config fails to load and Docker is unavailable', async () => {
    mock.restoreAll();
    stubDockerPing(new Error('connect ENOENT'));
    stubDockerVersion(undefined, new Error('socket hang up'));

    const info = await tfeEnvInfo(join(dir, 'missing.json'));

    assert.equal(info.versions.image, '');
    assert.equal(info.versions.dockerVersion, '');
    assert.equal(info.versions.dockerApiVersion, '');
    assert.equal(info.configuration.hostname, '');
    assert.equal(info.warnings?.length, 3);
    assert.match(info.warnings[0] ?? '', /Failed to load config:/);
    assert.match(info.warnings[1] ?? '', /Docker does not appear to be running/);
    assert.match(info.warnings[2] ?? '', /Failed to get Docker version info:/);
  });

  it('includes self-signed cert expiry in CertsDirectory and warns when expiring soon', async () => {
    const configFile = writeConfig(dir);
    const certsDir = join(dir, 'data', 'tfe-env', 'certs');
    const expiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
    writeSelfSignedCert(certsDir, expiry);

    const info = await tfeEnvInfo(configFile);

    const expectedDate = expiry.toLocaleDateString();
    assert.equal(info.data.CertsDirectory, `${certsDir} (self-signed, expires ${expectedDate})`);
    assert.deepEqual(info.warnings, [`Self-signed certificate is expiring soon: ${expectedDate}`]);
  });
});
