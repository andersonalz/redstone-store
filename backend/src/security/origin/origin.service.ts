import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';

@Injectable()
export class OriginService {
  private readonly allowed = new Set(
    [process.env.FRONTEND_URL, process.env.FRONTEND_ORIGINS]
      .filter(Boolean)
      .flatMap((value) => value!.split(','))
      .map((value) => value.trim().replace(/\/$/, ''))
      .filter(Boolean),
  );

  assertAllowed(request: Request): void {
    const origin = request.header('origin')?.replace(/\/$/, '');
    if (!origin || !this.allowed.has(origin)) {
      throw new UnauthorizedException({ code: 'ORIGIN_INVALID', error: 'مبدأ درخواست مجاز نیست.' });
    }
  }

  corsOrigin(origin: string | undefined, callback: (error: Error | null, allowed?: boolean) => void): void {
    if (!origin || this.allowed.has(origin.replace(/\/$/, ''))) callback(null, true);
    else callback(new Error('Origin is not allowed by CORS'));
  }
}
