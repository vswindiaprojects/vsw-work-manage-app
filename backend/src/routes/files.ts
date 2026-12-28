import { createReadStream, mkdirSync } from 'node:fs';
import { chmod, open, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import type { RowDataPacket } from 'mysql2';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessProject, canManageProjectId } from '../services/projectAccess.js';
import { incomingUploadDir, removeStoredFile, resolveStoragePath } from '../services/fileStorage.js';

const router = Router();
router.use(authenticate);

const MAX_FILE_MB = 25;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
const MANAGER_ROLES = ['super_admin', 'company_admin', 'project_manager'];
const UPLOAD_ROLES = [...MANAGER_ROLES, 'team_leader', 'employee'];
const PREVIEWABLE_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const allowedMimeTypes: Record<string, string[]> = {
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.gif': ['image/gif'],
  '.webp': ['image/webp'],
  '.pdf': ['application/pdf'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip', 'application/octet-stream'],
  '.xls': ['application/vnd.ms-excel', 'application/octet-stream'],
  '.csv': ['text/csv', 'application/vnd.ms-excel', 'text/plain', 'application/octet-stream'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', 'application/octet-stream'],
  '.doc': ['application/msword', 'application/octet-stream'],
  '.txt': ['text/plain', 'application/octet-stream'],
};
const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => {
      try {
        mkdirSync(incomingUploadDir, { recursive: true, mode: 0o700 });
      } catch (error) {
        callback(error as Error, '');
        return;
      }
      callback(null, incomingUploadDir);
    },
    filename: (_req, _file, callback) => callback(null, randomUUID()),
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 4, fieldSize: 8192 },
});

type ModuleUser = { id: number; companyId: number | null; role: string };
const currentUser = (req: Request) => req.user as ModuleUser;

function handleUpload(req: Request, res: Response, next: NextFunction) {
  upload.single('file')(req, res, (error: unknown) => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `File exceeds the ${MAX_FILE_MB} MB size limit.` });
      return res.status(400).json({ error: error.code === 'LIMIT_UNEXPECTED_FILE' ? 'Upload one file using the "file" field.' : `Upload failed: ${error.message}` });
    }
    return res.status(400).json({ error: 'Upload failed. Choose a single valid file to upload.' });
  });
}

function normalizedMime(value: string) {
  return (value || '').toLowerCase().split(';')[0].trim();
}

function isAllowedFile(extension: string, mimeType: string) {
  return Boolean(allowedMimeTypes[extension]?.includes(mimeType));
}

function cleanOriginalName(raw: string, extension: string) {
  // Browsers send UTF-8 filenames that busboy decodes as latin1; convert back when valid.
  let name = raw;
  if (/[^\x00-\x7f]/.test(name)) {
    const converted = Buffer.from(name, 'latin1').toString('utf8');
    if (!converted.includes('\uFFFD')) name = converted;
  }
  name = name.replaceAll('\\', '/').split('/').pop() ?? '';
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
  return name || `file${extension}`;
}

function isProbablyText(buffer: Buffer) {
  if (!buffer.length) return false;
  let end = buffer.length;
  let trimmed = 0;
  while (trimmed < 3 && end > 0) {
    const last = buffer[end - 1];
    if ((last & 0x80) === 0) break;
    end -= 1;
    trimmed += 1;
    if ((last & 0xc0) !== 0x80) break;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, end));
  } catch {
    return false;
  }
  for (const byte of buffer.subarray(0, end)) {
    if (byte === 0 || (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)) return false;
  }
  return true;
}

async function validMagic(filePath: string, extension: string) {
  const handle = await open(filePath, 'r');
  try {
    const head = Buffer.alloc(12);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const bytes = head.subarray(0, bytesRead);
    if (extension === '.pdf') return bytes.subarray(0, 5).toString('latin1') === '%PDF-';
    if (extension === '.png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (extension === '.jpg' || extension === '.jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (extension === '.gif') return ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('latin1'));
    if (extension === '.webp') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
    if (extension === '.xls' || extension === '.doc') return bytes.subarray(0, 8).equals(OLE_SIGNATURE);
    if (extension === '.xlsx' || extension === '.docx') {
      if (bytes.subarray(0, 4).toString('latin1') !== 'PK\u0003\u0004') return false;
      const info = await handle.stat();
      const tailLength = Math.min(Number(info.size), 262144);
      const tail = Buffer.alloc(tailLength);
      await handle.read(tail, 0, tailLength, Number(info.size) - tailLength);
      const listing = tail.toString('latin1');
      const expectedFolder = extension === '.xlsx' ? 'xl/' : 'word/';
      return listing.includes('[Content_Types].xml') && listing.includes(expectedFolder);
    }
    if (extension === '.txt' || extension === '.csv') {
      const sample = Buffer.alloc(Math.min(65536, Math.max(bytesRead, 1)));
      const { bytesRead: sampleBytes } = await handle.read(sample, 0, sample.length, 0);
      return isProbablyText(sample.subarray(0, sampleBytes));
    }
    return false;
  } finally {
    await handle.close();
  }
}

async function canWriteProject(user: ModuleUser, projectId: number) {
  if (!UPLOAD_ROLES.includes(user.role)) return false;
  if (MANAGER_ROLES.includes(user.role)) return canManageProjectId(user, projectId);
  return canAccessProject(user, projectId);
}

async function requireProject(req: Request, res: Response, projectId: number, write = false) {
  if (!Number.isSafeInteger(projectId) || projectId < 1) {
    res.status(400).json({ error: 'Invalid project id.' });
    return false;
  }
  const user = currentUser(req);
  const allowed = write ? await canWriteProject(user, projectId) : await canAccessProject(user, projectId);
  if (!allowed) {
    if (write && user.role === 'client') res.status(403).json({ error: 'Clients have read-only access to project files.' });
    else res.status(404).json({ error: 'Project not found or access denied.' });
    return false;
  }
  return true;
}

async function assertFile(req: Request, res: Response, rawId: unknown, write = false) {
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id < 1) {
    res.status(400).json({ error: 'Invalid file id.' });
    return null;
  }
  const user = currentUser(req);
  const [rows] = await pool.execute<RowDataPacket[]>(
    'SELECT f.*, u.full_name AS uploadedByName FROM secure_files f JOIN users u ON u.id=f.uploaded_by WHERE f.id=? AND (? IS NULL OR f.company_id=?)',
    [id, user.companyId, user.companyId],
  );
  const row = rows[0];
  if (!row) {
    res.status(404).json({ error: 'File not found.' });
    return null;
  }
  const projectId = Number(row.project_id);
  const allowed = write ? await canWriteProject(user, projectId) : await canAccessProject(user, projectId);
  if (!allowed) {
    if (write && user.role === 'client') res.status(403).json({ error: 'Clients have read-only access to project files.' });
    else res.status(404).json({ error: 'File not found or access denied.' });
    return null;
  }
  return row;
}

function canEditFile(user: ModuleUser, row: RowDataPacket) {
  return MANAGER_ROLES.includes(user.role) || Number(row.uploaded_by) === user.id;
}

function toFileDto(row: RowDataPacket) {
  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    issueId: row.issue_id === null || row.issue_id === undefined ? null : Number(row.issue_id),
    name: String(row.original_name),
    mimeType: String(row.mime_type),
    byteSize: Number(row.byte_size),
    currentVersion: Number(row.current_version),
    uploadedById: Number(row.uploaded_by),
    uploadedBy: String(row.uploadedByName ?? ''),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function fetchFileDto(id: number) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT f.*, u.full_name AS uploadedByName FROM secure_files f JOIN users u ON u.id=f.uploaded_by WHERE f.id=?', [id]);
  return rows[0] ? toFileDto(rows[0]) : null;
}

async function persistUploadedFile(projectId: number, issueId: number | null, userId: number, name: string, key: string, mimeType: string, size: number) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [insert] = await connection.execute<any>(
      'INSERT INTO secure_files (company_id, project_id, issue_id, uploaded_by, original_name, storage_key, mime_type, byte_size) SELECT company_id, id, ?, ?, ?, ?, ?, ? FROM projects WHERE id=?',
      [issueId, userId, name, key, mimeType, size, projectId],
    );
    if (!insert.insertId) throw new Error('Could not save uploaded file metadata.');
    await connection.execute(
      'INSERT INTO secure_file_versions (file_id, version_number, storage_key, original_name, mime_type, byte_size, uploaded_by) VALUES (?, 1, ?, ?, ?, ?, ?)',
      [insert.insertId, key, name, mimeType, size, userId],
    );
    await connection.commit();
    return Number(insert.insertId);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function persistFileVersion(fileId: number, userId: number, name: string, key: string, mimeType: string, size: number) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute<RowDataPacket[]>('SELECT current_version AS currentVersion FROM secure_files WHERE id=? FOR UPDATE', [fileId]);
    if (!rows[0]) throw new Error('File no longer exists.');
    const version = Number(rows[0].currentVersion) + 1;
    await connection.execute(
      'INSERT INTO secure_file_versions (file_id, version_number, storage_key, original_name, mime_type, byte_size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [fileId, version, key, name, mimeType, size, userId],
    );
    await connection.execute(
      'UPDATE secure_files SET current_version=?, storage_key=?, original_name=?, mime_type=?, byte_size=? WHERE id=?',
      [version, key, name, mimeType, size, fileId],
    );
    await connection.commit();
    return version;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function safeUnlink(filePath: string | undefined) {
  if (!filePath) return;
  try {
    await unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Could not clean up uploaded file.', error);
  }
}

type UploadValidation = { ok: true; extension: string; mimeType: string } | { ok: false; status: number; error: string };

async function validateUploadedFile(file: Express.Multer.File): Promise<UploadValidation> {
  const extension = path.extname(file.originalname).toLowerCase();
  const mimeType = normalizedMime(file.mimetype);
  if (file.size === 0) return { ok: false, status: 400, error: 'The selected file is empty.' };
  if (file.size > MAX_FILE_BYTES) return { ok: false, status: 413, error: `File exceeds the ${MAX_FILE_MB} MB size limit.` };
  if (!isAllowedFile(extension, mimeType) || !(await validMagic(file.path, extension))) {
    return { ok: false, status: 415, error: 'File extension, MIME type, or file signature is not allowed. Allowed: PNG, JPG, GIF, WEBP, PDF, XLSX, XLS, CSV, DOCX, DOC and TXT.' };
  }
  return { ok: true, extension, mimeType };
}

router.get('/projects/:projectId', async (req, res, next) => {
  try {
    const projectId = Number(req.params.projectId);
    if (!(await requireProject(req, res, projectId))) return;
    const companyId = currentUser(req).companyId;
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT f.*, u.full_name AS uploadedByName FROM secure_files f JOIN users u ON u.id=f.uploaded_by WHERE f.project_id=? AND (? IS NULL OR f.company_id=?) ORDER BY f.updated_at DESC, f.id DESC',
      [projectId, companyId, companyId],
    );
    return res.json({ data: rows.map(toFileDto) });
  } catch (error) {
    return next(error);
  }
});

router.post('/projects/:projectId', handleUpload, async (req, res, next) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'Choose a file to upload.' });
  let storedPath: string | undefined;
  let keep = false;
  try {
    const projectId = Number(req.params.projectId);
    if (!(await requireProject(req, res, projectId, true))) return;
    const validation = await validateUploadedFile(file);
    if (!validation.ok) return res.status(validation.status).json({ error: validation.error });
    const { extension, mimeType } = validation;

    let issueId: number | null = null;
    if (req.body?.issueId !== undefined && req.body.issueId !== null && String(req.body.issueId).trim() !== '') {
      issueId = Number(req.body.issueId);
      if (!Number.isSafeInteger(issueId) || issueId < 1) return res.status(400).json({ error: 'Invalid issue id.' });
      const [issues] = await pool.execute<RowDataPacket[]>('SELECT id FROM issues WHERE id=? AND project_id=? AND company_id=(SELECT company_id FROM projects WHERE id=?)', [issueId, projectId, projectId]);
      if (!issues.length) return res.status(400).json({ error: 'Issue does not belong to this project.' });
    }

    const key = `files/${randomUUID()}${extension}`;
    const finalPath = resolveStoragePath(key);
    mkdirSync(path.dirname(finalPath), { recursive: true, mode: 0o700 });
    await rename(file.path, finalPath);
    await chmod(finalPath, 0o600);
    storedPath = finalPath;
    const user = currentUser(req);
    const name = cleanOriginalName(file.originalname, extension);
    const id = await persistUploadedFile(projectId, issueId, user.id, name, key, mimeType, file.size);
    keep = true;
    return res.status(201).json({ data: await fetchFileDto(id) });
  } catch (error) {
    return next(error);
  } finally {
    if (!keep) await safeUnlink(storedPath ?? file.path);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await assertFile(req, res, req.params.id);
    if (!row) return;
    return res.json({ data: toFileDto(row) });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id/versions', async (req, res, next) => {
  try {
    const row = await assertFile(req, res, req.params.id);
    if (!row) return;
    const [versions] = await pool.execute<RowDataPacket[]>(
      'SELECT v.id, v.version_number AS versionNumber, v.original_name AS name, v.mime_type AS mimeType, v.byte_size AS byteSize, v.uploaded_by AS uploadedById, u.full_name AS uploadedBy, v.created_at AS createdAt FROM secure_file_versions v JOIN users u ON u.id=v.uploaded_by WHERE v.file_id=? ORDER BY v.version_number DESC',
      [row.id],
    );
    return res.json({ data: versions.map((version) => ({ ...version, id: Number(version.id), versionNumber: Number(version.versionNumber), byteSize: Number(version.byteSize), uploadedById: Number(version.uploadedById) })) });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id/download', async (req, res, next) => {
  try {
    const row = await assertFile(req, res, req.params.id);
    if (!row) return;
    let stored = { original_name: row.original_name, mime_type: row.mime_type, storage_key: row.storage_key };
    const versionQuery = req.query.version;
    if (versionQuery !== undefined && String(versionQuery).trim() !== '') {
      const version = Number(versionQuery);
      if (!Number.isSafeInteger(version) || version < 1) return res.status(400).json({ error: 'Invalid file version.' });
      const [versions] = await pool.execute<RowDataPacket[]>('SELECT original_name, mime_type, storage_key FROM secure_file_versions WHERE file_id=? AND version_number=?', [row.id, version]);
      if (!versions[0]) return res.status(404).json({ error: 'File version not found.' });
      stored = versions[0] as typeof stored;
    }
    const location = resolveStoragePath(String(stored.storage_key));
    let info;
    try {
      info = await stat(location);
    } catch {
      return res.status(404).json({ error: 'Stored file is missing.' });
    }
    if (!info.isFile()) return res.status(404).json({ error: 'Stored file is missing.' });

    const mimeType = String(stored.mime_type);
    const name = String(stored.original_name);
    const inline = req.query.preview === '1' && PREVIEWABLE_MIMES.has(mimeType);
    const asciiName = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.status(200);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(info.size));
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    const stream = createReadStream(location);
    stream.on('error', (error) => {
      if (!res.headersSent) next(error);
      else res.destroy(error as Error);
    });
    stream.pipe(res);
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/versions', handleUpload, async (req, res, next) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'Choose a replacement file.' });
  let storedPath: string | undefined;
  let keep = false;
  try {
    const row = await assertFile(req, res, req.params.id, true);
    if (!row) return;
    const user = currentUser(req);
    if (!canEditFile(user, row)) return res.status(403).json({ error: 'Only the uploader or a project manager can replace this file.' });
    const validation = await validateUploadedFile(file);
    if (!validation.ok) return res.status(validation.status).json({ error: validation.error });
    const { extension, mimeType } = validation;
    const key = `files/${randomUUID()}${extension}`;
    const finalPath = resolveStoragePath(key);
    mkdirSync(path.dirname(finalPath), { recursive: true, mode: 0o700 });
    await rename(file.path, finalPath);
    await chmod(finalPath, 0o600);
    storedPath = finalPath;
    const name = cleanOriginalName(file.originalname, extension);
    const version = await persistFileVersion(Number(row.id), user.id, name, key, mimeType, file.size);
    keep = true;
    return res.status(201).json({ data: { id: Number(row.id), version, name, mimeType, byteSize: file.size } });
  } catch (error) {
    return next(error);
  } finally {
    if (!keep) await safeUnlink(storedPath ?? file.path);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const row = await assertFile(req, res, req.params.id, true);
    if (!row) return;
    const user = currentUser(req);
    if (!canEditFile(user, row)) return res.status(403).json({ error: 'Only the uploader or a project manager can delete this file.' });
    const [versions] = await pool.execute<RowDataPacket[]>('SELECT storage_key AS storageKey FROM secure_file_versions WHERE file_id=?', [row.id]);
    await pool.execute('DELETE FROM secure_files WHERE id=?', [row.id]);
    const keys = new Set<string>([String(row.storage_key), ...versions.map((version) => String(version.storageKey))]);
    await Promise.all([...keys].map((key) => removeStoredFile(key)));
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

export default router;
