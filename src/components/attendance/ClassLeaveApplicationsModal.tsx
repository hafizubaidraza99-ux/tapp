import React, { useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  X,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Clock3,
} from 'lucide-react';
import { ClassLeaveApplication, LeaveApplicationStatus } from '../../types';
import { decideLeaveApplication } from '../../services/teacherService';

interface ClassLeaveApplicationsModalProps {
  teacherId: string;
  pin: string;
  applications: ClassLeaveApplication[];
  onApplicationsUpdated: (updated: ClassLeaveApplication[]) => void;
  onClose: () => void;
}

function formatShortDate(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(dt);
  } catch {
    return dateStr;
  }
}

function getStatusBadge(status: LeaveApplicationStatus): {
  label: string;
  chipClass: string;
  dotClass: string;
  Icon: typeof Clock3;
} {
  switch (status) {
    case 'approved':
      return {
        label: 'Approved',
        chipClass:
          'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
        dotClass: 'bg-emerald-500',
        Icon: CheckCircle2,
      };
    case 'rejected':
      return {
        label: 'Rejected',
        chipClass:
          'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70',
        dotClass: 'bg-rose-500',
        Icon: XCircle,
      };
    default:
      return {
        label: 'Pending',
        chipClass:
          'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
        dotClass: 'bg-amber-500',
        Icon: Clock3,
      };
  }
}

export const ClassLeaveApplicationsModal: React.FC<ClassLeaveApplicationsModalProps> = ({
  teacherId,
  pin,
  applications: initialApplications,
  onApplicationsUpdated,
  onClose,
}) => {
  const [applications, setApplications] = useState<ClassLeaveApplication[]>(initialApplications);
  const [confirmAction, setConfirmAction] = useState<{
    application: ClassLeaveApplication;
    approve: boolean;
  } | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleConfirmDecision = async () => {
    if (!confirmAction || saving) return;
    const { application, approve } = confirmAction;

    setSaving(true);
    setActionError(null);
    try {
      const res = await decideLeaveApplication(teacherId, pin, application.id, approve);
      if (res.ok) {
        const nextStatus: LeaveApplicationStatus = res.status || (approve ? 'approved' : 'rejected');
        const updated = applications.map((item) =>
          item.id === application.id ? { ...item, status: nextStatus } : item
        );
        setApplications(updated);
        onApplicationsUpdated(updated);
        setConfirmAction(null);
      } else {
        setActionError(res.error || 'Could not save your decision. Please try again.');
      }
    } catch {
      setActionError('Could not save your decision. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#0A0A0A] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="shrink-0 px-4 py-3 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-800/60 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-11 h-11 rounded-xl bg-white/10 hover:bg-white/15 flex items-center justify-center shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-base font-bold leading-tight truncate">
              Leave Applications
            </h2>
          </div>
          <CalendarClock className="w-5 h-5 text-[#C9A227] shrink-0" />
        </div>

        {/* Applications List */}
        <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3 bg-white dark:bg-[#0A0A0A]">
          {applications.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                No leave applications right now.
              </p>
            </div>
          ) : (
            applications.map((app) => {
              const badge = getStatusBadge(app.status);
              const dateRange =
                app.from_date === app.to_date
                  ? formatShortDate(app.from_date)
                  : `${formatShortDate(app.from_date)} – ${formatShortDate(app.to_date)}`;

              return (
                <div
                  key={app.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                        {app.student_name}
                      </h3>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                        {app.class_name ? `${app.class_name} · ` : ''}
                        {dateRange} · {app.days} {app.days === 1 ? 'day' : 'days'}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 ${badge.chipClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} />
                      {badge.label}
                    </span>
                  </div>

                  {app.reason && (
                    <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                      {app.reason}
                    </p>
                  )}

                  {app.status === 'pending' && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setConfirmAction({ application: app, approve: false });
                        }}
                        className="min-h-[44px] px-3 rounded-xl bg-white dark:bg-[#0A0A0A] hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-neutral-300 dark:border-neutral-700 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <X className="w-4 h-4 shrink-0" />
                        <span>Reject</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setConfirmAction({ application: app, approve: true });
                        }}
                        className="min-h-[44px] px-3 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                      >
                        <Check className="w-4 h-4 shrink-0" />
                        <span>Approve</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* In-App Approve / Reject Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                {confirmAction.approve ? 'Approve leave?' : 'Reject leave?'}
              </h3>
              <p className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                {confirmAction.approve ? 'Approve' : 'Reject'} leave application for{' '}
                <strong>{confirmAction.application.student_name}</strong> (
                {confirmAction.application.days}{' '}
                {confirmAction.application.days === 1 ? 'day' : 'days'})?
              </p>
            </div>

            {actionError && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{actionError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (saving) return;
                  setConfirmAction(null);
                  setActionError(null);
                }}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmDecision}
                className={`flex-1 min-h-[44px] h-11 rounded-xl text-white text-xs font-semibold disabled:opacity-50 ${
                  confirmAction.approve
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {saving
                  ? 'Saving...'
                  : confirmAction.approve
                    ? 'Approve'
                    : 'Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
