import { join } from 'node:path';
import { utilityProcess } from 'electron';
import { ipcEvents } from '@codex-proxy/contracts/ipc';
import { appSettingsSchema, type AppSettingsUpdate } from '@codex-proxy/contracts/settings';
import type { ProxyStatus } from '@codex-proxy/contracts/proxy';
import { resolveElectronSystemProxy } from './network/system-proxy';
import { respond, RpcClient } from './rpc';
import type { ServiceApi } from './service';

export class Supervisor {
  private child?: Electron.UtilityProcess;
  private rpc?: RpcClient<ServiceApi>;
  private retry?: NodeJS.Timeout;
  private stable?: NodeJS.Timeout;
  private failures = 0;
  private quitting = false;
  private wanted?: boolean;
  private visible = false;
  settings = appSettingsSchema.parse({});
  status: ProxyStatus = {
    running: false,
    state: 'error',
    host: '127.0.0.1',
    port: 8787,
    listenUrl: 'http://127.0.0.1:8787',
    targetBaseUrl: null,
    lastConnectivityCheck: null,
    startedAt: null,
    errorMessage: '代理服务暂不可用',
    errorCode: 'SERVICE_EXIT',
    stats: {
      sessionTotal: 0,
      sessionError: 0,
      sessionSuccess: 0,
      sessionRewritten: 0,
      todayTotal: 0,
      todayError: 0,
      todaySuccess: 0,
      todayRewritten: 0
    }
  };
  constructor(
    private dir: string,
    private emit: (event: string, payload: unknown) => void
  ) {}
  get api() {
    if (!this.rpc) throw new Error('代理进程未连接');
    return this.rpc.api;
  }
  setVisible(show: boolean) {
    this.visible = show;
    this.child?.postMessage({ visible: show });
  }
  async launch() {
    clearTimeout(this.retry);
    const child = (this.child = utilityProcess.fork(join(__dirname, 'service.js'), [this.dir], {
      serviceName: 'Codex Proxy'
    }));
    const rpc = (this.rpc = new RpcClient<ServiceApi>((msg) => child.postMessage(msg, [])));
    child.on('message', (message) => {
      if (this.child !== child) return;
      if (message.reply) rpc.receive(message.reply);
      else if (message.request)
        void respond({ resolve: resolveElectronSystemProxy }, message.request, (reply) => {
          if (child === this.child) child.postMessage({ reply }, []);
        });
      else {
        if (message.event === ipcEvents.proxyStatusChanged) this.status = message.payload;
        this.emit(message.event, message.payload);
      }
    });
    child.once('exit', (code) => {
      rpc.disconnect();
      if (this.child !== child) return;
      this.rpc = undefined;
      this.child = undefined;
      clearTimeout(this.stable);
      if (this.quitting) return;
      const retry = this.failures < 5;
      this.status = {
        ...this.status,
        running: false,
        health: undefined,
        state: 'error',
        startedAt: null,
        errorCode: 'SERVICE_EXIT',
        errorMessage: '代理进程异常退出 (' + code + ')，' + (retry ? '正在重新连接' : '请手动启动')
      };
      this.emit(ipcEvents.proxyStatusChanged, this.status);
      if (retry)
        this.retry = setTimeout(
          () => void this.launch().catch(console.error),
          1000 * 2 ** this.failures++
        );
    });
    try {
      const result = await rpc.api.init(this.wanted);
      this.settings = result.settings;
      this.status = result.status;
      this.wanted = this.status.running || this.status.state === 'waiting_config';
      this.stable = setTimeout(() => {
        this.failures = 0;
      }, 60000);
      this.setVisible(this.visible);
      this.emit(ipcEvents.proxyStatusChanged, this.status);
    } catch (e) {
      child.kill();
      throw e;
    }
  }
  async control(method: 'start' | 'stop' | 'restart') {
    this.wanted = method !== 'stop';
    if (!this.child) {
      if (!this.wanted) {
        clearTimeout(this.retry);
        return this.status;
      }
      this.failures = 0;
      await this.launch();
      return this.status;
    }
    this.status = await this.api[method]();
    return this.status;
  }
  async updateSettings(patch: AppSettingsUpdate) {
    this.settings = await this.api.updateSettings(patch);
    if (this.status.running) this.wanted = true;
    return this.settings;
  }
  async shutdown() {
    this.quitting = true;
    clearTimeout(this.retry);
    clearTimeout(this.stable);
    const child = this.child;
    if (!child) return;
    const timer = setTimeout(() => child.kill(), 2900);
    try {
      await this.api.shutdown();
    } finally {
      clearTimeout(timer);
      child.kill();
    }
  }
}
