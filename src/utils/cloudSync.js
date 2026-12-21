// ─── SahakarSeva Backend URL Helpers ───
// Express API is the single source of truth. No third-party cloud sync.

// Production Render backend URL — used only when deployed without proxy or VITE_API_URL
const RENDER_BACKEND = 'https://sahakar-seva-api-h1zm.onrender.com/api';

export const getSavedBackendUrl = () => {
  // 1. Highest priority: explicitly configured env var (Vercel / production deployment)
  if (import.meta.env && import.meta.env.VITE_API_URL) {
    const envUrl = import.meta.env.VITE_API_URL.trim();
    return envUrl.endsWith('/api') ? envUrl : `${envUrl.replace(/\/+$/, '')}/api`;
  }

  // 2. User-configured custom backend stored in localStorage
  try {
    const custom = localStorage.getItem('sahakar_custom_backend');
    if (custom && custom.trim()) {
      return custom.trim();
    }
  } catch {
    // ignore storage errors
  }

  // 3. In browser environments:
  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    const protocol = window.location.protocol;
    const isCapacitorNative =
      protocol === 'capacitor:' ||
      protocol === 'file:' ||
      Boolean(window.Capacitor?.isNativePlatform?.());
    if (isCapacitorNative) {
      return RENDER_BACKEND;
    }
    if (host === 'localhost' || host === '127.0.0.1' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return '/api';
    }
    return RENDER_BACKEND;
  }

  return '/api';
};

export const buildApiUrl = (path) => {
  const base = getSavedBackendUrl().replace(/\/+$/, '');
  const cleanPath = String(path || '').startsWith('/') ? path : `/${path}`;
  return `${base}${cleanPath}`;
};

export const getAuthHeaders = (extra = {}) => {
  try {
    const token = localStorage.getItem('sahakar_token');
    return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
  } catch {
    return { ...extra };
  }
};

export const setSavedBackendUrl = (url) => {
  try {
    if (url) {
      localStorage.setItem('sahakar_custom_backend', url.trim());
    } else {
      localStorage.removeItem('sahakar_custom_backend');
    }
  } catch {
    // ignore storage errors
  }
};
