import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class PasswordResetDeliveryService {
  constructor(private readonly config: ConfigService) {}

  async deliver(input: {
    email: string;
    fullName: string;
    token: string;
    expiresAt: Date;
  }): Promise<{ devResetToken?: string }> {
    const environment = this.config.get<string>('NODE_ENV') ?? 'development';
    const webhookUrl = this.config.get<string>('PASSWORD_RESET_WEBHOOK_URL')?.trim();
    const frontendUrl = (this.config.get<string>('FRONTEND_URL') ?? '').replace(/\/$/, '');
    const resetUrl = `${frontendUrl}/reset-password?token=${encodeURIComponent(input.token)}`;

    if (!webhookUrl) {
      if (environment !== 'production') return { devResetToken: input.token };
      throw new ServiceUnavailableException({
        code: 'PASSWORD_RESET_DELIVERY_UNAVAILABLE',
        error: 'سرویس ارسال لینک بازیابی هنوز پیکربندی نشده است.',
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const secret = this.config.get<string>('PASSWORD_RESET_WEBHOOK_SECRET')?.trim();
      if (secret) headers.Authorization = `Bearer ${secret}`;
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          type: 'password-reset',
          recipient: { email: input.email, name: input.fullName },
          resetUrl,
          expiresAt: input.expiresAt.toISOString(),
        }),
      });
      if (!response.ok) throw new Error(`delivery returned ${response.status}`);
      return {};
    } catch {
      throw new ServiceUnavailableException({
        code: 'PASSWORD_RESET_DELIVERY_FAILED',
        error: 'ارسال لینک بازیابی انجام نشد. کمی بعد دوباره تلاش کنید.',
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}
