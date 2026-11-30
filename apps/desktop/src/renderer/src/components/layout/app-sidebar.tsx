import { Link, useLocation } from '@tanstack/react-router';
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
  SidebarRail
} from '@/components/ui/sidebar';
import { StatusDot } from '@/components/sentry/status-primitives';
import { APP_NAV_ITEMS } from '@/config/nav-config';
import { useCodexConfigStatus, useDiscoveredClients, useProxyStatus } from '@/lib/desktop-queries';

const itemClass =
  'h-8 rounded-md text-[13px] text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/70 hover:text-sidebar-foreground data-active:bg-sidebar-accent data-active:font-semibold data-active:text-sidebar-accent-foreground data-active:border data-active:border-primary/25 [&>svg]:size-4 [&>svg]:text-muted-foreground data-active:[&>svg:first-child]:text-primary';

const railPadding = 'group-data-[collapsible=icon]:px-1';

export default function AppSidebar() {
  const { pathname } = useLocation();
  const { data: proxy } = useProxyStatus();
  const { data: codex } = useCodexConfigStatus();
  const { data: discovered } = useDiscoveredClients();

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

  return (
    <Sidebar collapsible='icon' variant='sidebar' className='border-r border-sidebar-border'>
      <SidebarHeader
        className={`h-12 shrink-0 justify-center border-b border-border px-2 py-0 ${railPadding}`}
      >
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size='lg'
              className='h-9 group-data-[collapsible=icon]:justify-center hover:bg-sidebar-accent/60'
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

      <SidebarFooter className='border-t border-sidebar-border/80 p-2 group-data-[collapsible=icon]:p-1.5'>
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
      </SidebarFooter>
      <SidebarRail className='hover:after:bg-transparent' />
    </Sidebar>
  );
}
