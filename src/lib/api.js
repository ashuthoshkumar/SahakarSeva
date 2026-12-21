// ─── SahakarSeva Centralized API Client ───
// Single source of truth for all frontend → Express API requests.
// Handles auth headers, 15 s timeout, one retry on transient network errors,
// typed ApiError objects, and automatic 401 session-expired handling.

import { buildApiUrl } from '../utils/cloudSync';

const DEFAULT_TIMEOUT_MS = 15000;
const TOKEN_KEY = 'sahakar_token';
const REFRESH_TOKEN_KEY = 'sahakar_refresh_token';

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'API_ERROR', data = null, isNetworkError = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.isNetworkError = isNetworkError;
  }
}

export function getAccessToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setTokens({ token, refreshToken } = {}) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  } catch {
    // ignore storage quota errors
  }
}

export function clearTokens() {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function getRefreshToken() {
  try {
    return localStorage.getItem(REFRESH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Make a typed JSON request to the SahakarSeva Express API.
 * @param {string} path - API path starting with '/' (e.g. '/bookings')
 * @param {object} [options] - fetch options + { timeoutMs, retry, skipAuth, skipUnauthorizedHandler, body }
 */
export async function apiRequest(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers = {},
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retry = method === 'GET' ? 1 : 0,
    skipAuth = false,
    skipUnauthorizedHandler = false
  } = options;

  const url = buildApiUrl(path);
  const reqHeaders = { ...headers };

  if (body !== undefined && !(body instanceof FormData)) {
    reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
  }

  if (!skipAuth) {
    const token = getAccessToken();
    if (token && !reqHeaders.Authorization) {
      reqHeaders.Authorization = `Bearer ${token}`;
    }
  }

  const fetchOpts = {
    method,
    headers: reqHeaders,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body)
  };

  let lastErr;
  for (let attempt = 0; attempt <= retry; attempt++) {
    try {
      const res = await fetchWithTimeout(url, fetchOpts, timeoutMs);
      const contentType = res.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const data = isJson ? await res.json().catch(() => null) : await res.text().catch(() => null);

      if (res.status === 401 && !skipUnauthorizedHandler && !path.startsWith('/auth/login') && !path.startsWith('/auth/register')) {
        clearTokens();
        if (unauthorizedHandler) unauthorizedHandler();
      }

      if (!res.ok) {
        const msg =
          (data && typeof data === 'object' && (data.error || data.message)) ||
          `Request failed with status ${res.status}`;
        throw new ApiError(msg, {
          status: res.status,
          code: (data && data.code) || `HTTP_${res.status}`,
          data,
          isNetworkError: false
        });
      }

      return data;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      const isAbort = err?.name === 'AbortError';
      lastErr = new ApiError(
        isAbort ? 'Request timed out. The server may be waking up.' : 'Server unreachable. Please check your connection.',
        {
          status: 0,
          code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
          isNetworkError: true
        }
      );
      if (attempt < retry) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      throw lastErr;
    }
  }
  throw lastErr;
}

export const api = {
  get: (path, opts) => apiRequest(path, { ...opts, method: 'GET' }),
  post: (path, body, opts) => apiRequest(path, { ...opts, method: 'POST', body }),
  patch: (path, body, opts) => apiRequest(path, { ...opts, method: 'PATCH', body }),
  put: (path, body, opts) => apiRequest(path, { ...opts, method: 'PUT', body }),
  delete: (path, opts) => apiRequest(path, { ...opts, method: 'DELETE' })
};

export default api;
