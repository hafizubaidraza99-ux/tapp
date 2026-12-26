import React, { useState, useEffect, useCallback } from 'react';
import { Header } from '../layout/Header';
import { AccountAvatarButton } from '../common/AccountAvatarButton';
import { ThemeToggleButton } from '../common/ThemeToggleButton';
import { ChatScreen } from '../chat/ChatScreen';
import {
  HeadMoreSection,
  HeadSession,
  HeadTabKey,
  SchoolFunctions,
} from '../../types';
import { getChats, getTotalUnreadCount, peekChatsCache } from '../../services/chatService';
import { HeadTabBar } from './HeadTabBar';
import { HeadHomeTab } from './HeadHomeTab';
import { HeadAttendanceTab } from './HeadAttendanceTab';
import { HeadTeachersTab } from './HeadTeachersTab';
import { HeadClassesTab } from './HeadClassesTab';
import { HeadFeesTab } from './HeadFeesTab';
import { HeadMoreTab } from './HeadMoreTab';
import { HeadToastBanner, ToastMessage } from './HeadUI';

interface HeadShellProps {
  session: HeadSession;
  schoolFunctions: SchoolFunctions;
  onFunctionsUpdated: (fns: SchoolFunctions) => void;
  onTimezoneUpdated?: (timezone: string) => void;
  onOpenAccounts: () => void;
  onLogout: () => void;
}

export const HeadShell: React.FC<HeadShellProps> = ({
  session,
  schoolFunctions,
  onFunctionsUpdated,
  onTimezoneUpdated,
  onOpenAccounts,
  onLogout,
}) => {
  const [currentTab, setCurrentTab] = useState<HeadTabKey>('home');
  const [moreSection, setMoreSection] = useState<HeadMoreSection>('menu');
  const [chatUnreadCount, setChatUnreadCount] = useState<number>(() => {
    const cached = peekChatsCache('head', session.headId, session.schoolId);
    return cached ? getTotalUnreadCount(cached) : 0;
  });
  const [chatUnreadLoaded, setChatUnreadLoaded] = useState<boolean>(() => {
    return peekChatsCache('head', session.headId, session.schoolId) !== null;
  });
  const [pendingLeaveCount, setPendingLeaveCount] = useState<number>(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [openAddTeacherTrigger, setOpenAddTeacherTrigger] = useState<number>(0);

  const handleUnreadChange = useCallback((count: number) => {
    setChatUnreadCount(count);
    setChatUnreadLoaded(true);
  }, []);

  const showToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now();
    setToast({ id, type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.type === 'error' ? 6500 : 3500;
    const timer = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(timer);
  }, [toast]);

  // If a function toggle turns off the current tab, bounce back to Home
  useEffect(() => {
    if (
      currentTab === 'fees' &&
      !schoolFunctions.fees
    ) {
      setCurrentTab('home');
    }
    if (
      currentTab === 'attendance' &&
      !schoolFunctions.teacher_attendance &&
      !schoolFunctions.student_attendance
    ) {
      setCurrentTab('home');
    }
    if (
      currentTab === 'more' &&
      moreSection === 'announcements' &&
      !schoolFunctions.announcements
    ) {
      setMoreSection('menu');
    }
  }, [currentTab, moreSection, schoolFunctions]);

  // Non-critical background unread chat count: defer briefly so Home paints uncontended
  useEffect(() => {
    let cancelled = false;
    const cached = peekChatsCache('head', session.headId, session.schoolId);
    if (cached) {
      setChatUnreadCount(getTotalUnreadCount(cached));
      setChatUnreadLoaded(true);
    }
    const timer = setTimeout(() => {
      if (cancelled) return;
      getChats('head', session.headId, '', {
        schoolId: session.schoolId,
        accessToken: session.accessToken,
      })
        .then((res) => {
          if (!cancelled && res.success) {
            setChatUnreadCount(getTotalUnreadCount(res.chats));
            setChatUnreadLoaded(true);
          }
        })
        .catch(() => {
          // Silent best-effort badge fetch
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [session.headId, session.schoolId, session.accessToken]);

  const handleNavigateTab = (tab: HeadTabKey) => {
    setCurrentTab(tab);
    if (tab !== 'more') {
      setMoreSection('menu');
    }
  };

  const handleNavigateMore = (section: HeadMoreSection) => {
    setCurrentTab('more');
    setMoreSection(section);
  };

  const handleQuickAddTeacher = useCallback(() => {
    setCurrentTab('teachers');
    setOpenAddTeacherTrigger((n) => n + 1);
  }, []);

  const handleOpenAddTeacherHandled = useCallback(() => {
    setOpenAddTeacherTrigger(0);
  }, []);

  const getHeaderTitle = () => {
    switch (currentTab) {
      case 'home':
        return session.name || 'Principal';
      case 'attendance':
        return 'Attendance';
      case 'teachers':
        return 'Teachers';
      case 'classes':
        return 'Classes & Students';
      case 'fees':
        return 'Fees';
      case 'chat':
        return 'Chats';
      case 'more':
        return 'More';
      default:
        return 'Principal';
    }
  };

  const getHeaderSubtitle = () => {
    switch (currentTab) {
      case 'home':
        return 'Principal Office';
      case 'attendance':
        return 'Teachers & Class Summary';
      case 'teachers':
        return 'Manage School Staff';
      case 'classes':
        return 'Manage Classes & Students';
      case 'fees':
        return 'Challans & Payments';
      case 'chat':
        return 'Teachers & Parents';
      case 'more':
        return 'Notices, Leave & Settings';
      default:
        return undefined;
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-white dark:bg-[#0A0A0A]">
      <HeadToastBanner toast={toast} onDismiss={() => setToast(null)} />

      <Header
        title={getHeaderTitle()}
        subtitle={getHeaderSubtitle()}
        schoolName={session.schoolName}
        schoolTimezone={session.schoolTimezone}
        rightAction={
          <div className="flex items-center gap-1.5">
            <ThemeToggleButton variant="icon" />
            <AccountAvatarButton
              name={session.name || 'Principal'}
              schoolName={session.schoolName}
              role="head"
              onClick={onOpenAccounts}
            />
          </div>
        }
      />

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {currentTab === 'home' && (
          <HeadHomeTab
            session={session}
            schoolFunctions={schoolFunctions}
            chatUnreadCount={chatUnreadCount}
            chatUnreadLoaded={chatUnreadLoaded}
            onNavigateTab={handleNavigateTab}
            onNavigateMore={handleNavigateMore}
            onQuickAddTeacher={handleQuickAddTeacher}
            onPendingLeaveCount={setPendingLeaveCount}
            onToast={showToast}
          />
        )}
        {currentTab === 'attendance' && (
          <HeadAttendanceTab
            session={session}
            schoolFunctions={schoolFunctions}
            onToast={showToast}
          />
        )}
        {currentTab === 'teachers' && (
          <HeadTeachersTab
            session={session}
            onToast={showToast}
            openAddTrigger={openAddTeacherTrigger}
            onOpenAddHandled={handleOpenAddTeacherHandled}
          />
        )}
        {currentTab === 'classes' && (
          <HeadClassesTab session={session} onToast={showToast} />
        )}
        {currentTab === 'fees' && (
          <HeadFeesTab session={session} onToast={showToast} />
        )}
        {currentTab === 'chat' && (
          <ChatScreen
            key={`head:${session.headId}`}
            role="head"
            userId={session.headId}
            pin=""
            userName="Principal Office"
            schoolId={session.schoolId}
            headAccessToken={session.accessToken}
            mode="tab"
            onUnreadChange={handleUnreadChange}
          />
        )}
        {currentTab === 'more' && (
          <HeadMoreTab
            session={session}
            section={moreSection}
            onSectionChange={setMoreSection}
            schoolFunctions={schoolFunctions}
            onFunctionsUpdated={onFunctionsUpdated}
            onTimezoneUpdated={onTimezoneUpdated}
            onOpenAccounts={onOpenAccounts}
            onLogout={onLogout}
            onToast={showToast}
            pendingLeaveCount={pendingLeaveCount}
            onPendingLeaveCount={setPendingLeaveCount}
          />
        )}
      </div>

      <HeadTabBar
        currentTab={currentTab}
        onTabChange={handleNavigateTab}
        schoolFunctions={schoolFunctions}
        chatUnreadCount={chatUnreadCount}
        pendingLeaveCount={pendingLeaveCount}
      />
    </div>
  );
};
