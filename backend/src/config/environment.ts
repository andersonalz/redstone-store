import { accessSync, constants } from 'node:fs';
import { resolve } from 'node:path';

export type RuntimeEnvironment = 'development' | 'test' | 'production';

export const ENV_ONLY_SECRETS = [
  'ZARINPAL_MERCHANT_ID',
  'SEP_TERMINAL_ID',
  'SEP_MERCHANT_ID',
  'SEP_USERNAME',
  'SEP_PASSWORD',
  'KAVENEGAR_API_KEY',
  'GOOGLE_CLIENT_SECRET',
  'SESSION_SECRET',
] as const;

export type EnvOnlySecret = (typeof ENV_ONLY_SECRETS)[number];

export class ConfigurationValidationError extends Error {
  constructor(public readonly issues: readonly string[]) {
    super(
      `Invalid environment configuration:\n${issues
        .map((issue) => `- ${issue}`)
        .join('\n')}`,
    );
    this.name = 'ConfigurationValidationError';
  }
}

export function validateEnvironment(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const issues: string[] = [];
  const environment = readEnvironment(input.NODE_ENV, issues);
  const production = environment === 'production';
  const port = readInteger(input.PORT, 3001, 1, 65_535, 'PORT', issues);
  const databaseUrl = requiredString(input.DATABASE_URL, 'DATABASE_URL', issues);
  const frontendUrl = requiredString(input.FRONTEND_URL, 'FRONTEND_URL', issues);
  const sessionSecret = requiredString(
    input.SESSION_SECRET,
    'SESSION_SECRET',
    issues,
  );

  validateUrl(databaseUrl, 'DATABASE_URL', ['postgres:', 'postgresql:'], issues);
  validateUrl(
    frontendUrl,
    'FRONTEND_URL',
    production ? ['https:'] : ['http:', 'https:'],
    issues,
  );
  validateSecret(sessionSecret, 'SESSION_SECRET', 32, production, issues);

  const databaseSsl = readBoolean(
    input.DATABASE_SSL,
    production,
    'DATABASE_SSL',
    issues,
  );
  const rejectUnauthorized = readBoolean(
    input.DATABASE_SSL_REJECT_UNAUTHORIZED,
    true,
    'DATABASE_SSL_REJECT_UNAUTHORIZED',
    issues,
  );
  const databasePrivateNetwork = readBoolean(
    input.DATABASE_PRIVATE_NETWORK,
    false,
    'DATABASE_PRIVATE_NETWORK',
    issues,
  );
  const caPath = optionalString(input.DATABASE_SSL_CA_PATH);
  if (production && !databaseSsl && !databasePrivateNetwork) {
    issues.push(
      'DATABASE_SSL must be true in production unless DATABASE_PRIVATE_NETWORK=true',
    );
  }
  if (
    production &&
    !databaseSsl &&
    databasePrivateNetwork &&
    !usesSingleLabelDatabaseHost(databaseUrl)
  ) {
    issues.push(
      'DATABASE_PRIVATE_NETWORK=true requires DATABASE_URL to use a single-label private service hostname',
    );
  }
  if (production && databaseSsl && !rejectUnauthorized) {
    issues.push(
      'DATABASE_SSL_REJECT_UNAUTHORIZED must be true in production',
    );
  }
  if (caPath) {
    try {
      accessSync(resolve(caPath), constants.R_OK);
    } catch {
      issues.push('DATABASE_SSL_CA_PATH must point to a readable file');
    }
  }

  const sepEnabled = readFeatureFlag(
    input.SEP_ENABLED,
    hasAny(input, [
      'SEP_TERMINAL_ID',
      'SEP_MERCHANT_ID',
      'SEP_USERNAME',
      'SEP_PASSWORD',
    ]),
    'SEP_ENABLED',
    issues,
  );
  if (sepEnabled) {
    for (const name of [
      'SEP_TERMINAL_ID',
      'SEP_MERCHANT_ID',
      'SEP_USERNAME',
      'SEP_PASSWORD',
    ] as const) {
      requiredString(input[name], name, issues);
    }
    const callbackUrl = requiredString(
      input.PAYMENT_CALLBACK_BASE_URL,
      'PAYMENT_CALLBACK_BASE_URL',
      issues,
    );
    validateUrl(
      callbackUrl,
      'PAYMENT_CALLBACK_BASE_URL',
      production ? ['https:'] : ['http:', 'https:'],
      issues,
    );
  }

  const zarinpalEnabled = readFeatureFlag(input.ZARINPAL_ENABLED, false, 'ZARINPAL_ENABLED', issues);
  if (zarinpalEnabled) {
    const merchantId = requiredString(input.ZARINPAL_MERCHANT_ID, 'ZARINPAL_MERCHANT_ID', issues);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(merchantId)) {
      issues.push('ZARINPAL_MERCHANT_ID must be a UUID');
    }
    const callback = requiredString(input.PAYMENT_CALLBACK_BASE_URL, 'PAYMENT_CALLBACK_BASE_URL', issues);
    validateUrl(callback, 'PAYMENT_CALLBACK_BASE_URL', production ? ['https:'] : ['http:', 'https:'], issues);
    if (!['sandbox', 'production'].includes(String(input.PAYMENT_ENVIRONMENT))) issues.push('PAYMENT_ENVIRONMENT must be sandbox or production when Zarinpal is enabled');
    if (production && input.PAYMENT_ENVIRONMENT !== 'production') issues.push('Zarinpal sandbox is not permitted with NODE_ENV=production');
    readInteger(input.ZARINPAL_REQUEST_TIMEOUT_MS, 8000, 1000, 30000, 'ZARINPAL_REQUEST_TIMEOUT_MS', issues);
  }
  if (input.PAYMENT_DEFAULT_GATEWAY && !['sep', 'zarinpal'].includes(String(input.PAYMENT_DEFAULT_GATEWAY))) {
    issues.push('PAYMENT_DEFAULT_GATEWAY must be sep or zarinpal');
  }

  const kavenegarEnabled = readFeatureFlag(
    input.KAVENEGAR_ENABLED,
    hasAny(input, ['KAVENEGAR_API_KEY']),
    'KAVENEGAR_ENABLED',
    issues,
  );
  if (kavenegarEnabled) {
    requiredString(input.KAVENEGAR_API_KEY, 'KAVENEGAR_API_KEY', issues);
  }

  const googleAuthEnabled = readFeatureFlag(
    input.GOOGLE_AUTH_ENABLED,
    hasAny(input, ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']),
    'GOOGLE_AUTH_ENABLED',
    issues,
  );
  if (googleAuthEnabled) {
    requiredString(input.GOOGLE_CLIENT_ID, 'GOOGLE_CLIENT_ID', issues);
    requiredString(
      input.GOOGLE_CLIENT_SECRET,
      'GOOGLE_CLIENT_SECRET',
      issues,
    );
  }

  const swaggerEnabled = readBoolean(
    input.ENABLE_SWAGGER,
    !production,
    'ENABLE_SWAGGER',
    issues,
  );
  if (production && swaggerEnabled) {
    const swaggerUsername = optionalString(input.SWAGGER_USERNAME);
    const swaggerPassword = optionalString(input.SWAGGER_PASSWORD);
    const allowedIps = commaSeparated(input.SWAGGER_ALLOWED_IPS);
    const hasBasicAuth = Boolean(swaggerUsername && swaggerPassword);
    if (Boolean(swaggerUsername) !== Boolean(swaggerPassword)) {
      issues.push(
        'SWAGGER_USERNAME and SWAGGER_PASSWORD must be configured together',
      );
    }
    if (swaggerPassword && swaggerPassword.length < 16) {
      issues.push('SWAGGER_PASSWORD must contain at least 16 characters');
    }
    if (!hasBasicAuth && allowedIps.length === 0) {
      issues.push(
        'production Swagger requires Basic Auth or SWAGGER_ALLOWED_IPS',
      );
    }
  }

  if (production && databaseUrl && /change_me|localhost/i.test(databaseUrl)) {
    issues.push('DATABASE_URL contains a development placeholder or host');
  }
  if (issues.length > 0) {
    throw new ConfigurationValidationError(issues);
  }

  return {
    ...input,
    NODE_ENV: environment,
    PORT: String(port),
    DATABASE_URL: databaseUrl,
    FRONTEND_URL: frontendUrl,
    SESSION_SECRET: sessionSecret,
    DATABASE_SSL: String(databaseSsl),
    DATABASE_SSL_REJECT_UNAUTHORIZED: String(rejectUnauthorized),
    DATABASE_PRIVATE_NETWORK: String(databasePrivateNetwork),
    DATABASE_SSL_CA_PATH: caPath,
    SEP_ENABLED: String(sepEnabled),
    ZARINPAL_ENABLED: String(zarinpalEnabled),
    KAVENEGAR_ENABLED: String(kavenegarEnabled),
    GOOGLE_AUTH_ENABLED: String(googleAuthEnabled),
    ENABLE_SWAGGER: String(swaggerEnabled),
  };
}

function usesSingleLabelDatabaseHost(databaseUrl: string): boolean {
  try {
    const hostname = new URL(databaseUrl).hostname.toLowerCase();
    return (
      hostname !== 'localhost' &&
      /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(hostname)
    );
  } catch {
    return false;
  }
}

export function booleanEnvironmentValue(
  value: unknown,
  fallback: boolean,
): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  return value.trim().toLowerCase() === 'true';
}

function readEnvironment(
  value: unknown,
  issues: string[],
): RuntimeEnvironment {
  const normalized = optionalString(value) ?? 'development';
  if (
    normalized !== 'development' &&
    normalized !== 'test' &&
    normalized !== 'production'
  ) {
    issues.push('NODE_ENV must be development, test, or production');
    return 'development';
  }
  return normalized;
}

function requiredString(
  value: unknown,
  name: string,
  issues: string[],
): string {
  const normalized = optionalString(value);
  if (!normalized) {
    issues.push(`${name} is required`);
    return '';
  }
  return normalized;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim()
    ? value.trim()
    : undefined;
}

function readBoolean(
  value: unknown,
  fallback: boolean,
  name: string,
  issues: string[],
): boolean {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.trim().toLowerCase() === 'true') return true;
    if (value.trim().toLowerCase() === 'false') return false;
  }
  issues.push(`${name} must be true or false`);
  return fallback;
}

function readFeatureFlag(
  value: unknown,
  fallback: boolean,
  name: string,
  issues: string[],
): boolean {
  return readBoolean(value, fallback, name, issues);
}

function readInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
  name: string,
  issues: string[],
): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < minimum ||
    parsed > maximum
  ) {
    issues.push(`${name} must be an integer between ${minimum} and ${maximum}`);
    return fallback;
  }
  return parsed;
}

function validateUrl(
  value: string,
  name: string,
  protocols: readonly string[],
  issues: string[],
): void {
  if (!value) return;
  try {
    const parsed = new URL(value);
    if (!protocols.includes(parsed.protocol)) {
      issues.push(`${name} must use ${protocols.join(' or ')}`);
    }
  } catch {
    issues.push(`${name} must be a valid URL`);
  }
}

function validateSecret(
  value: string,
  name: string,
  minimumLength: number,
  production: boolean,
  issues: string[],
): void {
  if (!value) return;
  if (value.length < minimumLength) {
    issues.push(`${name} must contain at least ${minimumLength} characters`);
  }
  if (
    production &&
    /replace|change[_-]?me|example|development|placeholder/i.test(value)
  ) {
    issues.push(`${name} contains a development placeholder`);
  }
}

function hasAny(
  input: Record<string, unknown>,
  names: readonly string[],
): boolean {
  return names.some((name) => Boolean(optionalString(input[name])));
}

function commaSeparated(value: unknown): string[] {
  return optionalString(value)
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean) ?? [];
}
