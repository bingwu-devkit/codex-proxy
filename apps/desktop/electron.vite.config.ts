import { resolve } from 'node:path';
import { devtools } from '@tanstack/devtools-vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import routerConfig from './tsr.config.json';

export default defineConfig(({ command }) => ({
  main: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          service: resolve(__dirname, 'src/main/service.ts'),
          database: resolve(__dirname, 'src/main/storage/worker.ts')
        }
      }
    }
  },
  preload: { build: { externalizeDeps: false } },
  renderer: {
    server: { host: '127.0.0.1' },
    resolve: { alias: { '@': resolve(__dirname, 'src/renderer/src') } },
    plugins: [
      {
        name: 'renderer-dev-csp',
        transformIndexHtml(html) {
          if (command !== 'serve') return html;
          return html
            .replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")
            .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:*");
        }
      },
      devtools(),
      tailwindcss(),
      tanstackRouter({
        ...routerConfig,
        routesDirectory: resolve(__dirname, routerConfig.routesDirectory),
        generatedRouteTree: resolve(__dirname, routerConfig.generatedRouteTree)
      }),
      react()
    ]
  }
}));
