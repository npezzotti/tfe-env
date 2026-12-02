import { join } from "path";
import { loadConfig } from "../config/loader.js";
import { createCertProvider, resolveCertPaths, writeCerts } from "../tls/tls.js";
import type { Logger } from "../util/logger.js";
import { workingDirPath } from "../util/paths.js";
import { readState } from "../state/store.js";
import { isTerminalStatus } from "../state/schema.js";


/**
 * Re-issues the ACME certificate for the configured hostname and overwrites the files
 * in the tfe-env `certs` directory.
 * @throws If ACME is not enabled in the tfe-env configuration, or if the configured hostname
 *   differs from the hostname of the current environment.
 */
export async function renewTfeEnvCert(logger: Logger, configPath?: string): Promise<void> {
  const config = loadConfig({ configPath });
  if (!config.acme?.enabled) {
    throw new Error("Certificate renewal requires ACME to be enabled in the tfe-env configuration");
  }

  const { hostname } = config;
  const state = readState();
  // A stopped or destroyed environment has no container using the certs, so any hostname is fine.
  const activeHostname = state && state.status !== 'stopped' && !isTerminalStatus(state.status)
    ? state.hostname
    : undefined;
  if (activeHostname && activeHostname.toLowerCase() !== hostname.toLowerCase()) {
    throw new Error(
      `Configured hostname ${hostname} does not match the current environment's hostname ${activeHostname}. ` +
      'Renew with the configuration the environment was started with.',
    );
  }

  const certDir = join(workingDirPath(), 'certs');
  const paths = resolveCertPaths(certDir);

  logger.debug(`Renewing cert for ${hostname}`);
  const certMaterial = await createCertProvider(config, logger).issue(hostname);
  // Keep the active environment's spelling so `ensureCerts` doesn't discard the renewed certs on next start.
  await writeCerts(paths, activeHostname ?? hostname, certMaterial);
  logger.debug(`Renewed certs written to ${certDir}`);
}
