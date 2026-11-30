import type { DesktopApi } from '@codex-proxy/contracts/ipc';

declare global {
  interface Window {
    desktop: DesktopApi;
  }
}
