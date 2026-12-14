import { parentPort, workerData } from 'node:worker_threads';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { respond } from '../rpc';
import { DATABASE_BUDGET, LogDatabase, type Filters, type Batch } from './database';

const { dir, limit: initial } = workerData as { dir: string; limit: number };
let limit = initial;
let db: LogDatabase;
let degraded = false;
function open(recover = true) {
  mkdirSync(dir, { recursive: true });
  return new LogDatabase(join(dir, 'requests.sqlite'), limit, recover);
}
function fallback(error: unknown) {
  console.error('日志数据库不可用，切换到内存摘要', String(error));
  try {
    db?.close();
  } catch {}
  db = new LogDatabase(':memory:', 500);
  degraded = true;
}
try {
  db = open();
} catch (e) {
  fallback(e);
}
const timer = setInterval(() => {
  try {
    if (degraded) {
      const disk = open(false);
      try {
        disk.write(db.snapshot());
      } catch (e) {
        disk.close();
        throw e;
      }
      db.close();
      db = disk;
      degraded = false;
    } else db.maintain();
  } catch (e) {
    if (!degraded) fallback(e);
  }
}, 30000);

const info = () => ({ degraded, bytes: db.bytes, ...db.today() });
const api = {
  info,
  write(batch: Batch) {
    try {
      db.write(batch);
    } catch (e) {
      if (degraded) throw e;
      fallback(e);
      db.write(batch);
    }
    if (!degraded && db.bytes > DATABASE_BUDGET) {
      try {
        db.cleanup();
      } catch (e) {
        fallback(e);
      }
    }
    return info();
  },
  query: (input: Filters) => db.query(input),
  detail: (id: string) => db.detail(id),
  exportJson: (input: Filters, path: string) => db.exportJson(input, path),
  setLimit(value: number) {
    limit = value;
    if (!degraded) db.setLimit(limit);
  },
  clear(stats: boolean) {
    if (degraded) throw new Error('数据库暂不可用，无法清空磁盘日志');
    db.clear(stats);
    return info();
  },
  close() {
    clearInterval(timer);
    db.close();
  }
};
export type DatabaseApi = typeof api;
parentPort!.on(
  'message',
  (msg) => void respond(api, msg, (reply) => parentPort!.postMessage(reply, []))
);
