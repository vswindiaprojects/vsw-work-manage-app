import { Router } from 'express';
import type { Request, Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { pool } from '../db/pool.js';
import { authenticate } from '../middleware/auth.js';
import { canAccessProject, canManageProjectId } from '../services/projectAccess.js';

const router = Router();
router.use(authenticate);

type ModuleUser = { id: number; companyId: number | null; role: string };
const currentUser = (req: Request) => req.user as ModuleUser;

router.use((req, res, next) => {
  if (currentUser(req).role === 'client') return res.status(403).json({ error: 'Clients do not have access to forms.' });
  return next();
});

const fieldTypes = ['text', 'number', 'email', 'date', 'dropdown', 'checkbox', 'radio', 'file'] as const;
const choiceTypes = new Set<string>(['dropdown', 'checkbox', 'radio']);
const managerRoles = ['company_admin', 'project_manager'];

const fieldSchema = z.object({
  key: z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/, 'Field keys must start with a letter and contain only letters, numbers, and underscores.'),
  label: z.string().trim().min(1).max(160),
  type: z.enum(fieldTypes),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
}).superRefine((value, ctx) => {
  if (choiceTypes.has(value.type) && !value.options?.length) ctx.addIssue({ code: 'custom', message: 'Options are required for choice fields.', path: ['options'] });
});
type FieldDef = z.infer<typeof fieldSchema>;

const formCreateSchema = z.object({
  name: z.string().trim().min(2).max(180),
  description: z.string().trim().max(12000).nullable().optional(),
  fields: z.array(fieldSchema).min(1).max(100),
}).strict();
const formPatchSchema = z.object({
  name: z.string().trim().min(2).max(180).optional(),
  description: z.string().trim().max(12000).nullable().optional(),
  fields: z.array(fieldSchema).min(1).max(100).optional(),
  isActive: z.boolean().optional(),
}).strict();
const assignmentSchema = z.object({
  projectId: z.number().int().positive().nullable().optional(),
  employeeIds: z.array(z.number().int().positive()).max(300).default([]),
  dueDate: z.iso.date().nullable().optional(),
}).strict().refine((value) => Boolean(value.projectId) || value.employeeIds.length > 0, { message: 'Choose a project or at least one employee.' });
const reviewSchema = z.object({ status: z.enum(['reviewing', 'accepted', 'rejected']) }).strict();

function parseId(raw: unknown): number | null {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isManager(user: ModuleUser) {
  return Boolean(user.companyId) && managerRoles.includes(user.role);
}

function canManageForm(user: ModuleUser, form: RowDataPacket) {
  if (!user.companyId || Number(form.company_id) !== Number(user.companyId)) return false;
  if (user.role === 'company_admin') return true;
  return user.role === 'project_manager' && Number(form.created_by) === user.id;
}

function parseJson(raw: unknown): unknown {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  if (Buffer.isBuffer(raw)) {
    try {
      return JSON.parse(raw.toString('utf8'));
    } catch {
      return raw;
    }
  }
  return raw;
}

function parseFields(raw: unknown): FieldDef[] {
  const parsed = parseJson(raw);
  return Array.isArray(parsed) ? (parsed as FieldDef[]) : [];
}

function parseValues(raw: unknown): Record<string, unknown> {
  const parsed = parseJson(raw);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
}

function hasDuplicateFieldKeys(fields: FieldDef[]) {
  return new Set(fields.map((field) => field.key)).size !== fields.length;
}

function mapFormRow(row: RowDataPacket) {
  const dto: Record<string, unknown> = {
    id: Number(row.id),
    name: String(row.name),
    description: row.description ?? null,
    fields: parseFields(row.fields),
    isActive: Boolean(Number(row.isActive)),
    createdAt: row.createdAt ?? row.created_at,
    updatedAt: row.updatedAt ?? row.updated_at,
  };
  if (row.createdBy !== undefined) dto.createdBy = Number(row.createdBy);
  if (row.createdByName !== undefined) dto.createdByName = row.createdByName;
  if (row.dueDate !== undefined) dto.dueDate = row.dueDate ?? null;
  if (row.submissionCount !== undefined) dto.submissionCount = Number(row.submissionCount);
  if (row.assignmentCount !== undefined) dto.assignmentCount = Number(row.assignmentCount);
  return dto;
}

async function formRow(id: number, companyId: number | null) {
  const [rows] = await pool.execute<RowDataPacket[]>('SELECT * FROM forms WHERE id=? AND (? IS NULL OR company_id=?)', [id, companyId, companyId]);
  return rows[0] ?? null;
}

async function fetchFormDetail(id: number, companyId: number | null) {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT f.id, f.created_by AS createdBy, creator.full_name AS createdByName, f.name, f.description, f.schema_json AS fields, f.is_active AS isActive, f.created_at AS createdAt, f.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM form_submissions s WHERE s.form_id=f.id) AS submissionCount,
      (SELECT COUNT(*) FROM form_assignments a WHERE a.form_id=f.id) AS assignmentCount
     FROM forms f JOIN users creator ON creator.id=f.created_by WHERE f.id=? AND (? IS NULL OR f.company_id=?)`,
    [id, companyId, companyId],
  );
  return rows[0] ? mapFormRow(rows[0]) : null;
}

async function canSubmit(formId: number, req: Request) {
  const user = currentUser(req);
  if (user.role === 'client' || !user.companyId) return false;
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT a.id FROM form_assignments a LEFT JOIN employees e ON e.id=a.employee_id
     WHERE a.form_id=? AND a.company_id=? AND (
       (a.employee_id IS NOT NULL AND e.user_id=? AND e.employment_status <> 'inactive')
       OR (a.project_id IS NOT NULL AND EXISTS(SELECT 1 FROM project_members pm JOIN employees pe ON pe.id=pm.employee_id WHERE pm.project_id=a.project_id AND pe.user_id=?))
       OR (a.project_id IS NOT NULL AND EXISTS(SELECT 1 FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id JOIN employees pe ON pe.id=ta.employee_id WHERE t.project_id=a.project_id AND pe.user_id=?))
     ) LIMIT 1`,
    [formId, user.companyId, user.id, user.id, user.id],
  );
  return rows.length > 0;
}

async function accessibleFile(fileId: number, user: ModuleUser) {
  const [files] = await pool.execute<RowDataPacket[]>('SELECT project_id AS projectId FROM secure_files WHERE id=? AND (? IS NULL OR company_id=?)', [fileId, user.companyId, user.companyId]);
  if (!files[0]) return false;
  return canAccessProject(user, Number(files[0].projectId));
}

function isBlank(value: unknown) {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0);
}

async function validateSubmission(fields: FieldDef[], rawValues: unknown, user: ModuleUser): Promise<{ values: Record<string, unknown> } | { issues: string[] }> {
  if (!rawValues || typeof rawValues !== 'object' || Array.isArray(rawValues)) return { issues: ['Provide form values.'] };
  const input = rawValues as Record<string, unknown>;
  const issues: string[] = [];
  const knownKeys = new Set(fields.map((field) => field.key));
  for (const key of Object.keys(input)) if (!knownKeys.has(key)) issues.push(`Field "${key}" is not part of this form.`);
  const clean: Record<string, unknown> = {};
  for (const field of fields) {
    const value = input[field.key];
    if (isBlank(value)) {
      if (field.required) issues.push(`${field.label} is required.`);
      continue;
    }
    if (field.type === 'text') {
      if (typeof value !== 'string') { issues.push(`${field.label} must be text.`); continue; }
      if (value.length > 20000) { issues.push(`${field.label} is too long.`); continue; }
      clean[field.key] = value;
    } else if (field.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) { issues.push(`${field.label} must be a number.`); continue; }
      clean[field.key] = value;
    } else if (field.type === 'email') {
      if (typeof value !== 'string' || !z.email().safeParse(value.trim()).success) { issues.push(`${field.label} must be a valid email.`); continue; }
      clean[field.key] = value.trim();
    } else if (field.type === 'date') {
      if (typeof value !== 'string' || !z.iso.date().safeParse(value).success) { issues.push(`${field.label} must be a valid date.`); continue; }
      clean[field.key] = value;
    } else if (field.type === 'dropdown' || field.type === 'radio') {
      if (typeof value !== 'string' || !(field.options ?? []).includes(value)) { issues.push(`${field.label} has an invalid option.`); continue; }
      clean[field.key] = value;
    } else if (field.type === 'checkbox') {
      if (!Array.isArray(value) || value.some((item) => typeof item !== 'string' || !(field.options ?? []).includes(item))) { issues.push(`${field.label} has invalid selections.`); continue; }
      if (new Set(value).size !== value.length) { issues.push(`${field.label} has duplicate selections.`); continue; }
      clean[field.key] = value;
    } else if (field.type === 'file') {
      const fileId = typeof value === 'number' ? value : Number(value);
      if (!Number.isSafeInteger(fileId) || fileId < 1) { issues.push(`${field.label} must reference an uploaded file.`); continue; }
      if (!(await accessibleFile(fileId, user))) { issues.push(`${field.label} must reference a file in an accessible project.`); continue; }
      clean[field.key] = fileId;
    }
  }
  return issues.length ? { issues } : { values: clean };
}

async function resolveFileNames(fields: FieldDef[], valueSets: Record<string, unknown>[], companyId: number) {
  const ids = new Set<number>();
  for (const values of valueSets) {
    for (const field of fields) {
      if (field.type !== 'file') continue;
      const id = Number(values[field.key]);
      if (Number.isSafeInteger(id) && id > 0) ids.add(id);
    }
  }
  const names: Record<string, string> = {};
  if (!ids.size) return names;
  const placeholders = [...ids].map(() => '?').join(',');
  const [rows] = await pool.execute<RowDataPacket[]>(`SELECT id, original_name AS name FROM secure_files WHERE id IN (${placeholders}) AND company_id=?`, [...ids, companyId]);
  for (const row of rows) names[String(row.id)] = String(row.name);
  return names;
}

function pickFileNames(fields: FieldDef[], values: Record<string, unknown>, allNames: Record<string, string>) {
  const names: Record<string, string> = {};
  for (const field of fields) {
    if (field.type !== 'file') continue;
    const id = String(values[field.key] ?? '');
    if (allNames[id]) names[id] = allNames[id];
  }
  return names;
}

type SubmissionDto = {
  id: number;
  formId: number;
  submittedById: number | null;
  submittedByName: string;
  values: Record<string, unknown>;
  fileNames: Record<string, string>;
  status: string;
  reviewedById: number | null;
  reviewedByName: string | null;
  createdAt: unknown;
  updatedAt: unknown;
};

const submissionSelect = `SELECT s.id, s.form_id AS formId, s.submitted_by AS submittedById, u.full_name AS submittedByName, s.values_json AS valuesJson, s.status, s.reviewed_by AS reviewedById, reviewer.full_name AS reviewedByName, s.created_at AS createdAt, s.updated_at AS updatedAt
  FROM form_submissions s LEFT JOIN users u ON u.id=s.submitted_by LEFT JOIN users reviewer ON reviewer.id=s.reviewed_by`;

async function mapSubmissionRows(rows: RowDataPacket[], fields: FieldDef[], companyId: number): Promise<SubmissionDto[]> {
  const parsed = rows.map((row) => ({ row, values: parseValues(row.valuesJson) }));
  const allNames = await resolveFileNames(fields, parsed.map((item) => item.values), companyId);
  return parsed.map(({ row, values }) => ({
    id: Number(row.id),
    formId: Number(row.formId),
    submittedById: row.submittedById === null ? null : Number(row.submittedById),
    submittedByName: row.submittedByName ?? 'Unknown user',
    values,
    fileNames: pickFileNames(fields, values, allNames),
    status: String(row.status),
    reviewedById: row.reviewedById === null ? null : Number(row.reviewedById),
    reviewedByName: row.reviewedByName ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

async function listSubmissions(formId: number, companyId: number, fields: FieldDef[], ownUserId?: number) {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `${submissionSelect} WHERE s.form_id=? AND s.company_id=?${ownUserId ? ' AND s.submitted_by=?' : ''} ORDER BY s.created_at DESC, s.id DESC`,
    ownUserId ? [formId, companyId, ownUserId] : [formId, companyId],
  );
  return mapSubmissionRows(rows, fields, companyId);
}

async function fetchSubmission(id: number, formId: number, companyId: number, fields: FieldDef[]) {
  const [rows] = await pool.execute<RowDataPacket[]>(`${submissionSelect} WHERE s.id=? AND s.form_id=? AND s.company_id=?`, [id, formId, companyId]);
  return rows[0] ? (await mapSubmissionRows(rows, fields, companyId))[0] : null;
}

async function listAssignments(formId: number, companyId: number) {
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT a.id, a.project_id AS projectId, p.name AS projectName, a.employee_id AS employeeId, u.full_name AS employeeName,
       DATE_FORMAT(a.due_at, '%Y-%m-%d') AS dueDate, a.created_at AS createdAt, a.assigned_by AS assignedById, assigner.full_name AS assignedByName
     FROM form_assignments a
     LEFT JOIN projects p ON p.id=a.project_id
     LEFT JOIN employees e ON e.id=a.employee_id
     LEFT JOIN users u ON u.id=e.user_id
     LEFT JOIN users assigner ON assigner.id=a.assigned_by
     WHERE a.form_id=? AND a.company_id=? ORDER BY a.created_at DESC, a.id DESC`,
    [formId, companyId],
  );
  return rows.map((row) => ({
    ...row,
    id: Number(row.id),
    projectId: row.projectId === null ? null : Number(row.projectId),
    employeeId: row.employeeId === null ? null : Number(row.employeeId),
    assignedById: Number(row.assignedById),
  }));
}

function formatDateTime(value: unknown) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value as string);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

function displayAnswer(field: FieldDef, value: unknown, fileNames: Record<string, string>) {
  if (value === undefined || value === null) return '';
  if (field.type === 'checkbox' && Array.isArray(value)) return value.map(String).join(', ');
  if (field.type === 'file') return fileNames[String(value)] ?? `File #${String(value)}`;
  return String(value);
}

function csvCell(value: unknown, numeric = false) {
  let text = String(value ?? '');
  if (!numeric && /^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

async function buildXlsxBuffer(fields: FieldDef[], submissions: SubmissionDto[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'WorkSphere';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Submissions', { views: [{ state: 'frozen', ySplit: 1 }] });
  const headers = ['Submission ID', 'Status', 'Submitted By', 'Created At', ...fields.map((field) => field.label)];
  sheet.columns = headers.map((_, index) => ({ width: index === 0 ? 14 : index === 1 ? 13 : index === 2 ? 24 : index === 3 ? 24 : 30 }));
  sheet.addRow(headers);
  const headerRow = sheet.getRow(1);
  headerRow.height = 22;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B52E8' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  submissions.forEach((submission, index) => {
    const row = sheet.addRow([
      submission.id,
      submission.status,
      submission.submittedByName,
      formatDateTime(submission.createdAt),
      ...fields.map((field) => {
        const value = submission.values[field.key];
        if (field.type === 'number' && typeof value === 'number' && Number.isFinite(value)) return value;
        return displayAnswer(field, value, submission.fileNames);
      }),
    ]);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.alignment = { vertical: 'top', wrapText: true };
      if (index % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F4FB' } };
    });
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

function buildPdfBuffer(formName: string, description: string | null, fields: FieldDef[], submissions: SubmissionDto[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${formName} - Submissions`, Author: 'WorkSphere' } });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      const contentWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const ensureSpace = (needed: number) => {
        if (doc.y + needed > doc.page.height - doc.page.margins.bottom) doc.addPage();
      };
      doc.font('Helvetica-Bold').fontSize(18).fillColor('#1f2937').text(formName, { width: contentWidth });
      doc.moveDown(0.25);
      doc.font('Helvetica').fontSize(9).fillColor('#6b7280').text(`Generated ${formatDateTime(new Date())}  •  ${submissions.length} submission${submissions.length === 1 ? '' : 's'}`, { width: contentWidth });
      if (description) {
        doc.moveDown(0.4);
        doc.fontSize(9.5).fillColor('#374151').text(description, { width: contentWidth });
      }
      doc.moveDown(0.9);
      if (!submissions.length) {
        doc.font('Helvetica-Oblique').fontSize(10).fillColor('#6b7280').text('No submissions have been received for this form yet.', { width: contentWidth });
      }
      submissions.forEach((submission, index) => {
        ensureSpace(84);
        doc.font('Helvetica-Bold').fontSize(12).fillColor('#111827').text(`Submission #${submission.id}  •  ${submission.status}`, { width: contentWidth });
        doc.font('Helvetica').fontSize(8.5).fillColor('#6b7280').text(
          `Submitted by ${submission.submittedByName} on ${formatDateTime(submission.createdAt)}${submission.reviewedByName ? `  •  Reviewed by ${submission.reviewedByName}` : ''}`,
          { width: contentWidth },
        );
        doc.moveDown(0.35);
        for (const field of fields) {
          const answer = displayAnswer(field, submission.values[field.key], submission.fileNames) || '—';
          ensureSpace(30);
          doc.font('Helvetica-Bold').fontSize(8.8).fillColor('#4b5563').text(field.label, { width: contentWidth });
          doc.font('Helvetica').fontSize(9.2).fillColor('#111827').text(answer, { width: contentWidth });
          doc.moveDown(0.3);
        }
        if (index < submissions.length - 1) {
          ensureSpace(20);
          const y = doc.y + 4;
          doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.width - doc.page.margins.right, y).lineWidth(0.5).strokeColor('#e5e7eb').stroke();
          doc.y = y + 10;
        }
      });
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

router.get('/eligible-employees', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Not allowed to view employees for form assignments.' });
  try {
    const [rows] = await pool.execute<RowDataPacket[]>(
      "SELECT e.id, u.full_name AS fullName, e.employee_code AS employeeCode, e.designation FROM employees e JOIN users u ON u.id=e.user_id WHERE e.company_id=? AND e.employment_status <> 'inactive' ORDER BY u.full_name",
      [user.companyId],
    );
    return res.json({ data: rows });
  } catch (error) {
    return next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const user = currentUser(req);
    if (isManager(user)) {
      const [rows] = await pool.execute<RowDataPacket[]>(
        `SELECT f.id, f.created_by AS createdBy, creator.full_name AS createdByName, f.name, f.description, f.schema_json AS fields, f.is_active AS isActive, f.created_at AS createdAt, f.updated_at AS updatedAt,
           (SELECT COUNT(*) FROM form_submissions s WHERE s.form_id=f.id) AS submissionCount,
           (SELECT COUNT(*) FROM form_assignments a WHERE a.form_id=f.id) AS assignmentCount
         FROM forms f JOIN users creator ON creator.id=f.created_by
         WHERE f.company_id=? AND (?='company_admin' OR f.created_by=?) ORDER BY f.updated_at DESC, f.id DESC`,
        [user.companyId, user.role, user.id],
      );
      return res.json({ data: rows.map(mapFormRow) });
    }
    const [rows] = await pool.execute<RowDataPacket[]>(
      `SELECT f.id, f.created_by AS createdBy, f.name, f.description, f.schema_json AS fields, f.is_active AS isActive, DATE_FORMAT(MIN(a.due_at), '%Y-%m-%d') AS dueDate
       FROM forms f JOIN form_assignments a ON a.form_id=f.id
       LEFT JOIN employees e ON e.id=a.employee_id
       WHERE f.company_id=? AND f.is_active=1 AND (
         (a.employee_id IS NOT NULL AND e.user_id=? AND e.employment_status <> 'inactive')
         OR (a.project_id IS NOT NULL AND EXISTS(SELECT 1 FROM project_members pm JOIN employees pe ON pe.id=pm.employee_id WHERE pm.project_id=a.project_id AND pe.user_id=?))
         OR (a.project_id IS NOT NULL AND EXISTS(SELECT 1 FROM tasks t JOIN task_assignees ta ON ta.task_id=t.id JOIN employees pe ON pe.id=ta.employee_id WHERE t.project_id=a.project_id AND pe.user_id=?))
       )
       GROUP BY f.id, f.created_by, f.name, f.description, f.schema_json, f.is_active
       ORDER BY MIN(a.due_at) IS NULL, MIN(a.due_at), f.name`,
      [user.companyId, user.id, user.id, user.id],
    );
    return res.json({ data: rows.map(mapFormRow) });
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can create forms.' });
  const parsed = formCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check form fields.', fields: parsed.error.flatten().fieldErrors });
  if (hasDuplicateFieldKeys(parsed.data.fields)) return res.status(400).json({ error: 'Field keys must be unique.' });
  try {
    const data = parsed.data;
    const [result] = await pool.execute<any>(
      'INSERT INTO forms (company_id, created_by, name, description, schema_json) VALUES (?, ?, ?, ?, ?)',
      [user.companyId, user.id, data.name, data.description ?? null, JSON.stringify(data.fields)],
    );
    const detail = await fetchFormDetail(Number(result.insertId), user.companyId);
    return res.status(201).json({ data: detail });
  } catch (error) {
    return next(error);
  }
});

async function submissionExportHandler(req: Request, res: Response, next: any) {
  try {
    const user = currentUser(req);
    if (!isManager(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can export submissions.' });
    const format = String(req.query.format ?? 'csv').toLowerCase();
    if (!['csv', 'xlsx', 'pdf'].includes(format)) return res.status(400).json({ error: 'Choose csv, xlsx, or pdf export format.' });
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid form id.' });
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    const fields = parseFields(form.schema_json);
    const companyId = Number(form.company_id);
    const submissions = await listSubmissions(id, companyId, fields);
    if (format === 'csv') {
      const header = ['Submission ID', 'Status', 'Submitted By', 'Created At', ...fields.map((field) => field.label)];
      const lines = [header.map((value) => csvCell(value)).join(',')];
      for (const submission of submissions) {
        const values = [
          submission.id,
          submission.status,
          submission.submittedByName,
          formatDateTime(submission.createdAt),
          ...fields.map((field) => displayAnswer(field, submission.values[field.key], submission.fileNames)),
        ];
        lines.push(values.map((value, index) => csvCell(value, index >= 4 && fields[index - 4]?.type === 'number')).join(','));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="form-${id}-submissions.csv"`);
      return res.send(`\uFEFF${lines.join('\r\n')}`);
    }
    if (format === 'xlsx') {
      const buffer = await buildXlsxBuffer(fields, submissions);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="form-${id}-submissions.xlsx"`);
      return res.send(buffer);
    }
    const buffer = await buildPdfBuffer(String(form.name), form.description ? String(form.description) : null, fields, submissions);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="form-${id}-submissions.pdf"`);
    return res.send(buffer);
  } catch (error) {
    return next(error);
  }
}

router.get('/:id/submissions/export', submissionExportHandler);

router.get('/:id/submissions', async (req, res, next) => {
  try {
    const user = currentUser(req);
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid form id.' });
    const form = await formRow(id, user.companyId);
    if (!form) return res.status(404).json({ error: 'Form not found.' });
    const fullAccess = canManageForm(user, form);
    if (!fullAccess && !(await canSubmit(id, req))) return res.status(403).json({ error: 'This form is not assigned to your account.' });
    const fields = parseFields(form.schema_json);
    const companyId = Number(form.company_id);
    const submissions = await listSubmissions(id, companyId, fields, fullAccess ? undefined : user.id);
    return res.json({ data: submissions });
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/submissions', async (req, res, next) => {
  try {
    const user = currentUser(req);
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid form id.' });
    const form = await formRow(id, user.companyId);
    if (!form || !Number(form.is_active)) return res.status(404).json({ error: 'Form not found or inactive.' });
    if (!canManageForm(user, form) && !(await canSubmit(id, req))) return res.status(403).json({ error: 'This form is not assigned to your account.' });
    const fields = parseFields(form.schema_json);
    const validation = await validateSubmission(fields, req.body?.values, user);
    if ('issues' in validation) return res.status(400).json({ error: 'Form validation failed.', details: validation.issues });
    const companyId = Number(form.company_id);
    const connection = await pool.getConnection();
    let submissionId = 0;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute<any>(
        "INSERT INTO form_submissions (company_id, form_id, submitted_by, values_json, status) VALUES (?, ?, ?, ?, 'submitted')",
        [companyId, id, user.id, JSON.stringify(validation.values)],
      );
      submissionId = Number(result.insertId);
      await connection.execute(
        "INSERT INTO form_submission_history (company_id, submission_id, actor_user_id, action, to_status) VALUES (?, ?, ?, 'submitted', 'submitted')",
        [companyId, submissionId, user.id],
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    const dto = await fetchSubmission(submissionId, id, companyId, fields);
    return res.status(201).json({ data: dto });
  } catch (error) {
    return next(error);
  }
});

router.get('/:id/submissions/:submissionId/history', async (req, res, next) => {
  try {
    const user = currentUser(req);
    const id = parseId(req.params.id);
    const submissionId = parseId(req.params.submissionId);
    if (!id || !submissionId) return res.status(400).json({ error: 'Invalid form or submission id.' });
    const form = await formRow(id, user.companyId);
    if (!form) return res.status(404).json({ error: 'Form not found.' });
    const companyId = Number(form.company_id);
    const [submissions] = await pool.execute<RowDataPacket[]>('SELECT id, submitted_by AS submittedById FROM form_submissions WHERE id=? AND form_id=? AND company_id=?', [submissionId, id, companyId]);
    const submission = submissions[0];
    if (!submission) return res.status(404).json({ error: 'Submission not found.' });
    const fullAccess = canManageForm(user, form);
    if (!fullAccess && Number(submission.submittedById) !== user.id) return res.status(404).json({ error: 'Submission not found.' });
    const [history] = await pool.execute<RowDataPacket[]>(
      `SELECT h.id, h.action, h.from_status AS fromStatus, h.to_status AS toStatus, h.actor_user_id AS actorId, u.full_name AS actorName, h.created_at AS createdAt
       FROM form_submission_history h LEFT JOIN users u ON u.id=h.actor_user_id
       WHERE h.submission_id=? AND h.company_id=? ORDER BY h.created_at ASC, h.id ASC`,
      [submissionId, companyId],
    );
    return res.json({ data: history.map((entry) => ({ ...entry, id: Number(entry.id), actorId: entry.actorId === null ? null : Number(entry.actorId), actorName: entry.actorName ?? 'System' })) });
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id/submissions/:submissionId', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can review submissions.' });
  const id = parseId(req.params.id);
  const submissionId = parseId(req.params.submissionId);
  if (!id || !submissionId) return res.status(400).json({ error: 'Invalid form or submission id.' });
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a valid review status: reviewing, accepted, or rejected.' });
  try {
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    const fields = parseFields(form.schema_json);
    const companyId = Number(form.company_id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute<RowDataPacket[]>('SELECT status FROM form_submissions WHERE id=? AND form_id=? AND company_id=? FOR UPDATE', [submissionId, id, companyId]);
      if (!rows[0]) {
        await connection.rollback();
        return res.status(404).json({ error: 'Submission not found.' });
      }
      const previous = String(rows[0].status);
      await connection.execute('UPDATE form_submissions SET status=?, reviewed_by=? WHERE id=?', [parsed.data.status, user.id, submissionId]);
      if (previous !== parsed.data.status) {
        await connection.execute(
          "INSERT INTO form_submission_history (company_id, submission_id, actor_user_id, action, from_status, to_status) VALUES (?, ?, ?, 'status_changed', ?, ?)",
          [companyId, submissionId, user.id, previous, parsed.data.status],
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.json({ data: await fetchSubmission(submissionId, id, companyId, fields) });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id/submissions/:submissionId', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can delete submissions.' });
  const id = parseId(req.params.id);
  const submissionId = parseId(req.params.submissionId);
  if (!id || !submissionId) return res.status(400).json({ error: 'Invalid form or submission id.' });
  try {
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    const [result] = await pool.execute<any>('DELETE FROM form_submissions WHERE id=? AND form_id=? AND company_id=?', [submissionId, id, form.company_id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Submission not found.' });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

router.get('/:id/assignments', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Not allowed to view form assignments.' });
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid form id.' });
  try {
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    return res.json({ data: await listAssignments(id, Number(form.company_id)) });
  } catch (error) {
    return next(error);
  }
});

router.post('/:id/assignments', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can assign forms.' });
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid form id.' });
  const parsed = assignmentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a project or at least one employee.' });
  try {
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    const companyId = Number(form.company_id);
    const data = parsed.data;
    const projectId = data.projectId ?? null;
    if (projectId && !(await canManageProjectId(user, projectId))) return res.status(404).json({ error: 'Project not found or access denied.' });
    const employeeIds = [...new Set(data.employeeIds)];
    if (employeeIds.length) {
      const [employees] = await pool.execute<RowDataPacket[]>(
        `SELECT id FROM employees WHERE company_id=? AND employment_status <> 'inactive' AND id IN (${employeeIds.map(() => '?').join(',')})`,
        [companyId, ...employeeIds],
      );
      if (employees.length !== employeeIds.length) return res.status(400).json({ error: 'Choose active employees from this workspace.' });
    }
    const targets: Array<{ projectId: number | null; employeeId: number | null }> = [];
    if (projectId) targets.push({ projectId, employeeId: null });
    for (const employeeId of employeeIds) targets.push({ projectId, employeeId });
    const connection = await pool.getConnection();
    let created = 0;
    let updated = 0;
    let skipped = 0;
    try {
      await connection.beginTransaction();
      for (const target of targets) {
        const [existing] = await connection.execute<RowDataPacket[]>(
          'SELECT id FROM form_assignments WHERE company_id=? AND form_id=? AND project_id <=> ? AND employee_id <=> ? LIMIT 1 FOR UPDATE',
          [companyId, id, target.projectId, target.employeeId],
        );
        if (existing[0]) {
          if (data.dueDate !== undefined) {
            await connection.execute('UPDATE form_assignments SET due_at=?, assigned_by=? WHERE id=?', [data.dueDate ?? null, user.id, existing[0].id]);
            updated += 1;
          } else skipped += 1;
        } else {
          await connection.execute(
            'INSERT INTO form_assignments (company_id, form_id, project_id, employee_id, assigned_by, due_at) VALUES (?, ?, ?, ?, ?, ?)',
            [companyId, id, target.projectId, target.employeeId, user.id, data.dueDate ?? null],
          );
          created += 1;
        }
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return res.status(201).json({ data: { formId: id, created, updated, skipped } });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id/assignments/:assignmentId', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Not allowed to remove form assignments.' });
  const id = parseId(req.params.id);
  const assignmentId = parseId(req.params.assignmentId);
  if (!id || !assignmentId) return res.status(400).json({ error: 'Invalid form or assignment id.' });
  try {
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    const [result] = await pool.execute<any>('DELETE FROM form_assignments WHERE id=? AND form_id=? AND company_id=?', [assignmentId, id, form.company_id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Form assignment not found.' });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const user = currentUser(req);
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid form id.' });
    const form = await formRow(id, user.companyId);
    if (!form) return res.status(404).json({ error: 'Form not found.' });
    if (isManager(user)) {
      if (!canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
      return res.json({ data: await fetchFormDetail(id, user.companyId) });
    }
    if (!Number(form.is_active) || !(await canSubmit(id, req))) return res.status(404).json({ error: 'Form not found or not assigned to your account.' });
    return res.json({ data: { id: Number(form.id), name: form.name, description: form.description ?? null, fields: parseFields(form.schema_json), isActive: true } });
  } catch (error) {
    return next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can edit forms.' });
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid form id.' });
  const parsed = formPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide valid form changes.', fields: parsed.error.flatten().fieldErrors });
  const data = parsed.data;
  if (!Object.keys(data).length) return res.status(400).json({ error: 'Provide valid form changes.' });
  if (data.fields && hasDuplicateFieldKeys(data.fields)) return res.status(400).json({ error: 'Field keys must be unique.' });
  try {
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    const columnMap: Record<string, string> = { name: 'name', description: 'description', fields: 'schema_json', isActive: 'is_active' };
    const entries = Object.entries(data);
    const assignments = entries.map(([key]) => `${columnMap[key]}=?`);
    const values = entries.map(([key, value]) => (key === 'fields' ? JSON.stringify(value) : value));
    await pool.execute(`UPDATE forms SET ${assignments.join(', ')} WHERE id=? AND company_id=?`, [...values, id, form.company_id]);
    return res.json({ data: await fetchFormDetail(id, user.companyId) });
  } catch (error) {
    return next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  const user = currentUser(req);
  if (!isManager(user)) return res.status(403).json({ error: 'Only workspace administrators and project managers can delete forms.' });
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid form id.' });
  try {
    const form = await formRow(id, user.companyId);
    if (!form || !canManageForm(user, form)) return res.status(404).json({ error: 'Form not found or access denied.' });
    const [result] = await pool.execute<any>('DELETE FROM forms WHERE id=? AND company_id=?', [id, form.company_id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Form not found.' });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

export default router;
