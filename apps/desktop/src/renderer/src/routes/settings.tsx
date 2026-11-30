import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  IconAlertTriangle,
  IconDeviceFloppy,
  IconEye,
  IconFileCode,
  IconFolderOpen,
  IconHistory,
  IconNetwork,
  IconPalette,
  IconRefresh,
  IconRestore,
  IconShieldLock,
  IconTerminal2
} from '@tabler/icons-react';
import type { CodexBackupPreview } from '@codex-proxy/contracts/codex-config';
import type {
  AppSettings,
  CloseBehavior,
  OutboundProxyMode,
  QuitTakeoverPolicy,
  ThemeMode
} from '@codex-proxy/contracts/settings';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  ConfigStateBadge,
  SentryAlertBanner,
  SentryBadge
} from '@/components/sentry/status-primitives';
import { useTheme } from '@/components/themes/theme-provider';
import {
  desktopQueryKeys,
  useAppSettings,
  useCodexBackups,
  useCodexConfigStatus,
  useSystemPaths
} from '@/lib/desktop-queries';

export const Route = createFileRoute('/settings')({
  component: SettingsPage
});

const LOOPBACK_SET = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

function SettingsPage() {
  const { data: settings } = useAppSettings();

  if (!settings) {
    return (
      <div className='flex flex-1 items-center justify-center text-xs text-muted-foreground'>
        正在加载设置...
      </div>
    );
  }

  return (
    <SettingsForm
      key={`${settings.host}:${settings.port}:${settings.customOutboundProxyUrl}:${settings.connectTimeoutSec}:${settings.logRetentionLimit}`}
      settings={settings}
    />
  );
}

function SettingsForm({ settings }: { settings: AppSettings }) {
  const queryClient = useQueryClient();
  const { setTheme } = useTheme();
  const { data: paths } = useSystemPaths();
  const { data: codex } = useCodexConfigStatus();
  const { data: backups = [] } = useCodexBackups();

  const [host, setHost] = useState(settings.host);
  const [port, setPort] = useState(String(settings.port));
  const [customProxyUrl, setCustomProxyUrl] = useState(settings.customOutboundProxyUrl);
  const [connectTimeoutSec, setConnectTimeoutSec] = useState(String(settings.connectTimeoutSec));
  const [logRetentionLimit, setLogRetentionLimit] = useState(String(settings.logRetentionLimit));

  const [backupPreview, setBackupPreview] = useState<CodexBackupPreview | null>(null);
  const [rollbackId, setRollbackId] = useState<string | null>(null);

  const updateMutation = useMutation({
    mutationFn: (patch: Partial<AppSettings>) => window.desktop.settings.update(patch),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.settings, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexConfig });
      toast.success('设置已保存并应用');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '保存设置失败');
    }
  });

  const inspectConfigMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.inspect(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexBackups });
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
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
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      toast.success(`已切换配置文件路径为 ${next.configPath}`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '切换路径失败')
  });

  const resetPathMutation = useMutation({
    mutationFn: () => window.desktop.codexConfig.setPath({ path: null }),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      toast.success('已恢复默认 ~/.codex/config.toml 路径');
    }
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
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      setRollbackId(null);
      setBackupPreview(null);
      toast.success('已回滚至所选历史快照');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '回滚快照失败')
  });

  const isNonLoopback = host.trim() !== '' && !LOOPBACK_SET.has(host.trim().toLowerCase());

  const saveListenConfig = () => {
    const parsedPort = Number(port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      toast.error('监听端口必须为 1–65535 之间的整数');
      return;
    }
    if (!host.trim()) {
      toast.error('监听地址不能为空');
      return;
    }
    updateMutation.mutate({ host: host.trim(), port: parsedPort });
  };

  const saveNetworkConfig = () => {
    const parsedTimeout = Number(connectTimeoutSec);
    if (!Number.isInteger(parsedTimeout) || parsedTimeout < 5 || parsedTimeout > 180) {
      toast.error('首包连接超时需在 5–180 秒之间');
      return;
    }
    updateMutation.mutate({
      outboundProxyMode: settings.outboundProxyMode,
      customOutboundProxyUrl: customProxyUrl.trim(),
      connectTimeoutSec: parsedTimeout
    });
  };

  const saveRetentionLimit = () => {
    const parsedLimit = Number(logRetentionLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 500 || parsedLimit > 10000) {
      toast.error('日志留存条数上限需在 500–10,000 之间');
      return;
    }
    updateMutation.mutate({ logRetentionLimit: parsedLimit });
  };

  return (
    <div className='flex-1 overflow-y-auto p-4 md:p-5'>
      <div className='mx-auto flex max-w-4xl flex-col gap-4'>
        {/* Section 1: Proxy Service */}
        <section className='rounded-lg border border-border bg-card'>
          <div className='flex items-center gap-2 border-b border-border px-4 py-3'>
            <IconTerminal2 className='size-4 text-primary' />
            <div>
              <h2 className='text-sm font-semibold text-foreground'>代理服务与安全控制</h2>
              <p className='text-[11px] text-muted-foreground'>
                配置本地监听地址、端口同步策略与入站请求准入开关
              </p>
            </div>
          </div>

          <div className='space-y-4 p-4'>
            {isNonLoopback && (
              <SentryAlertBanner
                tone='warning'
                title='监听非本机地址会将代理暴露至局域网，请确认网络环境安全'
                description='建议日常使用保持 127.0.0.1 仅允许本机回环访问。'
              />
            )}

            <div className='grid grid-cols-1 gap-3 sm:grid-cols-12'>
              <div className='space-y-1.5 sm:col-span-5'>
                <Label htmlFor='settings-host' className='text-xs'>
                  监听 Host
                </Label>
                <Input
                  id='settings-host'
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder='127.0.0.1'
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
              <div className='space-y-1.5 sm:col-span-4'>
                <Label htmlFor='settings-port' className='text-xs'>
                  监听 Port (1–65535)
                </Label>
                <Input
                  id='settings-port'
                  type='number'
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
              <div className='flex items-end sm:col-span-3'>
                <Button
                  className='w-full'
                  onClick={saveListenConfig}
                  disabled={updateMutation.isPending}
                >
                  <IconDeviceFloppy className='size-3.5' />
                  保存并应用
                </Button>
              </div>
            </div>

            <div className='divide-y divide-border/70 rounded-md border border-border bg-background/60'>
              <div className='flex items-center justify-between gap-4 px-3.5 py-3'>
                <div>
                  <div className='text-xs font-medium text-foreground'>
                    端口变更时自动同步已接管的 config.toml
                  </div>
                  <div className='text-[11px] text-muted-foreground'>
                    开启后，修改监听端口并重启代理成功时会自动更新已接管的 base_url（保留原始备份；遇外部冲突自动中止）
                  </div>
                </div>
                <Switch
                  checked={settings.autoSyncPortToCodexConfig}
                  onCheckedChange={(checked) =>
                    updateMutation.mutate({ autoSyncPortToCodexConfig: checked })
                  }
                />
              </div>

              <div className='flex items-center justify-between gap-4 px-3.5 py-3'>
                <div>
                  <div className='text-xs font-medium text-foreground'>
                    仅放行 /responses 与 /models 路径白名单
                  </div>
                  <div className='text-[11px] text-muted-foreground'>
                    默认关闭（全路径透传）。开启后仅放行 Codex 核心端点，其余路径返回 HTTP 404
                  </div>
                </div>
                <Switch
                  checked={settings.strictPathWhitelist}
                  onCheckedChange={(checked) =>
                    updateMutation.mutate({ strictPathWhitelist: checked })
                  }
                />
              </div>

              <div className='flex items-center justify-between gap-4 px-3.5 py-3'>
                <div>
                  <div className='text-xs font-medium text-foreground'>
                    未知客户端严格拦截模式 (HTTP 403)
                  </div>
                  <div className='text-[11px] text-muted-foreground'>
                    默认关闭（未命中规则时透传）。开启后，任何未命中已启用规则的客户端请求均直接拒绝
                  </div>
                </div>
                <Switch
                  checked={settings.strictBlockUnknownClients}
                  onCheckedChange={(checked) =>
                    updateMutation.mutate({ strictBlockUnknownClients: checked })
                  }
                />
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Codex config.toml Path, Read-Only Providers & Backup Snapshots */}
        <section id='codex-config' className='rounded-lg border border-border bg-card'>
          <div className='flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3'>
            <div className='flex items-center gap-2'>
              <IconFileCode className='size-4 text-primary' />
              <div>
                <div className='flex items-center gap-2'>
                  <h2 className='text-sm font-semibold text-foreground'>
                    Codex 配置文件与历史快照
                  </h2>
                  {codex && <ConfigStateBadge state={codex.state} />}
                  {codex?.isCustomPath && <SentryBadge tone='promotion'>自定义路径</SentryBadge>}
                </div>
                <p className='text-[11px] text-muted-foreground'>
                  转发目标完全跟随你本机 Codex 的 config.toml 配置，接管前自动落盘完整快照（最多 20 份）
                </p>
              </div>
            </div>
          </div>

          <div className='space-y-4 p-4'>
            <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background/70 px-3 py-2.5'>
              <span className='truncate font-mono-tabular text-xs text-foreground'>
                {codex?.configPath ?? '~/.codex/config.toml'}
              </span>
              <div className='flex flex-wrap items-center gap-1.5'>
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
                  onClick={() => inspectConfigMutation.mutate()}
                  disabled={inspectConfigMutation.isPending}
                >
                  <IconRefresh className='size-3.5' />
                  重新读取
                </Button>
              </div>
            </div>

            {/* Read-only parsed providers overview */}
            {codex && codex.providers.length > 0 && (
              <div className='overflow-hidden rounded-md border border-border bg-background/60'>
                <div className='border-b border-border bg-secondary/45 px-3 py-1.5 text-[11px] font-semibold text-foreground'>
                  已解析的 [model_providers.*] 只读概览
                </div>
                <table className='w-full border-collapse text-left text-xs'>
                  <tbody className='divide-y divide-border/60'>
                    {codex.providers.map((p) => (
                      <tr key={p.name}>
                        <td className='px-3 py-2 font-mono-tabular font-medium text-foreground'>
                          {p.name}
                          {p.isCurrent && (
                            <SentryBadge tone='accent' className='ml-2'>
                              当前激活
                            </SentryBadge>
                          )}
                        </td>
                        <td className='px-3 py-2 font-mono-tabular text-[11px] text-muted-foreground'>
                          {p.baseUrl ?? '（未配置 base_url）'}
                        </td>
                        <td className='px-3 py-2 text-right'>
                          {p.hasBaseUrl ? (
                            <SentryBadge tone='success'>可代理</SentryBadge>
                          ) : (
                            <SentryBadge tone='warning'>缺少 base_url</SentryBadge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Historical backup snapshots */}
            <div className='overflow-hidden rounded-md border border-border bg-background/60'>
              <div className='flex items-center justify-between border-b border-border bg-secondary/45 px-3 py-1.5'>
                <div className='flex items-center gap-1.5 text-[11px] font-semibold text-foreground'>
                  <IconHistory className='size-3.5 text-primary' />
                  历史备份快照
                </div>
                <SentryBadge tone='neutral'>{backups.length} / 20</SentryBadge>
              </div>
              {backups.length === 0 ? (
                <div className='px-3 py-5 text-center text-xs text-muted-foreground'>
                  尚未产生备份快照，首次启用 base_url 接管前会自动备份原文件。
                </div>
              ) : (
                <table className='w-full border-collapse text-left text-xs'>
                  <thead>
                    <tr className='border-b border-border text-[11px] font-medium text-muted-foreground'>
                      <th className='px-3 py-2'>时间</th>
                      <th className='px-3 py-2'>Provider / 原始 base_url</th>
                      <th className='px-3 py-2 text-right'>操作</th>
                    </tr>
                  </thead>
                  <tbody className='divide-y divide-border/60'>
                    {backups.map((snap) => (
                      <tr key={snap.id} className='hover:bg-accent/40'>
                        <td className='px-3 py-2 font-mono-tabular text-[11px] whitespace-nowrap text-muted-foreground'>
                          {formatDateTime(snap.createdAt)}
                        </td>
                        <td className='px-3 py-2'>
                          <span className='font-mono-tabular font-medium text-foreground'>
                            [{snap.providerName}]
                          </span>
                          <span className='ml-2 font-mono-tabular text-[11px] text-muted-foreground'>
                            {snap.originalBaseUrl}
                          </span>
                        </td>
                        <td
                          aria-label='快照操作'
                          className='px-3 py-2 text-right whitespace-nowrap'
                        >
                          <div className='inline-flex items-center gap-1.5'>
                            <Button
                              size='xs'
                              variant='outline'
                              onClick={() => previewBackupMutation.mutate(snap.id)}
                            >
                              <IconEye className='size-3' />
                              预览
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
            </div>
          </div>
        </section>

        {/* Section 3: Outbound Network & Timeout */}
        <section className='rounded-lg border border-border bg-card'>
          <div className='flex items-center gap-2 border-b border-border px-4 py-3'>
            <IconNetwork className='size-4 text-primary' />
            <div>
              <h2 className='text-sm font-semibold text-foreground'>出站网络与超时策略</h2>
              <p className='text-[11px] text-muted-foreground'>
                代理转发至目标 base_url 时的出站代理与连接首包超时配置
              </p>
            </div>
          </div>

          <div className='space-y-4 p-4'>
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label className='text-xs'>出站代理模式</Label>
                <Select
                  value={settings.outboundProxyMode}
                  onValueChange={(value) => {
                    if (!value) return;
                    const mode = value as OutboundProxyMode;
                    if (mode !== 'custom') {
                      updateMutation.mutate({ outboundProxyMode: mode });
                    } else {
                      queryClient.setQueryData(desktopQueryKeys.settings, {
                        ...settings,
                        outboundProxyMode: mode
                      });
                    }
                  }}
                >
                  <SelectTrigger className='sentry-debossed h-8 w-full text-xs'>
                    <SelectValue>
                      {settings.outboundProxyMode === 'direct'
                        ? '直连目标（Direct）'
                        : settings.outboundProxyMode === 'system'
                          ? '跟随系统代理（Windows / 环境变量）'
                          : '自定义 HTTP/HTTPS 代理'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='direct' className='text-xs'>
                      直连目标（Direct）
                    </SelectItem>
                    <SelectItem value='system' className='text-xs'>
                      跟随系统代理（Windows / 环境变量）
                    </SelectItem>
                    <SelectItem value='custom' className='text-xs'>
                      自定义 HTTP/HTTPS 代理
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='settings-timeout' className='text-xs'>
                  连接与响应首包超时（5–180 秒）
                </Label>
                <Input
                  id='settings-timeout'
                  type='number'
                  min={5}
                  max={180}
                  value={connectTimeoutSec}
                  onChange={(e) => setConnectTimeoutSec(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
            </div>

            {settings.outboundProxyMode === 'custom' && (
              <div className='space-y-1.5'>
                <Label htmlFor='settings-proxy-url' className='text-xs'>
                  自定义出站代理地址
                </Label>
                <Input
                  id='settings-proxy-url'
                  value={customProxyUrl}
                  onChange={(e) => setCustomProxyUrl(e.target.value)}
                  placeholder='http://127.0.0.1:7890'
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
            )}

            <div className='flex items-center justify-between gap-3'>
              <p className='text-[11px] text-muted-foreground'>
                超时仅作用于建连与等待响应首包，绝不会中断已建立的 SSE 长连接流式输出。
              </p>
              <Button size='sm' onClick={saveNetworkConfig} disabled={updateMutation.isPending}>
                <IconDeviceFloppy className='size-3.5' />
                保存网络设置
              </Button>
            </div>
          </div>
        </section>

        {/* Section 4: Logs & Privacy */}
        <section className='rounded-lg border border-border bg-card'>
          <div className='flex items-center gap-2 border-b border-border px-4 py-3'>
            <IconShieldLock className='size-4 text-primary' />
            <div>
              <h2 className='text-sm font-semibold text-foreground'>日志留存与隐私脱敏</h2>
              <p className='text-[11px] text-muted-foreground'>
                所有认证类敏感头（Authorization / x-api-key / Cookie 等）永不明文落盘或导出
              </p>
            </div>
          </div>

          <div className='space-y-4 p-4'>
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-12'>
              <div className='space-y-1.5 sm:col-span-6'>
                <Label htmlFor='settings-retention' className='text-xs'>
                  本地日志留存条数上限（500–10,000，超限按 FIFO 自动裁剪）
                </Label>
                <Input
                  id='settings-retention'
                  type='number'
                  min={500}
                  max={10000}
                  step={100}
                  value={logRetentionLimit}
                  onChange={(e) => setLogRetentionLimit(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
              <div className='flex items-end sm:col-span-3'>
                <Button
                  variant='outline'
                  className='w-full'
                  onClick={saveRetentionLimit}
                  disabled={updateMutation.isPending}
                >
                  应用上限
                </Button>
              </div>
              <div className='flex items-end sm:col-span-3'>
                <Button
                  variant='outline'
                  className='w-full'
                  onClick={() =>
                    void window.desktop.system
                      .openPath({ target: 'userData' })
                      .catch((e) => toast.error(e instanceof Error ? e.message : '打开失败'))
                  }
                >
                  <IconFolderOpen className='size-3.5' />
                  打开数据目录
                </Button>
              </div>
            </div>

            <div className='flex items-center justify-between gap-4 rounded-md border border-border bg-background/60 px-3.5 py-3'>
              <div className='space-y-0.5'>
                <div className='flex items-center gap-2 text-xs font-medium text-foreground'>
                  <span>调试录包模式（记录请求与响应 Body / SSE 摘要）</span>
                  {settings.recordBodyEnabled && <SentryBadge tone='promotion'>已开启</SentryBadge>}
                </div>
                <div className='text-[11px] text-muted-foreground'>
                  单条 Body 超过 256 KB 自动截断，SSE 流仅提取关键事件与首尾预览。日常使用建议关闭以保持零内存开销。
                </div>
              </div>
              <Switch
                checked={settings.recordBodyEnabled}
                onCheckedChange={(checked) => updateMutation.mutate({ recordBodyEnabled: checked })}
              />
            </div>

            {paths && (
              <div className='rounded-md border border-border/70 bg-secondary/40 px-3 py-2 font-mono-tabular text-[11px] text-muted-foreground'>
                数据目录：{paths.userDataDir}
              </div>
            )}
          </div>
        </section>

        {/* Section 5: App, Tray & Appearance */}
        <section className='rounded-lg border border-border bg-card'>
          <div className='flex items-center gap-2 border-b border-border px-4 py-3'>
            <IconPalette className='size-4 text-primary' />
            <div>
              <h2 className='text-sm font-semibold text-foreground'>应用行为、系统托盘与外观</h2>
              <p className='text-[11px] text-muted-foreground'>
                配置窗口关闭策略、退出还原策略、自启动及明暗主题
              </p>
            </div>
          </div>

          <div className='space-y-4 p-4'>
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-3'>
              <div className='space-y-1.5'>
                <Label className='text-xs'>点击关闭主窗口时</Label>
                <Select
                  value={settings.closeBehavior}
                  onValueChange={(value) =>
                    value && updateMutation.mutate({ closeBehavior: value as CloseBehavior })
                  }
                >
                  <SelectTrigger className='sentry-debossed h-8 w-full text-xs'>
                    <SelectValue>
                      {settings.closeBehavior === 'minimize_to_tray'
                        ? '最小化到系统托盘'
                        : '直接彻底退出'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='minimize_to_tray' className='text-xs'>
                      最小化到系统托盘
                    </SelectItem>
                    <SelectItem value='quit' className='text-xs'>
                      直接彻底退出
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className='space-y-1.5'>
                <Label className='text-xs'>彻底退出时处理已接管配置</Label>
                <Select
                  value={settings.quitTakeoverPolicy}
                  onValueChange={(value) =>
                    value &&
                    updateMutation.mutate({ quitTakeoverPolicy: value as QuitTakeoverPolicy })
                  }
                >
                  <SelectTrigger className='sentry-debossed h-8 w-full text-xs'>
                    <SelectValue>
                      {settings.quitTakeoverPolicy === 'auto_restore'
                        ? '自动还原原始 base_url（推荐）'
                        : settings.quitTakeoverPolicy === 'prompt'
                          ? '弹窗询问我'
                          : '保持接管直接退出'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='auto_restore' className='text-xs'>
                      自动还原原始 base_url（推荐）
                    </SelectItem>
                    <SelectItem value='prompt' className='text-xs'>
                      弹窗询问我
                    </SelectItem>
                    <SelectItem value='keep' className='text-xs'>
                      保持接管直接退出
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className='space-y-1.5'>
                <Label className='text-xs'>外观主题（Sentry S.C.R.A.P.S.）</Label>
                <Select
                  value={settings.themeMode}
                  onValueChange={(value) => {
                    if (!value) return;
                    const mode = value as ThemeMode;
                    setTheme(mode);
                    queryClient.setQueryData(desktopQueryKeys.settings, {
                      ...settings,
                      themeMode: mode
                    });
                  }}
                >
                  <SelectTrigger className='sentry-debossed h-8 w-full text-xs'>
                    <SelectValue>
                      {settings.themeMode === 'system'
                        ? '跟随系统'
                        : settings.themeMode === 'dark'
                          ? '深色模式'
                          : '浅色模式'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='system' className='text-xs'>
                      跟随系统
                    </SelectItem>
                    <SelectItem value='light' className='text-xs'>
                      浅色模式
                    </SelectItem>
                    <SelectItem value='dark' className='text-xs'>
                      深色模式
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className='divide-y divide-border/70 rounded-md border border-border bg-background/60'>
              <div className='flex items-center justify-between gap-4 px-3.5 py-3'>
                <div>
                  <div className='text-xs font-medium text-foreground'>打开应用时自动启动代理服务</div>
                  <div className='text-[11px] text-muted-foreground'>
                    检测到有效的 config.toml 目标 base_url 时自动监听本地端口
                  </div>
                </div>
                <Switch
                  checked={settings.autoStartProxy}
                  onCheckedChange={(checked) => updateMutation.mutate({ autoStartProxy: checked })}
                />
              </div>

              <div className='flex items-center justify-between gap-4 px-3.5 py-3'>
                <div>
                  <div className='text-xs font-medium text-foreground'>开机自动启动</div>
                  <div className='text-[11px] text-muted-foreground'>
                    登录操作系统时自动拉起 Codex Proxy
                  </div>
                </div>
                <Switch
                  checked={settings.autoLaunch}
                  onCheckedChange={(checked) => updateMutation.mutate({ autoLaunch: checked })}
                />
              </div>

              <div className='flex items-center justify-between gap-4 px-3.5 py-3'>
                <div>
                  <div className='text-xs font-medium text-foreground'>启动时静默最小化到系统托盘</div>
                  <div className='text-[11px] text-muted-foreground'>
                    启动后不弹出主窗口，直接在托盘后台静默服务
                  </div>
                </div>
                <Switch
                  checked={settings.startMinimizedToTray}
                  onCheckedChange={(checked) =>
                    updateMutation.mutate({ startMinimizedToTray: checked })
                  }
                />
              </div>
            </div>
          </div>
        </section>
      </div>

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
              <div className='flex flex-col rounded-md border border-border bg-card'>
                <div className='border-b border-border px-3 py-1.5 text-[11px] font-semibold text-success-content'>
                  快照备份内容（恢复目标）
                </div>
                <pre className='overflow-x-auto p-3 font-mono-tabular text-[11px] leading-relaxed text-foreground'>
                  {backupPreview.snapshotContent}
                </pre>
              </div>
              <div className='flex flex-col rounded-md border border-border bg-card'>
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
