import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, shell } from 'electron';
import { registerDataHandlers } from './ipc';

function openExternal(url: string) {
  if (URL.parse(url)?.protocol !== 'https:') return;
  void shell.openExternal(url).catch((error: unknown) => console.error(error));
}

function createWindow() {
  const rendererFile = join(__dirname, '../renderer/index.html');
  const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
  const rendererUrl = new URL(devUrl ?? pathToFileURL(rendererFile));

  function isRendererUrl(url: string): boolean {
    const candidate = URL.parse(url);
    if (!candidate) return false;
    candidate.hash = '';
    return candidate.href === rendererUrl.href;
  }

  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  registerDataHandlers(window.webContents, isRendererUrl);

  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => {
    if (isRendererUrl(event.url)) return;
    event.preventDefault();
    openExternal(event.url);
  });
  window.webContents.on('will-redirect', (event) => {
    if (!isRendererUrl(event.url)) event.preventDefault();
  });
  window.once('ready-to-show', () => window.show());

  const load = devUrl ? window.loadURL(devUrl) : window.loadFile(rendererFile);
  void load.catch((error: unknown) => console.error(error));
}

void app.whenReady().then(() => {
  app.setAppUserModelId('com.bingwu.codexproxy');
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
