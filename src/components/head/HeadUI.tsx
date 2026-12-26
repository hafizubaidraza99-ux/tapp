import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ServerOff,
  X,
} from 'lucide-react';

export interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  text: string;
}

export const HeadToastBanner: React.FC<{
  toast: ToastMessage | null;
  onDismiss: () => void;
}> = ({ toast, onDismiss }) => {
  if (!toast) return null;

  const style =
    toast.type === 'success'
      ? 'bg-emerald-900 text-white border-emerald-500/40'
      : toast.type === 'error'
        ? 'bg-rose-900 text-white border-rose-400/40'
        : 'bg-[#1D0410] dark:bg-[#111111] text-white border-[#C9A227]/60';

  return (
    <div
      role="status"
      className={`fixed top-4 left-1/2 -translate-x-1/2 z-[90] w-[calc(100%-32px)] max-w-[388px] px-3.5 py-2.5 rounded-2xl border shadow-xl flex items-center gap-2.5 text-xs font-medium ${style}`}
    >
      {toast.type === 'success' ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
      ) : (
        <AlertCircle className="w-4 h-4 text-amber-300 shrink-0" />
      )}
      <span className="flex-1 leading-snug">{toast.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

export const HeadConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
  error = null,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-4">
        <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />
        <div className="space-y-1.5">
          <h3 className="text-base font-bold text-[#1D0410] dark:text-white">{title}</h3>
          <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
            {description}
          </p>
        </div>
        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            <span className="break-words min-w-0 leading-snug">{error}</span>
          </div>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`flex-1 min-h-[44px] h-11 rounded-xl text-white text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 ${
              danger
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:text-[#0A0A0A] dark:hover:bg-neutral-100'
            }`}
          >
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{loading ? 'Please wait...' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export const HeadLoadingState: React.FC<{ label?: string }> = ({ label = 'Loading...' }) => (
  <div className="py-2 space-y-2.5 animate-pulse" aria-label={label} role="status">
    <div className="h-20 rounded-2xl bg-neutral-200/80 dark:bg-[#1A1A1A]/80" />
    <div className="grid grid-cols-2 gap-2.5">
      <div className="h-16 rounded-2xl bg-neutral-200/70 dark:bg-[#1A1A1A]/70" />
      <div className="h-16 rounded-2xl bg-neutral-200/70 dark:bg-[#1A1A1A]/70" />
    </div>
    <div className="h-14 rounded-2xl bg-neutral-200/60 dark:bg-[#1A1A1A]/60" />
    <p className="sr-only">{label}</p>
  </div>
);

export const HeadErrorState: React.FC<{
  message: string;
  notDeployed?: boolean;
  onRetry?: () => void;
}> = ({ message, notDeployed = false, onRetry }) => (
  <div
    className={`p-4 rounded-2xl border text-xs space-y-3 ${
      notDeployed
        ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
        : 'bg-white dark:bg-[#1A1A1A] border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200'
    }`}
  >
    <div className="flex items-start gap-2.5">
      {notDeployed ? (
        <ServerOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
      ) : (
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
      )}
      <div className="space-y-1 min-w-0">
        {notDeployed && (
          <p className="font-bold text-xs">Not deployed on server yet</p>
        )}
        <p className="leading-relaxed">{message}</p>
      </div>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="min-h-[38px] px-3.5 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold inline-flex items-center gap-1.5"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        <span>Retry</span>
      </button>
    )}
  </div>
);

export const HeadEmptyState: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ icon: Icon, title, subtitle, action }) => (
  <div className="py-10 px-5 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 space-y-2">
    <Icon className="w-8 h-8 text-[#C9A227] mx-auto stroke-[1.5]" />
    <p className="text-sm font-bold text-[#1D0410] dark:text-white">{title}</p>
    {subtitle && (
      <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
        {subtitle}
      </p>
    )}
    {action && <div className="pt-2">{action}</div>}
  </div>
);

export function formatMoney(amount: number): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString();
}

export function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
