import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useLocation } from '@tanstack/react-router';
import {
  IconAlertTriangle,
  IconBrandGithub,
  IconBug,
  IconCopy,
  IconDeviceFloppy,
  IconDownload,
  IconExternalLink,
  IconFileCode,
  IconFolderOpen,
  IconHistory,
  IconInfoCircle,
  IconPalette,
  IconRefresh,
  IconRestore,
  IconRotateClockwise,
  IconShieldLock,
  IconTag,
  IconTerminal2
} from '@tabler/icons-react';
import type { CodexBackupSnapshot } from '@codex-proxy/contracts/codex-config';
import type {
  AppSettings,
  CloseBehavior,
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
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
  useAppInfo,
  useAppSettings,
  useCodexBackups,
  useCodexConfigStatus,
  useSystemPaths,
  useUpdateState
} from '@/lib/desktop-queries';

export const Route = createFileRoute('/settings')({
  component: SettingsPage
});

const LOOPBACK_SET = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const FALLBACK_GITHUB_URL = 'https://github.com/bingwu-devkit/codex-proxy';

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function openExternalUrl(url: string): void {
  void window.desktop.system
    .openExternal({ url })
    .catch((err) => toast.error(err instanceof Error ? err.message : '打开外部链接失败'));
}

function copyBackupUrl(url: string): void {
  void navigator.clipboard.writeText(url).then(() => toast.success(`已复制 ${url}`));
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
      key={`${settings.host}:${settings.port}:${settings.logRetentionLimit}`}
      settings={settings}
    />
  );
}

function SettingsForm({ settings }: { settings: AppSettings }) {
  const queryClient = useQueryClient();
  const { hash } = useLocation();
  const { setTheme } = useTheme();
  const { data: paths } = useSystemPaths();
  const { data: appInfo } = useAppInfo();
  const { data: updateState } = useUpdateState();
  const { data: codex } = useCodexConfigStatus();
  const { data: backups = [] } = useCodexBackups();

  const [host, setHost] = useState(settings.host);
  const [port, setPort] = useState(String(settings.port));
  const [logRetentionLimit, setLogRetentionLimit] = useState(String(settings.logRetentionLimit));

  const [rollbackTarget, setRollbackTarget] = useState<CodexBackupSnapshot | null>(null);

  useEffect(() => {
    if (!hash) return;
    const targetId = hash.replace(/^#/, '');
    if (!targetId) return;
    const raf = requestAnimationFrame(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(raf);
  }, [hash]);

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

  const rollbackBackupMutation = useMutation({
    mutationFn: (id: string) => window.desktop.codexConfig.rollbackBackup(id),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.codexConfig, next);
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.proxyStatus });
      setRollbackTarget(null);
      toast.success('已无损还原该 provider 的 base_url，其余配置未作改动');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '还原 base_url 失败')
  });

  const checkUpdatesMutation = useMutation({
    mutationFn: () => window.desktop.updater.checkForUpdates(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.updateState, next);
      if (next.status === 'not-available') {
        toast.success(`当前已是最新版本（v${next.currentVersion}）`);
      } else if (next.status === 'error' && next.errorMessage) {
        toast.error(next.errorMessage);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '检查更新失败');
    }
  });

  const downloadUpdateMutation = useMutation({
    mutationFn: () => window.desktop.updater.downloadUpdate(),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.updateState, next);
      if (next.status === 'error' && next.errorMessage) {
        toast.error(next.errorMessage);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '下载更新失败');
    }
  });

  const quitAndInstallMutation = useMutation({
    mutationFn: () => window.desktop.updater.quitAndInstall(),
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '重启安装失败');
    }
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

  const saveRetentionLimit = () => {
    const parsedLimit = Number(logRetentionLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 500 || parsedLimit > 10000) {
      toast.error('日志留存条数上限需在 500–10,000 之间');
      return;
    }
    updateMutation.mutate({ logRetentionLimit: parsedLimit });
  };

  const githubUrl = appInfo?.githubUrl ?? FALLBACK_GITHUB_URL;
  const issuesUrl = appInfo?.issuesUrl ?? `${FALLBACK_GITHUB_URL}/issues`;
  const releasesUrl = appInfo?.releasesUrl ?? `${FALLBACK_GITHUB_URL}/releases`;
  const currentVersion = updateState?.currentVersion ?? appInfo?.version;
  const updateStatus = updateState?.status ?? 'idle';
  const targetReleaseUrl = updateState?.releaseUrl ?? releasesUrl;
  const isCheckingUpdates = updateStatus === 'checking' || checkUpdatesMutation.isPending;
  const isDownloadingUpdates = updateStatus === 'downloading' || downloadUpdateMutation.isPending;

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
                配置本地监听地址、端口同步策略与入站请求准入开关（出站请求默认跟随系统网络）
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
                  className='sentry-debossed font-mono-tabular h-8 text-xs'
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
                  className='sentry-debossed font-mono-tabular h-8 text-xs'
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
                    开启后，修改监听端口并重启代理成功时会自动更新已接管的
                    base_url（保留原始备份；遇外部冲突自动中止）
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
                    Codex 配置文件与 base_url 备份
                  </h2>
                  {codex && <ConfigStateBadge state={codex.state} />}
                  {codex?.isCustomPath && <SentryBadge tone='promotion'>自定义路径</SentryBadge>}
                </div>
                <p className='text-[11px] text-muted-foreground'>
                  转发目标完全跟随你本机 Codex 的 config.toml；仅备份并无损改写
                  [model_providers.*].base_url，不修改其他配置项
                </p>
              </div>
            </div>
          </div>

          <div className='space-y-4 p-4'>
            <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background/70 px-3 py-2.5'>
              <span className='font-mono-tabular truncate text-xs text-foreground'>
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
                  <Button size='xs' variant='outline' onClick={() => resetPathMutation.mutate()}>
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
                        <td className='font-mono-tabular px-3 py-2 font-medium text-foreground'>
                          {p.name}
                          {p.isCurrent && (
                            <SentryBadge tone='accent' className='ml-2'>
                              当前激活
                            </SentryBadge>
                          )}
                        </td>
                        <td className='font-mono-tabular px-3 py-2 text-[11px] text-muted-foreground'>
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

            {/* Historical base_url backup records */}
            <div className='overflow-hidden rounded-md border border-border bg-background/60'>
              <div className='flex items-center justify-between border-b border-border bg-secondary/45 px-3 py-1.5'>
                <div className='flex items-center gap-1.5 text-[11px] font-semibold text-foreground'>
                  <IconHistory className='size-3.5 text-primary' />
                  base_url 历史备份记录
                </div>
                <SentryBadge tone='neutral'>{backups.length} / 20</SentryBadge>
              </div>
              {backups.length === 0 ? (
                <div className='px-3 py-5 text-center text-xs text-muted-foreground'>
                  尚未产生备份记录，首次启用 base_url 接管前会自动记录原始地址。
                </div>
              ) : (
                <table className='w-full border-collapse text-left text-xs'>
                  <thead>
                    <tr className='border-b border-border text-[11px] font-medium text-muted-foreground'>
                      <th className='px-3 py-2'>最近记录时间</th>
                      <th className='px-3 py-2'>Provider / 备份 base_url</th>
                      <th className='px-3 py-2 text-right'>操作</th>
                    </tr>
                  </thead>
                  <tbody className='divide-y divide-border/60'>
                    {backups.map((snap) => (
                      <tr key={snap.id} className='hover:bg-accent/40'>
                        <td className='font-mono-tabular px-3 py-2 text-[11px] whitespace-nowrap text-muted-foreground'>
                          {formatDateTime(snap.createdAt)}
                        </td>
                        <td className='px-3 py-2'>
                          <span className='font-mono-tabular font-medium text-foreground'>
                            [{snap.providerName}]
                          </span>
                          <span className='font-mono-tabular ml-2 text-[11px] text-muted-foreground'>
                            {snap.originalBaseUrl}
                          </span>
                        </td>
                        <td
                          aria-label='备份操作'
                          className='px-3 py-2 text-right whitespace-nowrap'
                        >
                          <div className='inline-flex items-center gap-1.5'>
                            <Button
                              size='xs'
                              variant='outline'
                              onClick={() => copyBackupUrl(snap.originalBaseUrl)}
                            >
                              <IconCopy className='size-3' />
                              复制
                            </Button>
                            <Button
                              size='xs'
                              variant='destructive-soft'
                              onClick={() => setRollbackTarget(snap)}
                            >
                              <IconRestore className='size-3' />
                              还原 base_url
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

        {/* Section 3: Logs & Privacy */}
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
                  className='sentry-debossed font-mono-tabular h-8 text-xs'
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
                  单条 Body 超过 256 KB 自动截断，SSE
                  流仅提取关键事件与首尾预览。日常使用建议关闭以保持零内存开销。
                </div>
              </div>
              <Switch
                checked={settings.recordBodyEnabled}
                onCheckedChange={(checked) => updateMutation.mutate({ recordBodyEnabled: checked })}
              />
            </div>

            {paths && (
              <div className='font-mono-tabular rounded-md border border-border/70 bg-secondary/40 px-3 py-2 text-[11px] text-muted-foreground'>
                数据目录：{paths.userDataDir}
              </div>
            )}
          </div>
        </section>

        {/* Section 4: App, Tray & Appearance */}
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
                  <div className='text-xs font-medium text-foreground'>
                    打开应用时自动启动代理服务
                  </div>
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
                  <div className='text-xs font-medium text-foreground'>
                    启动时静默最小化到系统托盘
                  </div>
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

        {/* Section 5: About, GitHub Links & Auto Updates */}
        <section id='about-updates' className='rounded-lg border border-border bg-card'>
          <div className='flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3'>
            <div className='flex items-center gap-2'>
              <IconInfoCircle className='size-4 text-primary' />
              <div>
                <div className='flex flex-wrap items-center gap-2'>
                  <h2 className='text-sm font-semibold text-foreground'>关于与版本更新</h2>
                  {currentVersion && (
                    <SentryBadge tone='neutral' className='font-mono-tabular'>
                      v{currentVersion}
                    </SentryBadge>
                  )}
                  {updateStatus === 'available' && updateState?.latestVersion && (
                    <SentryBadge tone='promotion'>
                      发现新版本 v{updateState.latestVersion}
                    </SentryBadge>
                  )}
                  {updateStatus === 'downloaded' && updateState?.latestVersion && (
                    <SentryBadge tone='success'>
                      更新已就绪 v{updateState.latestVersion}
                    </SentryBadge>
                  )}
                  {updateStatus === 'not-available' && (
                    <SentryBadge tone='success'>已是最新版本</SentryBadge>
                  )}
                  {updateStatus === 'unsupported' && (
                    <SentryBadge tone='neutral'>开发模式</SentryBadge>
                  )}
                </div>
                <p className='text-[11px] text-muted-foreground'>
                  通过 GitHub Releases 检查与安装正式版更新（默认复用本机系统网络）
                </p>
              </div>
            </div>
          </div>

          <div className='space-y-4 p-4'>
            {/* GitHub repository & links */}
            <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background/70 px-3 py-2.5'>
              <div className='flex min-w-0 items-center gap-2'>
                <IconBrandGithub className='size-4 shrink-0 text-foreground' />
                <span className='font-mono-tabular truncate text-xs text-foreground'>
                  {githubUrl}
                </span>
              </div>
              <div className='flex flex-wrap items-center gap-1.5'>
                <Button size='xs' variant='outline' onClick={() => openExternalUrl(githubUrl)}>
                  <IconBrandGithub className='size-3.5' />
                  GitHub 仓库
                </Button>
                <Button size='xs' variant='outline' onClick={() => openExternalUrl(issuesUrl)}>
                  <IconBug className='size-3.5' />
                  问题反馈
                </Button>
                <Button size='xs' variant='outline' onClick={() => openExternalUrl(releasesUrl)}>
                  <IconTag className='size-3.5' />
                  版本发布
                </Button>
              </div>
            </div>

            {/* Auto check toggle */}
            <div className='flex items-center justify-between gap-4 rounded-md border border-border bg-background/60 px-3.5 py-3'>
              <div>
                <div className='text-xs font-medium text-foreground'>启动时自动检查更新</div>
                <div className='text-[11px] text-muted-foreground'>
                  开启后，应用启动时静默检查 GitHub 正式版更新，仅提醒而不自动下载安装包
                </div>
              </div>
              <Switch
                checked={settings.autoCheckUpdates}
                onCheckedChange={(checked) => updateMutation.mutate({ autoCheckUpdates: checked })}
              />
            </div>

            {/* Update action bar */}
            <div className='space-y-3 rounded-md border border-border bg-background/60 p-3.5'>
              <div className='flex flex-wrap items-center justify-between gap-3'>
                <div className='space-y-0.5'>
                  <div className='text-xs font-medium text-foreground'>
                    {updateStatus === 'checking'
                      ? '正在连接 GitHub Releases 检查更新...'
                      : updateStatus === 'available' && updateState?.latestVersion
                        ? `检测到新版本 v${updateState.latestVersion}`
                        : updateStatus === 'downloading'
                          ? `正在下载 v${updateState?.latestVersion ?? ''} 安装包...`
                          : updateStatus === 'downloaded' && updateState?.latestVersion
                            ? `v${updateState.latestVersion} 已下载完成，可立即重启安装`
                            : updateStatus === 'not-available'
                              ? `当前版本 v${currentVersion} 已是最新正式版`
                              : updateStatus === 'unsupported'
                                ? '当前运行在开发模式，未启用应用内自动更新'
                                : updateStatus === 'error'
                                  ? '更新检查或下载未能完成'
                                  : currentVersion
                                    ? `当前版本 v${currentVersion}`
                                    : '正在读取当前版本'}
                  </div>
                  <div className='font-mono-tabular text-[11px] text-muted-foreground'>
                    {updateState?.lastCheckedAt
                      ? `上次检查时间：${formatDateTime(updateState.lastCheckedAt)}`
                      : '尚未在本次运行中检查更新'}
                  </div>
                </div>

                <div className='flex flex-wrap items-center gap-2'>
                  {updateStatus === 'available' && (
                    <>
                      <Button
                        size='sm'
                        onClick={() => downloadUpdateMutation.mutate()}
                        disabled={isDownloadingUpdates}
                      >
                        <IconDownload className='size-3.5' />
                        下载更新
                      </Button>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => checkUpdatesMutation.mutate()}
                        disabled={isCheckingUpdates}
                      >
                        <IconRefresh className='size-3.5' />
                        重新检查
                      </Button>
                    </>
                  )}

                  {updateStatus === 'downloading' && (
                    <Button size='sm' disabled>
                      <IconDownload className='size-3.5 animate-pulse' />
                      正在下载...
                    </Button>
                  )}

                  {updateStatus === 'downloaded' && (
                    <Button
                      size='sm'
                      onClick={() => quitAndInstallMutation.mutate()}
                      disabled={quitAndInstallMutation.isPending}
                    >
                      <IconRotateClockwise className='size-3.5' />
                      立即重启并安装
                    </Button>
                  )}

                  {updateStatus === 'error' && (
                    <>
                      {updateState?.latestVersion ? (
                        <Button
                          size='sm'
                          onClick={() => downloadUpdateMutation.mutate()}
                          disabled={isDownloadingUpdates}
                        >
                          <IconDownload className='size-3.5' />
                          重试下载
                        </Button>
                      ) : null}
                      <Button
                        size='sm'
                        variant={updateState?.latestVersion ? 'outline' : 'default'}
                        onClick={() => checkUpdatesMutation.mutate()}
                        disabled={isCheckingUpdates}
                      >
                        <IconRefresh className='size-3.5' />
                        重试检查
                      </Button>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => openExternalUrl(targetReleaseUrl)}
                      >
                        <IconExternalLink className='size-3.5' />
                        前往 Releases 手动下载
                      </Button>
                    </>
                  )}

                  {updateStatus === 'unsupported' && (
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => openExternalUrl(releasesUrl)}
                    >
                      <IconExternalLink className='size-3.5' />
                      前往 GitHub Releases
                    </Button>
                  )}

                  {(updateStatus === 'idle' ||
                    updateStatus === 'not-available' ||
                    updateStatus === 'checking') && (
                    <Button
                      size='sm'
                      variant='outline'
                      onClick={() => checkUpdatesMutation.mutate()}
                      disabled={isCheckingUpdates}
                    >
                      <IconRefresh
                        className={`size-3.5 ${isCheckingUpdates ? 'animate-spin' : ''}`}
                      />
                      {isCheckingUpdates ? '正在检查...' : '检查更新'}
                    </Button>
                  )}
                </div>
              </div>

              {/* Download progress bar */}
              {updateStatus === 'downloading' && updateState?.progress && (
                <div className='space-y-1.5 border-t border-border/60 pt-3'>
                  <div className='font-mono-tabular flex items-center justify-between text-[11px] text-muted-foreground'>
                    <span>
                      {formatBytes(updateState.progress.transferred)} /{' '}
                      {formatBytes(updateState.progress.total)}
                    </span>
                    <span>
                      {Math.round(updateState.progress.percent)}% ·{' '}
                      {formatBytes(updateState.progress.bytesPerSecond)}/s
                    </span>
                  </div>
                  <Progress value={updateState.progress.percent} />
                </div>
              )}

              {/* Unsupported (dev mode) banner */}
              {updateStatus === 'unsupported' && (
                <SentryAlertBanner
                  tone='info'
                  title='开发模式下不支持应用内自动更新'
                  description='仅通过官方安装包安装的正式构建支持应用内检测与安装；你仍可通过上方链接访问 GitHub 仓库与 Releases 页面。'
                />
              )}

              {/* Error banner */}
              {updateState?.errorMessage && (
                <SentryAlertBanner
                  tone='danger'
                  title='自动更新遇到问题'
                  description={updateState.errorMessage}
                />
              )}

              {/* Release notes preview */}
              {(updateStatus === 'available' ||
                updateStatus === 'downloading' ||
                updateStatus === 'downloaded') &&
                updateState?.latestVersion && (
                  <div className='overflow-hidden rounded-md border border-border bg-card'>
                    <div className='flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/45 px-3 py-1.5'>
                      <div className='flex items-center gap-2 text-[11px] font-semibold text-foreground'>
                        <span className='font-mono-tabular'>v{updateState.latestVersion}</span>
                        {updateState.releaseDate && (
                          <span className='font-mono-tabular font-normal text-muted-foreground'>
                            发布于 {formatDateTime(updateState.releaseDate)}
                          </span>
                        )}
                      </div>
                      <Button
                        size='xs'
                        variant='ghost'
                        onClick={() => openExternalUrl(targetReleaseUrl)}
                      >
                        <IconExternalLink className='size-3' />
                        在 GitHub 查看完整说明
                      </Button>
                    </div>
                    <div className='max-h-48 overflow-y-auto px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground'>
                      {updateState.releaseNotes ??
                        '该版本未内嵌文本说明，请点击右上角链接前往 GitHub Release 查看完整更新日志。'}
                    </div>
                  </div>
                )}
            </div>
          </div>
        </section>
      </div>

      {/* Rollback Confirmation (single-line base_url preview) */}
      <AlertDialog
        open={Boolean(rollbackTarget)}
        onOpenChange={(o) => !o && setRollbackTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className='flex items-center gap-2'>
              <IconAlertTriangle className='size-4 text-warning-content' />
              确认还原 base_url？
            </AlertDialogTitle>
            <AlertDialogDescription>
              仅无损替换目标区块中的 base_url 这一行，不会改动文件中其他
              provider、模型、MCP、项目配置或注释。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {rollbackTarget && (
            <div className='space-y-2 rounded-md border border-border bg-background/70 p-3 text-xs'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground'>目标区块</span>
                <span className='font-mono-tabular font-semibold text-foreground'>
                  [model_providers.{rollbackTarget.providerName}]
                </span>
              </div>
              <div className='flex items-start justify-between gap-2 border-t border-border/60 pt-2'>
                <span className='shrink-0 text-muted-foreground'>当前 base_url</span>
                <span className='font-mono-tabular text-right text-[11px] break-all text-muted-foreground'>
                  {codex?.providers.find((p) => p.name === rollbackTarget.providerName)?.baseUrl ??
                    '（当前 config.toml 中未找到该区块）'}
                </span>
              </div>
              <div className='flex items-start justify-between gap-2 border-t border-border/60 pt-2'>
                <span className='shrink-0 text-muted-foreground'>恢复目标</span>
                <span className='font-mono-tabular text-right text-[11px] font-medium break-all text-success-content'>
                  {rollbackTarget.originalBaseUrl}
                </span>
              </div>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => rollbackTarget && rollbackBackupMutation.mutate(rollbackTarget.id)}
            >
              确认仅还原 base_url
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
