import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * - `stdio`: one client over stdin/stdout.
 * - `streamable-http`: the MCP Streamable HTTP transport, served on `/mcp`.
 */
export const TRANSPORT_TYPES = ['stdio', 'streamable-http'] as const;
export type TransportType = (typeof TRANSPORT_TYPES)[number];

export const DEFAULT_TRANSPORT: TransportType = 'stdio';
export const DEFAULT_HTTP_HOST = '127.0.0.1';
export const DEFAULT_HTTP_PORT = 3000;

export interface HttpTransportOptions {
  /** Interface to bind. Defaults to loopback; a non-loopback host requires `authToken`. */
  host: string;
  port: number;
  /** Bearer token required on every request except `/healthz`. */
  authToken?: string;
  /** Close sessions with no open requests for this long. Default 30 minutes. */
  sessionIdleTimeoutMs?: number;
}

export type TransportOptions =
  | { type: 'stdio' }
  | ({ type: 'streamable-http' } & HttpTransportOptions);

/**
 * A way of exposing the MCP server to clients.
 *
 * `start` receives a factory rather than a server because transports differ in how many
 * clients they serve: stdio has exactly one, while streamable-http has one per session
 * and an `McpServer` can only be connected to a single transport at a time.
 */
export interface TransportHandler {
  readonly type: TransportType;
  /** Begin serving. Resolves once the transport is ready to accept clients. */
  start(createServer: () => McpServer): Promise<void>;
  /** Disconnect all clients and release resources. Safe to call more than once. */
  close(): Promise<void>;
}
