import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell, Legend
} from 'recharts';
import {
  BarChart3, Download, Printer, ShieldCheck, IndianRupee, Users,
  CheckCircle2, Building2
} from 'lucide-react';
import { useApp } from '../../context/AppContext';

const PIE_COLORS = ['#0d9488', '#10b981', '#0284c7', '#f59e0b', '#6366f1', '#ec4899'];

export const ReportsView = () => {
  const { workers = [], bookings = [], societies = [], addNotification } = useApp();
  const [selectedSociety, setSelectedSociety] = useState('all');

  const scopedWorkers = useMemo(() => {
    if (selectedSociety === 'all') return workers;
    return workers.filter(w => w.societyId === selectedSociety);
  }, [workers, selectedSociety]);

  const scopedBookings = useMemo(() => {
    if (selectedSociety === 'all') return bookings;
    const workerIds = new Set(scopedWorkers.map(w => w.id));
    const workerNames = new Set(scopedWorkers.map(w => w.name));
    return bookings.filter(b => workerIds.has(b.workerId) || workerNames.has(b.workerName));
  }, [bookings, scopedWorkers, selectedSociety]);

  const metrics = useMemo(() => {
    const paid = scopedBookings.filter(b => b.status?.includes('Paid'));
    const totalTurnover = paid.reduce((s, b) => s + (Number(b.totalAmount) || 0), 0);
    const totalBaseWages = paid.reduce((s, b) => s + (Number(b.baseWage) || 0), 0);
    const totalWelfare = paid.reduce((s, b) => s + (Number(b.welfareContribution) || 0), 0);
    const totalHealth = paid.reduce((s, b) => s + (Number(b.healthInsurance) || 0), 0);
    const totalPlatform = paid.reduce((s, b) => s + (Number(b.platformFee) || 0), 0);
    const onDuty = scopedWorkers.filter(w => w.onDuty !== false).length;
    return {
      paidCount: paid.length,
      totalBookings: scopedBookings.length,
      totalTurnover,
      totalBaseWages,
      totalWelfare,
      totalHealth,
      totalPlatform,
      onDuty,
      workerCount: scopedWorkers.length
    };
  }, [scopedBookings, scopedWorkers]);

  const categoryChartData = useMemo(() => {
    const map = {};
    scopedWorkers.forEach(w => {
      const key = (w.category || 'other').toLowerCase();
      if (!map[key]) map[key] = { name: key.charAt(0).toUpperCase() + key.slice(1), workers: 0, bookings: 0 };
      map[key].workers += 1;
    });
    scopedBookings.forEach(b => {
      const key = (b.category || 'other').toLowerCase();
      if (!map[key]) map[key] = { name: key.charAt(0).toUpperCase() + key.slice(1), workers: 0, bookings: 0 };
      map[key].bookings += 1;
    });
    return Object.values(map).sort((a, b) => b.workers - a.workers).slice(0, 8);
  }, [scopedWorkers, scopedBookings]);

  const wageSplitData = useMemo(() => [
    { name: 'Worker Base Wages', value: metrics.totalBaseWages || 900 },
    { name: 'Welfare & Pension (5%)', value: metrics.totalWelfare || 50 },
    { name: 'Ayushman Health (2%)', value: metrics.totalHealth || 20 },
    { name: 'Coop Operations (3%)', value: metrics.totalPlatform || 30 }
  ], [metrics]);

  const handleExportCsv = () => {
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Booking ID', 'Category', 'Worker', 'Customer', 'Status', 'Base Wage', 'Welfare (5%)', 'Health (2%)', 'Platform (3%)', 'Total Amount', 'Date'],
      ...scopedBookings.map(b => [
        b.id, b.category, b.workerName, b.customerName, b.status,
        b.baseWage ?? 0, b.welfareContribution ?? 0, b.healthInsurance ?? 0,
        b.platformFee ?? 0, b.totalAmount ?? 0, b.createdAt || ''
      ])
    ];
    const csv = '\uFEFF' + rows.map(r => r.map(escape).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SahakarSeva_Audit_Report_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    addNotification('Cooperative audit report exported as CSV.', 'success');
  };

  return (
    <div className="space-y-6 font-sans">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="p-3.5 rounded-2xl bg-teal-50 text-teal-700 border border-teal-200">
            <BarChart3 className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900">
              Cooperative Reports & Audit Analytics
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Fair-wage disbursements, welfare escrow pools, and registrar-ready compliance exports
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSociety}
            onChange={(e) => setSelectedSociety(e.target.value)}
            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500"
          >
            <option value="all">All Societies</option>
            {societies.map(s => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>

          <button
            onClick={() => window.print()}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors"
          >
            <Printer className="w-4 h-4" />
            <span>Print</span>
          </button>

          <button
            onClick={handleExportCsv}
            className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Turnover (Paid)', value: `₹${metrics.totalTurnover.toLocaleString('en-IN')}`, sub: `${metrics.paidCount} paid bookings`, icon: IndianRupee, color: 'text-emerald-700 bg-emerald-50' },
          { label: 'Direct Worker Wages', value: `₹${metrics.totalBaseWages.toLocaleString('en-IN')}`, sub: '0% middleman commission', icon: CheckCircle2, color: 'text-teal-700 bg-teal-50' },
          { label: 'Welfare + Health Pool', value: `₹${(metrics.totalWelfare + metrics.totalHealth).toLocaleString('en-IN')}`, sub: '5% PF + 2% Ayushman', icon: ShieldCheck, color: 'text-blue-700 bg-blue-50' },
          { label: 'Active Workforce', value: `${metrics.onDuty}/${metrics.workerCount}`, sub: `${societies.length} societies affiliated`, icon: Users, color: 'text-indigo-700 bg-indigo-50' }
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">{kpi.label}</span>
                <div className={`p-2 rounded-xl ${kpi.color}`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <p className="text-2xl font-black text-slate-900">{kpi.value}</p>
              <p className="text-[11px] font-medium text-slate-400">{kpi.sub}</p>
            </div>
          );
        })}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900">Workforce & Demand by Category</h2>
            <span className="text-[11px] font-semibold text-slate-400">Live DB Snapshot</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="workers" name="Workers" fill="#0d9488" radius={[6, 6, 0, 0]} />
                <Bar dataKey="bookings" name="Bookings" fill="#0284c7" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-900">Cooperative Wage Distribution</h2>
            <span className="text-[11px] font-semibold text-emerald-600">
              {metrics.paidCount > 0 ? 'Live Data' : 'Model Ratio'}
            </span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={wageSplitData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={3}>
                  {wageSplitData.map((entry, idx) => (
                    <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(val) => `₹${Number(val).toLocaleString('en-IN')}`} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Society Compliance Table */}
      <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-4 overflow-x-auto">
        <div className="flex items-center gap-2">
          <Building2 className="w-5 h-5 text-teal-600" />
          <h2 className="text-sm font-black text-slate-900">Society Compliance & Wage Floor Summary</h2>
        </div>

        <table className="w-full text-left text-xs border-collapse min-w-[600px]">
          <thead>
            <tr className="bg-slate-900 text-white">
              <th className="py-2.5 px-3 rounded-l-xl">Society Name</th>
              <th className="py-2.5 px-3">Location</th>
              <th className="py-2.5 px-3 text-center">Workers</th>
              <th className="py-2.5 px-3 text-center">Wage Floor</th>
              <th className="py-2.5 px-3 text-center rounded-r-xl">Compliance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {societies.map(s => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="py-2.5 px-3 font-bold text-slate-900">{s.name}</td>
                <td className="py-2.5 px-3 text-slate-600">{s.location}</td>
                <td className="py-2.5 px-3 text-center font-bold">
                  {workers.filter(w => w.societyId === s.id).length}
                </td>
                <td className="py-2.5 px-3 text-center font-bold text-emerald-700">₹{s.wageFloor || 350}/hr</td>
                <td className="py-2.5 px-3 text-center">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                    {s.complianceScore || 98}%
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ReportsView;
