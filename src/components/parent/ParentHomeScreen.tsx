import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  LogOut,
  RefreshCw,
  AlertCircle,
  Calendar,
  UserPlus,
  CheckCircle2,
  XCircle,
  Clock3,
  Receipt,
  Check,
  Bell,
  Megaphone,
  FileText,
  Users,
  ArrowLeftRight,
  ChevronRight,
  KeyRound,
} from 'lucide-react';
import {
  AnnouncementItem,
  ChildAttendanceRow,
  ChildFeeChallan,
  DEFAULT_SCHOOL_FUNCTIONS,
  ParentChild,
  ParentMonthlyReport,
  ParentSession,
  ParentTabKey,
  SchoolFunctions,
  StudentAttendanceStatus,
  StudentReportCard,
} from '../../types';
import {
  getMyChildren,
  getChildAttendance,
  getMyChildFees,
  parentFeeDone,
  getParentAnnouncements,
  getParentMonthlyReport,
  getMyLeaveApplications,
  peekParentChildAttendanceCache,
  peekParentChildFeesCache,
  saveParentSession,
  saveRememberedParent,
} from '../../services/parentService';
import {
  getSavedSchoolName,
  getSchoolDetails,
  isGenericSchoolName,
  saveSchoolName,
} from '../../services/schoolService';
import { getChats, getTotalUnreadCount } from '../../services/chatService';
import { requestAndRegisterParentPushToken } from '../../services/pushService';
import { AmelinaLogo } from '../common/AmelinaLogo';
import { NotificationsModal } from '../common/NotificationsModal';
import { AccountAvatarButton } from '../common/AccountAvatarButton';
import { ThemeToggleButton } from '../common/ThemeToggleButton';
import { ApplyLeaveModal } from './ApplyLeaveModal';
import { ParentTabBar } from './ParentTabBar';
import { ChatScreen } from '../chat/ChatScreen';
import { fromParentSession, getAccountKey, upsertAccount } from '../../services/accountService';
import {
  clearRateLimit,
  hasExplicitAppPin,
  setLocalAppPin,
  verifyLocalAppPin,
} from '../../services/appLockService';
import { PinActionResult, SetAppPinModal } from '../auth/SetAppPinModal';
import { CONNECTION_ERROR_MESSAGE, isConnectionError } from '../../lib/supabase';
import {
  formatAnnouncementDate,
  isAnnouncementFromToday,
  hasUnseenTodayAnnouncement,
  getSeenTimestampForAnnouncements,
  mergeNotificationsNewestFirst,
  buildParentLeaveNotificationItems,
  buildParentFeeNotificationItems,
  buildParentReportCardNotificationItems,
  normalizeMonthKey,
} from '../../utils/dateUtils';
import {
  formatPercentScore,
  getParentReportCards,
  mergeReportCardsIntoMonthlyReport,
} from '../../services/reportCardService';
import { ReportCardPanel } from '../reportCard/ReportCardPanel';

interface ParentHomeScreenProps {
  session: ParentSession;
  schoolFunctions?: SchoolFunctions;
  accountName?: string;
  onOpenAccounts?: () => void;
  onSignOut: () => void | Promise<void>;
  onAddAnotherChild: () => void;
  onSchoolNameResolved?: (schoolName: string) => void;
}

function getDeviceTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatParentDate(dateStr: string): string {
  try {
    const [year, month, day] = dateStr.slice(0, 10).split('-').map(Number);
    if (!year || !month || !day) return dateStr;
    const dateObj = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).formatToParts(dateObj);
    const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
    const dayPart = parts.find((p) => p.type === 'day')?.value || '';
    const monthPart = parts.find((p) => p.type === 'month')?.value || '';
    const yearPart = parts.find((p) => p.type === 'year')?.value || '';
    return weekday && dayPart && monthPart && yearPart
      ? `${weekday}, ${dayPart} ${monthPart} ${yearPart}`
      : dateStr;
  } catch {
    return dateStr;
  }
}

function formatFeeMonth(monthStr: string): string {
  const match = String(monthStr || '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!match) return monthStr;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!year || month < 1 || month > 12) return monthStr;
  try {
    const dateObj = new Date(Date.UTC(year, month - 1, 1, 12, 0, 0));
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    }).format(dateObj);
  } catch {
    return monthStr;
  }
}

function formatFeeAmount(amount: string | number | null | undefined): string {
  if (amount === null || amount === undefined || String(amount).trim() === '') return '';
  const num =
    typeof amount === 'number' ? amount : Number(String(amount).replace(/,/g, '').trim());
  if (Number.isNaN(num)) {
    return `Rs. ${String(amount).trim()}`;
  }
  return `Rs. ${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(num)}`;
}

function formatDueDate(monthStr: string, dueDay: number | string | null | undefined): string | null {
  if (dueDay === null || dueDay === undefined || String(dueDay).trim() === '') return null;
  const dayNum = Number(String(dueDay).trim());
  const monthLabel = formatFeeMonth(monthStr);
  if (Number.isNaN(dayNum) || dayNum <= 0 || !monthLabel || monthLabel === monthStr) {
    return null;
  }
  return `Due date: ${dayNum} ${monthLabel}`;
}

function getStatusMeta(status: StudentAttendanceStatus): {
  label: string;
  dotClass: string;
  chipClass: string;
  textClass: string;
  Icon: typeof CheckCircle2;
} {
  switch (status) {
    case 'present':
      return {
        label: 'Present',
        dotClass: 'bg-emerald-500',
        chipClass:
          'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
        textClass: 'text-emerald-700 dark:text-emerald-400',
        Icon: CheckCircle2,
      };
    case 'absent':
      return {
        label: 'Absent',
        dotClass: 'bg-rose-500',
        chipClass:
          'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70',
        textClass: 'text-rose-700 dark:text-rose-400',
        Icon: XCircle,
      };
    case 'late':
      return {
        label: 'Late',
        dotClass: 'bg-amber-500',
        chipClass:
          'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
        textClass: 'text-amber-700 dark:text-amber-400',
        Icon: Clock3,
      };
    case 'leave':
      return {
        label: 'Leave',
        dotClass: 'bg-sky-500',
        chipClass:
          'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70',
        textClass: 'text-sky-700 dark:text-sky-400',
        Icon: Calendar,
      };
  }
}

export const ParentHomeScreen: React.FC<ParentHomeScreenProps> = ({
  session,
  schoolFunctions = DEFAULT_SCHOOL_FUNCTIONS,
  accountName,
  onOpenAccounts,
  onSignOut,
  onAddAnotherChild,
  onSchoolNameResolved,
}) => {
  const [children, setChildren] = useState<ParentChild[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [schoolName, setSchoolName] = useState<string>(
    !isGenericSchoolName(session.school_name)
      ? session.school_name
      : getSavedSchoolName(session.school_id) || 'School'
  );
  const schoolNameRef = useRef<string>(schoolName);
  useEffect(() => {
    schoolNameRef.current = schoolName;
  }, [schoolName]);
  useEffect(() => {
    const candidate = !isGenericSchoolName(session.school_name)
      ? session.school_name.trim()
      : getSavedSchoolName(session.school_id) || '';
    if (candidate && candidate !== schoolNameRef.current) {
      setSchoolName(candidate);
    } else if (!candidate && isGenericSchoolName(schoolNameRef.current) && session.school_id) {
      let cancelled = false;
      void getSchoolDetails(session.school_id, { force: true })
        .then((details) => {
          if (cancelled) return;
          const resolved = String(details?.school?.name ?? '').trim();
          if (resolved && !isGenericSchoolName(resolved)) {
            saveSchoolName(session.school_id, resolved);
            setSchoolName(resolved);
          }
        })
        .catch(() => null);
      return () => {
        cancelled = true;
      };
    }
  }, [session.school_id, session.school_name]);
  const [loadingChildren, setLoadingChildren] = useState<boolean>(true);
  const [childrenError, setChildrenError] = useState<string | null>(null);

  const [attendanceRecords, setAttendanceRecords] = useState<ChildAttendanceRow[]>([]);
  const [loadingAttendance, setLoadingAttendance] = useState<boolean>(false);
  const [attendanceError, setAttendanceError] = useState<string | null>(null);

  const [feeChallans, setFeeChallans] = useState<ChildFeeChallan[]>([]);
  const [loadingFees, setLoadingFees] = useState<boolean>(false);
  const [feesError, setFeesError] = useState<string | null>(null);
  const [confirmingChallan, setConfirmingChallan] = useState<ChildFeeChallan | null>(null);
  const [savingFeeDone, setSavingFeeDone] = useState<boolean>(false);
  const [feeDoneError, setFeeDoneError] = useState<string | null>(null);

  const [showNotifCard, setShowNotifCard] = useState<boolean>(() => {
    try {
      if (typeof window === 'undefined' || !('Notification' in window)) return false;
      if (Notification.permission !== 'default') return false;
      return sessionStorage.getItem('parent_app_notif_hidden') !== 'true';
    } catch {
      return false;
    }
  });
  const [requestingNotif, setRequestingNotif] = useState<boolean>(false);
  const [signingOut, setSigningOut] = useState<boolean>(false);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [leaveNotifItems, setLeaveNotifItems] = useState<AnnouncementItem[]>([]);
  const [allChildFeeChallans, setAllChildFeeChallans] = useState<ChildFeeChallan[]>([]);
  const [loadingAnnouncements, setLoadingAnnouncements] = useState<boolean>(false);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);
  const lastSeenKey = `parent_app_notif_last_seen_${session.parent_id}`;
  const [lastSeenIso, setLastSeenIso] = useState<string | null>(() => {
    try {
      return localStorage.getItem(lastSeenKey);
    } catch {
      return null;
    }
  });
  const [monthlyReport, setMonthlyReport] = useState<ParentMonthlyReport>({
    month: '',
    children: [],
  });
  const [reportCards, setReportCards] = useState<StudentReportCard[]>([]);
  const [loadingReportCards, setLoadingReportCards] = useState<boolean>(false);
  const [reportCardsError, setReportCardsError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ParentTabKey>('home');
  const [chatUnreadCount, setChatUnreadCount] = useState<number>(0);

  const parentAccountKey = getAccountKey('parent', session.parent_id);
  const [appPinSet, setAppPinSet] = useState<boolean>(() =>
    hasExplicitAppPin(parentAccountKey)
  );
  const [showPinModal, setShowPinModal] = useState<boolean>(false);
  const [pinSavedNotice, setPinSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setAppPinSet(hasExplicitAppPin(parentAccountKey));
    setShowPinModal(false);
    setPinSavedNotice(null);
  }, [parentAccountKey]);

  const handleVerifyParentAppPin = useCallback(
    async (currentPin: string): Promise<PinActionResult> => {
      const ok = await verifyLocalAppPin(parentAccountKey, currentPin);
      if (!ok) {
        return { ok: false, error: 'Current PIN is incorrect.' };
      }
      return { ok: true };
    },
    [parentAccountKey]
  );

  const handleSaveParentAppPin = useCallback(
    async (newPin: string): Promise<PinActionResult> => {
      try {
        const wasSet = hasExplicitAppPin(parentAccountKey);
        await setLocalAppPin(parentAccountKey, newPin, 'custom');
        clearRateLimit(parentAccountKey);
        setAppPinSet(true);
        setPinSavedNotice(
          wasSet ? 'App PIN updated successfully.' : 'App PIN set successfully.'
        );
        setTimeout(() => setPinSavedNotice(null), 4000);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not save App PIN. Please try again.' };
      }
    },
    [parentAccountKey]
  );

  const attendanceReqIdRef = useRef<number>(0);
  const feesReqIdRef = useRef<number>(0);
  const feeNotifReqIdRef = useRef<number>(0);
  const childrenRef = useRef<ParentChild[]>([]);

  useEffect(() => {
    childrenRef.current = children;
  }, [children]);

  // Reset per-account notification, fee, and tab states cleanly on account switch
  useEffect(() => {
    setActiveTab('home');
    setAnnouncements([]);
    setLeaveNotifItems([]);
    setAllChildFeeChallans([]);
    setFeeChallans([]);
    setReportCards([]);
    setReportCardsError(null);
    setShowNotifications(false);
    try {
      setLastSeenIso(localStorage.getItem(`parent_app_notif_last_seen_${session.parent_id}`));
    } catch {
      setLastSeenIso(null);
    }
  }, [session.parent_id]);

  // If the school turns Fees off while the parent is on the Fees tab, return to Home
  useEffect(() => {
    if (!schoolFunctions.fees && activeTab === 'fees') {
      setActiveTab('home');
    }
  }, [schoolFunctions.fees, activeTab]);

  const loadFeeNotifications = useCallback(
    async (childrenList?: ParentChild[]) => {
      const reqId = ++feeNotifReqIdRef.current;
      if (!schoolFunctions.announcements || !schoolFunctions.fees) {
        setAllChildFeeChallans([]);
        return;
      }

      const targets = childrenList ?? childrenRef.current;
      if (!targets || targets.length === 0) {
        return;
      }

      try {
        const results = await Promise.allSettled(
          targets.map((child) =>
            getMyChildFees(session, child.student_id).then((res) => ({
              child,
              res,
            }))
          )
        );
        if (reqId !== feeNotifReqIdRef.current) return;

        const collected: ChildFeeChallan[] = [];
        for (const entry of results) {
          if (entry.status !== 'fulfilled') continue;
          const { child, res } = entry.value;
          if (res.error) continue;
          for (const challan of res.challans) {
            if (challan.school_name && !isGenericSchoolName(challan.school_name)) {
              applyResolvedSchoolName(challan.school_name);
            }
            collected.push({
              ...challan,
              student_name: challan.student_name || child.student_name,
            });
          }
        }
        setAllChildFeeChallans(collected);
      } catch {
        // Silent fallback: bell still shows other notifications
      }
    },
    [session, schoolFunctions.announcements, schoolFunctions.fees]
  );

  const applyResolvedSchoolName = useCallback(
    (candidate?: string | null) => {
      const trimmed = String(candidate || '').trim();
      if (!trimmed || isGenericSchoolName(trimmed)) return;
      if (session.school_id) {
        saveSchoolName(session.school_id, trimmed);
      }
      setSchoolName((prev) => (prev === trimmed ? prev : trimmed));
      try {
        const updatedSession: ParentSession = { ...session, school_name: trimmed };
        if (session.school_name !== trimmed) {
          saveParentSession(updatedSession);
          saveRememberedParent({
            parent_id: session.parent_id,
            phone: session.phone || '',
            school_id: session.school_id,
            school_name: trimmed,
          });
        }
        const baseAccount = fromParentSession(updatedSession);
        upsertAccount(
          accountName ? { ...baseAccount, name: accountName } : baseAccount,
          false
        );
        onSchoolNameResolved?.(trimmed);
      } catch {
        // Ignore storage errors
      }
    },
    [session, accountName, onSchoolNameResolved]
  );

  const loadChildren = useCallback(async () => {
    setLoadingChildren(true);
    setChildrenError(null);
    try {
      const [res, schoolRes] = await Promise.all([
        getMyChildren(session.parent_id, session.pin),
        session.school_id
          ? getSchoolDetails(session.school_id).catch(() => null)
          : Promise.resolve(null),
      ]);
      let resolvedNameFromServer = '';
      if (schoolRes?.school?.name && !isGenericSchoolName(schoolRes.school.name)) {
        resolvedNameFromServer = schoolRes.school.name;
        applyResolvedSchoolName(schoolRes.school.name);
      }
      if (res.error) {
        setChildrenError(res.error);
        setChildren([]);
        setAllChildFeeChallans([]);
      } else {
        setChildren(res.children);
        childrenRef.current = res.children;
        const childSchoolName =
          res.schoolName ||
          res.children.find((c) => !isGenericSchoolName(c.school_name))?.school_name ||
          '';
        if (childSchoolName && !isGenericSchoolName(childSchoolName)) {
          resolvedNameFromServer = childSchoolName;
          applyResolvedSchoolName(childSchoolName);
        }

        const effectiveSchoolId =
          res.schoolId ||
          res.children.find((c) => c.school_id)?.school_id ||
          session.school_id;
        if (
          effectiveSchoolId &&
          (effectiveSchoolId !== session.school_id ||
            (isGenericSchoolName(resolvedNameFromServer) && isGenericSchoolName(schoolNameRef.current)))
        ) {
          void getSchoolDetails(effectiveSchoolId, { force: true })
            .then((extraSchoolRes) => {
              if (extraSchoolRes?.school?.name && !isGenericSchoolName(extraSchoolRes.school.name)) {
                applyResolvedSchoolName(extraSchoolRes.school.name);
              }
            })
            .catch(() => null);
        }

        setSelectedStudentId((prev) =>
          prev && res.children.some((c) => c.student_id === prev)
            ? prev
            : res.children[0]?.student_id || ''
        );
        void loadFeeNotifications(res.children);
      }
    } catch {
      setChildrenError(CONNECTION_ERROR_MESSAGE);
      setChildren([]);
      setAllChildFeeChallans([]);
    } finally {
      setLoadingChildren(false);
    }
  }, [session.parent_id, session.pin, session.school_id, loadFeeNotifications, applyResolvedSchoolName]);

  const loadAttendance = useCallback(
    async (studentId: string) => {
      const reqId = ++attendanceReqIdRef.current;
      if (!studentId) {
        setAttendanceRecords([]);
        setAttendanceError(null);
        setLoadingAttendance(false);
        return;
      }
      const cached = peekParentChildAttendanceCache(session.parent_id, studentId, 60);
      if (cached) {
        setAttendanceRecords(cached);
        setLoadingAttendance(false);
      } else {
        setLoadingAttendance(true);
      }
      setAttendanceError(null);
      try {
        const res = await getChildAttendance(session.parent_id, session.pin, studentId, 60);
        if (reqId !== attendanceReqIdRef.current) return;
        if (res.error) {
          if (!cached) {
            setAttendanceError(res.error);
            setAttendanceRecords([]);
          }
        } else {
          setAttendanceRecords(res.records);
        }
      } catch {
        if (reqId !== attendanceReqIdRef.current) return;
        if (!cached) {
          setAttendanceError(CONNECTION_ERROR_MESSAGE);
          setAttendanceRecords([]);
        }
      } finally {
        if (reqId === attendanceReqIdRef.current) {
          setLoadingAttendance(false);
        }
      }
    },
    [session.parent_id, session.pin]
  );

  const loadFees = useCallback(
    async (studentId: string) => {
      const reqId = ++feesReqIdRef.current;
      if (!schoolFunctions.fees || !studentId) {
        setFeeChallans([]);
        setFeesError(null);
        setLoadingFees(false);
        return;
      }
      const cached = peekParentChildFeesCache(session.parent_id, studentId);
      if (cached) {
        setFeeChallans(cached);
        setLoadingFees(false);
      } else {
        setLoadingFees(true);
      }
      setFeesError(null);
      try {
        const res = await getMyChildFees(session, studentId);
        if (reqId !== feesReqIdRef.current) return;
        if (res.error) {
          if (!cached) {
            setFeesError(res.error);
            setFeeChallans([]);
          }
        } else {
          setFeeChallans(res.challans);
          const foundSchoolName = res.challans.find(
            (c) => c.school_name && !isGenericSchoolName(c.school_name)
          )?.school_name;
          if (foundSchoolName) {
            applyResolvedSchoolName(foundSchoolName);
          }
        }
      } catch {
        if (reqId !== feesReqIdRef.current) return;
        if (!cached) {
          setFeesError(CONNECTION_ERROR_MESSAGE);
          setFeeChallans([]);
        }
      } finally {
        if (reqId === feesReqIdRef.current) {
          setLoadingFees(false);
        }
      }
    },
    [session, schoolFunctions.fees]
  );

  const loadAnnouncements = useCallback(async () => {
    if (!schoolFunctions.announcements) {
      setAnnouncements([]);
      setShowNotifications(false);
      return;
    }
    setLoadingAnnouncements(true);
    try {
      const res = await getParentAnnouncements(session.parent_id, session.pin, 30);
      setAnnouncements(res.announcements);
    } catch {
      // Silent fallback: never block Parent Home on announcement failure
    } finally {
      setLoadingAnnouncements(false);
    }
  }, [session.parent_id, session.pin, schoolFunctions.announcements]);

  const loadLeaveNotifications = useCallback(async () => {
    if (!schoolFunctions.announcements) {
      setLeaveNotifItems([]);
      return;
    }
    try {
      const res = await getMyLeaveApplications(session.parent_id, session.pin);
      if (res.ok) {
        setLeaveNotifItems(buildParentLeaveNotificationItems(res.applications));
      }
    } catch {
      // Silent fallback: bell still shows other notifications
    }
  }, [session.parent_id, session.pin, schoolFunctions.announcements]);

  const loadMonthlyReport = useCallback(async (force = false) => {
    if (!schoolFunctions.monthly_report) {
      setMonthlyReport({ month: '', children: [] });
      return;
    }
    try {
      const currentMonth =
        normalizeMonthKey(getDeviceTodayDateString()) || getDeviceTodayDateString().slice(0, 7);
      const report = await getParentMonthlyReport(session.parent_id, session.pin, currentMonth, {
        force,
      });
      setMonthlyReport(report);
    } catch (err) {
      const currentMonth =
        normalizeMonthKey(getDeviceTodayDateString()) || getDeviceTodayDateString().slice(0, 7);
      setMonthlyReport({
        month: currentMonth,
        children: [],
        error: isConnectionError(err)
          ? CONNECTION_ERROR_MESSAGE
          : 'Could not load monthly report (get_parent_monthly_report).',
      });
    }
  }, [session.parent_id, session.pin, schoolFunctions.monthly_report]);

  const loadReportCards = useCallback(async (force = false) => {
    setLoadingReportCards(true);
    setReportCardsError(null);
    try {
      const res = await getParentReportCards(session.parent_id, session.pin, undefined, undefined, {
        force,
      });
      if (!res.ok) {
        setReportCardsError(res.error || 'Could not load report cards.');
      } else {
        setReportCards(res.report_cards);
      }
    } catch {
      setReportCardsError('Could not load report cards.');
    } finally {
      setLoadingReportCards(false);
    }
  }, [session.parent_id, session.pin]);

  const loadChatUnread = useCallback(async () => {
    try {
      const res = await getChats('parent', session.parent_id, session.pin);
      if (res.success) {
        setChatUnreadCount(getTotalUnreadCount(res.chats));
      }
    } catch {
      // Silent fallback
    }
  }, [session.parent_id, session.pin]);

  useEffect(() => {
    void loadChildren();
    const timer = setTimeout(() => {
      void loadAnnouncements();
      void loadLeaveNotifications();
      void loadMonthlyReport(false);
      void loadReportCards(false);
      void loadChatUnread();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadChildren, loadAnnouncements, loadLeaveNotifications, loadMonthlyReport, loadReportCards, loadChatUnread]);

  useEffect(() => {
    const handleReturnRefresh = () => {
      if (document.visibilityState === 'visible') {
        void loadMonthlyReport(true);
        void loadReportCards(true);
      }
    };
    window.addEventListener('focus', handleReturnRefresh);
    document.addEventListener('visibilitychange', handleReturnRefresh);
    return () => {
      window.removeEventListener('focus', handleReturnRefresh);
      document.removeEventListener('visibilitychange', handleReturnRefresh);
    };
  }, [loadMonthlyReport, loadReportCards]);

  useEffect(() => {
    setFeesError(null);
    setConfirmingChallan(null);
    setFeeDoneError(null);
    setAttendanceError(null);

    if (selectedStudentId) {
      const cachedAtt = peekParentChildAttendanceCache(session.parent_id, selectedStudentId, 60);
      setAttendanceRecords(cachedAtt || []);
      const cachedFees = schoolFunctions.fees
        ? peekParentChildFeesCache(session.parent_id, selectedStudentId)
        : null;
      setFeeChallans(cachedFees || []);

      void loadAttendance(selectedStudentId);
      if (schoolFunctions.fees) {
        void loadFees(selectedStudentId);
      }
    } else {
      setAttendanceRecords([]);
      setFeeChallans([]);
    }
  }, [selectedStudentId, loadAttendance, loadFees, schoolFunctions.fees, session.parent_id]);

  const handleSelectChild = (studentId: string) => {
    if (studentId === selectedStudentId) return;
    setFeesError(null);
    setConfirmingChallan(null);
    setFeeDoneError(null);
    setAttendanceError(null);
    setSelectedStudentId(studentId);
  };

  const handleConfirmFeeDone = async () => {
    if (!confirmingChallan || savingFeeDone) return;
    const targetChallanId = confirmingChallan.challan_id;

    setSavingFeeDone(true);
    setFeeDoneError(null);
    try {
      const res = await parentFeeDone(session, targetChallanId);
      if (res.success) {
        const nextStatus = res.status || 'parent_done';
        setFeeChallans((prev) =>
          prev.map((item) =>
            item.challan_id === targetChallanId ? { ...item, status: nextStatus } : item
          )
        );
        setConfirmingChallan(null);
        void loadMonthlyReport();
      } else {
        setFeeDoneError(res.error || 'Could not save. Please try again.');
      }
    } catch {
      setFeeDoneError(CONNECTION_ERROR_MESSAGE);
    } finally {
      setSavingFeeDone(false);
    }
  };

  const selectedChild =
    children.find((c) => c.student_id === selectedStudentId) || children[0] || null;

  const deviceToday = getDeviceTodayDateString();
  const currentMonthStr = deviceToday.slice(0, 7);
  const newestRow = attendanceRecords[0] || null;
  const isMarkedToday = Boolean(newestRow && newestRow.date === deviceToday);

  // Also opportunistically resolve school name from any fee challan if header is still generic
  const challanSchoolName =
    feeChallans.find((c) => c.school_name && !isGenericSchoolName(c.school_name))?.school_name ||
    allChildFeeChallans.find((c) => c.school_name && !isGenericSchoolName(c.school_name))?.school_name ||
    '';
  useEffect(() => {
    if (challanSchoolName && isGenericSchoolName(schoolName)) {
      applyResolvedSchoolName(challanSchoolName);
    }
  }, [challanSchoolName, schoolName, applyResolvedSchoolName]);

  // Prioritize current month's challan first, then fall back to most recent challan
  const currentMonthChallan =
    feeChallans.find(
      (c) => (normalizeMonthKey(c.month) || String(c.month || '').slice(0, 7)) === currentMonthStr
    ) || null;
  const newestChallan = currentMonthChallan || feeChallans[0] || null;
  const olderChallans = newestChallan
    ? feeChallans.filter((c) => c.challan_id !== newestChallan.challan_id)
    : [];

  const normalizedReportMonth = normalizeMonthKey(monthlyReport.month);

  // Default Monthly Report to current month (e.g. December 2026) even if backend RPC returns previous month
  const baseEffectiveMonthlyReport: ParentMonthlyReport = (() => {
    const childRemarkLookup = new Map<string, string>();
    children.forEach((c) => {
      if (c.remark && c.remark.trim()) childRemarkLookup.set(c.student_id, c.remark.trim());
    });

    if (normalizedReportMonth === currentMonthStr && monthlyReport.children.length > 0) {
      return {
        ...monthlyReport,
        month: normalizedReportMonth,
        children: monthlyReport.children.map((mc) => ({
          ...mc,
          remark: mc.remark || childRemarkLookup.get(mc.student_id) || null,
        })),
      };
    }
    if (children.length === 0) {
      return monthlyReport;
    }
    const builtChildren = children.map((child) => {
      const matchedCurrent =
        monthlyReport.children.find(
          (c) =>
            c.student_id === child.student_id &&
            (normalizeMonthKey(c.month) || String(c.month || '').slice(0, 7)) === currentMonthStr
        ) ||
        (!normalizedReportMonth || normalizedReportMonth === currentMonthStr
          ? monthlyReport.children.find((c) => c.student_id === child.student_id)
          : undefined);
      const anyMatchingRemark =
        matchedCurrent?.remark ||
        monthlyReport.children.find(
          (c) =>
            c.student_id === child.student_id &&
            Boolean(c.remark) &&
            (!c.month ||
              (normalizeMonthKey(c.month) || String(c.month || '').slice(0, 7)) === currentMonthStr)
        )?.remark ||
        child.remark ||
        null;
      const isSelected = selectedChild?.student_id === child.student_id;
      const monthAtt = isSelected
        ? attendanceRecords.filter((r) => String(r.date || '').slice(0, 7) === currentMonthStr)
        : [];
      let presentDays = 0;
      let absentDays = 0;
      let lateDays = 0;
      for (const r of monthAtt) {
        if (r.status === 'present') presentDays += 1;
        else if (r.status === 'absent') absentDays += 1;
        else if (r.status === 'late') lateDays += 1;
      }
      const childChallan =
        (isSelected
          ? feeChallans.find(
              (c) =>
                (normalizeMonthKey(c.month) || String(c.month || '').slice(0, 7)) === currentMonthStr
            )
          : null) ||
        allChildFeeChallans.find(
          (c) =>
            c.student_name === child.student_name &&
            (normalizeMonthKey(c.month) || String(c.month || '').slice(0, 7)) === currentMonthStr
        ) ||
        null;
      const feeStatus =
        childChallan?.status === 'paid' ||
        childChallan?.status === 'pending' ||
        childChallan?.status === 'parent_done'
          ? childChallan.status
          : matchedCurrent?.fee_status ?? null;
      return {
        student_id: child.student_id,
        student_name: child.student_name,
        class_name: child.class_name || matchedCurrent?.class_name || '',
        month: currentMonthStr,
        present_days:
          matchedCurrent && matchedCurrent.present_days >= presentDays
            ? matchedCurrent.present_days
            : presentDays,
        absent_days:
          matchedCurrent && matchedCurrent.absent_days >= absentDays
            ? matchedCurrent.absent_days
            : absentDays,
        late_days:
          matchedCurrent && matchedCurrent.late_days >= lateDays
            ? matchedCurrent.late_days
            : lateDays,
        fee_status: feeStatus,
        fee_amount: childChallan?.amount ?? matchedCurrent?.fee_amount ?? null,
        remark: anyMatchingRemark,
      };
    });
    return {
      month: currentMonthStr,
      children: builtChildren,
      ...(monthlyReport.error ? { error: monthlyReport.error } : {}),
    };
  })();
  const effectiveMonthlyReport = mergeReportCardsIntoMonthlyReport(
    baseEffectiveMonthlyReport,
    reportCards,
    baseEffectiveMonthlyReport.month || currentMonthStr
  );
  const previousMonthReport =
    normalizedReportMonth &&
    normalizedReportMonth !== currentMonthStr &&
    monthlyReport.children.length > 0
      ? mergeReportCardsIntoMonthlyReport(
          { ...monthlyReport, month: normalizedReportMonth },
          reportCards,
          normalizedReportMonth
        )
      : null;

  const handleRefresh = () => {
    void loadAnnouncements();
    void loadLeaveNotifications();
    void loadMonthlyReport(true);
    void loadReportCards(true);
    void loadChatUnread();
    if (selectedStudentId && children.length > 0) {
      loadAttendance(selectedStudentId);
      loadFees(selectedStudentId);
      void loadFeeNotifications(children);
    } else {
      loadChildren();
    }
  };

  const handleAllowNotifications = async () => {
    if (requestingNotif) return;
    setRequestingNotif(true);
    try {
      const res = await requestAndRegisterParentPushToken(session.parent_id, session.pin);
      if (res.permission === 'granted') {
        setShowNotifCard(false);
      } else if (res.permission === 'denied' || res.permission === 'unsupported') {
        try {
          sessionStorage.setItem('parent_app_notif_hidden', 'true');
        } catch {}
        setShowNotifCard(false);
      }
    } catch {
      // Silent best-effort; never show developer errors
    } finally {
      setRequestingNotif(false);
    }
  };

  const handleSignOutClick = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  const pendingBannerName =
    newestChallan?.student_name || selectedChild?.student_name || '';

  const todayAnnouncements = announcements.filter((item) =>
    isAnnouncementFromToday(item.created_at)
  );
  const feeNotifItems = schoolFunctions.fees
    ? buildParentFeeNotificationItems(
        [...feeChallans, ...allChildFeeChallans],
        selectedChild?.student_name
      )
    : [];
  const reportCardNotifItems = buildParentReportCardNotificationItems(reportCards);
  const mergedNotifications = mergeNotificationsNewestFirst(
    announcements,
    leaveNotifItems,
    feeNotifItems,
    reportCardNotifItems
  );
  const hasUnreadToday = hasUnseenTodayAnnouncement(mergedNotifications, lastSeenIso);

  const handleOpenNotifications = () => {
    setShowNotifications(true);
    const seenIso = getSeenTimestampForAnnouncements(mergedNotifications);
    setLastSeenIso(seenIso);
    try {
      localStorage.setItem(lastSeenKey, seenIso);
    } catch {}
    void loadAnnouncements();
    void loadLeaveNotifications();
    void loadReportCards(true);
    void loadFeeNotifications(childrenRef.current);
  };

  const handleTabChange = (tab: ParentTabKey) => {
    setActiveTab(tab);
    if (tab === 'home' || tab === 'chat') {
      void loadChatUnread();
    }
    if (tab === 'fees' && selectedStudentId && schoolFunctions.fees && feeChallans.length === 0) {
      void loadFees(selectedStudentId);
    }
  };

  const renderChildSelector = () => (
    <>
      {children.length === 1 && selectedChild && (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#1D0410] dark:text-white truncate">
              {selectedChild.student_name}
            </h2>
            {selectedChild.class_name && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                {selectedChild.class_name}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loadingAttendance || loadingFees}
            aria-label="Refresh"
            className="w-11 h-11 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-[#262626] transition-colors shrink-0"
          >
            <RefreshCw
              className={`w-4 h-4 ${loadingAttendance || loadingFees ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      )}

      {children.length > 1 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Your Children
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loadingAttendance || loadingFees}
              aria-label="Refresh"
              className="w-11 h-11 rounded-full bg-neutral-100 dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 flex items-center justify-center hover:bg-neutral-200 dark:hover:bg-[#262626] transition-colors shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 ${loadingAttendance || loadingFees ? 'animate-spin' : ''}`}
              />
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {children.map((child) => {
              const isSelected = selectedChild?.student_id === child.student_id;
              return (
                <button
                  key={child.student_id}
                  type="button"
                  onClick={() => handleSelectChild(child.student_id)}
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold text-left transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] border border-[#FFFFFF] shadow-sm'
                      : 'bg-neutral-100 dark:bg-[#1A1A1A] text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600'
                  }`}
                >
                  <span>{child.student_name}</span>
                  {child.class_name && (
                    <span
                      className={`ml-1.5 ${
                        isSelected
                          ? 'text-neutral-300 dark:text-neutral-600'
                          : 'text-neutral-500 dark:text-neutral-400'
                      }`}
                    >
                      · {child.class_name}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </>
  );

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-[#0A0A0A]">
      {/* Parent Header */}
      <div className="shrink-0 px-4 pt-3 pb-2.5 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AmelinaLogo size="sm" />
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight text-[#1D0410] dark:text-white truncate">
                {schoolName}
              </h1>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                Parent Portal
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <ThemeToggleButton variant="icon" />
            {schoolFunctions.announcements && (
              <button
                type="button"
                onClick={handleOpenNotifications}
                aria-label="Notifications"
                className="relative w-11 h-11 rounded-xl bg-neutral-100 dark:bg-[#1A1A1A] hover:bg-neutral-200 dark:hover:bg-[#262626] border border-neutral-200 dark:border-neutral-700 text-[#1D0410] dark:text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <Bell className="w-4 h-4" />
                {hasUnreadToday && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#1A1A1A]"
                  />
                )}
              </button>
            )}

            {onOpenAccounts && (
              <AccountAvatarButton
                name={children[0]?.student_name || accountName || ''}
                schoolName={schoolName}
                role="parent"
                onClick={onOpenAccounts}
              />
            )}
          </div>
        </div>
      </div>

      {/* Main Content Area (switches cleanly across the 5 tabs) */}
      {activeTab === 'chat' ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <ChatScreen
            key={`${session.parent_id}:${children.map((c) => c.class_id || c.class_name || '').join(',')}`}
            role="parent"
            userId={session.parent_id}
            pin={session.pin}
            userName={accountName || children[0]?.student_name || ''}
            schoolId={session.school_id}
            parentChildrenClasses={children.map((c) => ({
              classId: c.class_id,
              className: c.class_name,
              headTeacherId: c.head_teacher_id,
            }))}
            mode="tab"
            onUnreadChange={setChatUnreadCount}
          />
        </div>
      ) : activeTab === 'leave' ? (
        loadingChildren ? (
          <div className="flex-1 p-5 pb-8 overflow-y-auto">
            <div className="py-12 text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">
              Loading your children...
            </div>
          </div>
        ) : children.length === 0 ? (
          <div className="flex-1 p-5 pb-8 overflow-y-auto">
            <div className="text-center py-8 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
              <Calendar className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                No children are linked to your account yet.
              </p>
            </div>
          </div>
        ) : (
          <ApplyLeaveModal
            key={session.parent_id}
            mode="tab"
            session={session}
            childrenList={children}
            initialStudentId={selectedStudentId}
            onApplicationsChanged={() => void loadLeaveNotifications()}
          />
        )
      ) : activeTab === 'profile' ? (
        <div className="flex-1 p-5 pb-8 overflow-y-auto space-y-5">
          {/* Account Summary Card */}
          <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Parent Account
            </p>
            <h2 className="text-base font-bold text-[#1D0410] dark:text-white leading-snug">
              {schoolName}
            </h2>
            {session.phone && (
              <p className="text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                {session.phone}
              </p>
            )}
          </div>

          {childrenError && (
            <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{childrenError}</span>
            </div>
          )}

          {/* Children List */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 px-1">
              <Users className="w-4 h-4 text-[#C9A227] shrink-0" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Your Children
              </h3>
            </div>

            {loadingChildren ? (
              <div className="py-8 text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading your children...
              </div>
            ) : children.length === 0 ? (
              <div className="text-center py-8 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
                <Calendar className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                  No children are linked to your account yet.
                </p>
              </div>
            ) : (
              <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden shadow-sm">
                {children.map((child) => {
                  const isSelected = selectedChild?.student_id === child.student_id;
                  return (
                    <button
                      key={child.student_id}
                      type="button"
                      onClick={() => handleSelectChild(child.student_id)}
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-neutral-50 dark:hover:bg-[#262626] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
                          {child.student_name}
                        </p>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                          {[child.class_name, child.roll_no ? `Roll #${child.roll_no}` : '']
                            .filter(Boolean)
                            .join(' · ') || 'Student'}
                        </p>
                      </div>
                      {isSelected && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-[11px] font-semibold shrink-0">
                          <Check className="w-3 h-3" />
                          Selected
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Appearance / Dark Mode */}
          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
              Appearance
            </span>
            <ThemeToggleButton variant="row" />
          </div>

          {/* Security / App PIN */}
          <div className="space-y-2">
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
          </div>

          {/* Profile Actions */}
          <div className="pt-1 space-y-2.5">
            <button
              type="button"
              onClick={onAddAnotherChild}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] ios-active"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>Add another child</span>
            </button>

            {onOpenAccounts && (
              <button
                type="button"
                onClick={onOpenAccounts}
                className="w-full min-h-[48px] px-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-neutral-50 dark:hover:bg-[#262626] text-[#1D0410] dark:text-white border border-neutral-200 dark:border-neutral-700 font-semibold text-sm flex items-center justify-between gap-2 shadow-sm transition-all active:scale-[0.98] ios-active"
              >
                <span className="flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-[#C9A227] shrink-0" />
                  <span>Switch account</span>
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>
            )}

            <button
              type="button"
              onClick={handleSignOutClick}
              disabled={signingOut}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-white dark:bg-[#1A1A1A] hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50 ios-active"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
            </button>
          </div>

          <SetAppPinModal
            open={showPinModal}
            isPinSet={appPinSet}
            description="Set a 4-digit App PIN to unlock your Parent account on reopen."
            onVerifyCurrent={handleVerifyParentAppPin}
            onSavePin={handleSaveParentAppPin}
            onClose={() => {
              setShowPinModal(false);
              setAppPinSet(hasExplicitAppPin(parentAccountKey));
            }}
          />
        </div>
      ) : activeTab === 'fees' && schoolFunctions.fees ? (
        <div className="flex-1 p-5 pb-8 overflow-y-auto space-y-5">
          {childrenError && (
            <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{childrenError}</span>
            </div>
          )}

          {loadingChildren ? (
            <div className="py-12 text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">
              Loading your children...
            </div>
          ) : (
            <>
              {renderChildSelector()}

              {children.length === 0 && !childrenError && (
                <div className="text-center py-8 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
                  <Receipt className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                  <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    No children are linked to your account yet.
                  </p>
                </div>
              )}

              {selectedChild && (
                <>
                  {/* Fee Loading Error */}
                  {feesError && !loadingFees && (
                    <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-center justify-between gap-3 shadow-sm">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                        <span>{feesError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => loadFees(selectedChild.student_id)}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#1D0410] dark:bg-white text-white dark:text-[#0A0A0A] text-xs font-semibold shrink-0 whitespace-nowrap"
                      >
                        Retry
                      </button>
                    </div>
                  )}

                  {loadingFees && feeChallans.length === 0 && (
                    <div className="py-10 text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">
                      Loading fee slips...
                    </div>
                  )}

                  {!loadingFees && !feesError && feeChallans.length === 0 && (
                    <div className="text-center py-10 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
                      <Receipt className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                      <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                        No fee slips yet for {selectedChild.student_name}.
                      </p>
                    </div>
                  )}

                  {/* FEE SLIP CARD (newest month's challan) */}
                  {newestChallan && (() => {
                    const hasSections =
                      Array.isArray(newestChallan.sections) && newestChallan.sections.length > 0;
                    const hasPreviousDues = newestChallan.previous_dues > 0;
                    const showBreakdown = hasSections || hasPreviousDues;

                    return (
                    <div className="space-y-3">
                      <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm overflow-hidden">
                        {newestChallan.status === 'pending' && (
                          <div className="px-4 py-2.5 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-200/20 flex items-center gap-2">
                            <Receipt className="w-4 h-4 text-[#C9A227] shrink-0" />
                            <p className="text-xs font-semibold leading-snug">
                              {pendingBannerName
                                ? `Fee slip for ${pendingBannerName} has arrived. Please pay.`
                                : "Your child's fee slip has arrived. Please pay."}
                            </p>
                          </div>
                        )}

                        <div className="p-4 space-y-3">
                          {/* Slip Header: Title + Amount (single amount only when no breakdown) */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h3 className="text-base font-bold text-[#1D0410] dark:text-white leading-snug">
                                {newestChallan.title || 'Fee Challan'}
                              </h3>
                              {newestChallan.month && (
                                <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mt-0.5">
                                  {formatFeeMonth(newestChallan.month)}
                                </p>
                              )}
                            </div>
                            {!showBreakdown && formatFeeAmount(newestChallan.amount) && (
                              <span className="text-lg font-bold text-[#1D0410] dark:text-white font-mono tabular-nums whitespace-nowrap shrink-0">
                                {formatFeeAmount(newestChallan.amount)}
                              </span>
                            )}
                          </div>

                          {/* Fee Sections + Previous Dues + Total Breakdown */}
                          {showBreakdown && (
                            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5 text-xs">
                              {hasSections &&
                                newestChallan.sections!.map((section, idx) => (
                                  <div
                                    key={`${section.name}-${idx}`}
                                    className="flex items-center justify-between gap-3"
                                  >
                                    <span className="text-neutral-700 dark:text-neutral-300">
                                      {section.name}
                                    </span>
                                    <span className="font-mono tabular-nums font-medium text-[#1D0410] dark:text-white whitespace-nowrap shrink-0">
                                      {formatFeeAmount(section.amount)}
                                    </span>
                                  </div>
                                ))}
                              {hasPreviousDues && (
                                <div className="text-amber-700 dark:text-amber-300 font-medium">
                                  Previous dues: {formatFeeAmount(newestChallan.previous_dues)}
                                </div>
                              )}
                              {formatFeeAmount(newestChallan.amount) && (
                                <div className="pt-1.5 border-t border-neutral-200/80 dark:border-neutral-800/80 flex items-center justify-between gap-3">
                                  <span className="text-sm font-bold text-[#1D0410] dark:text-white">
                                    Total: {formatFeeAmount(newestChallan.amount)}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Slip Details */}
                          <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5 text-xs">
                            {newestChallan.school_name && (
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-neutral-500 dark:text-neutral-400">School</span>
                                <span className="font-semibold text-[#1D0410] dark:text-white text-right">
                                  {newestChallan.school_name}
                                </span>
                              </div>
                            )}
                            {newestChallan.student_name && (
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-neutral-500 dark:text-neutral-400">Student</span>
                                <span className="font-semibold text-[#1D0410] dark:text-white text-right">
                                  {newestChallan.student_name}
                                </span>
                              </div>
                            )}
                            {newestChallan.class_name && (
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-neutral-500 dark:text-neutral-400">Class</span>
                                <span className="font-semibold text-[#1D0410] dark:text-white text-right">
                                  {newestChallan.class_name}
                                </span>
                              </div>
                            )}
                            {newestChallan.challan_no && (
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-neutral-500 dark:text-neutral-400">
                                  Slip number
                                </span>
                                <span className="font-mono font-semibold text-[#1D0410] dark:text-white text-right">
                                  {newestChallan.challan_no}
                                </span>
                              </div>
                            )}
                            {Array.isArray(newestChallan.extra_fields) &&
                              newestChallan.extra_fields.length > 0 &&
                              newestChallan.extra_fields.map((field, idx) => (
                                <div
                                  key={`${field.label}-${idx}`}
                                  className="flex items-center justify-between gap-3"
                                >
                                  <span className="text-neutral-500 dark:text-neutral-400">
                                    {field.label}
                                  </span>
                                  <span className="font-semibold text-[#1D0410] dark:text-white text-right">
                                    {field.value}
                                  </span>
                                </div>
                              ))}
                            {formatDueDate(newestChallan.month, newestChallan.due_day) && (
                              <div className="pt-0.5 text-neutral-700 dark:text-neutral-300 font-medium">
                                {formatDueDate(newestChallan.month, newestChallan.due_day)}
                              </div>
                            )}
                            {newestChallan.payment_line && (
                              <div className="pt-1 text-neutral-700 dark:text-neutral-300 leading-relaxed">
                                {newestChallan.payment_line}
                              </div>
                            )}
                            {newestChallan.note && (
                              <div className="pt-0.5 text-neutral-600 dark:text-neutral-400 leading-relaxed">
                                {newestChallan.note}
                              </div>
                            )}
                          </div>

                          {/* Status Area */}
                          <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800">
                            {newestChallan.status === 'pending' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setFeeDoneError(null);
                                  setConfirmingChallan(newestChallan);
                                }}
                                className="w-full min-h-[48px] px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] ios-active"
                              >
                                <Check className="w-4 h-4 shrink-0" />
                                <span>Done — I have paid</span>
                              </button>
                            )}

                            {newestChallan.status === 'parent_done' && (
                              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 py-1">
                                You marked Done. The school will confirm your payment.
                              </p>
                            )}

                            {newestChallan.status === 'paid' && (
                              <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-700 dark:text-emerald-400 py-1">
                                <CheckCircle2 className="w-5 h-5 shrink-0" />
                                <span>Paid</span>
                              </div>
                            )}

                            {newestChallan.status === 'carried_forward' && (
                              <p className="text-xs font-semibold text-neutral-600 dark:text-neutral-300 py-1">
                                Added to next challan
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Older Months */}
                      {olderChallans.length > 0 && (
                        <div className="space-y-2">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
                            Previous fee slips
                          </h3>
                          <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden shadow-sm">
                            {olderChallans.map((challan) => {
                              const rowHasSections =
                                Array.isArray(challan.sections) && challan.sections.length > 0;
                              const rowHasPreviousDues = challan.previous_dues > 0;
                              const rowShowBreakdown = rowHasSections || rowHasPreviousDues;

                              return (
                                <div key={challan.challan_id} className="px-4 py-3 space-y-2.5">
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                      <p className="text-sm font-semibold text-[#1D0410] dark:text-white">
                                        {formatFeeMonth(challan.month)}
                                      </p>
                                      {challan.status === 'pending' && (
                                        <p className="text-xs font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                                          Pending
                                        </p>
                                      )}
                                      {challan.status === 'parent_done' && (
                                        <p className="text-xs font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                                          Waiting for school confirmation
                                        </p>
                                      )}
                                      {challan.status === 'paid' && (
                                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5 inline-flex items-center gap-1">
                                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                          <span>Paid</span>
                                        </p>
                                      )}
                                      {challan.status === 'carried_forward' && (
                                        <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300 mt-0.5">
                                          Added to next challan
                                        </p>
                                      )}
                                    </div>

                                    {!rowShowBreakdown && formatFeeAmount(challan.amount) && (
                                      <span className="text-sm font-bold text-[#1D0410] dark:text-white font-mono tabular-nums whitespace-nowrap shrink-0">
                                        {formatFeeAmount(challan.amount)}
                                      </span>
                                    )}
                                  </div>

                                  {rowShowBreakdown && (
                                    <div className="space-y-1 text-xs pt-1 border-t border-neutral-200/70 dark:border-neutral-800/70">
                                      {rowHasSections &&
                                        challan.sections!.map((section, idx) => (
                                          <div
                                            key={`${section.name}-${idx}`}
                                            className="flex items-center justify-between gap-3"
                                          >
                                            <span className="text-neutral-700 dark:text-neutral-300">
                                              {section.name}
                                            </span>
                                            <span className="font-mono tabular-nums font-medium text-[#1D0410] dark:text-white whitespace-nowrap shrink-0">
                                              {formatFeeAmount(section.amount)}
                                            </span>
                                          </div>
                                        ))}
                                      {rowHasPreviousDues && (
                                        <div className="text-amber-700 dark:text-amber-300 font-medium">
                                          Previous dues: {formatFeeAmount(challan.previous_dues)}
                                        </div>
                                      )}
                                      {formatFeeAmount(challan.amount) && (
                                        <div className="pt-1 font-bold text-[#1D0410] dark:text-white">
                                          Total: {formatFeeAmount(challan.amount)}
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {challan.status === 'pending' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFeeDoneError(null);
                                        setConfirmingChallan(challan);
                                      }}
                                      className="w-full min-h-[44px] px-3 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all active:scale-[0.98]"
                                    >
                                      <Check className="w-3.5 h-3.5 shrink-0" />
                                      <span>Done — I have paid</span>
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                    );
                  })()}
                </>
              )}
            </>
          )}
        </div>
      ) : (
        /* Home Tab: Child selector, Today / Past days, Monthly Report, Announcements */
        <div className="flex-1 p-5 pb-8 overflow-y-auto space-y-5">
          {childrenError && (
            <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{childrenError}</span>
            </div>
          )}

          {loadingChildren ? (
            <div className="py-12 text-center text-xs font-medium text-neutral-500 dark:text-neutral-400">
              Loading your children...
            </div>
          ) : (
            <>
              {renderChildSelector()}

              {children.length === 0 && !childrenError && (
                <div className="text-center py-8 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
                  <Calendar className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                  <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                    No children are linked to your account yet.
                  </p>
                </div>
              )}

              {schoolFunctions.announcements && !selectedChild && todayAnnouncements.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2 px-1">
                    <Megaphone className="w-4 h-4 text-[#C9A227] shrink-0" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Announcements
                    </h3>
                  </div>
                  <div className="space-y-2.5">
                    {todayAnnouncements.map((item) => (
                      <div
                        key={item.id}
                        className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          {item.title && (
                            <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                              {item.title}
                            </h4>
                          )}
                          {item.created_at && (
                            <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                              {formatAnnouncementDate(item.created_at)}
                            </span>
                          )}
                        </div>
                        {item.body && (
                          <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                            {item.body}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {showNotifCard && (
                <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm p-4 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white flex items-center justify-center shrink-0">
                      <Bell className="w-4 h-4" />
                    </div>
                    <p className="text-sm font-semibold text-[#1D0410] dark:text-white leading-snug">
                      Get fee slip messages on your phone
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAllowNotifications}
                    disabled={requestingNotif}
                    className="w-full min-h-[44px] h-11 px-4 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] font-semibold text-xs flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.98] disabled:opacity-50"
                  >
                    {requestingNotif ? 'Allowing...' : 'Allow notifications'}
                  </button>
                </div>
              )}

              {selectedChild && (
                <>
                {/* Monthly Report Card */}
                {schoolFunctions.monthly_report &&
                  (effectiveMonthlyReport.children.length > 0 || effectiveMonthlyReport.error) && (
                  <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm overflow-hidden">
                    <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center gap-2">
                      <FileText className="w-4 h-4 text-[#C9A227] shrink-0" />
                      <h3 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                        {effectiveMonthlyReport.month
                          ? `Monthly Report — ${formatFeeMonth(effectiveMonthlyReport.month)}`
                          : 'Monthly Report'}
                      </h3>
                    </div>

                    {effectiveMonthlyReport.error && (
                      <div className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800/70 text-[11px] font-medium text-amber-800 dark:text-amber-300 flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{effectiveMonthlyReport.error}</span>
                      </div>
                    )}

                    <div className="divide-y divide-neutral-200 dark:divide-neutral-800">
                      {effectiveMonthlyReport.children.map((child) => {
                        const formattedAmount = formatFeeAmount(child.fee_amount);
                        return (
                          <div key={child.student_id} className="px-4 py-3 space-y-1">
                            <p className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                              {child.student_name}
                              {child.class_name && (
                                <span className="font-medium text-neutral-500 dark:text-neutral-400">
                                  {' '}
                                  · {child.class_name}
                                </span>
                              )}
                            </p>

                            <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                              Present {child.present_days} days · Absent {child.absent_days} · Late{' '}
                              {child.late_days}
                            </p>

                            {child.fee_status === 'paid' && (
                              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1 pt-0.5">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Fee: Paid{formattedAmount ? ` (${formattedAmount})` : ''}
                                </span>
                              </p>
                            )}

                            {child.fee_status === 'pending' && (
                              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 pt-0.5">
                                Fee: Pending{formattedAmount ? ` (${formattedAmount})` : ''}
                              </p>
                            )}

                            {child.fee_status === 'parent_done' && (
                              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 pt-0.5">
                                Fee: Waiting confirmation
                              </p>
                            )}

                            {child.fee_status === null && (
                              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400 pt-0.5">
                                Fee: No challan
                              </p>
                            )}

                            {child.remark && child.remark.trim().length > 0 && (
                              <p className="text-xs italic text-neutral-600 dark:text-neutral-300 pt-1 leading-relaxed whitespace-pre-line">
                                Teacher&apos;s remark: {child.remark}
                              </p>
                            )}

                            {child.report_card && (
                              <div className="mt-2 p-3 rounded-xl bg-neutral-50 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                                    Report Card
                                  </span>
                                  <span className="text-sm font-bold font-mono tabular-nums text-[#1D0410] dark:text-[#C9A227]">
                                    {formatPercentScore(child.report_card.performance_percent)}
                                  </span>
                                </div>
                                {child.report_card.remarks &&
                                  child.report_card.remarks.trim().length > 0 && (
                                    <p className="text-xs text-neutral-700 dark:text-neutral-200 leading-relaxed whitespace-pre-line">
                                      {child.report_card.remarks}
                                    </p>
                                  )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {previousMonthReport && (
                      <div className="px-4 py-2.5 bg-neutral-50 dark:bg-[#111111] border-t border-neutral-200 dark:border-neutral-800 space-y-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                          Previous Month — {formatFeeMonth(previousMonthReport.month)}
                        </p>
                        {previousMonthReport.children.map((prevChild) => (
                          <p key={`prev-${prevChild.student_id}`} className="text-[11px] text-neutral-600 dark:text-neutral-300">
                            <span className="font-semibold">{prevChild.student_name}:</span> P {prevChild.present_days} · A {prevChild.absent_days} · L {prevChild.late_days}
                            {prevChild.remark ? ` — “${prevChild.remark}”` : ''}
                            {prevChild.report_card
                              ? ` · Report Card ${formatPercentScore(prevChild.report_card.performance_percent)}${prevChild.report_card.remarks ? `: ${prevChild.report_card.remarks}` : ''}`
                              : ''}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Report Card Section (sent reports only: percentage + remarks) */}
                <ReportCardPanel
                  mode="parent"
                  studentId={selectedChild.student_id}
                  studentName={selectedChild.student_name}
                  className={selectedChild.class_name}
                  preloadedCards={reportCards.filter(
                    (c) => c.student_id === selectedChild.student_id
                  )}
                  preloadedLoading={loadingReportCards}
                  preloadedError={reportCardsError}
                  onRetryPreloaded={() => void loadReportCards(true)}
                />

                {/* Announcements Section (below the fee slip area, today only) */}
                {schoolFunctions.announcements && todayAnnouncements.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <Megaphone className="w-4 h-4 text-[#C9A227] shrink-0" />
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        Announcements
                      </h3>
                    </div>
                    <div className="space-y-2.5">
                      {todayAnnouncements.map((item) => (
                        <div
                          key={item.id}
                          className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            {item.title && (
                              <h4 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                                {item.title}
                              </h4>
                            )}
                            {item.created_at && (
                              <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 whitespace-nowrap shrink-0">
                                {formatAnnouncementDate(item.created_at)}
                              </span>
                            )}
                          </div>
                          {item.body && (
                            <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                              {item.body}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {attendanceError && (
                  <div className="p-3 rounded-xl bg-white dark:bg-[#1A1A1A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <span>{attendanceError}</span>
                  </div>
                )}

                {/* Today Card */}
                <div className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                      Today
                    </span>
                    <span className="text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                      {formatParentDate(deviceToday)}
                    </span>
                  </div>

                  {loadingAttendance ? (
                    <p className="text-sm font-medium text-neutral-500 dark:text-neutral-400 py-1">
                      Checking attendance...
                    </p>
                  ) : isMarkedToday && newestRow ? (
                    (() => {
                      const meta = getStatusMeta(newestRow.status);
                      const StatusIcon = meta.Icon;
                      return (
                        <div className="flex items-center justify-between gap-3 pt-1">
                          <div className="flex items-center gap-2.5">
                            <StatusIcon className={`w-6 h-6 shrink-0 ${meta.textClass}`} />
                            <span className={`text-lg font-bold ${meta.textClass}`}>
                              {meta.label}
                            </span>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap ${meta.chipClass}`}
                          >
                            <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                            {meta.label}
                          </span>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="space-y-1 pt-0.5">
                      <p className="text-base font-bold text-[#1D0410] dark:text-white">
                        Not marked yet today
                      </p>
                      {newestRow && (
                        <p className="text-xs text-neutral-600 dark:text-neutral-300">
                          Last marked: {formatParentDate(newestRow.date)} —{' '}
                          <span className={`font-semibold ${getStatusMeta(newestRow.status).textClass}`}>
                            {getStatusMeta(newestRow.status).label}
                          </span>
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Past Days List */}
                <div className="space-y-2.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 px-1">
                    Past days
                  </h3>

                  {loadingAttendance && attendanceRecords.length === 0 ? (
                    <div className="py-8 text-center text-xs text-neutral-500 dark:text-neutral-400 font-medium">
                      Loading attendance...
                    </div>
                  ) : attendanceRecords.length === 0 ? (
                    <div className="text-center py-8 px-4 bg-white dark:bg-[#1A1A1A] rounded-2xl border border-neutral-200 dark:border-neutral-800">
                      <Calendar className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
                      <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                        No attendance has been marked for your child yet.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800 divide-y divide-neutral-200 dark:divide-neutral-800 overflow-hidden shadow-sm">
                      {attendanceRecords.map((row) => {
                        const meta = getStatusMeta(row.status);
                        return (
                          <div
                            key={row.date}
                            className="px-4 py-3 flex items-center justify-between gap-3"
                          >
                            <p className="text-sm font-semibold text-[#1D0410] dark:text-white">
                              {formatParentDate(row.date)}
                            </p>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 ${meta.chipClass}`}
                            >
                              <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                              {meta.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}
        </div>
      )}

      {/* Fixed Bottom Parent Tab Bar */}
      <ParentTabBar
        currentTab={activeTab}
        onTabChange={handleTabChange}
        showFeesTab={schoolFunctions.fees}
        chatUnreadCount={chatUnreadCount}
      />

      {/* In-App Fee Done Confirmation Modal */}
      {confirmingChallan && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white dark:bg-[#1A1A1A] rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl border border-[#FFFFFF] space-y-4">
            <div className="w-12 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full mx-auto sm:hidden" />

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-[#1D0410] dark:text-white">
                Confirm payment
              </h3>
              <p className="text-sm text-neutral-700 dark:text-neutral-200 leading-relaxed">
                You have paid the fee? The school will confirm.
              </p>
              {confirmingChallan.month && (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {formatFeeMonth(confirmingChallan.month)}
                  {formatFeeAmount(confirmingChallan.amount)
                    ? ` · ${formatFeeAmount(confirmingChallan.amount)}`
                    : ''}
                </p>
              )}
            </div>

            {feeDoneError && (
              <div className="p-3 rounded-xl bg-white dark:bg-[#0A0A0A] border border-neutral-300 dark:border-neutral-700 text-xs text-neutral-800 dark:text-neutral-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{feeDoneError}</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={savingFeeDone}
                onClick={() => {
                  if (savingFeeDone) return;
                  setConfirmingChallan(null);
                  setFeeDoneError(null);
                }}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-neutral-100 dark:bg-[#0A0A0A] text-neutral-700 dark:text-neutral-300 text-xs font-semibold disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingFeeDone}
                onClick={handleConfirmFeeDone}
                className="flex-1 min-h-[44px] h-11 rounded-xl bg-[#1D0410] hover:bg-[#2A0719] dark:bg-white dark:hover:bg-neutral-100 text-white dark:text-[#0A0A0A] border border-[#FFFFFF] text-xs font-semibold disabled:opacity-50"
              >
                {savingFeeDone ? 'Saving...' : 'Yes, I have paid'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Notifications Modal */}
      {schoolFunctions.announcements && showNotifications && (
        <NotificationsModal
          announcements={mergedNotifications}
          loading={loadingAnnouncements}
          onClose={() => {
            const seenIso = getSeenTimestampForAnnouncements(mergedNotifications);
            setLastSeenIso(seenIso);
            try {
              localStorage.setItem(lastSeenKey, seenIso);
            } catch {}
            setShowNotifications(false);
          }}
        />
      )}
    </div>
  );
};
