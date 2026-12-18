import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { createServerContext } from '../../src/mcp/context.js';
import { redactConfig, registerEnvTools } from '../../src/mcp/tools/env.js';
import type { Logger } from '../../src/util/logger.js';
import { ENV_OVERRIDE_VARS, isolateEnv } from '../helpers/env.js';
import { testConfig, writeConfig } from '../helpers/config.js';

const silentLogger: Logger = { info() { }, debug() { }, warn() { }, error() { } } as unknown as Logger;

type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<{ content: { text: string }[] }>;

function registerHandlers(configPath?: string): Map<string, Handler> {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => handlers.set(name, handler),
  } as unknown as McpServer;
  const ctx = createServerContext(silentLogger, { allowDestructive: false, allowSecrets: false, configPath });
  registerEnvTools(server, ctx);
  return handlers;
}

async function configHostname(handlers: Map<string, Handler>, args: Record<string, unknown> = {}): Promise<string> {
  const result = await handlers.get('tfe_env_config')!(args);
  return JSON.parse(result.content[0]!.text).hostname;
}

describe('registerEnvTools config path', () => {
  let dir: string;
  let restoreEnv: () => void;

  beforeEach(() => {
    restoreEnv = isolateEnv([...ENV_OVERRIDE_VARS, 'XDG_CONFIG_HOME']);
    dir = mkdtempSync(join(tmpdir(), 'tfe-env-mcp-test-'));
    process.env.XDG_CONFIG_HOME = dir;
    mkdirSync(join(dir, 'tfe-env'));
    writeConfig(join(dir, 'tfe-env'), testConfig('default.example.com'));
    writeConfig(dir, testConfig('startup.example.com'), 'startup.json');
    writeConfig(dir, testConfig('call.example.com'), 'call.json');
  });

  afterEach(() => {
    restoreEnv();
    rmSync(dir, { recursive: true, force: true });
  });

  it('uses the default config when no path is given', async () => {
    assert.equal(await configHostname(registerHandlers()), 'default.example.com');
  });

  it('falls back to the launch-time --config path', async () => {
    assert.equal(await configHostname(registerHandlers(join(dir, 'startup.json'))), 'startup.example.com');
  });

  it('prefers the per-call config over the launch-time path', async () => {
    const handlers = registerHandlers(join(dir, 'startup.json'));
    assert.equal(await configHostname(handlers, { config: join(dir, 'call.json') }), 'call.example.com');
  });
});

describe("redactConfig", () => {
  it('redacts sensitive fields', () => {
    const config = redactConfig({
      image: "test-image",
      hostname: "test-hostname",
      licenseKey: "test-license-key",
      encryptionPassword: "test-encryption-password",
      iactToken: "test-iact-token",
      capacityConcurrency: 1,
      capacityMemory: 1,
      tfeRunPipelineImage: "test-tfe-run-pipeline-image",
      metricsEnable: false,
      metricsHttpPort: 9090,
      metricsHttpsPort: 9091,
      extraEnv: {
        TFE_ATLAS_YJIT_ENABLED: "true",
        TFE_DATABASE_PASSWORD: "db-secret-password",
      },
      tls: {
        certFile: "test-cert",
        keyFile: "test-key",
        caBundle: "test-ca"
      },
      acme: {
        challenge: 'dns-01',
        dnsProvider: 'route53',
        dnsProviderConfig: {
          region: 'us-east-1',
          hostedZoneId: 'test-hosted-zone-id'
        },
        enabled: true,
        email: 'test@example.com',
        staging: true
      }
    });

    assert.equal(config.image, "test-image");
    assert.equal(config.hostname, "test-hostname");
    assert.equal(config.licenseKey, '[REDACTED]');
    assert.equal(config.encryptionPassword, '[REDACTED]');
    assert.equal(config.iactToken, '[REDACTED]');
    assert.equal(config.capacityConcurrency, 1);
    assert.equal(config.capacityMemory, 1);
    assert.equal(config.tfeRunPipelineImage, 'test-tfe-run-pipeline-image');
    assert.deepEqual(config.extraEnv, {
      TFE_ATLAS_YJIT_ENABLED: '[REDACTED]',
      TFE_DATABASE_PASSWORD: '[REDACTED]',
    });
    assert.equal(config.acme?.challenge, 'dns-01');
    assert.equal(config.acme?.dnsProvider, 'route53');
    assert.equal(config.acme?.dnsProviderConfig?.region, '[REDACTED]');
    assert.equal(config.acme?.dnsProviderConfig?.hostedZoneId, '[REDACTED]');
    assert.equal(config.acme?.enabled, true);
    assert.equal(config.acme?.email, 'test@example.com');
    assert.equal(config.acme?.staging, true);
  });
});
