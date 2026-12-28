import { chmodSync, mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import path from 'node:path';

export const fileStorageRoot = path.resolve(process.env.FILE_STORAGE_DIR?.trim() || path.join(process.cwd(), '.private-storage'));
export const incomingUploadDir = path.join(fileStorageRoot, '.incoming');

if (fileStorageRoot === path.parse(fileStorageRoot).root) {
  throw new Error('FILE_STORAGE_DIR must point to a dedicated storage directory, not a filesystem root.');
}

mkdirSync(incomingUploadDir, { recursive: true, mode: 0o700 });
if (process.platform !== 'win32') {
  chmodSync(fileStorageRoot, 0o700);
  chmodSync(incomingUploadDir, 0o700);
}

export function resolveStoragePath(key: string): string {
  const resolved = path.resolve(fileStorageRoot, key);
  if (!resolved.startsWith(`${fileStorageRoot}${path.sep}`)) throw new Error('Invalid stored file path.');
  return resolved;
}

export async function removeStoredFile(key: string): Promise<void> {
  try {
    await unlink(resolveStoragePath(key));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
