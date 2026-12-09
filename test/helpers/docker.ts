import { mock } from 'node:test';
import Docker from 'dockerode';

// client.ts holds a module-private Docker instance, so stub methods on the prototype.
// ping() is overloaded in dockerode's typings; the cast only satisfies TypeScript.
type PingCallback = (err: Error | null, data?: unknown) => void;

export function stubDockerPing(err: Error | null = null) {
  return mock.method(
    Docker.prototype,
    'ping',
    ((cb: PingCallback) => cb(err)) as unknown as typeof Docker.prototype.ping,
  );
}

export type InspectResult = { State: { Status: string; Running: boolean; StartedAt: string } };

export function stubContainerInspect(inspect: () => Promise<InspectResult>) {
  return mock.method(
    Docker.prototype,
    'getContainer',
    () => ({ inspect }) as unknown as Docker.Container,
  );
}

export function containerState(status: string, startedAgoMs = 0): InspectResult {
  return {
    State: {
      Status: status,
      Running: status === 'running',
      StartedAt: new Date(Date.now() - startedAgoMs).toISOString(),
    },
  };
}

export function stubImagePresent(inspect: () => Promise<{ Id: string }>) {
  mock.method(
    Docker.prototype,
    'getImage',
    () => ({ inspect }) as unknown as Docker.Image,
  );
}

export function fakeContainer(name: string, overrides: Record<string, unknown> = {}): Docker.Container {
  return {
    start: async () => { },
    inspect: async () => ({
      Id: 'container-id',
      Name: `/${name}`,
      ...containerState('running'),
      Config: { Image: 'hashicorp/terraform-enterprise:latest' },
    }),
    stop: async () => { },
    remove: async () => { },
    ...overrides,
  } as unknown as Docker.Container;
}
