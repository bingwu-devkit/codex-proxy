import { TanStackDevtools } from '@tanstack/react-devtools';
import { formDevtoolsPlugin } from '@tanstack/react-form-devtools';
import { hotkeysDevtoolsPlugin } from '@tanstack/react-hotkeys-devtools';
import type { QueryClient } from '@tanstack/react-query';
import { ReactQueryDevtoolsPanel } from '@tanstack/react-query-devtools';
import { createRootRouteWithContext, HeadContent, Outlet } from '@tanstack/react-router';
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools';
import { NuqsAdapter } from 'nuqs/adapters/tanstack-router';
import { ActiveThemeProvider } from '@/components/themes/active-theme';
import ThemeProvider from '@/components/themes/theme-provider';
import { Toaster } from '@/components/ui/sonner';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({ meta: [{ title: 'Codex Proxy' }] }),
  shellComponent: RootLayout,
  component: Outlet
});

function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <ActiveThemeProvider>
        <HeadContent />
        <NuqsAdapter>{children}</NuqsAdapter>
        <Toaster />
      </ActiveThemeProvider>
      <TanStackDevtools
        config={{ position: 'bottom-left' }}
        plugins={[
          { name: 'TanStack Router', render: <TanStackRouterDevtoolsPanel /> },
          { name: 'TanStack Query', render: <ReactQueryDevtoolsPanel /> },
          formDevtoolsPlugin(),
          hotkeysDevtoolsPlugin()
        ]}
      />
    </ThemeProvider>
  );
}
