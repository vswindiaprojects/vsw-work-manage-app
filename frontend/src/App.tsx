 'use client';

import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  Activity, Bell, BriefcaseBusiness, CalendarDays,
  Check, CheckCircle2, ChevronDown, ChevronRight, CircleAlert, CircleCheck, Clock3, Command, CreditCard,
  FolderKanban, Inbox, LayoutDashboard, Menu, MoreHorizontal, Plus, Search,
  Settings2, Sparkles, Target, Users, X, Zap,
} from 'lucide-react';
import ClientsPage from './ClientsPage';
import ProjectsPage from './ProjectsPage';
import ProjectTeamAssignmentPage from './ProjectTeamAssignmentPage';
import SuperAdminPage from './SuperAdminPage';
import EmployeesPage from './EmployeesPage';
import TasksPage from './TasksPage';
import EmployeeProjectsPage from './EmployeeProjectsPage';
import AttendancePage from './AttendancePage';
import QuickAttendance from './QuickAttendance';
import LeavePage from './LeavePage';
import TimeTrackingPage from './TimeTrackingPage';
import GoalsPage from './GoalsPage';
import CalendarPage from './CalendarPage';
import ClientPortalPage from './ClientPortalPage';
import AutomationPage from './AutomationPage';
import BillingPage from './BillingPage';
import EnterpriseModulesPage from './EnterpriseModulesPage';
import ResourcePlanningPage from './ResourcePlanningPage';
import ReportsPage from './ReportsPage';
import AIProjectAssistantPage from './AIProjectAssistantPage';
import FeaturesPage from './FeaturesPage';
import AdminControlsPage from './AdminControlsPage';
import PortfoliosPage from './PortfoliosPage';
import StrategicPlanningPage from './StrategicPlanningPage';
import TemplatesPage from './TemplatesPage';
import CrossTeamPage from './CrossTeamPage';
import ApprovalsPage from './ApprovalsPage';

const ActivityChart = lazy(() => import('./ActivityChart'));

type Summary = {
  clients: number; employees: number; activeProjects: number; pendingTasks: number;
  overdueTasks: number; presentToday: number; attendanceRate: number;
  projectTrend: { month: string; projects: number; tasks: number }[];
  dailyTrend: { month: string; projects: number; tasks: number }[];
  projectCumulative: { month: string; projects: number; tasks: number }[];
  tasks: { id: number; title: string; project: string; assignee: string; initials: string; color: string; due: string; priority: string; status: string }[];
  workload: { name: string; initials: string; role: string; done: number; total: number; color: string }[];
};
type AppUser = { id: number; companyId: number | null; email: string; name: string; role: 'super_admin' | 'company_admin' | 'project_manager' | 'team_leader' | 'employee' | 'client' };
type AuthMode = 'login' | 'register' | 'forgot' | 'activate' | 'reset';
type Notification = { id: number; kind: string; title: string; body: string; entityType: string | null; entityId: number | null; readAt: string | null; createdAt: string };

const nav = [
  { label: 'Overview', icon: LayoutDashboard, group: 'WORKSPACE' },
  { label: 'Features', icon: Sparkles, group: 'WORKSPACE' },
  { label: 'My tasks', icon: CircleCheck, group: 'WORKSPACE' },
  { label: 'My projects', icon: FolderKanban, group: 'WORKSPACE' },
  { label: 'Projects', icon: FolderKanban, group: 'WORKSPACE' },
  { label: 'Portfolios', icon: BriefcaseBusiness, group: 'WORKSPACE' },
  { label: 'Templates', icon: FolderKanban, group: 'WORKSPACE' },
  { label: 'Calendar', icon: CalendarDays, group: 'WORKSPACE' },
  { label: 'Clients', icon: BriefcaseBusiness, group: 'MANAGE' },
  { label: 'People', icon: Users, group: 'MANAGE' },
  { label: 'Risks', icon: CircleAlert, group: 'MANAGE' },
  { label: 'Issues', icon: CircleAlert, group: 'MANAGE' },
  { label: 'Documents', icon: FolderKanban, group: 'MANAGE' },
  { label: 'Forms', icon: CheckCircle2, group: 'MANAGE' },
  { label: 'Resource planning', icon: Users, group: 'MANAGE' },
  { label: 'Attendance', icon: CalendarDays, group: 'MANAGE' },
  { label: 'Time tracking', icon: Clock3, group: 'MANAGE' },
  { label: 'Approvals', icon: CheckCircle2, group: 'MANAGE' },
  { label: 'Cross-team', icon: Users, group: 'MANAGE' },
  { label: 'Billing', icon: CreditCard, group: 'MANAGE' },
  { label: 'My leave', icon: Clock3, group: 'MANAGE' },
  { label: 'Reports', icon: Activity, group: 'INSIGHTS' },
  { label: 'AI assistant', icon: Sparkles, group: 'INSIGHTS' },
  { label: 'Goals & OKRs', icon: Target, group: 'INSIGHTS' },
  { label: 'Strategic planning', icon: Target, group: 'INSIGHTS' },
  { label: 'Automation', icon: Zap, group: 'INSIGHTS' },
  { label: 'Inbox', icon: Inbox, group: 'INSIGHTS' },
];

const emptySummary: Summary = {
  clients: 0, employees: 0, activeProjects: 0, pendingTasks: 0, overdueTasks: 0,
  presentToday: 0, attendanceRate: 0, projectTrend: [], dailyTrend: [], projectCumulative: [], tasks: [], workload: [],
};

const formatDate = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' });

function App({ portal }: { portal?: 'admin' | 'super-admin' }) {
  const requiredRole = portal === 'admin' ? 'company_admin' : portal === 'super-admin' ? 'super_admin' : null;
  const portalLabel = portal === 'admin' ? 'Company Admin Portal' : portal === 'super-admin' ? 'Super Admin Portal' : null;
  const [active, setActive] = useState(portal === 'super-admin' ? 'Global dashboard' : 'Overview');
  const [summary, setSummary] = useState<Summary>(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('worksphere_summary_cache') ?? 'null');
      if (cached && Array.isArray(cached.projectCumulative) && Array.isArray(cached.projectTrend)) return { ...emptySummary, ...cached };
    } catch { /* ignore cache */ }
    return emptySummary;
  });
  const [portalData, setPortalData] = useState<any>(null);
  const [connected, setConnected] = useState(false);
  const [summaryLoaded, setSummaryLoaded] = useState(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('worksphere_summary_cache') ?? 'null');
      return Boolean(cached && Array.isArray(cached.projectCumulative));
    } catch { return false; }
  });
  const [trendRange, setTrendRange] = useState<'year' | 'month' | 'projects'>('projects');
  const [user, setUser] = useState<AppUser | null>(() => { try { return JSON.parse(localStorage.getItem('worksphere_user') ?? 'null') as AppUser | null; } catch { return null; } });
  const [search, setSearch] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showLogin, setShowLogin] = useState(() => new URLSearchParams(location.search).has('activate') || new URLSearchParams(location.search).has('reset'));
  const [authMode, setAuthMode] = useState<AuthMode>(() => new URLSearchParams(location.search).has('activate') ? 'activate' : new URLSearchParams(location.search).has('reset') ? 'reset' : 'login');
  const [authToken] = useState(() => new URLSearchParams(location.search).get('activate') ?? new URLSearchParams(location.search).get('reset') ?? '');
  const [notifications, setNotifications] = useState<Notification[]>([]); const [unreadCount, setUnreadCount] = useState(0); const [notificationsOpen, setNotificationsOpen] = useState(false);
  const apiBase = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '');

  useEffect(() => {
    if (!apiBase) return;
    const originalFetch = window.fetch.bind(window);
    let refreshInFlight: Promise<{ accessToken: string; user: AppUser } | null> | null = null;
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const requestUrl = input instanceof Request ? input.url : String(input);
      if (!requestUrl.startsWith(`${apiBase}/api/`)) return originalFetch(input, init);
      const requestHeaders = new Headers(input instanceof Request ? input.headers : undefined);
      new Headers(init?.headers).forEach((value, key) => requestHeaders.set(key, value));
      const tokenBefore = token();
      if (tokenBefore && !requestHeaders.has('Authorization')) requestHeaders.set('Authorization', `Bearer ${tokenBefore}`);
      const requestInit: RequestInit = { ...init, headers: requestHeaders, credentials: 'include' };
      const authEndpoint = /\/api\/auth\/(login|register|activate|forgot-password|reset-password|refresh|logout)(?:\?|$)/.test(requestUrl);
      const firstResponse = await originalFetch(input, requestInit);
      if (firstResponse.status !== 401 || authEndpoint || !tokenBefore) return firstResponse;
      if (!refreshInFlight) {
        refreshInFlight = originalFetch(`${apiBase}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
          .then(async (response) => { if (!response.ok) return null; const result = await response.json(); return result.data as { accessToken: string; user: AppUser }; })
          .catch(() => null)
          .finally(() => { refreshInFlight = null; });
      }
      const session = await refreshInFlight;
      if (!session) {
        localStorage.removeItem('worksphere_access_token'); localStorage.removeItem('worksphere_user'); localStorage.removeItem('worksphere_summary_cache');
        window.dispatchEvent(new CustomEvent('worksphere:session-expired'));
        return firstResponse;
      }
      localStorage.setItem('worksphere_access_token', session.accessToken);
      localStorage.setItem('worksphere_user', JSON.stringify(session.user));
      window.dispatchEvent(new CustomEvent('worksphere:session-updated', { detail: session.user }));
      const retryHeaders = new Headers(requestHeaders); retryHeaders.set('Authorization', `Bearer ${session.accessToken}`);
      return originalFetch(input, { ...requestInit, headers: retryHeaders });
    };
    return () => { window.fetch = originalFetch; };
  }, [apiBase]);

  useEffect(() => {
    const onExpired = () => { setUser(null); setConnected(false); setSummaryLoaded(false); setSummary(emptySummary); setActive('Overview'); };
    const onUpdated = (event: Event) => setUser((event as CustomEvent<AppUser>).detail);
    window.addEventListener('worksphere:session-expired', onExpired);
    window.addEventListener('worksphere:session-updated', onUpdated);
    return () => { window.removeEventListener('worksphere:session-expired', onExpired); window.removeEventListener('worksphere:session-updated', onUpdated); };
  }, []);

  useEffect(() => {
    if (!apiBase) return;
    if (!token()) {
      fetch(`${apiBase}/api/auth/refresh`, { method: 'POST', credentials: 'include' })
        .then(async (response) => { if (!response.ok) return; const result = await response.json(); localStorage.setItem('worksphere_access_token', result.data.accessToken); localStorage.setItem('worksphere_user', JSON.stringify(result.data.user)); setUser(result.data.user as AppUser); window.dispatchEvent(new CustomEvent('worksphere:session-updated', { detail: result.data.user })); })
        .catch(() => undefined);
      return;
    }
    let cancelled = false;
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    async function loadJson(path: string, attempts: number) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        try {
          const response = await fetch(`${apiBase}${path}`, { headers: { Authorization: `Bearer ${token()}` } });
          if (response.ok) return { ok: true as const, body: await response.json() };
          if (response.status >= 400 && response.status < 500) return { ok: false as const, status: response.status };
        } catch { /* cold start ? retry */ }
        if (attempt < attempts - 1) await sleep(1500);
      }
      return { ok: false as const, status: 0 };
    }
    (async () => {
      if (user?.role === 'company_admin') {
        const dashboard = await loadJson('/api/dashboard/summary', 4);
        if (cancelled) return;
        if (dashboard.ok) {
          setSummary(dashboard.body.data);
          setSummaryLoaded(true);
          setConnected(true);
          try { localStorage.setItem('worksphere_summary_cache', JSON.stringify(dashboard.body.data)); } catch { /* storage full */ }
        } else if (dashboard.status === 401) {
          setConnected(false);
        }
      }
      const portals = await loadJson('/api/portals/me', 3);
      if (cancelled) return;
      if (portals.ok) {
        const body = portals.body;
        setPortalData(body.data);
        setActive((current) => (Array.isArray(body.data.navigation) && body.data.navigation.includes(current)) ? current : body.data.title);
        if (user?.role !== 'company_admin') { setSummary(emptySummary); setSummaryLoaded(true); }
        setConnected(true);
      } else if (portals.status === 401 || portals.status === 403) {
        setConnected(false);
      } else if (user?.role !== 'company_admin') {
        setConnected(false);
      }
    })();
    return () => { cancelled = true; };
  }, [apiBase, user?.role, user?.id]);

  async function refreshNotifications() {
    if (!apiBase || !connected || !token()) return;
    try {
      const response = await fetch(`${apiBase}/api/notifications?limit=50`, { headers: { Authorization: `Bearer ${token()}` } });
      if (!response.ok) return;
      const result = await response.json();
      setNotifications(Array.isArray(result.data) ? result.data : []);
      setUnreadCount(Number(result.unreadCount ?? 0));
    } catch { /* keep the last loaded notifications */ }
  }

  useEffect(() => {
    if (!apiBase || !connected || !token()) return;
    void refreshNotifications();
  }, [apiBase, connected]);

  useEffect(() => {
    if (!apiBase || !connected || !token() || !user) return;
    fetch(`${apiBase}/api/portals/me`, { headers: { Authorization: `Bearer ${token()}` } })
      .then(async (response) => { if (!response.ok) throw new Error('Portal data unavailable'); const result = await response.json(); setPortalData(result.data); })
      .catch(() => setPortalData(null));
  }, [apiBase, connected, user?.role]);

  async function openNotification(notification: Notification) {
    if (apiBase && token() && !notification.readAt) {
      await fetch(`${apiBase}/api/notifications/${notification.id}/read`, { method: 'PATCH', headers: { Authorization: `Bearer ${token()}` } });
      setNotifications((items) => items.map((item) => item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item));
      setUnreadCount((count) => Math.max(0, count - 1));
    }
    const role = user?.role ?? '';
    const kind = String(notification.kind ?? '');
    const type = String(notification.entityType ?? '');
    let target = 'Inbox';
    if (type === 'collaboration' || kind.startsWith('collaboration')) target = 'Cross-team';
    else if (kind.startsWith('approval') || kind === 'task_approval') target = 'Approvals';
    else if (type === 'leave') target = role === 'employee' ? 'My leave' : 'Approvals';
    else if (type === 'time_entry') target = role === 'employee' ? 'Time tracking' : 'Approvals';
    else if (type === 'deliverable') target = role === 'client' ? 'Approvals' : 'Projects';
    else if (type === 'project') target = role === 'client' ? 'My projects' : 'Projects';
    else if (type === 'form') target = role === 'employee' || role === 'team_leader' ? 'Assigned forms' : 'Forms';
    else if (type === 'risk' || kind.includes('risk')) target = 'Risks';
    else if (type === 'issue' || kind.includes('issue')) target = 'Issues';
    else if (kind.includes('mention') || type === 'comment') target = role === 'employee' ? 'Comments' : 'My tasks';
    else if (type === 'task') target = kind.includes('approval') && ['company_admin', 'team_leader'].includes(role) ? 'Approvals' : 'My tasks';
    else if (type === 'file' || type === 'document') target = role === 'employee' ? 'File upload' : 'Documents';
    const allowedNav = portalData?.navigation as string[] | undefined;
    if (allowedNav?.length && !allowedNav.includes(target)) target = portalData?.title ?? (role === 'client' ? 'Client dashboard' : 'My tasks');
    if (target === 'Inbox' && !['company_admin', 'employee'].includes(role)) target = portalData?.title ?? 'My tasks';
    setActive(target);
    setNotificationsOpen(false);
  }

  async function markAllRead() {
    if (!apiBase || !token()) return;
    await fetch(`${apiBase}/api/notifications/read-all`, { method: 'POST', headers: { Authorization: `Bearer ${token()}` } });
    setNotifications((items) => items.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() }))); setUnreadCount(0);
  }

  const portalIcon = (label: string) => {
    if (/dashboard|overview/i.test(label)) return LayoutDashboard;
    if (/feature/i.test(label)) return Sparkles;
    if (/portfolio/i.test(label)) return BriefcaseBusiness;
    if (/strategic|goal/i.test(label)) return Target;
    if (/template/i.test(label)) return FolderKanban;
    if (/cross-team/i.test(label)) return Users;
    if (/task|approval|form/i.test(label)) return CircleCheck;
    if (/project|milestone|document/i.test(label)) return FolderKanban;
    if (/people|team|user|admin|resource|workload/i.test(label)) return Users;
    if (/calendar|time/i.test(label)) return CalendarDays;
    if (/risk|issue|audit/i.test(label)) return CircleAlert;
    if (/report/i.test(label)) return Activity;
    if (/setting/i.test(label)) return Settings2;
    if (/notification|inbox/i.test(label)) return Bell;
    if (/client|budget|billing/i.test(label)) return BriefcaseBusiness;
    if (/assistant/i.test(label)) return Sparkles;
    if (/automation/i.test(label)) return Zap;
    return Target;
  };
  const portalGroup = (label: string) => {
    if (/dashboard|overview/i.test(label)) return 'WORKSPACE';
    if (/^(Features|Projects|My projects|My tasks|Calendar|Portfolios|Templates|Cross-team|Approvals|Milestones|Workload)$/i.test(label)) return 'WORKSPACE';
    if (/^(Clients|People|Team assignment|Team members|Resource planning|Attendance|Time tracking|My leave|Risks|Issues|Documents|File upload|Forms|Assigned forms|Feedback|Communication|Client communication|Comments|My projects)$/i.test(label)) return 'MANAGE';
    if (/^(Users|Admins|Roles & permissions|System settings|Settings|Audit logs|Global reports|Notifications|Billing)$/i.test(label)) return 'MANAGE';
    return 'INSIGHTS';
  };
  const portalNav = (portalData?.navigation as string[] | undefined)?.map((label) => ({ label, icon: portalIcon(label), group: portalGroup(label) }));
  const visibleNav = portalNav?.length ? portalNav : user?.role === 'employee' ? nav.filter((item) => ['Features', 'My tasks', 'My projects', 'Attendance', 'Time tracking', 'My leave', 'Approvals', 'Cross-team', 'Inbox', 'Resource planning', 'Reports', 'AI assistant'].includes(item.label)) : user?.role === 'client' ? nav.filter((item) => ['Features', 'My projects', 'Billing', 'Inbox'].includes(item.label)) : nav.filter((item) => item.label !== 'My leave' && item.label !== 'My projects');

  const filteredTasks = useMemo(() => summary.tasks.filter((task) =>
    `${task.title} ${task.project} ${task.assignee}`.toLowerCase().includes(search.toLowerCase())), [search, summary.tasks]);
  const role = user?.role ?? '';

  function completeAuthentication(data: Summary, nextUser: AppUser) {
    setSummary(data); setSummaryLoaded(nextUser.role === 'company_admin'); setUser(nextUser); setConnected(true); setPortalData(null);
    if (nextUser.role === 'company_admin') { try { localStorage.setItem('worksphere_summary_cache', JSON.stringify(data)); } catch { /* ignore */ } }
    setActive(({ super_admin: 'Global dashboard', project_manager: 'Project dashboard', team_leader: 'Team dashboard', employee: 'My dashboard', client: 'Client dashboard', company_admin: 'Overview' })[nextUser.role]);
    setShowLogin(false); window.history.replaceState({}, '', location.pathname);
    window.dispatchEvent(new CustomEvent('worksphere:session-updated', { detail: nextUser }));
  }

  if (requiredRole && user?.role !== requiredRole) {
    return <LoginDialog apiBase={apiBase} initialMode={authMode} initialToken={authToken} onModeChange={setAuthMode} onClose={() => undefined} onAuthenticated={completeAuthentication} requiredRole={requiredRole} portalTitle={portalLabel ?? undefined} locked switchPortal={portal === 'admin' ? { label: 'Go to Super Admin Portal', href: '/super-admin' } : { label: 'Go to Company Admin Portal', href: '/admin' }} />;
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
        <div className="brand"><div className="brand-mark"><Command size={18} strokeWidth={2.6} /></div><span>worksphere</span><button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X size={18} /></button></div>
        <button className="workspace-switch"><div className="workspace-logo">W</div><span className="workspace-copy"><strong>WorkSphere</strong><small>{user ? 'Connected workspace' : 'Sign in to connect'}</small></span><ChevronDown size={15} /></button>
        {['WORKSPACE', 'MANAGE', 'INSIGHTS'].map((group) => <div className="nav-group" key={group}><p className="nav-caption">{group}</p>{visibleNav.filter((item) => item.group === group).map((item) => <button key={item.label} className={`nav-item ${active === item.label ? 'nav-active' : ''}`} onClick={() => { setActive(item.label); setMobileOpen(false); }}><item.icon size={17} strokeWidth={1.8} /><span>{item.label}</span></button>)}</div>)}
        <div className="sidebar-bottom">{portal === 'admin' && <button className="nav-item" onClick={() => { window.location.href = '/super-admin'; }}><Users size={17} strokeWidth={1.8} /><span>Super Admin Portal</span></button>}{portal === 'super-admin' && <button className="nav-item" onClick={() => { window.location.href = '/admin'; }}><Users size={17} strokeWidth={1.8} /><span>Company Admin Portal</span></button>}{['company_admin','super_admin'].includes(user?.role ?? '') && <button className="nav-item" onClick={() => setActive(user?.role === 'super_admin' ? 'System settings' : 'Settings')}><Settings2 size={17} /><span>Settings</span></button>}<div className="profile"><div className="avatar avatar-indigo">{user?.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('') ?? '—'}</div><span className="profile-copy"><strong>{user?.name ?? 'Not signed in'}</strong><small>{user?.role?.replace('_', ' ') ?? 'Live workspace'}</small></span>{user ? <button className="profile-signout" onClick={() => { window.dispatchEvent(new Event('worksphere:clerk-signout')); if(apiBase) void fetch(`${apiBase}/api/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => undefined); localStorage.removeItem('worksphere_access_token'); localStorage.removeItem('worksphere_user'); localStorage.removeItem('worksphere_summary_cache'); setUser(null); setConnected(false); setSummaryLoaded(false); setSummary(emptySummary); setActive('Overview'); }}>Sign out</button> : <MoreHorizontal size={18} />}</div></div>
      </aside>
      {mobileOpen && <button className="scrim" onClick={() => setMobileOpen(false)} aria-label="Close navigation" />}

      <main className="main-area">
        <header className="topbar"><div className="top-left"><button className="icon-button mobile-menu" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu size={20} /></button><div className="breadcrumbs">Workspace <ChevronRight size={14} /> <strong>{active}</strong></div></div><div className="top-actions"><label className="global-search"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search anything..." /><kbd>⌘ K</kbd></label><div className="notification-wrap"><button className="icon-button notification-button" aria-label="Notifications" onClick={() => setNotificationsOpen((open) => !open)}><Bell size={18} />{unreadCount > 0 && <i />}</button>{notificationsOpen && <div className="notification-popover"><div className="notification-heading"><strong>Notifications</strong><button onClick={() => void markAllRead()}>Mark all read</button></div>{notifications.length ? notifications.map((notification) => <button className={`notification-item ${notification.readAt ? '' : 'notification-unread'}`} key={notification.id} onClick={() => void openNotification(notification)}><span className="notification-dot" /><span><strong>{notification.title}</strong><small>{notification.body || notification.kind.replaceAll('_', ' ')}</small><time>{new Date(notification.createdAt).toLocaleString()}</time></span></button>) : <div className="notification-empty">You’re all caught up.</div>}</div>}</div><div className="avatar avatar-indigo top-avatar">{user?.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('') ?? '—'}</div></div></header>

        <div className="content-wrap">
          <div className="page-heading"><div><div className="eyebrow">{active === 'Overview' ? formatDate.format(new Date()) : 'WORKSPACE'}</div><h1>{active === 'Overview' ? <>{user ? `Good morning, ${user.name.split(' ')[0]}` : 'Welcome to WorkSphere'} <span className="wave">✦</span></> : active}</h1><p>{active === 'Overview' ? 'Here’s what’s happening across your workspace today.' : `Manage ${active.toLowerCase()} across your workspace.`}</p></div>{active === 'Overview' && <button className="primary-button" onClick={() => setActive('Projects')}><Plus size={17} /> Create new <ChevronDown size={14} /></button>}</div>

          {!connected && <div className="connect-banner"><Sparkles size={16} /><span>{apiBase ? 'Sign in to load live workspace records.' : 'Live API is not configured for this deployment.'}</span><button onClick={() => setShowLogin(true)}>{apiBase ? 'Sign in' : 'Setup guide'} <ChevronRight size={14} /></button></div>}

          {portalData && active === portalData.title ? <>{user?.role === 'employee' && <article className="panel" style={{ padding: 17, marginBottom: 15 }}><div className="panel-heading"><div><h2>Today’s attendance</h2><p>Mark check in or check out with your current location</p></div></div><QuickAttendance apiBase={apiBase} signedIn={connected} employeeMode /></article>}<PortalHome data={portalData} /></> : active === 'Overview' ? <>
          {summaryLoaded ? <>


          <section className="dashboard-grid"><article className="panel progress-panel"><div className="panel-heading"><div><h2>Project activity</h2><p>Tasks completed across your workspace</p></div><div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><select className="select-button" aria-label="Project activity range" value={trendRange} onChange={(e) => setTrendRange(e.target.value as 'year' | 'month' | 'projects')} style={{ cursor: 'pointer', paddingRight: 10 }}><option value="projects">By project (ascending)</option><option value="year">This year</option><option value="month">This month (daily)</option></select><a href="/project-activity-graph.html" style={{ fontSize: 11, color: '#5b50e8', textDecoration: 'none', fontWeight: 600 }}>Full page ?</a></div></div><div className="chart-wrap" style={{ height: 'auto', margin: '0' }}><Suspense fallback={<div className="chart-loading">Loading chart…</div>}><ActivityChart data={trendRange === 'projects' ? summary.projectCumulative : trendRange === 'year' ? summary.projectTrend : summary.dailyTrend} connected={connected} cumulative={trendRange === 'projects'} /></Suspense></div></article>

            <article className="panel attendance-panel"><div className="panel-heading"><div><h2>Today’s attendance</h2><p>Employee check-in overview</p></div><button className="more-button" aria-label="More attendance options"><MoreHorizontal size={19} /></button></div><div className="attendance-total"><div className="attendance-ring"><div><strong>{summary.attendanceRate}%</strong><small>attendance</small></div></div><div className="attendance-count"><span><i className="legend-dot indigo-dot" />Present <strong>{summary.presentToday}</strong></span><span><i className="legend-dot gray-dot" />Not checked in <strong>{Math.max(0, summary.employees - summary.presentToday)}</strong></span></div></div><div className="attendance-foot"><span><Clock3 size={15} />Live attendance records</span><button onClick={() => setActive('Attendance')}>View attendance <ChevronRight size={14} /></button></div><QuickAttendance apiBase={apiBase} signedIn={connected} onCounts={(presentToday, attendanceRate) => setSummary((current) => { const next = { ...current, presentToday, attendanceRate }; try { localStorage.setItem('worksphere_summary_cache', JSON.stringify(next)); } catch { /* ignore */ } return next; })} /></article>
          </section>

          <section className="stats-grid">
            <StatCard icon={<BriefcaseBusiness size={17} />} label="Total clients" value={summary.clients} foot="Live workspace records" tone="lavender" />
            <StatCard icon={<Users size={17} />} label="Team members" value={summary.employees} foot="Live workspace records" tone="blue-tint" />
            <StatCard icon={<FolderKanban size={17} />} label="Active projects" value={summary.activeProjects} foot="Live workspace records" tone="mint" />
            <StatCard icon={<CircleCheck size={17} />} label="Tasks to complete" value={summary.pendingTasks} foot={`${summary.overdueTasks} overdue`} tone="peach-tint" />
          </section>

          <section className="lower-grid"><article className="panel task-panel"><div className="panel-heading task-heading"><div><h2>Tasks that need attention</h2><p>Your team’s latest tasks and updates</p></div><div className="task-controls"><button className="select-button">All projects <ChevronDown size={14} /></button><button className="text-action" onClick={() => setActive('My tasks')}>View all <ChevronRight size={14} /></button></div></div><div className="task-table-wrap"><table className="task-table"><thead><tr><th>Task</th><th>Assignee</th><th>Due date</th><th>Priority</th><th>Status</th><th /></tr></thead><tbody>{filteredTasks.map((task) => <tr key={task.id}><td><div className="task-name"><span className="task-check"><Check size={12} /></span><span><strong>{task.title}</strong><small>{task.project}</small></span></div></td><td><div className="assignee"><div className={`avatar avatar-${task.color}`}>{task.initials}</div>{task.assignee}</div></td><td className={task.due === 'Today' ? 'due-today' : ''}>{task.due}</td><td><span className={`priority priority-${task.priority.toLowerCase()}`}><i />{task.priority}</span></td><td><span className={`status status-${task.status.toLowerCase().replace(' ', '-')}`}>{task.status}</span></td><td><button className="row-more" aria-label="Task options"><MoreHorizontal size={17} /></button></td></tr>)}</tbody></table>{filteredTasks.length === 0 && <div className="empty-state"><Search size={19} /><strong>No tasks found</strong><span>Try another search term.</span></div>}</div></article>

            <article className="panel workload-panel"><div className="panel-heading"><div><h2>Team workload</h2><p>Tasks assigned this week</p></div><button className="more-button" aria-label="More workload options"><MoreHorizontal size={19} /></button></div><div className="workload-list">{summary.workload.map((person) => <div className="workload-row" key={person.name}><div className={`avatar avatar-${person.color}`}>{person.initials}</div><div className="workload-info"><div className="workload-label"><span><strong>{person.name}</strong><small>{person.role}</small></span><b>{person.done}/{person.total}</b></div><div className="progress-track"><i style={{ width: `${(person.done / person.total) * 100}%` }} /></div></div></div>)}</div><button className="workload-link" onClick={() => setActive('People')}>See team workload <ChevronRight size={14} /></button></article></section>

          <footer className="page-footer"><span><span className="footer-dot" />Live database records</span><span>Dashboard data loaded</span></footer>
          </> : <section className="module-placeholder panel"><div className="module-icon">{connected ? <CircleAlert size={20} /> : <Sparkles size={20} />}</div><h2>{connected ? 'Loading live workspace data?' : 'Sign in to view live Project activity'}</h2><p>{connected ? 'Reconnecting to the live workspace API. The chart will appear automatically.' : 'Sign in with your WorkSphere account to load real workspace data and the animated Project activity graph.'}</p>{connected ? <button className="primary-button" onClick={() => window.location.reload()}>Retry <ChevronRight size={14} /></button> : <button className="primary-button" onClick={() => setShowLogin(true)}>Sign in <ChevronRight size={14} /></button>}</section>}
          </> :
          active === 'Features' ? <FeaturesPage available={visibleNav.map((item) => item.label)} onNavigate={setActive} /> :
          user?.role === 'super_admin' && ['Users', 'Admins', 'Projects', 'Roles & permissions', 'System settings', 'Audit logs', 'Global reports', 'Notifications'].includes(active) ? <SuperAdminPage apiBase={apiBase} section={active} userId={user.id} /> :
          active === 'Clients' && role === 'company_admin' ? <ClientsPage apiBase={apiBase} signedIn={connected} role={role} onSignIn={() => setShowLogin(true)} /> :
          user?.role === 'client' && ['My projects', 'Milestones', 'Approvals', 'Feedback', 'Communication'].includes(active) ? <ClientPortalPage apiBase={apiBase} signedIn={connected} onSignIn={() => setShowLogin(true)} /> :
          active === 'Team assignment' ? <ProjectTeamAssignmentPage apiBase={apiBase} /> :
          active === 'Projects' ? <ProjectsPage apiBase={apiBase} signedIn={connected} role={role} onSignIn={() => setShowLogin(true)} /> :
          active === 'Portfolios' ? <PortfoliosPage apiBase={apiBase} signedIn={connected} role={role} onSignIn={() => setShowLogin(true)} /> :
          active === 'Templates' ? <TemplatesPage apiBase={apiBase} signedIn={connected} onSignIn={() => setShowLogin(true)} /> :
          active === 'Strategic planning' ? <StrategicPlanningPage apiBase={apiBase} signedIn={connected} role={role} onSignIn={() => setShowLogin(true)} /> :
          active === 'Cross-team' ? <CrossTeamPage apiBase={apiBase} signedIn={connected} role={role} onSignIn={() => setShowLogin(true)} /> :
          active === 'People' || active === 'Team members' ? <EmployeesPage apiBase={apiBase} signedIn={connected} role={role} readOnly={role !== 'company_admin'} onSignIn={() => setShowLogin(true)} /> :
          active === 'My tasks' ? <TasksPage apiBase={apiBase} signedIn={connected} role={role} employeeMode={role === 'employee'} onSignIn={() => setShowLogin(true)} /> :
          active === 'Approvals' ? <ApprovalsPage apiBase={apiBase} signedIn={connected} role={role} onSignIn={() => setShowLogin(true)} /> :
          active === 'My projects' && role === 'employee' ? <EmployeeProjectsPage apiBase={apiBase} signedIn={connected} /> :
          active === 'My projects' && portalData ? <PortalHome data={portalData} section={active} /> :
          active === 'Calendar' ? <CalendarPage apiBase={apiBase} signedIn={connected} role={role} userId={user?.id} canSchedule={['company_admin','project_manager','team_leader'].includes(role)} onSignIn={() => setShowLogin(true)} /> :
          active === 'Attendance' ? <AttendancePage apiBase={apiBase} signedIn={connected} employeeMode={role === 'employee'} onSignIn={() => setShowLogin(true)} /> :
          active === 'Settings' && role === 'company_admin' ? <AdminControlsPage apiBase={apiBase} onNavigate={setActive} /> :
          (active === 'Settings' || active === 'Admin controls') ? <AttendancePage apiBase={apiBase} signedIn={connected} employeeMode={false} onSignIn={() => setShowLogin(true)} /> :
          active === 'Reports' ? <ReportsPage apiBase={apiBase} role={role} signedIn={connected} onSignIn={() => setShowLogin(true)} /> :
          active === 'Resource planning' || active === 'Workload' ? <ResourcePlanningPage apiBase={apiBase} /> :
          active === 'AI assistant' ? <AIProjectAssistantPage apiBase={apiBase} /> :
          active === 'Time tracking' ? <TimeTrackingPage apiBase={apiBase} signedIn={connected} employeeMode={role === 'employee'} onSignIn={() => setShowLogin(true)} /> :
          active === 'Billing' ? <BillingPage apiBase={apiBase} signedIn={connected} role={role} onSignIn={() => setShowLogin(true)} /> :
          active === 'Inbox' ? <InboxPanel notifications={notifications} unreadCount={unreadCount} onOpen={(notification) => { void openNotification(notification); }} onMarkAllRead={() => { void markAllRead(); }} onRefresh={() => { void refreshNotifications(); }} /> :
          active === 'Goals & OKRs' ? <GoalsPage apiBase={apiBase} signedIn={connected} onSignIn={() => setShowLogin(true)} /> :
          active === 'Automation' ? <AutomationPage apiBase={apiBase} signedIn={connected} onSignIn={() => setShowLogin(true)} /> :
          active === 'My leave' ? <LeavePage apiBase={apiBase} signedIn={connected} employeeMode={role === 'employee'} onSignIn={() => setShowLogin(true)} /> :
          active === 'Comments' ? <TasksPage apiBase={apiBase} signedIn={connected} role={role} employeeMode={role === 'employee'} onSignIn={() => setShowLogin(true)} /> :
          ['Risks','Issues','Documents','File upload','Forms','Assigned forms'].includes(active) ? <EnterpriseModulesPage apiBase={apiBase} section={active === 'File upload' ? 'Documents' : active} onSignIn={() => setShowLogin(true)} /> :
          portalData ? <PortalHome data={portalData} section={active} /> :
          <section className="module-placeholder panel"><div className="module-icon"><Sparkles size={20} /></div><p className="eyebrow">WORKSPACE MODULE</p><h2>{active}</h2><p>Live portal data appears here when this module has records. This view uses the authenticated workspace data.</p><button className="primary-button" onClick={() => setActive(portalData?.title ?? 'Overview')}>Back to dashboard <ChevronRight size={15} /></button></section>}
        </div>
      </main>
      {showLogin && <LoginDialog apiBase={apiBase} initialMode={authMode} initialToken={authToken} onModeChange={setAuthMode} onClose={() => setShowLogin(false)} onAuthenticated={completeAuthentication} />}
    </div>
  );
}

function token() { return localStorage.getItem('worksphere_access_token'); }

function InboxPanel({ notifications, unreadCount, onOpen, onMarkAllRead, onRefresh }: { notifications: Notification[]; unreadCount: number; onOpen: (notification: Notification) => void; onMarkAllRead: () => void; onRefresh: () => void }) {
  useEffect(() => { onRefresh(); }, []);
  return <section className="panel">
    <div className="panel-heading">
      <div><h2>Inbox</h2><p>{unreadCount > 0 ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'All caught up'}</p></div>
      <div className="task-controls">
        <button type="button" className="select-button" onClick={onRefresh}>Refresh</button>
        {unreadCount > 0 && <button type="button" className="primary-button" onClick={onMarkAllRead}><Check size={15} /> Mark all read</button>}
      </div>
    </div>
    {notifications.length > 0 ? <div className="portal-list">{notifications.map((notification) => <button type="button" className={`notification-item ${notification.readAt ? '' : 'notification-unread'}`} style={{ width: '100%', textAlign: 'left' }} key={notification.id} onClick={() => onOpen(notification)}>
      <span className="notification-dot" />
      <span><strong>{notification.title}</strong><small>{notification.body}</small><small>{new Date(notification.createdAt).toLocaleString()}</small></span>
    </button>)}</div> : <div className="empty-state"><Inbox size={19} /><strong>No notifications</strong><span>Updates about your tasks, approvals, and files will appear here.</span></div>}
  </section>;
}

function PortalHome({ data, section }: { data: any; section?: string }) {
  const title = section ?? data.title;
  const stats = Array.isArray(data.stats) ? data.stats : [];
  const projects = Array.isArray(data.projects) ? data.projects : [];
  const tasks = Array.isArray(data.tasks) ? data.tasks : [];
  const activity = Array.isArray(data.activity) ? data.activity : [];
  const key = section?.toLowerCase() ?? '';
  const items = key.includes('risk') ? data.risks : key.includes('issue') ? data.issues : key.includes('milestone') ? data.milestones : key.includes('team') || key.includes('member') || key.includes('workload') ? data.members : key.includes('resource') ? data.resources : key.includes('approval') ? data.approvals : key.includes('communication') || key.includes('feedback') ? data.communications : projects;
  return <div className="portal-home">
    <section className="stat-grid">{stats.map((stat: any) => <article className="panel stat-card" key={stat.label}><span>{stat.label}</span><strong>{Number(stat.value).toLocaleString()}</strong><small>From live workspace records</small></article>)}</section>
    <section className="panel"><div className="panel-heading"><div><h2>{title === data.title ? 'Your projects' : title}</h2><p>Records available to your signed-in role</p></div></div>
      {items?.length ? <div className="portal-list">{items.map((item: any) => <article className="portal-row" key={item.id}><div><strong>{item.name ?? item.title ?? `Record ${item.id}`}</strong><small>{item.projectName ?? item.code ?? item.designation ?? ''}</small></div><span className={`status status-${String(item.status ?? 'active').toLowerCase().replaceAll('_', '-')}`}>{item.status ?? (item.progress != null ? `${item.progress}% complete` : '')}</span>{item.progress != null && <div className="progress-track"><i style={{ width: `${item.progress}%` }} /></div>}</article>)}</div> : <div className="empty-state"><FolderKanban size={19} /><strong>No records available</strong><span>When authorized records are added, they will appear here.</span></div>}
    </section>
    {tasks.length > 0 && <section className="panel"><div className="panel-heading"><div><h2>Tasks</h2><p>Live tasks in your authorized scope</p></div></div><div className="portal-list">{tasks.map((task: any) => <article className="portal-row" key={task.id}><div><strong>{task.title}</strong><small>{task.projectName}</small></div><span className={`status status-${String(task.status).replaceAll('_', '-')}`}>{task.status}</span></article>)}</div></section>}
    {activity.length > 0 && <section className="panel"><div className="panel-heading"><div><h2>Recent activity</h2><p>Latest changes across workspace records</p></div></div><div className="portal-list">{activity.map((item: any) => <article className="portal-row" key={`${item.entityType ?? 'activity'}-${item.id}`}><div><strong>{item.actor ?? 'System'} · {String(item.action ?? '').replaceAll('_', ' ')}</strong><small>{String(item.entityType ?? 'record').replaceAll('_', ' ')} #{item.entityId ?? ''}</small></div><span className="status status-active">{item.createdAt ? new Date(item.createdAt).toLocaleDateString() : ''}</span></article>)}</div></section>}
  </div>;
}

function StatCard({ icon, label, value, foot, tone }: { icon: React.ReactNode; label: string; value: number; foot: string; tone: string }) {
  return <article className="stat-card"><div className={`stat-icon ${tone}`}>{icon}</div><div className="stat-label">{label}<button aria-label={`Information about ${label}`}><CircleAlert size={13} /></button></div><div className="stat-bottom"><strong>{value.toLocaleString()}</strong></div><small className="stat-foot">{foot}</small></article>;
}

function LoginDialog({ apiBase, initialMode, initialToken, onModeChange, onClose, onAuthenticated, requiredRole, portalTitle, locked, switchPortal }: { apiBase?: string; initialMode: AuthMode; initialToken: string; onModeChange: (mode: AuthMode) => void; onClose: () => void; onAuthenticated: (data: Summary, user: AppUser) => void; requiredRole?: string; portalTitle?: string; locked?: boolean; switchPortal?: { label: string; href: string } }) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [activationToken, setActivationToken] = useState(initialToken);
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  function changeMode(next: AuthMode) { setMode(next); onModeChange(next); setError(''); setNotice(''); }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apiBase) { setError('The live API is not configured for this deployment yet.'); return; }
    setBusy(true); setError('');
    try {
      if (mode === 'register') {
        const response = await fetch(`${apiBase}/api/auth/register`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: fullName, companyName, email, password }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Registration failed.'); setNotice(result.message); return;
      }
      if (mode === 'forgot') {
        const response = await fetch(`${apiBase}/api/auth/forgot-password`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Could not request password reset.'); setNotice(result.message); return;
      }
      if (mode === 'activate') {
        const response = await fetch(`${apiBase}/api/auth/activate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: activationToken }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Activation failed.'); setNotice(result.message); changeMode('login'); return;
      }
      if (mode === 'reset') {
        const response = await fetch(`${apiBase}/api/auth/reset-password`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: activationToken, password }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error ?? 'Password reset failed.'); setNotice(result.message); changeMode('login'); return;
      }
      const response = await fetch(`${apiBase}/api/auth/login`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Sign in failed.');
      if (requiredRole && result.data.user.role !== requiredRole) {
        throw new Error(requiredRole === 'super_admin' ? 'This page is only for Super Admin accounts. Please sign in with a Super Admin account.' : 'This page is only for Company Admin accounts. Please sign in with a Company Admin account.');
      }
      localStorage.setItem('worksphere_access_token', result.data.accessToken);
      localStorage.setItem('worksphere_user', JSON.stringify(result.data.user));
      if (result.data.user.role === 'employee') {
        const employeeSession = await fetch(`${apiBase}/api/attendance/me`, { credentials: 'include', headers: { Authorization: `Bearer ${result.data.accessToken}` } });
        if (!employeeSession.ok) throw new Error('This employee account is not active.');
        onAuthenticated(emptySummary, result.data.user as AppUser);
        return;
      }
      if (result.data.user.role === 'client') {
        const clientSession = await fetch(`${apiBase}/api/client-portal/projects`, { credentials: 'include', headers: { Authorization: `Bearer ${result.data.accessToken}` } });
        if (!clientSession.ok) throw new Error('This client account is not active.');
        onAuthenticated(emptySummary, result.data.user as AppUser);
        return;
      }
      if (result.data.user.role !== 'company_admin') { onAuthenticated(emptySummary, result.data.user as AppUser); return; }
      const dashboard = await fetch(`${apiBase}/api/dashboard/summary`, { headers: { Authorization: `Bearer ${result.data.accessToken}` } });
      const data = await dashboard.json();
      if (!dashboard.ok) throw new Error(data.error ?? 'Could not load workspace data.');
      onAuthenticated(data.data, result.data.user as AppUser);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Sign in failed.'); }
    finally { setBusy(false); }
  }

  const title: Record<AuthMode, string> = { login: 'Sign in to WorkSphere', register: 'Create your workspace', forgot: 'Reset your password', activate: 'Activate your account', reset: 'Choose a new password' };
  const heading = portalTitle && mode === 'login' ? portalTitle : title[mode];
  const subtitle = portalTitle && mode === 'login' ? (requiredRole === 'super_admin' ? 'Sign in with your Super Admin account to open the Global dashboard.' : 'Sign in with your Company Admin account to open the Workspace dashboard.') : mode === 'login' ? 'Sign in with an active WorkSphere account.' : mode === 'register' ? 'Create a company workspace. We will email an activation link.' : mode === 'forgot' ? 'If the email is registered, we will send a reset link.' : mode === 'activate' ? 'Confirm your email to activate this account.' : 'Use at least 12 characters for your new password.';
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (!locked && event.target === event.currentTarget) onClose(); }}><form className="login-dialog" onSubmit={submit}><div className="dialog-top"><div className="brand-mark"><Command size={17} /></div>{!locked && <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>}</div><h2>{heading}</h2><p>{subtitle}</p>
    {mode === 'register' && <><label>Your name<input required minLength={2} maxLength={160} autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} /></label><label>Company name<input required minLength={2} maxLength={160} value={companyName} onChange={(event) => setCompanyName(event.target.value)} /></label></>}
    {(mode === 'login' || mode === 'register' || mode === 'forgot') && <label>Email<input type="email" required autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={requiredRole === 'super_admin' ? 'superadmin@yourcompany.com' : 'admin@yourcompany.com'} /></label>}
    {(mode === 'login' || mode === 'register' || mode === 'reset') && <label>{mode === 'reset' ? 'New password' : 'Password'}<input type="password" required minLength={mode === 'login' ? 1 : 12} maxLength={200} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} /></label>}
    {mode === 'activate' && <label>Activation token<input required value={activationToken} onChange={(event) => setActivationToken(event.target.value)} /></label>}
    {error && <div className="login-error">{error}</div>}{notice && <div className="login-notice">{notice}</div>}
    <button className="primary-button login-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : mode === 'activate' ? 'Activate account' : 'Update password'}</button>
    {mode === 'login' && <div className="auth-links"><button type="button" onClick={() => changeMode('forgot')}>Forgot password?</button>{!portalTitle && <button type="button" onClick={() => changeMode('register')}>Create workspace</button>}</div>}
    {(mode === 'register' || mode === 'forgot' || mode === 'activate' || mode === 'reset') && <button type="button" className="auth-back" onClick={() => changeMode('login')}>Back to sign in</button>}
    {switchPortal && mode === 'login' && <button type="button" className="auth-back" onClick={() => { window.location.href = switchPortal.href; }}>{switchPortal.label} →</button>}
  </form></div>;
}

export default App;

