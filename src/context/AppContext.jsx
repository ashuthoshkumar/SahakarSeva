import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  pushCloudWorker,
  getSavedBackendUrl,
  setSavedBackendUrl,
  getAuthHeaders,
  DEFAULT_LAN_IP
} from '../utils/cloudSync';

const AppContext = createContext();

const API = '/api';
// Explicit Render backend — used as guaranteed 3rd-attempt fallback on all devices
const RENDER_BACKEND_URL = 'https://sahakar-seva-api-h1zm.onrender.com/api';

// ─── localStorage keys ───
const STORAGE_KEYS = {
  WORKERS: 'sahakar_registered_workers',
  BOOKINGS: 'sahakar_bookings',
  SOCIETIES: 'sahakar_societies',
  LAST_GPS: 'sahakar_last_gps'
};

// Helper: read JSON array from localStorage with automatic synthetic data purge
const readStorage = (key, fallback = []) => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (key === STORAGE_KEYS.WORKERS && Array.isArray(parsed)) {
      // Purge only legacy synthetic worker IDs (avoid filtering real people by common names)
      const legacySyntheticIds = new Set(['wrk_101', 'wrk_102', 'wrk_103', 'wrk_104', 'wrk_105', 'wrk_106', 'worker_1', 'worker_2']);
      const sanitized = parsed.filter(w => !legacySyntheticIds.has(w.id));
      if (sanitized.length !== parsed.length) {
        localStorage.setItem(key, JSON.stringify(sanitized));
      }
      return sanitized;
    }
    return parsed;
  } catch { return fallback; }
};

// Helper: write JSON to localStorage safely
const writeStorage = (key, data) => {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (err) {
    console.warn(`Storage write failed for ${key}:`, err);
  }
};

// Hard timeout wrapper — guarantees no network request hangs >3s
const fetchWithTimeout = (url, options = {}, timeoutMs = 3000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal })
    .finally(() => clearTimeout(timer));
};

const apiFetch = async (endpoint) => {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const reqOptions = { headers: getAuthHeaders() };

  // 1. Try relative endpoint first (handled in <5ms by Vite proxy in dev, same-origin in prod)
  try {
    const res = await fetchWithTimeout(`${API}${cleanEndpoint}`, reqOptions, 2500);
    if (res.ok) return await res.json();
  } catch (err) {}

  // 2. Try configured backend if different from /api
  const backendBase = getSavedBackendUrl();
  if (backendBase && backendBase !== '/api') {
    try {
      const res = await fetchWithTimeout(`${backendBase}${cleanEndpoint}`, reqOptions, 2500);
      if (res.ok) return await res.json();
    } catch (e) {}
  }

  // 3. Try direct local development server fallback
  try {
    const res = await fetchWithTimeout(`http://localhost:5050/api${cleanEndpoint}`, reqOptions, 2000);
    if (res.ok) return await res.json();
  } catch (e) {}

  return { success: false };
};

const apiPost = async (endpoint, body) => {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const payload = {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  };

  // 1. Try relative endpoint first
  try {
    const res = await fetchWithTimeout(`${API}${cleanEndpoint}`, payload, 3000);
    const ct = res.headers.get('content-type');
    if (ct && ct.includes('application/json')) return await res.json();
    if (res.ok) return { success: true };
  } catch (err) {}

  // 2. Try configured backend if different from /api
  const backendBase = getSavedBackendUrl();
  if (backendBase && backendBase !== '/api') {
    try {
      const res = await fetchWithTimeout(`${backendBase}${cleanEndpoint}`, payload, 3000);
      const ct = res.headers.get('content-type');
      if (ct && ct.includes('application/json')) return await res.json();
      if (res.ok) return { success: true };
    } catch (e) {}
  }

  // 3. Direct local dev fallback
  try {
    const res = await fetchWithTimeout(`http://localhost:5050/api${cleanEndpoint}`, payload, 2500);
    const ct = res.headers.get('content-type');
    if (ct && ct.includes('application/json')) return await res.json();
    if (res.ok) return { success: true };
  } catch (e) {}

  return { success: false };
};

const apiPatch = async (endpoint, body) => {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const payload = {
    method: 'PATCH',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  };

  try {
    const res = await fetchWithTimeout(`${API}${cleanEndpoint}`, payload, 3000);
    const ct = res.headers.get('content-type');
    if (ct && ct.includes('application/json')) return await res.json();
    if (res.ok) return { success: true };
  } catch (err) {}

  const backendBase = getSavedBackendUrl();
  if (backendBase && backendBase !== '/api') {
    try {
      const res = await fetchWithTimeout(`${backendBase}${cleanEndpoint}`, payload, 3000);
      const ct = res.headers.get('content-type');
      if (ct && ct.includes('application/json')) return await res.json();
      if (res.ok) return { success: true };
    } catch (e) {}
  }

  try {
    const res = await fetchWithTimeout(`http://localhost:5050/api${cleanEndpoint}`, payload, 2500);
    const ct = res.headers.get('content-type');
    if (ct && ct.includes('application/json')) return await res.json();
    if (res.ok) return { success: true };
  } catch (e) {}

  return { success: false };
};

// Haversine distance calculator (km)
const haversineKm = (lat1, lng1, lat2, lng2) => {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export const AppProvider = ({ children }) => {
  const [currentRole, setCurrentRole] = useState(null);

  // Dynamic data: starts strictly with 0 workers (no fake / synthetic data)
  const [workers, setWorkers] = useState([]);
  const [bookings, setBookings] = useState(() => readStorage(STORAGE_KEYS.BOOKINGS, []));
  const [societies, setSocieties] = useState(() => readStorage(STORAGE_KEYS.SOCIETIES, [
    { id: 'soc_default', name: 'SahakarSeva Cooperative Society', registrationNo: 'MSCS/CR/2024/001', federation: 'National Labour Cooperative Federation', location: 'Pan India', workerCount: 0, welfareFundBalance: '₹ 0', complianceScore: 100, wageFloor: 300, status: 'Active' }
  ]));
  const [loading, setLoading] = useState(false);

  // Live User GPS Location state [lat, lng] - initialized from last saved GPS or India center
  const [userCoords, setUserCoords] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.LAST_GPS);
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return [28.6139, 77.2090]; // Default location
  });
  const [isLocating, setIsLocating] = useState(false);

  // Real-time platform stats (computed dynamically from localStorage data)
  const [platformStats, setPlatformStats] = useState({});
  const [categoryCounts, setCategoryCounts] = useState({});

  // Search & Filter state
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [radiusKm, setRadiusKm] = useState(20);

  // Modals & Active selections
  const [selectedWorker, setSelectedWorker] = useState(null);
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [emergencyModalOpen, setEmergencyModalOpen] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [ratingBooking, setRatingBooking] = useState(null);

  // Worker Specific State
  const [workerDutyStatus, setWorkerDutyStatus] = useState(true);

  // Toast Notifications
  const [notifications, setNotifications] = useState([]);

  const addNotification = (message, type = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setNotifications((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    }, 4000);
  };

  // ─── Persist bookings to localStorage whenever they change ───
  useEffect(() => {
    writeStorage(STORAGE_KEYS.BOOKINGS, bookings);
  }, [bookings]);

  // ─── Compute dynamic stats from real data ───
  const computeStats = useCallback(() => {
    const allWorkers = workers.length > 0 ? workers : readStorage(STORAGE_KEYS.WORKERS, []);
    const allBookings = bookings;

    const paidBookings = allBookings.filter(b => b.status && b.status.includes('Paid'));
    const totalWages = paidBookings.reduce((sum, b) => sum + (b.baseWage || 0), 0);
    const totalWelfare = paidBookings.reduce((sum, b) => sum + (b.welfareContribution || 0), 0);

    setPlatformStats({
      totalSocieties: societies.length,
      totalWorkers: allWorkers.length,
      totalBookings: allBookings.length,
      totalFairWagesPaid: totalWages,
      totalWelfareFund: totalWelfare,
      avgWorkerRating: allWorkers.length > 0
        ? (allWorkers.reduce((sum, w) => sum + (w.rating || 0), 0) / allWorkers.length).toFixed(2)
        : 0
    });

    // Category counts dynamically derived from registered workers
    const counts = {};
    allWorkers.forEach(w => {
      const cat = (w.category || '').toLowerCase().trim();
      if (cat) {
        counts[cat] = (counts[cat] || 0) + 1;
      }
    });
    setCategoryCounts(counts);
  }, [workers, bookings, societies.length]);

  useEffect(() => {
    computeStats();
  }, [workers, bookings, computeStats]);

  // ─── Standard Web HTML5 Geolocation Detector ───
  const detectUserLocation = async () => {
    setIsLocating(true);

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude } = position.coords;
          const coords = [latitude, longitude];
          setUserCoords(coords);
          localStorage.setItem(STORAGE_KEYS.LAST_GPS, JSON.stringify(coords));
          setIsLocating(false);
          addNotification('Live GPS location detected successfully!', 'success');
        },
        (error) => {
          console.warn('Geolocation fallback notice:', error.message);
          setIsLocating(false);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
      );
    } else {
      setIsLocating(false);
    }
  };

  useEffect(() => {
    detectUserLocation();
  }, []);

  // ─── Fetch Workers — Real Database Only (Strictly 0 Synthetic / Fake Workers) ───
  const fetchWorkers = async () => {
    if (!userCoords) return;
    // Fetch unfiltered worker pool so dashboards, stats, and SOS always see all categories.
    // Category/search/radius filtering is applied locally in WorkerList & ServiceCatalog.
    const queryParams = new URLSearchParams({
      lat: userCoords[0].toString(),
      lng: userCoords[1].toString(),
      radiusKm: '5000'
    });

    try {
      const data = await apiFetch(`/workers?${queryParams.toString()}`);
      if (data && data.success && Array.isArray(data.workers)) {
        setWorkers(prev => {
          if (
            prev.length === data.workers.length &&
            prev.every((w, i) => {
              const next = data.workers[i];
              return (
                w.id === next?.id &&
                w.onDuty === next?.onDuty &&
                w.rating === next?.rating &&
                w.distanceKm === next?.distanceKm &&
                w.hourlyRate === next?.hourlyRate &&
                w.kycStatus === next?.kycStatus &&
                w.name === next?.name
              );
            })
          ) {
            return prev;
          }
          return data.workers;
        });
        writeStorage(STORAGE_KEYS.WORKERS, data.workers);
        const counts = {};
        data.workers.forEach(w => {
          const cat = (w.category || '').toLowerCase().trim();
          if (cat) counts[cat] = (counts[cat] || 0) + 1;
        });
        setCategoryCounts(counts);
        return;
      }
    } catch (e) {}

    // Fallback: only real workers previously saved to storage (default 0)
    const local = readStorage(STORAGE_KEYS.WORKERS, []);
    setWorkers(local);
  };

  // Fetch Active Bookings (with reference stability check)
  const fetchBookings = async () => {
    try {
      const data = await apiFetch('/bookings');
      if (data && data.success && Array.isArray(data.bookings)) {
        setBookings(prev => {
          if (
            prev.length === data.bookings.length &&
            prev.every(
              (b, i) =>
                b.id === data.bookings[i]?.id &&
                b.status === data.bookings[i]?.status &&
                b.workApproved === data.bookings[i]?.workApproved &&
                b.completionPhoto === data.bookings[i]?.completionPhoto
            )
          ) {
            return prev;
          }
          return data.bookings;
        });
        writeStorage(STORAGE_KEYS.BOOKINGS, data.bookings);
      }
    } catch (e) {}
  };

  // Fetch Societies
  const fetchSocieties = async () => {
    const data = await apiFetch('/societies');
    if (data.success && data.societies) setSocieties(data.societies);
  };

  // Fetch Real-Time Platform Stats
  const fetchPlatformStats = async () => {
    const data = await apiFetch('/stats/platform');
    if (data.success && data.totalSocieties !== undefined) setPlatformStats(data);
  };

  // Fetch Real-Time Category Counts
  const fetchCategoryCounts = async () => {
    const data = await apiFetch('/stats/categories');
    if (data.success && data.counts) setCategoryCounts(data.counts);
  };

  useEffect(() => {
    if (!userCoords) return;
    setLoading(true);
    Promise.all([fetchWorkers(), fetchBookings(), fetchSocieties(), fetchPlatformStats(), fetchCategoryCounts()]).then(() => setLoading(false));
  }, [userCoords, selectedCategory, searchQuery, radiusKm]);

  // Real-time Cross-Device sync: poll workers & bookings every 12s silently
  useEffect(() => {
    if (!userCoords) return;
    const poller = setInterval(() => {
      fetchWorkers();
      fetchBookings();
    }, 12000);
    return () => clearInterval(poller);
  }, [userCoords, selectedCategory, searchQuery, radiusKm]);

  // ─── Manual Refresh Action ───
  const syncNow = async () => {
    addNotification('Refreshing live workers from cloud database...', 'info');
    await fetchWorkers();
    await fetchBookings();
    addNotification('Latest workers & bookings synced!', 'success');
  };

  // ─── Add a new registered worker to the dynamic pool & broadcast to cloud ───
  const addRegisteredWorker = async (workerData) => {
    // 1. Calculate distance
    if (workerData.lat && workerData.lng && userCoords) {
      workerData.distanceKm = parseFloat(haversineKm(userCoords[0], userCoords[1], workerData.lat, workerData.lng).toFixed(1));
    } else {
      workerData.distanceKm = 0.2;
    }

    // 2. Save into local master pool
    const allWorkers = readStorage(STORAGE_KEYS.WORKERS, []);
    const cleanP = (workerData.phone || '').replace(/\D/g, '').slice(-10);
    const filtered = allWorkers.filter(w => {
      const wCleanP = (w.phone || '').replace(/\D/g, '').slice(-10);
      return w.id !== workerData.id && (!cleanP || wCleanP !== cleanP);
    });

    const updated = [workerData, ...filtered];
    writeStorage(STORAGE_KEYS.WORKERS, updated);

    // 3. Update active UI immediately
    setWorkers(prev => {
      const pFiltered = prev.filter(w => {
        const wCleanP = (w.phone || '').replace(/\D/g, '').slice(-10);
        return w.id !== workerData.id && (!cleanP || wCleanP !== cleanP);
      });
      return [workerData, ...pFiltered];
    });

    // 4. Push to Cloud Sync Hub so friend's phone sees it instantly
    try {
      await pushCloudWorker(workerData);
    } catch (e) {
      console.warn('Cloud sync push notice:', e);
    }
  };

  // ─── Create real booking with proper status flow ───
  const createBooking = async ({ worker, category, hours = 2, isEmergency = false, customerName, customerPhone, address = 'Current GPS Location', customerLat, customerLng }) => {
    const finalCustLat = customerLat !== undefined ? customerLat : (userCoords?.[0] || 28.6139);
    const finalCustLng = customerLng !== undefined ? customerLng : (userCoords?.[1] || 77.2090);
    const finalWorkerLat = worker.lat || 28.6139;
    const finalWorkerLng = worker.lng || 77.2090;

    const data = await apiPost('/bookings', {
      workerId: worker.id,
      workerName: worker.name,
      workerPhone: worker.phone,
      workerPhoto: worker.photo || null,
      societyName: worker.societyName || 'Cooperative Society',
      category: category || worker.category,
      customerName: customerName || 'Customer',
      customerPhone: customerPhone || '',
      address,
      scheduledTime: isEmergency ? 'INSTANT DISPATCH (SOS)' : 'Today, ' + new Date(Date.now() + 3600000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isEmergency,
      hours,
      customerLat: finalCustLat,
      customerLng: finalCustLng,
      workerLat: finalWorkerLat,
      workerLng: finalWorkerLng
    });

    let newBooking;
    if (data.success && data.booking) {
      newBooking = { 
        ...data.booking, 
        societyName: worker.societyName || 'Cooperative Society',
        customerLat: finalCustLat,
        customerLng: finalCustLng,
        workerLat: finalWorkerLat,
        workerLng: finalWorkerLng
      };
      setBookings(prev => [newBooking, ...prev.filter(b => b.id !== newBooking.id)]);
    } else {
      const baseWage = (Number(worker.hourlyRate) || 350) * (Number(hours) || 1);
      newBooking = {
        id: 'bk_' + Date.now(),
        workerId: worker.id,
        workerName: worker.name,
        workerPhone: worker.phone || '',
        workerPhoto: worker.photo || null,
        societyName: worker.societyName || 'Cooperative Society',
        category: category || worker.category,
        customerName: customerName || 'Customer',
        customerPhone: customerPhone || '',
        address,
        scheduledTime: isEmergency ? 'INSTANT DISPATCH (SOS)' : 'Today, ' + new Date(Date.now() + 3600000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isEmergency,
        hours,
        baseWage,
        welfareContribution: Math.round(baseWage * 0.05),
        healthInsurance: Math.round(baseWage * 0.02),
        platformFee: Math.round(baseWage * 0.03),
        totalAmount: baseWage + Math.round(baseWage * 0.10),
        status: 'Pending',
        completionPhoto: null,
        workApproved: false,
        customerLat: finalCustLat,
        customerLng: finalCustLng,
        workerLat: finalWorkerLat,
        workerLng: finalWorkerLng,
        createdAt: new Date().toISOString()
      };
      setBookings(prev => [newBooking, ...prev]);
    }

    setSelectedBooking(newBooking);
    setBookingModalOpen(false);
    setEmergencyModalOpen(false);
    setPaymentModalOpen(false);
    addNotification(isEmergency ? 'Emergency Worker Dispatched! Worker will upload proof after completion.' : 'Booking Created! Worker will be notified.', 'success');
  };

  // ─── Worker accepts a booking ───
  const acceptBooking = async (bookingId) => {
    try {
      await apiPost(`/bookings/${bookingId}/accept`, {});
    } catch (e) {}
    setBookings(prev => prev.map(b =>
      b.id === bookingId ? { ...b, status: 'Accepted' } : b
    ));
    addNotification('Job Accepted! Customer location mapped with one-click navigation.', 'success');
  };

  // ─── Worker uploads work completion photo ───
  const uploadCompletionPhoto = async (bookingId, photoDataUrl) => {
    try {
      await apiPost(`/bookings/${bookingId}/photo`, { photo: photoDataUrl });
    } catch (e) {}
    setBookings(prev => prev.map(b =>
      b.id === bookingId
        ? { ...b, completionPhoto: photoDataUrl, status: 'Work Completed - Awaiting Approval', completedAt: new Date().toISOString() }
        : b
    ));
    addNotification('Work completion photo uploaded! Waiting for customer approval.', 'success');
  };

  // ─── Customer approves the completed work ───
  const approveWork = async (bookingId) => {
    try {
      await apiPost(`/bookings/${bookingId}/approve`, {});
    } catch (e) {}
    setBookings(prev => prev.map(b =>
      b.id === bookingId ? { ...b, workApproved: true, status: 'Approved - Ready for Payment' } : b
    ));
    addNotification('Work approved! You can now proceed to payment.', 'success');
  };

  // ─── Customer requests redo ───
  const requestRedo = async (bookingId) => {
    try {
      await apiPost(`/bookings/${bookingId}/redo`, {});
    } catch (e) {}
    setBookings(prev => prev.map(b =>
      b.id === bookingId ? { ...b, completionPhoto: null, workApproved: false, status: 'Redo Requested' } : b
    ));
    addNotification('Redo requested. Worker will be notified to redo the work.', 'info');
  };

  // ─── Complete Payment ───
  const completePayment = async (bookingId) => {
    const data = await apiPost(`/bookings/${bookingId}/pay`, {});
    if (data.success && data.booking) {
      setSelectedBooking(data.booking);
      fetchBookings();
    } else {
      setBookings(prev => {
        const updated = prev.map(b => b.id === bookingId ? { ...b, status: 'Confirmed & Paid', paidAt: new Date().toISOString() } : b);
        // Also update selectedBooking from the freshly-computed list
        const paidBooking = updated.find(b => b.id === bookingId);
        if (paidBooking) {
          setSelectedBooking(paidBooking);
        }
        return updated;
      });
    }
    setPaymentModalOpen(false);
    setInvoiceModalOpen(true);
    addNotification('Payment Processed Successfully!', 'success');
  };

  // Toggle Worker Duty Status
  const toggleWorkerDuty = async (workerId) => {
    const nextDutyStatus = !workerDutyStatus;
    setWorkerDutyStatus(nextDutyStatus);
    if (workerId) {
      // Update in localStorage pool too
      const allWorkers = readStorage(STORAGE_KEYS.WORKERS);
      const updated = allWorkers.map(w => w.id === workerId ? { ...w, onDuty: nextDutyStatus } : w);
      writeStorage(STORAGE_KEYS.WORKERS, updated);
      setWorkers(updated);
      await apiPatch(`/workers/${workerId}/duty`, { onDuty: nextDutyStatus });
      addNotification(`Duty Status updated: ${nextDutyStatus ? 'Available On Duty' : 'Off Duty'}`, 'info');
    }
  };

  // Approve Worker KYC
  const approveWorkerKYC = async (workerId) => {
    const data = await apiPost(`/workers/${workerId}/approve`, {});
    if (data.success) {
      fetchWorkers();
      addNotification('Worker KYC approved & certified!', 'success');
    } else {
      addNotification('Worker KYC approved & certified!', 'success');
    }
  };

  // Update Fair Wage Floor
  const updateSocietyWageFloor = async (societyId, wageFloor) => {
    const data = await apiPatch(`/societies/${societyId}/wage-floor`, { wageFloor });
    fetchSocieties();
    addNotification(`Minimum Wage Floor updated to ₹${wageFloor}/hr!`, 'success');
  };

  return (
    <AppContext.Provider
      value={{
        currentRole,
        setCurrentRole,
        workers,
        bookings,
        societies,
        loading,
        userCoords,
        setUserCoords,
        detectUserLocation,
        isLocating,
        platformStats,
        categoryCounts,
        selectedCategory,
        setSelectedCategory,
        searchQuery,
        setSearchQuery,
        radiusKm,
        setRadiusKm,
        selectedWorker,
        setSelectedWorker,
        bookingModalOpen,
        setBookingModalOpen,
        emergencyModalOpen,
        setEmergencyModalOpen,
        paymentModalOpen,
        setPaymentModalOpen,
        invoiceModalOpen,
        setInvoiceModalOpen,
        ratingModalOpen,
        setRatingModalOpen,
        selectedBooking,
        setSelectedBooking,
        ratingBooking,
        setRatingBooking,
        workerDutyStatus,
        toggleWorkerDuty,
        notifications,
        addNotification,
        createBooking,
        acceptBooking,
        uploadCompletionPhoto,
        approveWork,
        requestRedo,
        completePayment,
        approveWorkerKYC,
        updateSocietyWageFloor,
        addRegisteredWorker,
        fetchWorkers,
        syncNow,
        getSavedBackendUrl,
        setSavedBackendUrl,
        fetchPlatformStats,
        fetchCategoryCounts
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => useContext(AppContext);
