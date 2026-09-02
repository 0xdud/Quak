import pino from 'pino';
import type { Logger, LogContext } from '../../core/ports';
import { env } from '../../env';

class PinoLogger implements Logger {
  constructor(private readonly instance: pino.Logger) {}

  child(context: LogContext): Logger {
    return new PinoLogger(this.instance.child(context));
  }

  debug(message: string, context?: LogContext): void {
    this.instance.debug(context ?? {}, message);
  }

  info(message: string, context?: LogContext): void {
    this.instance.info(context ?? {}, message);
  }

  warn(message: string, context?: LogContext): void {
    this.instance.warn(context ?? {}, message);
  }

  error(message: string, context?: LogContext): void {
    this.instance.error(context ?? {}, message);
  }
}

/**
 * Pretty-printed in development (readable while watching a terminal),
 * newline-delimited JSON in production and test (what a log shipper expects,
 * and what keeps `pnpm test` output free of ANSI codes).
 */
export function createLogger(options: { name?: string; level?: string } = {}): Logger {
  const pretty = env.NODE_ENV === 'development';
  const instance = pino({
    name: options.name ?? 'bvb-server',
    level: options.level ?? (pretty ? 'debug' : 'info'),
    transport: pretty ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } : undefined,
  });
  return new PinoLogger(instance);
}
