import { beforeEach, describe, it } from "node:test";
import { waitHealthy } from "../../src/lifecycle/health.js";
import { stubFetch } from "../helpers/fetch.js";
import assert from "assert";

describe('waitHealthy', () => {
    it('should wait for TFE to become healthy', async () => {
        stubFetch(() => Promise.resolve(new Response('OK', { status: 200 })))
        await waitHealthy({ port: 8080 });
    });

    it('should throw an error if TFE is not healthy', async () => {
        stubFetch(() => Promise.resolve(new Response('NOT OK', { status: 500 })))
        await assert.rejects(waitHealthy({
            port: 8080, timeoutMs: 1, intervalMs: 1
        }), /TFE did not become healthy within 0s/);
    });
});