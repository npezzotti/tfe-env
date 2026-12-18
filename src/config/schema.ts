import { z } from 'zod';

export const tlsSchema = z.object({
  certFile: z.string(),
  keyFile: z.string(),
  caBundle: z.string(),
});

const acmeDns01Schema = z.object({
  challenge: z.literal('dns-01'),
  dnsProvider: z.enum(['route53', 'manual']),
  dnsProviderConfig: z.record(z.string(), z.string()).default({}),
});

const acmeHttp01Schema = z.object({
  challenge: z.literal('http-01').default('http-01'),
});

export const acmeSchema = z.discriminatedUnion('challenge', [
  acmeDns01Schema,
  acmeHttp01Schema,
]).and(z.object({
  enabled: z.boolean().default(false),
  email: z.email(),
  staging: z.boolean(),
})).optional();

const ENV_VAR_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const MANAGED_TFE_ENV_VARS: Readonly<Record<string, string>> = {
  TFE_LICENSE: "config field 'licenseKey'",
  TFE_HOSTNAME: "config field 'hostname'",
  TFE_ENCRYPTION_PASSWORD: "config field 'encryptionPassword'",
  TFE_IACT_TOKEN: "config field 'iactToken'",
  TFE_CAPACITY_CONCURRENCY: "config field 'capacityConcurrency'",
  TFE_CAPACITY_MEMORY: "config field 'capacityMemory'",
  TFE_RUN_PIPELINE_IMAGE: "config field 'tfeRunPipelineImage'",
  TFE_METRICS_ENABLE: "config field 'metricsEnable'",
  TFE_METRICS_HTTP_PORT: "config field 'metricsHttpPort'",
  TFE_METRICS_HTTPS_PORT: "config field 'metricsHttpsPort'",
  TFE_TLS_CERT_FILE: "config field 'tls.certFile'",
  TFE_TLS_KEY_FILE: "config field 'tls.keyFile'",
  TFE_TLS_CA_BUNDLE_FILE: "config field 'tls.caBundle'",
  TFE_OPERATIONAL_MODE: 'tfe-env container runtime',
  TFE_DISK_CACHE_VOLUME_NAME: 'tfe-env container runtime',
  TFE_DISK_PATH: 'tfe-env container runtime',
  TFE_HTTP_PORT: 'tfe-env container runtime',
  TFE_HTTPS_PORT: 'tfe-env container runtime',
};

export const extraEnvSchema = z
  .record(
    z.string(),
    z.union([z.string(), z.number(), z.boolean()]).transform(String),
  )
  .superRefine((env, ctx) => {
    for (const key of Object.keys(env)) {
      if (!ENV_VAR_NAME_RE.test(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `Invalid environment variable name '${key}'`,
        });
        continue;
      }
      const owner = MANAGED_TFE_ENV_VARS[key];
      if (owner) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `'${key}' is managed by ${owner} and cannot be set in extraEnv`,
        });
      }
    }
  })
  .default({});

const RESERVED_APP_PORTS = new Set([80, 443]);

export const configSchema = z.object({
  image: z.string().min(1, "'image' name cannot be empty"),
  hostname: z.string().min(1, "'hostname' cannot be empty"),
  licenseKey: z.string().min(1, "'licenseKey' cannot be empty"),
  encryptionPassword: z.string().min(1, "'encryptionPassword cannot be empty"),
  iactToken: z.string().nullable().default(null),
  capacityConcurrency: z.coerce.number().nullable().default(null),
  capacityMemory: z.coerce.number().nullable().default(null),
  tfeRunPipelineImage: z.string().nullable().default(null),
  metricsEnable: z.boolean().default(false),
  metricsHttpPort: z.coerce.number().int().min(1).max(65535).default(9090),
  metricsHttpsPort: z.coerce.number().int().min(1).max(65535).default(9091),
  extraEnv: extraEnvSchema,
  tls: tlsSchema.default({
    certFile: "/etc/ssl/private/terraform-enterprise/cert.pem",
    keyFile: "/etc/ssl/private/terraform-enterprise/key.pem",
    caBundle: "/etc/ssl/private/terraform-enterprise/bundle.pem",
  }),
  acme: acmeSchema,
}).superRefine((config, ctx) => {
  if (!config.metricsEnable) return;

  if (RESERVED_APP_PORTS.has(config.metricsHttpPort)) {
    ctx.addIssue({
      code: 'custom',
      path: ['metricsHttpPort'],
      message: `Port ${config.metricsHttpPort} is reserved for Terraform Enterprise application traffic`,
    });
  }
  if (RESERVED_APP_PORTS.has(config.metricsHttpsPort)) {
    ctx.addIssue({
      code: 'custom',
      path: ['metricsHttpsPort'],
      message: `Port ${config.metricsHttpsPort} is reserved for Terraform Enterprise application traffic`,
    });
  }
  if (config.metricsHttpPort === config.metricsHttpsPort) {
    ctx.addIssue({
      code: 'custom',
      path: ['metricsHttpsPort'],
      message: `'metricsHttpsPort' must be different from 'metricsHttpPort' (${config.metricsHttpPort})`,
    });
  }
});

export type TfeEnvConfig = z.infer<typeof configSchema>;
export type AcmeConfig = NonNullable<z.infer<typeof acmeSchema>>;
