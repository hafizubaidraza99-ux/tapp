import React, { useState, useEffect } from 'react';
import {
  School as SchoolIcon,
  Globe,
  KeyRound,
  LogOut,
  Check,
  GraduationCap,
  Calendar,
  Bell,
  ChevronRight,
} from 'lucide-react';
import { TeacherSession } from '../../types';
import {
  clearSession,
  changeTeacherPin,
  fetchFreshTeacherProfile,
  getStoredSession,
  loginWithPinById,
} from '../../services/authService';
import { getMyHalfLeave } from '../../services/halfLeaveService';
import { getAccountKey, updateSavedTeacherPin } from '../../services/accountService';
import { clearRateLimit } from '../../services/appLockService';
import { requestAndRegisterPushToken, disablePushNotifications } from '../../services/pushService';
import { CONNECTION_ERROR_MESSAGE, isConnectionError } from '../../lib/supabase';
import { formatWorkingDaysLabel } from '../../utils/workingDays';
import { PinActionResult, SetAppPinModal } from '../auth/SetAppPinModal';
import { ThemeToggleButton } from '../common/ThemeToggleButton';

interface ProfileScreenProps {
  session: TeacherSession;
  onLogout: () => void;
  onPinChanged?: (newPin: string) => void;
  onSchoolMetaResolved?: (meta: { schoolName?: string; timezone?: string; workingDays?: string }) => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  session,
  onLogout,
  onPinChanged,
  onSchoolMetaResolved,
}) => {
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinSavedNotice, setPinSavedNotice] = useState<string | null>(null);
  const [liveWorkingDays, setLiveWorkingDays] = useState<string | undefined>(() =>
    formatWorkingDaysLabel(session.workingDays)
  );

  const [notifState, setNotifState] = useState<'on' | 'off' | 'blocked'>('off');
  const [actionLoading, setActionLoading] = useState<'enabling' | 'disabling' | null>(null);
  const [blockedRetryMessage, setBlockedRetryMessage] = useState<string | null>(null);

  const schoolName = session.schoolName || 'School';
  const schoolTimezone = session.schoolTimezone || 'UTC';

  const refreshNotifStatus = () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifState('off');
      return;
    }
    const perm = Notification.permission;
    const hasToken = !!localStorage.getItem('teacher_app_push_token');
    if (perm === 'granted' && hasToken) {
      setNotifState('on');
    } else if (perm === 'denied') {
      setNotifState('blocked');
    } else {
      setNotifState('off');
    }
  };

  useEffect(() => {
    refreshNotifStatus();
    setBlockedRetryMessage(null);
    setLiveWorkingDays(formatWorkingDaysLabel(session.workingDays));
    const pin = session.pin || getStoredSession()?.pin || '';
    if (!pin || !session.teacherId) return;
    let cancelled = false;
    void fetchFreshTeacherProfile(
      {
        teacherId: session.teacherId,
        phone: session.whatsappNumber,
        pin,
        schoolId: session.schoolId,
      },
      { force: true }
    ).then(async (res) => {
      if (cancelled) return;
      let resolvedWorkingDays = res.workingDays;
      if (!resolvedWorkingDays) {
        const hl = await getMyHalfLeave().catch(() => null);
        if (cancelled) return;
        if (hl?.info?.workingDays) {
          resolvedWorkingDays = hl.info.workingDays;
        }
      }
      if (resolvedWorkingDays) {
        setLiveWorkingDays(resolvedWorkingDays);
      }
      if (resolvedWorkingDays || res.schoolName || res.schoolTimezone) {
        onSchoolMetaResolved?.({
          ...(res.schoolName ? { schoolName: res.schoolName } : {}),
          ...(res.schoolTimezone ? { timezone: res.schoolTimezone } : {}),
          ...(resolvedWorkingDays ? { workingDays: resolvedWorkingDays } : {}),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session.teacherId, session.whatsappNumber, session.pin, session.schoolId, session.workingDays, onSchoolMetaResolved]);

  const handleToggleNotifications = async () => {
    setBlockedRetryMessage(null);
    if (notifState === 'on') {
      setActionLoading('disabling');
      try {
        await disablePushNotifications(session.teacherId, session.pin || '');
        refreshNotifStatus();
      } catch (e) {
        refreshNotifStatus();
      } finally {
        setActionLoading(null);
      }
    } else {
      setActionLoading('enabling');
      try {
        await requestAndRegisterPushToken(session.teacherId, session.pin || '');
        refreshNotifStatus();
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'denied') {
          setBlockedRetryMessage('Still blocked — allow notifications for this site in your browser settings first, then tap Enable notifications again.');
        }
      } catch (e) {
        refreshNotifStatus();
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'denied') {
          setBlockedRetryMessage('Still blocked — allow notifications for this site in your browser settings first, then tap Enable notifications again.');
        }
      } finally {
        setActionLoading(null);
      }
    }
  };

  const handleLogout = () => {
    clearSession();
    onLogout();
  };

  const handleVerifyCurrentPin = async (currentPin: string): Promise<PinActionResult> => {
    try {
      const res = await loginWithPinById(session.teacherId, currentPin);
      if (res.success) {
        return { ok: true };
      }
      return {
        ok: false,
        error: res.error || 'Current PIN is incorrect.',
      };
    } catch (err: any) {
      return {
        ok: false,
        error: isConnectionError(err)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not verify current PIN. Please try again.',
      };
    }
  };

  const handleSaveTeacherPin = async (
    nextPin: string,
    currentPin?: string
  ): Promise<PinActionResult> => {
    if (!currentPin || !/^\d{4}$/.test(currentPin)) {
      return {
        ok: false,
        error: 'Current PIN is required.',
        resetToCurrent: true,
      };
    }
    try {
      const result = await changeTeacherPin({
        teacherId: session.teacherId,
        phone: session.whatsappNumber,
        oldPin: currentPin,
        newPin: nextPin,
      });

      if (!result.success) {
        const isConnErr = result.error === CONNECTION_ERROR_MESSAGE;
        return {
          ok: false,
          error: result.error || 'Failed to update PIN. Please verify your current PIN.',
          resetToCurrent: !isConnErr,
        };
      }

      updateSavedTeacherPin(session.teacherId, nextPin);
      clearRateLimit(getAccountKey('teacher', session.teacherId));
      if (onPinChanged) {
        onPinChanged(nextPin);
      }
      setPinSavedNotice('App PIN updated successfully.');
      setTimeout(() => setPinSavedNotice(null), 4000);
      return { ok: true };
    } catch (err: any) {
      return {
        ok: false,
        error: isConnectionError(err) ? CONNECTION_ERROR_MESSAGE : 'Failed to update PIN.',
      };
    }
  };

  return (
    <div className="flex-1 p-5 pb-8 overflow-y-auto space-y-5 bg-white dark:bg-[#0A0A0A]">
      {/* Teacher Profile Card */}
      <div className="p-5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm text-center">
        <div className="w-16 h-16 mx-auto mb-3 rounded-full bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] flex items-center justify-center font-bold text-2xl">
          {session.teacherName.charAt(0).toUpperCase()}
        </div>
        <h2 className="text-xl font-bold text-[#1D0410] dark:text-white">
          {session.teacherName}
        </h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 font-mono mt-0.5">
          {session.whatsappNumber}
        </p>

        {session.isHeadTeacher && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-100 dark:bg-[#0A0A0A] border border-neutral-200 dark:border-neutral-800 text-[#1D0410] dark:text-white text-xs font-semibold">
            <GraduationCap className="w-3.5 h-3.5" />
            <span>Head Teacher</span>
          </div>
        )}
      </div>

      {/* School Information Section */}
      <div className="space-y-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
          School Information
        </span>
        <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden shadow-sm">
          <div className="p-3.5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <SchoolIcon className="w-4 h-4 text-neutral-400" />
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300">School Name</span>
            </div>
            <span className="text-xs font-bold text-[#1D0410] dark:text-white max-w-[200px] truncate text-right">
              {schoolName}
            </span>
          </div>

          <div className="p-3.5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Globe className="w-4 h-4 text-neutral-400" />
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300">Timezone</span>
            </div>
            <span className="text-xs font-mono font-medium text-neutral-700 dark:text-neutral-300">
              {schoolTimezone}
            </span>
          </div>

          <div className="p-3.5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Calendar className="w-4 h-4 text-neutral-400" />
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300">Working Days</span>
            </div>
            <span className="text-xs font-bold text-[#1D0410] dark:text-white">
              {liveWorkingDays || formatWorkingDaysLabel(session.workingDays) || 'Not set'}
            </span>
          </div>

        </div>
      </div>

      {/* Notifications Setting Section */}
      <div className="space-y-2 pt-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
          Notifications
        </span>
        <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[#1D0410] dark:text-white">
                {notifState === 'on' && 'Notifications are on'}
                {notifState === 'off' && 'Notifications are off'}
                {notifState === 'blocked' && 'Notifications are blocked for this app'}
              </p>
              {notifState === 'blocked' && (
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 leading-relaxed">
                  Notifications are blocked for this app. Allow notifications for this site in your browser settings, then come back here and tap Enable notifications.
                </p>
              )}
              {blockedRetryMessage && (
                <p className="text-[11px] text-neutral-700 dark:text-neutral-300 mt-1.5 leading-relaxed">
                  {blockedRetryMessage}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleNotifications}
            disabled={actionLoading !== null}
            className={`w-full h-11 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 shadow-sm transition-all disabled:opacity-50 min-h-[44px] ${
              notifState === 'on'
                ? 'bg-neutral-100 hover:bg-neutral-200 dark:bg-[#0A0A0A] dark:hover:bg-[#262626] text-[#1D0410] dark:text-white border border-neutral-300 dark:border-neutral-700'
                : 'bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF]'
            }`}
          >
            {actionLoading === 'enabling' && 'Turning on…'}
            {actionLoading === 'disabling' && 'Turning off…'}
            {actionLoading === null && (notifState === 'on' ? 'Disable notifications' : 'Enable notifications')}
          </button>
        </div>
      </div>

      {/* Appearance / Dark Mode */}
      <div className="space-y-2 pt-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
          Appearance
        </span>
        <ThemeToggleButton variant="row" />
      </div>

      {/* Security / App PIN */}
      <div className="space-y-2 pt-1">
        <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
          Security
        </span>
        {pinSavedNotice && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{pinSavedNotice}</span>
          </div>
        )}
        <button
          type="button"
          onClick={() => setShowPinModal(true)}
          className="w-full min-h-[60px] p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 shadow-sm flex items-center gap-3 text-left hover:bg-neutral-50 dark:hover:bg-[#262626] transition-colors ios-active"
        >
          <div className="w-10 h-10 rounded-xl bg-[#1D0410] dark:bg-[#111111] text-[#C9A227] flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
              Change App PIN
            </p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
              PIN lock on reopen
            </p>
          </div>
          <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[11px] font-bold shrink-0">
            Set
          </span>
          <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
        </button>
      </div>

      {/* Account Actions */}
      <div className="space-y-2.5 pt-1">
        <button
          type="button"
          onClick={handleLogout}
          className="w-full min-h-[48px] px-4 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs flex items-center justify-center gap-2 hover:bg-neutral-100 dark:hover:bg-[#262626] transition-colors ios-active"
        >
          <LogOut className="w-4 h-4 text-rose-600" />
          <span>Sign Out / Switch Teacher</span>
        </button>
      </div>

      <SetAppPinModal
        open={showPinModal}
        isPinSet
        description="Updates your 4-digit PIN for sign-in and reopening the app."
        onVerifyCurrent={handleVerifyCurrentPin}
        onSavePin={handleSaveTeacherPin}
        onClose={() => setShowPinModal(false)}
      />
    </div>
  );
};
