import config from './shared/config.js';
import { createLogger } from './shared/logger.js';
import { createApp } from './create-app.js';
import { fileURLToPath } from 'url';
import path from 'path';

const logger = createLogger('app', config.logging.level);
const appBundle = await createApp({ config });
const app = appBundle.app;

// Start server only when invoked directly from the Node entrypoint.
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  const PORT = config.server.port;
  const HOST = config.server.host;

  const server = app.listen(PORT, HOST, () => {
    logger.info(`Server running at http://${HOST}:${PORT}`);
  });

  // Graceful shutdown
  process.on('SIGTERM', () => {
    logger.info('SIGTERM received, shutting down gracefully');
    server.close(() => {
      appBundle.close();
      logger.info('Server closed');
      process.exit(0);
    });
  });
}

export default app;
