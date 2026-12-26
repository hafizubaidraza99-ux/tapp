import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  CalendarPlus,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Clock3,
  Send,
} from 'lucide-react';
import {
  LeaveApplicationStatus,
  ParentChild,
  ParentLeaveApplication,
  ParentSession,
} from '../../types';
import { applyStudentLeave, getMyLeaveApplications } from '../../services/parentService';

interface ApplyLeaveModalProps {
  session: ParentSession;
  childrenList: ParentChild[];
  initialStudentId?: string;
  mode?: 'modal' | 'tab';
  onClose?: () => void;
  onApplicationsChanged?: () => void;
}

function getTodayLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function computeInclusiveDays(fromDate: string, toDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    return null;
  }
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  if (toUtc < fromUtc) return -1;
  return Math.round((toUtc - fromUtc) / 86400000) + 1;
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

function getLeaveStatusMeta(status: LeaveApplicationStatus): {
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

export const ApplyLeaveModal: React.FC<ApplyLeaveModalProps> = ({
  session,
  childrenList,
  initialStudentId,
  mode = 'modal',
  onClose,
  onApplicationsChanged,
}) => {
  const todayStr = getTodayLocalDate();
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    initialStudentId && childrenList.some((c) => c.student_id === initialStudentId)
      ? initialStudentId
      : childrenList[0]?.student_id || ''
  );

  const prevInitialStudentIdRef = React.useRef<string | undefined>(initialStudentId);
  useEffect(() => {
    if (prevInitialStudentIdRef.current !== initialStudentId) {
      prevInitialStudentIdRef.current = initialStudentId;
      if (
        initialStudentId &&
        childrenList.some((c) => c.student_id === initialStudentId)
      ) {
        setSelectedStudentId(initialStudentId);
      }
    }
  }, [initialStudentId, childrenList]);

  useEffect(() => {
    if (
      childrenList.length > 0 &&
      !childrenList.some((c) => c.student_id === selectedStudentId)
    ) {
      setSelectedStudentId(childrenList[0].student_id);
    }
  }, [childrenList, selectedStudentId]);
  const [fromDate, setFromDate] = useState<string>(todayStr);
  const [toDate, setToDate] = useState<string>(todayStr);
  const [reason, setReason] = useState<string>('');

  const [maxDays, setMaxDays] = useState<number>(0);
  const [applications, setApplications] = useState<ParentLeaveApplication[]>([]);
  const [loadingApps, setLoadingApps] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const loadApplications = useCallback(async () => {
    setLoadingApps(true);
    setLoadError(null);
    try {
      const res = await getMyLeaveApplications(session.parent_id, session.pin);
      if (res.ok) {
        setMaxDays(res.max_days);
        setApplications(res.applications);
      } else {
        setLoadError(res.error || 'Could not load leave applications. Please try again.');
      }
    } catch {
      setLoadError('Could not load leave applications. Please try again.');
    } finally {
      setLoadingApps(false);
    }
  }, [session.parent_id, session.pin]);

  useEffect(() => {
    void loadApplications();
  }, [loadApplications]);

  const selectedChild = childrenList.find((c) => c.student_id === selectedStudentId);

  const dayCount = computeInclusiveDays(fromDate, toDate);
  const hasBadDates = dayCount === -1;
  const exceedsMaxDays = Boolean(maxDays > 0 && dayCount !== null && dayCount > maxDays);

  const hasOverlappingLeave = Boolean(
    selectedChild &&
      /^\d{4}-\d{2}-\d{2}$/.test(fromDate) &&
      /^\d{4}-\d{2}-\d{2}$/.test(toDate) &&
      !hasBadDates &&
      applications.some((app) => {
        if (app.status !== 'pending' && app.status !== 'approved') return false;
        const appFrom = (app.from_date || '').slice(0, 10);
        const appTo = (app.to_date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(appFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(appTo)) {
          return false;
        }
        const sameChild = app.student_id
          ? app.student_id === selectedChild.student_id
          : app.student_name.trim().toLowerCase() ===
            selectedChild.student_name.trim().toLowerCase();
        if (!sameChild) return false;
        return fromDate <= appTo && toDate >= appFrom;
      })
  );

  const handleFromDateChange = (val: string) => {
    setFromDate(val);
    setFormError(null);
    setFormSuccess(null);
    if (val && toDate && toDate < val) {
      setToDate(val);
    }
  };

  const handleToDateChange = (val: string) => {
    setToDate(val);
    setFormError(null);
    setFormSuccess(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setFormError(null);
    setFormSuccess(null);

    if (!selectedStudentId) {
      setFormError('Please select a child.');
      return;
    }

    if (!fromDate || !toDate || dayCount === null || dayCount <= 0) {
      setFormError('Please check the From and To dates.');
      return;
    }

    if (maxDays > 0 && dayCount > maxDays) {
      setFormError(`Maximum ${maxDays} days allowed.`);
      return;
    }

    if (hasOverlappingLeave) {
      setFormError('You already applied for leave on these dates.');
      return;
    }

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setFormError('Please write a reason for the leave.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await applyStudentLeave({
        parentId: session.parent_id,
        pin: session.pin,
        studentId: selectedStudentId,
        fromDate,
        toDate,
        reason: trimmedReason,
      });

      if (res.ok) {
        if (res.status === 'approved') {
          setFormSuccess('Leave approved.');
        } else {
          setFormSuccess('Application sent. School will inform you.');
        }
        setReason('');
        void loadApplications();
        onApplicationsChanged?.();
      } else {
        if (res.errorCode === 'too_many_days' && res.max_days) {
          setMaxDays(res.max_days);
          setFormError(`Maximum ${res.max_days} days allowed.`);
        } else if (res.errorCode === 'already_applied') {
          setFormError('You already applied for leave on these dates.');
          void loadApplications();
        } else {
          setFormError(res.error || 'Could not send your application. Please try again.');
        }
      }
    } catch {
      setFormError('Could not send your application. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const innerBody = (
    <div
      className={
        mode === 'tab'
          ? 'flex-1 overflow-y-auto p-5 pb-8 space-y-5 bg-white dark:bg-[#0A0A0A]'
          : 'flex-1 overflow-y-auto p-4 pb-8 space-y-5 bg-white dark:bg-[#0A0A0A]'
      }
    >
      {mode === 'tab' && (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#1D0410] dark:text-white leading-tight">
              Apply Leave
            </h2>
            {childrenList.length === 1 && selectedChild && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                {selectedChild.student_name}
              </p>
            )}
          </div>
          <CalendarPlus className="w-5 h-5 text-[#C9A227] shrink-0" />
        </div>
      )}
          {/* Leave Application Form */}
          <form
            onSubmit={handleSubmit}
            className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-3.5"
          >
            {/* Child selector (if more than one child) */}
            {childrenList.length > 1 && (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Child
                </label>
                <div className="flex flex-wrap gap-2">
                  {childrenList.map((child) => {
                    const isSelected = child.student_id === selectedStudentId;
                    return (
                      <button
                        key={child.student_id}
                        type="button"
                        onClick={() => {
                          setSelectedStudentId(child.student_id);
                          setFormError(null);
                          setFormSuccess(null);
                        }}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                          isSelected
                            ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
                            : 'bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-800'
                        }`}
                      >
                        {child.student_name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* From & To Date Inputs */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="leave-from-date"
                  className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400"
                >
                  From date
                </label>
                <input
                  id="leave-from-date"
                  type="date"
                  value={fromDate}
                  onChange={(e) => handleFromDateChange(e.target.value)}
                  required
                  className="w-full min-h-[44px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="leave-to-date"
                  className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400"
                >
                  To date
                </label>
                <input
                  id="leave-to-date"
                  type="date"
                  value={toDate}
                  min={fromDate || undefined}
                  onChange={(e) => handleToDateChange(e.target.value)}
                  required
                  className="w-full min-h-[44px] px-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white"
                />
              </div>
            </div>

            {/* Days count + Max days note */}
            <div className="flex items-center justify-between gap-2 text-xs px-0.5">
              <span
                className={`font-semibold ${
                  hasBadDates || exceedsMaxDays
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-[#1D0410] dark:text-white'
                }`}
              >
                {hasBadDates
                  ? 'To date cannot be before From date'
                  : dayCount !== null
                    ? `${dayCount} ${dayCount === 1 ? 'day' : 'days'}`
                    : ''}
              </span>

              {maxDays > 0 && (
                <span className="text-neutral-500 dark:text-neutral-400 font-medium text-right">
                  Maximum {maxDays} {maxDays === 1 ? 'day' : 'days'} allowed
                </span>
              )}
            </div>

            {/* Reason */}
            <div className="space-y-1">
              <label
                htmlFor="leave-reason"
                className="block text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400"
              >
                Reason
              </label>
              <textarea
                id="leave-reason"
                rows={3}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setFormError(null);
                  setFormSuccess(null);
                }}
                placeholder="Write the reason for leave..."
                className="w-full p-3 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-300 dark:border-neutral-700 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#1D0410] dark:focus:ring-white resize-y"
              />
            </div>

            {/* Error / Success Messages */}
            {formError && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formSuccess}</span>
              </div>
            )}

            {/* Duplicate Leave Guard Message */}
            {hasOverlappingLeave && !formSuccess && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>You already applied for leave on these dates.</span>
              </div>
            )}

            {/* Submit Button (hidden when overlapping pending/approved leave exists) */}
            {!hasOverlappingLeave && (
              <button
                type="submit"
                disabled={submitting || !selectedStudentId}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50 ios-active"
              >
                <Send className="w-4 h-4 shrink-0" />
                <span>{submitting ? 'Sending...' : 'Send'}</span>
              </button>
            )}
          </form>

          {/* My Applications List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                My Applications
              </h3>
              <button
                type="button"
                onClick={() => void loadApplications()}
                disabled={loadingApps}
                aria-label="Refresh applications"
                className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingApps ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {loadingApps ? (
              <div className="py-8 text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading applications...
              </div>
            ) : loadError ? (
              <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{loadError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadApplications()}
                  className="min-h-[36px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0"
                >
                  Retry
                </button>
              </div>
            ) : applications.length === 0 ? (
              <div className="py-8 px-4 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
                <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                  No leave applications yet.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {applications.map((app) => {
                  const meta = getLeaveStatusMeta(app.status);
                  const dateRange =
                    app.from_date === app.to_date
                      ? formatShortDate(app.from_date)
                      : `${formatShortDate(app.from_date)} – ${formatShortDate(app.to_date)}`;
                  return (
                    <div
                      key={app.id}
                      className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                            {app.student_name}
                          </h4>
                          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                            {dateRange} · {app.days} {app.days === 1 ? 'day' : 'days'}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 ${meta.chipClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                          {meta.label}
                        </span>
                      </div>

                      {app.reason && (
                        <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                          {app.reason}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
    </div>
  );

  if (mode === 'tab') {
    return innerBody;
  }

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
            <div className="min-w-0">
              <h2 className="text-base font-bold leading-tight truncate">
                Apply Leave
              </h2>
              {childrenList.length === 1 && selectedChild && (
                <p className="text-xs text-neutral-300 truncate mt-0.5">
                  {selectedChild.student_name}
                </p>
              )}
            </div>
          </div>
          <CalendarPlus className="w-5 h-5 text-[#C9A227] shrink-0" />
        </div>

        {innerBody}
      </div>
    </div>
  );
};
