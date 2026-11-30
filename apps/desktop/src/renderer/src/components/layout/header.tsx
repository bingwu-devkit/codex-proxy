import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import {
  IconPlayerPlay,
  IconPlayerStop,
  IconServerBolt
} from '@tabler/icons-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { SentryBadge, StatusDot } from '@/components/sentry/status-primitives';
import { ThemeModeToggle } from '@/components/themes/theme-mode-toggle';
import { APP_NAV_ITEMS } from '@/config/nav-config';
import {
  desktopQueryKeys,
  useCodexConfigStatus,
  useProxyStatus,
  useUpstreams
} from '@/lib/desktop-queries';
import { SidebarToggle } from './sidebar-toggle';

export default function Header() {
  const { pathname } = useLocation();
  const queryClient = useQueryClient();
  const { data: proxy } = useProxyStatus();
  const { data: upstreams = [] } = useUpstreams();
  const { data: codex } = useCodexConfigStatus();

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
      } else if (next.state === 'waiting_upstream') {
        toast.warning('请先添加并激活一个上游中转站后再启动代理');
      } else {
        toast.success(next.running ? `代理已启动（${next.listenUrl}）` : '代理服务已停止');
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '操作代理失败');
    }
  });

  const switchUpstreamMutation = useMutation({
    mutationFn: (id: string) => window.desktop.upstreams.setActive(id),
    onSuccess: (nextList) => {
      queryClient.setQueryData(desktopQueryKeys.upstreams, nextList);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      const active = nextList.find((u) => u.isActive);
      if (active) {
        toast.success(`已切换激活上游为「${active.name}」`);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '切换上游失败');
    }
  });

  const activeUpstream = upstreams.find((u) => u.isActive) ?? null;
  const isTakenOverStopped = !proxy?.running && codex?.state === 'TakenOver';

  return (
    <header className='flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/80 px-3 backdrop-blur-xs md:px-4'>
      <div className='flex min-w-0 items-center gap-2'>
        <SidebarToggle />
        <Separator orientation='vertical' className='h-4' />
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
        {/* Active upstream quick switcher */}
        <div className='hidden items-center gap-1.5 sm:flex'>
          <IconServerBolt className='size-3.5 text-muted-foreground' />
          {upstreams.length > 0 ? (
            <Select
              value={activeUpstream?.id ?? ''}
              onValueChange={(value) => {
                if (value && value !== activeUpstream?.id) {
                  switchUpstreamMutation.mutate(value);
                }
              }}
            >
              <SelectTrigger
                size='sm'
                className='sentry-debossed h-7 max-w-52 min-w-36 border-input text-xs'
              >
                <SelectValue placeholder='选择上游中转站'>
                  {activeUpstream?.name ?? '未选择上游'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align='end'>
                {upstreams.map((u) => (
                  <SelectItem key={u.id} value={u.id} className='text-xs'>
                    <div className='flex flex-col'>
                      <span className='font-medium'>{u.name}</span>
                      <span className='font-mono-tabular text-[10px] text-muted-foreground'>
                        {u.baseUrl}
                      </span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <SentryBadge tone='warning'>未配置上游</SentryBadge>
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
          <span className='hidden font-mono-tabular text-xs text-foreground md:inline'>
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

        <ThemeModeToggle />
      </div>
    </header>
  );
}
