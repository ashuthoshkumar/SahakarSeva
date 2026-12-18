// ─── SahakarSeva Multi-Device Cloud & Peer Synchronization Hub ───
// Enables instant real-time worker and account sharing across multiple phones,
// even when running standalone APKs on different cellular/Wi-Fi networks.

const CLOUD_API_BASE = 'https://api.restful-api.dev/objects';
export const CLOUD_WORKERS_ID = 'ff808181a067127101a0763bde2c2728';
export const CLOUD_ACCOUNTS_ID = 'ff808181a067127101a0763bded52729';

// Default candidate backend URLs
export const DEFAULT_LAN_IP = '127.0.0.1';

// ─── Production Render backend URL — used when deployed without proxy ───
const RENDER_BACKEND = 'https://sahakar-seva-api-h1zm.onrender.com/api';

export const getSavedBackendUrl = () => {
  // 1. Highest priority: explicitly configured env var (Vercel / production deployment)
  if (import.meta.env && import.meta.env.VITE_API_URL) {
    const envUrl = import.meta.env.VITE_API_URL.trim();
    return envUrl.endsWith('/api') ? envUrl : `${envUrl.replace(/\/+$/, '')}/api`;
  }

  // 2. User-configured custom backend stored in localStorage (ignore obsolete LAN IP)
  try {
    const custom = localStorage.getItem('sahakar_custom_backend');
    if (custom && custom.trim() && !custom.includes('192.168.7.8')) {
      return custom.trim();
    } else if (custom && custom.includes('192.168.7.8')) {
      localStorage.removeItem('sahakar_custom_backend');
    }
  } catch (e) {}

  // 3. In browser environments:
  if (typeof window !== 'undefined' && window.location) {
    const host = window.location.hostname;
    const protocol = window.location.protocol;
    // Capacitor Android/iOS WebView loads from capacitor:// or https://localhost with no Vite proxy
    const isCapacitorNative =
      protocol === 'capacitor:' ||
      protocol === 'file:' ||
      Boolean(window.Capacitor?.isNativePlatform?.());
    if (isCapacitorNative) {
      return RENDER_BACKEND;
    }
    // On localhost / 127.0.0.1 or same-origin dev server: use relative /api (handled by Vite proxy)
    if (host === 'localhost' || host === '127.0.0.1') {
      return '/api';
    }
    // On a LAN IP (e.g. phone/tablet on same WiFi accessing dev server):
    // Vite dev server proxies /api directly to Express backend
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return '/api';
    }
    // On a cloud deployment (Vercel without rewrite), use Render backend
    return RENDER_BACKEND;
  }

  // 4. Default fallback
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
  } catch (e) {}
};

// ─── Fetch Workers from Cloud Hub (merges instead of overwriting on push) ───
export const fetchCloudWorkers = async () => {
  try {
    const res = await fetch(`${CLOUD_API_BASE}/${CLOUD_WORKERS_ID}`, {
      cache: 'no-store'
    });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.data?.workers) ? json.data.workers : [];
  } catch {
    return [];
  }
};

// ─── Push a New Registered Worker to Cloud Hub (sanitized, non-destructive merge) ───
export const pushCloudWorker = async (worker) => {
  if (!worker || !worker.id) return false;
  try {
    const existing = await fetchCloudWorkers();
    // Never publish sensitive credentials or Aadhaar numbers to public endpoints
    const { password: _pw, aadhaarNo: _aad, ...safeWorker } = worker;
    const cleanP = (safeWorker.phone || '').replace(/\D/g, '').slice(-10);
    const filtered = existing.filter(w => {
      const wCleanP = (w.phone || '').replace(/\D/g, '').slice(-10);
      return w.id !== safeWorker.id && (!cleanP || wCleanP !== cleanP);
    });

    const payload = [safeWorker, ...filtered].slice(0, 100); // keep up to 100 latest

    await fetch(`${CLOUD_API_BASE}/${CLOUD_WORKERS_ID}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'SahakarSeva_Shared_Workers_Registry',
        data: { workers: payload, updatedAt: new Date().toISOString() }
      })
    });
    return true;
  } catch (err) {
    console.warn('Cloud worker publish notice:', err.message);
    return false;
  }
};

// ─── Fetch Accounts from Public Cloud Hub ───
export const fetchCloudAccounts = async () => {
  try {
    const res = await fetch(`${CLOUD_API_BASE}/${CLOUD_ACCOUNTS_ID}`, {
      cache: 'no-store'
    });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.data?.accounts) ? json.data.accounts : [];
  } catch (err) {
    return [];
  }
};

// ─── Push a New Registered Account to Cloud Hub (stripped of passwords & Aadhaar) ───
export const pushCloudAccount = async (account) => {
  if (!account || !account.phone) return false;
  try {
    const { password: _pw, aadhaarNo: _aad, passwordHash: _pwh, ...safeAccount } = account;
    const existing = await fetchCloudAccounts();
    const cleanP = (safeAccount.phone || '').replace(/\D/g, '').slice(-10);
    const filtered = existing.filter(a => {
      const aCleanP = (a.phone || '').replace(/\D/g, '').slice(-10);
      return (!cleanP || aCleanP !== cleanP) && (safeAccount.email ? a.email !== safeAccount.email : true);
    });

    const payload = [safeAccount, ...filtered].slice(0, 100);

    await fetch(`${CLOUD_API_BASE}/${CLOUD_ACCOUNTS_ID}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'SahakarSeva_Shared_Accounts_Registry',
        data: { accounts: payload, updatedAt: new Date().toISOString() }
      })
    });
    return true;
  } catch (err) {
    return false;
  }
};
