// Process entry point: load config, start HTTP, shut down cleanly.
import { loadAppConfig } from './config/env.js';
import { createApp } from './app.js';
import { closePool } from './platform/db/pool.js';
import { logger } from './platform/logger.js';

let config;
try {
  config = loadAppConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

if (config.isProduction && config.corsOrigins.length === 0) {
  logger.warn('cors_not_configured', { hint: 'Set CORS_ORIGINS to the deployed frontend URL' });
}

const server = createApp(config).listen(config.PORT, () => {
  logger.info('server_listening', { port: config.PORT, env: config.NODE_ENV });
});

async function shutdown(signal) {
  logger.info('shutdown', { signal });
  server.close(async () => {
    await closePool().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
