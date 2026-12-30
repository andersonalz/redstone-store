import { BadRequestException, Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { SiteSetting } from '../entities/entities';
import { createSepConfig, SEP_CONFIG, SepConfig } from './providers/sep/sep.config';
import { createZarinpalConfig, ZARINPAL_CONFIG, ZarinpalConfig } from './providers/zarinpal/zarinpal.config';

export const paymentSettingKeys = ['SEP_ENABLED', 'SEP_TERMINAL_ID', 'SEP_MERCHANT_ID', 'SEP_USERNAME', 'SEP_PASSWORD', 'ZARINPAL_ENABLED', 'ZARINPAL_MERCHANT_ID', 'PAYMENT_ENVIRONMENT', 'PAYMENT_DEFAULT_GATEWAY', 'PAYMENT_CALLBACK_BASE_URL'] as const;
@Injectable()
export class PaymentSettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly base = { ...process.env };
  private timer?: ReturnType<typeof setInterval>;
  private readonly logger = new Logger(PaymentSettingsService.name);
  constructor(private readonly db: DataSource, @Inject(SEP_CONFIG) private readonly sep: SepConfig, @Inject(ZARINPAL_CONFIG) private readonly zarinpal: ZarinpalConfig) {}
  private key() {
    if (!this.base.SESSION_SECRET) throw new Error('SESSION_SECRET is required to encrypt payment settings');
    return createHash('sha256').update('redstone-payment-settings-v1:').update(this.base.SESSION_SECRET).digest();
  }
  private encrypt(value: string) {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join('.');
  }
  private decrypt(value: string) {
    const [iv, tag, data] = value.split('.').map((part) => Buffer.from(part, 'base64'));
    const cipher = createDecipheriv('aes-256-gcm', this.key(), iv); cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
  }
  async effective() {
    const row = await this.db.getRepository(SiteSetting).findOneBy({ key: 'payment_configuration_v1' });
    const saved: Record<string, string> = row ? JSON.parse(this.decrypt(row.value)) : {};
    return { ...this.base, ...saved };
  }
  async refresh() {
    const env = await this.effective();
    Object.assign(this.sep, createSepConfig(env)); Object.assign(this.zarinpal, createZarinpalConfig(env));
    process.env.PAYMENT_DEFAULT_GATEWAY = env.PAYMENT_DEFAULT_GATEWAY;
  }
  async onModuleInit() {
    await this.refresh();
    this.timer = setInterval(() => { void this.refresh().catch(() => this.logger.error('Payment settings refresh failed')); }, 5000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async save(values: Record<string, string>, actorId: string) {
    const keys = Object.keys(values);
    if (!keys.length || keys.some((key) => !paymentSettingKeys.includes(key as typeof paymentSettingKeys[number]) || typeof values[key] !== 'string' || values[key].length > 500)) throw new BadRequestException('تنظیمات درگاه معتبر نیست.');
    await this.db.transaction(async (manager) => {
      await manager.query("SELECT pg_advisory_xact_lock(73812419)");
      const repo = manager.getRepository(SiteSetting);
      const row = await repo.findOneBy({ key: 'payment_configuration_v1' });
      const previous = row ? JSON.parse(this.decrypt(row.value)) as Record<string, string> : {};
      const saved = { ...previous, ...Object.fromEntries(keys.map((key) => [key, values[key].trim()])) };
      const env = { ...this.base, ...saved };
      if (!['sandbox', 'production'].includes(env.PAYMENT_ENVIRONMENT ?? '') || !['sep', 'zarinpal'].includes(env.PAYMENT_DEFAULT_GATEWAY ?? '')) throw new BadRequestException('محیط و درگاه پیش‌فرض معتبر نیست.');
      for (const key of ['SEP_ENABLED', 'ZARINPAL_ENABLED']) if (!['true', 'false'].includes(env[key] ?? 'false')) throw new BadRequestException('وضعیت فعال بودن معتبر نیست.');
      if (this.base.NODE_ENV === 'production' && env.PAYMENT_ENVIRONMENT !== 'production') throw new BadRequestException('در محیط عملیاتی نمی‌توان پرداخت آزمایشی فعال کرد.');
      let callback: URL;
      try { callback = new URL(env.PAYMENT_CALLBACK_BASE_URL ?? ''); } catch { throw new BadRequestException('آدرس بازگشت معتبر نیست.'); }
      if (!['http:', 'https:'].includes(callback.protocol) || callback.username || callback.password || callback.search || callback.hash || (env.PAYMENT_ENVIRONMENT === 'production' && callback.protocol !== 'https:')) throw new BadRequestException('آدرس بازگشت باید آدرس وب معتبر و در محیط عملیاتی HTTPS باشد.');
      const sep = createSepConfig(env); const zarinpal = createZarinpalConfig(env);
      if (env.SEP_ENABLED === 'true' && !sep.enabled) throw new BadRequestException('شناسه ترمینال سامان باید عدد مثبت و معتبر باشد.');
      if (env.ZARINPAL_ENABLED === 'true' && (!zarinpal.enabled || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(env.ZARINPAL_MERCHANT_ID ?? ''))) throw new BadRequestException('شناسه پذیرنده زرین‌پال معتبر نیست.');
      if ((env.PAYMENT_DEFAULT_GATEWAY === 'sep' && !sep.enabled) || (env.PAYMENT_DEFAULT_GATEWAY === 'zarinpal' && !zarinpal.enabled)) throw new BadRequestException('درگاه پیش‌فرض باید فعال و کامل باشد.');
      await repo.save({ key: 'payment_configuration_v1', value: this.encrypt(JSON.stringify(saved)) });
      await manager.query("INSERT INTO audit_logs (actor_user_id,action,entity_type,entity_id,details) VALUES ($1,'payment.settings.updated','payment_settings','payment_configuration_v1',$2::jsonb)", [actorId, JSON.stringify({ changedKeys: keys })]);
    });
    await this.refresh();
    return { ok: true };
  }
}
