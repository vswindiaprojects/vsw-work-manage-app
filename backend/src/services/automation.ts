import type { RowDataPacket } from 'mysql2';
import { pool } from '../db/pool.js';

type Trigger = 'task_created' | 'task_assigned' | 'task_status_changed' | 'task_completed' | 'deadline_approaching';
type Action =
  | { type: 'notify_assignees' }
  | { type: 'notify_admins' }
  | { type: 'notify_project_manager' }
  | { type: 'create_task_approval' }
  | { type: 'set_priority'; priority: 'low' | 'medium' | 'high' | 'urgent' }
  | { type: 'assign_employees'; employeeIds: number[] };
type Conditions = { status?: string; priority?: string; daysBefore?: number };

function parseJson(value: unknown) { return typeof value === 'string' ? JSON.parse(value) : value; }

export async function runTaskAutomations(companyId: number, trigger: Trigger, taskId: number) {
  const connection = await pool.getConnection();
  try {
    const [taskRows] = await connection.execute<RowDataPacket[]>(
      'SELECT id, project_id AS projectId, created_by AS createdBy, title, status, priority, due_date AS dueDate FROM tasks WHERE id=? AND company_id=?',
      [taskId, companyId],
    );
    const task = taskRows[0];
    if (!task) return;
    const [rules] = await connection.execute<RowDataPacket[]>(
      'SELECT id, name, conditions_json AS conditionsJson, actions_json AS actionsJson FROM automation_rules WHERE company_id=? AND trigger_key=? AND is_enabled=1 ORDER BY id',
      [companyId, trigger],
    );

    for (const rule of rules) {
      let status: 'success' | 'failed' | 'skipped' = 'success';
      const details: unknown[] = [];
      try {
        const conditions = parseJson(rule.conditionsJson) as Conditions;
        const actions = parseJson(rule.actionsJson) as Action[];
        const daysUntilDue = task.dueDate ? Math.floor((Date.parse(`${String(task.dueDate).slice(0, 10)}T00:00:00Z`) - Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)) / 86400000) : null;
        if ((conditions.status && conditions.status !== task.status) || (conditions.priority && conditions.priority !== task.priority) || (trigger === 'deadline_approaching' && conditions.daysBefore !== undefined && daysUntilDue !== conditions.daysBefore)) {
          status = 'skipped';
          details.push('conditions did not match');
        } else {
          for (const action of actions) {
            if (action.type === 'notify_assignees') {
              const [assignees] = await connection.execute<RowDataPacket[]>(
                "SELECT u.id AS userId FROM task_assignees ta JOIN employees e ON e.id=ta.employee_id JOIN users u ON u.id=e.user_id WHERE ta.task_id=? AND e.company_id=? AND e.employment_status='active'",
                [taskId, companyId],
              );
              for (const user of assignees) await connection.execute(
                'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
                [companyId, user.userId, 'automation', 'Automated task update', task.title, 'task', taskId],
              );
              details.push({ action: action.type, count: assignees.length });
            } else if (action.type === 'notify_admins') {
              const [admins] = await connection.execute<RowDataPacket[]>(
                "SELECT id FROM users WHERE company_id=? AND role='company_admin' AND status='active'", [companyId],
              );
              for (const admin of admins) await connection.execute(
                'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
                [companyId, admin.id, 'automation', `Automation: ${rule.name}`, task.title, 'task', taskId],
              );
              details.push({ action: action.type, count: admins.length });
            } else if (action.type === 'notify_project_manager') {
              const [managers] = await connection.execute<RowDataPacket[]>(
                `SELECT DISTINCT u.id AS userId FROM projects p
                 JOIN employees e ON e.id=p.manager_id AND e.company_id=p.company_id
                 JOIN users u ON u.id=e.user_id AND u.company_id=p.company_id
                 WHERE p.id=? AND p.company_id=? AND u.status='active'`,
                [task.projectId, companyId],
              );
              for (const manager of managers) await connection.execute(
                'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
                [companyId, manager.userId, 'automation', `Automation: ${rule.name}`, task.title, 'task', taskId],
              );
              details.push({ action: action.type, count: managers.length });
            } else if (action.type === 'set_priority') {
              await connection.execute('UPDATE tasks SET priority=? WHERE id=? AND company_id=?', [action.priority, taskId, companyId]);
              task.priority = action.priority;
              details.push({ action: action.type, priority: action.priority });
            } else if (action.type === 'assign_employees') {
              const ids = [...new Set(action.employeeIds)];
              if (ids.length) {
                const [employees] = await connection.execute<RowDataPacket[]>(
                  `SELECT id,user_id AS userId FROM employees WHERE company_id=? AND employment_status='active' AND id IN (${ids.map(() => '?').join(',')})`,
                  [companyId, ...ids],
                );
                if (employees.length !== ids.length) throw new Error('Rule contains employees outside this company.');
                for (const employee of employees) {
                  await connection.execute('INSERT IGNORE INTO task_assignees (task_id,employee_id) VALUES (?,?)', [taskId, employee.id]);
                  await connection.execute(
                    'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
                    [companyId, employee.userId, 'automation_assignment', 'Task assigned by automation', task.title, 'task', taskId],
                  );
                }
                details.push({ action: action.type, count: employees.length });
              }
            } else if (action.type === 'create_task_approval') {
              const [existing] = await connection.execute<RowDataPacket[]>(
                "SELECT id FROM approvals WHERE company_id=? AND entity_type='task' AND entity_id=? AND status='pending' LIMIT 1",
                [companyId, taskId],
              );
              if (!existing.length) {
                const [approval] = await connection.execute<any>(
                  'INSERT INTO approvals (company_id,requested_by,entity_type,entity_id,title) VALUES (?,?,?,?,?)',
                  [companyId, task.createdBy, 'task', taskId, `Review completed task: ${task.title}`],
                );
                await connection.execute("INSERT INTO approval_steps (approval_id,step_number,approver_role) VALUES (?,1,'company_admin')", [approval.insertId]);
                const [admins] = await connection.execute<RowDataPacket[]>(
                  "SELECT id FROM users WHERE company_id=? AND role='company_admin' AND status='active'", [companyId],
                );
                for (const admin of admins) await connection.execute(
                  'INSERT INTO notifications (company_id,user_id,kind,title,body,entity_type,entity_id) VALUES (?,?,?,?,?,?,?)',
                  [companyId, admin.id, 'task_approval', 'Task approval requested', task.title, 'task', taskId],
                );
                details.push({ action: action.type, approvalId: approval.insertId });
              }
            }
          }
        }
      } catch (error) {
        status = 'failed';
        details.push(error instanceof Error ? error.message : 'Automation action failed.');
      }
      await connection.execute(
        'INSERT INTO automation_logs (company_id,rule_id,trigger_key,entity_type,entity_id,status,details_json) VALUES (?,?,?,?,?,?,?)',
        [companyId, rule.id, trigger, 'task', taskId, status, JSON.stringify(details)],
      );
    }
  } finally {
    connection.release();
  }
}

export async function runDeadlineAutomations() {
  try {
    const [tasks] = await pool.execute<RowDataPacket[]>(`SELECT t.company_id AS companyId,t.id
      FROM tasks t
      WHERE t.due_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(),INTERVAL 365 DAY)
        AND t.status NOT IN ('completed','cancelled')
        AND EXISTS (SELECT 1 FROM automation_rules r WHERE r.company_id=t.company_id AND r.trigger_key='deadline_approaching' AND r.is_enabled=1)
        AND NOT EXISTS (SELECT 1 FROM automation_logs l WHERE l.entity_type='task' AND l.entity_id=t.id AND l.trigger_key='deadline_approaching' AND l.created_at>=CURDATE())`);
    for (const task of tasks) await runTaskAutomations(Number(task.companyId), 'deadline_approaching', Number(task.id));
  } catch (error) {
    console.error('Deadline automation run failed.', error);
  }
}
