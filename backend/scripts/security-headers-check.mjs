const base = normalizeBase(
  process.env.SECURITY_CHECK_BASE_URL ?? process.env.SMOKE_API_BASE_URL,
);
const requireHsts = process.env.SECURITY_CHECK_REQUIRE_HSTS !== 'false';
const response = await fetch(`${base}/api/health/live`, {
  redirect: 'manual',
  signal: AbortSignal.timeout(10_000),
});
if (response.status !== 200) throw new Error(`Security probe returned ${response.status}.`);

const required = {
  'content-security-policy': ["default-src 'self'", "frame-ancestors 'none'"],
  'cross-origin-resource-policy': ['same-site'],
  'referrer-policy': ['no-referrer'],
  'x-content-type-options': ['nosniff'],
  'x-frame-options': ['SAMEORIGIN'],
};
if (requireHsts) {
  required['strict-transport-security'] = ['max-age='];
}
for (const [name, fragments] of Object.entries(required)) {
  const value = response.headers.get(name);
  if (!value || fragments.some((fragment) => !value.includes(fragment))) {
    throw new Error(`Missing or invalid security header: ${name}.`);
  }
}
if (response.headers.has('x-powered-by')) {
  throw new Error('x-powered-by must not be exposed.');
}
if (response.headers.get('access-control-allow-origin') === '*') {
  throw new Error('Credentialed API must not allow wildcard CORS.');
}
process.stdout.write(
  `${JSON.stringify({ event: 'security.headers.passed', checked: Object.keys(required) })}\n`,
);

function normalizeBase(value) {
  if (!value?.trim()) throw new Error('SECURITY_CHECK_BASE_URL is required.');
  return new URL(value).toString().replace(/\/$/, '').replace(/\/api$/, '');
}
