import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  validatePhoneNumber,
  validatePassword,
  validateEmail,
  validateFullName,
  validateAadhaar,
  validateHourlyRate
} from '../src/utils/validation.js';
import {
  api,
  ApiError,
  setTokens,
  clearTokens,
  getAccessToken,
  setUnauthorizedHandler
} from '../src/lib/api.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
}

describe('Frontend validators', () => {
  it('validates Indian mobile numbers and normalizes them', () => {
    expect(validatePhoneNumber('9876543210').isValid).toBe(true);
    expect(validatePhoneNumber('+91 98765 43210').isValid).toBe(true);
    expect(validatePhoneNumber('12345').isValid).toBe(false);
  });

  it('enforces strong passwords', () => {
    expect(validatePassword('Strong@123').isValid).toBe(true);
    expect(validatePassword('weak').isValid).toBe(false);
  });

  it('validates emails (optional empty allowed)', () => {
    expect(validateEmail('').isValid).toBe(true);
    expect(validateEmail('user@example.com').isValid).toBe(true);
    expect(validateEmail('not-an-email').isValid).toBe(false);
  });

  it('validates full names', () => {
    expect(validateFullName('Priya Sharma').isValid).toBe(true);
    expect(validateFullName('A').isValid).toBe(false);
  });

  it('validates 12-digit Aadhaar numbers', () => {
    expect(validateAadhaar('234567890123').isValid).toBe(true);
    expect(validateAadhaar('1234').isValid).toBe(false);
  });

  it('validates hourly rates against minimum floor', () => {
    expect(validateHourlyRate(350).isValid).toBe(true);
    expect(validateHourlyRate(100).isValid).toBe(false);
  });
});

describe('Centralized API client', () => {
  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    clearTokens();
    vi.restoreAllMocks();
  });

  it('attaches Bearer token header when stored', async () => {
    setTokens({ token: 'jwt_test_123' });
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ success: true })
    });
    globalThis.fetch = mockFetch;

    const res = await api.get('/bookings');
    expect(res.success).toBe(true);
    expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer jwt_test_123');
  });

  it('clears tokens and invokes unauthorized handler on 401', async () => {
    setTokens({ token: 'expired_token' });
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      headers: { get: () => 'application/json' },
      json: async () => ({ success: false, error: 'Token expired' })
    });

    await expect(api.get('/auth/me')).rejects.toBeInstanceOf(ApiError);
    expect(getAccessToken()).toBe('');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    setUnauthorizedHandler(null);
  });

  it('retries GET once on transient network error', async () => {
    const mockFetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Network failed'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: true, workers: [] })
      });
    globalThis.fetch = mockFetch;

    const res = await api.get('/workers', { skipAuth: true });
    expect(res.success).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
