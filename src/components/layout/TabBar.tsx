import React from 'react';
import { CalendarCheck, CalendarDays, GraduationCap, History, MessageSquare, User } from 'lucide-react';
import { TabKey } from '../../types';

interface TabBarProps {
  currentTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  pendingAttention?: boolean;
  chatUnreadCount?: number;
  showHeadTab?: boolean;
}

export const TabBar: React.FC<TabBarProps> = ({
  currentTab,
  onTabChange,
  pendingAttention,
  chatUnreadCount = 0,
  showHeadTab = false,
}) => {
  const tabs: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { key: 'today', label: 'Today', icon: CalendarCheck },
    { key: 'timetable', label: 'Timetable', icon: CalendarDays },
    ...(showHeadTab ? [{ key: 'head' as TabKey, label: 'Head', icon: GraduationCap }] : []),
    { key: 'chat', label: 'Chat', icon: MessageSquare },
    { key: 'history', label: 'History', icon: History },
    { key: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <nav className="shrink-0 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur-lg border-t border-neutral-200 dark:border-neutral-800 z-30">
      <div
        className={`grid ${showHeadTab ? 'grid-cols-6' : 'grid-cols-5'} items-center gap-0.5 h-16 px-1 py-1.5`}
      >
        {tabs.map((tab) => {
          const isActive = currentTab === tab.key;
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onTabChange(tab.key)}
              className={`flex flex-col items-center justify-center min-h-[44px] min-w-[44px] h-full rounded-xl py-1 transition-all duration-150 relative ios-active ${
                isActive
                  ? 'bg-[#1D0410] text-white dark:bg-white dark:text-[#0A0A0A] font-semibold shadow-sm'
                  : 'text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white'
              }`}
            >
              <div className="relative">
                <Icon className={`w-5 h-5 transition-transform ${isActive ? 'scale-105 stroke-[2.2]' : 'stroke-[1.8]'}`} />
                {tab.key === 'today' && pendingAttention && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-500 rounded-full ring-2 ring-white dark:ring-[#0A0A0A] animate-pulse" />
                )}
                {tab.key === 'chat' && chatUnreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#0A0A0A] tabular-nums leading-none">
                    {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                  </span>
                )}
              </div>
              <span className="text-[11px] mt-1 tracking-tight leading-none whitespace-nowrap">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
