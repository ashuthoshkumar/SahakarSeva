import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { SahakarLogo } from '../Common/SahakarLogo';
import {
  User, HardHat, Building2, ArrowRight, ShieldCheck, Globe, BadgePercent
} from 'lucide-react';

export const LandingPage = () => {
  const { openAuthModal } = useAuth();
  const { t } = useLanguage();

  const roles = [
    {
      id: 'customer',
      title: 'Customer',
      subtitle: 'Book verified electricians, plumbers, cleaners & more',
      icon: User,
      accent: 'bg-teal-50 text-teal-700 border-teal-200 group-hover:bg-teal-600 group-hover:text-white',
      borderHover: 'hover:border-teal-400',
      action: () => openAuthModal('register_customer')
    },
    {
      id: 'worker',
      title: 'Worker / Artisan',
      subtitle: 'Join a cooperative society & keep 90% of every job',
      icon: HardHat,
      accent: 'bg-emerald-50 text-emerald-700 border-emerald-200 group-hover:bg-emerald-600 group-hover:text-white',
      borderHover: 'hover:border-emerald-400',
      action: () => openAuthModal('register_worker')
    },
    {
      id: 'admin',
      title: 'Cooperative Admin',
      subtitle: 'Society, Federation & NCCT oversight portal',
      icon: Building2,
      accent: 'bg-slate-100 text-slate-700 border-slate-200 group-hover:bg-slate-900 group-hover:text-white',
      borderHover: 'hover:border-slate-500',
      action: () => openAuthModal('login')
    }
  ];

  return (
    <div className="min-h-[72vh] flex items-center justify-center font-sans py-4">
      <div className="w-full max-w-5xl bg-white rounded-3xl shadow-xl border border-slate-200 overflow-hidden grid grid-cols-1 lg:grid-cols-12">

        {/* LEFT: Minimal Brand Panel */}
        <section className="lg:col-span-6 bg-gradient-to-br from-slate-900 via-teal-950 to-slate-900 text-white p-8 sm:p-10 lg:p-12 flex flex-col justify-between relative overflow-hidden">
          <div className="absolute -top-16 -right-16 w-64 h-64 bg-teal-500/15 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute -bottom-16 -left-16 w-64 h-64 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

          <div className="relative z-10 flex items-center gap-3">
            <SahakarLogo className="w-11 h-11 shrink-0" />
            <p className="text-xl font-black tracking-tight leading-none">
              Sahakar<span className="text-teal-400">Seva</span>
            </p>
          </div>

          <div className="relative z-10 my-10 lg:my-0 space-y-4">
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight leading-tight">
              Fair wages.<br />
              <span className="text-teal-400">Trusted local hands.</span>
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed max-w-sm">
              India&apos;s cooperative gig platform connecting households with verified artisans — zero middlemen, democratic governance, and built-in worker welfare.
            </p>
          </div>

          <div className="relative z-10 flex flex-wrap gap-2 text-[11px] font-bold">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 text-teal-200 border border-white/10">
              <BadgePercent className="w-3.5 h-3.5 text-teal-400" />
              90% Direct Wage
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 text-emerald-200 border border-white/10">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              KYC Verified
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 text-slate-200 border border-white/10">
              <Globe className="w-3.5 h-3.5 text-teal-300" />
              8 Languages
            </span>
          </div>
        </section>

        {/* RIGHT: Clean Role Selection Card */}
        <section className="lg:col-span-6 p-8 sm:p-10 lg:p-12 flex flex-col justify-center space-y-6 bg-white">
          <div className="space-y-1.5">
            <h2 className="text-2xl font-black text-slate-900 tracking-tight">
              Continue as
            </h2>
            <p className="text-sm text-slate-500">
              Select your role to enter your dedicated workspace.
            </p>
          </div>

          <div className="space-y-3">
            {roles.map((role) => {
              const Icon = role.icon;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={role.action}
                  className={`w-full group p-4 rounded-2xl border-2 border-slate-200 ${role.borderHover} bg-slate-50/60 hover:bg-white transition-all flex items-center justify-between gap-4 text-left cursor-pointer active:scale-[0.99]`}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 transition-colors ${role.accent}`}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-base font-extrabold text-slate-900 leading-tight">
                        {role.title}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5 leading-snug">
                        {role.subtitle}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-teal-600 group-hover:translate-x-0.5 transition-all shrink-0" />
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 text-center text-xs text-slate-500">
            Already have an account?{' '}
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="font-extrabold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
            >
              {t('signIn') || 'Sign In'}
            </button>
          </div>
        </section>

      </div>
    </div>
  );
};
