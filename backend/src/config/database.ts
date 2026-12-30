import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { TlsOptions } from 'node:tls';
import { booleanEnvironmentValue } from './environment';

export function databaseSslOptions(
  environment: NodeJS.ProcessEnv = process.env,
): false | TlsOptions {
  const enabled = booleanEnvironmentValue(
    environment.DATABASE_SSL,
    environment.NODE_ENV === 'production',
  );
  if (!enabled) return false;

  const caPath = environment.DATABASE_SSL_CA_PATH?.trim();
  return {
    rejectUnauthorized: booleanEnvironmentValue(
      environment.DATABASE_SSL_REJECT_UNAUTHORIZED,
      true,
    ),
    ...(caPath ? { ca: readFileSync(resolve(caPath), 'utf8') } : {}),
  };
}
