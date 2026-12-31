import { Activity, Bell, BriefcaseBusiness, CalendarDays, CheckCircle2, ChevronRight, CircleAlert, CircleCheck, Clock3, CreditCard, FolderKanban, Inbox, LayoutDashboard, Settings2, Sparkles, Target, Users, Zap } from 'lucide-react';

type Feature = { number: number; name: string; description: string; target: string; group: string; icon: typeof Sparkles };

export const featureCatalog: Feature[] = [
  { number: 1, name: 'My Tasks', description: 'Personal task queue with filters, due dates, priority and status updates.', target: 'My tasks', group: 'Tasks', icon: CircleCheck },
  { number: 2, name: 'Task Assignment', description: 'Assign one or more employees to tasks with role-scoped access.', target: 'My tasks', group: 'Tasks', icon: Users },
  { number: 3, name: 'Task Status Tracking', description: 'Move tasks through backlog, todo, in progress, review, hold, completed and cancelled.', target: 'My tasks', group: 'Tasks', icon: Activity },
  { number: 4, name: 'Calendar & Deadlines', description: 'See project deadlines, milestones, task due dates and company events in one calendar.', target: 'Calendar', group: 'Planning', icon: CalendarDays },
  { number: 5, name: 'Notifications & Inbox', description: 'Live in-app notifications for assignments, approvals, mentions, files and collaboration.', target: 'Inbox', group: 'Communication', icon: Inbox },
  { number: 6, name: 'Comments & @Mentions', description: 'Task discussion threads with @mention notifications to teammates.', target: 'My tasks', group: 'Communication', icon: Bell },
  { number: 7, name: 'Dashboard & Reports', description: 'Role-aware dashboards, project progress and live operational reports.', target: 'Reports', group: 'Insights', icon: LayoutDashboard },
  { number: 8, name: 'Employee Workload Management', description: 'Capacity, utilization and task load for every active employee.', target: 'Resource planning', group: 'Resources', icon: Users },
  { number: 9, name: 'File & Document Attachments', description: 'Secure project and task document uploads with access checks.', target: 'Documents', group: 'Documents', icon: FolderKanban },
  { number: 10, name: 'Forms & Requests', description: 'Build request forms, share them and review submissions with history.', target: 'Forms', group: 'Requests', icon: CheckCircle2 },
  { number: 11, name: 'Recurring Tasks', description: 'Configure daily, weekly or monthly recurring task schedules.', target: 'My tasks', group: 'Tasks', icon: Clock3 },
  { number: 12, name: 'Task Priority Management', description: 'Set and update low, medium, high and urgent task priorities.', target: 'My tasks', group: 'Tasks', icon: CircleAlert },
  { number: 13, name: 'Project Overview', description: 'Portfolio of projects with progress, deadlines, budgets, milestones and dependencies.', target: 'Projects', group: 'Projects', icon: FolderKanban },
  { number: 14, name: 'Approval Management', description: 'Request, review and decide task, leave and project approvals with audit notes.', target: 'Approvals', group: 'Approvals', icon: CheckCircle2 },
  { number: 15, name: 'Workflow Automation', description: 'Trigger notifications, assignments and approvals from task events and deadlines.', target: 'Automation', group: 'Automation', icon: Zap },
  { number: 16, name: 'Portfolio Management', description: 'Group related projects into portfolios and track combined progress and budgets.', target: 'Portfolios', group: 'Projects', icon: BriefcaseBusiness },
  { number: 17, name: 'Goals & OKR Tracking', description: 'Create goals, measurable key results and update progress toward targets.', target: 'Goals & OKRs', group: 'Strategy', icon: Target },
  { number: 18, name: 'Resource Management', description: 'Manage resource allocations, availability and weekly capacity by employee.', target: 'Resource planning', group: 'Resources', icon: Users },
  { number: 19, name: 'Project Dependencies', description: 'Link tasks with dependency types and detect blocked or ready work.', target: 'Projects', group: 'Projects', icon: FolderKanban },
  { number: 20, name: 'Advanced Reporting & Analytics', description: 'Filter workspace reports by month, project and status with export-ready data.', target: 'Reports', group: 'Insights', icon: Activity },
  { number: 21, name: 'Workload Planning', description: 'Plan allocations and availability across upcoming periods without overloading people.', target: 'Resource planning', group: 'Resources', icon: CalendarDays },
  { number: 22, name: 'Cross-Team Collaboration', description: 'Create shared spaces, add members from multiple departments and discuss work in context.', target: 'Cross-team', group: 'Communication', icon: Users },
  { number: 23, name: 'Advanced Approval Workflows', description: 'Build multi-step approval chains with role-based approvers and live step status.', target: 'Approvals', group: 'Approvals', icon: CheckCircle2 },
  { number: 24, name: 'Advanced Automation Rules', description: 'Combine triggers, conditions and multiple actions with execution logs and pause controls.', target: 'Automation', group: 'Automation', icon: Zap },
  { number: 25, name: 'Risk & Issue Tracking', description: 'Log project risks and issues with severity, ownership, status and resolution flow.', target: 'Risks', group: 'Governance', icon: CircleAlert },
  { number: 26, name: 'Time Tracking', description: 'Track billable and non-billable work time with timer entries and approvals.', target: 'Time tracking', group: 'Operations', icon: Clock3 },
  { number: 27, name: 'Strategic Planning', description: 'Turn goals and portfolios into initiatives with owners, timelines and progress.', target: 'Strategic planning', group: 'Strategy', icon: Target },
  { number: 28, name: 'Enterprise Admin Controls', description: 'Workspace administration, attendance settings, roles, permissions and audit controls.', target: 'Settings', group: 'Administration', icon: Settings2 },
  { number: 29, name: 'Custom Project Templates', description: 'Save reusable project blueprints with tasks and milestones, then create projects from them.', target: 'Templates', group: 'Projects', icon: FolderKanban },
  { number: 30, name: 'AI-Powered Work Management', description: 'Ask the workspace assistant for summaries and reports grounded in live records.', target: 'AI assistant', group: 'Insights', icon: Sparkles },
  { number: 31, name: 'Attendance', description: 'Daily check-in/check-out, monthly attendance views and attendance policy settings.', target: 'Attendance', group: 'Operations', icon: CalendarDays },
];

export default function FeaturesPage({ available, onNavigate }: { available: string[]; onNavigate: (target: string) => void }) {
  const groups = [...new Set(featureCatalog.map((feature) => feature.group))];
  return <section className="clients-page">
    <div className="client-summary">
      <article><span className="client-summary-icon lavender"><Sparkles size={17} /></span><span><small>Total features</small><strong>{featureCatalog.length}</strong></span></article>
      <article><span className="client-summary-icon mint"><CheckCircle2 size={17} /></span><span><small>Available for your role</small><strong>{featureCatalog.filter((feature) => available.includes(feature.target)).length}</strong></span></article>
      <article><span className="client-summary-icon peach-tint"><CreditCard size={17} /></span><span><small>Feature groups</small><strong>{groups.length}</strong></span></article>
    </div>
    <article className="panel clients-panel">
      <div className="client-toolbar">
        <div><h2>WorkSphere feature list</h2><p>Every feature below is connected to its live workspace module. Open a feature to use it with real company data.</p></div>
        <span className="client-count">31 features</span>
      </div>
      <div style={{ padding: '0 24px 24px', display: 'grid', gap: 18 }}>
        {groups.map((group) => <section key={group}>
          <h3 style={{ margin: '0 0 10px', fontSize: 13, color: '#6b6c7d', textTransform: 'uppercase', letterSpacing: '.08em' }}>{group}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
            {featureCatalog.filter((feature) => feature.group === group).map((feature) => {
              const allowed = available.includes(feature.target);
              const Icon = feature.icon;
              return <article key={feature.number} style={{ border: '1px solid #e9e8f2', borderRadius: 12, padding: 14, background: '#fff', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 34, height: 34, borderRadius: 9, background: '#f0efff', color: '#5146d8', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Icon size={17} /></span>
                  <div><strong style={{ fontSize: 13 }}>{feature.number}. {feature.name}</strong><small style={{ display: 'block', marginTop: 2, color: '#8a8b9b' }}>{feature.group}</small></div>
                </div>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.55, color: '#626376', flex: 1 }}>{feature.description}</p>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span className={`client-status ${allowed ? 'leave-approved' : 'leave-pending'}`}>{allowed ? 'Live' : 'Role restricted'}</span>
                  <button type="button" className="text-action" disabled={!allowed} onClick={() => onNavigate(feature.target)} style={{ opacity: allowed ? 1 : .45, cursor: allowed ? 'pointer' : 'not-allowed' }}>
                    Open {feature.target} <ChevronRight size={14} />
                  </button>
                </div>
              </article>;
            })}
          </div>
        </section>)}
      </div>
    </article>
  </section>;
}
