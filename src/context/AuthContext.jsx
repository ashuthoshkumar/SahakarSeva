import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  validatePhoneNumber,
  validatePassword,
  validateEmail,
  validateFullName,
  validateAadhaar,
  validateHourlyRate
} from '../utils/validation';
import {
  api,
  ApiError,
  getAccessToken,
  getRefreshToken,
  setTokens,
  clearTokens,
  setUnauthorizedHandler
} from '../lib/api';

const AuthContext = createContext();

const USER_KEY = 'sahakar_local_user';
const MAX_WAKE_MS = 60000;

function saveUserCache(u) {
  try {
    if (u) {
      localStorage.setItem(USER_KEY, JSON.stringify(u));
    } else {
      localStorage.removeItem(USER_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem(USER_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [token, setToken] = useState(() => getAccessToken() || null);
  const [loading, setLoading] = useState(true);
  const [serverUnreachable, setServerUnreachable] = useState(false);
  const [wakeMessage, setWakeMessage] = useState('');
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState('login');

  const clearSession = useCallback(() => {
    clearTokens();
    saveUserCache(null);
    setToken(null);
    setUser(null);
  }, []);

  // Register automatic 401 handler on centralized API client
  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const tryRefreshSession = useCallback(async () => {
    const rt = getRefreshToken();
    if (!rt) return false;
    try {
      const data = await api.post('/auth/refresh', { refreshToken: rt }, { skipAuth: true, skipUnauthorizedHandler: true });
      if (data?.success && data.token) {
        setTokens({ token: data.token, refreshToken: data.refreshToken || rt });
        setToken(data.token);
        if (data.user) {
          setUser(data.user);
          saveUserCache(data.user);
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  const verifySession = useCallback(async () => {
    const savedToken = getAccessToken();
    if (!savedToken) {
      setLoading(false);
      setServerUnreachable(false);
      return;
    }

    setLoading(true);
    setServerUnreachable(false);
    setWakeMessage('');

    const startedAt = Date.now();
    let attempt = 0;

    while (Date.now() - startedAt < MAX_WAKE_MS) {
      try {
        const data = await api.get('/auth/me', { retry: 0, skipUnauthorizedHandler: true });
        if (data?.success && data.user) {
          setUser(data.user);
          saveUserCache(data.user);
          setServerUnreachable(false);
          setWakeMessage('');
          setLoading(false);
          return;
        }
        break;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          const refreshed = await tryRefreshSession();
          if (!refreshed) {
            clearSession();
          }
          setLoading(false);
          return;
        }
        if (err instanceof ApiError && err.isNetworkError) {
          attempt += 1;
          const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
          if (Date.now() - startedAt >= MAX_WAKE_MS - 3000) {
            setServerUnreachable(true);
            setWakeMessage('Server unreachable. Please retry.');
            setLoading(false);
            return;
          }
          setWakeMessage(`Server is waking up... retrying (${elapsedSec}s / 60s)`);
          await new Promise((r) => setTimeout(r, Math.min(3000 + attempt * 1000, 6000)));
          continue;
        }
        break;
      }
    }

    setLoading(false);
  }, [clearSession, tryRefreshSession]);

  useEffect(() => {
    verifySession();
  }, [verifySession]);

  // ─── Login (server-only, no offline fallback) ───
  const login = async (loginInput, password) => {
    const cleanInput = (loginInput || '').trim().toLowerCase();
    const cleanPass = password || '';

    if (!cleanInput || !cleanPass) {
      return { success: false, error: 'Please enter both Phone/Email and Password.' };
    }

    try {
      const data = await api.post(
        '/auth/login',
        { loginInput: cleanInput, password: cleanPass },
        { skipAuth: true }
      );
      if (data?.success && data.token) {
        setTokens({ token: data.token, refreshToken: data.refreshToken });
        setToken(data.token);
        setUser(data.user);
        saveUserCache(data.user);
        setServerUnreachable(false);
        setIsAuthModalOpen(false);
        return { success: true, message: data.message || `Welcome back, ${data.user.name}!` };
      }
      return { success: false, error: data?.error || 'Login failed.' };
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        setServerUnreachable(true);
        return {
          success: false,
          serverUnreachable: true,
          error: 'Server unreachable. Please ensure the backend is running and retry.'
        };
      }
      return { success: false, error: err?.message || 'Login failed.' };
    }
  };

  // ─── Customer Registration (server-only) ───
  const registerCustomer = async ({ name, phone, email, password }) => {
    const nameVal = validateFullName(name);
    if (!nameVal.isValid) return { success: false, error: nameVal.error };

    const phoneVal = validatePhoneNumber(phone);
    if (!phoneVal.isValid) return { success: false, error: phoneVal.error };

    const passVal = validatePassword(password);
    if (!passVal.isValid) return { success: false, error: passVal.error };

    const emailVal = validateEmail(email);
    if (!emailVal.isValid) return { success: false, error: emailVal.error };

    try {
      const data = await api.post(
        '/auth/register',
        {
          name: nameVal.normalizedName,
          phone: phoneVal.normalizedPhone,
          email: emailVal.normalizedEmail || undefined,
          password,
          role: 'customer'
        },
        { skipAuth: true }
      );
      if (data?.success && data.token) {
        setTokens({ token: data.token, refreshToken: data.refreshToken });
        setToken(data.token);
        setUser(data.user);
        saveUserCache(data.user);
        setServerUnreachable(false);
        setIsAuthModalOpen(false);
        return { success: true, message: data.message };
      }
      return {
        success: false,
        alreadyRegistered: Boolean(data?.alreadyRegistered),
        error: data?.error || 'Registration failed.'
      };
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        setServerUnreachable(true);
        return {
          success: false,
          serverUnreachable: true,
          error: 'Server unreachable. Please retry when connected.'
        };
      }
      return {
        success: false,
        alreadyRegistered: Boolean(err?.data?.alreadyRegistered),
        error: err?.message || 'Registration failed.'
      };
    }
  };

  // ─── Worker Registration (server-only; KYC fields always enforced server-side) ───
  const registerWorker = async ({
    name,
    phone,
    email,
    password,
    aadhaarNo,
    societyId,
    category,
    hourlyRate,
    lat,
    lng
  }) => {
    const nameVal = validateFullName(name);
    if (!nameVal.isValid) return { success: false, error: nameVal.error };

    const phoneVal = validatePhoneNumber(phone);
    if (!phoneVal.isValid) return { success: false, error: phoneVal.error };

    const aadhaarVal = validateAadhaar(aadhaarNo);
    if (!aadhaarVal.isValid) return { success: false, error: aadhaarVal.error };

    const rateVal = validateHourlyRate(hourlyRate);
    if (!rateVal.isValid) return { success: false, error: rateVal.error };

    const passVal = validatePassword(password);
    if (!passVal.isValid) return { success: false, error: passVal.error };

    const emailVal = validateEmail(email);
    if (!emailVal.isValid) return { success: false, error: emailVal.error };

    try {
      const payload = {
        name: nameVal.normalizedName,
        phone: phoneVal.normalizedPhone,
        email: emailVal.normalizedEmail || undefined,
        password,
        role: 'worker',
        aadhaarNo: aadhaarVal.normalizedAadhaar,
        societyId: societyId || 'soc_delhi_1',
        category: category || 'electrician',
        hourlyRate: rateVal.rateNumber
      };
      if (lat !== undefined && lat !== null && !Number.isNaN(Number(lat))) {
        payload.lat = Number(lat);
      }
      if (lng !== undefined && lng !== null && !Number.isNaN(Number(lng))) {
        payload.lng = Number(lng);
      }

      const data = await api.post('/auth/register', payload, { skipAuth: true });
      if (data?.success && data.token) {
        setTokens({ token: data.token, refreshToken: data.refreshToken });
        setToken(data.token);
        setUser(data.user);
        saveUserCache(data.user);
        setServerUnreachable(false);
        setIsAuthModalOpen(false);
        return { success: true, message: data.message, worker: data.worker };
      }
      return {
        success: false,
        alreadyRegistered: Boolean(data?.alreadyRegistered),
        error: data?.error || 'Worker registration failed.'
      };
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        setServerUnreachable(true);
        return {
          success: false,
          serverUnreachable: true,
          error: 'Server unreachable. Please retry when connected.'
        };
      }
      return {
        success: false,
        alreadyRegistered: Boolean(err?.data?.alreadyRegistered),
        error: err?.message || 'Worker registration failed.'
      };
    }
  };

  // ─── Logout (revokes refresh token on server) ───
  const logout = async () => {
    const rt = getRefreshToken();
    try {
      if (rt) {
        await api.post('/auth/logout', { refreshToken: rt }, { skipUnauthorizedHandler: true });
      }
    } catch {
      // Clear local session regardless of network error
    }
    clearSession();
  };

  const openAuthModal = (tab = 'login') => {
    setAuthModalTab(tab);
    setIsAuthModalOpen(true);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        serverUnreachable,
        wakeMessage,
        retryConnection: verifySession,
        isAuthModalOpen,
        setIsAuthModalOpen,
        authModalTab,
        setAuthModalTab,
        login,
        registerCustomer,
        registerWorker,
        logout,
        openAuthModal,
        isAuthenticated: Boolean(user)
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
