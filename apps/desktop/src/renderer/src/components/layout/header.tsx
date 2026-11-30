import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import {
  IconArrowRight,
  IconBrandGithub,
  IconPlayerPlay,
  IconPlayerStop
} from '@tabler/icons-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { SentryBadge, StatusDot } from '@/components/sentry/status-primitives';
import { ThemeModeToggle } from '@/components/themes/theme-mode-toggle';
import { APP_NAV_ITEMS } from '@/config/nav-config';
import {
  desktopQueryKeys,
  useAppInfo,
  useCodexConfigStatus,
  useProxyStatus
} from '@/lib/desktop-queries';
import { SidebarToggle } from './sidebar-toggle';

const FALLBACK_GITHUB_URL = 'https://github.com/bingwu-devkit/codex-proxy';

function formatHostPreview(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.host;
  } catch {
    return rawUrl;
  }
}

export default function Header() {
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const { data: proxy } = useProxyStatus();
  const { data: codex } = useCodexConfigStatus();
  const { data: appInfo } = useAppInfo();

  const currentNav =
    APP_NAV_ITEMS.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`)) ??
    APP_NAV_ITEMS[0];

  const toggleProxyMutation = useMutation({
    mutationFn: async () => {
      if (proxy?.running) {
        return window.desktop.proxy.stop();
      }
      return window.desktop.proxy.start();
    },
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.proxyStatus, next);
      if (next.state === 'error' && next.errorMessage) {
        toast.error(next.errorMessage);
      } else if (next.state === 'waiting_config') {
        toast.warning('未检测到有效的 config.toml 目标 base_url，请先在 Codex 中完成配置');
      } else {
        toast.success(next.running ? `代理已启动（${next.listenUrl}）` : '代理服务已停止');
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '操作代理失败');
    }
  });

  const openGitHub = () => {
    const url = appInfo?.githubUrl ?? FALLBACK_GITHUB_URL;
    void window.desktop.system
      .openExternal({ url })
      .catch((err) => toast.error(err instanceof Error ? err.message : '打开 GitHub 链接失败'));
  };

  const isTakenOverStopped = !proxy?.running && codex?.state === 'TakenOver';

  return (
    <header className='flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/80 px-3 backdrop-blur-xs md:px-4'>
      <div className='flex min-w-0 items-center gap-2'>
        <SidebarToggle />
        <Separator
          orientation='vertical'
          className='mr-0.5 data-vertical:h-4 data-vertical:self-center'
        />
        <div className='flex min-w-0 items-baseline gap-2.5'>
          <h1 className='truncate text-sm font-semibold tracking-tight text-foreground'>
            {currentNav.title}
          </h1>
          <span className='hidden truncate text-xs text-muted-foreground lg:inline'>
            {currentNav.description}
          </span>
        </div>
      </div>

      <div className='flex shrink-0 items-center gap-2'>
        {/* Read-only forwarding target pill derived from config.toml */}
        <div className='hidden items-center sm:flex'>
          {proxy?.targetBaseUrl ? (
            <div
              className='flex items-center gap-1.5 rounded-md border border-border bg-background/80 px-2 py-1 text-xs'
              title={`转发目标（来自 config.toml · ${proxy.targetProvider ?? ''}）：${proxy.targetBaseUrl}`}
            >
              <IconArrowRight className='size-3 text-info' />
              <span className='font-mono-tabular max-w-44 truncate text-[11px] font-medium text-foreground'>
                {formatHostPreview(proxy.targetBaseUrl)}
              </span>
              {proxy.targetProvider && (
                <span className='font-mono-tabular hidden rounded bg-secondary px-1 py-0.25 text-[10px] text-muted-foreground md:inline'>
                  {proxy.targetProvider}
                </span>
              )}
            </div>
          ) : (
            <SentryBadge tone='warning'>未检测到目标 base_url</SentryBadge>
          )}
        </div>

        {/* Live proxy status pill + quick start/stop */}
        <div className='flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1'>
          <StatusDot
            tone={
              proxy?.state === 'error'
                ? 'danger'
                : isTakenOverStopped
                  ? 'warning'
                  : proxy?.running
                    ? 'success'
                    : 'neutral'
            }
            pulse={Boolean(proxy?.running)}
          />
          <span className='font-mono-tabular hidden text-xs text-foreground md:inline'>
            {proxy ? `${proxy.host}:${proxy.port}` : '127.0.0.1:8787'}
          </span>
          <Button
            size='xs'
            variant={proxy?.running ? 'outline' : 'default'}
            disabled={toggleProxyMutation.isPending}
            onClick={() => toggleProxyMutation.mutate()}
            className='ml-1 h-5 px-2 text-[11px]'
          >
            {proxy?.running ? (
              <>
                <IconPlayerStop className='size-3' />
                停止
              </>
            ) : (
              <>
                <IconPlayerPlay className='size-3' />
                启动
              </>
            )}
          </Button>
        </div>

        <Button
          variant='outline'
          size='icon-sm'
          aria-label='打开 GitHub 仓库'
          title={`GitHub 仓库（${appInfo?.githubUrl ?? FALLBACK_GITHUB_URL}）`}
          onClick={openGitHub}
        >
          <IconBrandGithub className='size-3.5 text-foreground' />
        </Button>

        <ThemeModeToggle />
      </div>
    </header>
  );
}
