import { Authorization } from "acme-client";
import { Challenge } from "acme-client/types/rfc8555.js";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { createServer } from "node:net";
import { ChallengeHandler, createChallengeHandler, createDns01Handler, createHttp01Handler } from "../../src/acme/challenges.js";
import { AcmeConfig } from "../../src/config/schema.js";
import { freePort } from "../helpers/net.js";
import assert from "assert";

const authz = { identifier: { type: 'dns', value: 'example.com' } } as unknown as Authorization;

function dnsChallenge(url = 'https://acme.test/chal/1') {
    return { type: 'dns-01', url, token: 'tok', status: 'pending' } as unknown as Challenge;
}
function httpChallenge(token = 'tok-1') {
    return { type: 'http-01', url: 'https://acme.test/chal/x', token, status: 'pending' } as unknown as Challenge;
}

function fakeDnsProvider() {
    let seq = 0;
    return {
        createTxtRecord: mock.fn(async (_name: string, _value: string) => `handle-${++seq}`),
        deleteTxtRecord: mock.fn(async (_handle: string) => { }),
        waitForPropagation: mock.fn(async (_name: string, _value: string, _timeoutMs: number) => { }),
    };
}

function acmeConfig(overrides: Record<string, unknown> = {}): AcmeConfig {
    return {
        challenge: 'http-01',
        enabled: true,
        email: 'test@example.com',
        staging: true,
        ...overrides,
    } as AcmeConfig;
}

describe('createChallengeHandler', () => {
    it('returns dns-01 handler when challenge is dns-01', () => {
        const handler = createChallengeHandler(acmeConfig({
            challenge: 'dns-01',
            dnsProvider: 'route53',
            dnsProviderConfig: { region: 'us-east-1' },
        }));

        assert.ok(handler);
        assert.strictEqual(typeof handler.create, 'function');
        assert.strictEqual(typeof handler.remove, 'function');
    });

    it('returns http-01 handler when challenge is http-01', () => {
        const handler = createChallengeHandler(acmeConfig());

        assert.ok(handler);
        assert.strictEqual(typeof handler.create, 'function');
        assert.strictEqual(typeof handler.remove, 'function');
    });

    it('throws for the manual DNS provider without an interactive terminal', () => {
        const savedTty = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
        process.stdin.isTTY = false;
        process.stdout.isTTY = false;
        try {
            assert.throws(
                () => createChallengeHandler(acmeConfig({ challenge: 'dns-01', dnsProvider: 'manual' })),
                /interactive terminal/,
            );
        } finally {
            process.stdin.isTTY = savedTty.stdin;
            process.stdout.isTTY = savedTty.stdout;
        }
    });

    it('throws on unsupported challenge type', () => {
        assert.throws(
            () => createChallengeHandler(acmeConfig({ challenge: 'tls-alpn-01' })),
            /Unsupported challenge tls-alpn-01/,
        );
    });

    it('throws when the challenge is missing from the config', () => {
        assert.throws(
            () => createChallengeHandler({} as AcmeConfig),
            /Unsupported challenge undefined/,
        );
    });

    it('throws when the config is undefined', () => {
        assert.throws(
            () => createChallengeHandler(undefined as unknown as AcmeConfig),
            /Unsupported challenge undefined/,
        );
    });
});

describe('createDns01Handler', () => {
    const config = acmeConfig({
        challenge: 'dns-01',
        dnsProvider: 'route53',
        dnsProviderConfig: { region: 'us-east-1' },
    });
    let dns: ReturnType<typeof fakeDnsProvider>;
    let handler: ChallengeHandler;

    beforeEach(() => {
        dns = fakeDnsProvider();
        handler = createDns01Handler(config, dns);
    });

    it('rejects a non dns-01 challenge without calling the provider', async () => {
        await assert.rejects(
            handler.create(authz, httpChallenge(), 'key-auth-1'),
            /Expected dns-01, got http-01/,
        );
        assert.strictEqual(dns.createTxtRecord.mock.callCount(), 0);
        assert.strictEqual(dns.waitForPropagation.mock.callCount(), 0);
    });

    it('creates a TXT record for _acme-challenge.<identifier>', async () => {
        await handler.create(authz, dnsChallenge(), 'key-auth-1');

        assert.deepStrictEqual(
            dns.createTxtRecord.mock.calls[0]?.arguments,
            ['_acme-challenge.example.com', 'key-auth-1'],
        );
    });

    it('waits for propagation with a 5 minute timeout', async () => {
        await handler.create(authz, dnsChallenge(), 'key-auth-1');

        assert.deepStrictEqual(
            dns.waitForPropagation.mock.calls[0]?.arguments,
            ['_acme-challenge.example.com', 'key-auth-1', 300000],
        );
    });

    it('remove deletes the record using the stored handle', async () => {
        const ch = dnsChallenge();
        await handler.create(authz, ch, 'key-auth-1');
        await handler.remove(authz, ch, 'key-auth-1');

        assert.deepStrictEqual(dns.deleteTxtRecord.mock.calls[0]?.arguments, ['handle-1']);
    });

    it('remove is a no-op for an unknown challenge url', async () => {
        await handler.remove(authz, dnsChallenge('https://acme.test/chal/unknown'), 'key-auth-1');

        assert.strictEqual(dns.deleteTxtRecord.mock.callCount(), 0);
    });

    it('remove deletes each handle only once', async () => {
        const ch = dnsChallenge();
        await handler.create(authz, ch, 'key-auth-1');
        await handler.remove(authz, ch, 'key-auth-1');
        await handler.remove(authz, ch, 'key-auth-1');

        assert.strictEqual(dns.deleteTxtRecord.mock.callCount(), 1);
    });

    it('tracks handles per challenge url', async () => {
        const ch1 = dnsChallenge('https://acme.test/chal/1');
        const ch2 = dnsChallenge('https://acme.test/chal/2');
        await handler.create(authz, ch1, 'key-auth-1');
        await handler.create(authz, ch2, 'key-auth-1');

        await handler.remove(authz, ch2, 'key-auth-1');
        assert.deepStrictEqual(dns.deleteTxtRecord.mock.calls[0]?.arguments, ['handle-2']);
        await handler.remove(authz, ch1, 'key-auth-1');
        assert.deepStrictEqual(dns.deleteTxtRecord.mock.calls[1]?.arguments, ['handle-1']);
    });

    it('does not wait for propagation when record creation fails', async () => {
        dns.createTxtRecord.mock.mockImplementation(async () => {
            throw new Error('boom');
        });

        await assert.rejects(handler.create(authz, dnsChallenge(), 'key-auth-1'), /boom/);
        assert.strictEqual(dns.waitForPropagation.mock.callCount(), 0);
    });

    it('still deletes the record on remove after a propagation timeout', async () => {
        dns.waitForPropagation.mock.mockImplementation(async () => {
            throw new Error('timed out');
        });
        const ch = dnsChallenge();

        await assert.rejects(handler.create(authz, ch, 'key-auth-1'), /timed out/);
        await handler.remove(authz, ch, 'key-auth-1');
        assert.deepStrictEqual(dns.deleteTxtRecord.mock.calls[0]?.arguments, ['handle-1']);
    });
});

describe('createHttp01Handler', () => {
    let port: number;
    let handler: ChallengeHandler;
    const created: Challenge[] = [];

    beforeEach(async () => {
        port = await freePort();
        handler = createHttp01Handler(port);
    });

    afterEach(async () => {
        for (const ch of created.splice(0)) await handler.remove(authz, ch, '');
    });

    function tokenUrl(token: string) {
        return `http://127.0.0.1:${port}/.well-known/acme-challenge/${token}`;
    }

    async function add(challenge: Challenge, keyAuthorization = 'key-auth-1') {
        created.push(challenge);
        await handler.create(authz, challenge, keyAuthorization);
    }

    const connRefused = (err: unknown) =>
        (err as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED';

    it('rejects a non http-01 challenge without binding the port', async () => {
        await assert.rejects(
            handler.create(authz, dnsChallenge(), 'key-auth-1'),
            /Expected http-01, got dns-01/,
        );
        await assert.rejects(fetch(tokenUrl('anything')), connRefused);
    });

    it('serves the keyAuthorization at the challenge URL', async () => {
        await add(httpChallenge('tok-1'), 'key-auth-1');

        const res = await fetch(tokenUrl('tok-1'));
        assert.strictEqual(res.status, 200);
        assert.strictEqual(await res.text(), 'key-auth-1');
    });

    it('ignores the query string', async () => {
        await add(httpChallenge('tok-1'), 'key-auth-1');

        const res = await fetch(`${tokenUrl('tok-1')}?foo=bar`);
        assert.strictEqual(await res.text(), 'key-auth-1');
    });

    it('returns an empty body for an unknown token', async () => {
        await add(httpChallenge('tok-1'), 'key-auth-1');

        const res = await fetch(tokenUrl('tok-unknown'));
        assert.strictEqual(await res.text(), '');
    });

    it('returns an empty body for a path outside the challenge prefix', async () => {
        await add(httpChallenge('tok-1'), 'key-auth-1');

        const res = await fetch(`http://127.0.0.1:${port}/`);
        assert.strictEqual(await res.text(), '');
    });

    it('returns an empty body for non-GET requests', async () => {
        await add(httpChallenge('tok-1'), 'key-auth-1');

        const res = await fetch(tokenUrl('tok-1'), { method: 'POST' });
        assert.strictEqual(await res.text(), '');
    });

    it('serves multiple tokens on the same server without rebinding', async () => {
        await add(httpChallenge('tok-a'), 'key-auth-a');
        await add(httpChallenge('tok-b'), 'key-auth-b');

        assert.strictEqual(await (await fetch(tokenUrl('tok-a'))).text(), 'key-auth-a');
        assert.strictEqual(await (await fetch(tokenUrl('tok-b'))).text(), 'key-auth-b');
    });

    it('keeps serving remaining tokens after one is removed', async () => {
        const a = httpChallenge('tok-a');
        const b = httpChallenge('tok-b');
        await add(a, 'key-auth-a');
        await add(b, 'key-auth-b');

        await handler.remove(authz, a, '');
        assert.strictEqual(await (await fetch(tokenUrl('tok-b'))).text(), 'key-auth-b');
        assert.strictEqual(await (await fetch(tokenUrl('tok-a'))).text(), '');
    });

    it('closes the server after the last token is removed', async () => {
        const ch = httpChallenge('tok-1');
        await add(ch);
        await handler.remove(authz, ch, '');

        await assert.rejects(fetch(tokenUrl('tok-1')), connRefused);
    });

    it('rebinds the port when create is called after all tokens were removed', async () => {
        const a = httpChallenge('tok-a');
        const b = httpChallenge('tok-b');
        await add(a);
        await handler.remove(authz, a, '');
        await add(b, 'key-auth-b');

        assert.strictEqual(await (await fetch(tokenUrl('tok-b'))).text(), 'key-auth-b');
    });

    it('rejects when the port is already in use', async () => {
        const blocker = createServer();
        await new Promise<void>((resolve) => blocker.listen(port, resolve));
        try {
            await assert.rejects(
                add(httpChallenge('tok-blocked')),
                /EADDRINUSE/,
            );
        } finally {
            await new Promise<void>((resolve) => blocker.close(() => resolve()));
        }
    });

    it('remove resolves without a prior create', async () => {
        await handler.remove(authz, httpChallenge('never-created'), '');
    });
});
