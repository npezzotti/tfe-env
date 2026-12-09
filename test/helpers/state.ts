import { writeState } from '../../src/state/store.js';
import type { TfeEnvState, TfeEnvStatus } from '../../src/state/schema.js';
import assert from 'node:assert';

export function writeEnvState(status: TfeEnvStatus = 'running', overrides: Partial<TfeEnvState> = {}): void {
  writeState({
    schemaVersion: 1,
    status,
    containerName: 'tfe',
    containerId: 'id',
    hostname: 'tfe.example.com',
    startedAt: null,
    updatedAt: new Date().toISOString(),
    ...overrides,
  });
}

export function assertWithinLast5Minutes(isoString: string): void {
  const timestamp = Date.parse(isoString);
  assert.ok(!Number.isNaN(timestamp), `Invalid ISO date string: ${isoString}`);

  const fiveMinutesMs = 5 * 60 * 1000;
  const diff = Date.now() - timestamp;

  assert.ok(
    diff >= 0 && diff <= fiveMinutesMs,
    `Expected ${isoString} to be within the last 5 minutes (diff: ${diff}ms)`
  );
}