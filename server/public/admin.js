(() => {
  const login = document.querySelector('#admin-login');
  const app = document.querySelector('#admin-app');
  const form = document.querySelector('#admin-login-form');
  const status = document.querySelector('.form-status');
  let csrf = '';
  let challenge = '';

  const api = async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (csrf) headers.set('X-EMERGENZ-CSRF', csrf);
    const response = await fetch(url, { ...init, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed.');
    return data;
  };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const date = (value) => value ? new Date(Number(value)).toLocaleDateString() : '—';
  const statusLabel = (value) => String(value || '—').replaceAll('_', ' ');
  function table(headers, rows) { return `<div class="table-card"><table class="admin-table"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows || '<tr><td colspan="20" class="empty">No records.</td></tr>'}</tbody></table></div>`; }
  function header(title, note = '') { return `<header><div><h2>${esc(title)}</h2>${note ? `<p class="panel-note">${esc(note)}</p>` : ''}</div><button class="button light" data-refresh>Refresh</button></header>`; }
  function filterBox(label = 'Search this section') { return `<div class="filter-row"><input type="search" data-filter placeholder="${esc(label)}" aria-label="${esc(label)}"></div>`; }
  function renderDashboard(data) {
    const attention = data.attention || {}, overview = data.overview || {};
    document.querySelector('[data-panel="dashboard"]').innerHTML = header('WELCOME, WADE SIMMONS', 'Routine business administration for EMERGENZ.') + `<h3>Needs Your Attention</h3><div class="attention-grid"><article class="summary-card" data-section-link="requests"><span>Demo &amp; trial requests</span><strong>${attention.requests || 0}</strong></article><article class="summary-card" data-section-link="support"><span>Unread support requests</span><strong>${attention.support || 0}</strong></article><article class="summary-card" data-section-link="support"><span>Requests awaiting response</span><strong>${attention.support || 0}</strong></article><article class="summary-card" data-section-link="agencies"><span>Trials expiring soon</span><strong>${attention.expiringTrials || 0}</strong></article></div><h3>Business Overview</h3><div class="overview-grid"><article class="summary-card"><span>Active agencies</span><strong>${overview.agencies || 0}</strong></article><article class="summary-card"><span>Customer accounts</span><strong>${overview.accounts || 0}</strong></article><article class="summary-card"><span>Active trials</span><strong>${overview.activeTrials || 0}</strong></article><article class="summary-card"><span>Pilot partners</span><strong>${overview.pilotPartners || 0}</strong></article></div><h3>System Health</h3><div class="health-grid">${Object.entries(data.health || {}).map(([key, value]) => `<article class="health-card"><span>${esc(key)}</span><strong>${esc(value)}</strong></article>`).join('')}</div>`;
    bindPanelButtons();
  }
  function renderRequests(data) {
    const rows = (data.requests || []).map((request) => `<tr><td>${esc(request.name)}<br><small>${esc(request.email)}</small></td><td>${esc(request.organization)}</td><td>${esc(request.requestType)}</td><td><span class="status-pill">${esc(statusLabel(request.status))}</span></td><td>${date(request.trialEndsAt)}</td><td class="actions">${['received', 'notified', 'email_not_configured', 'email_delivery_failed'].includes(request.status) ? `<button class="button approve" data-approve="${esc(request.id)}">Approve</button><button class="button deny" data-deny="${esc(request.id)}">Deny</button>` : ''}</td></tr>`).join('');
    document.querySelector('[data-panel="requests"]').innerHTML = header('Demo & Trial Requests', 'Search, approve, or deny requests without exposing credentials.') + filterBox('Search requester, agency, or email') + table(['Requester', 'Agency', 'Type', 'Status', 'Expiration', 'Actions'], rows);
    bindPanelButtons();
  }
  function renderAccounts(data) {
    const rows = (data.accounts || []).filter((account) => account.role !== 'owner').map((account) => `<tr><td>${esc(account.displayName)}</td><td>${esc(account.username)}</td><td>${esc(account.organizationId)}</td><td><select data-account-plan="${esc(account.userId)}" data-account-current-status="${esc(account.status)}" aria-label="Plan for ${esc(account.displayName)}"><option value="pilot"${account.plan === 'pilot' ? ' selected' : ''}>Pilot</option><option value="commander_trial"${account.plan === 'commander_trial' ? ' selected' : ''}>Commander trial</option><option value="commander"${account.plan === 'commander' ? ' selected' : ''}>Commander</option></select></td><td>${esc(account.role)}</td><td><span class="status-pill">${esc(statusLabel(account.status))}</span></td><td>${date(account.trialEndsAt)}</td><td class="actions"><button class="button light" data-account-status="${esc(account.userId)}" data-next-status="${account.status === 'suspended' ? 'active' : 'suspended'}">${account.status === 'suspended' ? 'Restore' : 'Suspend'}</button><button class="button deny" data-account-status="${esc(account.userId)}" data-next-status="revoked">Revoke</button></td></tr>`).join('');
    document.querySelector('[data-panel="accounts"]').innerHTML = header('Customer Accounts', 'Permanent individual identities and agency memberships are preserved.') + filterBox('Search name, username, or agency') + table(['Name', 'Username', 'Agency', 'Plan', 'Role', 'Status', 'Trial', 'Actions'], rows);
    bindPanelButtons();
  }
  function renderAgencies(data) {
    const rows = (data.organizations || []).filter((organization) => organization.id !== 'platform-owner').map((organization) => `<tr><td>${esc(organization.name)}</td><td>${esc(organization.agencyId || '—')}</td><td>${esc(organization.plan)}</td><td>${esc(statusLabel(organization.status))}</td><td>${esc(organization.seatLimit)} available positions</td><td>${date(organization.trialEndsAt)}</td><td><button class="button light" data-org-status="${esc(organization.id)}" data-next-status="${organization.status === 'suspended' ? 'active' : 'suspended'}">${organization.status === 'suspended' ? 'Restore' : 'Suspend'}</button></td></tr>`).join('');
    document.querySelector('[data-panel="agencies"]').innerHTML = header('Agencies & Subscriptions', 'Existing entitlements and personnel allowances only; billing is not connected.') + filterBox('Search agency or Agency ID') + table(['Department', 'Agency ID', 'Entitlement', 'Status', 'Personnel', 'Expiration', 'Actions'], rows);
    bindPanelButtons();
  }
  function renderSupport(data) {
    const rows = (data.support || []).map((request) => `<tr><td>${esc(request.id)}</td><td>${esc(request.name)}<br><small>${esc(request.organization)}</small></td><td>${esc(request.email)}</td><td>${esc((request.message || '').split('\n')[0])}</td><td><span class="status-pill">${esc(statusLabel(request.status))}</span></td><td>${esc(request.priority)}</td><td class="actions"><button class="button light" data-support-status="${esc(request.id)}" data-next-status="${request.status === 'resolved' ? 'new' : 'resolved'}">${request.status === 'resolved' ? 'Reopen' : 'Mark Resolved'}</button><button class="button light" data-support-priority="${esc(request.id)}" data-next-priority="high">High</button></td></tr>`).join('');
    document.querySelector('[data-panel="support"]').innerHTML = header('Support Requests', 'The persisted support record is authoritative; email delivery is supplementary.') + filterBox('Search reference, customer, or subject') + table(['Reference', 'Customer', 'Email', 'Subject', 'Status', 'Priority', 'Actions'], rows);
    bindPanelButtons();
  }
  function renderStatic(data) {
    const pilots = (data.accounts || []).filter((account) => account.plan === 'pilot');
    document.querySelector('[data-panel="pilots"]').innerHTML = header('Pilot Partners', 'Complimentary access is individually authorized and can be changed from Customer Accounts.') + filterBox('Search pilot partner') + table(['Name', 'Username', 'Agency', 'Status'], pilots.map((account) => `<tr><td>${esc(account.displayName)}</td><td>${esc(account.username)}</td><td>${esc(account.organizationId)}</td><td>${esc(statusLabel(account.status))}</td></tr>`).join(''));
    document.querySelector('[data-panel="billing"]').innerHTML = header('Billing & Payments', 'Payment integration is not connected.') + '<div class="empty">Not Connected — no revenue, payment controls, or charges are displayed.</div>';
    document.querySelector('[data-panel="security"]').innerHTML = header('Security & Activity', 'Audited administrative and authentication events; secrets and raw tokens are never displayed.') + table(['Time', 'Actor', 'Action', 'Target'], (data.audit || []).map((event) => `<tr><td>${esc(event.createdAt)}</td><td>${esc(event.actor)}</td><td>${esc(event.action)}</td><td>${esc(event.target)}</td></tr>`).join(''));
    document.querySelector('[data-panel="health"]').innerHTML = header('System Health', 'Only verified application responses are reported.') + `<div class="health-grid">${Object.entries(data.health || {}).map(([key, value]) => `<article class="health-card"><span>${esc(key)}</span><strong>${esc(value)}</strong></article>`).join('')}</div>`;
    document.querySelector('[data-panel="settings"]').innerHTML = header('Administrator Settings', 'Owner-only configuration and secure recovery.') + '<div class="empty">Administrator access code, recovery, MFA, domain fallback, and session controls remain server-enforced. Credentials, raw tokens, and API secrets are never displayed.</div>';
    bindPanelButtons();
  }
  async function load() {
    const data = await api('/api/admin/dashboard');
    renderDashboard(data); renderRequests(data); renderAccounts(data); renderAgencies(data); renderSupport(data); renderStatic(data);
    document.querySelector('#admin-status').textContent = `Updated ${new Date().toLocaleTimeString()}. Customer passwords, raw tokens, and secrets are never displayed.`;
  }
  function bindPanelButtons() {
    document.querySelectorAll('[data-refresh]').forEach((button) => button.addEventListener('click', () => load().catch((error) => { document.querySelector('#admin-status').textContent = error.message; })));
    document.querySelectorAll('[data-filter]').forEach((input) => input.addEventListener('input', () => { const query = input.value.trim().toLowerCase(); input.closest('.admin-panel')?.querySelectorAll('tbody tr').forEach((row) => { row.hidden = Boolean(query) && !row.textContent.toLowerCase().includes(query); }); }));
    document.querySelectorAll('[data-section-link]').forEach((button) => button.addEventListener('click', () => showSection(button.dataset.sectionLink)));
    document.querySelectorAll('[data-approve]').forEach((button) => button.addEventListener('click', async () => { await api(`/api/commercial/requests/${button.dataset.approve}/approve`, { method: 'POST' }); await load(); }));
    document.querySelectorAll('[data-deny]').forEach((button) => button.addEventListener('click', async () => { const reason = prompt('Reason for denial:', 'Request denied by Platform Owner.'); if (reason !== null) { await api(`/api/commercial/requests/${button.dataset.deny}/deny`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }); await load(); } }));
    document.querySelectorAll('[data-account-status]').forEach((button) => button.addEventListener('click', async () => { if (button.dataset.nextStatus === 'revoked' && !confirm('Revoke this account?')) return; await api(`/api/admin/accounts/${button.dataset.accountStatus}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: button.dataset.nextStatus }) }); await load(); }));
    document.querySelectorAll('[data-account-plan]').forEach((select) => select.addEventListener('change', async () => { await api(`/api/admin/accounts/${select.dataset.accountPlan}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: select.dataset.accountCurrentStatus, plan: select.value }) }); await load(); }));
    document.querySelectorAll('[data-org-status]').forEach((button) => button.addEventListener('click', async () => { await api(`/api/admin/organizations/${button.dataset.orgStatus}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: button.dataset.nextStatus }) }); await load(); }));
    document.querySelectorAll('[data-support-status]').forEach((button) => button.addEventListener('click', async () => { await api(`/api/support/requests/${button.dataset.supportStatus}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: button.dataset.nextStatus }) }); await load(); }));
    document.querySelectorAll('[data-support-priority]').forEach((button) => button.addEventListener('click', async () => { await api(`/api/support/requests/${button.dataset.supportPriority}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priority: button.dataset.nextPriority }) }); await load(); }));
  }
  function showSection(name) { document.querySelectorAll('.admin-nav button').forEach((button) => button.classList.toggle('active', button.dataset.section === name)); document.querySelectorAll('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== name; }); }
  document.querySelectorAll('.admin-nav button').forEach((button) => button.addEventListener('click', () => showSection(button.dataset.section)));
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); status.textContent = '';
    const data = Object.fromEntries(new FormData(form));
    try {
      const result = challenge ? await api('/api/auth/admin-mfa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeId: challenge, code: data.mfaCode, remember: form.elements.remember.checked }) }) : await api('/api/auth/admin-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessCode: data.accessCode, remember: form.elements.remember.checked }) });
      if (result.mfaRequired) { challenge = result.challengeId; form.querySelector('.mfa-field').hidden = false; form.elements.mfaCode.required = true; status.textContent = 'Verification code sent to the verified owner email.'; return; }
      if (result.user?.role !== 'owner') throw new Error('Platform Owner authorization required.');
      csrf = result.user?.csrf || ''; login.hidden = true; app.hidden = false; await load();
    } catch (error) { status.textContent = error.message; }
  });
  document.querySelector('#admin-signout').addEventListener('click', async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); location.reload(); });
  async function bootstrap() {
    try {
      const response = await fetch('/api/auth/session', { cache: 'no-store' });
      const data = await response.json();
      if (data.user?.role !== 'owner') return;
      csrf = data.user.csrf || '';
      login.hidden = true;
      app.hidden = false;
      await load();
    } catch { /* Keep the owner login form visible when no valid session exists. */ }
  }
  void bootstrap();
})();
