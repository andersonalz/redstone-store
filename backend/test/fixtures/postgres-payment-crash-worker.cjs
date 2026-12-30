'use strict';

const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

async function main() {
  const [, , mode, firstId, secondId] = process.argv;
  const connectionString = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString || !mode) {
    throw new Error('TEST_DATABASE_URL and crash mode are required.');
  }
  const client = new Client({ connectionString, ssl: false });
  await client.connect();

  if (mode === 'callback-persist') {
    const token = firstId || `crash-token-${randomUUID()}`;
    const fingerprint = randomUUID().replaceAll('-', '').padEnd(64, '0').slice(0, 64);
    const result = await client.query(
      `INSERT INTO payment_callback_inbox
        (provider,event_fingerprint,gateway_token,payload,received_at,status,attempt_count,next_attempt_at)
       VALUES ('sep',$1,$2,$3::jsonb,now(),'pending',0,now()) RETURNING id`,
      [fingerprint, token, JSON.stringify({ method: 'POST', body: { Token: token } })],
    );
    if (process.send) process.send({ state: 'callback-persisted', id: result.rows[0].id });
  } else if (mode === 'verify-lease') {
    if (!firstId) throw new Error('attemptId is required for verify-lease.');
    await client.query(
      `UPDATE payment_transactions
       SET status='verifying',next_retry_at=now()+interval '5 minutes',updated_at=now()
       WHERE id=$1`,
      [firstId],
    );
    if (process.send) process.send({ state: 'verify-leased' });
  } else if (mode === 'reverse-lease') {
    if (!firstId) throw new Error('attemptId is required for reverse-lease.');
    await client.query(
      `UPDATE payment_transactions
       SET status='reverse_pending',reverse_attempt_count=reverse_attempt_count+1,
           next_retry_at=now()+interval '5 minutes',updated_at=now()
       WHERE id=$1`,
      [firstId],
    );
    if (process.send) process.send({ state: 'reverse-leased' });
  } else if (mode === 'finalization-open') {
    if (!firstId || !secondId) throw new Error('orderId and attemptId are required for finalization-open.');
    await client.query('BEGIN');
    await client.query(
      `UPDATE orders SET status='paid',payment_status='paid',paid_at=now() WHERE id=$1`,
      [firstId],
    );
    await client.query(
      `UPDATE payment_transactions SET status='succeeded',paid_at=now() WHERE id=$1`,
      [secondId],
    );
    if (process.send) process.send({ state: 'finalization-open' });
  } else {
    throw new Error(`Unknown crash mode: ${mode}`);
  }

  setInterval(() => undefined, 60_000);
}

main().catch((error) => {
  if (process.send) process.send({ state: 'error', message: error.message });
  process.exitCode = 1;
});
