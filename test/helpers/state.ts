import { writeState } from '../../src/state/store.js';
import type { TfeEnvState, TfeEnvStatus } from '../../src/state/schema.js';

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
