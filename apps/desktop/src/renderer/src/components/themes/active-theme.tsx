import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import { DEFAULT_THEME, THEMES } from './theme.config';

const STORAGE_KEY = 'active_theme';

const ThemeContext = createContext<{
  activeTheme: string;
  setActiveTheme: (theme: string) => void;
} | null>(null);

export function ActiveThemeProvider({ children }: { children: ReactNode }) {
  const [activeTheme, setActiveTheme] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return THEMES.find(({ value }) => value === saved)?.value ?? DEFAULT_THEME;
  });

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
    localStorage.setItem(STORAGE_KEY, activeTheme);
  }, [activeTheme]);

  return (
    <ThemeContext.Provider value={{ activeTheme, setActiveTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useThemeConfig() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useThemeConfig must be used within an ActiveThemeProvider');
  return context;
}
