import { Option, type Command } from 'commander';
import { serveMcp } from '../mcp/server.js';
import {
  DEFAULT_HTTP_HOST,
  DEFAULT_HTTP_PORT,
  DEFAULT_TRANSPORT,
  TRANSPORT_TYPES,
  type TransportOptions,
  type TransportType,
} from '../mcp/transports/index.js';

import pkg from '../../package.json' with {type: 'json'};
import { GlobalOptions } from './types.js';

// Commander exposes `--kebab-case` flags as camelCase properties.
interface McpOptions extends GlobalOptions {
  allowDestructive: boolean;
  allowSecrets: boolean;
  transport: TransportType;
  host: string;
  port: number;
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port "${value}": expected an integer between 1 and 65535.`);
  }
  return port;
}

export function registerMcpCommand(program: Command): void {
  program
    .command('mcp')
    .description('Run as an MCP server over stdio (default) or Streamable HTTP.')
    .option('--allow-destructive', 'Allow destructive operations.', false)
    .option('--allow-secrets', 'Allow tools to return unredacted secret values.', false)
    .addOption(
      new Option('--transport <type>', 'Specify the transport protocol for MCP server communication.')
        .choices(TRANSPORT_TYPES)
        .default(DEFAULT_TRANSPORT)
    )
    .addOption(
      new Option('--host <host>', 'Interface to bind (streamable-http only).')
        .default(DEFAULT_HTTP_HOST)
        .env('TFE_ENV_MCP_HOST')
    )
    .addOption(
      new Option('--port <port>', 'Port to listen on (streamable-http only).')
        .argParser(parsePort)
        .default(DEFAULT_HTTP_PORT)
        .env('TFE_ENV_MCP_PORT')
    )
    .action(async function (this: Command) {
      const opts = this.optsWithGlobals<McpOptions>();

      // The bearer token is read from the environment only, so it never appears in `ps` output.
      const transport: TransportOptions = opts.transport === 'stdio'
        ? { type: 'stdio' }
        : { type: opts.transport, host: opts.host, port: opts.port, authToken: process.env.TFE_ENV_MCP_TOKEN || undefined };

      await serveMcp(pkg.version, opts.allowDestructive, opts.allowSecrets, opts.config, transport);
    });
}
