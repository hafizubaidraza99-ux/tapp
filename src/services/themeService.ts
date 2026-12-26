import { useState, useEffect, useCallback } from 'react';

export type AppTheme = 'light' | 'dark';

const THEME_STORAGE_KEY = 'amelina_theme_v1';
const THEME_EVENT_NAME = 'amelina-theme-change';

export function getStoredTheme(): AppTheme {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return raw === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDark = theme === 'dark';
  root.classList.toggle('dark', isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', isDark ? '#0A0A0A' : '#ffffff');
  }
}

export function setTheme(theme: AppTheme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors
  }
  applyTheme(theme);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AppTheme>(THEME_EVENT_NAME, { detail: theme }));
  }
}

export function toggleTheme(): AppTheme {
  const next: AppTheme = getStoredTheme() === 'dark' ? 'light' : 'dark';
  setTheme(next);
  return next;
}

export function useTheme(): {
  theme: AppTheme;
  isDark: boolean;
  setTheme: (theme: AppTheme) => void;
  toggleTheme: () => void;
} {
  const [theme, setThemeState] = useState<AppTheme>(() => getStoredTheme());

  useEffect(() => {
    applyTheme(getStoredTheme());

    const handleThemeEvent = (e: Event) => {
      const custom = e as CustomEvent<AppTheme>;
      if (custom.detail === 'dark' || custom.detail === 'light') {
        setThemeState(custom.detail);
      } else {
        setThemeState(getStoredTheme());
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        const next = getStoredTheme();
        applyTheme(next);
        setThemeState(next);
      }
    };

    window.addEventListener(THEME_EVENT_NAME, handleThemeEvent);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(THEME_EVENT_NAME, handleThemeEvent);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const handleSetTheme = useCallback((next: AppTheme) => {
    setTheme(next);
    setThemeState(next);
  }, []);

  const handleToggleTheme = useCallback(() => {
    const next = toggleTheme();
    setThemeState(next);
  }, []);

  return {
    theme,
    isDark: theme === 'dark',
    setTheme: handleSetTheme,
    toggleTheme: handleToggleTheme,
  };
}
