import { SMS_PROVIDER, IS_PROD } from '../config.js';

export function isSmsProviderConfigured() {
  if (SMS_PROVIDER === 'console' && !IS_PROD) return true;
  if (SMS_PROVIDER === 'msg91' && process.env.MSG91_AUTH_KEY) return true;
  if (SMS_PROVIDER === 'twilio' && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) return true;
  return false;
}

export async function sendOtpSms(phoneDigits, code) {
  if (SMS_PROVIDER === 'console' && !IS_PROD) {
    console.log(`[DEV SMS OTP] To: +91${phoneDigits} | Code: ${code} (expires in 5m)`);
    return { sent: true, provider: 'console' };
  }
  if (SMS_PROVIDER === 'msg91' && process.env.MSG91_AUTH_KEY) {
    // Integration hook for MSG91 Flow API
    throw new Error('MSG91 SMS adapter requires template ID configuration.');
  }
  if (SMS_PROVIDER === 'twilio' && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    // Integration hook for Twilio REST API
    throw new Error('Twilio SMS adapter requires sender number configuration.');
  }
  const err = new Error('SMS provider is not configured in production.');
  err.statusCode = 501;
  throw err;
}
