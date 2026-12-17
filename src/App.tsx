import React, { useState, useEffect } from 'react';
import { IPhoneFrame } from './components/layout/IPhoneFrame';
import { Header } from './components/layout/Header';
import { TabBar } from './components/layout/TabBar';
import { JoinScreen } from './components/auth/JoinScreen';
import { PinLoginScreen } from './components/auth/PinLoginScreen';
import { RoleChoiceScreen } from './components/auth/RoleChoiceScreen';
import { ParentJoinScreen } from './components/parent/ParentJoinScreen';
import { ParentPinLoginScreen } from './components/parent/ParentPinLoginScreen';
import { ParentHomeScreen } from './components/parent/ParentHomeScreen';
import { TodayAttendanceScreen } from './components/attendance/TodayAttendanceScreen';
import { TimetableScreen } from './components/timetable/TimetableScreen';
import { HistoryScreen } from './components/history/HistoryScreen';
import { ProfileScreen } from './components/profile/ProfileScreen';
import { SupabaseMissingBanner } from './components/common/SupabaseMissingBanner';
import { TeacherSession, ParentSession, TabKey, UserRole } from './types';
import { getStoredSession, getRememberedTeacher, clearRememberedTeacher, clearSession } from './services/authService';
import {
  getStoredParentSession,
  getRememberedParent,
  clearRememberedParent,
  clearParentSession,
} from './services/parentService';
import {
  removePushTokenOnLogout,
  requestAndRegisterPushToken,
  setupForegroundMessageHandler,
  registerParentPushIfGranted,
  removeParentPushTokenOnLogout,
} from './services/pushService';
import { NotificationPromptModal } from './components/common/NotificationPromptModal';
import { AmelinaLogo } from './components/common/AmelinaLogo';
import { initSupabase } from './lib/supabase';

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

export default function App() {
  const [role, setRole] = useState<UserRole | null>(PREVIEW_MODE ? 'teacher' : null);
  const [session, setSession] = useState<TeacherSession | null>(
    PREVIEW_MODE ? PREVIEW_TEACHER_SESSION : null
  );
  const [authMode, setAuthMode] = useState<'login' | 'join'>('login');
  const [parentSession, setParentSession] = useState<ParentSession | null>(null);
  const [parentAuthMode, setParentAuthMode] = useState<'login' | 'join'>('login');
  const [isAddingChild, setIsAddingChild] = useState<boolean>(false);
  const [currentTab, setCurrentTab] = useState<TabKey>('today');
  const [supabaseReady, setSupabaseReady] = useState<boolean>(true);
  const [initializing, setInitializing] = useState<boolean>(!PREVIEW_MODE);
  const [showNotificationModal, setShowNotificationModal] = useState<boolean>(false);

  // Effective teacher session (in preview mode, guaranteed to use the preview session)
  const activeSession = session || (PREVIEW_MODE ? PREVIEW_TEACHER_SESSION : null);

  // HOOK 1: Initialize Supabase and check existing stored session
  useEffect(() => {
    async function bootstrap() {
      try {
        const res = await initSupabase();
        setSupabaseReady(res.configured);

        // When PREVIEW_MODE is active, bypass stored session / authMode logic
        if (PREVIEW_MODE) {
          setRole('teacher');
          setSession(PREVIEW_TEACHER_SESSION);
          setInitializing(false);
          return;
        }

        const existingTeacher = getStoredSession();
        if (existingTeacher) {
          setRole('teacher');
          setSession(existingTeacher);
          return;
        }

        const existingParent = getStoredParentSession();
        if (existingParent) {
          setRole('parent');
          setParentSession(existingParent);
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
    if (!activeSession) return;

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
  }, [activeSession?.teacherId]);

  // Setup foreground message handler once on mount
  useEffect(() => {
    setupForegroundMessageHandler();
  }, []);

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

  const handleJoined = (newSession: TeacherSession) => {
    setSession(newSession);
    setCurrentTab('today');
    checkAndPromptNotifications();
  };

  const handleLoggedIn = (newSession: TeacherSession) => {
    setSession(newSession);
    setCurrentTab('today');
    checkAndPromptNotifications();
  };

  const handleLogout = () => {
    if (PREVIEW_MODE) {
      // In preview mode, stay on the main interface (reset to Today tab)
      // rather than navigating to the Join/PIN login screen.
      setCurrentTab('today');
      return;
    }
    const current = getStoredSession();
    if (current?.teacherId && current?.pin) {
      removePushTokenOnLogout(current.teacherId, current.pin);
    }
    clearSession();
    setSession(null);
    const remembered = getRememberedTeacher();
    if (remembered) {
      setAuthMode('login');
    } else {
      setAuthMode('join');
    }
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

  const handleParentJoined = (newSession: ParentSession) => {
    setParentSession(newSession);
    setIsAddingChild(false);
    void registerParentPushIfGranted(newSession.parent_id, newSession.pin);
  };

  const handleParentLoggedIn = (newSession: ParentSession) => {
    setParentSession(newSession);
    setIsAddingChild(false);
    void registerParentPushIfGranted(newSession.parent_id, newSession.pin);
  };

  const handleParentSignOut = async () => {
    const current = getStoredParentSession() || parentSession;
    if (current?.parent_id && current?.pin) {
      try {
        await Promise.race([
          removeParentPushTokenOnLogout(current.parent_id, current.pin),
          new Promise<void>((resolve) => setTimeout(resolve, 2000)),
        ]);
      } catch {
        // Ignore any failure so sign-out is never blocked
      }
    }
    clearParentSession();
    setParentSession(null);
    setIsAddingChild(false);
    const remembered = getRememberedParent();
    setParentAuthMode(remembered ? 'login' : 'join');
  };

  if (initializing) {
    return (
      <IPhoneFrame>
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-white dark:bg-[#1D0410]">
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
        />
      </IPhoneFrame>
    );
  }

  // Isolated Parent flow (parents can never reach teacher screens)
  if (!PREVIEW_MODE && role === 'parent') {
    const rememberedParent = getRememberedParent();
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
            session={parentSession}
            onSignOut={handleParentSignOut}
            onAddAnotherChild={() => setIsAddingChild(true)}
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
      case 'history':
        return 'Past Attendance Log';
      case 'profile':
        return activeSession.whatsappNumber;
      default:
        return undefined;
    }
  };

  return (
    <IPhoneFrame schoolTimezone={activeSession.schoolTimezone}>
      {showNotificationModal && (
        <NotificationPromptModal
          session={activeSession}
          onClose={() => setShowNotificationModal(false)}
        />
      )}

      {/* Top iOS Header */}
      <Header
        title={getHeaderTitle()}
        subtitle={getHeaderSubtitle()}
        schoolName={activeSession.schoolName}
        schoolTimezone={activeSession.schoolTimezone}
      />

      {!PREVIEW_MODE && !supabaseReady && (
        <SupabaseMissingBanner
          onRetrySuccess={() => setSupabaseReady(true)}
        />
      )}

      {/* Main Tab Screen Content */}
      <div className="flex-1 flex flex-col overflow-y-auto">
        {currentTab === 'today' && (
          <TodayAttendanceScreen session={activeSession} />
        )}
        {currentTab === 'timetable' && (
          <TimetableScreen session={activeSession} />
        )}
        {currentTab === 'history' && (
          <HistoryScreen session={activeSession} />
        )}
        {currentTab === 'profile' && (
          <ProfileScreen session={activeSession} onLogout={handleLogout} />
        )}
      </div>

      {/* Fixed Bottom iOS Tab Bar */}
      <TabBar
        currentTab={currentTab}
        onTabChange={setCurrentTab}
      />
    </IPhoneFrame>
  );
}
