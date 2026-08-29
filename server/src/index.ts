import { env } from './env';
import express from 'express';

const app = express();

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', env: env.NODE_ENV });
});

app.listen(env.PORT, () => {
  console.log(`server listening on port ${env.PORT} (${env.NODE_ENV})`);
});
