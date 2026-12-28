import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ArrowLeft, Bell } from 'lucide-react';
import { IPhoneFrame } from './components/layout/IPhoneFrame';
import { Header } from './components/layout/Header';
import { TabBar } from './components/layout/TabBar';
import { JoinScreen } from './components/auth/JoinScreen';
import { PinLoginScreen } from './components/auth/PinLoginScreen';
import { PinLockScreen } from './components/auth/PinLockScreen';
import { RoleChoiceScreen } from './components/auth/RoleChoiceScreen';
import { ParentJoinScreen } from './components/parent/ParentJoinScreen';
import { ParentPinLoginScreen } from './components/parent/ParentPinLoginScreen';
import { ParentHomeScreen } from './components/parent/ParentHomeScreen';
import { HeadLoginScreen } from './components/head/HeadLoginScreen';
import { HeadShell } from './components/head/HeadShell';
import { HeadToastBanner, ToastMessage } from './components/head/HeadUI';
import { TodayAttendanceScreen } from './components/attendance/TodayAttendanceScreen';
import { TimetableScreen } from './components/timetable/TimetableScreen';
import { HeadClassTab } from './components/teacher/HeadClassTab';
import { HistoryScreen } from './components/history/HistoryScreen';
import { ProfileScreen } from './components/profile/ProfileScreen';
import { ChatScreen } from './components/chat/ChatScreen';
import { SupabaseMissingBanner } from './components/common/SupabaseMissingBanner';
import {
  AnnouncementItem,
  ClassLeaveApplication,
  DEFAULT_SCHOOL_FUNCTIONS,
  HeadSession,
  IncomingTransferRequest,
  OutgoingTransferRequest,
  ParentSession,
  SavedAccount,
  SchoolFunctions,
  TabKey,
  TeacherSession,
  UserRole,
} from './types';
import {
  clearRememberedTeacher,
  clearSession,
  fetchFreshTeacherProfile,
  getRememberedTeacher,
  getStoredSession,
  saveRememberedTeacher,
  saveSession,
} from './services/authService';
import {
  getMyAnnouncements,
  getMyClassRemarks,
  getClassLeaveApplications,
  getMyTransferRequests,
} from './services/teacherService';
import { getClassStudents } from './services/attendanceService';
import { getTeacherClassTimetable } from './services/timetableService';
import { getChats, getTotalUnreadCount } from './services/chatService';
import {
  getCachedSchoolFunctions,
  getSavedSchoolTimezone,
  getSchoolDetails,
  getSchoolFunctions,
  isGenericSchoolName,
  isValidIanaTimezone,
  saveSchoolName,
  saveSchoolTimezone,
} from './services/schoolService';
import { getTodayDateString } from './utils/dateUtils';
import { formatWorkingDaysLabel } from './utils/workingDays';
import {
  clearParentSession,
  clearRememberedParent,
  getRememberedParent,
  getStoredParentSession,
  saveParentSession,
  saveRememberedParent,
} from './services/parentService';
import {
  clearHeadSession,
  getStoredHeadSession,
  headLogout,
} from './services/headService';
import {
  activateAccount,
  fromHeadSession,
  fromParentSession,
  fromTeacherSession,
  getAccountKey,
  migrateAndLoadAccounts,
  removeAccountFromStore,
  setActiveAccountKey,
  upsertAccount,
} from './services/accountService';
import {
  BACKGROUND_LOCK_THRESHOLD_MS,
  hasExplicitAppPin,
  removeLocalAppPin,
  setLocalAppPin,
} from './services/appLockService';
import {
  registerParentPushIfGranted,
  registerTeacherPushIfGranted,
  removeParentPushTokenOnLogout,
  removeTeacherPushTokenBestEffort,
  requestAndRegisterPushToken,
  setupForegroundMessageHandler,
} from './services/pushService';
import { NotificationPromptModal } from './components/common/NotificationPromptModal';
import { NotificationsModal } from './components/common/NotificationsModal';
import { AccountAvatarButton } from './components/common/AccountAvatarButton';
import { AccountsModal } from './components/common/AccountsModal';
import { AmelinaLogo } from './components/common/AmelinaLogo';
import { ThemeToggleButton } from './components/common/ThemeToggleButton';
import { useTheme } from './services/themeService';
import { initSupabase } from './lib/supabase';
import { clearAllCache } from './lib/requestCache';
import {
  hasUnseenTodayAnnouncement,
  getSeenTimestampForAnnouncements,
  mergeNotificationsNewestFirst,
  buildTeacherLeaveNotificationItems,
  buildTeacherTransferNotificationItems,
} from './utils/dateUtils';

// TEMPORARY PREVIEW BYPASS:
// Set PREVIEW_MODE = true to bypass the Join/PIN login flow and render the main
// interface (Today, Timetable, History, Profile) directly on initial load.
// To restore the authentic phone + 4-digit PIN enrollment flow, set PREVIEW_MODE = false.
export const PREVIEW_MODE = false;

// In-memory-only preview teacher session used for rendering when PREVIEW_MODE is true.
// This is never persisted to localStorage/sessionStorage, never writes to Supabase,
// and does not invent any remote DB rows.
const PREVIEW_TEACHER_SESSION: TeacherSession = {
  teacherId: '00000000-0000-4000-8000-000000000001',
  teacherName: 'Preview Teacher',
  whatsappNumber: '+92 300 0000000',
  schoolId: '00000000-0000-4000-8000-000000000002',
  schoolName: 'City Grammar High School',
  schoolTimezone: 'Asia/Karachi',
  isHeadTeacher: true,
  classId: '00000000-0000-4000-8000-000000000003',
  loginTime: new Date().toISOString(),
  pin: '1234',
  workingDays: 'Mon-Fri',
};

type AddingAccountStep =
  | null
  | 'role_choice'
  | 'teacher_join'
  | 'teacher_login'
  | 'parent_join'
  | 'parent_login'
  | 'head_login';

export default function App() {
  useTheme();
  const [role, setRole] = useState<UserRole | null>(PREVIEW_MODE ? 'teacher' : null);
  const [session, setSession] = useState<TeacherSession | null>(
    PREVIEW_MODE ? PREVIEW_TEACHER_SESSION : null
  );
  const [authMode, setAuthMode] = useState<'login' | 'join'>('login');
  const [parentSession, setParentSession] = useState<ParentSession | null>(null);
  const [parentAuthMode, setParentAuthMode] = useState<'login' | 'join'>('login');
  const [headSession, setHeadSession] = useState<HeadSession | null>(null);
  const [isAddingChild, setIsAddingChild] = useState<boolean>(false);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
  const [activeAccountKey, setActiveAccountKeyState] = useState<string | null>(null);
  const [showAccountsModal, setShowAccountsModal] = useState<boolean>(false);
  const [addingAccount, setAddingAccount] = useState<AddingAccountStep>(null);
  const [currentTab, setCurrentTab] = useState<TabKey>('today');
  const [supabaseReady, setSupabaseReady] = useState<boolean>(true);
  const [initializing, setInitializing] = useState<boolean>(!PREVIEW_MODE);
  const [showNotificationModal, setShowNotificationModal] = useState<boolean>(false);
  const [teacherAnnouncements, setTeacherAnnouncements] = useState<AnnouncementItem[]>([]);
  const [teacherLeaveNotifs, setTeacherLeaveNotifs] = useState<AnnouncementItem[]>([]);
  const [teacherTransferNotifs, setTeacherTransferNotifs] = useState<AnnouncementItem[]>([]);
  const [teacherChatUnread, setTeacherChatUnread] = useState<number>(0);
  const [loadingTeacherAnnouncements, setLoadingTeacherAnnouncements] = useState<boolean>(false);
  const [showTeacherNotifications, setShowTeacherNotifications] = useState<boolean>(false);
  const [teacherNotifLastSeen, setTeacherNotifLastSeen] = useState<string | null>(null);
  const [schoolFunctions, setSchoolFunctions] = useState<SchoolFunctions>(DEFAULT_SCHOOL_FUNCTIONS);
  const [isTeacherHeadDetected, setIsTeacherHeadDetected] = useState<boolean>(false);
  const [detectedHeadClassName, setDetectedHeadClassName] = useState<string>('');
  const [timetableRefreshKey, setTimetableRefreshKey] = useState<number>(0);
  const [appToast, setAppToast] = useState<ToastMessage | null>(null);
  // In-memory only app lock state (NEVER persisted so every cold start locks again)
  const [appUnlocked, setAppUnlocked] = useState<boolean>(PREVIEW_MODE);
  const [lockedAccount, setLockedAccount] = useState<SavedAccount | null>(null);
  const hiddenAtRef = useRef<number | null>(null);
  const currentUnlockedAccountRef = useRef<SavedAccount | null>(null);
  const savedAccountsRef = useRef<SavedAccount[]>(savedAccounts);
  savedAccountsRef.current = savedAccounts;
  const sessionRef = useRef<TeacherSession | null>(session);
  sessionRef.current = session;
  const parentSessionRef = useRef<ParentSession | null>(parentSession);
  parentSessionRef.current = parentSession;
  const headSessionRef = useRef<HeadSession | null>(headSession);
  headSessionRef.current = headSession;
  const removingKeysRef = useRef<Set<string>>(new Set());

  const showAppToast = useCallback((type: ToastMessage['type'], text: string) => {
    setAppToast({ id: Date.now(), type, text });
  }, []);

  useEffect(() => {
    if (!appToast) return;
    const ms = appToast.type === 'error' ? 5000 : 3500;
    const t = setTimeout(() => setAppToast(null), ms);
    return () => clearTimeout(t);
  }, [appToast]);

  // Effective teacher session (in preview mode, guaranteed to use the preview session)
  const activeSession = session || (PREVIEW_MODE ? PREVIEW_TEACHER_SESSION : null);
  const activeSchoolId =
    !PREVIEW_MODE && role === 'head'
      ? headSession?.schoolId || ''
      : !PREVIEW_MODE && role === 'parent'
        ? parentSession?.school_id || ''
        : activeSession?.schoolId || '';
  const teacherNotifSeenKey = activeSession
    ? `teacher_app_notif_last_seen_${activeSession.teacherId}`
    : '';

  // HOOK 1: Initialize Supabase, migrate single session into multi-account store, and restore active account
  useEffect(() => {
    function bootstrap() {
      try {
        void initSupabase().then((res) => setSupabaseReady(res.configured));

        // When PREVIEW_MODE is active, bypass stored session / authMode logic
        if (PREVIEW_MODE) {
          setRole('teacher');
          setSession(PREVIEW_TEACHER_SESSION);
          setInitializing(false);
          return;
        }

        const { accounts, activeAccount } = migrateAndLoadAccounts();
        if (activeAccount) {
          // Cold start with a saved account: show PIN lock BEFORE showing or fetching any account data
          setSavedAccounts(accounts);
          setActiveAccountKeyState(getAccountKey(activeAccount.role, activeAccount.id));
          setRole(activeAccount.role);
          setLockedAccount(activeAccount);
          setAppUnlocked(false);
          setSession(null);
          setParentSession(null);
          setHeadSession(null);
          return;
        }

        const rememberedTeacher = getRememberedTeacher();
        if (rememberedTeacher) {
          setRole('teacher');
          setAuthMode('login');
          return;
        }

        const rememberedParent = getRememberedParent();
        if (rememberedParent) {
          setRole('parent');
          setParentAuthMode('login');
          return;
        }

        setRole(null);
      } catch (err) {
        console.warn('Bootstrap initialization error:', err);
      } finally {
        setInitializing(false);
      }
    }
    bootstrap();
  }, []);

  // HOOK 2: Evaluate and prompt/register notifications (must be called unconditionally before any early return)
  useEffect(() => {
    if (role !== 'teacher' || !activeSession) return;

    async function evaluateNotifications() {
      if (!activeSession) return;
      if (typeof window === 'undefined' || !('Notification' in window)) return;

      const perm = Notification.permission;
      if (perm === 'granted') {
        await requestAndRegisterPushToken(activeSession.teacherId, activeSession.pin || '');
      } else if (perm === 'default') {
        if (
          sessionStorage.getItem('teacher_app_session_prompted') !== 'true' &&
          localStorage.getItem('teacher_app_notifications_prompted') !== 'true'
        ) {
          sessionStorage.setItem('teacher_app_session_prompted', 'true');
          setShowNotificationModal(true);
        }
      } else if (perm === 'denied') {
        console.warn('[Notifications] Notification permission is denied; push registration skipped on login.');
      }
    }

    evaluateNotifications();
  }, [role, activeSession?.teacherId]);

  // Setup foreground message handler once on mount
  useEffect(() => {
    setupForegroundMessageHandler();
  }, []);

  // Track currently unlocked account in a ref for background lock listeners
  useEffect(() => {
    if (PREVIEW_MODE || !appUnlocked) {
      currentUnlockedAccountRef.current = null;
      return;
    }
    if (role === 'head' && headSession) {
      currentUnlockedAccountRef.current = fromHeadSession(headSession);
    } else if (role === 'teacher' && session) {
      currentUnlockedAccountRef.current = fromTeacherSession(session);
    } else if (role === 'parent' && parentSession) {
      currentUnlockedAccountRef.current = fromParentSession(parentSession);
    } else {
      currentUnlockedAccountRef.current = null;
    }
  }, [appUnlocked, role, headSession, session, parentSession]);

  // Lock on background return (>= 5s hidden) and bfcache pageshow restore
  useEffect(() => {
    if (PREVIEW_MODE) return;

    const lockNow = () => {
      const current = currentUnlockedAccountRef.current;
      if (!current) return;
      setLockedAccount(current);
      setAppUnlocked(false);
      setSession(null);
      setParentSession(null);
      setHeadSession(null);
      setShowAccountsModal(false);
      setShowNotificationModal(false);
      setShowTeacherNotifications(false);
      setAddingAccount(null);
      setIsAddingChild(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (hiddenAt !== null && Date.now() - hiddenAt >= BACKGROUND_LOCK_THRESHOLD_MS) {
          lockNow();
        }
      }
    };

    const handlePageHide = () => {
      hiddenAtRef.current = Date.now();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        hiddenAtRef.current = null;
        lockNow();
        return;
      }
      const hiddenAt = hiddenAtRef.current;
      if (hiddenAt !== null && Date.now() - hiddenAt >= BACKGROUND_LOCK_THRESHOLD_MS) {
        hiddenAtRef.current = null;
        lockNow();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  // Fetch & cache school feature flags whenever active account or school changes
  useEffect(() => {
    if (!activeSchoolId) {
      setSchoolFunctions(DEFAULT_SCHOOL_FUNCTIONS);
      return;
    }

    let cancelled = false;
    setSchoolFunctions(getCachedSchoolFunctions(activeSchoolId));

    getSchoolFunctions(activeSchoolId)
      .then((fns) => {
        if (!cancelled) {
          setSchoolFunctions(fns);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSchoolFunctions(DEFAULT_SCHOOL_FUNCTIONS);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeAccountKey, activeSchoolId]);

  const loadTeacherAnnouncements = useCallback(async () => {
    if (role !== 'teacher' || !activeSession?.teacherId || !schoolFunctions.announcements) return;
    const pin = activeSession.pin || getStoredSession()?.pin || '';
    if (!pin) return;
    setLoadingTeacherAnnouncements(true);
    try {
      const res = await getMyAnnouncements(activeSession.teacherId, pin, 30);
      setTeacherAnnouncements(res.announcements);
    } catch {
      // Silent fallback
    } finally {
      setLoadingTeacherAnnouncements(false);
    }
  }, [role, activeSession?.teacherId, activeSession?.pin, schoolFunctions.announcements]);

  const loadTeacherLeaveNotifications = useCallback(async () => {
    if (role !== 'teacher' || !activeSession?.teacherId || !schoolFunctions.announcements) return;
    const pin = activeSession.pin || getStoredSession()?.pin || '';
    if (!pin) return;
    try {
      const res = await getClassLeaveApplications(activeSession.teacherId, pin);
      if (res.ok && res.is_head) {
        setTeacherLeaveNotifs(buildTeacherLeaveNotificationItems(res.applications));
      } else if (res.ok) {
        setTeacherLeaveNotifs([]);
      }
    } catch {
      // Silent fallback: bell still shows other notifications
    }
  }, [role, activeSession?.teacherId, activeSession?.pin, schoolFunctions.announcements]);

  const loadTeacherTransferNotifications = useCallback(async () => {
    if (role !== 'teacher' || !activeSession?.teacherId || !schoolFunctions.announcements) return;
    const pin = activeSession.pin || getStoredSession()?.pin || '';
    if (!pin) return;
    try {
      const res = await getMyTransferRequests(activeSession.teacherId, pin);
      if (res.ok) {
        setTeacherTransferNotifs(
          buildTeacherTransferNotificationItems(res.incoming, res.outgoing)
        );
      }
    } catch {
      // Silent fallback: bell still shows other notifications
    }
  }, [role, activeSession?.teacherId, activeSession?.pin, schoolFunctions.announcements]);

  const loadTeacherChatUnread = useCallback(async () => {
    if (role !== 'teacher' || !activeSession?.teacherId) {
      setTeacherChatUnread(0);
      return;
    }
    const pin = activeSession.pin || getStoredSession()?.pin || '';
    if (!pin) return;
    try {
      const res = await getChats('teacher', activeSession.teacherId, pin);
      if (res.success) {
        setTeacherChatUnread(getTotalUnreadCount(res.chats));
      }
    } catch {
      // Silent fallback
    }
  }, [role, activeSession?.teacherId, activeSession?.pin]);

  useEffect(() => {
    setTeacherChatUnread(0);
  }, [role, activeSession?.teacherId, activeAccountKey]);

  // Detect head teacher across all available RPCs (since client cannot query classes/class_teachers tables directly)
  useEffect(() => {
    if (role !== 'teacher' || !activeSession?.teacherId || (!PREVIEW_MODE && !appUnlocked)) {
      setIsTeacherHeadDetected(false);
      setDetectedHeadClassName('');
      return;
    }

    const baseHead = Boolean(activeSession.isHeadTeacher);
    setIsTeacherHeadDetected(baseHead);
    setDetectedHeadClassName('');

    const pin = activeSession.pin || getStoredSession()?.pin || '';
    if (!pin) return;

    let cancelled = false;
    const monthStr = getTodayDateString(activeSession.schoolTimezone).slice(0, 7);

    void Promise.allSettled([
      getMyClassRemarks(activeSession.teacherId, pin, monthStr),
      getClassLeaveApplications(activeSession.teacherId, pin),
      getTeacherClassTimetable({
        schoolId: activeSession.schoolId,
        teacherId: activeSession.teacherId,
        timezone: activeSession.schoolTimezone,
      }),
      getClassStudents({
        teacherId: activeSession.teacherId,
        timezone: activeSession.schoolTimezone,
        pin,
      }),
    ]).then(([remarksRes, leavesRes, classTtRes, studentsRes]) => {
      if (cancelled) return;
      const remarksHead =
        remarksRes.status === 'fulfilled' && remarksRes.value.ok && remarksRes.value.is_head;
      const leavesHead =
        leavesRes.status === 'fulfilled' && leavesRes.value.ok && leavesRes.value.is_head;
      const ttHead =
        classTtRes.status === 'fulfilled' && classTtRes.value.periods.length > 0;
      const studentsHead =
        studentsRes.status === 'fulfilled' && studentsRes.value.groups.length > 0;

      const resolvedHead = baseHead || remarksHead || leavesHead || ttHead || studentsHead;
      setIsTeacherHeadDetected(resolvedHead);

      const resolvedClassName =
        (remarksRes.status === 'fulfilled' && remarksRes.value.class_name) ||
        (studentsRes.status === 'fulfilled' && studentsRes.value.groups[0]?.className) ||
        (classTtRes.status === 'fulfilled' && classTtRes.value.className) ||
        '';
      if (resolvedClassName) {
        setDetectedHeadClassName(resolvedClassName);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    role,
    appUnlocked,
    activeSession?.teacherId,
    activeSession?.pin,
    activeSession?.schoolId,
    activeSession?.schoolTimezone,
    activeSession?.isHeadTeacher,
    activeSession?.classId,
  ]);

  useEffect(() => {
    if (role === 'teacher' && activeSession?.teacherId && (currentTab === 'today' || currentTab === 'chat')) {
      void loadTeacherChatUnread();
    }
  }, [role, activeSession?.teacherId, activeAccountKey, currentTab, loadTeacherChatUnread]);

  useEffect(() => {
    if (role !== 'teacher' || !activeSession?.teacherId || !schoolFunctions.announcements) {
      setTeacherAnnouncements([]);
      setTeacherLeaveNotifs([]);
      setTeacherTransferNotifs([]);
      setTeacherNotifLastSeen(null);
      setShowTeacherNotifications(false);
      return;
    }
    try {
      setTeacherNotifLastSeen(localStorage.getItem(teacherNotifSeenKey));
    } catch {
      setTeacherNotifLastSeen(null);
    }
    void loadTeacherAnnouncements();
    void loadTeacherLeaveNotifications();
    void loadTeacherTransferNotifications();
  }, [
    role,
    activeSession?.teacherId,
    teacherNotifSeenKey,
    schoolFunctions.announcements,
    loadTeacherAnnouncements,
    loadTeacherLeaveNotifications,
    loadTeacherTransferNotifications,
  ]);

  const handleTeacherAnnouncementsLoaded = useCallback((items: AnnouncementItem[]) => {
    setTeacherAnnouncements(items);
  }, []);

  const handleTeacherLeaveApplicationsLoaded = useCallback(
    (isHead: boolean, apps: ClassLeaveApplication[]) => {
      if (isHead) {
        setTeacherLeaveNotifs(buildTeacherLeaveNotificationItems(apps));
      } else {
        setTeacherLeaveNotifs([]);
      }
    },
    []
  );

  const handleTeacherTransferRequestsLoaded = useCallback(
    (incoming: IncomingTransferRequest[], outgoing: OutgoingTransferRequest[]) => {
      setTeacherTransferNotifs(
        buildTeacherTransferNotificationItems(incoming, outgoing)
      );
    },
    []
  );

  const mergedTeacherNotifications = mergeNotificationsNewestFirst(
    teacherAnnouncements,
    teacherLeaveNotifs,
    teacherTransferNotifs
  );

  const handleOpenTeacherNotifications = () => {
    setShowTeacherNotifications(true);
    const seenIso = getSeenTimestampForAnnouncements(mergedTeacherNotifications);
    setTeacherNotifLastSeen(seenIso);
    if (teacherNotifSeenKey) {
      try {
        localStorage.setItem(teacherNotifSeenKey, seenIso);
      } catch {}
    }
    void loadTeacherAnnouncements();
    void loadTeacherLeaveNotifications();
    void loadTeacherTransferNotifications();
  };

  const checkAndPromptNotifications = () => {
    try {
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'default' &&
        localStorage.getItem('teacher_app_notifications_prompted') !== 'true'
      ) {
        setShowNotificationModal(true);
      }
    } catch {}
  };

  const commitAccountSession = (saved: SavedAccount) => {
    const { accounts, activeAccount } = upsertAccount(saved, true);
    const activated = activateAccount(activeAccount);
    setSavedAccounts(accounts);
    const key = getAccountKey(activeAccount.role, activeAccount.id);
    setActiveAccountKeyState(key);
    // Fresh login/join is already authenticated — do not immediately lock
    setAppUnlocked(true);
    setLockedAccount(null);
    setAddingAccount(null);
    setShowAccountsModal(false);
    setIsAddingChild(false);
    setTeacherChatUnread(0);

    // Save salted SHA-256 hash for offline fallback (Teacher/Parent only; Head creates app PIN on first reopen)
    if (
      (activeAccount.role === 'teacher' || activeAccount.role === 'parent') &&
      activeAccount.pin &&
      !hasExplicitAppPin(key)
    ) {
      void setLocalAppPin(key, activeAccount.pin, 'login_fallback').catch(() => {});
    }

    if (activated.headSession) {
      setRole('head');
      setHeadSession(activated.headSession);
      setSession(null);
      setParentSession(null);
    } else if (activated.teacherSession) {
      setRole('teacher');
      setSession(activated.teacherSession);
      setParentSession(null);
      setHeadSession(null);
      setCurrentTab('today');
      void registerTeacherPushIfGranted(
        activated.teacherSession.teacherId,
        activated.teacherSession.pin || ''
      );
      checkAndPromptNotifications();
    } else if (activated.parentSession) {
      setRole('parent');
      setParentSession(activated.parentSession);
      setSession(null);
      setHeadSession(null);
      void registerParentPushIfGranted(
        activated.parentSession.parent_id,
        activated.parentSession.pin
      );
    }
  };

  const handleSwitchAccount = (account: SavedAccount) => {
    const key = getAccountKey(account.role, account.id);
    if (key === activeAccountKey) {
      setShowAccountsModal(false);
      return;
    }

    clearAllCache();
    const activated = activateAccount(account);
    setActiveAccountKeyState(key);
    setShowAccountsModal(false);
    setAddingAccount(null);
    setIsAddingChild(false);

    if (activated.headSession) {
      setRole('head');
      setHeadSession(activated.headSession);
      setSession(null);
      setParentSession(null);
    } else if (activated.teacherSession) {
      setRole('teacher');
      setSession(activated.teacherSession);
      setParentSession(null);
      setHeadSession(null);
      setCurrentTab('today');
      void registerTeacherPushIfGranted(
        activated.teacherSession.teacherId,
        activated.teacherSession.pin || ''
      );
    } else if (activated.parentSession) {
      setRole('parent');
      setParentSession(activated.parentSession);
      setSession(null);
      setHeadSession(null);
      void registerParentPushIfGranted(
        activated.parentSession.parent_id,
        activated.parentSession.pin
      );
    }
  };

  const handleRemoveAccount = async (account: SavedAccount) => {
    const targetKey = getAccountKey(account.role, account.id);
    if (removingKeysRef.current.has(targetKey)) return;
    removingKeysRef.current.add(targetKey);
    try {
      const removedLabel =
        account.name ||
        (account.role === 'head'
          ? 'Principal'
          : account.role === 'parent'
            ? 'Parent'
            : 'Teacher');

      // Update local store and navigate IMMEDIATELY (never stall UI on network logout)
      const { accounts, removedWasActive, nextActive } = removeAccountFromStore(
        account.role,
        account.id
      );
      const remaining = accounts;
      setSavedAccounts(accounts);

    if (accounts.length === 0 || !nextActive) {
      clearAllCache();
      clearSession();
      clearParentSession();
      clearHeadSession();
      removeLocalAppPin(targetKey);
      setActiveAccountKeyState(null);
      setLockedAccount(null);
      setAppUnlocked(false);
      setSession(null);
      setParentSession(null);
      setHeadSession(null);
      setRole(null);
      setIsAddingChild(false);
      setAddingAccount(null);
      setShowAccountsModal(false);
      showAppToast('info', `Signed out ${removedLabel}.`);
    } else if (removedWasActive && !appUnlocked) {
      // Removing the active account from the lock screen: keep locked on the next saved account
      clearAllCache();
      removeLocalAppPin(targetKey);
      setActiveAccountKeyState(getAccountKey(nextActive.role, nextActive.id));
      setRole(nextActive.role);
      setLockedAccount(nextActive);
      setAppUnlocked(false);
      setSession(null);
      setParentSession(null);
      setHeadSession(null);
      showAppToast('info', `Removed ${removedLabel}.`);
    } else if (removedWasActive) {
      clearAllCache();
      removeLocalAppPin(targetKey);
      const activated = activateAccount(nextActive);
      const nextLabel =
        nextActive.name ||
        (nextActive.role === 'head'
          ? 'Principal'
          : nextActive.role === 'parent'
            ? 'Parent'
            : 'Teacher');
      setActiveAccountKeyState(getAccountKey(nextActive.role, nextActive.id));
      setIsAddingChild(false);
      setAddingAccount(null);
      setShowAccountsModal(false);

      if (activated.headSession) {
        setRole('head');
        setHeadSession(activated.headSession);
        setSession(null);
        setParentSession(null);
      } else if (activated.teacherSession) {
        setRole('teacher');
        setSession(activated.teacherSession);
        setParentSession(null);
        setHeadSession(null);
        setCurrentTab('today');
        void registerTeacherPushIfGranted(
          activated.teacherSession.teacherId,
          activated.teacherSession.pin || ''
        );
      } else if (activated.parentSession) {
        setRole('parent');
        setParentSession(activated.parentSession);
        setSession(null);
        setHeadSession(null);
        void registerParentPushIfGranted(
          activated.parentSession.parent_id,
          activated.parentSession.pin
        );
      }
      showAppToast('info', `Signed out ${removedLabel}. Switched to ${nextLabel}.`);
    } else {
      removeLocalAppPin(targetKey);
      showAppToast('info', `Removed ${removedLabel}.`);
    }

    // Best-effort remote logout / push token cleanup in the background
    if (account.role === 'head' && account.headSession) {
      void headLogout(account.headSession).catch(() => {
        // Ignore remote logout errors; local session is already cleared
      });
    } else if (account.role === 'teacher' && account.id && account.pin) {
      const hasOtherTeacher = remaining.some((a) => a.role === 'teacher');
      void removeTeacherPushTokenBestEffort(account.id, account.pin, !hasOtherTeacher).catch(
        () => {}
      );
      } else if (account.role === 'parent' && account.id && account.pin) {
        const hasOtherParent = remaining.some((a) => a.role === 'parent');
        void removeParentPushTokenOnLogout(account.id, account.pin, !hasOtherParent).catch(
          () => {}
        );
      }
    } finally {
      removingKeysRef.current.delete(targetKey);
    }
  };

  const handleOpenAddAccount = () => {
    setShowAccountsModal(false);
    setAddingAccount('role_choice');
  };

  const handleAppUnlocked = (
    account: SavedAccount,
    refreshed?: { teacherSession?: TeacherSession; parentSession?: ParentSession }
  ) => {
    const key = getAccountKey(account.role, account.id);
    if (key !== activeAccountKey) {
      clearAllCache();
    }

    let nextSaved = account;
    if (refreshed?.teacherSession) {
      const mergedTeacher: TeacherSession = {
        ...account.teacherSession,
        ...refreshed.teacherSession,
        whatsappNumber:
          account.teacherSession?.whatsappNumber || refreshed.teacherSession.whatsappNumber,
        isHeadTeacher:
          account.teacherSession?.isHeadTeacher ?? refreshed.teacherSession.isHeadTeacher,
        classId: account.teacherSession?.classId ?? refreshed.teacherSession.classId,
        workingDays:
          formatWorkingDaysLabel(refreshed.teacherSession.workingDays) ||
          formatWorkingDaysLabel(account.teacherSession?.workingDays),
      };
      nextSaved = fromTeacherSession(mergedTeacher);
    } else if (refreshed?.parentSession) {
      const resolvedSchoolName =
        (!isGenericSchoolName(refreshed.parentSession.school_name)
          ? refreshed.parentSession.school_name
          : '') ||
        (!isGenericSchoolName(account.parentSession?.school_name)
          ? account.parentSession!.school_name
          : '') ||
        refreshed.parentSession.school_name ||
        account.parentSession?.school_name ||
        'School';
      if (!isGenericSchoolName(resolvedSchoolName)) {
        saveSchoolName(refreshed.parentSession.school_id, resolvedSchoolName);
      }
      const mergedParent: ParentSession = {
        ...account.parentSession,
        ...refreshed.parentSession,
        phone: account.parentSession?.phone || refreshed.parentSession.phone,
        school_name: resolvedSchoolName,
      };
      nextSaved = fromParentSession(mergedParent);
    }

    const { accounts, activeAccount } = upsertAccount(nextSaved, true);
    const activated = activateAccount(activeAccount);
    setSavedAccounts(accounts);
    setActiveAccountKeyState(getAccountKey(activeAccount.role, activeAccount.id));
    setLockedAccount(null);
    setAppUnlocked(true);
    setAddingAccount(null);
    setShowAccountsModal(false);
    setIsAddingChild(false);

    if (activated.headSession) {
      setRole('head');
      setHeadSession(activated.headSession);
      setSession(null);
      setParentSession(null);
    } else if (activated.teacherSession) {
      setRole('teacher');
      setSession(activated.teacherSession);
      setParentSession(null);
      setHeadSession(null);
      void registerTeacherPushIfGranted(
        activated.teacherSession.teacherId,
        activated.teacherSession.pin || ''
      );
    } else if (activated.parentSession) {
      setRole('parent');
      setParentSession(activated.parentSession);
      setSession(null);
      setHeadSession(null);
      void registerParentPushIfGranted(
        activated.parentSession.parent_id,
        activated.parentSession.pin
      );
    }
  };

  const handleSwitchLockedAccount = (account: SavedAccount) => {
    const key = getAccountKey(account.role, account.id);
    if (key === activeAccountKey && !addingAccount) return;
    clearAllCache();
    setActiveAccountKey(key);
    setActiveAccountKeyState(key);
    setRole(account.role);
    setLockedAccount(account);
    setAppUnlocked(false);
    setAddingAccount(null);
  };

  const handleForgotPinFromLock = (account: SavedAccount) => {
    void handleRemoveAccount(account);
  };

  const handleTeacherPinChanged = (newPin: string) => {
    if (!activeSession) return;
    const updatedSession: TeacherSession = { ...activeSession, pin: newPin };
    setSession(updatedSession);
    if (!PREVIEW_MODE) {
      saveSession(updatedSession);
      const { accounts } = upsertAccount(fromTeacherSession(updatedSession), false);
      setSavedAccounts(accounts);
      void setLocalAppPin(
        getAccountKey('teacher', activeSession.teacherId),
        newPin,
        'login_fallback'
      ).catch(() => {});
    }
  };

  const handleJoined = (newSession: TeacherSession) => {
    commitAccountSession(fromTeacherSession(newSession));
  };

  const handleLoggedIn = (newSession: TeacherSession) => {
    commitAccountSession(fromTeacherSession(newSession));
  };

  const handleLogout = () => {
    if (PREVIEW_MODE) {
      // In preview mode, stay on the main interface (reset to Today tab)
      // rather than navigating to the Join/PIN login screen.
      setCurrentTab('today');
      return;
    }
    // Capture activeSession before clearSession() called inside ProfileScreen
    const current = activeSession || getStoredSession();
    if (current?.teacherId) {
      void handleRemoveAccount(fromTeacherSession(current));
      return;
    }
    clearSession();
    setSession(null);
    setRole(null);
  };

  const handleSwitchToJoin = () => {
    clearRememberedTeacher();
    setAuthMode('join');
  };

  const handleSelectTeacherRole = () => {
    setRole('teacher');
    const remembered = getRememberedTeacher();
    setAuthMode(remembered ? 'login' : 'join');
  };

  const handleSelectParentRole = () => {
    setRole('parent');
    const remembered = getRememberedParent();
    setParentAuthMode(remembered ? 'login' : 'join');
  };

  const handleSelectHeadRole = () => {
    setRole('head');
    setHeadSession(null);
  };

  const handleBackToRoleChoiceFromTeacher = () => {
    clearRememberedTeacher();
    setSession(null);
    setRole(null);
  };

  const handleBackToRoleChoiceFromParent = () => {
    clearRememberedParent();
    setParentSession(null);
    setIsAddingChild(false);
    setRole(null);
  };

  const handleBackToRoleChoiceFromHead = () => {
    setHeadSession(null);
    setRole(null);
  };

  const handleParentJoined = (newSession: ParentSession) => {
    commitAccountSession(fromParentSession(newSession));
  };

  const handleParentLoggedIn = (newSession: ParentSession) => {
    commitAccountSession(fromParentSession(newSession));
  };

  const handleParentSignOut = async () => {
    const current = parentSession || getStoredParentSession();
    if (current?.parent_id) {
      await handleRemoveAccount(fromParentSession(current));
      return;
    }
    clearParentSession();
    setParentSession(null);
    setIsAddingChild(false);
    setRole(null);
  };

  const handleHeadLoggedIn = (newSession: HeadSession) => {
    commitAccountSession(fromHeadSession(newSession));
  };

  const handleHeadLogout = async () => {
    const current = headSession || getStoredHeadSession();
    if (current?.headId) {
      await handleRemoveAccount(fromHeadSession(current));
      return;
    }
    clearHeadSession();
    setHeadSession(null);
    setRole(null);
  };

  const handleHeadFunctionsUpdated = useCallback((fns: SchoolFunctions) => {
    setSchoolFunctions(fns);
  }, []);

  const handleHeadTimezoneUpdated = useCallback((timezone: string) => {
    const trimmed = timezone.trim();
    if (!trimmed) return;
    const currentHead = headSessionRef.current;
    if (!currentHead) return;
    if (currentHead.schoolTimezone !== trimmed) {
      setHeadSession({ ...currentHead, schoolTimezone: trimmed });
    }
    setSavedAccounts((prev) => {
      let changed = false;
      const next = prev.map((acc) => {
        if (
          acc.role === 'head' &&
          acc.headSession &&
          acc.id === currentHead.headId &&
          acc.headSession.schoolTimezone !== trimmed
        ) {
          changed = true;
          return {
            ...acc,
            headSession: {
              ...acc.headSession,
              schoolTimezone: trimmed,
            },
          };
        }
        return acc;
      });
      return changed ? next : prev;
    });
  }, []);

  const handleLockScreenSchoolNameResolved = useCallback(
    (targetAccount: SavedAccount, schoolName: string) => {
      const trimmed = schoolName.trim();
      if (!trimmed || isGenericSchoolName(trimmed)) return;
      const targetKey = getAccountKey(targetAccount.role, targetAccount.id);

      const alreadyMatchesTop = targetAccount.schoolName === trimmed;
      const alreadyMatchesSession =
        targetAccount.role === 'parent'
          ? !targetAccount.parentSession || targetAccount.parentSession.school_name === trimmed
          : targetAccount.role === 'teacher'
            ? !targetAccount.teacherSession || targetAccount.teacherSession.schoolName === trimmed
            : !targetAccount.headSession || targetAccount.headSession.schoolName === trimmed;

      if (alreadyMatchesTop && alreadyMatchesSession) return;

      let updated: SavedAccount = { ...targetAccount, schoolName: trimmed };
      if (targetAccount.role === 'parent' && targetAccount.parentSession) {
        const nextParentSession: ParentSession = {
          ...targetAccount.parentSession,
          school_name: trimmed,
        };
        updated = { ...updated, parentSession: nextParentSession };
        const remembered = getRememberedParent();
        if (
          remembered &&
          remembered.parent_id === nextParentSession.parent_id &&
          remembered.school_name !== trimmed
        ) {
          saveRememberedParent({ ...remembered, school_name: trimmed });
        }
      } else if (targetAccount.role === 'teacher' && targetAccount.teacherSession) {
        updated = {
          ...updated,
          teacherSession: { ...targetAccount.teacherSession, schoolName: trimmed },
        };
      } else if (targetAccount.role === 'head' && targetAccount.headSession) {
        updated = {
          ...updated,
          headSession: { ...targetAccount.headSession, schoolName: trimmed },
        };
      }

      upsertAccount(updated, false);
      setSavedAccounts((prev) => {
        let changed = false;
        const next = prev.map((acc) => {
          if (getAccountKey(acc.role, acc.id) !== targetKey) return acc;
          if (acc.schoolName === trimmed) return acc;
          changed = true;
          return updated;
        });
        return changed ? next : prev;
      });
      setLockedAccount((prev) => {
        if (!prev || getAccountKey(prev.role, prev.id) !== targetKey) return prev;
        if (prev.schoolName === trimmed) return prev;
        return updated;
      });
    },
    []
  );

  const applyTeacherSchoolMeta = useCallback(
    (meta: {
      schoolName?: string;
      timezone?: string;
      workingDays?: string;
      clearWorkingDays?: boolean;
    }) => {
      const nextName =
        meta.schoolName && !isGenericSchoolName(meta.schoolName)
          ? meta.schoolName.trim()
          : undefined;
      const rawTz = meta.timezone?.trim();
      const nextTz = rawTz && isValidIanaTimezone(rawTz) ? rawTz : undefined;
      const nextWorkingDays = meta.workingDays
        ? formatWorkingDaysLabel(meta.workingDays)
        : undefined;

      if (!nextName && !nextTz && !nextWorkingDays && !meta.clearWorkingDays) return;

      const prev = sessionRef.current;
      if (!prev) return;

      const savedTz = getSavedSchoolTimezone(prev.schoolId);
      let resolvedTz = prev.schoolTimezone;
      if (nextTz) {
        if (nextTz.toUpperCase() !== 'UTC' || !savedTz || savedTz.toUpperCase() === 'UTC') {
          resolvedTz = nextTz;
          saveSchoolTimezone(prev.schoolId, nextTz);
        } else if (savedTz) {
          resolvedTz = savedTz;
        }
      } else if (
        (!resolvedTz || resolvedTz.toUpperCase() === 'UTC') &&
        savedTz &&
        savedTz.toUpperCase() !== 'UTC'
      ) {
        resolvedTz = savedTz;
      }
      const resolvedName = nextName || prev.schoolName;
      const resolvedWorkingDays = nextWorkingDays
        ? nextWorkingDays
        : meta.clearWorkingDays
          ? undefined
          : prev.workingDays;
      if (
        resolvedName === prev.schoolName &&
        resolvedTz === prev.schoolTimezone &&
        resolvedWorkingDays === prev.workingDays
      ) {
        return;
      }

      const updated: TeacherSession = {
        ...prev,
        schoolName: resolvedName,
        schoolTimezone: resolvedTz,
        workingDays: resolvedWorkingDays,
      };
      sessionRef.current = updated;
      saveSession(updated);
      saveRememberedTeacher(updated);
      const { accounts } = upsertAccount(fromTeacherSession(updated), false);
      setSession(updated);
      setSavedAccounts(accounts);
    },
    []
  );

  useEffect(() => {
    if (role !== 'teacher' || !activeSession?.schoolId || (!PREVIEW_MODE && !appUnlocked)) {
      return;
    }
    const savedTz = getSavedSchoolTimezone(activeSession.schoolId);
    if (
      savedTz &&
      savedTz.toUpperCase() !== 'UTC' &&
      (!activeSession.schoolTimezone || activeSession.schoolTimezone.toUpperCase() === 'UTC')
    ) {
      applyTeacherSchoolMeta({ timezone: savedTz });
    }
    let cancelled = false;
    const pin = activeSession.pin || getStoredSession()?.pin || '';
    void Promise.allSettled([
      getSchoolDetails(activeSession.schoolId, { force: true }),
      pin
        ? fetchFreshTeacherProfile(
            {
              teacherId: activeSession.teacherId,
              phone: activeSession.whatsappNumber,
              pin,
              schoolId: activeSession.schoolId,
            },
            { force: true }
          )
        : Promise.resolve(null),
    ])
      .then(([schoolResSettled, profileResSettled]) => {
        if (cancelled) return;
        const res = schoolResSettled.status === 'fulfilled' ? schoolResSettled.value : null;
        const prof = profileResSettled.status === 'fulfilled' ? profileResSettled.value : null;
        applyTeacherSchoolMeta({
          schoolName: res?.loadedFromServer ? res.school?.name : prof?.schoolName,
          timezone:
            (res?.timezoneFromServer ? res.school?.timezone : undefined) ||
            prof?.schoolTimezone,
          workingDays: prof?.workingDays,
          clearWorkingDays: Boolean(prof?.ok && prof?.hasWorkingDaysField && !prof?.workingDays),
        });
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [
    role,
    appUnlocked,
    activeSession?.teacherId,
    activeSession?.whatsappNumber,
    activeSession?.pin,
    activeSession?.schoolId,
    applyTeacherSchoolMeta,
  ]);

  useEffect(() => {
    if (
      role !== 'head' ||
      !headSession?.schoolId ||
      (!PREVIEW_MODE && !appUnlocked) ||
      !isGenericSchoolName(headSession.schoolName)
    ) {
      return;
    }
    let cancelled = false;
    void getSchoolDetails(headSession.schoolId, { force: true })
      .then((res) => {
        if (cancelled) return;
        const resolved = res?.school?.name?.trim();
        if (!resolved || isGenericSchoolName(resolved)) return;
        saveSchoolName(headSession.schoolId, resolved);
        const current = headSessionRef.current;
        if (!current || current.schoolName === resolved) return;
        const updated: HeadSession = { ...current, schoolName: resolved };
        headSessionRef.current = updated;
        const { accounts } = upsertAccount(fromHeadSession(updated), false);
        setHeadSession(updated);
        setSavedAccounts(accounts);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [role, appUnlocked, headSession?.headId, headSession?.schoolId, headSession?.schoolName]);

  const handleParentSchoolNameResolved = useCallback((schoolName: string) => {
    const trimmed = schoolName.trim();
    if (!trimmed || isGenericSchoolName(trimmed)) return;
    const prev = parentSessionRef.current;
    if (!prev || prev.school_name === trimmed) return;
    const next = { ...prev, school_name: trimmed };
    parentSessionRef.current = next;
    saveParentSession(next);
    saveRememberedParent({
      parent_id: next.parent_id,
      school_id: next.school_id,
      school_name: trimmed,
      ...(next.phone ? { phone: next.phone } : {}),
    });
    const existingParentName = savedAccountsRef.current.find(
      (a) => a.role === 'parent' && a.id === next.parent_id
    )?.name;
    const baseAccount = fromParentSession(next);
    const { accounts } = upsertAccount(
      existingParentName ? { ...baseAccount, name: existingParentName } : baseAccount,
      false
    );
    setParentSession(next);
    setSavedAccounts(accounts);
  }, []);

  if (initializing) {
    return (
      <IPhoneFrame>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-white dark:bg-[#0A0A0A]">
          <div className="animate-pulse mb-3">
            <AmelinaLogo size="lg" />
          </div>
          <p className="text-sm font-semibold text-[#1D0410] dark:text-white">
            Amelina
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
            Loading secure connection...
          </p>
        </div>
      </IPhoneFrame>
    );
  }

  // App PIN Lock screen (shown BEFORE any account data is displayed or fetched)
  if (!PREVIEW_MODE && !appUnlocked && lockedAccount && addingAccount === null) {
    return (
      <IPhoneFrame>
        {!supabaseReady && (
          <SupabaseMissingBanner
            onRetrySuccess={() => setSupabaseReady(true)}
          />
        )}
        <PinLockScreen
          account={lockedAccount}
          accounts={savedAccounts}
          onUnlocked={handleAppUnlocked}
          onSwitchAccount={handleSwitchLockedAccount}
          onAddAccount={() => setAddingAccount('role_choice')}
          onForgotPin={handleForgotPinFromLock}
          onSchoolNameResolved={handleLockScreenSchoolNameResolved}
        />
        <HeadToastBanner toast={appToast} onDismiss={() => setAppToast(null)} />
      </IPhoneFrame>
    );
  }

  // Adding another account flow (reuses existing role choice, join, and PIN login screens)
  if (!PREVIEW_MODE && addingAccount !== null) {
    return (
      <IPhoneFrame>
        <div className="shrink-0 px-4 py-2.5 bg-[#1D0410] dark:bg-[#111111] text-white border-b border-neutral-800/60 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setAddingAccount(null)}
            className="min-h-[44px] px-2 -ml-2 rounded-xl hover:bg-white/10 text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{!appUnlocked && lockedAccount ? 'Back to lock screen' : 'Back to app'}</span>
          </button>
          <span className="text-xs font-semibold text-neutral-300">
            Add account
          </span>
        </div>

        {!supabaseReady && (
          <SupabaseMissingBanner
            onRetrySuccess={() => setSupabaseReady(true)}
          />
        )}

        {addingAccount === 'role_choice' && (
          <RoleChoiceScreen
            onSelectTeacher={() => setAddingAccount('teacher_join')}
            onSelectParent={() => setAddingAccount('parent_join')}
            onSelectHead={() => setAddingAccount('head_login')}
          />
        )}

        {addingAccount === 'teacher_join' && (
          <JoinScreen
            onJoined={handleJoined}
            onSwitchToLogin={() => setAddingAccount('teacher_login')}
            onBackToRoleChoice={() => setAddingAccount('role_choice')}
          />
        )}

        {addingAccount === 'teacher_login' && (
          <PinLoginScreen
            rememberedTeacher={null}
            onLoggedIn={handleLoggedIn}
            onSwitchToJoin={() => setAddingAccount('teacher_join')}
            onBackToRoleChoice={() => setAddingAccount('role_choice')}
          />
        )}

        {addingAccount === 'parent_join' && (
          <ParentJoinScreen
            onJoined={handleParentJoined}
            onSwitchToLogin={() => setAddingAccount('parent_login')}
            onBackToRoleChoice={() => setAddingAccount('role_choice')}
          />
        )}

        {addingAccount === 'parent_login' && (
          <ParentPinLoginScreen
            rememberedParent={null}
            onLoggedIn={handleParentLoggedIn}
            onSwitchToJoin={() => setAddingAccount('parent_join')}
            onBackToRoleChoice={() => setAddingAccount('role_choice')}
          />
        )}

        {addingAccount === 'head_login' && (
          <HeadLoginScreen
            onLoggedIn={handleHeadLoggedIn}
            onBackToRoleChoice={() => setAddingAccount('role_choice')}
          />
        )}
      </IPhoneFrame>
    );
  }

  // Role choice when no user is remembered or signed in
  if (!PREVIEW_MODE && role === null) {
    return (
      <IPhoneFrame>
        {!supabaseReady && (
          <SupabaseMissingBanner
            onRetrySuccess={() => setSupabaseReady(true)}
          />
        )}
        <RoleChoiceScreen
          onSelectTeacher={handleSelectTeacherRole}
          onSelectParent={handleSelectParentRole}
          onSelectHead={handleSelectHeadRole}
        />
        <HeadToastBanner toast={appToast} onDismiss={() => setAppToast(null)} />
      </IPhoneFrame>
    );
  }

  // Isolated Head / Principal flow
  if (!PREVIEW_MODE && role === 'head') {
    return (
      <IPhoneFrame schoolTimezone={headSession?.schoolTimezone}>
        {!supabaseReady && (
          <SupabaseMissingBanner
            onRetrySuccess={() => setSupabaseReady(true)}
          />
        )}
        {headSession ? (
          <HeadShell
            key={headSession.headId}
            session={headSession}
            schoolFunctions={schoolFunctions}
            onFunctionsUpdated={handleHeadFunctionsUpdated}
            onTimezoneUpdated={handleHeadTimezoneUpdated}
            onOpenAccounts={() => setShowAccountsModal(true)}
            onLogout={handleHeadLogout}
          />
        ) : (
          <HeadLoginScreen
            onLoggedIn={handleHeadLoggedIn}
            onBackToRoleChoice={handleBackToRoleChoiceFromHead}
          />
        )}

        {showAccountsModal && headSession && (
          <AccountsModal
            accounts={savedAccounts}
            activeKey={activeAccountKey}
            onSwitchAccount={handleSwitchAccount}
            onAddAccount={handleOpenAddAccount}
            onRemoveAccount={handleRemoveAccount}
            onClose={() => setShowAccountsModal(false)}
          />
        )}
        <HeadToastBanner toast={appToast} onDismiss={() => setAppToast(null)} />
      </IPhoneFrame>
    );
  }

  // Isolated Parent flow (parents can never reach teacher screens)
  if (!PREVIEW_MODE && role === 'parent') {
    const rememberedParent = getRememberedParent();
    const activeParentAccount = savedAccounts.find(
      (a) => getAccountKey(a.role, a.id) === activeAccountKey
    );
    return (
      <IPhoneFrame>
        {!supabaseReady && (
          <SupabaseMissingBanner
            onRetrySuccess={() => setSupabaseReady(true)}
          />
        )}
        {parentSession && isAddingChild ? (
          <ParentJoinScreen
            isAddingChild
            initialPhone={parentSession.phone || rememberedParent?.phone || ''}
            initialPin={parentSession.pin}
            onJoined={handleParentJoined}
            onCancelAddChild={() => setIsAddingChild(false)}
          />
        ) : parentSession ? (
          <ParentHomeScreen
            key={parentSession.parent_id}
            session={parentSession}
            schoolFunctions={schoolFunctions}
            accountName={activeParentAccount?.name || parentSession.phone || 'Parent'}
            onOpenAccounts={() => setShowAccountsModal(true)}
            onSignOut={handleParentSignOut}
            onAddAnotherChild={() => setIsAddingChild(true)}
            onSchoolNameResolved={handleParentSchoolNameResolved}
          />
        ) : parentAuthMode === 'login' ? (
          <ParentPinLoginScreen
            rememberedParent={rememberedParent}
            onLoggedIn={handleParentLoggedIn}
            onSwitchToJoin={() => {
              clearRememberedParent();
              setParentAuthMode('join');
            }}
            onBackToRoleChoice={handleBackToRoleChoiceFromParent}
          />
        ) : (
          <ParentJoinScreen
            onJoined={handleParentJoined}
            onSwitchToLogin={() => setParentAuthMode('login')}
            onBackToRoleChoice={handleBackToRoleChoiceFromParent}
          />
        )}

        {showAccountsModal && parentSession && (
          <AccountsModal
            accounts={savedAccounts}
            activeKey={activeAccountKey}
            onSwitchAccount={handleSwitchAccount}
            onAddAccount={handleOpenAddAccount}
            onRemoveAccount={handleRemoveAccount}
            onClose={() => setShowAccountsModal(false)}
          />
        )}
        <HeadToastBanner toast={appToast} onDismiss={() => setAppToast(null)} />
      </IPhoneFrame>
    );
  }

  // If teacher user is not authenticated and preview mode is disabled, show Join or PIN Login screen
  if (!PREVIEW_MODE && !activeSession) {
    const remembered = getRememberedTeacher();
    return (
      <IPhoneFrame>
        {!supabaseReady && (
          <SupabaseMissingBanner
            onRetrySuccess={() => setSupabaseReady(true)}
          />
        )}
        {authMode === 'login' ? (
          <PinLoginScreen
            rememberedTeacher={remembered}
            onLoggedIn={handleLoggedIn}
            onSwitchToJoin={handleSwitchToJoin}
            onBackToRoleChoice={handleBackToRoleChoiceFromTeacher}
          />
        ) : (
          <JoinScreen
            onJoined={handleJoined}
            onSwitchToLogin={() => setAuthMode('login')}
            onBackToRoleChoice={handleBackToRoleChoiceFromTeacher}
          />
        )}
      </IPhoneFrame>
    );
  }

  // Safety fallback if no session (only reachable if PREVIEW_MODE is false)
  if (!activeSession) {
    return null;
  }

  // Header content depending on current tab
  const getHeaderTitle = () => {
    switch (currentTab) {
      case 'today':
        return activeSession.teacherName;
      case 'timetable':
        return 'My Timetable';
      case 'head':
        return 'Head Class';
      case 'chat':
        return 'Chats';
      case 'history':
        return 'Attendance History';
      case 'profile':
        return 'Teacher Profile';
      default:
        return 'Amelina';
    }
  };

  const getHeaderSubtitle = () => {
    switch (currentTab) {
      case 'today':
        return 'Morning Check-In';
      case 'timetable':
        return 'Class Periods & Covers';
      case 'head':
        return detectedHeadClassName || 'Attendance, Remarks & Report Cards';
      case 'chat':
        return 'Messages & Class Groups';
      case 'history':
        return 'Past Attendance Log';
      case 'profile':
        return activeSession.whatsappNumber;
      default:
        return undefined;
    }
  };

  const teacherHasUnreadToday = hasUnseenTodayAnnouncement(
    mergedTeacherNotifications,
    teacherNotifLastSeen
  );

  return (
    <IPhoneFrame schoolTimezone={activeSession.schoolTimezone}>
      {showNotificationModal && (
        <NotificationPromptModal
          session={activeSession}
          onClose={() => setShowNotificationModal(false)}
        />
      )}

      {schoolFunctions.announcements && showTeacherNotifications && (
        <NotificationsModal
          announcements={mergedTeacherNotifications}
          loading={loadingTeacherAnnouncements}
          onClose={() => {
            const seenIso = getSeenTimestampForAnnouncements(mergedTeacherNotifications);
            setTeacherNotifLastSeen(seenIso);
            if (teacherNotifSeenKey) {
              try {
                localStorage.setItem(teacherNotifSeenKey, seenIso);
              } catch {}
            }
            setShowTeacherNotifications(false);
          }}
        />
      )}

      {showAccountsModal && (
        <AccountsModal
          accounts={
            PREVIEW_MODE && savedAccounts.length === 0
              ? [fromTeacherSession(activeSession)]
              : savedAccounts
          }
          activeKey={
            PREVIEW_MODE && !activeAccountKey
              ? getAccountKey('teacher', activeSession.teacherId)
              : activeAccountKey
          }
          onSwitchAccount={handleSwitchAccount}
          onAddAccount={handleOpenAddAccount}
          onRemoveAccount={handleRemoveAccount}
          onClose={() => setShowAccountsModal(false)}
        />
      )}

      {/* Top iOS Header */}
      <Header
        title={getHeaderTitle()}
        subtitle={getHeaderSubtitle()}
        schoolName={activeSession.schoolName}
        schoolTimezone={activeSession.schoolTimezone}
        rightAction={
          <div className="flex items-center gap-1.5">
            <ThemeToggleButton variant="icon" />
            {schoolFunctions.announcements && (
              <button
                type="button"
                onClick={handleOpenTeacherNotifications}
                aria-label="Notifications"
                className="relative w-11 h-11 rounded-xl bg-neutral-100 dark:bg-[#1A1A1A] hover:bg-neutral-200 dark:hover:bg-[#262626] border border-neutral-200 dark:border-neutral-700 text-[#1D0410] dark:text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <Bell className="w-4 h-4" />
                {teacherHasUnreadToday && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#1A1A1A]"
                  />
                )}
              </button>
            )}

            <AccountAvatarButton
              name={activeSession.teacherName}
              schoolName={activeSession.schoolName}
              role="teacher"
              onClick={() => setShowAccountsModal(true)}
            />
          </div>
        }
      />

      {!PREVIEW_MODE && !supabaseReady && (
        <SupabaseMissingBanner
          onRetrySuccess={() => setSupabaseReady(true)}
        />
      )}

      {/* Main Tab Screen Content */}
      <div className="flex-1 flex flex-col overflow-y-auto">
        {currentTab === 'today' && (
          <TodayAttendanceScreen
            key={activeSession.teacherId}
            session={activeSession}
            schoolFunctions={schoolFunctions}
            isHeadDetected={isTeacherHeadDetected}
            onOpenHeadTab={() => setCurrentTab('head')}
            onAnnouncementsLoaded={handleTeacherAnnouncementsLoaded}
            onLeaveApplicationsLoaded={handleTeacherLeaveApplicationsLoaded}
            onTransferRequestsLoaded={handleTeacherTransferRequestsLoaded}
            onTransferMutated={() => setTimetableRefreshKey((k) => k + 1)}
            onSchoolMetaResolved={applyTeacherSchoolMeta}
          />
        )}
        {currentTab === 'timetable' && (
          <TimetableScreen
            key={`${activeSession.teacherId}:${timetableRefreshKey}`}
            session={activeSession}
            schoolFunctions={schoolFunctions}
          />
        )}
        {currentTab === 'head' && isTeacherHeadDetected && (
          <HeadClassTab
            key={activeSession.teacherId}
            session={activeSession}
            schoolFunctions={schoolFunctions}
            detectedClassName={detectedHeadClassName}
          />
        )}
        {currentTab === 'chat' && (
          <ChatScreen
            key={`${activeSession.teacherId}:${activeAccountKey || ''}`}
            role="teacher"
            userId={activeSession.teacherId}
            pin={activeSession.pin || getStoredSession()?.pin || ''}
            userName={activeSession.teacherName}
            schoolId={activeSession.schoolId}
            schoolTimezone={activeSession.schoolTimezone}
            assignedClassId={activeSession.classId}
            mode="tab"
            onUnreadChange={setTeacherChatUnread}
          />
        )}
        {currentTab === 'history' && (
          <HistoryScreen key={activeSession.teacherId} session={activeSession} />
        )}
        {currentTab === 'profile' && (
          <ProfileScreen
            key={activeSession.teacherId}
            session={activeSession}
            onLogout={handleLogout}
            onPinChanged={handleTeacherPinChanged}
            onSchoolMetaResolved={applyTeacherSchoolMeta}
          />
        )}
      </div>

      {/* Fixed Bottom iOS Tab Bar */}
      <TabBar
        currentTab={currentTab}
        onTabChange={setCurrentTab}
        chatUnreadCount={teacherChatUnread}
        showHeadTab={isTeacherHeadDetected}
      />
      <HeadToastBanner toast={appToast} onDismiss={() => setAppToast(null)} />
    </IPhoneFrame>
  );
}
