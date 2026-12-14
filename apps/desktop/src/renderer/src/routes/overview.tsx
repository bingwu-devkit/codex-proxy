import { logClientLabel } from '@/lib/log-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import {
  IconArrowRight,
  IconCopy,
  IconFileCode,
  IconPlayerPlay,
  IconPlayerStop,
  IconPlugConnected,
  IconSettings,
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
  MethodBadge,
  SentryAlertBanner,
  SentryBadge,
  StatusCodeBadge,
  StatusDot
} from '@/components/sentry/status-primitives';
import {
  desktopQueryKeys,
  useDiscoveredClients,
  useRules,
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
  const { data: profiles = [] } = useProfiles();
  const { data: rules = [] } = useRules();
  const { data: discovered = [] } = useDiscoveredClients();
  const { data: recentLogs } = useLogsQuery({ limit: 8, offset: 0 });

  const toggleProxyMutation = useMutation({
    mutationFn: () => (proxy?.running ? window.desktop.proxy.stop() : window.desktop.proxy.start()),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.proxyStatus, next);
      if (next.state === 'error' && next.errorMessage) {
        toast.error(next.errorMessage);
      } else if (next.state === 'waiting_config') {
        toast.warning('请先设置上游地址');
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

  const health = proxy?.health;
  const stats = proxy?.stats;
  const totalToday = stats?.todayTotal ?? 0;
  const finishedToday = totalToday - (stats?.todayPending ?? 0);
  const successRate =
    finishedToday > 0 ? `${Math.round(((stats?.todaySuccess ?? 0) / finishedToday) * 100)}%` : '—';

  const lastCheck = proxy?.lastConnectivityCheck ?? null;

  const copyListenUrl = () => {
    const url = proxy?.listenUrl ?? 'http://127.0.0.1:8787';
    void navigator.clipboard.writeText(url).then(() => toast.success(`已复制 ${url}`));
  };

  return (
    <div className='flex-1 overflow-y-auto p-4 md:p-5'>
      <div className='mx-auto flex max-w-[1440px] flex-col gap-4'>
        {/* Conditional Top Abnormal Banners */}
        {proxy?.state === 'error' && proxy.errorMessage && (
          <SentryAlertBanner
            tone='danger'
            title='本地代理服务异常'
            description={proxy.errorMessage}
            actions={
              <Button size='sm' variant='outline' render={<Link to='/settings' />}>
                <IconSettings className='size-3.5' />
                修改监听端口
              </Button>
            }
          />
        )}

        {health?.degraded && (
          <SentryAlertBanner
            tone='danger'
            title='日志数据库暂不可用'
            description='代理仍可转发请求。暂时仅保留最近 500 条内存摘要，正在尝试恢复。'
          />
        )}
        {health && (
          <details className='rounded-lg border border-border bg-card px-4 py-2.5 text-xs'>
            <summary className='cursor-pointer font-semibold'>
              运行健康监控
              {(health.dropped > 0 || health.omitted > 0) && (
                <span className='ml-3 text-amber-500'>
                  已丢弃 {health.dropped} 条日志更新，跳过 {health.omitted} 次正文录制
                </span>
              )}
            </summary>
            <dl className='mt-3 grid grid-cols-4 gap-3'>
              {Object.entries({
                代理内存: Math.round(health.rss / 1048576) + ' MiB',
                '活跃请求 / SSE': health.active + ' / ' + health.streams,
                每秒请求: health.rps,
                '事件循环延迟 P95': health.lag + ' ms',
                待写入日志: health.queued,
                丢弃日志更新: health.dropped,
                数据库容量: (health.databaseBytes / 1048576).toFixed(1) + ' MiB',
                进程运行时间:
                  Math.floor(health.uptime / 3600) +
                  ' 时 ' +
                  Math.floor((health.uptime % 3600) / 60) +
                  ' 分'
              }).map(([name, value]) => (
                <div key={name}>
                  <dt className='text-muted-foreground'>{name}</dt>
                  <dd className='font-mono-tabular mt-1'>{value}</dd>
                </div>
              ))}
            </dl>
          </details>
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
              <Button variant='ghost' size='xs' render={<Link to='/logs' />} className='text-info'>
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
                  本次 {stats?.sessionTotal ?? 0} · 进行中 {stats?.todayPending ?? 0}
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
                      proxy?.state === 'error' ? 'danger' : proxy?.running ? 'success' : 'neutral'
                    }
                    pulse={Boolean(proxy?.running)}
                  />
                  <h2 className='text-sm font-semibold text-foreground'>本地代理服务</h2>
                </div>
                <SentryBadge
                  tone={
                    proxy?.running ? 'success' : proxy?.state === 'error' ? 'danger' : 'neutral'
                  }
                >
                  {proxy?.running
                    ? '运行中'
                    : proxy?.state === 'waiting_config'
                      ? '等待设置上游地址'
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
                      className='font-mono-tabular inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-foreground hover:bg-accent'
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
                  <span className='shrink-0 text-[11px] text-muted-foreground'>上游地址</span>
                  {proxy?.targetBaseUrl ? (
                    <span
                      className='font-mono-tabular truncate text-[11px] font-medium text-foreground'
                      title={proxy.targetBaseUrl}
                    >
                      {proxy.targetBaseUrl}
                    </span>
                  ) : (
                    <span className='text-[11px] text-warning-content'>未设置上游地址</span>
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
                        {lastCheck.statusCode
                          ? `HTTP ${lastCheck.statusCode}`
                          : lastCheck.ok
                            ? '可达'
                            : '失败'}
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
                请手动将客户端的 base_url 改为本地代理地址。
              </p>
            </div>

            <div className='mt-3 flex items-center gap-2'>
              <Button
                className='flex-1'
                variant={proxy?.running ? 'outline' : 'default'}
                disabled={!proxy?.targetBaseUrl || toggleProxyMutation.isPending}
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

          <div className='flex flex-col justify-between rounded-lg border border-border bg-card p-4'>
            <div className='space-y-3'>
              <h2 className='flex items-center gap-2 text-sm font-semibold'>
                <IconFileCode className='size-4 text-primary' />
                手动配置客户端
              </h2>
              <ol className='list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground'>
                <li>在设置中填写服务商原来的上游地址。</li>
                <li>启动代理，复制本地代理地址。</li>
                <li>
                  在客户端配置文件中，将当前服务商的 <code>base_url</code> 换成本地代理地址。
                </li>
                <li>停用代理前，将地址换回原值。</li>
              </ol>
            </div>
            <Button
              className='mt-3'
              variant={proxy?.targetBaseUrl ? 'outline' : 'default'}
              render={<Link to='/settings' />}
            >
              设置上游地址
            </Button>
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
                        <span className='font-mono-tabular truncate text-foreground'>
                          {preview?.originator ?? profile.defaultOriginator} · v
                          {preview?.version ?? profile.defaultVersion}
                        </span>
                        <span className='font-mono-tabular shrink-0 text-[10px] text-muted-foreground'>
                          {formatDateTime(preview?.capturedAt ?? null)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className='text-[11px] text-muted-foreground'>
                在 Codex App 或终端 Codex CLI
                中发送一条消息经过代理，即可自动学习对应客户端最新请求头。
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
                启动代理并配置客户端后，来自 JetBrains IDE、Codex App 或 Codex CLI
                的请求会实时出现在这里。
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
                      onClick={() => void navigate({ to: '/logs', search: { selected: item.id } })}
                      className='cursor-pointer transition-colors hover:bg-accent/50'
                    >
                      <td className='font-mono-tabular px-3 py-2 whitespace-nowrap text-muted-foreground'>
                        {formatShortTime(item.timestamp)}
                      </td>
                      <td className='max-w-xs px-3 py-2'>
                        <div className='flex items-center gap-1.5'>
                          <MethodBadge method={item.method} />
                          <span className='font-mono-tabular truncate text-foreground'>
                            {item.path}
                          </span>
                          {item.isSse && <SentryBadge tone='promotion'>SSE</SentryBadge>}
                        </div>
                      </td>
                      <td className='px-3 py-2'>
                        <span className='truncate text-foreground'>
                          {logClientLabel(item, rules)}
                        </span>
                      </td>
                      <td className='px-3 py-2'>
                        <ActionBadge action={item.action} />
                      </td>
                      <td className='px-3 py-2'>
                        <StatusCodeBadge code={item.statusCode} status={item.status} />
                      </td>
                      <td className='font-mono-tabular px-3 py-2 text-right whitespace-nowrap text-muted-foreground'>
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
