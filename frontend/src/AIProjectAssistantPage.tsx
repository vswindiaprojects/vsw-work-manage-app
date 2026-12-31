'use client';

import { useState } from 'react';
import { Bot, MessageCircle, Send, Sparkles } from 'lucide-react';

type Answer = { answer: string; generatedAt: string; provider: string };
const examples = [
  'Which projects are delayed?',
  'Which employees have the highest workload?',
  'What are the major project risks?',
  'Which tasks are overdue?',
];
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` });
const currentMonth = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`; };

export default function AIProjectAssistantPage({ apiBase }: { apiBase?: string }) {
  const [question, setQuestion] = useState('');
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function request(path: string, body?: unknown) {
    if (!apiBase) {
      setError('The API server is not configured.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${apiBase}/api/assistant/${path}`, {
        method: 'POST',
        headers: { ...headers(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'The AI request failed.');
      setAnswers((current) => [{ ...result.data }, ...current]);
      setQuestion('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The AI request failed.');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (question.trim()) void request('ask', { question });
  }

  return <section className="assistant-page">
    <article className="panel">
      <div className="panel-heading"><div><h2>AI project management assistant</h2><p>Ask questions about your authorized projects, overdue tasks, risks, issues, and workload.</p></div><span className="assistant-icon"><Bot size={20} /></span></div>
      <div className="assistant-privacy"><Sparkles size={16} /><span>Answers are computed live from records you are authorized to access (using Google AI when configured, otherwise WorkSphere?s built-in live-data intelligence engine). Attachments and credentials are excluded; sample or simulated data is never used.</span></div>
      {error && <div className="client-error">{error}<button onClick={() => setError('')} aria-label="Dismiss">×</button></div>}
      <div className="assistant-examples">{examples.map((example) => <button key={example} disabled={busy} onClick={() => void request('ask', { question: example })}><MessageCircle size={14} />{example}</button>)}</div>
      <div className="assistant-actions"><button className="select-button" disabled={busy} onClick={() => void request('summary')}><Sparkles size={15} />Project health summary</button><button className="select-button" disabled={busy} onClick={() => void request('report', { month: currentMonth() })}>Generate this month’s report</button></div>
      <form className="assistant-question" onSubmit={submit}><input maxLength={2000} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a question about your workspace…" /><button className="primary-button" disabled={busy || question.trim().length < 3}><Send size={15} />{busy ? 'Thinking…' : 'Ask'}</button></form>
    </article>
    <div className="assistant-answers">{answers.map((answer, index) => <article className="panel assistant-answer" key={`${answer.generatedAt}-${index}`}><div className="panel-heading"><div><h3>Workspace answer</h3><small>{answer.provider} · {new Date(answer.generatedAt).toLocaleString()}</small></div><Bot size={18} /></div><p style={{ whiteSpace: 'pre-line' }}>{answer.answer}</p></article>)}</div>
  </section>;
}
