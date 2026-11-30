import { Link, useLocation, useNavigate } from '@tanstack/react-router';
import type { UpdateState } from '@codex-proxy/contracts/updater';
import { CodexProxyLogo } from '@/components/brand/codex-proxy-logo';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar
} from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { StatusDot, type StatusTone } from '@/components/sentry/status-primitives';
import { APP_NAV_ITEMS } from '@/config/nav-config';
import {
  useCodexConfigStatus,
  useDiscoveredClients,
  useProxyStatus,
  useUpdateState
} from '@/lib/desktop-queries';
import { cn } from '@/lib/utils';

const itemClass =
  'h-8 rounded-md text-[13px] text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-foreground data-active:bg-sidebar-accent data-active:font-semibold data-active:text-sidebar-accent-foreground data-active:border data-active:border-primary/25 [&>svg]:size-4 [&>svg]:text-muted-foreground data-active:[&>svg:first-child]:text-primary';

const railPadding = 'group-data-[collapsible=icon]:px-1';

interface SidebarUpdateBanner {
  tone: StatusTone;
  pulse: boolean;
  label: string;
  badge: string;
  tooltip: string;
  surfaceClass: string;
  badgeClass: string;
  progressPercent?: number;
}

function resolveSidebarUpdateBanner(updateState?: UpdateState): SidebarUpdateBanner | null {
  if (!updateState) return null;

  const latestVersion = updateState.latestVersion?.trim() || null;

  if (updateState.status === 'downloaded') {
    return {
      tone: 'success',
      pulse: true,
      label: '更新已就绪',
      badge: '重启安装',
      tooltip: latestVersion
        ? `更新已就绪 v${latestVersion} · 点击前往重启安装`
        : '更新已就绪 · 点击前往重启安装',
      surfaceClass: 'border-success/35 bg-[var(--scraps-badge-success-bg)] hover:border-success/60',
      badgeClass:
        'rounded bg-[var(--scraps-badge-success-bg)] px-1.5 py-0.25 text-[10px] font-semibold text-success-content'
    };
  }

  if (updateState.status === 'downloading') {
    const percent = Math.max(0, Math.min(100, Math.round(updateState.progress?.percent ?? 0)));
    return {
      tone: 'accent',
      pulse: true,
      label: '正在下载',
      badge: `${percent}%`,
      tooltip: latestVersion
        ? `正在下载 v${latestVersion}（${percent}%）· 点击查看进度`
        : `正在下载更新（${percent}%）· 点击查看进度`,
      surfaceClass: 'border-primary/35 bg-[var(--scraps-badge-accent-bg)] hover:border-primary/60',
      badgeClass: 'font-mono-tabular text-[10px] font-semibold text-info',
      progressPercent: percent
    };
  }

  if (updateState.status === 'available') {
    return {
      tone: 'promotion',
      pulse: true,
      label: '发现新版本',
      badge: latestVersion ? `v${latestVersion}` : '查看',
      tooltip: latestVersion
        ? `发现新版本 v${latestVersion} · 点击查看并更新`
        : '发现新版本 · 点击查看并更新',
      surfaceClass:
        'border-promotion/35 bg-[var(--scraps-badge-promotion-bg)] hover:border-promotion/60',
      badgeClass:
        'font-mono-tabular rounded bg-[var(--scraps-badge-promotion-bg)] px-1.5 py-0.25 text-[10px] font-semibold text-promotion-strong'
    };
  }

  if (updateState.status === 'error' && latestVersion) {
    return {
      tone: 'danger',
      pulse: false,
      label: '下载失败',
      badge: '去重试',
      tooltip: `更新 v${latestVersion} 下载失败 · 点击前往重试`,
      surfaceClass:
        'border-destructive/35 bg-[var(--scraps-badge-danger-bg)] hover:border-destructive/60',
      badgeClass:
        'rounded bg-[var(--scraps-badge-danger-bg)] px-1.5 py-0.25 text-[10px] font-semibold text-danger-content'
    };
  }

  return null;
}

export default function AppSidebar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { isMobile, state: sidebarState } = useSidebar();
  const { data: proxy } = useProxyStatus();
  const { data: codex } = useCodexConfigStatus();
  const { data: discovered } = useDiscoveredClients();
  const { data: updateState } = useUpdateState();

  const discoveredCount = discovered?.length ?? 0;
  const hasConfigWarning =
    codex?.state === 'ExternalModified' || (!proxy?.running && codex?.state === 'TakenOver');

  const proxyDotTone =
    proxy?.state === 'error'
      ? 'danger'
      : !proxy?.running && codex?.state === 'TakenOver'
        ? 'warning'
        : proxy?.running
          ? 'success'
          : 'neutral';

  const updateBanner = resolveSidebarUpdateBanner(updateState);

  const openUpdatesSection = () => {
    void navigate({ to: '/settings', hash: 'about-updates' }).then(() => {
      requestAnimationFrame(() => {
        document.getElementById('about-updates')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start'
        });
      });
    });
  };

  return (
    <Sidebar collapsible='icon' variant='sidebar' className='border-r border-sidebar-border'>
      <SidebarHeader
        className={`h-12 shrink-0 justify-center border-b border-border px-2 py-0 ${railPadding}`}
      >
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size='lg'
              className='h-9 group-data-[collapsible=icon]:justify-center hover:bg-transparent hover:text-inherit active:bg-transparent active:text-inherit'
              render={<Link to='/overview' aria-label='Codex Proxy 控制台' />}
            >
              <CodexProxyLogo compact className='size-7! shrink-0' />
              <div className='grid flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden'>
                <span className='truncate text-[13px] font-semibold tracking-tight text-foreground'>
                  Codex Proxy
                </span>
                <span className='font-mono-tabular truncate text-[10px] text-muted-foreground'>
                  本地转发控制台
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className='overflow-x-hidden py-2'>
        <SidebarGroup className={railPadding}>
          <SidebarGroupLabel className='px-2 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase group-data-[collapsible=icon]:pointer-events-none'>
            监控与治理
          </SidebarGroupLabel>
          <SidebarMenu className='mt-1 gap-1'>
            {APP_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.to || pathname.startsWith(`${item.to}/`);
              return (
                <SidebarMenuItem key={item.to}>
                  <SidebarMenuButton
                    tooltip={item.title}
                    isActive={isActive}
                    className={itemClass}
                    render={<Link to={item.to} />}
                  >
                    <Icon />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                  {item.to === '/clients' && discoveredCount > 0 && (
                    <SidebarMenuBadge className='font-mono-tabular rounded bg-[var(--scraps-badge-promotion-bg)] px-1.5 text-[10px] font-semibold text-promotion-strong'>
                      {discoveredCount}
                    </SidebarMenuBadge>
                  )}
                  {item.to === '/overview' && hasConfigWarning && (
                    <SidebarMenuBadge>
                      <StatusDot tone='warning' pulse />
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className='gap-1.5 border-t border-sidebar-border/80 p-2 group-data-[collapsible=icon]:p-1.5'>
        <div className='flex items-center gap-2 rounded-md border border-border/80 bg-background/70 px-2.5 py-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0'>
          <StatusDot tone={proxyDotTone} pulse={Boolean(proxy?.running)} />
          <div className='min-w-0 flex-1 group-data-[collapsible=icon]:hidden'>
            <div className='flex items-center justify-between gap-1 text-[11px] font-medium text-foreground'>
              <span className='truncate'>
                {proxy?.running
                  ? '代理运行中'
                  : proxy?.state === 'error'
                    ? '端口异常'
                    : '代理已停止'}
              </span>
              <span className='shrink-0 text-[10px] text-muted-foreground'>
                {codex?.state === 'TakenOver'
                  ? '已接管'
                  : codex?.state === 'ExternalModified'
                    ? '冲突'
                    : codex?.state === 'Ready'
                      ? '就绪'
                      : '未配置'}
              </span>
            </div>
            <div className='font-mono-tabular truncate text-[10px] text-muted-foreground'>
              {proxy ? `${proxy.host}:${proxy.port}` : '127.0.0.1:8787'}
            </div>
          </div>
        </div>

        {updateBanner && (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type='button'
                  aria-label={updateBanner.tooltip}
                  onClick={openUpdatesSection}
                />
              }
              className={cn(
                'relative flex w-full cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-md border px-2.5 py-1.5 text-left text-[11px] text-foreground transition-colors group-data-[collapsible=icon]:h-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0',
                updateBanner.surfaceClass
              )}
            >
              <div className='flex min-w-0 items-center gap-1.5'>
                <StatusDot tone={updateBanner.tone} pulse={updateBanner.pulse} />
                <span className='truncate font-medium text-foreground group-data-[collapsible=icon]:hidden'>
                  {updateBanner.label}
                </span>
              </div>

              <span
                className={cn(
                  'shrink-0 group-data-[collapsible=icon]:hidden',
                  updateBanner.badgeClass
                )}
              >
                {updateBanner.badge}
              </span>

              {typeof updateBanner.progressPercent === 'number' && (
                <span
                  aria-hidden='true'
                  className='pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-primary/15 group-data-[collapsible=icon]:hidden'
                >
                  <span
                    className='block h-full bg-primary transition-[width] duration-200'
                    style={{ width: `${updateBanner.progressPercent}%` }}
                  />
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent
              side='right'
              align='center'
              hidden={sidebarState !== 'collapsed' || isMobile}
            >
              {updateBanner.tooltip}
            </TooltipContent>
          </Tooltip>
        )}
      </SidebarFooter>
      <SidebarRail className='hover:after:bg-transparent' />
    </Sidebar>
  );
}
