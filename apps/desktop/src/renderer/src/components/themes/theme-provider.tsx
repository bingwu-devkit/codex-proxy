import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

type Mode = 'light' | 'dark';
type Theme = Mode | 'system';

const ThemeContext = createContext<{
  theme: Theme;
  resolvedTheme: Mode;
  setTheme: (theme: Theme) => void;
} | null>(null);

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');

export default function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem('theme');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });
  const [systemDark, setSystemDark] = useState(systemTheme.matches);
  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useLayoutEffect(() => {
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    systemTheme.addEventListener('change', update);
    return () => systemTheme.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', resolvedTheme === 'dark');
    document.documentElement.style.colorScheme = resolvedTheme;
    localStorage.setItem('theme', theme);
  }, [resolvedTheme, theme]);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within a ThemeProvider');
  return context;
}
