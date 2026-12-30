import {
  ConflictException,
  BadRequestException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { createHmac, randomBytes } from 'crypto';
import { DataSource, LessThan } from 'typeorm';
import { PasswordResetToken, Session, User, UserRole } from '../entities/entities';
import { PasswordResetDeliveryService } from './password-reset-delivery.service';

export type SafeUser = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
};

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(PasswordResetToken) private readonly passwordResetTokens: Repository<PasswordResetToken>,
    private readonly dataSource: DataSource,
    private readonly passwordResetDelivery: PasswordResetDeliveryService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private safe(user: User): SafeUser {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      role: user.role,
    };
  }

  private hash(token: string): string {
    const secret =
      this.config?.get<string>('SESSION_SECRET') ??
      process.env.SESSION_SECRET;
    if (!secret) {
      throw new Error('SESSION_SECRET is not configured');
    }
    return createHmac('sha256', secret).update(token).digest('hex');
  }

  async register(input: {
    email: string;
    fullName: string;
    phone?: string;
    password: string;
    role?: UserRole;
  }): Promise<SafeUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const normalizedPhone = input.phone?.trim() || undefined;
    if (
      !/^\S+@\S+\.\S+$/.test(normalizedEmail) ||
      input.password.length < 8
    ) {
      throw new UnauthorizedException({
        code: 'INVALID_INPUT',
        error: 'اطلاعات ثبت‌نام معتبر نیست.',
      });
    }

    const where = normalizedPhone
      ? [{ email: normalizedEmail }, { phone: normalizedPhone }]
      : [{ email: normalizedEmail }];
    if (await this.users.exists({ where })) {
      throw new ConflictException({
        code: 'IDENTITY_EXISTS',
        error: 'ایمیل یا شماره موبایل قبلاً ثبت شده است.',
      });
    }

    const user = this.users.create({
      email: normalizedEmail,
      fullName: input.fullName.trim(),
      phone: normalizedPhone ?? null,
      passwordHash: await bcrypt.hash(input.password, 12),
      role: input.role ?? UserRole.CUSTOMER,
    });
    return this.safe(await this.users.save(user));
  }

  async login(email: string, password: string): Promise<SafeUser> {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.email=:email', { email: email.trim().toLowerCase() })
      .getOne();
    if (
      !user ||
      user.status !== 'active' ||
      !(await bcrypt.compare(password, user.passwordHash))
    ) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        error: 'ایمیل یا رمز عبور صحیح نیست.',
      });
    }
    return this.safe(user);
  }

  async issueSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.sessions.save({
      tokenHash: this.hash(token),
      userId,
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
    });
    return token;
  }

  async getByToken(token: string): Promise<SafeUser | null> {
    const session = await this.sessions.findOne({
      where: { tokenHash: this.hash(token) },
      relations: { user: true },
    });
    return session &&
      session.expiresAt > new Date() &&
      session.user.status === 'active'
      ? this.safe(session.user)
      : null;
  }

  async revoke(token?: string): Promise<void> {
    if (token) {
      await this.sessions.delete({ tokenHash: this.hash(token) });
    }
  }

  async requestPasswordReset(emailInput: string): Promise<{ ok: true; devResetToken?: string }> {
    const email = emailInput.trim().toLowerCase();
    const user = await this.users.findOne({ where: { email, status: 'active' } });
    if (!user) return { ok: true };

    const now = new Date();
    await Promise.all([
      this.passwordResetTokens.delete({ userId: user.id }),
      this.passwordResetTokens.delete({ expiresAt: LessThan(now) }),
    ]);
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + 30 * 60_000);
    const row = await this.passwordResetTokens.save({
      tokenHash: this.hash(token),
      userId: user.id,
      expiresAt,
      usedAt: null,
    });
    try {
      const delivery = await this.passwordResetDelivery.deliver({
        email: user.email,
        fullName: user.fullName,
        token,
        expiresAt,
      });
      return { ok: true, ...delivery };
    } catch (error) {
      await this.passwordResetTokens.delete(row.id);
      throw error;
    }
  }

  async confirmPasswordReset(token: string, password: string): Promise<{ ok: true }> {
    const tokenHash = this.hash(token.trim());
    await this.dataSource.transaction(async (manager) => {
      const reset = await manager.getRepository(PasswordResetToken)
        .createQueryBuilder('reset')
        .setLock('pessimistic_write')
        .where('reset.tokenHash = :tokenHash', { tokenHash })
        .getOne();
      if (!reset || reset.usedAt || reset.expiresAt <= new Date()) {
        throw new BadRequestException({
          code: 'PASSWORD_RESET_TOKEN_INVALID',
          error: 'لینک بازیابی نامعتبر یا منقضی شده است.',
        });
      }
      await manager.update(User, reset.userId, {
        passwordHash: await bcrypt.hash(password, 12),
      });
      reset.usedAt = new Date();
      await manager.save(reset);
      await manager.delete(Session, { userId: reset.userId });
    });
    return { ok: true };
  }
}
