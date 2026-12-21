import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import {
  AlertTriangle, CheckCircle2, Clock, Search, ShieldAlert,
  MessageSquare, Filter, ArrowUpRight, UserCheck, X
} from 'lucide-react';

const STORAGE_KEY = 'sahakar_admin_complaints_v1';

const SEED_COMPLAINTS = [
  {
    id: 'CMP-2026-101',
    bookingId: 'BK-2026-402',
    category: 'Work Quality',
    priority: 'High',
    status: 'Open',
    raisedBy: 'Customer',
    reporterName: 'Anjali Verma',
    reporterPhone: '+91 98111 44552',
    workerName: 'Rajesh Sharma',
    societyName: 'Delhi NCR Shramik Sahakari Samiti Ltd.',
    summary: 'MCB tripped again 2 hours after switchboard repair. Requesting Suraksha Kavach free rework.',
    createdAt: '2026-12-18 14:20',
    resolutionNote: ''
  },
  {
    id: 'CMP-2026-102',
    bookingId: 'BK-2026-389',
    category: 'Payment / Escrow',
    priority: 'Medium',
    status: 'In Review',
    raisedBy: 'Worker',
    reporterName: 'Mohammed Arif',
    reporterPhone: '+91 98711 55678',
    workerName: 'Mohammed Arif',
    societyName: 'Delhi NCR Shramik Sahakari Samiti Ltd.',
    summary: 'Completion photo uploaded 18 hours ago; customer has not yet approved escrow release.',
    createdAt: '2026-12-17 19:05',
    resolutionNote: 'Society coordinator sent reminder SMS to customer.'
  },
  {
    id: 'CMP-2026-103',
    bookingId: 'BK-2026-355',
    category: 'Safety / Conduct',
    priority: 'Critical',
    status: 'Escalated',
    raisedBy: 'Worker',
    reporterName: 'Sunita Devi',
    reporterPhone: '+91 98334 55667',
    workerName: 'Sunita Devi',
    societyName: 'Delhi NCR Shramik Sahakari Samiti Ltd.',
    summary: 'Customer insisted on unscheduled exterior window cleaning without safety harness.',
    createdAt: '2026-12-16 11:40',
    resolutionNote: 'Escalated to Society Vigilance Officer; job paused safely.'
  },
  {
    id: 'CMP-2026-104',
    bookingId: 'BK-2026-312',
    category: 'Billing / Wage Floor',
    priority: 'Low',
    status: 'Resolved',
    raisedBy: 'Customer',
    reporterName: 'Rohit Kulkarni',
    reporterPhone: '+91 98220 33119',
    workerName: 'Harpreet Singh',
    societyName: 'Delhi NCR Shramik Sahakari Samiti Ltd.',
    summary: 'Clarification requested on the 5% Cooperative Welfare & 2% Ayushman fee breakdown.',
    createdAt: '2026-12-14 09:30',
    resolutionNote: 'Shared Nyaya Pramaan ledger link & itemized invoice; customer satisfied.'
  }
];

const STATUS_STYLES = {
  Open: 'bg-amber-100 text-amber-800 border-amber-200',
  'In Review': 'bg-blue-100 text-blue-800 border-blue-200',
  Escalated: 'bg-rose-100 text-rose-800 border-rose-200',
  Resolved: 'bg-emerald-100 text-emerald-800 border-emerald-200'
};

const PRIORITY_STYLES = {
  Critical: 'bg-red-600 text-white',
  High: 'bg-orange-100 text-orange-800',
  Medium: 'bg-sky-100 text-sky-800',
  Low: 'bg-slate-100 text-slate-600'
};

export const ComplaintsView = () => {
  const { addNotification } = useApp();
  const { user } = useAuth();

  const [complaints, setComplaints] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return SEED_COMPLAINTS;
  });

  const [statusFilter, setStatusFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(complaints));
    } catch {}
  }, [complaints]);

  const counts = useMemo(() => ({
    total: complaints.length,
    open: complaints.filter(c => c.status === 'Open').length,
    escalated: complaints.filter(c => c.status === 'Escalated').length,
    resolved: complaints.filter(c => c.status === 'Resolved').length
  }), [complaints]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return complaints.filter(c => {
      const matchStatus = statusFilter === 'All' || c.status === statusFilter;
      const matchSearch =
        !q ||
        c.id.toLowerCase().includes(q) ||
        (c.bookingId || '').toLowerCase().includes(q) ||
        (c.reporterName || '').toLowerCase().includes(q) ||
        (c.workerName || '').toLowerCase().includes(q) ||
        (c.category || '').toLowerCase().includes(q) ||
        (c.summary || '').toLowerCase().includes(q);
      return matchStatus && matchSearch;
    });
  }, [complaints, statusFilter, search]);

  const updateStatus = (id, nextStatus, note) => {
    setComplaints(prev =>
      prev.map(c =>
        c.id === id
          ? {
              ...c,
              status: nextStatus,
              resolutionNote: note !== undefined ? note : c.resolutionNote,
              resolvedBy: nextStatus === 'Resolved' ? (user?.name || 'Admin') : c.resolvedBy,
              updatedAt: new Date().toISOString().replace('T', ' ').slice(0, 16)
            }
          : c
      )
    );
    addNotification(`Dispute ${id} marked as ${nextStatus}.`, 'success');
    setSelected(null);
    setNoteDraft('');
  };

  return (
    <div className="space-y-6 font-sans">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="p-3.5 rounded-2xl bg-rose-50 text-rose-700 border border-rose-200">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900">
              Complaints & Disputes Resolution Desk
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Fair-hearing grievance redressal for customers & cooperative workers (Suraksha Kavach & ICA compliance)
            </p>
          </div>
        </div>
        <span className="px-3 py-1.5 rounded-full bg-slate-900 text-teal-300 text-xs font-bold self-start md:self-auto">
          {counts.open + counts.escalated} Action Required
        </span>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Cases', value: counts.total, icon: MessageSquare, color: 'text-slate-700 bg-slate-100' },
          { label: 'Open Disputes', value: counts.open, icon: Clock, color: 'text-amber-700 bg-amber-50' },
          { label: 'Escalated / Critical', value: counts.escalated, icon: AlertTriangle, color: 'text-rose-700 bg-rose-50' },
          { label: 'Resolved Cases', value: counts.resolved, icon: CheckCircle2, color: 'text-emerald-700 bg-emerald-50' }
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex items-center gap-3">
              <div className={`p-2.5 rounded-xl ${kpi.color}`}>
                <Icon className="w-5 h-5" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500">{kpi.label}</p>
                <p className="text-2xl font-black text-slate-900 leading-tight">{kpi.value}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Filters & Search */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="w-4 h-4 text-slate-400 mr-1" />
          {['All', 'Open', 'In Review', 'Escalated', 'Resolved'].map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                statusFilter === status
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {status}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, worker, issue..."
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>
      </div>

      {/* Complaints List */}
      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
            No complaints match the current filter.
          </div>
        ) : (
          filtered.map((c) => (
            <div
              key={c.id}
              className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm hover:border-teal-300 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-black text-slate-900">{c.id}</span>
                  <span className="text-[11px] font-mono text-slate-400">• {c.bookingId}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${STATUS_STYLES[c.status] || 'bg-slate-100 text-slate-700'}`}>
                    {c.status}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${PRIORITY_STYLES[c.priority] || 'bg-slate-100 text-slate-600'}`}>
                    {c.priority}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold">
                    {c.category}
                  </span>
                </div>

                <p className="text-sm font-semibold text-slate-800 leading-snug">{c.summary}</p>

                <div className="flex items-center gap-3 flex-wrap text-[11px] text-slate-500">
                  <span className="flex items-center gap-1">
                    <UserCheck className="w-3.5 h-3.5 text-teal-600" />
                    Raised by <strong>{c.raisedBy}</strong>: {c.reporterName}
                  </span>
                  <span>• Worker: <strong>{c.workerName}</strong></span>
                  <span>• {c.createdAt}</span>
                </div>

                {c.resolutionNote && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5 mt-1">
                    <strong>Action Note:</strong> {c.resolutionNote}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => {
                    setSelected(c);
                    setNoteDraft(c.resolutionNote || '');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <span>Review & Act</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Review Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-fadeIn"
          onClick={() => setSelected(null)}
        >
          <div
            className="bg-white w-full max-w-lg rounded-3xl shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-teal-300">Dispute Resolution</p>
                <h3 className="text-base font-black">{selected.id} • {selected.category}</h3>
              </div>
              <button onClick={() => setSelected(null)} className="p-1.5 rounded-full hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-sm">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
                <p className="text-xs font-bold text-slate-500">Issue Summary ({selected.bookingId})</p>
                <p className="text-slate-800 font-medium">{selected.summary}</p>
                <p className="text-[11px] text-slate-500 pt-1">
                  Reporter: <strong>{selected.reporterName}</strong> ({selected.reporterPhone}) • Worker: <strong>{selected.workerName}</strong>
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">Resolution / Escalation Note</label>
                <textarea
                  rows={3}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Document the fair-hearing decision, rework dispatch, or escrow ruling..."
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-teal-500 resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
                <button
                  onClick={() => updateStatus(selected.id, 'In Review', noteDraft)}
                  className="py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-colors"
                >
                  Mark In Review
                </button>
                <button
                  onClick={() => updateStatus(selected.id, 'Escalated', noteDraft)}
                  className="py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors"
                >
                  Escalate Case
                </button>
                <button
                  onClick={() => updateStatus(selected.id, 'Resolved', noteDraft)}
                  className="py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                >
                  Resolve & Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ComplaintsView;
