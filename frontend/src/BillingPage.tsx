import { useEffect, useState } from 'react';
import { BadgeIndianRupee, CheckCircle2, CreditCard, FileText, Plus, RefreshCw } from 'lucide-react';

type Invoice = { id: number; invoiceNumber: string; description: string; amountPaise: number; currency: string; dueDate: string | null; status: string; clientName: string; projectName: string | null };
type Plan = { id: number; planKey: string; name: string; description: string | null; amountPaise: number; billingInterval: 'monthly' | 'yearly'; razorpayPlanId: string };
type Subscription = { id: number; status: string; planName: string; billingInterval: string; amountPaise: number; currentPeriodEnd: string | null } | null;
type RazorpayResult = { razorpay_order_id?: string; razorpay_subscription_id?: string; razorpay_payment_id: string; razorpay_signature: string };
type CheckoutOptions = { key: string; order_id?: string; subscription_id?: string; name: string; description: string; handler: (result: RazorpayResult) => void; modal: { ondismiss: () => void } };
declare global { interface Window { Razorpay?: new (options: CheckoutOptions) => { open: () => void }; } }
const money = (amountPaise: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amountPaise / 100);
const BLOCKING_SUBSCRIPTION_STATUSES = new Set(['created', 'authenticated', 'active', 'past_due']);
function dateLabel(value: string | null) {
  if (!value) return '—';
  const text = String(value);
  const datePart = text.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return text;
  const [year, month, day] = datePart.split('-').map(Number);
  const parsed = new Date(year, month - 1, day);
  return Number.isNaN(parsed.getTime()) ? datePart : parsed.toLocaleDateString();
}

export default function BillingPage({ apiBase, signedIn, role, onSignIn }: { apiBase?: string; signedIn: boolean; role: string; onSignIn: () => void }) {
  const [invoices, setInvoices] = useState<Invoice[]>([]); const [plans, setPlans] = useState<Plan[]>([]); const [subscription, setSubscription] = useState<Subscription>(null);
  const [clients, setClients] = useState<{ id: number; name: string }[]>([]); const [projects, setProjects] = useState<{ id: number; name: string; clientId: number | null }[]>([]);
  const [creatingInvoice, setCreatingInvoice] = useState(false); const [showPlanForm, setShowPlanForm] = useState(false); const [loading, setLoading] = useState(false); const [busyId, setBusyId] = useState(0); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [invoiceForm, setInvoiceForm] = useState({ clientId: '', projectId: '', description: '', amount: '', dueDate: '' });
  const [planForm, setPlanForm] = useState({ planKey: '', name: '', description: '', amount: '', billingInterval: 'monthly' as 'monthly' | 'yearly', razorpayPlanId: '' });
  const isAdmin = role === 'company_admin'; const isSuperAdmin = role === 'super_admin'; const canInvoice = isAdmin; const isClient = role === 'client';
  const hasBlockingSubscription = Boolean(subscription && BLOCKING_SUBSCRIPTION_STATUSES.has(subscription.status));

  async function request(path: string, method = 'GET', body?: unknown) {
    if (!apiBase) throw new Error('The live API is not configured.');
    const response = await fetch(`${apiBase}/api/billing${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(result?.error ?? 'Billing request failed.');
    return result;
  }

  async function load() {
    if (!signedIn) return;
    setLoading(true); setError('');
    try {
      if (isSuperAdmin) { const planResponse = await request('/plans'); setPlans(planResponse.data); setInvoices([]); return; }
      const invoiceResponse = await request('/invoices'); setInvoices(invoiceResponse.data);
      if (isAdmin) {
        const [planResponse, subscriptionResponse, clientsResponse, projectsResponse] = await Promise.all([
          request('/plans'), request('/subscription'), fetch(`${apiBase}/api/clients`, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` } }).then((r) => r.json()),
          fetch(`${apiBase}/api/projects`, { credentials: 'include', headers: { Authorization: `Bearer ${localStorage.getItem('worksphere_access_token') ?? ''}` } }).then((r) => r.json()),
        ]);
        setPlans(planResponse.data); setSubscription(subscriptionResponse.data); setClients(clientsResponse.data ?? []); setProjects((projectsResponse.data ?? []).map((p: { id: number; name: string; clientId: number | null }) => ({ id: p.id, name: p.name, clientId: p.clientId })));
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load billing data.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [apiBase, signedIn, role]);

  async function checkout(options: CheckoutOptions) {
    await ensureRazorpayScript();
    if (!window.Razorpay) throw new Error('Razorpay Checkout did not load. Try again.');
    new window.Razorpay(options).open();
  }

  async function payInvoice(invoice: Invoice) {
    setBusyId(invoice.id); setError(''); setNotice('');
    try {
      const order = await request(`/invoices/${invoice.id}/order`, 'POST');
      await checkout({ key: order.data.keyId, order_id: order.data.orderId, name: 'WorkSphere', description: invoice.description, handler: async (payment) => {
        try { await request(`/invoices/${invoice.id}/verify`, 'POST', { orderId: payment.razorpay_order_id, paymentId: payment.razorpay_payment_id, signature: payment.razorpay_signature }); setNotice('Payment verified.'); await load(); }
        catch (caught) { setError(caught instanceof Error ? caught.message : 'Payment verification failed.'); }
      }, modal: { ondismiss: () => setBusyId(0) } });
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not start checkout.'); }
    finally { setBusyId(0); }
  }

  async function startSubscription(plan: Plan) {
    setBusyId(plan.id); setError(''); setNotice('');
    try {
      const created = await request('/subscription', 'POST', { planId: plan.id });
      await checkout({ key: created.data.keyId, subscription_id: created.data.subscriptionId, name: 'WorkSphere', description: `${plan.name} (${plan.billingInterval})`, handler: async (payment) => {
        try { await request('/subscription/verify', 'POST', { subscriptionId: payment.razorpay_subscription_id, paymentId: payment.razorpay_payment_id, signature: payment.razorpay_signature }); setNotice('Payment verified. Razorpay will confirm subscription activation.'); await load(); }
        catch (caught) { setError(caught instanceof Error ? caught.message : 'Subscription verification failed.'); }
      }, modal: { ondismiss: () => setBusyId(0) } });
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not start checkout.'); }
    finally { setBusyId(0); }
  }

  async function createInvoice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    try {
      await request('/invoices', 'POST', { clientId: Number(invoiceForm.clientId), projectId: invoiceForm.projectId ? Number(invoiceForm.projectId) : null, description: invoiceForm.description, amountPaise: Math.round(Number(invoiceForm.amount) * 100), dueDate: invoiceForm.dueDate || null });
      setCreatingInvoice(false); setInvoiceForm({ clientId: '', projectId: '', description: '', amount: '', dueDate: '' }); setNotice('Invoice created.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Invoice creation failed.'); }
  }

  async function savePlan(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError('');
    try {
      await request('/plans', 'POST', { planKey: planForm.planKey, name: planForm.name, description: planForm.description || null, amountPaise: Math.round(Number(planForm.amount) * 100), billingInterval: planForm.billingInterval, razorpayPlanId: planForm.razorpayPlanId, isActive: true });
      setShowPlanForm(false); setPlanForm({ planKey: '', name: '', description: '', amount: '', billingInterval: 'monthly', razorpayPlanId: '' }); setNotice('Plan saved.'); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Plan save failed.'); }
  }

  if (!signedIn) return <section className="panel billing-panel"><h2>Billing</h2><p>Sign in to view invoices and subscription options.</p><button className="primary-button" onClick={onSignIn}>Sign in</button></section>;
  return <section className="billing-page">
    <div className="billing-heading"><div><p className="eyebrow">WORKSPACE BILLING</p><h1>{isClient ? 'Your invoices' : isSuperAdmin ? 'Subscription plans' : 'Billing & payments'}</h1><p>Razorpay payments are verified on the WorkSphere API.</p></div>{canInvoice && <button className="primary-button" onClick={() => setCreatingInvoice(true)}><Plus size={15}/> New client invoice</button>}{isSuperAdmin && <button className="primary-button" onClick={() => setShowPlanForm(true)}><Plus size={15}/> Add plan</button>}</div>
    {error && <div className="billing-message billing-error">{error}</div>}{notice && <div className="billing-message billing-success"><CheckCircle2 size={16}/>{notice}</div>}
    {isAdmin && <article className="panel billing-subscription"><div className="billing-section-title"><span className="billing-icon"><RefreshCw size={18}/></span><div><h2>WorkSphere subscription</h2><p>{subscription ? `${subscription.planName} · ${subscription.status}` : 'Choose a subscription plan for this workspace.'}</p></div></div>{subscription?.currentPeriodEnd && <small>Current period ends {dateLabel(subscription.currentPeriodEnd)}</small>}
      <div className="billing-plan-grid">{plans.map((plan) => <article className="billing-plan-card" key={plan.id}><div><strong>{plan.name}</strong><p>{plan.description}</p></div><b>{money(plan.amountPaise)}<small> / {plan.billingInterval === 'monthly' ? 'month' : 'year'}</small></b><button className="secondary-button" disabled={hasBlockingSubscription || busyId === plan.id} onClick={() => void startSubscription(plan)}>{busyId === plan.id ? 'Opening checkout…' : 'Subscribe with Razorpay'}</button></article>)}{!plans.length && <p className="billing-empty">No plans configured yet. A system administrator must add a Razorpay plan ID and price.</p>}</div>
    </article>}
    {isSuperAdmin && <article className="panel billing-subscription"><div className="billing-section-title"><span className="billing-icon"><BadgeIndianRupee size={18}/></span><div><h2>Configured plans</h2><p>Prices are defined here and tied to Razorpay subscription plans.</p></div></div><div className="billing-plan-grid">{plans.map((plan) => <div className="billing-plan-card" key={plan.id}><strong>{plan.name}</strong><b>{money(plan.amountPaise)} / {plan.billingInterval}</b><small>{plan.razorpayPlanId}</small></div>)}{!plans.length && <p className="billing-empty">No plans have been configured.</p>}</div></article>}
    <article className="panel billing-invoices"><div className="billing-section-title"><span className="billing-icon"><FileText size={18}/></span><div><h2>Client invoices</h2><p>{isClient ? 'Invoices shared with your account.' : 'Invoices created for your clients.'}</p></div></div><div className="billing-table-wrap"><table><thead><tr><th>INVOICE</th>{!isClient && <th>CLIENT</th>}<th>PROJECT / DETAILS</th><th>AMOUNT</th><th>DUE</th><th>STATUS</th>{isClient && <th></th>}</tr></thead><tbody>{invoices.map((invoice) => <tr key={invoice.id}><td><strong>{invoice.invoiceNumber}</strong></td>{!isClient && <td>{invoice.clientName}</td>}<td>{invoice.projectName || invoice.description}</td><td>{money(invoice.amountPaise)}</td><td>{dateLabel(invoice.dueDate)}</td><td><span className={`billing-status billing-${invoice.status}`}>{invoice.status}</span></td>{isClient && <td>{invoice.status === 'sent' && <button className="primary-button billing-pay" disabled={busyId === invoice.id} onClick={() => void payInvoice(invoice)}><CreditCard size={14}/>{busyId === invoice.id ? 'Opening…' : 'Pay now'}</button>}</td>}</tr>)}</tbody></table>{loading && <p className="billing-empty">Loading invoices…</p>}{!loading && !invoices.length && <p className="billing-empty">No invoices found.</p>}</div></article>
    {creatingInvoice && <div className="dialog-backdrop"><form className="login-dialog" onSubmit={createInvoice}><div className="dialog-top"><h2>Create client invoice</h2><button type="button" className="icon-button" onClick={() => setCreatingInvoice(false)}>×</button></div><label>Client<select required value={invoiceForm.clientId} onChange={(event) => setInvoiceForm({ ...invoiceForm, clientId: event.target.value, projectId: '' })}><option value="">Choose client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label><label>Project (optional)<select value={invoiceForm.projectId} onChange={(event) => setInvoiceForm({ ...invoiceForm, projectId: event.target.value })}><option value="">No project</option>{projects.filter((project) => !invoiceForm.clientId || project.clientId === Number(invoiceForm.clientId)).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label><label>Description<input required minLength={2} maxLength={2000} value={invoiceForm.description} onChange={(event) => setInvoiceForm({ ...invoiceForm, description: event.target.value })}/></label><label>Amount (INR)<input required type="number" min="1" step="0.01" value={invoiceForm.amount} onChange={(event) => setInvoiceForm({ ...invoiceForm, amount: event.target.value })}/></label><label>Due date<input type="date" value={invoiceForm.dueDate} onChange={(event) => setInvoiceForm({ ...invoiceForm, dueDate: event.target.value })}/></label><button className="primary-button login-submit">Create invoice</button></form></div>}
    {showPlanForm && <div className="dialog-backdrop"><form className="login-dialog" onSubmit={savePlan}><div className="dialog-top"><h2>Add subscription plan</h2><button type="button" className="icon-button" onClick={() => setShowPlanForm(false)}>×</button></div><p>Create the recurring plan in Razorpay first, then enter its provider ID here.</p><label>Plan key<input required value={planForm.planKey} onChange={(event) => setPlanForm({ ...planForm, planKey: event.target.value })}/></label><label>Name<input required value={planForm.name} onChange={(event) => setPlanForm({ ...planForm, name: event.target.value })}/></label><label>Description<input value={planForm.description} onChange={(event) => setPlanForm({ ...planForm, description: event.target.value })}/></label><label>Amount (INR)<input required type="number" min="1" step="0.01" value={planForm.amount} onChange={(event) => setPlanForm({ ...planForm, amount: event.target.value })}/></label><label>Period<select value={planForm.billingInterval} onChange={(event) => setPlanForm({ ...planForm, billingInterval: event.target.value as 'monthly'|'yearly' })}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></label><label>Razorpay plan ID<input required value={planForm.razorpayPlanId} onChange={(event) => setPlanForm({ ...planForm, razorpayPlanId: event.target.value })}/></label><button className="primary-button login-submit">Save plan</button></form></div>}
  </section>;
}

function ensureRazorpayScript() {
  return new Promise<void>((resolve, reject) => {
    if (window.Razorpay) { resolve(); return; }
    const existing = document.querySelector<HTMLScriptElement>('script[data-razorpay-checkout]');
    if (existing) { existing.addEventListener('load', () => resolve(), { once: true }); existing.addEventListener('error', () => reject(new Error('Razorpay Checkout could not load.')), { once: true }); return; }
    const script = document.createElement('script'); script.src = 'https://checkout.razorpay.com/v1/checkout.js'; script.async = true; script.dataset.razorpayCheckout = 'true'; script.onload = () => resolve(); script.onerror = () => reject(new Error('Razorpay Checkout could not load.')); document.body.appendChild(script);
  });
}
