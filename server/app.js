import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import pinoHttp from 'pino-http';

import { CORS_ORIGINS, IS_PROD, IS_TEST } from './config.js';
import { logger } from './services/logger.js';

import authRoutes from './routes/auth.js';
import workerRoutes from './routes/workers.js';
import bookingRoutes from './routes/bookings.js';
import paymentRoutes from './routes/payments.js';
import sosRoutes from './routes/sos.js';
import sabhaRoutes from './routes/sabha.js';
import nyayaRoutes from './routes/nyaya.js';
import governanceRoutes from './routes/governance.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distPath = path.join(__dirname, '..', 'dist');

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  // Request ID & structured logging
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.headers['x-request-id'] || crypto.randomUUID(),
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      }
    })
  );

  // Security headers
  app.use(
    helmet({
      contentSecurityPolicy: false, // Allow Vite/Leaflet/Razorpay external assets
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );

  // Strict CORS allowlist
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true); // curl / server-to-server / same-origin
        if (CORS_ORIGINS.includes(origin)) return callback(null, true);
        if (!IS_PROD && /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+):\d+$/.test(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin not allowed by CORS: ${origin}`));
      },
      credentials: false
    })
  );

  // General API rate limit
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: IS_TEST ? 10000 : 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please slow down.' }
  });
  app.use('/api', apiLimiter);

  // Body parsing: 1 MB default cap; capture raw body for webhook HMAC verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        if (req.originalUrl?.includes('/api/payments/webhook')) {
          req.rawBody = buf.toString('utf8');
        }
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // Serve Vite build if present
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
  }

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'OK',
      message: 'SahakarSeva API is live',
      timestamp: new Date().toISOString()
    });
  });

  // Mount modular routers
  app.use('/api/auth', authRoutes);
  app.use('/api/workers', workerRoutes);
  app.use('/api/bookings', bookingRoutes);
  app.use('/api', paymentRoutes);
  app.use('/api/sos', sosRoutes);
  app.use('/api/sabha', sabhaRoutes);
  app.use('/api/nyaya', nyayaRoutes);
  app.use('/api', governanceRoutes);

  // JSON 404 for unknown API paths
  app.use('/api', (req, res) => {
    res.status(404).json({
      success: false,
      error: `API endpoint not found: ${req.method} ${req.originalUrl}`
    });
  });

  // SPA fallback
  if (fs.existsSync(distPath)) {
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Global error handler — never leaks internal err.message in production
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const requestId = req.id || crypto.randomUUID();
    logger.error({ err, requestId, path: req.originalUrl, method: req.method }, 'Unhandled server error');
    const status = err.statusCode || err.status || (String(err.message || '').includes('CORS') ? 403 : 500);
    const clientMessage = IS_PROD && status >= 500
      ? 'Internal server error'
      : (err.message || 'Internal server error');
    res.status(status).json({
      success: false,
      error: clientMessage,
      requestId
    });
  });

  return app;
}
