import { createServer, type AddressInfo } from 'node:net';

// Binds a throwaway socket to learn an ephemeral port, then releases it. A port chosen
// this way can be grabbed by another process in the window before the test rebinds it,
// but that race is acceptable for tests and simpler than plumbing the bound port back
// out of the code under test.
export async function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = createServer();
        probe.once('error', reject);
        probe.listen(0, () => {
            const { port } = probe.address() as AddressInfo;
            probe.close(() => resolve(port));
        });
    });
}
