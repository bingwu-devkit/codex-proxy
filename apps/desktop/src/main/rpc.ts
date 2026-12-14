// Only used on private ports between the main process, utility and worker.
export type Request = { id: number; method: string; args: unknown[] };
export type Reply = { id: number; value?: unknown; error?: string };
type Method = (...args: never[]) => unknown;
export type Remote<T> = {
  [K in keyof T as T[K] extends Method ? K : never]: T[K] extends (...args: infer P) => infer V
    ? (...args: P) => Promise<Awaited<V>>
    : never;
};

export class RpcClient<T extends object> {
  private next = 0;
  private pending = new Map<number, (reply: Reply) => void>();
  readonly api: Remote<T>;
  constructor(send: (message: Request) => void, timeout = 15000) {
    this.api = new Proxy({} as Remote<T>, {
      get:
        (_, method: string) =>
        (...args: unknown[]) =>
          new Promise((resolve, reject) => {
            const id = ++this.next;
            const timer = setTimeout(
              () => {
                this.pending.delete(id);
                reject(new Error('操作超时 ' + method));
              },
              method === 'exportJson' ? 120000 : timeout
            );
            this.pending.set(id, (reply) => {
              clearTimeout(timer);
              this.pending.delete(id);
              if (reply.error) reject(new Error(reply.error));
              else resolve(reply.value);
            });
            try {
              send({ id, method, args });
            } catch (e) {
              this.receive({ id, error: String(e) });
            }
          })
    });
  }
  receive(reply: Reply) {
    this.pending.get(reply.id)?.(reply);
  }
  disconnect() {
    for (const [id, done] of this.pending) done({ id, error: '服务已断开' });
  }
}
export async function respond(api: object, request: Request, send: (msg: Reply) => void) {
  const { id, method, args } = request;
  try {
    if (!Object.hasOwn(api, method)) throw new Error('未知操作');
    const value = await Reflect.apply(Reflect.get(api, method), api, args);
    send({ id, value });
  } catch (e) {
    send({ id, error: e instanceof Error ? e.message : String(e) });
  }
}
