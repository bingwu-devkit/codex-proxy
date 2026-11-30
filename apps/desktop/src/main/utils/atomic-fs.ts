import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function ensureDir(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function atomicWriteFileSync(filePath: string, content: string | Buffer): void {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tempPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);

  try {
    fs.writeFileSync(tempPath, content);
    try {
      fs.renameSync(tempPath, filePath);
    } catch (error) {
      // On Windows, rename over an open/locked file can occasionally throw EPERM/EACCES.
      // Fallback to copy + unlink while keeping the write as safe as possible.
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'EPERM' || code === 'EACCES' || code === 'EXDEV') {
        fs.copyFileSync(tempPath, filePath);
        fs.rmSync(tempPath, { force: true });
      } else {
        throw error;
      }
    }
  } finally {
    if (fs.existsSync(tempPath)) {
      fs.rmSync(tempPath, { force: true });
    }
  }
}

export function readJsonFileSync<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeJsonFileSync(filePath: string, data: unknown): void {
  atomicWriteFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`);
}
