import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import {
  IconArrowRight,
  IconCopy,
  IconFileCode,
  IconFolderOpen,
  IconHistory,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlugConnected,
  IconRefresh,
  IconRestore,
  IconSettings,
  IconShieldCheck,
  IconSparkles
} from '@tabler/icons-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis
} from 'recharts';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  ActionBadge,
  ConfigStateBadge,
  MethodBadge,
  SentryAlertBanner,
  SentryBadge,
  StatusCodeBadge,
  StatusDot
} from '@/components/sentry/status-primitives';
import {
  desktopQueryKeys,
  useCodexConfigStatus,
  useDiscoveredClients,
  useLogsQuery,
  useProfiles,
  useProxyStatus
} from '@/lib/desktop-queries';

export const Route = createFileRoute('/overview')({
  component: OverviewPage
});

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '尚未捕获';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function OverviewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: proxy } = useProxyStatus();
  const { data: codex } = useCodexConfigStatus();
  const { data: profiles = [] } = useProfiles();
  const { data: discovered = [] } = useDiscoveredClients();
  const { data: recentLogs } = useLogsQuery({ limit: 8, offset: 0 });

  const toggleProxyMutation = useMutation({
    mutationFn: () => (proxy?.running ? window.desktop.proxy.stop() : window.desktop.proxy.start()),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.proxyStatus, next);
      if (next.state === 'error' && next.errorMessage) {
        toast.error(next.errorMessage);
      } else if (next.state === 'waiting_config') {
        toast.warning('未检测到有效的 config.toml 目标 base_url，请先在 Codex 中完成配置');
      } else {
        toast.success(next.running ? `代理服务已启动：${next.listenUrl}` : '代理服务已停止');
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '操作失败')
  });

  const testConnectivityMutation = useMutation({
    mutationFn: () => window.desktop.proxy.testConnectivity(),
    onSuccess: (check) => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      if (check.ok) {
        toast.success(check.message);
      } else {
        toast.error(check.message);
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '连通性测试失败')
  });

  const takeoverMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.takeover(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexBackups });
      toast.success('已备份原始配置并接管 base_url');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '启用接管失败')
  });

  const restoreMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.restore(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      toast.success('已无损还原 config.toml 原始 base_url');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '还原失败')
  });

  const resolveConflictMutation = useMutation({
    mutationFn: (resolution: 'keep_external' | 'force_restore' | 'retake_over') =>
      window.desktop.codexConfig.resolveConflict({ resolution }),
    onSuccess: (next, resolution) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexBackups });
      if (resolution === 'retake_over') {
        toast.success('已按新的 Codex 配置重新接管并更新代理目标');
      } else if (resolution === 'force_restore') {
        toast.success('已按备份记录无损还原原始 base_url');
      } else {
        toast.success('已保留外部修改并解除接管状态');
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '处理冲突失败')
  });

  const syncPortMutation = useMutation({
    mutationFn: () => window.desktop.proxy.syncPortToCodex(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      toast.success('已同步最新代理端口到 config.toml');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '同步端口失败')
  });

  const refreshConfigMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.inspect(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      toast.success('已重新检测 config.toml 状态');
    }
  });

  const stats = proxy?.stats;
  const totalToday = stats?.todayTotal ?? 0;
  const successRate =
    totalToday > 0 ? `${Math.round(((stats?.todaySuccess ?? 0) / totalToday) * 100)}%` : '—';

  const isTakenOverStopped = !proxy?.running && codex?.state === 'TakenOver';
  const lastCheck = proxy?.lastConnectivityCheck ?? null;

  const copyListenUrl = () => {
    const url = proxy?.listenUrl ?? 'http://127.0.0.1:8787';
    void navigator.clipboard.writeText(url).then(() => toast.success(`已复制 ${url}`));
  };

  return (
    <div className='flex-1 overflow-y-auto p-4 md:p-5'>
      <div className='mx-auto flex max-w-[1440px] flex-col gap-4'>
        {/* Conditional Top Abnormal Banners */}
        {isTakenOverStopped && (
          <SentryAlertBanner
            tone='warning'
            title='代理服务已停止，但 Codex 配置仍指向本地代理'
            description='当前 ~/.codex/config.toml 仍处于已接管状态，此时 IDE 或 Codex 客户端发出的请求将会失败。'
            actions={
              <>
                <Button
                  size='sm'
                  onClick={() => toggleProxyMutation.mutate()}
                  disabled={toggleProxyMutation.isPending}
                >
                  <IconPlayerPlay className='size-3.5' />
                  立即启动代理
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => restoreMutation.mutate()}
                  disabled={restoreMutation.isPending}
                >
                  <IconRestore className='size-3.5' />
                  还原配置
                </Button>
              </>
            }
          />
        )}

        {codex?.state === 'ExternalModified' && (
          <SentryAlertBanner
            tone='danger'
            title='检测到你在外部修改了 config.toml（已阻止静默覆盖）'
            description={
              <div className='mt-0.5 space-y-0.5'>
                <div>{codex.externalDiff?.reason}</div>
                <div className='font-mono-tabular text-[11px]'>
                  接管期望：{codex.externalDiff?.expectedBaseUrl ?? '无'} → 当前文件：
                  {codex.externalDiff?.actualBaseUrl ?? '缺失'}
                </div>
              </div>
            }
            actions={
              <div className='flex flex-wrap items-center gap-1.5'>
                <Button
                  size='xs'
                  onClick={() => resolveConflictMutation.mutate('retake_over')}
                  disabled={resolveConflictMutation.isPending}
                >
                  按新配置重新接管
                </Button>
                <Button
                  size='xs'
                  variant='outline'
                  onClick={() => resolveConflictMutation.mutate('keep_external')}
                  disabled={resolveConflictMutation.isPending}
                >
                  保持外部修改并解除接管
                </Button>
                {codex.originalBaseUrl && (
                  <Button
                    size='xs'
                    variant='destructive-soft'
                    onClick={() => resolveConflictMutation.mutate('force_restore')}
                    disabled={resolveConflictMutation.isPending}
                  >
                    仅还原原始 base_url
                  </Button>
                )}
              </div>
            }
          />
        )}

        {proxy?.state === 'error' && proxy.errorMessage && (
          <SentryAlertBanner
            tone='danger'
            title='本地代理监听失败'
            description={proxy.errorMessage}
            actions={
              <Button size='sm' variant='outline' render={<Link to='/settings' />}>
                <IconSettings className='size-3.5' />
                修改监听端口
              </Button>
            }
          />
        )}

        {proxy?.pendingPortSync && codex?.state === 'TakenOver' && (
          <SentryAlertBanner
            tone='info'
            title='监听地址已变更，尚未同步到已接管的 config.toml'
            description={`当前代理监听在 ${proxy.listenUrl}，但 config.toml 仍指向 ${codex.currentBaseUrl}。`}
            actions={
              <Button
                size='sm'
                onClick={() => syncPortMutation.mutate()}
                disabled={syncPortMutation.isPending}
              >
                一键同步新端口
              </Button>
            }
          />
        )}

        {/* Sentry-style Traffic Histogram + KPI Strip */}
        <section className='rounded-lg border border-border bg-card'>
          <div className='flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5'>
            <div className='flex items-center gap-2'>
              <span className='text-xs font-semibold text-foreground'>近 2 小时转发流量分布</span>
              <span className='text-[11px] text-muted-foreground'>按 5 分钟分桶统计</span>
            </div>
            <div className='flex items-center gap-3 text-[11px] text-muted-foreground'>
              <span className='flex items-center gap-1'>
                <span className='size-2 rounded-xs bg-success-vibrant' /> 2xx 正常
              </span>
              <span className='flex items-center gap-1'>
                <span className='size-2 rounded-xs bg-warning' /> 4xx 拦截/鉴权
              </span>
              <span className='flex items-center gap-1'>
                <span className='size-2 rounded-xs bg-danger-vibrant' /> 5xx / 网络异常
              </span>
              <Button
                variant='ghost'
                size='xs'
                render={<Link to='/logs' />}
                className='text-info'
              >
                查看完整日志
                <IconArrowRight className='size-3' />
              </Button>
            </div>
          </div>

          <div className='h-28 w-full px-3 pt-2'>
            <ResponsiveContainer width='100%' height='100%'>
              <BarChart
                data={recentLogs?.buckets ?? []}
                margin={{ top: 4, right: 8, left: 8, bottom: 0 }}
                onClick={() => void navigate({ to: '/logs' })}
              >
                <CartesianGrid
                  strokeDasharray='2 2'
                  vertical={false}
                  stroke='var(--border)'
                  opacity={0.6}
                />
                <XAxis
                  dataKey='label'
                  tickLine={false}
                  axisLine={false}
                  interval={3}
                  tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                />
                <RechartsTooltip
                  cursor={{ fill: 'var(--accent)', opacity: 0.45 }}
                  contentStyle={{
                    backgroundColor: 'var(--popover)',
                    borderColor: 'var(--border)',
                    borderRadius: '6px',
                    fontSize: '12px',
                    color: 'var(--popover-foreground)'
                  }}
                />
                <Bar dataKey='ok' name='2xx 正常' stackId='a' fill='var(--success-vibrant)' />
                <Bar dataKey='clientErr' name='4xx 异常' stackId='a' fill='var(--warning)' />
                <Bar
                  dataKey='serverErr'
                  name='5xx / 错误'
                  stackId='a'
                  fill='var(--danger-vibrant)'
                  radius={[2, 2, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* 4 Clickable KPI Metric Cells */}
          <div className='grid grid-cols-2 border-t border-border md:grid-cols-4'>
            <button
              type='button'
              onClick={() => void navigate({ to: '/logs' })}
              className='flex flex-col items-start gap-0.5 border-r border-b border-border px-4 py-3 text-left transition-colors hover:bg-accent/50 md:border-b-0'
            >
              <span className='text-[11px] font-medium text-muted-foreground'>今日请求总数</span>
              <div className='flex items-baseline gap-2'>
                <span className='font-mono-tabular text-xl font-bold text-foreground'>
                  {totalToday}
                </span>
                <span className='font-mono-tabular text-[11px] text-muted-foreground'>
                  本次 {stats?.sessionTotal ?? 0}
                </span>
              </div>
            </button>

            <button
              type='button'
              onClick={() => void navigate({ to: '/logs', search: { action: 'rewritten' } })}
              className='flex flex-col items-start gap-0.5 border-b border-border px-4 py-3 text-left transition-colors hover:bg-accent/50 md:border-r md:border-b-0'
            >
              <span className='text-[11px] font-medium text-muted-foreground'>已伪装改写</span>
              <div className='flex items-baseline gap-2'>
                <span className='font-mono-tabular text-xl font-bold text-info'>
                  {stats?.todayRewritten ?? 0}
                </span>
                <span className='font-mono-tabular text-[11px] text-muted-foreground'>
                  本次 {stats?.sessionRewritten ?? 0}
                </span>
              </div>
            </button>

            <button
              type='button'
              onClick={() => void navigate({ to: '/logs', search: { statusGroup: '2xx' } })}
              className='flex flex-col items-start gap-0.5 border-r border-border px-4 py-3 text-left transition-colors hover:bg-accent/50'
            >
              <span className='text-[11px] font-medium text-muted-foreground'>2xx 成功率</span>
              <div className='flex items-baseline gap-2'>
                <span className='font-mono-tabular text-xl font-bold text-success-content'>
                  {successRate}
                </span>
                <span className='font-mono-tabular text-[11px] text-muted-foreground'>
                  成功 {stats?.todaySuccess ?? 0}
                </span>
              </div>
            </button>

            <button
              type='button'
              onClick={() => void navigate({ to: '/logs', search: { statusGroup: 'error' } })}
              className='flex flex-col items-start gap-0.5 px-4 py-3 text-left transition-colors hover:bg-accent/50'
            >
              <span className='text-[11px] font-medium text-muted-foreground'>
                近期异常 (4xx / 5xx)
              </span>
              <div className='flex items-baseline gap-2'>
                <span
                  className={`font-mono-tabular text-xl font-bold ${
                    (stats?.todayError ?? 0) > 0 ? 'text-danger-content' : 'text-foreground'
                  }`}
                >
                  {stats?.todayError ?? 0}
                </span>
                <span className='font-mono-tabular text-[11px] text-muted-foreground'>
                  本次 {stats?.sessionError ?? 0}
                </span>
              </div>
            </button>
          </div>
        </section>

        {/* 3 Core Control Cards */}
        <section className='grid grid-cols-1 gap-4 lg:grid-cols-3'>
          {/* Card 1: Proxy Server + Read-Only Target + Connectivity Test */}
          <div className='flex flex-col justify-between rounded-lg border border-border bg-card p-4'>
            <div className='space-y-3'>
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <StatusDot
                    tone={
                      proxy?.state === 'error'
                        ? 'danger'
                        : proxy?.running
                          ? 'success'
                          : 'neutral'
                    }
                    pulse={Boolean(proxy?.running)}
                  />
                  <h2 className='text-sm font-semibold text-foreground'>本地代理服务</h2>
                </div>
                <SentryBadge
                  tone={
                    proxy?.running
                      ? 'success'
                      : proxy?.state === 'error'
                        ? 'danger'
                        : 'neutral'
                  }
                >
                  {proxy?.running
                    ? '运行中'
                    : proxy?.state === 'waiting_config'
                      ? '等待 Codex 配置'
                      : proxy?.state === 'error'
                        ? '监听错误'
                        : '已停止'}
                </SentryBadge>
              </div>

              <div className='space-y-2 rounded-md border border-border bg-background/70 p-2.5 text-xs'>
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-[11px] text-muted-foreground'>本地监听</span>
                  <div className='flex items-center gap-1'>
                    <button
                      type='button'
                      onClick={copyListenUrl}
                      className='inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-tabular text-xs font-medium text-foreground hover:bg-accent'
                      title='点击复制监听地址'
                    >
                      {proxy?.listenUrl ?? 'http://127.0.0.1:8787'}
                      <IconCopy className='size-3 text-muted-foreground' />
                    </button>
                    <Button
                      size='icon-xs'
                      variant='ghost'
                      render={<Link to='/settings' />}
                      title='修改监听 Host/Port'
                    >
                      <IconSettings className='size-3' />
                    </Button>
                  </div>
                </div>

                <div className='flex items-center justify-between gap-2 border-t border-border/60 pt-2'>
                  <span className='shrink-0 text-[11px] text-muted-foreground'>转发目标</span>
                  {proxy?.targetBaseUrl ? (
                    <span
                      className='truncate font-mono-tabular text-[11px] font-medium text-foreground'
                      title={proxy.targetBaseUrl}
                    >
                      {proxy.targetBaseUrl}
                    </span>
                  ) : (
                    <span className='text-[11px] text-warning-content'>未检测到有效 base_url</span>
                  )}
                </div>

                {lastCheck && (
                  <div className='flex items-center justify-between gap-2 border-t border-border/60 pt-2'>
                    <span className='text-[11px] text-muted-foreground'>连通性探测</span>
                    <div className='flex items-center gap-1.5'>
                      <SentryBadge
                        tone={
                          lastCheck.ok
                            ? lastCheck.statusCode === 401 || lastCheck.statusCode === 403
                              ? 'warning'
                              : 'success'
                            : 'danger'
                        }
                      >
                        {lastCheck.statusCode ? `HTTP ${lastCheck.statusCode}` : lastCheck.ok ? '可达' : '失败'}
                      </SentryBadge>
                      {lastCheck.latencyMs !== null && (
                        <span className='font-mono-tabular text-[11px] text-muted-foreground'>
                          {lastCheck.latencyMs} ms
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <p className='text-[11px] text-muted-foreground'>
                转发目标自动读取自 ~/.codex/config.toml，请直接在 Codex 或外部工具中管理中转站。
              </p>
            </div>

            <div className='mt-3 flex items-center gap-2'>
              <Button
                className='flex-1'
                variant={proxy?.running ? 'outline' : 'default'}
                disabled={toggleProxyMutation.isPending}
                onClick={() => toggleProxyMutation.mutate()}
              >
                {proxy?.running ? (
                  <>
                    <IconPlayerStop className='size-4' />
                    停止代理
                  </>
                ) : (
                  <>
                    <IconPlayerPlay className='size-4' />
                    启动代理
                  </>
                )}
              </Button>
              <Button
                variant='outline'
                disabled={!proxy?.targetBaseUrl || testConnectivityMutation.isPending}
                onClick={() => testConnectivityMutation.mutate()}
                title='测试当前转发目标 base_url 连通性'
              >
                <IconPlugConnected className='size-4' />
                {testConnectivityMutation.isPending ? '探测中...' : '测连通性'}
              </Button>
            </div>
          </div>

          {/* Card 2: Codex Config base_url Takeover */}
          <div className='flex flex-col justify-between rounded-lg border border-border bg-card p-4'>
            <div className='space-y-3'>
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <IconFileCode className='size-4 text-primary' />
                  <h2 className='text-sm font-semibold text-foreground'>Codex base_url 接管</h2>
                </div>
                {codex && <ConfigStateBadge state={codex.state} />}
              </div>

              <div className='space-y-1.5 rounded-md border border-border bg-background/70 p-2.5 text-xs'>
                {codex?.state === 'Unconfigured' ? (
                  <div className='space-y-1.5'>
                    <div className='font-medium text-warning-content'>
                      {codex.missingReason ?? '未检测到有效的 Codex 配置'}
                    </div>
                    <p className='text-[11px] leading-relaxed text-muted-foreground'>
                      Codex Proxy 不会自动初始化 Codex 配置，请先在 Codex 中完成模型服务商与 base_url 配置后再刷新检测。
                    </p>
                  </div>
                ) : (
                  <>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-[11px] text-muted-foreground'>当前 Provider</span>
                      <span className='font-mono-tabular font-medium text-foreground'>
                        {codex?.activeProvider ?? '—'}
                      </span>
                    </div>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='shrink-0 text-[11px] text-muted-foreground'>
                        {codex?.state === 'TakenOver' ? '原始 base_url' : '当前 base_url'}
                      </span>
                      <span
                        className='truncate font-mono-tabular text-[11px] text-foreground'
                        title={codex?.originalBaseUrl ?? codex?.currentBaseUrl ?? ''}
                      >
                        {codex?.state === 'TakenOver'
                          ? codex.originalBaseUrl
                          : codex?.currentBaseUrl ?? '—'}
                      </span>
                    </div>
                    {codex?.state === 'TakenOver' && (
                      <div className='flex items-center justify-between gap-2'>
                        <span className='shrink-0 text-[11px] text-muted-foreground'>接管指向</span>
                        <span className='truncate font-mono-tabular text-[11px] text-success-content'>
                          {codex.currentBaseUrl}
                        </span>
                      </div>
                    )}
                    {codex?.state === 'ExternalModified' && codex.externalDiff && (
                      <div className='border-t border-border/60 pt-1.5 text-[11px] text-danger-content'>
                        {codex.externalDiff.reason}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className='mt-3 flex flex-wrap items-center gap-2'>
              {codex?.state === 'Ready' && (
                <>
                  <Button
                    className='flex-1'
                    onClick={() => takeoverMutation.mutate()}
                    disabled={takeoverMutation.isPending}
                  >
                    <IconShieldCheck className='size-4' />
                    启用接管
                  </Button>
                  <Button
                    variant='outline'
                    render={<Link to='/settings' hash='codex-config' />}
                    title='自定义路径与 base_url 历史备份记录'
                  >
                    <IconHistory className='size-3.5' />
                    路径与快照
                  </Button>
                </>
              )}

              {codex?.state === 'TakenOver' && (
                <>
                  <Button
                    className='flex-1'
                    variant='outline'
                    onClick={() => restoreMutation.mutate()}
                    disabled={restoreMutation.isPending}
                  >
                    <IconRestore className='size-4' />
                    一键还原
                  </Button>
                  <Button
                    variant='outline'
                    render={<Link to='/settings' hash='codex-config' />}
                    title='自定义路径与 base_url 历史备份记录'
                  >
                    <IconHistory className='size-3.5' />
                    路径与快照
                  </Button>
                </>
              )}

              {codex?.state === 'ExternalModified' && (
                <>
                  <Button
                    className='flex-1'
                    size='sm'
                    onClick={() => resolveConflictMutation.mutate('retake_over')}
                    disabled={resolveConflictMutation.isPending}
                  >
                    按新配置重新接管
                  </Button>
                  <Button
                    size='sm'
                    variant='outline'
                    onClick={() => resolveConflictMutation.mutate('keep_external')}
                    disabled={resolveConflictMutation.isPending}
                  >
                    解除接管
                  </Button>
                </>
              )}

              {(!codex || codex.state === 'Unconfigured') && (
                <>
                  <Button
                    className='flex-1'
                    variant='outline'
                    onClick={() => refreshConfigMutation.mutate()}
                    disabled={refreshConfigMutation.isPending}
                  >
                    <IconRefresh className='size-3.5' />
                    重新检测
                  </Button>
                  <Button
                    variant='outline'
                    onClick={() =>
                      void window.desktop.system
                        .openPath({ target: 'codexConfigDir' })
                        .catch((e) => toast.error(e instanceof Error ? e.message : '打开失败'))
                    }
                  >
                    <IconFolderOpen className='size-3.5' />
                    打开目录
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* Card 3: Dual Core Impersonation Profiles Status (Codex App + Codex CLI) */}
          <div className='flex flex-col justify-between rounded-lg border border-border bg-card p-4'>
            <div className='space-y-3'>
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <IconSparkles className='size-4 text-promotion-strong' />
                  <h2 className='text-sm font-semibold text-foreground'>伪装档案学习状态</h2>
                </div>
                <SentryBadge tone='neutral'>{profiles.length} 个核心档案</SentryBadge>
              </div>

              <div className='divide-y divide-border/70 rounded-md border border-border bg-background/70 text-xs'>
                {profiles.map((profile) => {
                  const preview = profile.effectivePreview;
                  const sourceTone =
                    preview?.source === 'override'
                      ? 'promotion'
                      : preview?.source === 'learned'
                        ? 'success'
                        : 'accent';
                  const sourceLabel =
                    preview?.source === 'override'
                      ? '手动覆盖'
                      : preview?.source === 'learned'
                        ? '已自动捕获'
                        : '内置默认';
                  return (
                    <div key={profile.id} className='space-y-1 p-2.5'>
                      <div className='flex items-center justify-between gap-2'>
                        <span className='font-semibold text-foreground'>{profile.name}</span>
                        <SentryBadge tone={sourceTone}>{sourceLabel}</SentryBadge>
                      </div>
                      <div className='flex items-center justify-between gap-2 text-[11px]'>
                        <span className='truncate font-mono-tabular text-foreground'>
                          {preview?.originator ?? profile.defaultOriginator} · v
                          {preview?.version ?? profile.defaultVersion}
                        </span>
                        <span className='shrink-0 font-mono-tabular text-[10px] text-muted-foreground'>
                          {formatDateTime(preview?.capturedAt ?? null)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className='text-[11px] text-muted-foreground'>
                在 Codex App 或终端 Codex CLI 中发送一条消息经过代理，即可自动学习对应客户端最新请求头。
              </p>
            </div>

            <div className='mt-3'>
              <Button
                variant='outline'
                className='w-full'
                render={<Link to='/clients' search={{ tab: 'profiles' }} />}
              >
                管理伪装档案与手动覆盖
                <IconArrowRight className='size-3.5' />
              </Button>
            </div>
          </div>
        </section>

        {/* Discovered Unknown Clients Prompt */}
        {discovered.length > 0 && (
          <SentryAlertBanner
            tone='info'
            title={`发现 ${discovered.length} 个未匹配规则的新客户端指纹`}
            description={`最近出现：${discovered[0].originator || discovered[0].userAgent || '未知标识'}（已命中 ${discovered[0].hitCount} 次）`}
            actions={
              <Button size='sm' render={<Link to='/clients' search={{ tab: 'rules' }} />}>
                去转为代理规则
              </Button>
            }
          />
        )}

        {/* Recent Requests Dense Table */}
        <section className='overflow-hidden rounded-lg border border-border bg-card'>
          <div className='flex items-center justify-between border-b border-border px-4 py-2.5'>
            <div className='flex items-center gap-2'>
              <h2 className='text-xs font-semibold text-foreground'>最近转发请求</h2>
              <SentryBadge tone='neutral'>{recentLogs?.total ?? 0} 条留存</SentryBadge>
            </div>
            <Button variant='ghost' size='xs' render={<Link to='/logs' />} className='text-info'>
              打开请求日志工作台
              <IconArrowRight className='size-3' />
            </Button>
          </div>

          {!recentLogs || recentLogs.items.length === 0 ? (
            <div className='flex flex-col items-center justify-center py-10 text-center'>
              <p className='text-xs font-medium text-foreground'>暂无转发请求记录</p>
              <p className='mt-1 text-[11px] text-muted-foreground'>
                启动代理并接管 config.toml 后，来自 JetBrains IDE、Codex App 或 Codex CLI 的请求会实时出现在这里。
              </p>
            </div>
          ) : (
            <div className='overflow-x-auto'>
              <table className='w-full border-collapse text-left text-xs'>
                <thead>
                  <tr className='border-b border-border bg-secondary/50 text-[11px] font-medium text-muted-foreground'>
                    <th className='px-3 py-2'>时间</th>
                    <th className='px-3 py-2'>方法 / 路径</th>
                    <th className='px-3 py-2'>识别客户端</th>
                    <th className='px-3 py-2'>动作</th>
                    <th className='px-3 py-2'>状态码</th>
                    <th className='px-3 py-2 text-right'>耗时</th>
                  </tr>
                </thead>
                <tbody className='divide-y divide-border/70'>
                  {recentLogs.items.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() =>
                        void navigate({ to: '/logs', search: { selected: item.id } })
                      }
                      className='cursor-pointer transition-colors hover:bg-accent/50'
                    >
                      <td className='px-3 py-2 font-mono-tabular whitespace-nowrap text-muted-foreground'>
                        {formatShortTime(item.timestamp)}
                      </td>
                      <td className='max-w-xs px-3 py-2'>
                        <div className='flex items-center gap-1.5'>
                          <MethodBadge method={item.method} />
                          <span className='truncate font-mono-tabular text-foreground'>
                            {item.path}
                          </span>
                          {item.isSse && <SentryBadge tone='promotion'>SSE</SentryBadge>}
                        </div>
                      </td>
                      <td className='px-3 py-2'>
                        <span className='truncate text-foreground'>{item.clientLabel}</span>
                      </td>
                      <td className='px-3 py-2'>
                        <ActionBadge action={item.action} />
                      </td>
                      <td className='px-3 py-2'>
                        <StatusCodeBadge code={item.statusCode} status={item.status} />
                      </td>
                      <td className='px-3 py-2 text-right font-mono-tabular whitespace-nowrap text-muted-foreground'>
                        {item.durationMs !== null ? `${item.durationMs} ms` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
