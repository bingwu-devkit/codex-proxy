import { currentRuleForUnknown, logClientLabel } from '@/lib/log-client';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import {
  IconCopy,
  IconDownload,
  IconPlayerPause,
  IconPlayerPlay,
  IconSearch,
  IconShieldPlus,
  IconTrash,
  IconX
} from '@tabler/icons-react';
import type {
  LogAction,
  LogEntryDetail,
  LogQueryInput,
  LogStatusGroup
} from '@codex-proxy/contracts/logs';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ActionBadge,
  MethodBadge,
  SentryBadge,
  StatusCodeBadge
} from '@/components/sentry/status-primitives';
import {
  desktopQueryKeys,
  useAppSettings,
  useLogDetail,
  useLogsQuery,
  useRules
} from '@/lib/desktop-queries';

interface LogsSearch {
  selected?: string;
  action?: LogAction | 'all';
  statusGroup?: LogStatusGroup;
  ruleId?: string;
  search?: string;
}

export const Route = createFileRoute('/logs')({
  validateSearch: (search: Record<string, unknown>): LogsSearch => ({
    selected: typeof search.selected === 'string' ? search.selected : undefined,
    action:
      search.action === 'rewritten' ||
      search.action === 'passthrough' ||
      search.action === 'blocked'
        ? search.action
        : 'all',
    statusGroup:
      search.statusGroup === '2xx' ||
      search.statusGroup === '4xx' ||
      search.statusGroup === '5xx' ||
      search.statusGroup === 'error'
        ? search.statusGroup
        : 'all',
    ruleId: typeof search.ruleId === 'string' ? search.ruleId : 'all',
    search: typeof search.search === 'string' ? search.search : ''
  }),
  component: LogsPage
});

function formatMsTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--.---';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function tryPrettyJson(raw: string | null): string {
  if (!raw) return '';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function LogInspectorPane({
  detail,
  onClose,
  onEnableBodyRecording,
  onCreateRuleFromLog
}: {
  detail: LogEntryDetail;
  onClose: () => void;
  onEnableBodyRecording: () => void;
  onCreateRuleFromLog: () => void;
}) {
  const { data: rules = [] } = useRules();
  const currentRule = currentRuleForUnknown(detail, rules);
  const [onlyChangedHeaders, setOnlyChangedHeaders] = useState(true);

  const visibleDiff = useMemo(
    () =>
      onlyChangedHeaders
        ? detail.headerDiff.filter((d) => d.status !== 'unchanged')
        : detail.headerDiff,
    [detail.headerDiff, onlyChangedHeaders]
  );

  const changedCount = useMemo(
    () => detail.headerDiff.filter((d) => d.status !== 'unchanged').length,
    [detail.headerDiff]
  );

  const copyCurl = async () => {
    try {
      const cmd = await window.desktop.logs.buildCurl(detail.id);
      await navigator.clipboard.writeText(cmd);
      toast.success('已复制脱敏 cURL 命令（敏感认证头保持 [REDACTED]）');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '生成 cURL 失败');
    }
  };

  return (
    <div className='flex h-full flex-col bg-card'>
      {/* Band 1 (h-9 = 36px): aligned with left summary strip */}
      <div className='flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border bg-secondary/40 px-3'>
        <div className='flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden'>
          <MethodBadge method={detail.method} />
          <StatusCodeBadge code={detail.statusCode} status={detail.status} />
          <span
            className='font-mono-tabular truncate text-xs font-semibold text-foreground'
            title={detail.path}
          >
            {detail.path}
          </span>
          <ActionBadge action={detail.action} />
          {detail.isSse && (
            <SentryBadge tone='promotion' className='shrink-0 px-1 py-0 text-[10px]'>
              SSE
            </SentryBadge>
          )}
        </div>

        <div className='flex shrink-0 items-center gap-1'>
          <Button
            size='xs'
            variant='outline'
            className='h-6 px-2 text-[11px]'
            onClick={() => void copyCurl()}
            title='复制脱敏 cURL 命令'
          >
            <IconCopy className='size-3' />
            cURL
          </Button>
          {detail.isUnknownClient && !currentRule && (
            <Button size='xs' className='h-6 px-2 text-[11px]' onClick={onCreateRuleFromLog}>
              <IconShieldPlus className='size-3' />
              建规则
            </Button>
          )}
          <Button
            size='icon-xs'
            variant='ghost'
            className='size-6'
            onClick={onClose}
            aria-label='关闭详情'
          >
            <IconX className='size-3.5' />
          </Button>
        </div>
      </div>

      {/* Band 2 (h-9 = 36px): aligned with left table header */}
      <Tabs defaultValue='overview' className='flex min-h-0 flex-1 flex-col gap-0'>
        <div className='flex h-9 shrink-0 items-center border-b border-border bg-card px-3'>
          <TabsList variant='line' className='h-full gap-1 p-0'>
            <TabsTrigger
              value='overview'
              className='h-full rounded-none px-2.5 text-xs after:bottom-0! after:bg-primary!'
            >
              概览
            </TabsTrigger>
            <TabsTrigger
              value='headers'
              className='h-full gap-1 rounded-none px-2.5 text-xs after:bottom-0! after:bg-primary!'
            >
              Header Diff
              {changedCount > 0 && (
                <SentryBadge tone='accent' className='px-1 py-0 text-[10px]'>
                  {changedCount}
                </SentryBadge>
              )}
            </TabsTrigger>
            <TabsTrigger
              value='body'
              className='h-full rounded-none px-2.5 text-xs after:bottom-0! after:bg-primary!'
            >
              请求 / 响应 Body
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Overview */}
        <TabsContent value='overview' className='flex-1 overflow-y-auto p-3.5 text-xs'>
          <div className='space-y-3'>
            <dl className='grid grid-cols-1 gap-2 rounded-md border border-border bg-background/70 p-3'>
              <div className='flex flex-col gap-0.5'>
                <dt className='text-[11px] text-muted-foreground'>目标上游完整 URL</dt>
                <dd className='font-mono-tabular break-all text-foreground'>
                  {detail.upstreamUrl}
                </dd>
              </div>
              <div className='grid grid-cols-2 gap-2 border-t border-border/60 pt-2'>
                <div>
                  <dt className='text-[11px] text-muted-foreground'>命中规则 / 伪装档案</dt>
                  <dd className='mt-0.5 font-medium text-foreground'>
                    {currentRule
                      ? `当时未命中，当前匹配 ${currentRule.name}`
                      : (detail.ruleName ?? '未命中规则')}
                    {detail.targetProfileName ? ` → ${detail.targetProfileName}` : ''}
                  </dd>
                </div>
                <div className='min-w-0'>
                  <dt className='text-[11px] text-muted-foreground'>上游 request_id</dt>
                  <dd className='font-mono-tabular mt-0.5 break-all text-foreground'>
                    {detail.requestId ?? '—'}
                  </dd>
                </div>
              </div>
              <div className='grid grid-cols-3 gap-2 border-t border-border/60 pt-2'>
                <div>
                  <dt className='text-[11px] text-muted-foreground'>请求时间</dt>
                  <dd className='font-mono-tabular mt-0.5 text-foreground'>
                    {formatMsTime(detail.timestamp)}
                  </dd>
                </div>
                <div>
                  <dt className='text-[11px] text-muted-foreground'>首包耗时 (TTFB)</dt>
                  <dd className='font-mono-tabular mt-0.5 text-foreground'>
                    {detail.ttfbMs !== null ? `${detail.ttfbMs} ms` : '—'}
                  </dd>
                </div>
                <div>
                  <dt className='text-[11px] text-muted-foreground'>总耗时</dt>
                  <dd className='font-mono-tabular mt-0.5 text-foreground'>
                    {detail.durationMs !== null ? `${detail.durationMs} ms` : '—'}
                  </dd>
                </div>
              </div>

              {(detail.modelBefore || detail.modelAfter) && (
                <div className='border-t border-border/60 pt-2'>
                  <dt className='text-[11px] text-muted-foreground'>模型字段</dt>
                  <dd className='font-mono-tabular mt-0.5 text-foreground'>
                    {detail.modelBefore &&
                    detail.modelAfter &&
                    detail.modelBefore !== detail.modelAfter ? (
                      <span className='inline-flex items-center gap-1.5'>
                        <span className='text-muted-foreground line-through'>
                          {detail.modelBefore}
                        </span>
                        <span>→</span>
                        <SentryBadge tone='promotion'>{detail.modelAfter}</SentryBadge>
                      </span>
                    ) : (
                      (detail.modelAfter ?? detail.modelBefore)
                    )}
                  </dd>
                </div>
              )}

              <div className='border-t border-border/60 pt-2'>
                <dt className='text-[11px] text-muted-foreground'>原始 originator</dt>
                <dd className='font-mono-tabular mt-0.5 text-foreground'>
                  {detail.originator || '（空）'}
                </dd>
              </div>
              <div className='border-t border-border/60 pt-2'>
                <dt className='text-[11px] text-muted-foreground'>原始 User-Agent</dt>
                <dd className='font-mono-tabular mt-0.5 break-all text-foreground'>
                  {detail.userAgent || '（空）'}
                </dd>
              </div>
            </dl>

            {detail.errorMessage && (
              <div className='rounded-md border border-destructive/40 bg-[var(--scraps-alert-danger-bg)] p-3 text-danger-content'>
                <div className='font-semibold'>
                  {detail.status === 'completed' && detail.action !== 'blocked'
                    ? '转发提示'
                    : '错误信息'}
                </div>
                <div className='font-mono-tabular mt-1 text-[11px]'>{detail.errorMessage}</div>
              </div>
            )}
          </div>
        </TabsContent>

        {/* Tab 2: Line-level Header Diff + Upstream Response Headers */}
        <TabsContent value='headers' className='flex-1 overflow-y-auto p-3.5 text-xs'>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <div className='flex items-center justify-between'>
                <span className='font-semibold text-foreground'>
                  请求头变更对比（入站 → 实际转发）
                </span>
                <div className='flex items-center gap-1.5'>
                  <Button
                    size='xs'
                    variant={onlyChangedHeaders ? 'default' : 'outline'}
                    onClick={() => setOnlyChangedHeaders(true)}
                  >
                    仅看变更 ({changedCount})
                  </Button>
                  <Button
                    size='xs'
                    variant={!onlyChangedHeaders ? 'default' : 'outline'}
                    onClick={() => setOnlyChangedHeaders(false)}
                  >
                    全部 ({detail.headerDiff.length})
                  </Button>
                </div>
              </div>

              {visibleDiff.length === 0 ? (
                <div className='rounded-md border border-border bg-background/70 p-4 text-center text-[11px] text-muted-foreground'>
                  此请求未发生请求头修改，点击「全部」可查看所有脱敏后的请求头。
                </div>
              ) : (
                <div className='font-mono-tabular divide-y divide-border/70 rounded-md border border-border bg-background/70 text-[11px]'>
                  {visibleDiff.map((row) => (
                    <div key={row.name} className='space-y-1 px-3 py-2'>
                      <div className='flex items-center justify-between gap-2'>
                        <span className='font-semibold text-foreground'>{row.name}</span>
                        {row.status === 'modified' && (
                          <SentryBadge tone='accent'>Modified</SentryBadge>
                        )}
                        {row.status === 'added' && <SentryBadge tone='success'>Added</SentryBadge>}
                        {row.status === 'removed' && (
                          <SentryBadge tone='danger'>Removed</SentryBadge>
                        )}
                        {row.status === 'unchanged' && (
                          <SentryBadge tone='neutral'>Unchanged</SentryBadge>
                        )}
                      </div>
                      {row.status === 'modified' && (
                        <div className='space-y-0.5 pl-1 break-all'>
                          <div className='rounded bg-[var(--scraps-badge-danger-bg)] px-1.5 py-0.5 text-danger-content line-through'>
                            - {row.before}
                          </div>
                          <div className='rounded bg-[var(--scraps-badge-success-bg)] px-1.5 py-0.5 text-success-content'>
                            + {row.after}
                          </div>
                        </div>
                      )}
                      {row.status === 'added' && (
                        <div className='rounded bg-[var(--scraps-badge-success-bg)] px-1.5 py-0.5 break-all text-success-content'>
                          + {row.after}
                        </div>
                      )}
                      {row.status === 'removed' && (
                        <div className='rounded bg-[var(--scraps-badge-danger-bg)] px-1.5 py-0.5 break-all text-danger-content line-through'>
                          - {row.before}
                        </div>
                      )}
                      {row.status === 'unchanged' && (
                        <div className='break-all text-muted-foreground'>{row.after}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Upstream Response Headers */}
            <div className='space-y-2'>
              <span className='font-semibold text-foreground'>上游返回响应头</span>
              {Object.keys(detail.responseHeaders).length === 0 ? (
                <div className='rounded-md border border-border bg-background/70 p-3 text-[11px] text-muted-foreground'>
                  无响应头记录
                </div>
              ) : (
                <div className='font-mono-tabular divide-y divide-border/60 rounded-md border border-border bg-background/70 text-[11px]'>
                  {Object.entries(detail.responseHeaders).map(([k, v]) => (
                    <div key={k} className='flex gap-2 px-3 py-1.5'>
                      <span className='w-40 shrink-0 font-semibold text-foreground'>{k}</span>
                      <span className='break-all text-muted-foreground'>{v}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </TabsContent>

        {/* Tab 3: Body & SSE */}
        <TabsContent value='body' className='flex-1 overflow-y-auto p-3.5 text-xs'>
          {!detail.bodyRecorded ? (
            <div className='flex flex-col items-center justify-center rounded-md border border-dashed border-border bg-background/60 p-8 text-center'>
              <p className='font-semibold text-foreground'>
                当前为轻量模式（未记录请求/响应 Body）
              </p>
              <p className='mt-1 max-w-sm text-[11px] text-muted-foreground'>
                为节省内存与磁盘空间，默认不记录请求体与响应体。排查模型参数或 SSE
                错误载荷时可按需开启调试录包模式（单条超过 256 KB 自动截断）。
              </p>
              <Button size='sm' className='mt-4' onClick={onEnableBodyRecording}>
                立即开启「记录 Body」调试模式
              </Button>
            </div>
          ) : (
            <div className='space-y-4'>
              <div className='space-y-1.5'>
                <div className='flex items-center gap-2'>
                  <span className='font-semibold text-foreground'>请求 Body</span>
                  {detail.requestBodyTruncated && (
                    <SentryBadge tone='warning'>已截断 (256 KB)</SentryBadge>
                  )}
                </div>
                <pre className='font-mono-tabular max-h-64 overflow-auto rounded-md border border-border bg-background/80 p-3 text-[11px] leading-relaxed text-foreground'>
                  {detail.requestBody ? tryPrettyJson(detail.requestBody) : '（空请求体）'}
                </pre>
              </div>

              {detail.sseSummary ? (
                <div className='space-y-2'>
                  <div className='flex items-center gap-2'>
                    <span className='font-semibold text-foreground'>SSE 流式响应摘要</span>
                    <SentryBadge tone='promotion'>
                      {detail.sseSummary.eventCount} 条事件
                    </SentryBadge>
                    {detail.sseSummary.finalModel && (
                      <SentryBadge tone='accent' className='font-mono-tabular'>
                        {detail.sseSummary.finalModel}
                      </SentryBadge>
                    )}
                    {detail.sseSummary.finalStatus && (
                      <SentryBadge tone='success'>{detail.sseSummary.finalStatus}</SentryBadge>
                    )}
                    {detail.sseSummary.truncated && (
                      <SentryBadge tone='warning'>已截断 (256 KB)</SentryBadge>
                    )}
                  </div>

                  {detail.sseSummary.errorPayload && (
                    <pre className='font-mono-tabular overflow-auto rounded-md border border-destructive/40 bg-[var(--scraps-alert-danger-bg)] p-3 text-[11px] text-danger-content'>
                      {detail.sseSummary.errorPayload}
                    </pre>
                  )}

                  <div className='space-y-1'>
                    <span className='text-[11px] text-muted-foreground'>流首部片段</span>
                    <pre className='font-mono-tabular max-h-48 overflow-auto rounded-md border border-border bg-background/80 p-2.5 text-[11px]'>
                      {detail.sseSummary.headText || '（空）'}
                    </pre>
                  </div>

                  {detail.sseSummary.tailText && (
                    <div className='space-y-1'>
                      <span className='text-[11px] text-muted-foreground'>流尾部片段</span>
                      <pre className='font-mono-tabular max-h-48 overflow-auto rounded-md border border-border bg-background/80 p-2.5 text-[11px]'>
                        {detail.sseSummary.tailText}
                      </pre>
                    </div>
                  )}
                </div>
              ) : (
                <div className='space-y-1.5'>
                  <div className='flex items-center gap-2'>
                    <span className='font-semibold text-foreground'>响应 Body</span>
                    {detail.responseBodyTruncated && (
                      <SentryBadge tone='warning'>已截断 (256 KB)</SentryBadge>
                    )}
                  </div>
                  <pre className='font-mono-tabular max-h-72 overflow-auto rounded-md border border-border bg-background/80 p-3 text-[11px] leading-relaxed text-foreground'>
                    {detail.responseBody ? tryPrettyJson(detail.responseBody) : '（空响应体）'}
                  </pre>
                </div>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function LogsPage() {
  const searchParams = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [keyword, setKeyword] = useState(searchParams.search ?? '');
  const [ruleId, setRuleId] = useState(searchParams.ruleId ?? 'all');
  const [action, setAction] = useState<LogAction | 'all'>(searchParams.action ?? 'all');
  const [statusGroup, setStatusGroup] = useState<LogStatusGroup>(searchParams.statusGroup ?? 'all');
  const [paused, setPaused] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.selected ?? null);
  const [clearStats, setClearStats] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const queryInput: Partial<LogQueryInput> = useMemo(
    () => ({
      search: keyword.trim() || undefined,
      ruleId,
      action,
      statusGroup,
      limit: 500,
      offset: 0
    }),
    [keyword, ruleId, action, statusGroup]
  );

  const { data: logsData } = useLogsQuery(queryInput, !paused);
  const { data: selectedDetail } = useLogDetail(selectedId);
  const { data: rules = [] } = useRules();
  const { data: settings } = useAppSettings();

  const items = useMemo(() => logsData?.items ?? [], [logsData?.items]);

  // Keyboard navigation: Up / Down / Escape (PRD 5.4 & Q9)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'Escape' && selectedId) {
        setSelectedId(null);
        return;
      }
      if (!items.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const idx = selectedId ? items.findIndex((item) => item.id === selectedId) : -1;
        if (e.key === 'ArrowDown') {
          const nextIdx = idx < 0 ? 0 : Math.min(items.length - 1, idx + 1);
          setSelectedId(items[nextIdx].id);
        } else {
          const prevIdx = idx <= 0 ? 0 : idx - 1;
          setSelectedId(items[prevIdx].id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items, selectedId]);

  const toggleRecordBodyMutation = useMutation({
    mutationFn: (recordBodyEnabled: boolean) =>
      window.desktop.settings.update({ recordBodyEnabled }),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.settings, next);
      toast.success(
        next.recordBodyEnabled
          ? '已开启「记录 Body」调试录包（单条 256 KB 截断）'
          : '已关闭 Body 录包，恢复轻量模式'
      );
    }
  });

  const exportJsonMutation = useMutation({
    mutationFn: () => window.desktop.logs.exportJson(queryInput),
    onSuccess: (res) => {
      if (res.canceled) return;
      toast.success(`已导出 ${res.count} 条脱敏日志至 ${res.filePath}`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '导出失败')
  });

  const clearLogsMutation = useMutation({
    mutationFn: () => window.desktop.logs.clear(clearStats),
    onSuccess: () => {
      setSelectedId(null);
      setClearConfirmOpen(false);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.logsRoot });
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      setClearStats(false);
      toast.success('已清空全部本地请求日志');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '清空失败')
  });

  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
      {/* Dense Sentry Filter Toolbar */}
      <div className='flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/70 px-3 py-2'>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='relative w-60'>
            <IconSearch className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground' />
            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder='搜 Path / Model / request_id / UA...'
              className='sentry-debossed h-7 pl-8 text-xs'
            />
          </div>

          <Select value={ruleId} onValueChange={(v) => v && setRuleId(v)}>
            <SelectTrigger size='sm' className='sentry-debossed h-7 w-36 text-xs'>
              <SelectValue>
                {ruleId === 'all'
                  ? '全部客户端'
                  : ruleId === '__unknown__'
                    ? '请求时未知'
                    : (rules.find((r) => r.id === ruleId)?.name ?? '规则筛选')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all' className='text-xs'>
                全部客户端
              </SelectItem>
              <SelectItem value='__unknown__' className='text-xs'>
                请求时未知
              </SelectItem>
              {rules.map((r) => (
                <SelectItem key={r.id} value={r.id} className='text-xs'>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={action} onValueChange={(v) => v && setAction(v as LogAction | 'all')}>
            <SelectTrigger size='sm' className='sentry-debossed h-7 w-28 text-xs'>
              <SelectValue>
                {action === 'all'
                  ? '全部动作'
                  : action === 'rewritten'
                    ? '已改写'
                    : action === 'passthrough'
                      ? '已透传'
                      : '已拦截'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all' className='text-xs'>
                全部动作
              </SelectItem>
              <SelectItem value='rewritten' className='text-xs'>
                已改写
              </SelectItem>
              <SelectItem value='passthrough' className='text-xs'>
                已透传
              </SelectItem>
              <SelectItem value='blocked' className='text-xs'>
                已拦截
              </SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={statusGroup}
            onValueChange={(v) => v && setStatusGroup(v as LogStatusGroup)}
          >
            <SelectTrigger size='sm' className='sentry-debossed h-7 w-28 text-xs'>
              <SelectValue>
                {statusGroup === 'all'
                  ? '全部状态'
                  : statusGroup === 'error'
                    ? '全部异常'
                    : statusGroup}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all' className='text-xs'>
                全部状态
              </SelectItem>
              <SelectItem value='2xx' className='text-xs'>
                2xx 成功
              </SelectItem>
              <SelectItem value='4xx' className='text-xs'>
                4xx 客户端/拦截
              </SelectItem>
              <SelectItem value='5xx' className='text-xs'>
                5xx 上游错误
              </SelectItem>
              <SelectItem value='error' className='text-xs'>
                全部异常
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <div className='flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs'>
            <span className='text-[11px] text-muted-foreground'>记录 Body</span>
            <Switch
              size='sm'
              checked={Boolean(settings?.recordBodyEnabled)}
              onCheckedChange={(checked) => toggleRecordBodyMutation.mutate(checked)}
            />
            {settings?.recordBodyEnabled && (
              <SentryBadge tone='promotion' className='px-1 py-0 text-[10px]'>
                录包中
              </SentryBadge>
            )}
          </div>

          <Button
            size='xs'
            variant={paused ? 'default' : 'outline'}
            onClick={() => setPaused((p) => !p)}
          >
            {paused ? (
              <IconPlayerPlay className='size-3' />
            ) : (
              <IconPlayerPause className='size-3' />
            )}
            {paused ? '恢复实时' : '暂停刷新'}
          </Button>

          <Button
            size='xs'
            variant='outline'
            onClick={() => exportJsonMutation.mutate()}
            disabled={exportJsonMutation.isPending || items.length === 0}
          >
            <IconDownload className='size-3' />
            导出 JSON
          </Button>

          <Button
            size='xs'
            variant='destructive-soft'
            onClick={() => setClearConfirmOpen(true)}
            disabled={items.length === 0}
          >
            <IconTrash className='size-3' />
            清空
          </Button>
        </div>
      </div>

      {/* Resizable Split-Pane Table + Inspector (Q9) */}
      <div className='min-h-0 flex-1 overflow-hidden'>
        <ResizablePanelGroup orientation='horizontal'>
          <ResizablePanel defaultSize={selectedDetail ? 56 : 100} minSize={38}>
            <div className='flex h-full flex-col overflow-hidden'>
              {/* Band 1 (h-9 = 36px): aligned with right inspector header */}
              <div className='flex h-9 shrink-0 items-center justify-between border-b border-border bg-secondary/40 px-3 text-[11px] text-muted-foreground'>
                <span className='truncate'>
                  共匹配{' '}
                  <strong className='font-mono-tabular text-foreground'>
                    {logsData?.total ?? 0}
                  </strong>{' '}
                  条记录（键盘 ↑ / ↓ 切换，Esc 收起详情）
                </span>
                {paused && <SentryBadge tone='warning'>已暂停自动刷新</SentryBadge>}
              </div>

              {items.length === 0 ? (
                <div className='flex flex-1 flex-col items-center justify-center p-10 text-center'>
                  <p className='text-sm font-medium text-foreground'>暂无匹配的请求日志</p>
                  <p className='mt-1 text-xs text-muted-foreground'>
                    代理转发的每条 HTTP / SSE 请求都会实时记录于此，所有认证头均自动脱敏为
                    [REDACTED]。
                  </p>
                </div>
              ) : (
                <div className='flex-1 overflow-auto'>
                  <table className='w-full border-separate border-spacing-0 text-left text-xs'>
                    {/* Band 2 (h-9 = 36px): aligned with right inspector tab bar */}
                    <thead className='sticky top-0 z-10 bg-card text-[11px] font-medium text-muted-foreground'>
                      <tr>
                        <th className='h-9 border-b border-border px-3 py-0 align-middle whitespace-nowrap'>
                          时间
                        </th>
                        <th className='h-9 border-b border-border px-3 py-0 align-middle'>
                          方法 / 路径
                        </th>
                        <th className='h-9 border-b border-border px-3 py-0 align-middle'>
                          客户端与命中规则
                        </th>
                        <th className='h-9 border-b border-border px-3 py-0 align-middle'>动作</th>
                        <th className='h-9 border-b border-border px-3 py-0 align-middle'>状态</th>
                        <th className='h-9 border-b border-border px-3 py-0 text-right align-middle whitespace-nowrap'>
                          TTFB / 总耗时
                        </th>
                        <th className='hidden h-9 border-b border-border px-3 py-0 align-middle xl:table-cell'>
                          request_id
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((row) => {
                        const clientLabel = logClientLabel(row, rules);
                        const isSelected = row.id === selectedId;
                        return (
                          <tr
                            key={row.id}
                            onClick={() => setSelectedId(row.id)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-sidebar-accent text-foreground'
                                : 'hover:bg-accent/50'
                            }`}
                          >
                            <td className='font-mono-tabular border-b border-border/70 px-3 py-2 text-[11px] whitespace-nowrap text-muted-foreground'>
                              {formatMsTime(row.timestamp)}
                            </td>
                            <td className='max-w-[260px] border-b border-border/70 px-3 py-2'>
                              <div className='flex items-center gap-1.5'>
                                <MethodBadge method={row.method} />
                                <span
                                  className='font-mono-tabular truncate text-foreground'
                                  title={row.path}
                                >
                                  {row.path}
                                </span>
                                {row.isSse && (
                                  <SentryBadge tone='promotion' className='px-1 py-0 text-[10px]'>
                                    SSE
                                  </SentryBadge>
                                )}
                              </div>
                            </td>
                            <td className='max-w-[200px] border-b border-border/70 px-3 py-2'>
                              <span className='block truncate text-foreground' title={clientLabel}>
                                {clientLabel}
                              </span>
                            </td>
                            <td className='border-b border-border/70 px-3 py-2 whitespace-nowrap'>
                              <ActionBadge action={row.action} />
                            </td>
                            <td className='border-b border-border/70 px-3 py-2 whitespace-nowrap'>
                              <StatusCodeBadge code={row.statusCode} status={row.status} />
                            </td>
                            <td className='font-mono-tabular border-b border-border/70 px-3 py-2 text-right text-[11px] whitespace-nowrap text-muted-foreground'>
                              {row.ttfbMs !== null ? `${row.ttfbMs}ms` : '—'} /{' '}
                              <span className='text-foreground'>
                                {row.durationMs !== null ? `${row.durationMs}ms` : '—'}
                              </span>
                            </td>
                            <td className='font-mono-tabular hidden max-w-[140px] truncate border-b border-border/70 px-3 py-2 text-[11px] text-muted-foreground xl:table-cell'>
                              {row.requestId ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </ResizablePanel>

          {selectedDetail && (
            <>
              <ResizableHandle className='transition-colors hover:bg-primary/50' />
              <ResizablePanel defaultSize={44} minSize={30}>
                <LogInspectorPane
                  detail={selectedDetail}
                  onClose={() => setSelectedId(null)}
                  onEnableBodyRecording={() => toggleRecordBodyMutation.mutate(true)}
                  onCreateRuleFromLog={() =>
                    void navigate({
                      to: '/clients',
                      search: {
                        tab: 'rules',
                        prefillOriginator: selectedDetail.originator,
                        prefillUserAgent: selectedDetail.userAgent
                      }
                    })
                  }
                />
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      </div>

      {/* Clear Logs Confirm */}
      <AlertDialog
        open={clearConfirmOpen}
        onOpenChange={(open) => {
          setClearConfirmOpen(open);
          if (!open) setClearStats(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认清空全部本地请求日志？</AlertDialogTitle>
            <AlertDialogDescription>
              此操作将永久删除当前数据库中的请求日志，且无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className='flex items-center gap-2 text-xs'>
            <input
              type='checkbox'
              checked={clearStats}
              onChange={(e) => setClearStats(e.target.checked)}
            />
            同时清空流量统计
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => clearLogsMutation.mutate()}>
              确认清空
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
