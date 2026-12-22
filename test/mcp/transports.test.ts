import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { LoggingMessageNotificationSchema } from '@modelcontextprotocol/sdk/types.js';

import { createTransportHandler } from '../../src/mcp/transports/index.js';
import { StdioTransportHandler } from '../../src/mcp/transports/stdio.js';
import { StreamableHttpTransportHandler } from '../../src/mcp/transports/streamableHttp.js';
import type { TransportHandler } from '../../src/mcp/transports/types.js';
import { freePort } from '../helpers/net.js';
import { silentLogger } from '../helpers/logger.js';

const createServer = () => {
  const server = new McpServer({ name: 'test', version: '0.0.0' }, { capabilities: { logging: {} } });
  server.registerTool('ping', { description: 'ping' }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
  // Emits a notification, waits, then returns, so the reply must be streamed rather than buffered.
  server.registerTool('stream', { description: 'streams' }, async (extra) => {
    await extra.sendNotification({ method: 'notifications/message', params: { level: 'info', data: 'step-1' } });
    await new Promise((r) => setTimeout(r, 150));
    return { content: [{ type: 'text', text: 'done' }] };
  });
  server.registerTool('slow', { description: 'slow' }, async () => {
    await new Promise((r) => setTimeout(r, 400));
    return { content: [{ type: 'text', text: 'slow-done' }] };
  });
  return server;
};

const PONG = [{ type: 'text', text: 'pong' }];
const INIT_BODY = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'raw', version: '0' } },
};
const MCP_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

describe('createTransportHandler', () => {
  it('returns the handler matching the requested type', () => {
    const http = { host: '127.0.0.1', port: 1 };
    assert.ok(createTransportHandler({ type: 'stdio' }, silentLogger) instanceof StdioTransportHandler);
    assert.ok(createTransportHandler({ type: 'streamable-http', ...http }, silentLogger) instanceof StreamableHttpTransportHandler);
  });
});

describe('HTTP transport safety', () => {
  const type = 'streamable-http';

  it('rejects a non-loopback host without an auth token', () => {
    assert.throws(() => createTransportHandler({ type, host: '0.0.0.0', port: 1 }, silentLogger), /auth token/);
    assert.doesNotThrow(() => createTransportHandler({ type, host: '0.0.0.0', port: 1, authToken: 't' }, silentLogger));
  });

  it('close() stops listening and is idempotent', async () => {
    const port = await freePort();
    const handler = createTransportHandler({ type, host: '127.0.0.1', port }, silentLogger);
    await handler.start(createServer);
    assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
    await handler.close();
    await handler.close();
    await assert.rejects(fetch(`http://127.0.0.1:${port}/healthz`));
  });
});

describe('StreamableHttpTransportHandler', () => {
  async function startHandler(opts: { authToken?: string; sessionIdleTimeoutMs?: number } = {}) {
    const port = await freePort();
    const handler: TransportHandler = new StreamableHttpTransportHandler({ host: '127.0.0.1', port, ...opts }, silentLogger);
    await handler.start(createServer);
    cleanup.push(() => handler.close());
    return { port, base: `http://127.0.0.1:${port}`, url: new URL(`http://127.0.0.1:${port}/mcp`), handler };
  }

  async function connect(url: URL, token?: string) {
    const client = new Client({ name: 'c', version: '0.0.0' });
    const transport = new StreamableHTTPClientTransport(url, token
      ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } }
      : undefined);
    await client.connect(transport);
    cleanup.push(() => client.close());
    return { client, transport };
  }

  async function rawInitialize(base: string, headers: Record<string, string> = {}) {
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...MCP_HEADERS, ...headers }, body: JSON.stringify(INIT_BODY) });
    await res.body?.cancel();
    return res;
  }

  it('serves tool calls to a connected client', async () => {
    const { url } = await startHandler();
    const { client, transport } = await connect(url);
    assert.ok(transport.sessionId, 'server should assign a session id');
    const result = await client.callTool({ name: 'ping' });
    assert.deepEqual(result.content, PONG);
  });

  it('serves multiple concurrent clients with isolated sessions', async () => {
    const { url } = await startHandler();
    const [a, b] = await Promise.all([connect(url), connect(url)]);
    assert.notEqual(a.transport.sessionId, b.transport.sessionId);
    const results = await Promise.all([a.client, b.client].map((c) => c.callTool({ name: 'ping' })));
    for (const r of results) assert.deepEqual(r.content, PONG);
  });

  it('streams notifications before the final result of a tool call', async () => {
    const { url } = await startHandler();
    const { client } = await connect(url);
    const received: { at: number; data: unknown }[] = [];
    client.setNotificationHandler(LoggingMessageNotificationSchema, (n) => {
      received.push({ at: Date.now(), data: n.params.data });
    });

    const result = await client.callTool({ name: 'stream' });
    const finished = Date.now();
    assert.deepEqual(result.content, [{ type: 'text', text: 'done' }]);
    assert.equal(received.length, 1);
    assert.equal(received[0]!.data, 'step-1');
    // The tool waits 150ms after notifying; a buffered reply would deliver both together.
    assert.ok(finished - received[0]!.at >= 100, `notification arrived ${finished - received[0]!.at}ms before the result`);
  });

  it('answers a POST with an event stream carrying chunks incrementally', async () => {
    const { base } = await startHandler();
    const init = await rawInitialize(base);
    const sessionId = init.headers.get('mcp-session-id')!;
    const headers = { ...MCP_HEADERS, 'mcp-session-id': sessionId, 'mcp-protocol-version': '2025-03-26' };

    await fetch(`${base}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const res = await fetch(`${base}/mcp`, {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'stream', arguments: {} } }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const chunks: { at: number; text: string }[] = [];
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      chunks.push({ at: Date.now(), text: decoder.decode(r.value) });
      if (chunks.map((c) => c.text).join('').includes('"id":2')) break;
    }
    await reader.cancel();

    const notifyIdx = chunks.findIndex((c) => c.text.includes('step-1'));
    const resultIdx = chunks.findIndex((c) => c.text.includes('"id":2'));
    assert.ok(notifyIdx >= 0 && resultIdx > notifyIdx, 'notification and result must arrive in separate, ordered chunks');
    assert.ok(chunks[resultIdx]!.at - chunks[notifyIdx]!.at >= 100);
  });

  it('keeps a long-running request alive and still delivers the result', async () => {
    const { url } = await startHandler({ sessionIdleTimeoutMs: 100 });
    const { client } = await connect(url);
    // The tool outlives the idle timeout; in-flight requests must not count as idle.
    const result = await client.callTool({ name: 'slow' });
    assert.deepEqual(result.content, [{ type: 'text', text: 'slow-done' }]);
  });

  it('terminates the session on client close (DELETE) and then rejects its id', async () => {
    const { base, url } = await startHandler();
    const { client, transport } = await connect(url);
    const sessionId = transport.sessionId!;
    await transport.terminateSession();
    await client.close();

    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...MCP_HEADERS, 'mcp-session-id': sessionId }, body: '{}' });
    assert.equal(res.status, 404);
  });

  it('reaps idle sessions', async () => {
    const { base } = await startHandler({ sessionIdleTimeoutMs: 50 });
    const sessionId = (await rawInitialize(base)).headers.get('mcp-session-id')!;
    await new Promise((r) => setTimeout(r, 300));
    const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...MCP_HEADERS, 'mcp-session-id': sessionId }, body: '{}' });
    assert.equal(res.status, 404);
  });

  it('rejects malformed requests with the right status', async () => {
    const { base } = await startHandler();
    const post = (headers: Record<string, string>, body: string) => fetch(`${base}/mcp`, { method: 'POST', headers, body });

    assert.equal((await fetch(`${base}/mcp`)).status, 400, 'GET without a session');
    assert.equal((await post(MCP_HEADERS, 'not json')).status, 400, 'invalid JSON');
    assert.equal((await post(MCP_HEADERS, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))).status, 400, 'non-initialize without a session');
    assert.equal((await post({ ...MCP_HEADERS, 'mcp-session-id': 'nope' }, '{}')).status, 404, 'unknown session');
    assert.equal((await fetch(`${base}/mcp`, { method: 'PUT' })).status, 405);
    assert.equal((await fetch(`${base}/other`)).status, 404);
    assert.equal((await post({ ...MCP_HEADERS, Accept: 'application/json' }, JSON.stringify(INIT_BODY))).status, 406, 'must accept event streams');
  });

  it('rejects an oversized body', async () => {
    const { base } = await startHandler();
    const big = JSON.stringify({ pad: 'x'.repeat(4 * 1024 * 1024 + 1) });
    assert.equal((await fetch(`${base}/mcp`, { method: 'POST', headers: MCP_HEADERS, body: big })).status, 413);
  });

  it('requires the bearer token on /mcp but not /healthz', async () => {
    const { base, url } = await startHandler({ authToken: 'secret' });

    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    const unauth = await rawInitialize(base);
    assert.equal(unauth.status, 401);
    assert.equal(unauth.headers.get('www-authenticate'), 'Bearer');
    assert.equal((await rawInitialize(base, { Authorization: 'Bearer nope' })).status, 401);

    const { client } = await connect(url, 'secret');
    assert.deepEqual((await client.callTool({ name: 'ping' })).content, PONG);
  });

  it('closes open client sessions on close() without hanging', async () => {
    const { url, handler } = await startHandler();
    await connect(url);

    await Promise.race([
      handler.close(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('close() hung')), 3000)),
    ]);
    await assert.rejects(fetch(url, { method: 'POST', headers: MCP_HEADERS, body: JSON.stringify(INIT_BODY) }));
  });
});
