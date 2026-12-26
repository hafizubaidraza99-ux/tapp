import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  Megaphone,
  CalendarPlus,
  CalendarDays,
  BookOpen,
  Settings,
  User,
  ChevronRight,
  LogOut,
  Users,
  Plus,
  Trash2,
  RefreshCw,
  Check,
  X,
  Building2,
  KeyRound,
} from 'lucide-react';
import {
  HeadAnnouncementAudience,
  HeadAnnouncementItem,
  HeadLeaveApplication,
  HeadMoreSection,
  HeadSession,
  SchoolFunctions,
} from '../../types';
import {
  createHeadAnnouncement,
  decideHeadLeave,
  deleteHeadAnnouncement,
  getHeadAnnouncements,
  getHeadLeaveApplications,
} from '../../services/headService';
import { HeadSettingsPanel } from './HeadSettingsPanel';
import { HeadSubjectsSection } from './HeadSubjectsSection';
import { HeadTimetablePanel } from './HeadTimetablePanel';
import { formatChatTimestamp } from '../../utils/dateUtils';
import { getAccountKey } from '../../services/accountService';
import {
  clearRateLimit,
  hasLocalAppPin,
  setLocalAppPin,
  verifyLocalAppPin,
} from '../../services/appLockService';
import { PinActionResult, SetAppPinModal } from '../auth/SetAppPinModal';
import { ThemeToggleButton } from '../common/ThemeToggleButton';
import {
  HeadConfirmDialog,
  HeadEmptyState,
  HeadErrorState,
  HeadLoadingState,
  ToastMessage,
} from './HeadUI';

interface HeadMoreTabProps {
  session: HeadSession;
  section: HeadMoreSection;
  onSectionChange: (section: HeadMoreSection) => void;
  schoolFunctions: SchoolFunctions;
  onFunctionsUpdated: (fns: SchoolFunctions) => void;
  onTimezoneUpdated?: (timezone: string) => void;
  onOpenAccounts: () => void;
  onLogout: () => void;
  onToast: (type: ToastMessage['type'], text: string) => void;
  pendingLeaveCount: number;
  onPendingLeaveCount: (count: number) => void;
}

export const HeadMoreTab: React.FC<HeadMoreTabProps> = ({
  session,
  section,
  onSectionChange,
  schoolFunctions,
  onFunctionsUpdated,
  onTimezoneUpdated,
  onOpenAccounts,
  onLogout,
  onToast,
  pendingLeaveCount,
  onPendingLeaveCount,
}) => {
  // Announcements
  const [announcements, setAnnouncements] = useState<HeadAnnouncementItem[]>([]);
  const [loadingAnn, setLoadingAnn] = useState<boolean>(false);
  const [annError, setAnnError] = useState<string | null>(null);
  const [annNotDeployed, setAnnNotDeployed] = useState<boolean>(false);
  const [showNewAnn, setShowNewAnn] = useState<boolean>(false);
  const [annTitle, setAnnTitle] = useState<string>('');
  const [annBody, setAnnBody] = useState<string>('');
  const [sendToTeachers, setSendToTeachers] = useState<boolean>(true);
  const [sendToParents, setSendToParents] = useState<boolean>(true);
  const [savingAnn, setSavingAnn] = useState<boolean>(false);
  const [confirmDeleteAnn, setConfirmDeleteAnn] = useState<HeadAnnouncementItem | null>(null);
  const [deletingAnn, setDeletingAnn] = useState<boolean>(false);

  // Leave
  const [leaves, setLeaves] = useState<HeadLeaveApplication[]>([]);
  const [leaveFilter, setLeaveFilter] = useState<'pending' | 'all'>('pending');
  const [loadingLeave, setLoadingLeave] = useState<boolean>(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [leaveNotDeployed, setLeaveNotDeployed] = useState<boolean>(false);
  const [confirmLeave, setConfirmLeave] = useState<{
    app: HeadLeaveApplication;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [decidingLeave, setDecidingLeave] = useState<boolean>(false);

  // Logout confirm
  const [confirmLogout, setConfirmLogout] = useState<boolean>(false);

  // App PIN lock
  const headAccountKey = getAccountKey('head', session.headId);
  const [appPinSet, setAppPinSet] = useState<boolean>(() => hasLocalAppPin(headAccountKey));
  const [showPinModal, setShowPinModal] = useState<boolean>(false);

  useEffect(() => {
    setAppPinSet(hasLocalAppPin(headAccountKey));
  }, [headAccountKey]);

  const handleVerifyHeadPin = useCallback(
    async (currentPin: string): Promise<PinActionResult> => {
      const ok = await verifyLocalAppPin(headAccountKey, currentPin);
      if (!ok) {
        return { ok: false, error: 'Current PIN is incorrect.' };
      }
      return { ok: true };
    },
    [headAccountKey]
  );

  const handleSaveHeadPin = useCallback(
    async (newPin: string): Promise<PinActionResult> => {
      try {
        const wasSet = hasLocalAppPin(headAccountKey);
        await setLocalAppPin(headAccountKey, newPin, 'custom');
        clearRateLimit(headAccountKey);
        setAppPinSet(true);
        onToast(
          'success',
          wasSet ? 'App PIN updated successfully.' : 'App PIN set successfully.'
        );
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not save App PIN. Please try again.' };
      }
    },
    [headAccountKey, onToast]
  );

  const renderAppPinRow = () => (
    <button
      type="button"
      onClick={() => setShowPinModal(true)}
      className="w-full min-h-[64px] p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm flex items-center gap-3 text-left active:scale-[0.99]"
    >
      <div className="w-10 h-10 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
        <KeyRound className="w-5 h-5" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
          {appPinSet ? 'Change App PIN' : 'Set App PIN'}
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
          PIN lock on reopen
        </p>
      </div>
      <span
        className={`px-2 py-0.5 rounded-lg text-[11px] font-bold shrink-0 ${
          appPinSet
            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
        }`}
      >
        {appPinSet ? 'Set' : 'Not set'}
      </span>
      <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
    </button>
  );

  const renderPinModal = () => (
    <SetAppPinModal
      open={showPinModal}
      isPinSet={appPinSet}
      description="Set a 4-digit PIN to unlock your Principal account on reopen."
      onVerifyCurrent={handleVerifyHeadPin}
      onSavePin={handleSaveHeadPin}
      onClose={() => {
        setShowPinModal(false);
        setAppPinSet(hasLocalAppPin(headAccountKey));
      }}
    />
  );

  const loadAnnouncements = useCallback(async () => {
    setLoadingAnn(true);
    setAnnError(null);
    setAnnNotDeployed(false);
    const res = await getHeadAnnouncements(session);
    if (res.ok && res.data) {
      setAnnouncements(res.data);
    } else {
      setAnnouncements([]);
      setAnnNotDeployed(Boolean(res.notDeployed));
      setAnnError(res.error || 'Could not load announcements.');
    }
    setLoadingAnn(false);
  }, [session]);

  const loadLeaves = useCallback(async () => {
    setLoadingLeave(true);
    setLeaveError(null);
    setLeaveNotDeployed(false);
    const res = await getHeadLeaveApplications(
      session,
      leaveFilter === 'pending' ? 'pending' : undefined
    );
    if (res.ok && res.data) {
      setLeaves(res.data);
      if (leaveFilter === 'pending') {
        onPendingLeaveCount(res.data.length);
      } else {
        onPendingLeaveCount(res.data.filter((a) => a.status === 'pending').length);
      }
    } else {
      setLeaves([]);
      setLeaveNotDeployed(Boolean(res.notDeployed));
      setLeaveError(res.error || 'Could not load leave applications.');
    }
    setLoadingLeave(false);
  }, [session, leaveFilter, onPendingLeaveCount]);

  useEffect(() => {
    if (section === 'announcements') void loadAnnouncements();
    if (section === 'leave') void loadLeaves();
  }, [section, loadAnnouncements, loadLeaves]);

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim() || savingAnn) return;
    if (!sendToTeachers && !sendToParents) {
      onToast('error', 'Select at least one recipient group (Teachers or Parents).');
      return;
    }
    const audience: HeadAnnouncementAudience =
      sendToTeachers && sendToParents ? 'all' : sendToTeachers ? 'teachers' : 'parents';
    setSavingAnn(true);
    const res = await createHeadAnnouncement(session, {
      title: annTitle.trim(),
      body: annBody.trim(),
      audience,
      to_teachers: sendToTeachers,
      to_parents: sendToParents,
    });
    if (res.ok) {
      await loadAnnouncements();
      setSavingAnn(false);
      setShowNewAnn(false);
      setAnnTitle('');
      setAnnBody('');
      setSendToTeachers(true);
      setSendToParents(true);
      onToast('success', 'Announcement sent.');
    } else {
      setSavingAnn(false);
      onToast('error', res.error || 'Could not send announcement.');
    }
  };

  const handleDeleteAnnouncement = async () => {
    if (!confirmDeleteAnn || deletingAnn) return;
    setDeletingAnn(true);
    const res = await deleteHeadAnnouncement(session, confirmDeleteAnn.id);
    if (res.ok) {
      await loadAnnouncements();
      setDeletingAnn(false);
      setConfirmDeleteAnn(null);
      onToast('success', 'Announcement deleted.');
    } else {
      setDeletingAnn(false);
      onToast('error', res.error || 'Could not delete announcement.');
    }
  };

  const handleDecideLeave = async () => {
    if (!confirmLeave || decidingLeave) return;
    const target = confirmLeave;
    setDecidingLeave(true);
    const res = await decideHeadLeave(session, {
      application_id: target.app.id,
      decision: target.decision,
    });
    if (res.ok) {
      if (leaveFilter === 'pending') {
        setLeaves((prev) => prev.filter((a) => a.id !== target.app.id));
      } else {
        setLeaves((prev) =>
          prev.map((a) =>
            a.id === target.app.id ? { ...a, status: target.decision } : a
          )
        );
      }
      await loadLeaves();
      setDecidingLeave(false);
      setConfirmLeave(null);
      onToast(
        'success',
        `Leave ${target.decision === 'approved' ? 'approved' : 'rejected'} for ${target.app.student_name}.`
      );
    } else {
      setDecidingLeave(false);
      onToast('error', res.error || 'Could not update leave application.');
    }
  };

  const SubHeader: React.FC<{ title: string; right?: React.ReactNode }> = ({
    title,
    right,
  }) => (
    <div className="flex items-center justify-between gap-2 pb-1">
      <button
        type="button"
        onClick={() => onSectionChange('menu')}
        className="min-h-[40px] px-2 -ml-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 text-[#1D0410] dark:text-white text-xs font-bold flex items-center gap-1.5"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>{title}</span>
      </button>
      {right}
    </div>
  );

  // ================================
  // ANNOUNCEMENTS
  // ================================
  if (section === 'announcements') {
    return (
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
        <SubHeader
          title="Announcements"
          right={
            <button
              type="button"
              onClick={() => setShowNewAnn(true)}
              className="min-h-[38px] px-3 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New</span>
            </button>
          }
        />

        {loadingAnn ? (
          <HeadLoadingState label="Loading announcements..." />
        ) : annError ? (
          <HeadErrorState
            message={annError}
            notDeployed={annNotDeployed}
            onRetry={() => void loadAnnouncements()}
          />
        ) : announcements.length === 0 ? (
          <HeadEmptyState
            icon={Megaphone}
            title="No announcements yet"
            subtitle="Tap New to send a notice to teachers, parents, or everyone."
          />
        ) : (
          <div className="space-y-2.5">
            {announcements.map((a) => {
              const audienceLabel =
                a.to_teachers === true && a.to_parents === false
                  ? 'Teachers'
                  : a.to_parents === true && a.to_teachers === false
                    ? 'Parents'
                    : a.audience === 'teachers'
                      ? 'Teachers'
                      : a.audience === 'parents'
                        ? 'Parents'
                        : 'Teachers & Parents';
              return (
              <div
                key={a.id}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#1D0410] dark:text-white">
                      {a.title}
                    </h4>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <span className="px-2 py-0.5 rounded-full bg-[#C9A227]/15 text-[#8A6D10] dark:text-[#E2C25B] text-[10px] font-bold">
                        {audienceLabel}
                      </span>
                      {a.created_at && (
                        <span className="text-[10px] font-medium text-neutral-500 dark:text-neutral-400">
                          {formatChatTimestamp(a.created_at)}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAnn(a)}
                    aria-label="Delete announcement"
                    className="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                  {a.body}
                </p>
              </div>
              );
            })}
          </div>
        )}

        {showNewAnn && (
          <div className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
            <form
              onSubmit={handleCreateAnnouncement}
              className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-[#FFFFFF] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                  New Announcement
                </h3>
                <button
                  type="button"
                  disabled={savingAnn}
                  onClick={() => setShowNewAnn(false)}
                  aria-label="Close"
                  className="w-9 h-9 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Title"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white"
              />
              <textarea
                required
                rows={4}
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Write your announcement..."
                className="w-full p-3.5 rounded-xl bg-neutral-50 dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-sm text-[#1D0410] dark:text-white resize-none"
              />
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  Send To
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <label
                    className={`min-h-[42px] px-3 rounded-xl border flex items-center gap-2 text-xs font-bold cursor-pointer select-none ${
                      sendToTeachers
                        ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                        : 'bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={sendToTeachers}
                      onChange={(e) => setSendToTeachers(e.target.checked)}
                      className="w-4 h-4 accent-[#C9A227]"
                    />
                    <span>Teachers</span>
                  </label>
                  <label
                    className={`min-h-[42px] px-3 rounded-xl border flex items-center gap-2 text-xs font-bold cursor-pointer select-none ${
                      sendToParents
                        ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                        : 'bg-neutral-50 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={sendToParents}
                      onChange={(e) => setSendToParents(e.target.checked)}
                      className="w-4 h-4 accent-[#C9A227]"
                    />
                    <span>Parents</span>
                  </label>
                </div>
                {!sendToTeachers && !sendToParents && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                    Select at least one group to send this announcement.
                  </p>
                )}
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingAnn}
                  onClick={() => setShowNewAnn(false)}
                  className="flex-1 min-h-[44px] rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAnn || (!sendToTeachers && !sendToParents)}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-bold disabled:opacity-50"
                >
                  {savingAnn ? 'Sending...' : 'Send'}
                </button>
              </div>
            </form>
          </div>
        )}

        <HeadConfirmDialog
          open={Boolean(confirmDeleteAnn)}
          title="Delete announcement?"
          description={`Remove "${confirmDeleteAnn?.title || 'this announcement'}"?`}
          confirmLabel="Delete"
          danger
          loading={deletingAnn}
          onConfirm={() => void handleDeleteAnnouncement()}
          onCancel={() => setConfirmDeleteAnn(null)}
        />
      </div>
    );
  }

  // ================================
  // LEAVE APPLICATIONS
  // ================================
  if (section === 'leave') {
    return (
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
        <SubHeader
          title="Leave Applications"
          right={
            <button
              type="button"
              onClick={() => void loadLeaves()}
              aria-label="Refresh leave"
              className="w-9 h-9 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 flex items-center justify-center"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          }
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setLeaveFilter('pending')}
            className={`min-h-[38px] rounded-xl text-xs font-bold border ${
              leaveFilter === 'pending'
                ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
            }`}
          >
            Pending
          </button>
          <button
            type="button"
            onClick={() => setLeaveFilter('all')}
            className={`min-h-[38px] rounded-xl text-xs font-bold border ${
              leaveFilter === 'all'
                ? 'bg-[#1D0410] text-white border-[#1D0410] dark:border-[#262626] dark:bg-white dark:text-[#0A0A0A]'
                : 'bg-white dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700'
            }`}
          >
            All
          </button>
        </div>

        {loadingLeave ? (
          <HeadLoadingState label="Loading leave requests..." />
        ) : leaveError ? (
          <HeadErrorState
            message={leaveError}
            notDeployed={leaveNotDeployed}
            onRetry={() => void loadLeaves()}
          />
        ) : leaves.length === 0 ? (
          <HeadEmptyState
            icon={CalendarPlus}
            title={leaveFilter === 'pending' ? 'No pending requests' : 'No leave requests'}
            subtitle="Student leave applications from parents appear here."
          />
        ) : (
          <div className="space-y-2.5">
            {leaves.map((app) => (
              <div
                key={app.id}
                className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                      {app.student_name}
                    </p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {[app.class_name, `${app.from_date} to ${app.to_date}`, `${app.days} day(s)`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize shrink-0 ${
                      app.status === 'approved'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : app.status === 'rejected'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                    }`}
                  >
                    {app.status}
                  </span>
                </div>
                {app.reason && (
                  <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                    {app.reason}
                  </p>
                )}
                {app.status === 'pending' && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setConfirmLeave({ app, decision: 'rejected' })}
                      className="min-h-[40px] rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmLeave({ app, decision: 'approved' })}
                      className="min-h-[40px] rounded-xl bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <HeadConfirmDialog
          open={Boolean(confirmLeave)}
          title={
            confirmLeave?.decision === 'approved' ? 'Approve leave?' : 'Reject leave?'
          }
          description={`${confirmLeave?.decision === 'approved' ? 'Approve' : 'Reject'} leave for ${confirmLeave?.app.student_name} (${confirmLeave?.app.from_date} to ${confirmLeave?.app.to_date})?`}
          confirmLabel={confirmLeave?.decision === 'approved' ? 'Approve' : 'Reject'}
          danger={confirmLeave?.decision === 'rejected'}
          loading={decidingLeave}
          onConfirm={() => void handleDecideLeave()}
          onCancel={() => setConfirmLeave(null)}
        />
      </div>
    );
  }

  // ================================
  // SUBJECTS & WHO TEACHES WHAT
  // ================================
  if (section === 'subjects') {
    return (
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
        <SubHeader title="Subjects" />
        <HeadSubjectsSection session={session} onToast={onToast} />
      </div>
    );
  }

  // ================================
  // TIMETABLE
  // ================================
  if (section === 'timetable') {
    return (
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
        <SubHeader title="Timetable" />
        <HeadTimetablePanel session={session} onToast={onToast} />
      </div>
    );
  }

  // ================================
  // SETTINGS & FUNCTIONS
  // ================================
  if (section === 'settings') {
    return (
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3.5">
        <SubHeader title="Settings & Functions" />
        <HeadSettingsPanel
          session={session}
          onFunctionsUpdated={onFunctionsUpdated}
          onTimezoneUpdated={onTimezoneUpdated}
          onToast={onToast}
        />
      </div>
    );
  }

  // ================================
  // PROFILE
  // ================================
  if (section === 'profile') {
    return (
      <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-4">
        <SubHeader title="Profile" />

        <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-3">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white truncate">
                {session.name || 'Principal'}
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                {session.email}
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-neutral-500 dark:text-neutral-400">School</span>
              <span className="font-semibold text-[#1D0410] dark:text-white text-right">
                {session.schoolName}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-neutral-500 dark:text-neutral-400">Role</span>
              <span className="font-semibold text-[#C9A227]">Head / Principal</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-neutral-500 dark:text-neutral-400">Timezone</span>
              <span className="font-mono text-[#1D0410] dark:text-white">
                {session.schoolTimezone}
              </span>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
            Appearance
          </p>
          <ThemeToggleButton variant="row" />
        </div>

        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
            Security
          </p>
          {renderAppPinRow()}
        </div>

        <button
          type="button"
          onClick={onOpenAccounts}
          className="w-full min-h-[48px] px-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-[#1D0410] dark:text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm"
        >
          <Users className="w-4 h-4 text-[#C9A227]" />
          <span>Switch Account</span>
        </button>

        <button
          type="button"
          onClick={() => setConfirmLogout(true)}
          className="w-full min-h-[48px] px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>

        <HeadConfirmDialog
          open={confirmLogout}
          title="Sign out?"
          description={`Sign out ${session.name || 'Principal'} from this device?`}
          confirmLabel="Sign Out"
          danger
          onConfirm={() => {
            setConfirmLogout(false);
            onLogout();
          }}
          onCancel={() => setConfirmLogout(false)}
        />
        {renderPinModal()}
      </div>
    );
  }

  // ================================
  // MORE MENU
  // ================================
  const menuItems: {
    key: HeadMoreSection;
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    visible: boolean;
  }[] = [
    {
      key: 'announcements',
      title: 'Announcements',
      subtitle: 'Create & send school notices',
      icon: Megaphone,
      visible: schoolFunctions.announcements,
    },
    {
      key: 'leave',
      title: 'Leave Applications',
      subtitle: 'Review & approve student leaves',
      icon: CalendarPlus,
      badge: pendingLeaveCount,
      visible: true,
    },
    {
      key: 'subjects',
      title: 'Subjects',
      subtitle: 'Subjects & who teaches what',
      icon: BookOpen,
      visible: true,
    },
    {
      key: 'timetable',
      title: 'Timetable',
      subtitle: 'Timings, editor, covers & paper',
      icon: CalendarDays,
      visible: true,
    },
    {
      key: 'settings',
      title: 'Settings & Functions',
      subtitle: 'Schedule, cutoff & school features',
      icon: Settings,
      visible: true,
    },
    {
      key: 'profile',
      title: 'Profile',
      subtitle: `${session.schoolName} · ${session.email}`,
      icon: User,
      visible: true,
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-2.5">
      {menuItems
        .filter((item) => item.visible)
        .map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSectionChange(item.key)}
              className="w-full min-h-[64px] p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm flex items-center gap-3 text-left active:scale-[0.99]"
            >
              <div className="w-10 h-10 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
                <Icon className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                  {item.title}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                  {item.subtitle}
                </p>
              </div>
              {typeof item.badge === 'number' && item.badge > 0 && (
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#C9A227] text-[#1D0410] dark:text-[#0A0A0A] text-[11px] font-bold flex items-center justify-center tabular-nums shrink-0">
                  {item.badge > 99 ? '99+' : item.badge}
                </span>
              )}
              <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
            </button>
          );
        })}

      {renderAppPinRow()}
      <ThemeToggleButton variant="row" />

      <div className="pt-2">
        <button
          type="button"
          onClick={() => setConfirmLogout(true)}
          className="w-full min-h-[48px] px-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-2"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>

      <HeadConfirmDialog
        open={confirmLogout}
        title="Sign out?"
        description={`Sign out ${session.name || 'Principal'} from this device?`}
        confirmLabel="Sign Out"
        danger
        onConfirm={() => {
          setConfirmLogout(false);
          onLogout();
        }}
        onCancel={() => setConfirmLogout(false)}
      />
      {renderPinModal()}
    </div>
  );
};
