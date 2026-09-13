import 'dotenv/config';
import { cleanEnv, str, port, num } from 'envalid';

export const env = cleanEnv(process.env, {
  NODE_ENV: str({ choices: ['development', 'test', 'production'], default: 'development' }),
  PORT: port({ default: 3000 }),
  DATABASE_URL: str({ desc: 'Postgres connection string, e.g. postgres://user:pass@host:5432/db' }),
  ANTHROPIC_API_KEY: str({ desc: 'Claude API key used for news classification calls' }),
  FETCH_INTERVAL_MINUTES: num({ default: 5 }),
  /** T1.7's retention window — matches the clustering window (48h) it exists to outlive. */
  RETENTION_HOURS: num({ default: 48 }),
  /** How often the T4.1 classification sweep checks for settled `'new'` clusters. */
  CLASSIFICATION_INTERVAL_MINUTES: num({ default: 2 }),
  /**
   * T4.3's circuit breaker. 500k is a starting guess, not a measured figure:
   * one Haiku call is roughly 1.5-3k tokens (cached issuer list + article
   * text + structured output) for this scale of market, so this covers a
   * few hundred classifications/day with headroom. Revisit once there's
   * real usage data.
   */
  DAILY_TOKEN_BUDGET: num({ default: 500_000 }),
  /** No contact info by default — deliberately generic so a personal email never ends up in a header sent to third-party sites. */
  SCRAPER_USER_AGENT: str({ default: 'BvbNewsAlertsBot/0.1 (+personal project, low-volume RSS/news fetcher)' }),
  /** BullMQ's queue backend — see the `redis` service in docker-compose.yml. */
  REDIS_HOST: str({ default: '127.0.0.1' }),
  REDIS_PORT: port({ default: 6379 }),
});
