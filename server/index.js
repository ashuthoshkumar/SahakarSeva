import { PORT, NODE_ENV, SEED_DEMO_DATA } from './config.js';
import { initDB, getDbPath } from './db.js';
import { createApp } from './app.js';
import { closeExpiredProposals } from './routes/sabha.js';
import { logger } from './services/logger.js';

const app = createApp();

initDB()
  .then(() => {
    // Periodic job to close expired Sahakari Sabha proposals (outside GET path)
    const timer = setInterval(() => {
      closeExpiredProposals().catch((err) => logger.error({ err }, 'Failed closing expired proposals'));
    }, 5 * 60 * 1000);
    if (typeof timer.unref === 'function') timer.unref();

    app.listen(PORT, '0.0.0.0', () => {
      logger.info({ port: PORT, env: NODE_ENV, dbPath: getDbPath(), seedDemoData: SEED_DEMO_DATA }, 'SahakarSeva API started');
    });
  })
  .catch((err) => {
    logger.fatal({ err }, 'FATAL: Failed to initialize database. Exiting.');
    process.exit(1);
  });
