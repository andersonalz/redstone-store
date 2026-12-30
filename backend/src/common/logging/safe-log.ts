const REDACTED = '[REDACTED]';
const SENSITIVE_KEY =
  /(authorization|authority|proxy[_-]?authorization|cookie|password|passwd|secret|session|csrf|token|terminal|merchant[_-]?id|api[_-]?key|sep[_-]?(username|password|credentials?)|gateway[_-]?(request|response|token)|callback[_-]?payload)/i;
const SECRET_ENVIRONMENT_NAMES = [
  'ZARINPAL_MERCHANT_ID',
  'SEP_TERMINAL_ID',
  'SEP_MERCHANT_ID',
  'SEP_USERNAME',
  'SEP_PASSWORD',
  'KAVENEGAR_API_KEY',
  'GOOGLE_CLIENT_SECRET',
  'SESSION_SECRET',
  'SWAGGER_PASSWORD',
] as const;

export function sanitizeLog(value: unknown): unknown {
  return sanitize(value, new WeakSet<object>());
}

function sanitize(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') return sanitizeString(value);
  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitize(item, seen));
  }
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeString(value.message),
    };
  }
  if (value instanceof Headers) {
    return sanitize(Object.fromEntries(value.entries()), seen);
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) ? REDACTED : sanitize(item, seen),
      ]),
    );
  }
  return String(value);
}

function sanitizeString(value: string): string {
  let sanitized = value;
  for (const name of SECRET_ENVIRONMENT_NAMES) {
    const secret = process.env[name];
    if (secret && secret.length >= 4) {
      sanitized = sanitized.replaceAll(secret, REDACTED);
    }
  }
  return sanitized
    .replace(
      /\b(Bearer|Basic)\s+[A-Za-z0-9+/._~=-]+/gi,
      `$1 ${REDACTED}`,
    )
    .replace(
      /\b(redstone_session|redstone_csrf|session|csrf|authority|gateway[_-]?token)\s*=\s*[^;&\s,]+/gi,
      `$1=${REDACTED}`,
    )
    .replace(
      /\b(authorization|cookie|set-cookie|x-csrf-token|sep_password|sep_username)\s*[:=]\s*[^,\s]+/gi,
      `$1=${REDACTED}`,
    );
}
