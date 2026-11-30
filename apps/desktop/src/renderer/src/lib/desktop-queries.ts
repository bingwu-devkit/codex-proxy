import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LogQueryInput } from '@codex-proxy/contracts/logs';
import { toast } from 'sonner';

export const desktopQueryKeys = {
  proxyStatus: ['proxy', 'status'] as const,
  codexConfig: ['codexConfig', 'inspect'] as const,
  codexBackups: ['codexConfig', 'backups'] as const,
  upstreams: ['upstreams', 'list'] as const,
  rules: ['rules', 'list'] as const,
  discovered: ['rules', 'discovered'] as const,
  profiles: ['profiles', 'list'] as const,
  settings: ['settings', 'get'] as const,
  systemPaths: ['system', 'paths'] as const,
  logsRoot: ['logs', 'query'] as const,
  logsQuery: (filters: Partial<LogQueryInput>) => ['logs', 'query', filters] as const,
  logDetail: (id: string | null) => ['logs', 'detail', id] as const
};

export function useProxyStatus() {
  return useQuery({
    queryKey: desktopQueryKeys.proxyStatus,
    queryFn: () => window.desktop.proxy.status(),
    staleTime: 10_000
  });
}

export function useCodexConfigStatus() {
  return useQuery({
    queryKey: desktopQueryKeys.codexConfig,
    queryFn: () => window.desktop.codexConfig.inspect(),
    staleTime: 10_000
  });
}

export function useCodexBackups() {
  return useQuery({
    queryKey: desktopQueryKeys.codexBackups,
    queryFn: () => window.desktop.codexConfig.listBackups(),
    staleTime: 30_000
  });
}

export function useUpstreams() {
  return useQuery({
    queryKey: desktopQueryKeys.upstreams,
    queryFn: () => window.desktop.upstreams.list(),
    staleTime: 30_000
  });
}

export function useRules() {
  return useQuery({
    queryKey: desktopQueryKeys.rules,
    queryFn: () => window.desktop.rules.list(),
    staleTime: 30_000
  });
}

export function useDiscoveredClients() {
  return useQuery({
    queryKey: desktopQueryKeys.discovered,
    queryFn: () => window.desktop.rules.discoveredList(),
    staleTime: 15_000
  });
}

export function useProfiles() {
  return useQuery({
    queryKey: desktopQueryKeys.profiles,
    queryFn: () => window.desktop.profiles.list(),
    staleTime: 30_000
  });
}

export function useAppSettings() {
  return useQuery({
    queryKey: desktopQueryKeys.settings,
    queryFn: () => window.desktop.settings.get(),
    staleTime: 30_000
  });
}

export function useSystemPaths() {
  return useQuery({
    queryKey: desktopQueryKeys.systemPaths,
    queryFn: () => window.desktop.system.getPaths(),
    staleTime: Infinity
  });
}

export function useLogsQuery(filters: Partial<LogQueryInput>, enabled = true) {
  return useQuery({
    queryKey: desktopQueryKeys.logsQuery(filters),
    queryFn: () => window.desktop.logs.query(filters),
    enabled,
    staleTime: 2_000
  });
}

export function useLogDetail(id: string | null) {
  return useQuery({
    queryKey: desktopQueryKeys.logDetail(id),
    queryFn: () => (id ? window.desktop.logs.getDetail(id) : Promise.resolve(null)),
    enabled: Boolean(id),
    staleTime: 2_000
  });
}

/**
 * Bridges Electron main-process push events into TanStack Query cache.
 * Mounted once in DesktopAppShell.
 */
export function useDesktopEventSync() {
  const queryClient = useQueryClient();

  useEffect(() => {
    let logsInvalidationTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleLogsRefresh = (updatedId?: string) => {
      if (updatedId) {
        void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.logDetail(updatedId) });
      }
      if (logsInvalidationTimer) return;
      logsInvalidationTimer = setTimeout(() => {
        logsInvalidationTimer = null;
        void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.logsRoot });
      }, 150);
    };

    const unsubs = [
      window.desktop.events.onProxyStatusChanged((status) => {
        queryClient.setQueryData(desktopQueryKeys.proxyStatus, status);
      }),
      window.desktop.events.onCodexConfigStateChanged((status) => {
        queryClient.setQueryData(desktopQueryKeys.codexConfig, status);
        void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.codexBackups });
      }),
      window.desktop.events.onUpstreamsUpdated((upstreams) => {
        queryClient.setQueryData(desktopQueryKeys.upstreams, upstreams);
      }),
      window.desktop.events.onProfilesUpdated((profiles) => {
        queryClient.setQueryData(desktopQueryKeys.profiles, profiles);
      }),
      window.desktop.events.onDiscoveredUpdated((clients) => {
        queryClient.setQueryData(desktopQueryKeys.discovered, clients);
      }),
      window.desktop.events.onLogEntryAdded((entry) => {
        scheduleLogsRefresh(entry.id);
      }),
      window.desktop.events.onLogEntryUpdated((entry) => {
        scheduleLogsRefresh(entry.id);
      }),
      window.desktop.events.onTrayMinimizedHint(() => {
        toast.info('Codex Proxy 已最小化至系统托盘并在后台继续运行，右键托盘图标可快速控制或彻底退出。');
      })
    ];

    return () => {
      if (logsInvalidationTimer) clearTimeout(logsInvalidationTimer);
      for (const unsub of unsubs) unsub();
    };
  }, [queryClient]);
}
