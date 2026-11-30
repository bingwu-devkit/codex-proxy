import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, HeadContent, Outlet } from '@tanstack/react-router';
import { NuqsAdapter } from 'nuqs/adapters/tanstack-router';
import AppSidebar from '@/components/layout/app-sidebar';
import Header from '@/components/layout/header';
import ThemeProvider from '@/components/themes/theme-provider';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useDesktopEventSync } from '@/lib/desktop-queries';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({ meta: [{ title: 'Codex Proxy' }] }),
  shellComponent: RootLayout,
  component: DesktopAppShell
});

function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider>
        <HeadContent />
        <NuqsAdapter>{children}</NuqsAdapter>
        <Toaster position='bottom-right' richColors />
      </TooltipProvider>
    </ThemeProvider>
  );
}

function DesktopAppShell() {
  useDesktopEventSync();

  return (
    <SidebarProvider defaultOpen>
      <AppSidebar />
      <SidebarInset className='flex h-dvh min-w-0 flex-col overflow-hidden bg-background'>
        <Header />
        <main className='flex min-h-0 flex-1 flex-col overflow-hidden'>
          <Outlet />
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
