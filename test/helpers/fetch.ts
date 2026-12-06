import { mock } from 'node:test';

export function stubFetch(impl: () => Promise<Response>) {
  return mock.method(globalThis, 'fetch', impl as unknown as typeof fetch);
}
