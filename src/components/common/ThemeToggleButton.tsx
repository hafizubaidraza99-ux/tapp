import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../services/themeService';

interface ThemeToggleButtonProps {
  variant?: 'icon' | 'row';
}

export const ThemeToggleButton: React.FC<ThemeToggleButtonProps> = ({
  variant = 'icon',
}) => {
  const { isDark, toggleTheme } = useTheme();

  if (variant === 'row') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        role="switch"
        aria-checked={isDark}
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        className="w-full min-h-[60px] p-3.5 rounded-2xl bg-white dark:bg-[#1A1A1A] border border-neutral-200 dark:border-[#262626] shadow-sm flex items-center gap-3 text-left hover:bg-neutral-50 dark:hover:bg-[#262626] transition-colors ios-active"
      >
        <div className="w-10 h-10 rounded-xl bg-[#1D0410] dark:bg-[#111111] border border-transparent dark:border-[#262626] text-[#C9A227] flex items-center justify-center shrink-0">
          {isDark ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-[#1D0410] dark:text-white truncate">
            Dark Mode
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
            {isDark ? 'On · Black theme' : 'Off · Light theme'}
          </p>
        </div>
        <span
          aria-hidden="true"
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors ${
            isDark
              ? 'bg-[#C9A227] border-[#C9A227]'
              : 'bg-neutral-200 border-neutral-300'
          }`}
        >
          <span
            className={`inline-block h-5 w-5 rounded-full shadow-sm transition-transform ${
              isDark
                ? 'translate-x-6 bg-[#0A0A0A]'
                : 'translate-x-1 bg-white'
            }`}
          />
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className="w-11 h-11 rounded-xl bg-neutral-100 dark:bg-[#1A1A1A] hover:bg-neutral-200 dark:hover:bg-[#262626] border border-neutral-200 dark:border-[#262626] text-[#1D0410] dark:text-[#C9A227] flex items-center justify-center shrink-0 transition-colors ios-active"
    >
      {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );
};
