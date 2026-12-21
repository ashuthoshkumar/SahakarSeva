import pino from 'pino';
import { IS_PROD, IS_TEST } from '../config.js';

export const logger = pino({
  level: IS_TEST ? 'silent' : (process.env.LOG_LEVEL || (IS_PROD ? 'info' : 'debug')),
  redact: {
    paths: ['req.headers.authorization', '*.password', '*.aadhaarNo', '*.refreshToken', '*.otp', '*.pin'],
    censor: '[REDACTED]'
  }
});
