import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { OutboxEvent } from '../entities/entities';

@Injectable()
export class OutboxPublisher implements OnApplicationBootstrap {
  private readonly logger = new Logger(OutboxPublisher.name);

  onApplicationBootstrap(): void {
    const endpoint = process.env.OUTBOX_WEBHOOK_URL?.trim();
    if (!endpoint) {
      if (
        process.env.NODE_ENV === 'production' &&
        process.env.OUTBOX_ALLOW_LOG_ONLY !== 'true'
      ) {
        throw new Error(
          'OUTBOX_WEBHOOK_URL is required in production unless OUTBOX_ALLOW_LOG_ONLY=true.',
        );
      }
      return;
    }
    this.validateEndpoint(endpoint);
  }

  async publish(event: OutboxEvent): Promise<void> {
    const endpoint = process.env.OUTBOX_WEBHOOK_URL?.trim();
    if (!endpoint) {
      if (
        process.env.NODE_ENV === 'production' &&
        process.env.OUTBOX_ALLOW_LOG_ONLY !== 'true'
      ) {
        throw new Error(
          'OUTBOX_WEBHOOK_URL is required in production unless OUTBOX_ALLOW_LOG_ONLY=true.',
        );
      }
      this.logger.log(JSON.stringify(this.envelope(event)));
      return;
    }

    const target = this.validateEndpoint(endpoint);
    const body = JSON.stringify(this.envelope(event));
    const secret = process.env.OUTBOX_WEBHOOK_SECRET?.trim();
    const timeoutMs = boundedInteger(
      process.env.OUTBOX_PUBLISH_TIMEOUT_MS,
      8_000,
      1_000,
      30_000,
    );
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': event.dedupeKey,
        'X-Redstone-Event-Id': event.id,
        'X-Redstone-Event-Type': event.eventType,
      };
      if (secret) {
        headers['X-Redstone-Signature'] = `sha256=${createHmac('sha256', secret)
          .update(body)
          .digest('hex')}`;
      }
      const response = await fetch(target, {
        method: 'POST',
        headers,
        body,
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok) {
        const responseBody = (await response.text()).slice(0, 1_000);
        throw new Error(
          `Outbox publisher returned HTTP ${response.status}: ${responseBody}`,
        );
      }
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error(`Outbox publisher timed out after ${timeoutMs}ms.`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private envelope(event: OutboxEvent): Record<string, unknown> {
    return {
      event: 'domain_event.published',
      eventId: event.id,
      dedupeKey: event.dedupeKey,
      eventType: event.eventType,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      occurredAt: event.createdAt.toISOString(),
      payload: event.payload,
    };
  }

  private validateEndpoint(value: string): string {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error('OUTBOX_WEBHOOK_URL must be a valid URL.');
    }
    const localHttp =
      url.protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '::1'].includes(url.hostname) &&
      process.env.NODE_ENV !== 'production';
    if (url.protocol !== 'https:' && !localHttp) {
      throw new Error('OUTBOX_WEBHOOK_URL must use HTTPS in production.');
    }
    return url.toString();
  }
}

function boundedInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : fallback;
}
