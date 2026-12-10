import { mock } from 'node:test';
import Docker from 'dockerode';
import DockerModem from 'docker-modem';
import type { Readable } from 'node:stream';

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

type VersionCallback = (err: Error | null, data?: { Version?: string; ApiVersion?: string }) => void;

export function stubDockerVersion(
  data: { Version?: string; ApiVersion?: string } = { Version: '27.0.0', ApiVersion: '1.46' },
  err: Error | null = null,
) {
  return mock.method(
    Docker.prototype,
    'version',
    ((cb: VersionCallback) => cb(err, err ? undefined : data)) as unknown as typeof Docker.prototype.version,
  );
}

export type InspectResult = {
  State: { Status: string; Running: boolean; StartedAt: string };
  Id?: string;
  Config?: { Tty?: boolean; Image?: string };
};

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

// client.ts reaches the docker-modem instance through its private `docker` object,
// so stub `dial` on the Modem prototype (shared by all Docker instances).
type DialCallback = (err: Error | null, stream?: unknown) => void;

export function stubDockerDial(stream: Readable | null, err: Error | null = null) {
  return mock.method(
    DockerModem.prototype,
    'dial',
    ((_opts: unknown, cb: DialCallback) => cb(err, stream)) as unknown as typeof DockerModem.prototype.dial,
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
