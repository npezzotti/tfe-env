import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadOrCreateAccountKey } from "../../src/acme/account.js";
import assert from "node:assert";

describe('loadOrCreateAccountKey', () => {
   let dir: string

   beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'tfe-env-acme-test-'));
   });

   afterEach(() => {
      rmSync(dir, { recursive: true });
   });

   it('should load an existing account key', async () => {
      mkdirSync(join(dir, 'acme'));
      writeFileSync(join(dir, 'acme', 'account.key'), 'test');
      const key = await loadOrCreateAccountKey(dir);
      assert.equal(key.toString(), 'test');
   });

   it('should create a new account key', async () => {
      const key = await loadOrCreateAccountKey(dir);
      assert.ok(key.toString().startsWith('-----BEGIN PRIVATE KEY-----'));
   });

   it('should return the same key on subsequent calls', async () => {
      const key1 = await loadOrCreateAccountKey(dir);
      const key2 = await loadOrCreateAccountKey(dir);
      assert.equal(key1.toString(), key2.toString());
   });

   it('creates the acme/ directory recursively', async () => {
      await loadOrCreateAccountKey(dir);
      assert.equal(existsSync(join(dir, 'acme')), true);
   });

   it('writes the key with 0600 permissions', async () => {
      await loadOrCreateAccountKey(dir);
      assert.equal(existsSync(join(dir, 'acme', 'account.key')), true);
      assert.equal(statSync(join(dir, 'acme', 'account.key')).mode & 0o777, 0o600);
   });
});
