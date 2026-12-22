import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { createStderrLogger } from "../util/logger.js";
import { registerAppTools } from "./tools/app.js";
import { createServerContext } from "./context.js";
import { registerEnvTools } from "./tools/env.js";
import { registerLogsTools } from "./tools/logs.js";
import { createTransportHandler, type TransportOptions } from "./transports/index.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

export async function serveMcp(
  version: string,
  allow_destructive: boolean = false,
  allow_secrets: boolean = false,
  configPath?: string,
  transport: TransportOptions = { type: 'stdio' },
): Promise<void> {
  const logger = createStderrLogger();
  const ctx = createServerContext(logger, {
    allowDestructive: allow_destructive,
    allowSecrets: allow_secrets,
    configPath,
  });

  // One server per client connection: an McpServer can only be attached to one transport.
  const createServer = (): McpServer => {
    const server = new McpServer({ name: 'tfe-env', version });
    registerEnvTools(server, ctx);
    registerAppTools(server, ctx);
    registerLogsTools(server, ctx);
    return server;
  };

  const handler = createTransportHandler(transport, logger);
  await handler.start(createServer);

  // stdio ends when the client closes stdin; a network listener needs an explicit stop signal (e.g. systemd).
  if (transport.type !== 'stdio') {
    let stopping = false;
    const shutdown = (signal: NodeJS.Signals) => {
      if (stopping) return;
      stopping = true;
      logger.info(`received ${signal}, shutting down`);
      // Bounded, so a stuck client can't hold the process past systemd's TimeoutStopSec.
      const force = setTimeout(() => {
        logger.error('shutdown timed out, forcing exit');
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);
      force.unref();
      handler.close().then(
        () => process.exit(0),
        (e: unknown) => {
          logger.error(`shutdown failed: ${e instanceof Error ? e.stack : String(e)}`);
          process.exit(1);
        },
      );
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }
};
