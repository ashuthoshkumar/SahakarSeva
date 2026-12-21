import crypto from 'crypto';
import {
  RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET,
  IS_PROD
} from '../config.js';

export function isRazorpayConfigured() {
  return Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET);
}

export function getActiveProviderName() {
  if (isRazorpayConfigured()) return 'razorpay';
  if (!IS_PROD) return 'demo';
  return 'unconfigured';
}

export async function createPaymentOrder({ bookingId, amountPaise, currency = 'INR' }) {
  const provider = getActiveProviderName();
  if (provider === 'razorpay') {
    const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency,
        receipt: bookingId
      })
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Razorpay order creation failed (${res.status}): ${txt}`);
    }
    const order = await res.json();
    return {
      provider: 'razorpay',
      orderId: order.id,
      amountPaise: order.amount,
      currency: order.currency,
      keyId: RAZORPAY_KEY_ID
    };
  }

  if (provider === 'demo') {
    const orderId = `order_demo_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    return {
      provider: 'demo',
      orderId,
      amountPaise,
      currency,
      keyId: 'demo_mode',
      demoLabel: 'DEMO PAYMENT — Not a real charge'
    };
  }

  const err = new Error('Payment gateway is not configured in production.');
  err.statusCode = 501;
  throw err;
}

export function signDemoPayment(orderId, paymentId) {
  const secret = RAZORPAY_KEY_SECRET || 'demo_hmac_secret_not_for_prod';
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

export function verifyPaymentSignature({ provider, orderId, paymentId, signature }) {
  if (!orderId || !paymentId || !signature) return false;
  const secret = provider === 'razorpay'
    ? RAZORPAY_KEY_SECRET
    : (RAZORPAY_KEY_SECRET || 'demo_hmac_secret_not_for_prod');
  if (!secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(signature), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function verifyWebhookSignature(rawBody, signatureHeader) {
  if (!RAZORPAY_WEBHOOK_SECRET || !signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(signatureHeader), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
