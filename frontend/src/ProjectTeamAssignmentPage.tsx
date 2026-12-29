'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Users } from 'lucide-react';

type Project = { id: number; name: string; code: string };
type Member = { id: number; name: string; designation: string | null; assigned: boolean };

export default function ProjectTeamAssignmentPage({ apiBase }: { apiBase?: string }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [members, setMembers] = useState<Member[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const membersRequest = useRef(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });

  useEffect(() => {
    if (!apiBase) return;
    fetch(`${apiBase}/api/projects`, { headers: headers() })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Could not load projects.');
        setProjects(result.data);
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : 'Could not load projects.'));
  }, [apiBase]);

  const loadMembers = useCallback(async () => {
    const requestId = membersRequest.current + 1;
    membersRequest.current = requestId;
    setMembers([]);
    setSelected([]);
    setLoaded(false);
    if (!apiBase || !projectId) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/projects/${projectId}/members`, { headers: headers() });
      const result = await response.json();
      if (requestId !== membersRequest.current) return;
      if (!response.ok) throw new Error(result.error ?? 'Could not load project members.');
      const list: Member[] = Array.isArray(result.data) ? result.data : [];
      setMembers(list);
      setSelected(list.filter((member) => member.assigned).map((member) => member.id));
      setLoaded(true);
    } catch (caught) {
      if (requestId !== membersRequest.current) return;
      setMembers([]);
      setSelected([]);
      setError(caught instanceof Error ? caught.message : 'Could not load project members.');
    } finally {
      if (requestId === membersRequest.current) setLoading(false);
    }
  }, [apiBase, projectId]);

  useEffect(() => { void loadMembers(); }, [loadMembers]);

  async function save() {
    if (!apiBase || !projectId || !loaded) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${apiBase}/api/projects/${projectId}/members`, {
        method: 'PUT',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ employeeIds: selected }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not save team assignments.');
      await loadMembers();
      setNotice('Project team assignments saved.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save team assignments.');
    } finally { setSaving(false); }
  }

  return <section className="panel team-assignment-panel">
    <div className="panel-heading"><div><h2>Assign project team</h2><p>Choose active workspace employees for a project.</p></div></div>
    <label className="team-project-select">Project
      <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
        <option value="">Select a project</option>
        {projects.map((project) => <option value={project.id} key={project.id}>{project.code} · {project.name}</option>)}
      </select>
    </label>
    {error && <div className="client-error">{error}</div>}
    {notice && <div className="client-notice">{notice}</div>}
    {!projectId ? <div className="empty-state"><Users size={19} /><strong>Select a project</strong><span>Project membership is managed separately from task assignments.</span></div> :
      loading ? <div className="client-loading">Loading active employees…</div> :
      !loaded ? null :
      <><div className="team-member-list">{members.map((member) => <label className="team-member-option" key={member.id}>
        <input type="checkbox" checked={selected.includes(member.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, member.id] : current.filter((id) => id !== member.id))} />
        <span><strong>{member.name}</strong><small>{member.designation ?? 'Employee'}</small></span>
      </label>)}
      {!members.length && <div className="empty-state"><Users size={19} /><strong>No active employees</strong><span>Active employees in this workspace will be listed here.</span></div>}</div>
      <div className="team-assignment-actions"><span>{selected.length} selected</span><button className="primary-button" disabled={saving || !loaded} onClick={() => void save()}><Check size={15} />{saving ? 'Saving…' : 'Save assignments'}</button></div></>}
  </section>;
}
