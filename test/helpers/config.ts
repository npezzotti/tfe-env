import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function testConfig(hostname = 'tfe.example.com', overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    image: 'hashicorp/terraform-enterprise:latest',
    hostname,
    licenseKey: 'license',
    encryptionPassword: 'secret',
    ...overrides,
  };
}

export function writeConfig(dir: string, config: Record<string, unknown> = testConfig(), filename = 'config.json'): string {
  const file = join(dir, filename);
  writeFileSync(file, JSON.stringify(config));
  return file;
}