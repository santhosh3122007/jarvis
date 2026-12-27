import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './server/app.js';
import { loadConfig, validateConfig } from './server/config.js';
import { createLogger } from './server/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger('jarvis', false);
  const validation = validateConfig(config);
  for (const warning of validation.warnings) {
    logger.warn('config.warning', { message: warning });
  }
  if (!validation.valid) {
    for (const error of validation.errors) {
      logger.error('config.invalid', { message: error });
    }
    process.exit(1);
  }
  const { app } = createApp({ config, logger });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(config.port, config.host, () => {
    logger.info('server.started', {
      host: config.host,
      port: config.port,
      llmEnabled: config.llmEnabled,
      authConfigured: Boolean(config.sharedToken || config.deviceTokens.length > 0),
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('server.shutdown.start', { signal });
    const forceTimer = setTimeout(() => {
      logger.error('server.shutdown.forced', { signal });
      process.exit(1);
    }, 10_000);
    forceTimer.unref?.();
    server.close(() => {
      clearTimeout(forceTimer);
      logger.info('server.shutdown.complete', { signal });
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[JARVIS] Failed to start server:', err instanceof Error ? err.message : 'unknown');
  process.exit(1);
});
