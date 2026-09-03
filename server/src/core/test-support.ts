/**
 * Generic test doubles for `core/` ports — kept here, not under a specific
 * adapter's test folder, for two reasons: they implement a port directly
 * with no concrete dependency of their own, and `core/` tests need something
 * that satisfies `Fetcher`/`Logger` without importing `adapters/` — the
 * `no-restricted-imports` layering rule applies to test files too, on
 * purpose, since a core test reaching into `adapters/` would be exactly the
 * inversion the rule exists to catch.
 *
 * `adapters/memory/logger.ts` re-exports `MemoryLogger` from here rather than
 * defining a second copy, so `adapters/` tests get the same implementation.
 */
import type { Fetcher, FetchRequest, FetchResult, LogContext, Logger } from './ports';

/** A scriptable `Fetcher` for tests that don't need a real HTTP call — records every request it saw. */
export class StubFetcher implements Fetcher {
  readonly calls: FetchRequest[] = [];

  constructor(
    private readonly handler: (request: FetchRequest, callIndex: number) => FetchResult | Promise<FetchResult>,
  ) {}

  async fetch(request: FetchRequest): Promise<FetchResult> {
    const callIndex = this.calls.length;
    this.calls.push(request);
    return this.handler(request, callIndex);
  }
}

export interface LogEntry {
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  /** This entry's own context merged with every ancestor `child()`'s bound context. */
  context: LogContext;
}

/**
 * Records every call instead of printing anything — for asserting that a
 * failure path actually logged, and with what context, without parsing pino
 * output. `child()` returns a `MemoryLogger` sharing the same backing array,
 * so a test can inspect everything logged across a whole call tree from the
 * root logger it started with.
 */
export class MemoryLogger implements Logger {
  private readonly entries: LogEntry[];
  private readonly boundContext: LogContext;

  constructor(entries: LogEntry[] = [], boundContext: LogContext = {}) {
    this.entries = entries;
    this.boundContext = boundContext;
  }

  child(context: LogContext): Logger {
    return new MemoryLogger(this.entries, { ...this.boundContext, ...context });
  }

  debug(message: string, context?: LogContext): void {
    this.record('debug', message, context);
  }

  info(message: string, context?: LogContext): void {
    this.record('info', message, context);
  }

  warn(message: string, context?: LogContext): void {
    this.record('warn', message, context);
  }

  error(message: string, context?: LogContext): void {
    this.record('error', message, context);
  }

  getEntries(): readonly LogEntry[] {
    return this.entries;
  }

  private record(level: LogEntry['level'], message: string, context?: LogContext): void {
    this.entries.push({ level, message, context: { ...this.boundContext, ...context } });
  }
}
