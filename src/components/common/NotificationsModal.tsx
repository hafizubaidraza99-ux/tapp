import React from 'react';
import { ArrowLeft, Bell, RefreshCw } from 'lucide-react';
import { AnnouncementItem } from '../../types';
import { formatAnnouncementDateTime, isAnnouncementFromToday } from '../../utils/dateUtils';

interface NotificationsModalProps {
  announcements: AnnouncementItem[];
  loading?: boolean;
  onClose: () => void;
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  announcements,
  loading = false,
  onClose,
}) => {
  const visibleItems = announcements.slice(0, 30);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[420px] h-full sm:h-[840px] bg-white dark:bg-[#0A0A0A] sm:rounded-3xl border border-[#FFFFFF] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Header */}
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
            <h2 className="text-base font-bold leading-tight truncate">
              Notifications
            </h2>
          </div>
          <Bell className="w-5 h-5 text-[#C9A227] shrink-0" />
        </div>

        {/* Scrollable List */}
        <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3 bg-white dark:bg-[#0A0A0A]">
          {loading && visibleItems.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <RefreshCw className="w-6 h-6 text-[#1D0410] dark:text-white animate-spin mb-2.5" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Loading notifications...
              </p>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="py-12 px-4 text-center rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-neutral-800">
              <Bell className="w-8 h-8 text-neutral-400 mx-auto mb-2 stroke-[1.5]" />
              <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                No notifications yet.
              </p>
            </div>
          ) : (
            visibleItems.map((item) => {
              const isToday = isAnnouncementFromToday(item.created_at);
              return (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-[#FFFFFF] shadow-sm space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex items-center gap-2 flex-wrap">
                      {item.title && (
                        <h3 className="text-sm font-bold text-[#1D0410] dark:text-white leading-snug">
                          {item.title}
                        </h3>
                      )}
                      {isToday && (
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[#C9A227] shrink-0">
                          New
                        </span>
                      )}
                    </div>
                  </div>
                  {item.created_at && (
                    <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      {formatAnnouncementDateTime(item.created_at)}
                    </p>
                  )}
                  {item.body && (
                    <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line pt-0.5">
                      {item.body}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
