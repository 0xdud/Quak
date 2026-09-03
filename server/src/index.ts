import { createLogger } from './adapters/logging';
import { env } from './env';
import express from 'express';

const logger = createLogger();
const app = express();

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', env: env.NODE_ENV });
});

app.listen(env.PORT, () => {
  logger.info('server listening', { port: env.PORT, env: env.NODE_ENV });
});
