import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  IconAlertTriangle,
  IconCheck,
  IconEdit,
  IconEye,
  IconFileCode,
  IconFolderOpen,
  IconHistory,
  IconPlugConnected,
  IconPlus,
  IconRefresh,
  IconRestore,
  IconServerBolt,
  IconShieldCheck,
  IconTrash
} from '@tabler/icons-react';
import type { CodexBackupPreview } from '@codex-proxy/contracts/codex-config';
import type { Upstream } from '@codex-proxy/contracts/upstreams';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ConfigStateBadge,
  SentryAlertBanner,
  SentryBadge,
  StatusDot
} from '@/components/sentry/status-primitives';
import {
  desktopQueryKeys,
  useCodexBackups,
  useCodexConfigStatus,
  useUpstreams
} from '@/lib/desktop-queries';

interface UpstreamsSearch {
  tab?: 'upstreams' | 'config';
}

export const Route = createFileRoute('/upstreams')({
  validateSearch: (search: Record<string, unknown>): UpstreamsSearch => ({
    tab: search.tab === 'config' ? 'config' : 'upstreams'
  }),
  component: UpstreamsPage
});

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

function UpstreamsPage() {
  const search = Route.useSearch();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'upstreams' | 'config'>(search.tab ?? 'upstreams');

  const { data: upstreams = [] } = useUpstreams();
  const { data: codex } = useCodexConfigStatus();
  const { data: backups = [] } = useCodexBackups();

  // Upstream dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingUpstream, setEditingUpstream] = useState<Upstream | null>(null);
  const [formName, setFormName] = useState('');
  const [formBaseUrl, setFormBaseUrl] = useState('');
  const [formSetActive, setFormSetActive] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Upstream | null>(null);

  // Backup preview & rollback state
  const [backupPreview, setBackupPreview] = useState<CodexBackupPreview | null>(null);
  const [rollbackId, setRollbackId] = useState<string | null>(null);

  const openCreateDialog = () => {
    setEditingUpstream(null);
    setFormName('');
    setFormBaseUrl('');
    setFormSetActive(upstreams.length === 0);
    setDialogOpen(true);
  };

  const openEditDialog = (item: Upstream) => {
    setEditingUpstream(item);
    setFormName(item.name);
    setFormBaseUrl(item.baseUrl);
    setFormSetActive(item.isActive);
    setDialogOpen(true);
  };

  const saveUpstreamMutation = useMutation({
    mutationFn: () =>
      window.desktop.upstreams.save({
        id: editingUpstream?.id,
        name: formName.trim(),
        baseUrl: formBaseUrl.trim(),
        setActive: formSetActive
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.upstreams });
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      setDialogOpen(false);
      toast.success(editingUpstream ? '上游配置已更新' : '已添加新上游中转站');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存上游失败')
  });

  const setActiveMutation = useMutation({
    mutationFn: (id: string) => window.desktop.upstreams.setActive(id),
    onSuccess: (list) => {
      queryClient.setQueryData(desktopQueryKeys.upstreams, list);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      toast.success('已切换激活上游，后续请求立即生效');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '切换失败')
  });

  const deleteUpstreamMutation = useMutation({
    mutationFn: (id: string) => window.desktop.upstreams.delete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.upstreams });
      setDeleteTarget(null);
      toast.success('已删除该上游配置');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败')
  });

  const testUpstreamMutation = useMutation({
    mutationFn: async (item: Upstream) => {
      setTestingId(item.id);
      return window.desktop.upstreams.test({ id: item.id, baseUrl: item.baseUrl });
    },
    onSuccess: (check) => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.upstreams });
      if (check.ok) {
        toast.success(check.message);
      } else {
        toast.error(check.message);
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '连通性探测失败'),
    onSettled: () => setTestingId(null)
  });

  // Codex config mutations
  const inspectMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.inspect(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexBackups });
      toast.success('已重新读取 config.toml');
    }
  });

  const pickPathMutation = useMutation({
    mutationFn: async () => {
      const picked = await window.desktop.system.pickConfigFile();
      if (!picked) return null;
      return window.desktop.codexConfig.setPath({ path: picked });
    },
    onSuccess: (next) => {
      if (!next) return;
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      toast.success(`已切换配置文件路径为 ${next.configPath}`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '切换路径失败')
  });

  const resetPathMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.setPath({ path: null }),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      toast.success('已恢复默认 ~/.codex/config.toml 路径');
    }
  });

  const takeoverMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.takeover({ syncOriginalToUpstream: true }),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.upstreams });
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexBackups });
      toast.success('已自动备份原始文件并启用安全接管');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '启用接管失败')
  });

  const restoreMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.restore(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      toast.success('已无损还原原始 base_url');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '还原失败')
  });

  const writeActiveMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.writeActiveUpstream(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      toast.success('已写回当前激活上游并取消接管');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '写回失败')
  });

  const resolveConflictMutation = useMutation({
    mutationFn: (resolution: 'keep_external' | 'force_restore' | 'retake_over') =>
      window.desktop.codexConfig.resolveConflict({ resolution }),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexBackups });
      toast.success('已按所选策略处理外部变更冲突');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '处理冲突失败')
  });

  const previewBackupMutation = useMutation({
    mutationFn: (id: string) => window.desktop.codexConfig.previewBackup(id),
    onSuccess: (data) => setBackupPreview(data),
    onError: (err) => toast.error(err instanceof Error ? err.message : '读取快照失败')
  });

  const rollbackBackupMutation = useMutation({
    mutationFn: (id: string) => window.desktop.codexConfig.rollbackBackup(id),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      setRollbackId(null);
      setBackupPreview(null);
      toast.success('已回滚至所选历史快照');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '回滚快照失败')
  });

  return (
    <div className='flex-1 overflow-y-auto p-4 md:p-5'>
      <div className='mx-auto flex max-w-[1400px] flex-col gap-4'>
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'upstreams' | 'config')}
          className='gap-4'
        >
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <TabsList>
              <TabsTrigger value='upstreams' className='gap-1.5 px-3 text-xs'>
                <IconServerBolt className='size-3.5' />
                上游中转站
                <SentryBadge tone='neutral' className='ml-0.5'>
                  {upstreams.length}
                </SentryBadge>
              </TabsTrigger>
              <TabsTrigger value='config' className='gap-1.5 px-3 text-xs'>
                <IconFileCode className='size-3.5' />
                config.toml 与快照备份
                {codex?.state === 'ExternalModified' && <StatusDot tone='warning' pulse />}
              </TabsTrigger>
            </TabsList>

            {activeTab === 'upstreams' && (
              <Button size='sm' onClick={openCreateDialog}>
                <IconPlus className='size-3.5' />
                新增上游中转站
              </Button>
            )}
          </div>

          {/* Tab 1: Upstreams */}
          <TabsContent value='upstreams' className='space-y-4'>
            {upstreams.length === 0 ? (
              <div className='flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-card py-14 text-center'>
                <IconServerBolt className='size-8 text-muted-foreground/60' />
                <p className='mt-3 text-sm font-semibold text-foreground'>尚未添加上游中转站</p>
                <p className='mt-1 max-w-md text-xs text-muted-foreground'>
                  添加目标中转站的 Base URL（例如 https://relay.example.com/v1），切换激活上游即时生效，无需重复修改 config.toml。
                </p>
                <Button size='sm' className='mt-4' onClick={openCreateDialog}>
                  <IconPlus className='size-3.5' />
                  新增第一个上游
                </Button>
              </div>
            ) : (
              <div className='overflow-hidden rounded-lg border border-border bg-card'>
                <table className='w-full border-collapse text-left text-xs'>
                  <thead>
                    <tr className='border-b border-border bg-secondary/50 text-[11px] font-medium text-muted-foreground'>
                      <th className='px-4 py-2.5'>状态</th>
                      <th className='px-4 py-2.5'>上游名称 / Base URL</th>
                      <th className='px-4 py-2.5'>最近连通性测试</th>
                      <th className='px-4 py-2.5 text-right'>操作</th>
                    </tr>
                  </thead>
                  <tbody className='divide-y divide-border/70'>
                    {upstreams.map((item) => (
                      <tr key={item.id} className='transition-colors hover:bg-accent/40'>
                        <td className='px-4 py-3 whitespace-nowrap'>
                          {item.isActive ? (
                            <SentryBadge tone='success'>
                              <StatusDot tone='success' pulse className='size-1.5' />
                              当前激活
                            </SentryBadge>
                          ) : (
                            <SentryBadge tone='neutral'>备用</SentryBadge>
                          )}
                        </td>
                        <td className='px-4 py-3'>
                          <div className='font-semibold text-foreground'>{item.name}</div>
                          <div className='mt-0.5 font-mono-tabular text-[11px] text-muted-foreground'>
                            {item.baseUrl}
                          </div>
                        </td>
                        <td className='px-4 py-3'>
                          {item.lastCheck ? (
                            <div className='space-y-0.5'>
                              <div className='flex items-center gap-1.5'>
                                <SentryBadge
                                  tone={
                                    item.lastCheck.ok
                                      ? item.lastCheck.statusCode === 401 ||
                                        item.lastCheck.statusCode === 403
                                        ? 'warning'
                                        : 'success'
                                      : 'danger'
                                  }
                                >
                                  {item.lastCheck.statusCode
                                    ? `HTTP ${item.lastCheck.statusCode}`
                                    : item.lastCheck.ok
                                      ? '可达'
                                      : '失败'}
                                </SentryBadge>
                                {item.lastCheck.latencyMs !== null && (
                                  <span className='font-mono-tabular text-[11px] text-muted-foreground'>
                                    {item.lastCheck.latencyMs} ms
                                  </span>
                                )}
                              </div>
                              <div className='text-[11px] text-muted-foreground'>
                                {item.lastCheck.message}
                              </div>
                            </div>
                          ) : (
                            <span className='text-[11px] text-muted-foreground'>尚未探测</span>
                          )}
                        </td>
                        <td className='px-4 py-3 text-right whitespace-nowrap'>
                          <div className='inline-flex items-center gap-1.5'>
                            {!item.isActive && (
                              <Button
                                size='xs'
                                onClick={() => setActiveMutation.mutate(item.id)}
                                disabled={setActiveMutation.isPending}
                              >
                                <IconCheck className='size-3' />
                                设为激活
                              </Button>
                            )}
                            <Button
                              size='xs'
                              variant='outline'
                              disabled={testingId === item.id}
                              onClick={() => testUpstreamMutation.mutate(item)}
                            >
                              <IconPlugConnected className='size-3' />
                              {testingId === item.id ? '探测中...' : '测试连接'}
                            </Button>
                            <Button
                              size='icon-xs'
                              variant='ghost'
                              onClick={() => openEditDialog(item)}
                              aria-label='编辑上游'
                            >
                              <IconEdit className='size-3.5' />
                            </Button>
                            <Button
                              size='icon-xs'
                              variant='ghost'
                              disabled={item.isActive}
                              onClick={() => setDeleteTarget(item)}
                              aria-label='删除上游'
                              title={item.isActive ? '请先切换其他激活上游后再删除' : '删除'}
                            >
                              <IconTrash className='size-3.5 text-danger-content' />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>

          {/* Tab 2: config.toml & Backups */}
          <TabsContent value='config' className='space-y-4'>
            {/* Path Bar */}
            <section className='rounded-lg border border-border bg-card p-4'>
              <div className='flex flex-wrap items-center justify-between gap-3'>
                <div className='min-w-0 flex-1 space-y-1'>
                  <div className='flex items-center gap-2'>
                    <span className='text-xs font-semibold text-foreground'>
                      当前监听的 Codex 配置文件
                    </span>
                    {codex && <ConfigStateBadge state={codex.state} />}
                    {codex?.isCustomPath && <SentryBadge tone='promotion'>自定义路径</SentryBadge>}
                  </div>
                  <div className='truncate font-mono-tabular text-xs text-muted-foreground'>
                    {codex?.configPath ?? '~/.codex/config.toml'}
                  </div>
                </div>
                <div className='flex flex-wrap items-center gap-2'>
                  <Button
                    size='xs'
                    variant='outline'
                    onClick={() => pickPathMutation.mutate()}
                    disabled={pickPathMutation.isPending}
                  >
                    更换路径
                  </Button>
                  {codex?.isCustomPath && (
                    <Button
                      size='xs'
                      variant='outline'
                      onClick={() => resetPathMutation.mutate()}
                    >
                      恢复默认
                    </Button>
                  )}
                  <Button
                    size='xs'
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
                  <Button
                    size='xs'
                    variant='outline'
                    onClick={() => inspectMutation.mutate()}
                    disabled={inspectMutation.isPending}
                  >
                    <IconRefresh className='size-3.5' />
                    重新读取
                  </Button>
                </div>
              </div>

              {/* State-specific Control Area */}
              <div className='mt-4'>
                {codex?.state === 'Unconfigured' && (
                  <SentryAlertBanner
                    tone='warning'
                    title={codex.missingReason ?? 'Codex 环境未配置'}
                    description='刚性原则：Codex Proxy 绝不替你创建 config.toml、新增缺失 provider 或修改顶层 model_provider。请先在 Codex 客户端完成配置后点击「重新读取」。'
                  />
                )}

                {codex?.state === 'Ready' && (
                  <div className='flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background/70 p-3'>
                    <div className='space-y-1 text-xs'>
                      <div>
                        当前激活 Provider：
                        <span className='ml-1 font-mono-tabular font-semibold text-foreground'>
                          {codex.activeProvider}
                        </span>
                      </div>
                      <div className='text-muted-foreground'>
                        原始 <code className='font-mono-tabular'>base_url</code>：
                        <span className='ml-1 font-mono-tabular text-foreground'>
                          {codex.currentBaseUrl}
                        </span>
                      </div>
                    </div>
                    <Button
                      onClick={() => takeoverMutation.mutate()}
                      disabled={takeoverMutation.isPending}
                    >
                      <IconShieldCheck className='size-4' />
                      备份并启用接管
                    </Button>
                  </div>
                )}

                {codex?.state === 'TakenOver' && (
                  <div className='space-y-3 rounded-md border border-success/30 bg-[var(--scraps-alert-success-bg)] p-3.5'>
                    <div className='grid grid-cols-1 gap-3 text-xs md:grid-cols-2'>
                      <div className='rounded border border-border bg-background/80 p-2.5'>
                        <div className='text-[11px] text-muted-foreground'>
                          接管前备份的原始 base_url（Provider: {codex.activeProvider}）
                        </div>
                        <div className='mt-1 font-mono-tabular text-xs font-medium text-foreground'>
                          {codex.originalBaseUrl}
                        </div>
                      </div>
                      <div className='rounded border border-success/40 bg-background/80 p-2.5'>
                        <div className='text-[11px] text-muted-foreground'>
                          当前已接管的本地代理地址
                        </div>
                        <div className='mt-1 font-mono-tabular text-xs font-semibold text-success-content'>
                          {codex.currentBaseUrl}
                        </div>
                      </div>
                    </div>
                    <div className='flex flex-wrap items-center justify-end gap-2'>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => writeActiveMutation.mutate()}
                        disabled={writeActiveMutation.isPending}
                      >
                        写回当前激活上游并取消接管
                      </Button>
                      <Button
                        size='sm'
                        onClick={() => restoreMutation.mutate()}
                        disabled={restoreMutation.isPending}
                      >
                        <IconRestore className='size-3.5' />
                        一键无损还原原始 base_url
                      </Button>
                    </div>
                  </div>
                )}

                {codex?.state === 'ExternalModified' && (
                  <SentryAlertBanner
                    tone='danger'
                    title='检测到外部修改冲突（已阻止静默覆盖）'
                    description={
                      <div className='mt-1 space-y-1'>
                        <div>{codex.externalDiff?.reason}</div>
                        <div className='font-mono-tabular text-[11px]'>
                          期望值：{codex.externalDiff?.expectedBaseUrl ?? '无'} → 实际值：
                          {codex.externalDiff?.actualBaseUrl ?? '缺失'}
                        </div>
                      </div>
                    }
                    actions={
                      <div className='flex flex-wrap gap-1.5'>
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
                            按备份快照强制还原
                          </Button>
                        )}
                        <Button
                          size='xs'
                          onClick={() => resolveConflictMutation.mutate('retake_over')}
                          disabled={resolveConflictMutation.isPending}
                        >
                          基于外部新值重新接管
                        </Button>
                      </div>
                    }
                  />
                )}
              </div>
            </section>

            {/* Providers Overview */}
            <section className='overflow-hidden rounded-lg border border-border bg-card'>
              <div className='border-b border-border px-4 py-2.5'>
                <h3 className='text-xs font-semibold text-foreground'>
                  已解析的 [model_providers.*] 只读概览
                </h3>
              </div>
              {!codex || codex.providers.length === 0 ? (
                <div className='px-4 py-6 text-center text-xs text-muted-foreground'>
                  未解析到任何 [model_providers.*] 区块
                </div>
              ) : (
                <table className='w-full border-collapse text-left text-xs'>
                  <thead>
                    <tr className='border-b border-border bg-secondary/50 text-[11px] font-medium text-muted-foreground'>
                      <th className='px-4 py-2'>Provider 名称</th>
                      <th className='px-4 py-2'>base_url</th>
                      <th className='px-4 py-2 text-right'>状态</th>
                    </tr>
                  </thead>
                  <tbody className='divide-y divide-border/70'>
                    {codex.providers.map((p) => (
                      <tr key={p.name}>
                        <td className='px-4 py-2.5 font-mono-tabular font-medium text-foreground'>
                          {p.name}
                          {p.isCurrent && (
                            <SentryBadge tone='accent' className='ml-2'>
                              当前 model_provider
                            </SentryBadge>
                          )}
                        </td>
                        <td className='px-4 py-2.5 font-mono-tabular text-muted-foreground'>
                          {p.baseUrl ?? '（未配置 base_url）'}
                        </td>
                        <td className='px-4 py-2.5 text-right'>
                          {p.hasBaseUrl ? (
                            <SentryBadge tone='success'>可接管</SentryBadge>
                          ) : (
                            <SentryBadge tone='warning'>缺少 base_url</SentryBadge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            {/* Backup Snapshots */}
            <section className='overflow-hidden rounded-lg border border-border bg-card'>
              <div className='flex items-center justify-between border-b border-border px-4 py-2.5'>
                <div className='flex items-center gap-2'>
                  <IconHistory className='size-4 text-primary' />
                  <h3 className='text-xs font-semibold text-foreground'>
                    历史备份快照（最多保留 20 份）
                  </h3>
                </div>
                <SentryBadge tone='neutral'>{backups.length} 份快照</SentryBadge>
              </div>
              {backups.length === 0 ? (
                <div className='px-4 py-8 text-center text-xs text-muted-foreground'>
                  尚未产生备份快照。首次点击「启用接管」前会自动落盘整份 config.toml 副本。
                </div>
              ) : (
                <table className='w-full border-collapse text-left text-xs'>
                  <thead>
                    <tr className='border-b border-border bg-secondary/50 text-[11px] font-medium text-muted-foreground'>
                      <th className='px-4 py-2'>备份时间</th>
                      <th className='px-4 py-2'>原因 / Provider</th>
                      <th className='px-4 py-2'>原始 base_url</th>
                      <th className='px-4 py-2 text-right'>操作</th>
                    </tr>
                  </thead>
                  <tbody className='divide-y divide-border/70'>
                    {backups.map((snap) => (
                      <tr key={snap.id} className='hover:bg-accent/40'>
                        <td className='px-4 py-2.5 font-mono-tabular whitespace-nowrap text-muted-foreground'>
                          {formatDateTime(snap.createdAt)}
                        </td>
                        <td className='px-4 py-2.5'>
                          <span className='font-medium text-foreground'>{snap.reason}</span>
                          <span className='ml-2 font-mono-tabular text-[11px] text-muted-foreground'>
                            [{snap.providerName}]
                          </span>
                        </td>
                        <td className='px-4 py-2.5 font-mono-tabular text-[11px] text-muted-foreground'>
                          {snap.originalBaseUrl}
                        </td>
                        <td
                          aria-label='快照操作'
                          className='px-4 py-2.5 text-right whitespace-nowrap'
                        >
                          <div className='inline-flex items-center gap-1.5'>
                            <Button
                              size='xs'
                              variant='outline'
                              onClick={() => previewBackupMutation.mutate(snap.id)}
                            >
                              <IconEye className='size-3' />
                              预览对比
                            </Button>
                            <Button
                              size='xs'
                              variant='destructive-soft'
                              onClick={() => setRollbackId(snap.id)}
                            >
                              <IconRestore className='size-3' />
                              回滚
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </TabsContent>
        </Tabs>
      </div>

      {/* Add/Edit Upstream Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>{editingUpstream ? '编辑上游中转站' : '新增上游中转站'}</DialogTitle>
            <DialogDescription>
              仅允许 HTTPS 或本地回环 HTTP，不可包含凭据、查询参数或指向本代理监听端口。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-3 py-1'>
            <div className='space-y-1.5'>
              <Label htmlFor='upstream-name' className='text-xs'>
                名称
              </Label>
              <Input
                id='upstream-name'
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder='例如：主中转站 / 备用中转'
                className='sentry-debossed h-8 text-xs'
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='upstream-url' className='text-xs'>
                Base URL
              </Label>
              <Input
                id='upstream-url'
                value={formBaseUrl}
                onChange={(e) => setFormBaseUrl(e.target.value)}
                placeholder='https://relay.example.com/v1'
                className='sentry-debossed h-8 font-mono-tabular text-xs'
              />
            </div>
            <div className='flex items-center justify-between rounded-md border border-border bg-card px-3 py-2'>
              <Label htmlFor='upstream-active' className='text-xs'>
                保存后立即设为当前激活上游
              </Label>
              <Switch
                id='upstream-active'
                checked={formSetActive}
                onCheckedChange={setFormSetActive}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' size='sm' onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button
              size='sm'
              onClick={() => saveUpstreamMutation.mutate()}
              disabled={saveUpstreamMutation.isPending || !formName.trim() || !formBaseUrl.trim()}
            >
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Upstream Confirmation */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除上游配置？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除「{deleteTarget?.name}」（{deleteTarget?.baseUrl}），此操作不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              onClick={() => deleteTarget && deleteUpstreamMutation.mutate(deleteTarget.id)}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Backup Preview Dialog */}
      <Dialog open={Boolean(backupPreview)} onOpenChange={(o) => !o && setBackupPreview(null)}>
        <DialogContent className='sm:max-w-4xl'>
          <DialogHeader>
            <DialogTitle>备份快照内容对比</DialogTitle>
            <DialogDescription>
              快照时间：{backupPreview ? formatDateTime(backupPreview.snapshot.createdAt) : ''} ·
              文件：{backupPreview?.snapshot.fileName}
            </DialogDescription>
          </DialogHeader>
          {backupPreview && (
            <div className='grid max-h-[60vh] grid-cols-1 gap-3 overflow-y-auto md:grid-cols-2'>
              <div className='flex flex-col rounded-md border border-border bg-secondary/40'>
                <div className='border-b border-border px-3 py-1.5 text-[11px] font-semibold text-success-content'>
                  快照备份内容（恢复目标）
                </div>
                <pre className='overflow-x-auto p-3 font-mono-tabular text-[11px] leading-relaxed text-foreground'>
                  {backupPreview.snapshotContent}
                </pre>
              </div>
              <div className='flex flex-col rounded-md border border-border bg-secondary/40'>
                <div className='border-b border-border px-3 py-1.5 text-[11px] font-semibold text-muted-foreground'>
                  当前磁盘上的 config.toml
                </div>
                <pre className='overflow-x-auto p-3 font-mono-tabular text-[11px] leading-relaxed text-foreground'>
                  {backupPreview.currentContent ?? '（当前磁盘文件不存在）'}
                </pre>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant='outline' size='sm' onClick={() => setBackupPreview(null)}>
              关闭
            </Button>
            {backupPreview && (
              <Button
                size='sm'
                variant='destructive-soft'
                onClick={() => setRollbackId(backupPreview.snapshot.id)}
              >
                <IconRestore className='size-3.5' />
                回滚到此快照
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rollback Confirmation */}
      <AlertDialog open={Boolean(rollbackId)} onOpenChange={(o) => !o && setRollbackId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className='flex items-center gap-2'>
              <IconAlertTriangle className='size-4 text-warning-content' />
              确认回滚 config.toml？
            </AlertDialogTitle>
            <AlertDialogDescription>
              将用该历史快照完整覆盖当前 config.toml 并清除活跃接管状态。建议先预览差异确认无误。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => rollbackId && rollbackBackupMutation.mutate(rollbackId)}
            >
              确认回滚
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
