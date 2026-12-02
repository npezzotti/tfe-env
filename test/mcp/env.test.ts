import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { createServerContext } from '../../src/mcp/context.js';
import { registerEnvTools } from '../../src/mcp/tools/env.js';
import type { Logger } from '../../src/util/logger.js';

const ENV_KEYS = [
  'TFE_ENV_IMAGE',
  'TFE_ENV_HOSTNAME',
  'TFE_ENV_LICENSE',
  'TFE_ENV_ENCRYPTION_PASSWORD',
  'TFE_ENV_CAPACITY_CONCURRENCY',
  'TFE_ENV_CAPACITY_MEMORY',
  'XDG_CONFIG_HOME',
] as const;

const silentLogger: Logger = { info() {}, debug() {}, warn() {}, error() {} } as unknown as Logger;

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

function writeConfig(path: string, hostname: string): void {
  writeFileSync(path, JSON.stringify({
    image: 'hashicorp/terraform-enterprise:latest',
    hostname,
    licenseKey: 'license',
    encryptionPassword: 'secret',
  }));
}

async function configHostname(handlers: Map<string, Handler>, args: Record<string, unknown> = {}): Promise<string> {
  const result = await handlers.get('tfe_env_config')!(args);
  return JSON.parse(result.content[0]!.text).hostname;
}

describe('registerEnvTools config path', () => {
  let dir: string;
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
    dir = mkdtempSync(join(tmpdir(), 'tfe-env-mcp-test-'));
    process.env.XDG_CONFIG_HOME = dir;
    mkdirSync(join(dir, 'tfe-env'));
    writeConfig(join(dir, 'tfe-env', 'config.json'), 'default.example.com');
    writeConfig(join(dir, 'startup.json'), 'startup.example.com');
    writeConfig(join(dir, 'call.json'), 'call.example.com');
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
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
