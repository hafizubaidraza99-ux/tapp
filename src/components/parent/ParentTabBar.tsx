import React from 'react';
import { CalendarPlus, Home, MessageSquare, Receipt, User } from 'lucide-react';
import { ParentTabKey } from '../../types';

interface ParentTabBarProps {
  currentTab: ParentTabKey;
  onTabChange: (tab: ParentTabKey) => void;
  showFeesTab?: boolean;
  chatUnreadCount?: number;
}

export const ParentTabBar: React.FC<ParentTabBarProps> = ({
  currentTab,
  onTabChange,
  showFeesTab = true,
  chatUnreadCount = 0,
}) => {
  const allTabs: {
    key: ParentTabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { key: 'home', label: 'Home', icon: Home },
    { key: 'fees', label: 'Fees', icon: Receipt },
    { key: 'chat', label: 'Chat', icon: MessageSquare },
    { key: 'leave', label: 'Leave', icon: CalendarPlus },
    { key: 'profile', label: 'Profile', icon: User },
  ];

  const tabs = showFeesTab ? allTabs : allTabs.filter((t) => t.key !== 'fees');
  const gridColsClass = tabs.length === 4 ? 'grid-cols-4' : 'grid-cols-5';

  return (
    <nav
      aria-label="Parent navigation"
      className="shrink-0 bg-white/95 dark:bg-[#1D0410]/95 backdrop-blur-lg border-t border-neutral-200 dark:border-neutral-800 z-30 pb-[env(safe-area-inset-bottom)]"
    >
      <div className={`grid ${gridColsClass} items-center gap-1 h-16 px-1.5 py-1.5`}>
        {tabs.map((tab) => {
          const isActive = currentTab === tab.key;
          const Icon = tab.icon;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onTabChange(tab.key)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center min-h-[44px] min-w-[44px] h-full rounded-xl py-1 transition-all duration-150 relative ios-active ${
                isActive
                  ? 'bg-[#1D0410] text-white dark:bg-white dark:text-[#1D0410] font-semibold shadow-sm'
                  : 'text-neutral-500 hover:text-[#1D0410] dark:text-neutral-400 dark:hover:text-white'
              }`}
            >
              <div className="relative">
                <Icon
                  className={`w-5 h-5 transition-transform ${
                    isActive ? 'scale-105 stroke-[2.2]' : 'stroke-[1.8]'
                  }`}
                />
                {tab.key === 'chat' && chatUnreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#1D0410] tabular-nums leading-none">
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
