import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import type {
  LogEntryDetail,
  LogEntrySummary,
  LogQueryInput,
  LogQueryResult
} from '@codex-proxy/contracts/logs';
import { toSummary } from './entry';

export type Filters = Partial<LogQueryInput>;
export type Batch = { entries: LogEntryDetail[]; minutes: Minute[] };
export interface Minute {
  time: number;
  total: number;
  rewritten: number;
  ok: number;
  other: number;
  client: number;
  server: number;
}
const day = 86400000;
export const DATABASE_BUDGET = 512 * 1024 * 1024;

function where(input: Filters) {
  const conditions: string[] = [];
  const args: SQLInputValue[] = [];
  if (input.ruleId === '__unknown__') conditions.push('unknownClient=1');
  else if (input.ruleId && input.ruleId !== 'all') {
    conditions.push('rule=?');
    args.push(input.ruleId);
  }
  if (input.action && input.action !== 'all') {
    conditions.push('action=?');
    args.push(input.action);
  }
  const groups = {
    all: '',
    '2xx': "state='completed' AND code BETWEEN 200 AND 299",
    '4xx': 'code BETWEEN 400 AND 499',
    '5xx': 'code>=500',
    error: "(state='error' OR code>=400)"
  };
  if (input.statusGroup && groups[input.statusGroup]) conditions.push(groups[input.statusGroup]);
  if (input.search?.trim()) {
    conditions.push('instr(search,?)>0');
    args.push(input.search.trim().toLowerCase());
  }
  return { sql: conditions.length ? ' WHERE ' + conditions.join(' AND ') : '', args };
}

export class LogDatabase {
  private db: DatabaseSync;
  private lastCleanup = 0;

  private persist;
  private saveBody;
  private deleteBody;
  private minute;
  constructor(
    readonly file: string,
    private limit: number,
    recover = true
  ) {
    const db = (this.db = new DatabaseSync(file));
    try {
      db.exec(`PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=1500;
 PRAGMA foreign_keys=ON; PRAGMA journal_size_limit=8388608;
 CREATE TABLE IF NOT EXISTS logs(
 id TEXT PRIMARY KEY, time INTEGER, rule TEXT, unknownClient INTEGER, action TEXT,
 code INTEGER,state TEXT,search TEXT,summary TEXT,meta TEXT);
 CREATE INDEX IF NOT EXISTS recent ON logs(time);
 CREATE INDEX IF NOT EXISTS client ON logs(rule,time DESC);
 CREATE INDEX IF NOT EXISTS action_index ON logs(action,time DESC);
 CREATE TABLE IF NOT EXISTS bodies(id TEXT PRIMARY KEY REFERENCES logs(id) ON DELETE CASCADE, payload TEXT);
 CREATE TABLE IF NOT EXISTS minutes(time INTEGER PRIMARY KEY,total INTEGER,rewritten INTEGER,ok INTEGER,client INTEGER,server INTEGER,other INTEGER);`);
      this.persist =
        db.prepare(`INSERT INTO logs VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
 code=excluded.code,state=excluded.state,search=excluded.search,summary=excluded.summary,meta=excluded.meta`);
      this.deleteBody = db.prepare('DELETE FROM bodies WHERE id=?');
      this.saveBody = db.prepare('INSERT OR REPLACE INTO bodies VALUES(?,?)');
      this.minute =
        db.prepare(`INSERT INTO minutes VALUES(?,?,?,?,?,?,?) ON CONFLICT(time) DO UPDATE SET
 total=total+excluded.total, rewritten=rewritten+excluded.rewritten, ok=ok+excluded.ok, client=client+excluded.client, server=server+excluded.server,other=other+excluded.other`);
      if (recover)
        db.exec(`BEGIN IMMEDIATE;
 UPDATE minutes SET server=server+max(0,total-ok-client-server-other) WHERE total>ok+client+server+other;
 UPDATE logs SET state='error',summary=json_set(summary,'$.status','error','$.errorMessage','代理上次意外退出') WHERE state='pending';
 COMMIT;`);
      this.cleanup();
    } catch (e) {
      db.close();
      throw e;
    }
  }
  close() {
    this.db.close();
  }
  get bytes() {
    return Number(
      this.db
        .prepare('SELECT page_count * page_size AS size FROM pragma_page_count,pragma_page_size')
        .get()?.size
    );
  }
  setLimit(limit: number) {
    this.limit = limit;
    this.cleanup();
  }
  private trim() {
    const count = Number(this.db.prepare('SELECT count(*) n FROM logs').get()?.n);
    if (count > this.limit)
      this.db
        .prepare(
          'DELETE FROM logs WHERE rowid IN (SELECT rowid FROM logs ORDER BY time,rowid LIMIT ?)'
        )
        .run(count - this.limit);
  }
  cleanup() {
    const db = this.db;
    const now = Date.now();
    db.prepare('DELETE FROM minutes WHERE time<?').run(now - 30 * day);
    db.prepare('DELETE FROM logs WHERE time<?').run(now - 7 * day);
    this.trim();
    if (this.file !== ':memory:' && this.bytes > DATABASE_BUDGET) {
      const used = db.prepare(
        'SELECT (page_count-freelist_count)*page_size AS size FROM pragma_page_count,pragma_page_size,pragma_freelist_count'
      );
      while (Number(used.get()?.size) > DATABASE_BUDGET * 0.9) {
        if (
          !db
            .prepare(
              'DELETE FROM logs WHERE rowid IN (SELECT rowid FROM logs ORDER BY time LIMIT 256)'
            )
            .run().changes
        )
          break;
      }
      db.exec('PRAGMA incremental_vacuum; PRAGMA wal_checkpoint(PASSIVE)');
    }
    this.lastCleanup = now;
  }
  maintain() {
    if (Date.now() - this.lastCleanup >= 300000) this.cleanup();
  }
  write({ entries, minutes }: Batch) {
    const db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const entry of entries) {
        const summary = toSummary(entry);
        const { id, ruleId, action, statusCode, status, timestamp, isUnknownClient } = summary;
        const {
          requestHeadersBefore,
          requestHeadersAfter,
          responseHeaders,
          headerDiff,
          requestBody,
          responseBody,
          sseSummary,
          requestBodyTruncated,
          responseBodyTruncated
        } = entry;
        const memory = this.file === ':memory:';
        const meta = memory
          ? {
              requestHeadersBefore: {},
              requestHeadersAfter: {},
              responseHeaders: {},
              headerDiff: [],
              requestBodyTruncated: false,
              responseBodyTruncated: false
            }
          : {
              requestHeadersBefore,
              requestHeadersAfter,
              responseHeaders,
              headerDiff,
              requestBodyTruncated,
              responseBodyTruncated
            };
        if (memory) summary.bodyRecorded = false;
        const search = [
          entry.path,
          entry.upstreamUrl,
          entry.clientLabel,
          entry.ruleName,
          entry.modelBefore,
          entry.modelAfter,
          entry.requestId,
          entry.originator,
          entry.userAgent,
          entry.errorMessage
        ]
          .join(' ')
          .toLowerCase();
        this.persist.run(
          id,
          Date.parse(timestamp),
          ruleId,
          Number(isUnknownClient),
          action,
          statusCode,
          status,
          search,
          JSON.stringify(summary),
          JSON.stringify(meta)
        );
        if (!memory && (requestBody !== null || responseBody !== null || sseSummary))
          this.saveBody.run(id, JSON.stringify({ requestBody, responseBody, sseSummary }));
        else if (!entry.bodyRecorded && entry.status !== 'pending') this.deleteBody.run(id);
      }
      for (const m of minutes)
        this.minute.run(m.time, m.total, m.rewritten, m.ok, m.client, m.server, m.other);
      this.trim();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  today() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const r = this.db
      .prepare(
        'SELECT sum(total-ok-other-client-server) pending,sum(total) total,sum(rewritten) rewritten,sum(ok) ok,sum(client+server) errors FROM minutes WHERE time>=?'
      )
      .get(start.valueOf())!;
    return {
      todayPending: Math.max(0, Number(r.pending)),
      todayTotal: Number(r.total),
      todaySuccess: Number(r.ok),
      todayRewritten: Number(r.rewritten),
      todayError: Number(r.errors)
    };
  }
  query(input: Filters = {}): LogQueryResult {
    const { sql, args } = where(input);
    const db = this.db;
    const items = db
      .prepare('SELECT summary FROM logs' + sql + ' ORDER BY time DESC,rowid DESC LIMIT ? OFFSET ?')
      .all(...args, input.limit ?? 200, input.offset ?? 0)
      .map((r) => JSON.parse(String(r.summary)) as LogEntrySummary);
    const total = Number(db.prepare('SELECT count(*) AS n FROM logs' + sql).get(...args)?.n);
    const span = 300000;
    const start = Math.floor(Date.now() / span) * span - 23 * span;
    const buckets = Array.from({ length: 24 }, (_, i) => {
      const timestamp = start + i * span;
      return {
        timestamp,
        label: new Date(timestamp).toTimeString().slice(0, 5),
        ok: 0,
        clientErr: 0,
        serverErr: 0
      };
    });
    const rows = sql
      ? db
          .prepare(
            `SELECT CAST(time/? AS INTEGER) AS slot,sum(state='completed' AND code BETWEEN 200 AND 299) ok,
 sum(state='completed' AND code BETWEEN 400 AND 499) client,sum(state='error' OR code>=500) server FROM logs` +
              sql +
              ' AND time>=? GROUP BY slot'
          )
          .all(span, ...args, start)
      : db
          .prepare(
            'SELECT CAST(time/? AS INTEGER) AS slot,sum(ok) ok,sum(client) client,sum(server) server FROM minutes WHERE time>=? GROUP BY slot'
          )
          .all(span, start);
    for (const r of rows) {
      const bucket = buckets[Number(r.slot) - start / span];
      if (bucket)
        Object.assign(bucket, {
          ok: Number(r.ok),
          clientErr: Number(r.client),
          serverErr: Number(r.server)
        });
    }
    return { items, total, buckets };
  }
  private decode(r: Record<string, unknown>): LogEntryDetail {
    return {
      ...JSON.parse(String(r.summary)),
      ...JSON.parse(String(r.meta)),
      requestBody: null,
      responseBody: null,
      sseSummary: null,
      ...(r.payload ? JSON.parse(String(r.payload)) : {})
    };
  }
  detail(id: string) {
    const row = this.db
      .prepare('SELECT summary,meta,payload FROM logs LEFT JOIN bodies USING(id) WHERE id=?')
      .get(id);
    return row ? this.decode(row) : null;
  }
  exportJson(input: Filters, path: string) {
    const { sql, args } = where(input);
    const tmp = path + '.' + randomUUID() + '.tmp';
    let count = 0;
    try {
      const fd = fs.openSync(tmp, 'wx');
      try {
        fs.writeFileSync(fd, '[\n');
        for (const r of this.db
          .prepare(
            'SELECT summary,meta,payload FROM logs LEFT JOIN bodies USING(id)' +
              sql +
              ' ORDER BY time DESC,logs.rowid DESC'
          )
          .iterate(...args)) {
          fs.writeFileSync(fd, (count ? ',\n' : '') + JSON.stringify(this.decode(r)));
          count++;
        }
        fs.writeFileSync(fd, '\n]\n');
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, path);
      return count;
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
  }
  snapshot(): Batch {
    const minutes = this.db
      .prepare('SELECT * FROM minutes')
      .all()
      .map((r) => ({
        time: Number(r.time),
        total: Number(r.total),
        rewritten: Number(r.rewritten),
        ok: Number(r.ok),
        client: Number(r.client),
        other: Number(r.other),
        server: Number(r.server)
      }));
    const entries = this.db
      .prepare('SELECT summary,meta FROM logs')
      .all()
      .map((row) => this.decode(row));
    return { minutes, entries };
  }
  clear(stats: boolean) {
    this.db.exec(
      'BEGIN IMMEDIATE; DELETE FROM logs;' + (stats ? 'DELETE FROM minutes;' : '') + 'COMMIT;'
    );
  }
}
