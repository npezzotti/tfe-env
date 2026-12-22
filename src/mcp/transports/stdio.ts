import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import type { TransportHandler } from "./types.js";

/** Serves a single client over this process's stdin/stdout. */
export class StdioTransportHandler implements TransportHandler {
  readonly type = 'stdio';
  private server?: McpServer;

  async start(createServer: () => McpServer): Promise<void> {
    this.server = createServer();
    await this.server.connect(new StdioServerTransport());
  }

  async close(): Promise<void> {
    await this.server?.close();
    this.server = undefined;
  }
}
