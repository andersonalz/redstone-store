import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { sanitizeLog } from './safe-log';

export class ApplicationLogger extends ConsoleLogger {
  constructor() {
    const production = process.env.NODE_ENV === 'production';
    const levels: LogLevel[] = production
      ? ['log', 'warn', 'error', 'fatal']
      : ['log', 'warn', 'error', 'fatal', 'debug', 'verbose'];
    super({ json: production, colors: !production, logLevels: levels });
  }

  protected printMessages(messages: unknown[], context = '', level: LogLevel = 'log', writeStreamType?: 'stdout' | 'stderr', errorStack?: string): void {
    super.printMessages(messages.map((message) => {
      if (typeof message === 'string') {
        try { return sanitizeLog(JSON.parse(message)); } catch { /* Plain framework message. */ }
      }
      return sanitizeLog(message);
    }), context, level, writeStreamType, errorStack ? String(sanitizeLog(errorStack)) : undefined);
  }
}
