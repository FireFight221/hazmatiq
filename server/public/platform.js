(function () {
  'use strict';
  document.documentElement?.classList?.add('em-auth-pending');
  const nativeFetch = window.fetch.bind(window);
  let account = null, required = null, installPrompt = null, releaseAccess;
  let syncText = 'Checking connection…', conflicts = [], resolver = null;
  let serverConnected = null, verifiedAt = null, installCacheError = '';
  const accessReady = new Promise((resolve) => { releaseAccess = resolve; });
  const domReady = document.readyState === 'loading' ? new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true })) : Promise.resolve();
  let bar, status, connectionDot, connectionLabel, warning, signButton, installButton, updateButton, conflictButton, recoveryButton, urgentRecoveryButton, login;
  let connectionDetail, accountDetail, installDetail, ownerAdminCard, accountCard;
  let checkForUpdate = () => {};
  // App updates: the served page carries its build id; /app-version.json reports
  // the build now deployed. A difference means this open tab is stale.
  const buildMeta = document.querySelector('meta[name="emergenz-build"]');
  const loadedBuild = buildMeta && typeof buildMeta.getAttribute === 'function' ? buildMeta.getAttribute('content') || null : null;
  const AUTO_UPDATE_KEY = 'emergenz.autoUpdate';
  const AUTO_UPDATE_DELAY_SEC = 30;
  let latestVersion = null, versionCheckedAt = null, versionCheckError = '', updateReady = false, updatePostponedUntil = 0;
  let countdownTimer = null, countdownLeft = 0, postponeButton = null, swRegistration = null;
  let updateDetail, updateStatusDetail, checkUpdateButton, installUpdateButton, autoUpdateInput, syncNowButton, syncBusy = false;
  function storageGet(key) { try { return window.localStorage?.getItem(key) ?? null; } catch { return null; } }
  function storageSet(key, value) { try { window.localStorage?.setItem(key, value); } catch { /* private mode */ } }
  function queryParam(name) { try { return typeof URLSearchParams === 'function' ? new URLSearchParams(location.search).get(name) || '' : ''; } catch { return ''; } }
  function autoUpdateEnabled() { return storageGet(AUTO_UPDATE_KEY) !== 'off'; }
  function shortBuild(version) { return version ? [version.build, version.commit ? `commit ${version.commit}` : ''].filter(Boolean).join(' · ') : ''; }
  function connectionState() {
    const state = !navigator.onLine || serverConnected === false ? 'disconnected' : serverConnected === true ? 'connected' : 'checking';
    return { state, label: !navigator.onLine ? 'Offline' : state === 'connected' ? 'Connected' : state === 'checking' ? 'Checking Connection' : 'Not Connected' };
  }
  function draw() {
    if (!bar) return;
    document.documentElement?.classList?.toggle('em-auth-pending', required === true && !account);
    const connection = connectionState();
    status.dataset.connection = connection.state;
    connectionLabel.textContent = connection.label;
    const pending = window.EMERGENZPendingIncidentCount?.() || 0;
    const recoveries = conflicts.filter((conflict) => conflict.reason === 'not-authorized');
    const revisions = conflicts.filter((conflict) => conflict.reason !== 'not-authorized');
    const blocked = Math.max(recoveries.length, window.EMERGENZBlockedIncidentCount?.() || 0);
    const activeBlocked = window.EMERGENZActiveBlockedIncidentCount?.() || 0;
    const localFailure = /local save failed/i.test(syncText);
    const recoveryFailure = recoveries.some((conflict) => conflict.recoverySaved === false)
      || /recovery metadata could not be durably indexed/i.test(syncText);
    // Historical access denials are parked in Settings. Never hide an active
    // incident's blocked save, an actual revision conflict, or a storage failure.
    warning.hidden = !pending && !activeBlocked && !localFailure && !recoveryFailure && !revisions.length;
    warning.textContent = localFailure ? 'Local save failed — keep this tab open'
      : recoveryFailure ? 'Recovery save incomplete — export local records'
      : activeBlocked ? 'Active incident blocked by access — review recovery'
      : pending ? `${pending} unsynced change${pending === 1 ? '' : 's'}` : 'Sync conflict needs review';
    warning.dataset.state = localFailure || recoveryFailure ? 'error' : 'pending';
    conflictButton.hidden = !revisions.length;
    conflictButton.textContent = `Review ${revisions.length} sync conflict${revisions.length === 1 ? '' : 's'}`;
    if (urgentRecoveryButton) urgentRecoveryButton.hidden = !(activeBlocked || recoveryFailure);
    if (recoveryButton) {
      recoveryButton.hidden = !blocked;
      recoveryButton.textContent = `Review ${blocked} local recovery record${blocked === 1 ? '' : 's'}`;
    }
    signButton.hidden = !required;
    signButton.textContent = account ? 'Sign Out' : 'Sign In';
    const installed = Boolean(window.matchMedia('(display-mode: standalone)').matches || navigator.standalone);
    installButton.hidden = installed;
    if (connectionDetail) connectionDetail.textContent = `${connection.label} · ${syncText.replace(/^Connected · /, '')}${verifiedAt ? ` · Last server response: ${new Date(verifiedAt).toLocaleTimeString()}` : ''}`;
    if (accountDetail) accountDetail.textContent = account ? `Signed in as ${account.displayName}` : required === null ? 'Account status unavailable. Reconnect to verify access.' : required ? 'Agency sign-in required.' : 'Pilot access: sign-in not enabled. This preview does not require an account.';
    if (accountCard) {
      accountCard.hidden = !account;
      if (account) {
        accountCard.querySelector('[data-account-name]').textContent = account.displayName || '—';
        accountCard.querySelector('[data-account-agency]').textContent = account.agencyName || account.organizationId || '—';
        accountCard.querySelector('[data-account-agency-id]').textContent = account.agencyId || '—';
        accountCard.querySelector('[data-account-email]').textContent = account.verifiedEmail || 'Not available';
        accountCard.querySelector('[data-account-status]').textContent = account.status || '—';
        accountCard.querySelector('[data-account-entitlement]').textContent = account.role === 'owner' ? 'Permanent Commander / Platform Owner' : account.plan === 'commander_trial' ? `Commander trial${account.trialEndsAt ? ` · expires ${new Date(account.trialEndsAt).toLocaleDateString()}` : ''}` : account.plan || '—';
        const usernameInput = accountCard.querySelector('input[name="accountUsername"]'); if (document.activeElement !== usernameInput) usernameInput.value = account.username || '';
        const adminCodeForm = accountCard.querySelector('[data-admin-code-form]'); if (adminCodeForm) adminCodeForm.hidden = account.role !== 'owner';
        const ownerPortal = accountCard.querySelector('[data-owner-admin-portal]'); if (ownerPortal) ownerPortal.hidden = account.role !== 'owner';
      }
    }
    if (updateButton) {
      updateButton.hidden = !updateReady;
      updateButton.textContent = countdownTimer ? `Updating in ${countdownLeft}s · Update Now` : 'Update Available · Tap to Install';
      bar.dataset.updating = countdownTimer ? 'countdown' : updateReady ? 'available' : 'none';
    }
    if (postponeButton) postponeButton.hidden = !countdownTimer;
    if (updateDetail) updateDetail.textContent = `This device: ${loadedBuild || 'build not stamped'}${latestVersion ? ` · Deployed: ${shortBuild(latestVersion)}` : ''}`;
    if (updateStatusDetail) {
      updateStatusDetail.textContent = countdownTimer ? `A new version is available. Updating automatically in ${countdownLeft} seconds.`
        : updateReady ? (pending ? `A new version is available. ${pending} incident change${pending === 1 ? ' is' : 's are'} saved on this device but not yet on the server. Install Update syncs first.` : 'A new version is available. Tap Install Update to load it.')
        : versionCheckError ? versionCheckError
        : versionCheckedAt ? `Up to date · checked ${new Date(versionCheckedAt).toLocaleTimeString()}`
        : 'Checking for updates…';
    }
    if (installUpdateButton) installUpdateButton.disabled = !updateReady || syncBusy;
    if (syncNowButton) { syncNowButton.disabled = syncBusy; syncNowButton.textContent = syncBusy ? 'Syncing…' : pending ? `Sync ${pending} Change${pending === 1 ? '' : 's'} Now` : 'Sync Now'; }
    if (autoUpdateInput) autoUpdateInput.checked = autoUpdateEnabled();
    if (installDetail) installDetail.textContent = installed ? 'Running as an installed app.' : installCacheError || 'Install on this device using Install App, or your browser’s Add to Home Screen option.';
  }
  function mountSettingsControls() {
    const grid = document.querySelector('#settings .settings-workspace-grid');
    if (!grid || !bar || connectionDetail) return;
    const card = document.createElement('section'); card.className = 'settings-card em-platform-settings';
    card.setAttribute('aria-labelledby', 'platform-settings-title');
    const header = document.createElement('header'), title = document.createElement('h2');
    title.id = 'platform-settings-title'; title.textContent = 'Connection, Account & App'; header.append(title); card.append(header);
    connectionDetail = document.createElement('p'); connectionDetail.id = 'platform-connection-detail'; connectionDetail.setAttribute('role', 'status');
    accountDetail = document.createElement('p'); accountDetail.id = 'platform-account-detail';
    installDetail = document.createElement('p'); installDetail.id = 'platform-install-detail';
    syncNowButton = document.createElement('button'); syncNowButton.type = 'button'; syncNowButton.id = 'platform-sync-now';
    syncNowButton.addEventListener('click', () => { void syncNow(); });
    recoveryButton = document.createElement('button'); recoveryButton.type = 'button'; recoveryButton.id = 'platform-recovery-records'; recoveryButton.hidden = true;
    recoveryButton.addEventListener('click', () => openConflictDialog(true));
    const actions = document.createElement('div'); actions.className = 'settings-actions'; actions.append(syncNowButton, recoveryButton, signButton, installButton);
    const updatesTitle = document.createElement('h3'); updatesTitle.id = 'platform-updates-title'; updatesTitle.textContent = 'App Updates';
    updateDetail = document.createElement('p'); updateDetail.id = 'platform-update-version';
    updateStatusDetail = document.createElement('p'); updateStatusDetail.id = 'platform-update-status'; updateStatusDetail.setAttribute('role', 'status'); updateStatusDetail.setAttribute('aria-live', 'polite');
    const autoLabel = document.createElement('label'); autoLabel.className = 'em-platform-toggle';
    autoUpdateInput = document.createElement('input'); autoUpdateInput.type = 'checkbox'; autoUpdateInput.id = 'platform-auto-update';
    autoUpdateInput.addEventListener('change', () => {
      storageSet(AUTO_UPDATE_KEY, autoUpdateInput.checked ? 'on' : 'off');
      if (!autoUpdateInput.checked) stopCountdown(); else maybeAutoUpdate();
      draw();
    });
    const autoText = document.createElement('span'); autoText.textContent = 'Install updates automatically (30-second notice, never while changes are unsynced)';
    autoLabel.append(autoUpdateInput, autoText);
    checkUpdateButton = document.createElement('button'); checkUpdateButton.type = 'button'; checkUpdateButton.id = 'platform-check-update'; checkUpdateButton.textContent = 'Check for Updates';
    checkUpdateButton.addEventListener('click', () => { void checkVersion(true); });
    installUpdateButton = document.createElement('button'); installUpdateButton.type = 'button'; installUpdateButton.id = 'platform-install-update'; installUpdateButton.textContent = 'Install Update';
    installUpdateButton.addEventListener('click', () => requestUpdate(true));
    const updateActions = document.createElement('div'); updateActions.className = 'settings-actions'; updateActions.append(checkUpdateButton, installUpdateButton);
    card.append(connectionDetail, accountDetail, installDetail, actions, updatesTitle, updateDetail, updateStatusDetail, autoLabel, updateActions); grid.append(card);
    accountCard = document.createElement('section'); accountCard.className = 'settings-card em-account-card'; accountCard.hidden = true;
    accountCard.innerHTML = '<header><div><p class="eyebrow">MY ACCOUNT</p><h2>Account Settings</h2></div><button type="button" class="ghost-btn" data-change-agency>Change Agency</button></header><dl class="em-account-facts"><div><dt>Full name</dt><dd data-account-name>—</dd></div><div><dt>Agency</dt><dd data-account-agency>—</dd></div><div><dt>Agency ID</dt><dd data-account-agency-id>—</dd></div><div><dt>Verified email</dt><dd data-account-email>—</dd></div><div><dt>Status</dt><dd data-account-status>—</dd></div><div><dt>Entitlement</dt><dd data-account-entitlement>—</dd></div></dl><a class="primary-btn em-owner-admin-portal" data-owner-admin-portal href="/admin" hidden>Open Admin Portal</a><form data-username-form><label>Username<input name="accountUsername" autocomplete="username" required maxlength="120"></label><button type="submit" class="primary-btn">Save username</button><p role="status"></p></form><form data-admin-code-form hidden><h3>Administrator access code</h3><p>Owner-only. Reauthentication signs out all existing sessions.</p><label>Current 10-digit code<input name="currentAccessCode" type="password" inputmode="numeric" pattern="[0-9]{10}" minlength="10" maxlength="10" required></label><label>New 10-digit code<input name="accessCode" type="password" inputmode="numeric" pattern="[0-9]{10}" minlength="10" maxlength="10" required></label><label>Confirm new code<input name="confirmAccessCode" type="password" inputmode="numeric" pattern="[0-9]{10}" minlength="10" maxlength="10" required></label><button type="submit" class="primary-btn">Change administrator code</button><p role="status"></p></form><form data-password-form><h3>Change password</h3><label>Current password<input name="currentPassword" type="password" autocomplete="current-password" required minlength="14"></label><label>New password<input name="newPassword" type="password" autocomplete="new-password" required minlength="14" maxlength="256"></label><label>Confirm new password<input name="confirmPassword" type="password" autocomplete="new-password" required minlength="14" maxlength="256"></label><button type="submit" class="primary-btn">Change password</button><p role="status"></p></form>';
    grid.append(accountCard);
    if (typeof accountCard.querySelector !== 'function') { accountCard = null; draw(); return; }
    accountCard.querySelector('[data-change-agency]').addEventListener('click', () => { storageSet('emergenz.agency', ''); location.reload(); });
    accountCard.querySelector('[data-username-form]').addEventListener('submit', async (event) => { event.preventDefault(); const form = event.currentTarget; const note = form.querySelector('[role="status"]'); try { const response = await nativeFetch('/api/auth/username', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-EMERGENZ-CSRF': account?.csrf || '' }, body: JSON.stringify({ username: form.elements.accountUsername.value }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Username could not be changed.'); account.username = data.username; note.textContent = 'Username updated.'; } catch (error) { note.textContent = error.message; } });
    accountCard.querySelector('[data-admin-code-form]').addEventListener('submit', async (event) => { event.preventDefault(); const form = event.currentTarget; const note = form.querySelector('[role="status"]'); if (form.elements.accessCode.value !== form.elements.confirmAccessCode.value) { note.textContent = 'Access codes do not match.'; return; } try { const response = await nativeFetch('/api/auth/admin-code/change', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-EMERGENZ-CSRF': account?.csrf || '' }, body: JSON.stringify({ currentAccessCode: form.elements.currentAccessCode.value, accessCode: form.elements.accessCode.value, confirmAccessCode: form.elements.confirmAccessCode.value }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Administrator code could not be changed.'); note.textContent = 'Administrator code changed. Sign in again.'; setTimeout(() => location.assign('/admin-login'), 800); } catch (error) { note.textContent = error.message; } });
    accountCard.querySelector('[data-password-form]').addEventListener('submit', async (event) => { event.preventDefault(); const form = event.currentTarget; const note = form.querySelector('[role="status"]'); if (form.elements.newPassword.value !== form.elements.confirmPassword.value) { note.textContent = 'Passwords do not match.'; return; } try { const response = await nativeFetch('/api/auth/password', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-EMERGENZ-CSRF': account?.csrf || '' }, body: JSON.stringify({ currentPassword: form.elements.currentPassword.value, newPassword: form.elements.newPassword.value }) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Password could not be changed.'); note.textContent = 'Password changed. Sign in again on this device.'; setTimeout(() => location.reload(), 800); } catch (error) { note.textContent = error.message; } });
    accountCard.querySelectorAll('input[type="password"]').forEach((input) => { const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'em-platform-password-toggle'; toggle.textContent = 'Show password'; toggle.addEventListener('click', () => { const visible = input.type === 'text'; input.type = visible ? 'password' : 'text'; toggle.textContent = visible ? 'Show password' : 'Hide password'; }); input.parentElement.append(toggle); });
    draw();
  }
  function mountOwnerAdministration() {
    const grid = document.querySelector('#settings .settings-workspace-grid');
    if (!grid || ownerAdminCard) return;
    ownerAdminCard = document.createElement('section'); ownerAdminCard.className = 'settings-card em-owner-admin'; ownerAdminCard.setAttribute('aria-labelledby', 'owner-admin-title');
    ownerAdminCard.innerHTML = '<header><div><p class="eyebrow">OWNER CONTROL PLANE</p><h2 id="owner-admin-title">Platform Administration</h2></div><button type="button" class="primary-btn em-owner-launch">Launch EMERGENZ</button></header><p class="em-owner-admin-status" role="status" aria-live="polite">Owner authorization is active. Administrative actions are audited.</p><div class="em-owner-admin-actions"><button type="button" class="ghost-btn" data-owner-refresh>Refresh admin data</button></div><div class="em-owner-admin-grid"><div><h3>Demo &amp; trial requests</h3><div data-owner-requests></div></div><div><h3>Customer accounts</h3><div data-owner-accounts></div></div><div data-owner-organizations-wrap hidden><h3>Organizations &amp; seats</h3><div data-owner-organizations></div></div><div><h3>Security audit</h3><div data-owner-audit></div></div></div>';
    grid.prepend(ownerAdminCard);
    ownerAdminCard.querySelector('.em-owner-launch').addEventListener('click', () => { window.location.assign('/'); });
    ownerAdminCard.querySelector('[data-owner-refresh]').addEventListener('click', () => { void refreshOwnerAdministration(); });
    void refreshOwnerAdministration();
  }
  async function refreshOwnerAdministration() {
    if (!ownerAdminCard || !account?.csrf) return;
    const headers = { 'X-EMERGENZ-CSRF': account.csrf }; const status = ownerAdminCard.querySelector('.em-owner-admin-status');
    try {
      const [requestsResponse, accountsResponse, auditResponse, organizationsResponse] = await Promise.all([
        nativeFetch('/api/commercial/requests', { headers }), nativeFetch('/api/admin/accounts', { headers }), nativeFetch('/api/admin/audit', { headers }), nativeFetch('/api/admin/organizations', { headers }),
      ]);
      const requests = requestsResponse.ok ? (await requestsResponse.json()).requests || [] : [];
      const accounts = accountsResponse.ok ? (await accountsResponse.json()).accounts || [] : [];
      const audit = auditResponse.ok ? (await auditResponse.json()).events || [] : [];
      const organizations = organizationsResponse.ok ? (await organizationsResponse.json()).organizations || [] : [];
      const requestsEl = ownerAdminCard.querySelector('[data-owner-requests]'); requestsEl.replaceChildren();
      if (!requests.length) requestsEl.textContent = 'No customer requests.';
      requests.slice(0, 20).forEach((request) => { const row = document.createElement('div'); row.className = 'em-owner-row'; const label = document.createElement('span'); label.textContent = `${request.name} · ${request.organization} · ${request.status}`; row.append(label); if (['received', 'notified', 'email_not_configured', 'email_delivery_failed'].includes(request.status)) { const approve = document.createElement('button'); approve.className = 'primary-btn'; approve.type = 'button'; approve.textContent = 'Approve'; approve.addEventListener('click', async () => { await nativeFetch(`/api/commercial/requests/${encodeURIComponent(request.id)}/approve`, { method: 'POST', headers }); refreshOwnerAdministration(); }); const deny = document.createElement('button'); deny.className = 'ghost-btn'; deny.type = 'button'; deny.textContent = 'Deny'; deny.addEventListener('click', async () => { const reason = window.prompt('Reason for denial:', 'Request denied by Platform Owner.'); if (reason === null) return; await nativeFetch(`/api/commercial/requests/${encodeURIComponent(request.id)}/deny`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) }); refreshOwnerAdministration(); }); row.append(approve, deny); } requestsEl.append(row); });
      const accountsEl = ownerAdminCard.querySelector('[data-owner-accounts]'); accountsEl.replaceChildren(); if (!accounts.length) accountsEl.textContent = 'No accounts.'; accounts.slice(0, 30).forEach((item) => { const row = document.createElement('div'); row.className = 'em-owner-row'; const label = document.createElement('span'); label.textContent = `${item.displayName} · ${item.username} · ${item.organizationId || ''} · ${item.status}`; row.append(label); if (item.role !== 'owner') { const suspend = document.createElement('button'); suspend.className = 'ghost-btn'; suspend.type = 'button'; suspend.textContent = item.status === 'suspended' ? 'Restore' : 'Suspend'; suspend.addEventListener('click', async () => { await nativeFetch(`/api/admin/accounts/${encodeURIComponent(item.userId)}`, { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: item.status === 'suspended' ? 'active' : 'suspended' }) }); refreshOwnerAdministration(); }); const revoke = document.createElement('button'); revoke.className = 'ghost-btn'; revoke.type = 'button'; revoke.textContent = 'Revoke'; revoke.addEventListener('click', async () => { if (!window.confirm(`Revoke ${item.username}?`)) return; await nativeFetch(`/api/admin/accounts/${encodeURIComponent(item.userId)}`, { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'revoked' }) }); refreshOwnerAdministration(); }); row.append(suspend, revoke); } accountsEl.append(row); });
      const organizationsWrap = ownerAdminCard.querySelector('[data-owner-organizations-wrap]'); const organizationsEl = ownerAdminCard.querySelector('[data-owner-organizations]'); organizationsWrap.hidden = !organizationsResponse.ok; organizationsEl.replaceChildren(); organizations.forEach((item) => { const row = document.createElement('div'); row.className = 'em-owner-row'; const label = document.createElement('span'); label.textContent = `${item.name} · ${item.agencyId || '—'} · ${item.plan} · ${item.status} · ${item.seatLimit} seats`; row.append(label); if (item.id !== 'platform-owner') { const button = document.createElement('button'); button.className = 'ghost-btn'; button.type = 'button'; button.textContent = item.status === 'suspended' ? 'Restore' : 'Suspend'; button.addEventListener('click', async () => { await nativeFetch(`/api/admin/organizations/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: item.status === 'suspended' ? 'active' : 'suspended' }) }); refreshOwnerAdministration(); }); const agencyButton = document.createElement('button'); agencyButton.className = 'ghost-btn'; agencyButton.type = 'button'; agencyButton.textContent = 'Set Agency ID'; agencyButton.addEventListener('click', async () => { const agencyId = window.prompt('Agency ID (3–20 letters/numbers):', item.agencyId || ''); if (!agencyId) return; await nativeFetch(`/api/admin/organizations/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ agencyId }) }); refreshOwnerAdministration(); }); row.append(button, agencyButton); } organizationsEl.append(row); });
      const auditEl = ownerAdminCard.querySelector('[data-owner-audit]'); auditEl.replaceChildren(); audit.slice(0, 20).forEach((item) => { const row = document.createElement('div'); row.className = 'em-owner-audit-row'; row.textContent = `${item.createdAt} · ${item.action} · ${item.target}`; auditEl.append(row); }); if (!audit.length) auditEl.textContent = 'No audit events.';
      if (status) status.textContent = `Owner administration refreshed · ${new Date().toLocaleTimeString()}. Customer passwords, raw tokens, and secrets are never displayed.`;
    } catch { if (status) status.textContent = 'Administrative data could not be refreshed. No access was granted or changed.'; }
  }
  function openSupportDialog() {
    if (!account) { void signIn(); return; }
    const existing = document.querySelector('.em-support-dialog');
    if (existing) { existing.showModal(); return; }
    const dialog = document.createElement('dialog'); dialog.className = 'em-platform-dialog em-support-dialog';
    dialog.innerHTML = '<form method="dialog"><h2>Help &amp; Support</h2><p class="em-support-notice">Submit a support request or review your requests. This is not a real-time emergency or dispatch service.</p><div class="em-support-facts"></div><label>Category<select name="category" required><option value="">Select a category</option><option>Technical Issue</option><option>Account or Login Assistance</option><option>Feature Question</option><option>Subscription or Billing</option><option>Feature Request or Suggestion</option><option>Other</option></select></label><label>Subject<input name="subject" maxlength="180" required></label><label>Description<textarea name="description" rows="6" maxlength="8000" required></textarea></label><p class="em-support-status" role="status" aria-live="polite"></p><div class="em-support-history"><h3>My Support Requests</h3><div data-support-history>Loading…</div></div><div class="em-support-actions"><button type="button" data-support-submit class="primary-btn">Submit Support Request</button><button type="button" data-support-close class="ghost-btn">Close</button></div></form>';
    document.body.append(dialog);
    const form = dialog.querySelector('form'); const statusNote = dialog.querySelector('.em-support-status'); const history = dialog.querySelector('[data-support-history]');
    const facts = dialog.querySelector('.em-support-facts');
    facts.textContent = `${account.displayName || 'Account'} · ${account.agencyName || account.organizationId || 'Agency'} · ${account.verifiedEmail || 'Verified email unavailable'}`;
    const loadHistory = async () => {
      try {
        const response = await nativeFetch('/api/support/requests', { headers: { 'X-EMERGENZ-CSRF': account?.csrf || '' }, cache: 'no-store' });
        const data = response.ok ? await response.json() : { requests: [] }; history.replaceChildren();
        const requests = Array.isArray(data.requests) ? data.requests : [];
        if (!requests.length) { history.textContent = 'No support requests yet.'; return; }
        requests.slice(0, 20).forEach((request) => { const row = document.createElement('div'); row.className = 'em-support-history-row'; const reference = document.createElement('strong'); reference.textContent = request.id || 'Support request'; const detail = document.createElement('span'); detail.textContent = `${request.status || 'new'} · ${request.updatedAt ? new Date(request.updatedAt).toLocaleString() : 'recently updated'}`; row.append(reference, detail); history.append(row); });
      } catch { history.textContent = 'Support history is unavailable. Try again when connected.'; }
    };
    dialog.querySelector('[data-support-submit]').addEventListener('click', async () => {
      const button = dialog.querySelector('[data-support-submit]'); button.disabled = true; statusNote.textContent = '';
      try {
        const response = await nativeFetch('/api/support/requests', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-EMERGENZ-CSRF': account?.csrf || '' }, body: JSON.stringify({ name: account.displayName, organization: account.agencyName || account.organizationId, email: account.verifiedEmail, category: form.elements.category.value, subject: form.elements.subject.value, description: form.elements.description.value }) });
        const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Support request could not be saved.');
        statusNote.textContent = `${data.message || 'SUPPORT REQUEST RECEIVED'} · Reference ${data.request?.reference || 'saved'}.`;
        form.reset(); await loadHistory();
      } catch (error) { statusNote.textContent = error instanceof Error ? error.message : 'Support request could not be saved.'; }
      finally { button.disabled = false; }
    });
    dialog.querySelector('[data-support-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal(); void loadHistory();
  }
  async function signIn() {
    await domReady;
    if (!login) {
      const adminMode = location.pathname === '/admin-login';
      login = document.createElement('dialog'); login.className = 'em-platform-dialog em-platform-auth-page';
      const userFields = '<div class="em-platform-credential-grid"><label><span class="em-platform-label-line">Agency ID <em>(optional)</em></span><input name="agencyId" type="text" autocomplete="organization" maxlength="24" placeholder="e.g. PELHAMFD"></label><label><span class="em-platform-label-line">Username or Email</span><input name="username" type="text" autocomplete="username" required maxlength="120"></label><label><span class="em-platform-label-line">Password</span><span class="em-platform-input-wrap"><input name="password" type="password" autocomplete="current-password" required maxlength="256"></span></label></div>';
      const adminFields = '<label class="em-platform-admin-code-field"><span class="em-platform-label-line">Administrator access code</span><span class="em-platform-input-wrap"><input name="accessCode" type="password" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{10}" minlength="10" maxlength="10" required></span></label>';
      const authLinks = adminMode ? '<div class="em-platform-auth-links"><button type="button" class="em-platform-recovery">Recover Access Code</button><span aria-hidden="true"></span><a href="/">Return to User Login</a></div>' : '<div class="em-platform-auth-links"><button type="button" class="em-platform-recovery">Forgot Password?</button><span aria-hidden="true"></span><a href="/admin-login"><span aria-hidden="true">🔒</span> Admin Login</a></div>';
      login.innerHTML = `<div class="em-platform-auth-shell"><img class="em-platform-auth-logo" src="/assets/emergenz-logo-transparent.webp" alt="EMERGENZ — Response + Management + Planning"><section class="em-platform-login-card${adminMode ? ' em-platform-admin-card' : ''}"><form><h1>${adminMode ? 'ADMINISTRATOR ACCESS' : 'WELCOME TO EMERGENZ'}</h1>${adminMode ? adminFields : userFields}<label class="em-platform-remember"><input name="remember" type="checkbox"> Trust this device for 30 days</label><div class="em-platform-mfa-panel" hidden><label><span class="em-platform-label-line">Verification code</span><input name="mfaCode" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6"></label><small>Required on new or untrusted devices.</small></div><p role="alert"></p><button class="em-platform-submit" type="submit">${adminMode ? 'Sign In as Administrator' : 'Sign In'}</button>${authLinks}<p class="em-platform-copyright">© EMERGENZ</p></form></section></div>`;
      document.body.append(login);
      if (!adminMode) { const loginAgency = queryParam('agency') || storageGet('emergenz.agency') || ''; login.querySelector('input[name="agencyId"]').value = loginAgency.toUpperCase(); }
      const credentialInput = login.querySelector(adminMode ? 'input[name="accessCode"]' : 'input[name="password"]'); const credentialToggle = document.createElement('button'); credentialToggle.type = 'button'; credentialToggle.className = 'em-platform-password-toggle'; credentialToggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-5 9.5-5 9.5 5 9.5 5-3.5 5-9.5 5-9.5-5-9.5-5Z"></path><circle cx="12" cy="12" r="2.5"></circle></svg>'; credentialToggle.setAttribute('aria-label', 'Show credential'); credentialToggle.addEventListener('click', () => { const visible = credentialInput.type === 'text'; credentialInput.type = visible ? 'password' : 'text'; credentialToggle.setAttribute('aria-label', `${visible ? 'Show' : 'Hide'} credential`); }); credentialInput.parentElement.append(credentialToggle);
      login.addEventListener('cancel', (event) => event.preventDefault());
      login.querySelector('form').addEventListener('submit', async (event) => {
        event.preventDefault(); const form = event.currentTarget;
        const submit = form.querySelector('button[type="submit"]'); const alert = form.querySelector('[role="alert"]'); submit.disabled = true;
        try {
          const mfaMode = adminMode && Boolean(form.dataset.challengeId);
          let response = await nativeFetch(mfaMode ? '/api/auth/admin-mfa' : adminMode ? '/api/auth/admin-code' : '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mfaMode ? { challengeId: form.dataset.challengeId, code: form.elements.mfaCode.value, remember: form.elements.remember.checked } : adminMode ? { accessCode: form.elements.accessCode.value, remember: form.elements.remember.checked } : { agencyId: form.elements.agencyId.value, username: form.elements.username.value, password: form.elements.password.value, remember: form.elements.remember.checked }) });
          let data = await response.json();
          if (!response.ok) throw new Error(data.error || 'Sign-in failed');
          if (data.mfaRequired) { form.dataset.challengeId = data.challengeId; form.querySelector('.em-platform-mfa-panel').hidden = false; form.elements.mfaCode.required = true; submit.textContent = 'Verify Administrator'; form.elements.accessCode?.setAttribute('readonly', 'readonly'); alert.textContent = 'Verification code sent to your verified owner email.'; return; }
          if (adminMode && data.user?.role !== 'owner') { await nativeFetch('/api/auth/logout', { method: 'POST', headers: { 'X-EMERGENZ-CSRF': data.user?.csrf || '' } }); throw new Error('Platform Owner authorization required.'); }
          account = data.user; if (data.user?.agencyId) localStorage.setItem('emergenz.agency', data.user.agencyId); if (form.elements.password) form.elements.password.value = ''; if (form.elements.accessCode) form.elements.accessCode.value = ''; login.close(); releaseAccess(); draw();
          if (adminMode) window.setTimeout(() => window.HazMatIQ?.showView?.('settings'), 0);
          window.dispatchEvent(new Event('emergenz:signed-in'));
        } catch (error) { alert.textContent = error.message; }
        finally { submit.disabled = false; }
      });
      login.querySelector('.em-platform-recovery').addEventListener('click', async () => {
        const email = window.prompt(adminMode ? 'Enter the verified Platform Owner email address:' : 'Enter your verified EMERGENZ email address (Cancel to use Agency ID and username):');
        const body = adminMode ? { email: email || '' } : email ? { email } : { agencyId: window.prompt('Enter your Agency ID:') || '', username: window.prompt('Enter your username:') || '' };
        const response = await nativeFetch(adminMode ? '/api/auth/admin-code/recovery/request' : '/api/auth/recovery/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
        const data = await response.json().catch(() => ({}));
        login.querySelector('[role="alert"]').textContent = data.message || (adminMode ? 'If the Platform Owner account exists, an access-code recovery link has been sent.' : 'If that account exists, a password recovery link has been sent.');
      });
    }
    if (!login.open) login.showModal();
  }
  async function activationDialog(token, reset = false, adminCodeRecovery = false) {
    await domReady;
    const dialog = document.createElement('dialog'); dialog.className = 'em-platform-dialog';
    let ownerActivation = adminCodeRecovery;
    if (!reset && !adminCodeRecovery) { const info = await nativeFetch(`/api/auth/activation-info?token=${encodeURIComponent(token)}`).then((response) => response.ok ? response.json() : ({ owner: false })).catch(() => ({ owner: false })); ownerActivation = info.owner === true; }
    const title = reset ? 'Reset your EMERGENZ password' : adminCodeRecovery ? 'Recover Administrator Access' : ownerActivation ? 'Activate Administrator Account' : 'Establish your EMERGENZ account';
    const fields = reset ? '<label>New password<input name="password" type="password" autocomplete="new-password" required minlength="14" maxlength="256"></label><label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required minlength="14" maxlength="256"></label>' : adminCodeRecovery ? '<label>New administrator access code<input name="accessCode" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{10}" minlength="10" maxlength="10" required></label><label>Confirm administrator access code<input name="confirmAccessCode" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{10}" minlength="10" maxlength="10" required></label>' : ownerActivation ? '<label>Full name<input name="displayName" autocomplete="name" required maxlength="120" value="Wade Simmons"></label><label>Administrator access code<input name="accessCode" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{10}" minlength="10" maxlength="10" required></label><label>Confirm administrator access code<input name="confirmAccessCode" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{10}" minlength="10" maxlength="10" required></label>' : '<label>Display name<input name="displayName" autocomplete="name" required maxlength="120"></label><label>Username<input name="username" autocomplete="username" required maxlength="120"><small>Suggested formats: first.last or first initial + last name. Usernames are unique only within your agency.</small></label><label>New password<input name="password" type="password" autocomplete="new-password" required minlength="14" maxlength="256"></label><label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required minlength="14" maxlength="256"></label>';
    dialog.innerHTML = `<form><h2>${title}</h2><p>${reset ? 'Choose a new password. The one-time link expires shortly.' : adminCodeRecovery ? 'Choose a new 10-digit code. The one-time link expires shortly.' : ownerActivation ? 'Choose and confirm your private 10-digit administrator access code. This link expires in 30 minutes and can be used once.' : 'Choose your display name, agency-scoped username, and a strong password. This one-time link expires shortly.'}</p>${fields}<p role="alert"></p><button type="submit">${reset ? 'Reset Password' : adminCodeRecovery ? 'Recover Access Code' : ownerActivation ? 'Activate Administrator Account' : 'Establish Account'}</button></form>`;
    document.body.append(dialog);
    if (!reset && !ownerActivation && !adminCodeRecovery) { const display = dialog.querySelector('input[name="displayName"]'); const username = dialog.querySelector('input[name="username"]'); display.addEventListener('input', () => { if (username.dataset.edited) return; const words = display.value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); if (words.length >= 2) username.value = `${words[0]}.${words[words.length - 1]}`; else if (words.length === 1) username.value = words[0]; }); username.addEventListener('input', () => { username.dataset.edited = 'true'; }); }
    dialog.querySelectorAll('input[type="password"]').forEach((input) => { const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'em-platform-password-toggle'; toggle.textContent = 'Show password'; toggle.addEventListener('click', () => { const visible = input.type === 'text'; input.type = visible ? 'password' : 'text'; toggle.textContent = visible ? 'Show password' : 'Hide password'; }); input.parentElement.append(toggle); });
    dialog.querySelector('form').addEventListener('submit', async (event) => {
      event.preventDefault(); const form = event.currentTarget; const alert = form.querySelector('[role="alert"]');
      if (reset && form.elements.password.value !== form.elements.confirm.value) { alert.textContent = 'Passwords do not match.'; return; }
      if ((ownerActivation || adminCodeRecovery) && form.elements.accessCode.value !== form.elements.confirmAccessCode.value) { alert.textContent = 'Access codes do not match.'; return; }
      const endpoint = reset ? '/api/auth/recovery/complete' : adminCodeRecovery ? '/api/auth/admin-code/recovery/complete' : '/api/auth/activate'; const body = reset ? { token, password: form.elements.password.value } : adminCodeRecovery ? { token, accessCode: form.elements.accessCode.value, confirmAccessCode: form.elements.confirmAccessCode.value } : ownerActivation ? { token, displayName: form.elements.displayName.value, accessCode: form.elements.accessCode.value, confirmAccessCode: form.elements.confirmAccessCode.value } : { token, password: form.elements.password.value, displayName: form.elements.displayName.value, username: form.elements.username.value };
      try { const response = await nativeFetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'The secure link could not be used.'); dialog.close(); dialog.remove(); if (reset) window.alert('Password reset complete. Sign in with your new password.'); else if (ownerActivation) window.alert('Administrator account activated. Sign in with your access code and complete email verification.'); await signIn(); } catch (error) { alert.textContent = error.message; }
    });
    dialog.addEventListener('close', () => dialog.remove(), { once: true }); dialog.showModal();
  }
  function stopCountdown() {
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = null; countdownLeft = 0;
  }
  function blockedByPendingWork() {
    return (window.EMERGENZPendingIncidentCount?.() || 0) > 0
      || Boolean(window.EMERGENZActiveBlockedIncidentCount?.())
      || /local save failed|recovery metadata could not be durably indexed/i.test(syncText)
      || conflicts.some((item) => item.reason === 'not-authorized' && item.recoverySaved === false);
  }
  function applyUpdate() {
    stopCountdown();
    const reload = () => location.reload();
    const waiting = swRegistration?.waiting;
    if (waiting && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
      waiting.postMessage({ type: 'ACTIVATE_UPDATE' });
      // The shell is network-first, so a plain reload also loads the new build
      // if the worker hand-off is slow.
      setTimeout(reload, 4000);
    } else {
      reload();
    }
  }
  function conflictRecord(conflict) { return conflict?.server || conflict?.local || {}; }
  function safeConflictRecord(conflict) { return conflict?.reason === 'not-authorized' ? (conflict.local || {}) : conflictRecord(conflict); }
  function conflictName(conflict) {
    const record = safeConflictRecord(conflict);
    return String(record.incidentName || record.facilityName || 'Unnamed incident').trim() || 'Unnamed incident';
  }
  function conflictDate(conflict) {
    const record = safeConflictRecord(conflict);
    const value = record._syncUpdatedAt || record.updatedAt || record.completedAt || record.startedAt;
    if (!value) return 'Modification date unavailable';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Modification date unavailable' : `Modified ${date.toLocaleString()}`;
  }
  function conflictExplanation(conflict) {
    const record = conflictRecord(conflict);
    if (conflict.reason === 'deleted' || record.status === 'Deleted') return 'The server copy was deleted. Keeping your changes is disabled to protect the completed record lifecycle.';
    if (conflict.reason === 'not-authorized') return 'This device is not authorized to modify the server copy. Organization and incident membership safeguards preserved it.';
    if (record.status === 'Completed') return 'The server copy is completed. It is protected from an active-device edit unless you explicitly use the server copy.';
    return 'Another saved revision reached the server first. Choose which complete record should become the base for future edits.';
  }
  function isDemonstrationConflict(conflict) {
    const record = conflictRecord(conflict);
    if (record.demonstration === true || record.trainingRecord === true) return true;
    return /^(?:new incident|qa(?:\b|[-_ ])|codex(?:\b|[-_ ])|runtime(?:\b|[-_ ])|test(?:\b|[-_ ])|demo(?:\b|[-_ ])|training(?:\b|[-_ ])|preview(?:\b|[-_ ])|disposable(?:\b|[-_ ]))/i.test(String(record.incidentName || '').trim());
  }
  function openConflictDialog(recoveryMode) {
    const dialog = document.createElement('dialog'); dialog.className = 'em-platform-dialog';
    const heading = document.createElement('h2'); heading.textContent = recoveryMode ? 'Local Incident Recovery' : 'Review Unsynced Changes'; dialog.append(heading);
    const intro = document.createElement('p'); intro.textContent = recoveryMode ? 'These entries were set aside after server access was denied. Export available local copies, retry after access is restored, or remove obsolete local recovery records.' : 'These incident records have different local and server revisions. Your local copy remains protected until you choose an action.'; dialog.append(intro);
    const recoveryScope = window.EMERGENZIncidentRecoveryScope?.();
    const removable = recoveryMode ? conflicts.filter((item) => item.reason === 'not-authorized' && window.EMERGENZCanDiscardLocalRecovery?.(item.incidentId)) : [];
    if (removable.length) {
      const bulk = document.createElement('button'); bulk.type = 'button'; bulk.textContent = `Remove ${removable.length} local recovery record${removable.length === 1 ? '' : 's'}`;
      bulk.addEventListener('click', () => {
        if (!window.confirm(`Permanently remove these ${removable.length} local recovery entries and their local incident copies from this device? Export any records you need first. This will not delete server incidents, reference databases, or active incidents.`)) return;
        const result = window.EMERGENZDiscardLocalRecoveries?.(removable.map((item) => item.incidentId), recoveryScope);
        if (!result?.removed) { window.alert(result?.reason || 'Unable to remove local recovery records. Reopen the dialog and retry.'); return; }
        dialog.close();
      });
      dialog.append(bulk);
    }
    const demonstrationConflicts = conflicts.filter((conflict) => conflict.reason !== 'not-authorized' && isDemonstrationConflict(conflict));
    if (!recoveryMode && demonstrationConflicts.length > 1) {
      const bulk = document.createElement('button'); bulk.type = 'button'; bulk.textContent = `Use Server Copy for ${demonstrationConflicts.length} verified demonstration records`;
      bulk.addEventListener('click', () => {
        const names = demonstrationConflicts.map(conflictName).join(', ');
        if (!window.confirm(`Confirm these verified demonstration records are obsolete or duplicates and replace them with the server copies?\n\n${names}`)) return;
        demonstrationConflicts.forEach((conflict) => resolver?.(conflict, false));
        dialog.close();
      });
      dialog.append(bulk);
    }
    for (const conflict of conflicts.filter((item) => (item.reason === 'not-authorized') === recoveryMode)) {
      const article = document.createElement('article'); const text = document.createElement('p');
      const title = document.createElement('h3'); title.textContent = conflictName(conflict);
      const number = document.createElement('p'); number.textContent = `Incident number: ${safeConflictRecord(conflict).incidentNumber || 'Not assigned'}`;
      const modified = document.createElement('p'); modified.textContent = conflictDate(conflict);
      text.textContent = conflictExplanation(conflict);
      article.append(title, number, modified, text);
      const technical = document.createElement('details'); const technicalSummary = document.createElement('summary'); technicalSummary.textContent = 'Technical sync details';
      const technicalText = document.createElement('p'); technicalText.textContent = `Conflict type: ${conflict.reason || 'revision mismatch'} · Server revision ${conflictRecord(conflict)._syncRevision ?? 'unknown'}`;
      technical.append(technicalSummary, technicalText); article.append(technical);
      if (conflict.reason === 'not-authorized') {
        const recovery = document.createElement('p'); recovery.textContent = !conflict.local ? 'No incident content is available in this account’s local storage. This may be an obsolete recovery entry. Remove it only if no recovery is needed.' : conflict.recoverySaved === false
          ? 'The complete local record is still present, but the recovery index could not be saved. Export it before clearing site data.'
          : 'The complete local record is preserved on this device. The server copy is intentionally not shown because this account is not authorized to access it.';
        article.append(recovery);
        const exportButton = document.createElement('button'); exportButton.type = 'button'; exportButton.textContent = 'Download Local Copy';
        exportButton.disabled = !conflict.local;
        exportButton.addEventListener('click', () => resolver?.(conflict, false, 'export')); article.append(exportButton);
        const retryButton = document.createElement('button'); retryButton.type = 'button'; retryButton.textContent = 'Retry After Access Is Restored';
        retryButton.disabled = !conflict.local;
        retryButton.addEventListener('click', () => { resolver?.(conflict, false, 'retry'); article.remove(); }); article.append(retryButton);
        const later = document.createElement('button'); later.type = 'button'; later.textContent = 'Keep Blocked'; later.addEventListener('click', () => article.remove()); article.append(later);
        dialog.append(article);
        continue;
      }
      for (const [label, keep] of [['Use Server Copy', false], ['Keep My Changes', true]]) {
        if (keep && ['Deleted', 'Completed'].includes(conflict.server.status)) continue;
        const button = document.createElement('button'); button.textContent = label;
        button.addEventListener('click', () => { if (keep && !window.confirm('Replace the server record with this device’s saved version? Review other users’ changes first.')) return; resolver?.(conflict, keep); article.remove(); }); article.append(button);
      }
      const later = document.createElement('button'); later.type = 'button'; later.textContent = 'Review Later'; later.addEventListener('click', () => { article.remove(); }); article.append(later);
      dialog.append(article);
    }
    const close = document.createElement('button'); close.textContent = 'Close'; close.addEventListener('click', () => dialog.close()); dialog.append(close);
    dialog.addEventListener('close', () => dialog.remove()); document.body.append(dialog); dialog.showModal();
  }
  async function syncNow() {
    if (syncBusy || typeof window.EMERGENZSyncIncidentsNow !== 'function') return { pending: window.EMERGENZPendingIncidentCount?.() || 0, conflicts: conflicts.length };
    syncBusy = true; draw();
    try { return await window.EMERGENZSyncIncidentsNow(); }
    catch (error) {
      const pending = window.EMERGENZPendingIncidentCount?.() || 0;
      const message = `Synchronization failed: ${error?.message || 'The server rejected the request.'} ${pending} change${pending === 1 ? '' : 's'} remain queued. Retry when connected.`;
      status(message, false);
      return { pending, conflicts: conflicts.length, failed: pending, error: message };
    }
    finally { syncBusy = false; draw(); }
  }
  async function requestUpdate(manual) {
    if (blockedByPendingWork() && manual) {
      stopCountdown();
      const result = await syncNow();
      if (/local save failed/i.test(syncText)) { window.alert('This device could not save some changes locally. Keep this tab open until they reach the server, then update.'); return; }
      const unresolved = Math.max(0, (result.conflicts || 0) - (result.blocked || 0));
      if (unresolved) { window.alert(`Review ${unresolved} sync conflict${unresolved === 1 ? '' : 's'} (top bar) before updating.`); return; }
      if (window.EMERGENZActiveBlockedIncidentCount?.() || /recovery metadata could not be durably indexed/i.test(syncText) || conflicts.some((item) => item.reason === 'not-authorized' && item.recoverySaved === false)) { window.alert('Review active incident recovery before updating.'); return; }
      if (result.pending && !window.confirm(`${result.pending} incident change${result.pending === 1 ? ' is' : 's are'} still waiting for the server. They are saved on this device and will keep syncing after the update. Update and reload now?`)) return;
      if (!result.pending && !window.confirm(result.blocked ? 'Current sync is complete. Local recovery records remain protected in Settings. Update and reload now?' : 'All changes are synced. Update and reload now?')) return;
      applyUpdate(); return;
    }
    if (blockedByPendingWork()) { stopCountdown(); draw(); return; }
    if (manual && !countdownTimer && !window.confirm('Save your work before updating. Update and reload now?')) return;
    applyUpdate();
  }
  function maybeAutoUpdate() {
    if (!updateReady || countdownTimer || !autoUpdateEnabled() || Date.now() < updatePostponedUntil) return;
    if (blockedByPendingWork() || document.visibilityState === 'hidden') return;
    countdownLeft = AUTO_UPDATE_DELAY_SEC;
    countdownTimer = setInterval(() => {
      if (blockedByPendingWork()) { stopCountdown(); draw(); return; }
      countdownLeft -= 1; draw();
      if (countdownLeft <= 0) applyUpdate();
    }, 1000);
    draw();
  }
  function markUpdateReady() {
    if (!updateReady) updateReady = true;
    draw(); maybeAutoUpdate();
  }
  async function checkVersion(manual) {
    if (!navigator.onLine) { versionCheckError = 'Offline · updates are checked when the connection returns.'; draw(); return; }
    try {
      const response = await nativeFetch('/app-version.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Version check unavailable');
      const version = await response.json();
      versionCheckError = ''; versionCheckedAt = Date.now();
      if (version && typeof version.build === 'string') {
        latestVersion = version;
        if (loadedBuild && version.build !== loadedBuild) markUpdateReady();
      }
      if (swRegistration && typeof swRegistration.update === 'function') await Promise.resolve(swRegistration.update()).catch(() => {});
      draw();
    } catch {
      versionCheckError = manual ? 'Could not reach the server to check for updates. Try again when connected.' : 'Update check unavailable · will retry.';
      draw();
    }
  }
  window.fetch = async function (input, init) {
    const request = input instanceof Request ? input : null;
    const url = new URL(request?.url || String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/') || url.pathname.startsWith('/api/auth/')) return nativeFetch(input, init);
    await accessReady;
    const headers = new Headers(init?.headers || request?.headers);
    if (account?.csrf) headers.set('X-EMERGENZ-CSRF', account.csrf);
    const response = await nativeFetch(input, { ...init, headers });
    if (response.status === 401 && required) { account = null; draw(); void signIn(); }
    return response;
  };
  window.EMERGENZPlatform = {
    ready: accessReady,
    user: () => account,
    status(message, connection) {
      syncText = message;
      if (typeof connection === 'boolean') { serverConnected = connection; if (connection) verifiedAt = Date.now(); }
      draw();
    },
    connectionState,
    refreshStatus: draw,
    conflicts(items, resolve) { conflicts = items; resolver = resolve; draw(); },
  };
  void nativeFetch('/api/auth/session', { cache: 'no-store', signal: AbortSignal.timeout(10000) }).then((r) => { if (!r.ok) throw new Error('Session unavailable'); return r.json(); }).then((data) => {
    required = data.required; account = data.user; serverConnected = true; verifiedAt = Date.now();
    const adminPage = location.pathname === '/admin-login';
    if (adminPage && account && account.role !== 'owner') { void nativeFetch('/api/auth/logout', { method: 'POST', headers: { 'X-EMERGENZ-CSRF': account.csrf } }); account = null; }
    const activationToken = queryParam('token');
    const publicAuthRoute = activationToken && ['/activate', '/reset-password', '/recover-admin-code'].includes(location.pathname);
    if (required && !account && activationToken && location.pathname === '/activate') void activationDialog(activationToken);
    else if (required && !account && publicAuthRoute) { releaseAccess(); draw(); }
    else if (required && !account) void signIn(); else { releaseAccess(); draw(); if (adminPage && account?.role === 'owner') window.setTimeout(() => window.HazMatIQ?.showView?.('settings'), 500); }
  }).catch(() => { serverConnected = false; syncText = 'Connection unavailable · using this device’s saved work'; releaseAccess(); draw(); });
  void domReady.then(() => { const token = queryParam('token'); if (token && location.pathname === '/reset-password') void activationDialog(token, true); if (token && location.pathname === '/recover-admin-code') void activationDialog(token, false, true); });
  window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installPrompt = event; draw(); });
  window.addEventListener('online', () => { serverConnected = null; draw(); checkForUpdate(); }); window.addEventListener('offline', () => { serverConnected = false; draw(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; draw(); });
  void domReady.then(async () => {
    bar = document.createElement('aside'); bar.className = 'em-platform-bar'; bar.setAttribute('aria-label', 'Application connection and account');
    status = document.createElement('span'); status.className = 'em-platform-connection'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    connectionDot = document.createElement('span'); connectionDot.className = 'em-platform-dot'; connectionDot.setAttribute('aria-hidden', 'true');
    connectionLabel = document.createElement('span'); status.append(connectionDot, connectionLabel);
    warning = document.createElement('span'); warning.className = 'em-platform-warning'; warning.setAttribute('role', 'status'); warning.setAttribute('aria-live', 'polite'); warning.hidden = true;
    conflictButton = document.createElement('button'); conflictButton.type = 'button'; conflictButton.hidden = true;
    conflictButton.addEventListener('click', () => openConflictDialog(false));
    urgentRecoveryButton = document.createElement('button'); urgentRecoveryButton.type = 'button'; urgentRecoveryButton.hidden = true; urgentRecoveryButton.id = 'platform-urgent-recovery';
    urgentRecoveryButton.textContent = 'Review Local Recovery';
    urgentRecoveryButton.addEventListener('click', () => openConflictDialog(true));
    signButton = document.createElement('button'); signButton.type = 'button'; signButton.addEventListener('click', async () => {
      if (!account) return signIn();
      if (!window.confirm('Sign out on this device? Saved incident work remains on this managed device.')) return;
      try {
        const response = await nativeFetch('/api/auth/logout', { method: 'POST', headers: { 'X-EMERGENZ-CSRF': account.csrf }, signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error('Sign-out was not confirmed by the server.');
        account = null; location.reload();
      } catch {
        window.alert('Unable to confirm sign-out. Reconnect and try again before leaving this device.');
      }
    });
    installButton = document.createElement('button'); installButton.type = 'button'; installButton.textContent = 'Install App'; installButton.addEventListener('click', async () => {
      if (installPrompt) { await installPrompt.prompt(); installPrompt = null; }
      else window.alert('Use your browser’s Install App or Add to Home Screen option. On iPhone/iPad, open Share, then Add to Home Screen.');
    });
    updateButton = document.createElement('button'); updateButton.type = 'button'; updateButton.hidden = true; updateButton.className = 'em-platform-update'; updateButton.textContent = 'Update Available · Tap to Install'; updateButton.setAttribute('aria-label', 'A new EMERGENZ version is available. Install the update and reload.');
    const settingsButton = document.createElement('button'); settingsButton.type = 'button'; settingsButton.className = 'em-platform-settings-link'; settingsButton.textContent = 'Help & Support'; settingsButton.setAttribute('aria-label', 'Open Help and Support');
    settingsButton.addEventListener('click', () => openSupportDialog());
    postponeButton = document.createElement('button'); postponeButton.type = 'button'; postponeButton.hidden = true; postponeButton.className = 'em-platform-postpone'; postponeButton.textContent = 'Postpone';
    postponeButton.setAttribute('aria-label', 'Postpone the automatic update for 30 minutes');
    postponeButton.addEventListener('click', () => { stopCountdown(); updatePostponedUntil = Date.now() + 30 * 60 * 1000; draw(); });
    updateButton.addEventListener('click', () => requestUpdate(true));
    bar.append(status, warning, conflictButton, urgentRecoveryButton, updateButton, postponeButton, settingsButton); document.body.prepend(bar); mountSettingsControls();
    const settingsSupportButton = typeof document.getElementById === 'function' ? document.getElementById('settings-open-support') : null;
    settingsSupportButton?.addEventListener('click', () => openSupportDialog());
    draw();
    // Long-running scene tabs never reload on their own: check for a new deploy
    // shortly after load, every 5 minutes, when the tab is shown again and when
    // the device comes back online.
    checkForUpdate = () => { void checkVersion(false); };
    setTimeout(checkForUpdate, 5000);
    setInterval(checkForUpdate, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkForUpdate(); maybeAutoUpdate(); } });
    if ('serviceWorker' in navigator && window.isSecureContext) {
      try {
        const registration = await navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' });
        // Some privacy/test browser configurations resolve registration without a worker.
        // Browser mode must remain usable without an install cache.
        if (!registration) throw new Error('Service worker registration unavailable');
        swRegistration = registration;
        const ready = async () => {
          if (!registration.waiting) return;
          if (!latestVersion) await checkVersion(false);
          if (!registration.waiting) return;
          // The shell is network-first, so a freshly loaded page may already run
          // the build the waiting worker caches: activate it silently. Otherwise
          // the waiting worker signals a new deploy.
          if (loadedBuild && latestVersion && latestVersion.build === loadedBuild && !updateReady) registration.waiting.postMessage({ type: 'ACTIVATE_UPDATE' });
          else markUpdateReady();
        };
        void ready(); registration.addEventListener('updatefound', () => registration.installing?.addEventListener('statechange', () => { void ready(); }));
      } catch { installCacheError = 'App installation cache unavailable · browser mode remains available'; draw(); }
    }
  });
})();
