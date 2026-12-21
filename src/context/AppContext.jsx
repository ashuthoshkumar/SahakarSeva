import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getSavedBackendUrl, setSavedBackendUrl } from '../utils/cloudSync';
import { api, getAccessToken } from '../lib/api';

const AppContext = createContext();

const LAST_GPS_KEY = 'sahakar_last_gps';

export const AppProvider = ({ children }) => {
  const [currentRole, setCurrentRole] = useState(null);

  const [workers, setWorkers] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [societies, setSocieties] = useState([]);
  const [loading, setLoading] = useState(false);

  // Live User GPS Location state [lat, lng]
  const [userCoords, setUserCoords] = useState(() => {
    try {
      const saved = localStorage.getItem(LAST_GPS_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return [28.6139, 77.2090];
  });
  const [isLocating, setIsLocating] = useState(false);

  const [platformStats, setPlatformStats] = useState({});
  const [categoryCounts, setCategoryCounts] = useState({});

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

  const [workerDutyStatus, setWorkerDutyStatus] = useState(true);
  const [notifications, setNotifications] = useState([]);

  const addNotification = useCallback((message, type = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setNotifications((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    }, 4000);
  }, []);

  // ─── Geolocation Detector ───
  const detectUserLocation = useCallback(() => {
    setIsLocating(true);
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const coords = [position.coords.latitude, position.coords.longitude];
          setUserCoords(coords);
          try {
            localStorage.setItem(LAST_GPS_KEY, JSON.stringify(coords));
          } catch {
            // ignore
          }
          setIsLocating(false);
          addNotification('Live GPS location detected successfully!', 'success');
        },
        () => {
          setIsLocating(false);
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
      );
    } else {
      setIsLocating(false);
    }
  }, [addNotification]);

  useEffect(() => {
    detectUserLocation();
  }, [detectUserLocation]);

  // ─── Fetch Workers (public allowlisted endpoint) ───
  const fetchWorkers = useCallback(async () => {
    if (!userCoords) return;
    const queryParams = new URLSearchParams({
      lat: userCoords[0].toString(),
      lng: userCoords[1].toString(),
      radiusKm: '5000'
    });
    try {
      const data = await api.get(`/workers?${queryParams.toString()}`, { skipAuth: true });
      if (data?.success && Array.isArray(data.workers)) {
        setWorkers(data.workers);
        const counts = {};
        data.workers.forEach((w) => {
          const cat = (w.category || '').toLowerCase().trim();
          if (cat) counts[cat] = (counts[cat] || 0) + 1;
        });
        setCategoryCounts(counts);
      }
    } catch {
      // keep existing state on transient error
    }
  }, [userCoords]);

  // ─── Fetch Role-Scoped Bookings (authenticated only) ───
  const fetchBookings = useCallback(async () => {
    if (!getAccessToken()) {
      setBookings([]);
      return;
    }
    try {
      const data = await api.get('/bookings');
      if (data?.success && Array.isArray(data.bookings)) {
        setBookings(data.bookings);
      }
    } catch {
      // keep existing state on transient error
    }
  }, []);

  const fetchSocieties = useCallback(async () => {
    try {
      const data = await api.get('/societies', { skipAuth: true });
      if (data?.success && Array.isArray(data.societies)) {
        setSocieties(data.societies);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchPlatformStats = useCallback(async () => {
    try {
      const data = await api.get('/stats/platform', { skipAuth: true });
      if (data?.success && data.totalSocieties !== undefined) {
        setPlatformStats(data);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchCategoryCounts = useCallback(async () => {
    try {
      const data = await api.get('/stats/categories', { skipAuth: true });
      if (data?.success && data.counts) {
        setCategoryCounts(data.counts);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!userCoords) return;
    setLoading(true);
    Promise.all([
      fetchWorkers(),
      fetchBookings(),
      fetchSocieties(),
      fetchPlatformStats(),
      fetchCategoryCounts()
    ]).finally(() => setLoading(false));
  }, [userCoords, fetchWorkers, fetchBookings, fetchSocieties, fetchPlatformStats, fetchCategoryCounts]);

  // Poll live data every 12 s
  useEffect(() => {
    if (!userCoords) return;
    const poller = setInterval(() => {
      fetchWorkers();
      if (getAccessToken()) fetchBookings();
    }, 12000);
    return () => clearInterval(poller);
  }, [userCoords, fetchWorkers, fetchBookings]);

  const syncNow = async () => {
    addNotification('Syncing latest data from server...', 'info');
    await Promise.all([fetchWorkers(), fetchBookings(), fetchSocieties(), fetchPlatformStats()]);
    addNotification('Data synced!', 'success');
  };

  // Refresh worker list after registration (server is single source of truth)
  const addRegisteredWorker = async () => {
    await fetchWorkers();
  };

  // ─── Create booking (server derives customer identity & pricing) ───
  const createBooking = async ({
    worker,
    category,
    hours = 2,
    isEmergency = false,
    address = 'Current GPS Location',
    customerLat,
    customerLng
  }) => {
    const finalCustLat = customerLat !== undefined ? Number(customerLat) : userCoords?.[0] || 28.6139;
    const finalCustLng = customerLng !== undefined ? Number(customerLng) : userCoords?.[1] || 77.2090;

    try {
      const data = await api.post('/bookings', {
        workerId: worker.id,
        category: category || worker.category,
        address,
        scheduledTime: isEmergency
          ? 'INSTANT DISPATCH (SOS)'
          : 'Today, ' + new Date(Date.now() + 3600000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isEmergency: Boolean(isEmergency),
        hours: Number(hours) || 1,
        customerLat: finalCustLat,
        customerLng: finalCustLng
      });

      if (data?.success && data.booking) {
        setBookings((prev) => [data.booking, ...prev.filter((b) => b.id !== data.booking.id)]);
        setSelectedBooking(data.booking);
        setBookingModalOpen(false);
        setEmergencyModalOpen(false);
        setPaymentModalOpen(false);
        addNotification(
          isEmergency
            ? 'Emergency worker dispatched! Proof photo required on completion.'
            : 'Booking created! Waiting for worker acceptance.',
          'success'
        );
        return { success: true, booking: data.booking };
      }
      addNotification(data?.error || 'Failed to create booking.', 'error');
      return { success: false, error: data?.error || 'Failed to create booking.' };
    } catch (err) {
      addNotification(err?.message || 'Failed to create booking.', 'error');
      return { success: false, error: err?.message || 'Failed to create booking.' };
    }
  };

  // ─── Worker accepts a booking ───
  const acceptBooking = async (bookingId) => {
    try {
      const data = await api.post(`/bookings/${bookingId}/accept`, {});
      if (data?.success) {
        await fetchBookings();
        addNotification('Job accepted! Customer location unlocked.', 'success');
        return { success: true };
      }
      addNotification(data?.error || 'Could not accept booking.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Could not accept booking.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Worker uploads work completion photo ───
  const uploadCompletionPhoto = async (bookingId, photoDataUrl) => {
    try {
      const data = await api.post(`/bookings/${bookingId}/photo`, { photo: photoDataUrl });
      if (data?.success) {
        await fetchBookings();
        addNotification('Completion photo uploaded! Awaiting customer approval.', 'success');
        return { success: true };
      }
      addNotification(data?.error || 'Photo upload failed.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Photo upload failed.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Customer approves completed work ───
  const approveWork = async (bookingId) => {
    try {
      const data = await api.post(`/bookings/${bookingId}/approve`, {});
      if (data?.success) {
        await fetchBookings();
        addNotification('Work approved! Ready for payment.', 'success');
        return { success: true };
      }
      addNotification(data?.error || 'Approval failed.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Approval failed.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Customer requests redo ───
  const requestRedo = async (bookingId) => {
    try {
      const data = await api.post(`/bookings/${bookingId}/redo`, {});
      if (data?.success) {
        await fetchBookings();
        addNotification('Redo requested. Worker has been notified.', 'info');
        return { success: true };
      }
      addNotification(data?.error || 'Could not request redo.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Could not request redo.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Cancel booking ───
  const cancelBooking = async (bookingId, reason = 'Cancelled by user') => {
    try {
      const data = await api.post(`/bookings/${bookingId}/cancel`, { reason });
      if (data?.success) {
        await fetchBookings();
        addNotification('Booking cancelled.', 'info');
        return { success: true };
      }
      addNotification(data?.error || 'Could not cancel booking.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Could not cancel booking.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Real server-verified payment flow (Razorpay or labelled DEV demo provider) ───
  const createPaymentOrder = async (bookingId) => {
    return api.post(`/bookings/${bookingId}/payment-order`, {});
  };

  const verifyPayment = async (payload) => {
    const data = await api.post('/payments/verify', payload);
    if (data?.success && data.booking) {
      setSelectedBooking(data.booking);
      setBookings((prev) => prev.map((b) => (b.id === data.booking.id ? data.booking : b)));
      setPaymentModalOpen(false);
      setInvoiceModalOpen(true);
      addNotification('Payment verified and recorded on Nyaya Pramaan ledger!', 'success');
      return { success: true, booking: data.booking };
    }
    throw new Error(data?.error || 'Payment verification failed.');
  };

  // Legacy wrapper kept for callers: always goes through server payment-order + verify
  const completePayment = async (bookingId) => {
    try {
      const orderRes = await createPaymentOrder(bookingId);
      if (!orderRes?.success || !orderRes.order) {
        throw new Error(orderRes?.error || 'Could not create payment order.');
      }
      if (orderRes.provider === 'demo') {
        return await verifyPayment({
          bookingId,
          orderId: orderRes.order.id,
          paymentId: `pay_demo_${Date.now()}`,
          signature: orderRes.order.demoSignature
        });
      }
      throw new Error('Please complete payment using the Razorpay checkout dialog.');
    } catch (err) {
      addNotification(err?.message || 'Payment failed. Booking remains unpaid.', 'error');
      return { success: false, error: err?.message || 'Payment failed.' };
    }
  };

  // ─── Rate a paid booking ───
  const submitRating = async (bookingId, rating, comment = '') => {
    try {
      const data = await api.post(`/bookings/${bookingId}/rating`, { rating: Number(rating), comment });
      if (data?.success) {
        await Promise.all([fetchBookings(), fetchWorkers()]);
        addNotification('Thank you for rating your worker!', 'success');
        return { success: true, rating: data.rating };
      }
      addNotification(data?.error || 'Could not submit rating.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Could not submit rating.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Toggle Worker Duty Status (server-enforced owner/admin) ───
  const toggleWorkerDuty = async (workerId) => {
    if (!workerId) return { success: false };
    const nextDutyStatus = !workerDutyStatus;
    try {
      const data = await api.patch(`/workers/${workerId}/duty`, { onDuty: nextDutyStatus });
      if (data?.success) {
        setWorkerDutyStatus(nextDutyStatus);
        await fetchWorkers();
        addNotification(`Duty status: ${nextDutyStatus ? 'Available On Duty' : 'Off Duty'}`, 'info');
        return { success: true };
      }
      addNotification(data?.error || 'Could not update duty status.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Could not update duty status.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Approve Worker KYC (society admin / global admin only) ───
  const approveWorkerKYC = async (workerId) => {
    try {
      const data = await api.post(`/workers/${workerId}/approve`, {});
      if (data?.success) {
        await fetchWorkers();
        addNotification('Worker KYC approved & certified!', 'success');
        return { success: true };
      }
      addNotification(data?.error || 'KYC approval failed.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'KYC approval failed.', 'error');
      return { success: false, error: err?.message };
    }
  };

  // ─── Update Fair Wage Floor (society/global admin only) ───
  const updateSocietyWageFloor = async (societyId, wageFloor) => {
    try {
      const data = await api.patch(`/societies/${societyId}/wage-floor`, { wageFloor: Number(wageFloor) });
      if (data?.success) {
        await fetchSocieties();
        addNotification(`Minimum wage floor updated to ₹${wageFloor}/hr!`, 'success');
        return { success: true };
      }
      addNotification(data?.error || 'Failed to update wage floor.', 'error');
      return { success: false, error: data?.error };
    } catch (err) {
      addNotification(err?.message || 'Failed to update wage floor.', 'error');
      return { success: false, error: err?.message };
    }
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
        cancelBooking,
        createPaymentOrder,
        verifyPayment,
        completePayment,
        submitRating,
        approveWorkerKYC,
        updateSocietyWageFloor,
        addRegisteredWorker,
        fetchWorkers,
        fetchBookings,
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
