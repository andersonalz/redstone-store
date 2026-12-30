import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentOrchestrator1722200000017 implements MigrationInterface {
  public readonly transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const value of [
      'created',
      'token_requesting',
      'token_ready',
      'verify_pending',
      'failed_confirmed',
      'canceled_confirmed',
      'reverse_pending',
      'reverse_retry_pending',
      'manual_review',
    ]) {
      await queryRunner.query(
        `ALTER TYPE payment_attempt_status ADD VALUE IF NOT EXISTS '${value}'`,
      );
    }
    for (const value of ['reverse_pending', 'reversed', 'financial_review']) {
      await queryRunner.query(
        `ALTER TYPE order_payment_status ADD VALUE IF NOT EXISTS '${value}'`,
      );
    }
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE payment_intent_status AS ENUM (
          'requires_payment','processing','succeeded','canceled','expired',
          'reverse_pending','reversed','financial_review','refunded'
        );
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      DO $$ BEGIN
        CREATE TYPE payment_callback_inbox_status AS ENUM (
          'pending','processing','retry','processed','failed'
        );
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;

      CREATE TABLE payment_intents (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
        provider varchar NOT NULL,
        status payment_intent_status NOT NULL,
        amount_rial bigint NOT NULL CHECK (amount_rial > 0),
        succeeded_attempt_id uuid,
        last_error_code varchar,
        last_error_message text,
        succeeded_at timestamptz,
        canceled_at timestamptz,
        expired_at timestamptz,
        reversed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_payment_intents_id_order UNIQUE (id, order_id)
      );

      INSERT INTO payment_intents(order_id, provider, status, amount_rial, succeeded_at)
      SELECT o.id, COALESCE(o.payment_provider, 'sep'),
        CASE
          WHEN o.payment_status = 'paid' THEN 'succeeded'::payment_intent_status
          WHEN o.payment_status = 'refunded' THEN 'refunded'::payment_intent_status
          WHEN o.status = 'canceled' THEN 'canceled'::payment_intent_status
          WHEN o.status = 'expired' THEN 'expired'::payment_intent_status
          ELSE 'requires_payment'::payment_intent_status
        END,
        o.amount_rial,
        o.paid_at
      FROM orders o
      ON CONFLICT (order_id) DO NOTHING;

      ALTER TABLE payment_transactions
        ADD COLUMN intent_id uuid,
        ADD COLUMN redirect_url text,
        ADD COLUMN token_expires_at timestamptz,
        ADD COLUMN last_error_code varchar,
        ADD COLUMN last_error_message text,
        ADD COLUMN token_requested_at timestamptz,
        ADD COLUMN redirected_at timestamptz,
        ADD COLUMN verify_attempt_count integer NOT NULL DEFAULT 0,
        ADD COLUMN reverse_attempt_count integer NOT NULL DEFAULT 0,
        ADD COLUMN next_retry_at timestamptz;

      UPDATE payment_transactions p
      SET intent_id = i.id,
          token_requested_at = COALESCE(p.created_at, now()),
          last_error_code = p.error_code,
          last_error_message = p.error_message
      FROM payment_intents i
      WHERE i.order_id = p.order_id;

      UPDATE payment_transactions SET status = CASE status::text
        WHEN 'initiated' THEN 'created'::payment_attempt_status
        WHEN 'token_received' THEN 'token_ready'::payment_attempt_status
        WHEN 'failed' THEN 'failed_confirmed'::payment_attempt_status
        WHEN 'canceled' THEN 'canceled_confirmed'::payment_attempt_status
        ELSE status
      END;

      ALTER TABLE payment_transactions
        ALTER COLUMN intent_id SET NOT NULL,
        ADD CONSTRAINT fk_payment_attempt_intent_order
          FOREIGN KEY (intent_id, order_id)
          REFERENCES payment_intents(id, order_id) ON DELETE RESTRICT,
        ADD CONSTRAINT chk_payment_verify_attempt_count
          CHECK (verify_attempt_count >= 0),
        ADD CONSTRAINT chk_payment_reverse_attempt_count
          CHECK (reverse_attempt_count >= 0);

      UPDATE payment_intents i
      SET succeeded_attempt_id = (
        SELECT p.id FROM payment_transactions p
        WHERE p.intent_id = i.id AND p.status = 'succeeded'
        ORDER BY p.paid_at DESC NULLS LAST, p.attempt_number DESC
        LIMIT 1
      )
      WHERE EXISTS (
        SELECT 1 FROM payment_transactions p
        WHERE p.intent_id = i.id AND p.status = 'succeeded'
      );
      ALTER TABLE payment_intents
        ADD CONSTRAINT fk_payment_intent_succeeded_attempt
          FOREIGN KEY (succeeded_attempt_id)
          REFERENCES payment_transactions(id) ON DELETE RESTRICT;

      CREATE TABLE payment_callback_inbox (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        provider varchar NOT NULL,
        event_fingerprint char(64) NOT NULL,
        gateway_token varchar,
        payload jsonb NOT NULL,
        received_at timestamptz NOT NULL,
        status payment_callback_inbox_status NOT NULL DEFAULT 'pending',
        attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
        next_attempt_at timestamptz NOT NULL,
        processed_at timestamptz,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_payment_callback_inbox_fingerprint
          UNIQUE (provider, event_fingerprint)
      );

      CREATE TABLE financial_reviews (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        payment_transaction_id uuid NOT NULL REFERENCES payment_transactions(id) ON DELETE RESTRICT,
        payment_intent_id uuid NOT NULL REFERENCES payment_intents(id) ON DELETE RESTRICT,
        order_id uuid NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        status varchar NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
        reason varchar NOT NULL,
        details jsonb,
        resolution varchar,
        resolution_note text,
        resolved_by uuid REFERENCES users(id) ON DELETE SET NULL,
        resolved_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX uq_financial_reviews_open_payment
        ON financial_reviews(payment_transaction_id) WHERE status = 'open';

      CREATE TABLE outbox_events (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        dedupe_key varchar NOT NULL UNIQUE,
        event_type varchar NOT NULL,
        aggregate_type varchar NOT NULL,
        aggregate_id varchar NOT NULL,
        payload jsonb NOT NULL,
        status varchar NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending','processing','published','retry')),
        publish_attempt_count integer NOT NULL DEFAULT 0
          CHECK (publish_attempt_count >= 0),
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        published_at timestamptz,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE INDEX idx_payment_attempt_reconciliation
        ON payment_transactions(next_retry_at, created_at, id)
        WHERE status IN (
          'token_requesting','token_ready','redirected','callback_received',
          'verify_pending','verifying','verify_retry_pending',
          'reverse_pending','reverse_retry_pending'
        );
      CREATE INDEX idx_payment_callback_inbox_due
        ON payment_callback_inbox(next_attempt_at, received_at, id)
        WHERE status IN ('pending','retry');
      CREATE INDEX idx_payment_callback_inbox_token
        ON payment_callback_inbox(gateway_token, received_at)
        WHERE gateway_token IS NOT NULL;
      CREATE INDEX idx_financial_reviews_status_created
        ON financial_reviews(status, created_at, id);
      CREATE INDEX idx_outbox_due
        ON outbox_events(next_attempt_at, created_at, id)
        WHERE status IN ('pending','retry');
      CREATE INDEX idx_outbox_aggregate
        ON outbox_events(aggregate_type, aggregate_id, created_at);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS outbox_events;
      DROP TABLE IF EXISTS financial_reviews;
      DROP TABLE IF EXISTS payment_callback_inbox;
      ALTER TABLE payment_intents
        DROP CONSTRAINT IF EXISTS fk_payment_intent_succeeded_attempt;
      ALTER TABLE payment_transactions
        DROP CONSTRAINT IF EXISTS fk_payment_attempt_intent_order,
        DROP CONSTRAINT IF EXISTS chk_payment_reverse_attempt_count,
        DROP CONSTRAINT IF EXISTS chk_payment_verify_attempt_count;
      UPDATE payment_transactions SET status = CASE status::text
        WHEN 'created' THEN 'initiated'::payment_attempt_status
        WHEN 'token_requesting' THEN 'initiated'::payment_attempt_status
        WHEN 'token_ready' THEN 'token_received'::payment_attempt_status
        WHEN 'verify_pending' THEN 'callback_received'::payment_attempt_status
        WHEN 'failed_confirmed' THEN 'failed'::payment_attempt_status
        WHEN 'canceled_confirmed' THEN 'canceled'::payment_attempt_status
        WHEN 'reverse_pending' THEN 'failed'::payment_attempt_status
        WHEN 'reverse_retry_pending' THEN 'failed'::payment_attempt_status
        WHEN 'manual_review' THEN 'failed'::payment_attempt_status
        ELSE status
      END;
      ALTER TABLE payment_transactions
        DROP COLUMN IF EXISTS next_retry_at,
        DROP COLUMN IF EXISTS reverse_attempt_count,
        DROP COLUMN IF EXISTS verify_attempt_count,
        DROP COLUMN IF EXISTS redirected_at,
        DROP COLUMN IF EXISTS token_requested_at,
        DROP COLUMN IF EXISTS last_error_message,
        DROP COLUMN IF EXISTS last_error_code,
        DROP COLUMN IF EXISTS token_expires_at,
        DROP COLUMN IF EXISTS redirect_url,
        DROP COLUMN IF EXISTS intent_id;
      DROP TABLE IF EXISTS payment_intents;
    `);
  }
}
