import assert from "assert";
import { describe, it } from "node:test";
import { createDnsProvider } from "../../../src/acme/providers/types.js";

describe('createDnsProvider', () => {
    it('throws when challenge is not dns-01', () => {
        assert.throws(() => createDnsProvider({
            challenge: 'http-01',
            dnsProvider: 'manual',
            dnsProviderConfig: {},
            enabled: true,
            email: 'test@example.com',
            staging: true
        } as any), /Received a dns-01 challenge but ACME config challenge is not "dns-01"/);
    });

    it('throws when dnsProvider is not supported', () => {
        assert.throws(() => createDnsProvider({
            challenge: 'dns-01',
            dnsProvider: 'unsupported' as any,
            dnsProviderConfig: {},
            enabled: true,
            email: 'test@example.com',
            staging: true
        }), /Unsupported DNS provider for dns-01 challenge/);
    });
});
