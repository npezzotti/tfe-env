import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

import type { Logger } from "../../util/logger.js";
import type { HttpTransportOptions, TransportHandler } from "./types.js";

const MCP_PATH = '/mcp';
export const HEALTH_PATH = '/healthz';

const DEFAULT_SESSION_IDLE_TIMEOUT_MS = 30 * 60_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

interface Session {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastActivity: number;
  /** POSTs still awaiting a response. Long-lived GET streams do not count as activity. */
  inflight: number;
}

class BodyTooLargeError extends Error { }

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Constant-time bearer token check. Hashing first makes both buffers the same length. */
function isAuthorized(req: IncomingMessage, token: string): boolean {
  const match = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '');
  return match !== null && timingSafeEqual(digest(match[1]!), digest(token));
}

function reply(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers }).end(body);
}

function jsonRpcError(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf-8'));
}

/**
 * Streamable HTTP transport (MCP spec 2025-03-26 and later) on a single `/mcp` endpoint:
 * - `POST /mcp` carries client requests; the reply is a JSON body or an event stream, chosen by the SDK.
 * - `GET /mcp` opens an optional server-to-client stream.
 * - `DELETE /mcp` ends the session.
 *
 * Sessions are stateful: `initialize` creates one (with its own `McpServer`) and returns an
 * `Mcp-Session-Id` header that the client echoes on later requests. Idle sessions are reaped.
 * `GET /healthz` is always unauthenticated; everything else requires the bearer token when one is set.
 */
export class StreamableHttpTransportHandler implements TransportHandler {
  readonly type = 'streamable-http';
  private http?: Server;
  private readonly sessions = new Map<string, Session>();
  private reaper?: NodeJS.Timeout;

  constructor(
    private readonly opts: HttpTransportOptions,
    private readonly logger: Logger,
  ) {
    // The tools can stop the environment and expose secrets, so never serve them to the network unauthenticated.
    if (!opts.authToken && !LOOPBACK_HOSTS.has(opts.host)) {
      throw new Error(
        `Refusing to listen on non-loopback host "${opts.host}" without an auth token. ` +
        'Set TFE_ENV_MCP_TOKEN or bind to 127.0.0.1.',
      );
    }
  }

  private get idleTimeoutMs(): number {
    return this.opts.sessionIdleTimeoutMs ?? DEFAULT_SESSION_IDLE_TIMEOUT_MS;
  }

  async start(createServer: () => McpServer): Promise<void> {
    const http = createHttpServer((req, res) => {
      this.route(req, res, createServer).catch((e: unknown) => {
        this.logger.error(`request failed: ${e instanceof Error ? e.stack : String(e)}`);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    this.http = http;

    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(this.opts.port, this.opts.host, () => {
        http.off('error', reject);
        resolve();
      });
    });

    this.reaper = setInterval(() => this.reapIdle(), Math.max(10, Math.min(60_000, this.idleTimeoutMs / 2)));
    this.reaper.unref();

    this.logger.info(
      `MCP streamable-http server listening on http://${this.opts.host}:${this.opts.port}${MCP_PATH}` +
      (this.opts.authToken ? ' (bearer auth enabled)' : ' (no auth)'),
    );
  }

  async close(): Promise<void> {
    const http = this.http;
    this.http = undefined;
    clearInterval(this.reaper);
    this.reaper = undefined;
    await Promise.all([...this.sessions.values()].map((s) => s.transport.close()));
    if (!http) return;
    await new Promise<void>((resolve) => {
      http.close(() => resolve());
      http.closeAllConnections();
    });
  }

  private async route(req: IncomingMessage, res: ServerResponse, createServer: () => McpServer): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === HEALTH_PATH) {
      return reply(res, 200, 'ok');
    }

    if (this.opts.authToken && !isAuthorized(req, this.opts.authToken)) {
      return reply(res, 401, 'Unauthorized', { 'WWW-Authenticate': 'Bearer' });
    }

    if (url.pathname !== MCP_PATH) return reply(res, 404, 'Not found');
    if (req.method !== 'POST' && req.method !== 'GET' && req.method !== 'DELETE') {
      return reply(res, 405, 'Method not allowed', { Allow: 'GET, POST, DELETE' });
    }

    const header = req.headers['mcp-session-id'];
    const sessionId = Array.isArray(header) ? header[0] : header;

    if (sessionId) {
      const session = this.sessions.get(sessionId);
      if (!session) return jsonRpcError(res, 404, 'Session not found');
      return this.dispatch(session, req, res);
    }

    // Without a session id the only valid request is a POST carrying `initialize`.
    if (req.method !== 'POST') return jsonRpcError(res, 400, 'Bad Request: Mcp-Session-Id header is required');
    return this.initialize(req, res, createServer);
  }

  private async dispatch(session: Session, req: IncomingMessage, res: ServerResponse): Promise<void> {
    session.lastActivity = Date.now();
    if (req.method !== 'POST') return session.transport.handleRequest(req, res);

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (e) {
      return e instanceof BodyTooLargeError
        ? jsonRpcError(res, 413, 'Payload too large')
        : jsonRpcError(res, 400, 'Parse error');
    }

    session.inflight++;
    res.once('close', () => {
      session.inflight--;
      session.lastActivity = Date.now();
    });
    return session.transport.handleRequest(req, res, body);
  }

  private async initialize(req: IncomingMessage, res: ServerResponse, createServer: () => McpServer): Promise<void> {
    let body: unknown;
    try {
      body = await readJson(req);
    } catch (e) {
      return e instanceof BodyTooLargeError
        ? jsonRpcError(res, 413, 'Payload too large')
        : jsonRpcError(res, 400, 'Parse error');
    }
    if (!isInitializeRequest(body)) {
      return jsonRpcError(res, 400, 'Bad Request: No valid session ID provided');
    }

    const server = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      onsessioninitialized: (id) => {
        this.sessions.set(id, { transport, server, lastActivity: Date.now(), inflight: 0 });
        this.logger.info(`MCP session opened: ${id}`);
      },
    });
    // Set before connect(): the server chains its own cleanup onto whatever handler is present.
    transport.onclose = () => {
      const id = transport.sessionId;
      if (id && this.sessions.delete(id)) this.logger.info(`MCP session closed: ${id}`);
    };

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      await transport.close();
      throw e;
    }
    // The SDK rejected the request without creating a session; don't leak the server.
    if (!transport.sessionId) await transport.close();
  }

  private reapIdle(): void {
    const cutoff = Date.now() - this.idleTimeoutMs;
    for (const [id, s] of this.sessions) {
      if (s.inflight === 0 && s.lastActivity < cutoff) {
        this.logger.info(`MCP session idle, closing: ${id}`);
        void s.transport.close();
      }
    }
  }
}
