import { IconDeviceDesktop, IconMoon, IconSun } from '@tabler/icons-react';
import type { ThemeMode } from '@codex-proxy/contracts/settings';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { useTheme } from './theme-provider';

const OPTIONS: Array<{ value: ThemeMode; label: string; icon: typeof IconSun }> = [
  { value: 'light', label: '浅色模式', icon: IconSun },
  { value: 'dark', label: '深色模式', icon: IconMoon },
  { value: 'system', label: '跟随系统', icon: IconDeviceDesktop }
];

export function ThemeModeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant='outline'
            size='icon-sm'
            aria-label='切换外观主题'
            title={`当前主题：${OPTIONS.find((o) => o.value === theme)?.label ?? '跟随系统'}`}
          />
        }
      >
        {resolvedTheme === 'dark' ? (
          <IconMoon className='size-3.5 text-info' />
        ) : (
          <IconSun className='size-3.5 text-warning-content' />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-36'>
        {OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = theme === opt.value;
          return (
            <DropdownMenuItem
              key={opt.value}
              onClick={() => setTheme(opt.value)}
              className={active ? 'bg-accent font-medium text-foreground' : undefined}
            >
              <Icon className='size-3.5' />
              <span>{opt.label}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
