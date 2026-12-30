import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Controller('health')
export class HealthController {
  constructor(private readonly dataSource: DataSource) {}

  @Get('live')
  live() { return { status: 'ok' as const }; }

  @Get('ready')
  async ready() {
    try {
      await this.dataSource.query('SELECT 1');
      return { status: 'ok' as const, database: 'up' as const };
    } catch {
      throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE', error: 'PostgreSQL در دسترس نیست.' });
    }
  }
}
