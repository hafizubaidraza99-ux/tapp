import React from 'react';

interface IPhoneFrameProps {
  children: React.ReactNode;
  schoolTimezone?: string;
}

export const IPhoneFrame: React.FC<IPhoneFrameProps> = ({ children }) => {
  return (
    <div className="min-h-screen bg-neutral-100 dark:bg-[#0A0A0A] flex items-center justify-center sm:py-6 sm:px-4">
      {/* App shell: responsive full-screen on mobile, phone frame on desktop */}
      <div className="w-full sm:max-w-[420px] h-screen sm:h-[860px] bg-white dark:bg-[#0A0A0A] text-[#1D0410] dark:text-white sm:rounded-[48px] sm:shadow-[0_25px_70px_rgba(0,0,0,0.35),0_0_0_12px_#171717,0_0_0_14px_#262626] flex flex-col relative overflow-hidden transition-all duration-300">
        {/* Scrollable Screen Content (uses real device status bar + safe-area inset) */}
        <div className="flex-1 pt-safe overflow-y-auto overscroll-contain flex flex-col relative bg-white dark:bg-[#0A0A0A]">
          {children}
        </div>

        {/* iOS Home Indicator Bar */}
        <div className="shrink-0 h-5 pb-1 flex items-center justify-center bg-white/90 dark:bg-[#0A0A0A]/90 backdrop-blur-md pointer-events-none z-40">
          <div className="w-32 h-1 bg-neutral-300 dark:bg-neutral-700 rounded-full" />
        </div>
      </div>
    </div>
  );
};
