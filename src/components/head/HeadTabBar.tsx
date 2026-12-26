import React from 'react';
import {
  Home,
  CalendarCheck,
  GraduationCap,
  BookOpen,
  Receipt,
  MessageSquare,
  Menu,
} from 'lucide-react';
import { HeadTabKey, SchoolFunctions } from '../../types';

interface HeadTabBarProps {
  currentTab: HeadTabKey;
  onTabChange: (tab: HeadTabKey) => void;
  schoolFunctions: SchoolFunctions;
  chatUnreadCount?: number;
  pendingLeaveCount?: number;
}

export const HeadTabBar: React.FC<HeadTabBarProps> = ({
  currentTab,
  onTabChange,
  schoolFunctions,
  chatUnreadCount = 0,
  pendingLeaveCount = 0,
}) => {
  const showAttendance =
    schoolFunctions.teacher_attendance || schoolFunctions.student_attendance;

  const allTabs: {
    key: HeadTabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
  }[] = [
    { key: 'home', label: 'Home', icon: Home, visible: true },
    { key: 'attendance', label: 'Attendance', icon: CalendarCheck, visible: showAttendance },
    { key: 'teachers', label: 'Teachers', icon: GraduationCap, visible: true },
    { key: 'classes', label: 'Classes', icon: BookOpen, visible: true },
    { key: 'fees', label: 'Fees', icon: Receipt, visible: schoolFunctions.fees },
    { key: 'chat', label: 'Chat', icon: MessageSquare, visible: true },
    { key: 'more', label: 'More', icon: Menu, visible: true },
  ];

  const tabs = allTabs.filter((t) => t.visible);
  const gridColsClass =
    tabs.length === 5
      ? 'grid-cols-5'
      : tabs.length === 6
        ? 'grid-cols-6'
        : 'grid-cols-7';

  return (
    <nav
      aria-label="Principal navigation"
      className="shrink-0 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur-lg border-t border-neutral-200 dark:border-neutral-800 z-30 pb-[env(safe-area-inset-bottom)] overflow-x-hidden"
    >
      <div className={`grid ${gridColsClass} items-center gap-0.5 h-16 px-1 py-1.5`}>
        {tabs.map((tab) => {
          const isActive = currentTab === tab.key;
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onTabChange(tab.key)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center min-h-[44px] min-w-0 h-full rounded-xl px-0.5 py-1 transition-all duration-150 relative ios-active ${
                isActive
                  ? 'bg-[#1D0410] text-white dark:bg-white dark:text-[#0A0A0A] font-semibold shadow-sm'
                  : 'text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white'
              }`}
            >
              <div className="relative">
                <Icon
                  className={`w-[18px] h-[18px] transition-transform ${
                    isActive ? 'scale-105 stroke-[2.2]' : 'stroke-[1.8]'
                  }`}
                />
                {tab.key === 'chat' && chatUnreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#0A0A0A] tabular-nums leading-none">
                    {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                  </span>
                )}
                {tab.key === 'more' && pendingLeaveCount > 0 && (
                  <span className="absolute -top-1 -right-1.5 w-2.5 h-2.5 rounded-full bg-[#C9A227] ring-2 ring-white dark:ring-[#0A0A0A]" />
                )}
              </div>
              <span className="text-[9px] mt-1 tracking-tight leading-none max-w-full truncate">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
