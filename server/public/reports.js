/* Reports page ownership. Shared incident persistence/rendering remains behind
   the reportsApi bridge exposed by script.js; this module owns lifecycle and
   Reports-only controls. */
(() => {
  let initialized = false;

  function reportsApi() {
    return window.HazMatIQ?.reportsApi;
  }

  function selectReportTab(button) {
    const selected = button?.dataset.reportTab;
    if (!selected) return;
    const root = document.getElementById('report');
    if (!root) return;
    reportsApi()?.closeOpenIcsForm?.({ returnToSummary: false });
    root.querySelectorAll('[data-report-tab]').forEach((tab) => {
      const active = tab === button;
      tab.classList.toggle('primary-btn', active);
      tab.classList.toggle('ghost-btn', !active);
      tab.setAttribute('aria-pressed', String(active));
    });
    ['current', 'previous', 'library'].forEach((name) => {
      const section = document.getElementById(`report-${name}-section`);
      if (section) section.hidden = name !== selected;
    });
    reportsApi()?.renderIncidentLists?.();
    if (selected === 'current') document.getElementById('current-incident-options')?.focus();
  }

  function handleReportClick(event) {
    const target = event.target.closest('button');
    if (!target) return;
    const api = reportsApi();
    if (!api) return;
    if (target.matches('[data-report-tab]')) {
      selectReportTab(target);
    } else if (target.matches('[data-delete-incident]')) {
      event.stopPropagation();
      api.prepareCompletedIncidentDeletion?.(target.dataset.deleteIncident);
    } else if (target.id === 'open-current-incident-summary-btn') {
      const activeId = api.getActiveIncidentId();
      if (activeId) void api.openIncidentIcsForm(activeId, '201');
    } else if (target.id === 'back-to-incident-reports-btn') {
      api.closeIncidentSummary();
    } else if (target.id === 'edit-incident-summary-btn') {
      const incident = api.getIncidentById(api.getOpenIncidentSummaryId());
      if (incident) api.renderCompletedReportEditor(incident);
    } else if (target.id === 'cancel-incident-summary-edit-btn') {
      if (api.getOpenIncidentSummaryId()) api.openIncidentSummary(api.getOpenIncidentSummaryId());
    } else if (target.id === 'save-incident-summary-btn') {
      api.saveCompletedReportEdits();
    } else if (target.id === 'print-incident-summary-btn') {
      window.print();
    } else if (target.id === 'edit-ics-form-btn') {
      api.setIcsFormEditing(true);
    } else if (target.id === 'save-ics-form-btn') {
      api.saveOpenIcsForm();
    } else if (target.id === 'download-ics-form-btn') {
      void api.openIcsPdf();
    } else if (target.id === 'back-from-ics-form-btn') {
      api.closeOpenIcsForm();
    } else if (target.id === 'cancel-delete-completed-incident-btn') {
      document.getElementById('delete-completed-incident-dialog')?.close();
    } else if (target.id === 'confirm-delete-completed-incident-btn') {
      const dialog = document.getElementById('delete-completed-incident-dialog');
      const incidentId = dialog?.dataset.incidentId;
      if (!dialog || !incidentId) return;
      target.disabled = true;
      void Promise.resolve(api.deleteCompletedIncident?.(incidentId)).then((result) => {
        target.disabled = false;
        if (result?.ok) dialog.close();
        else if (result?.error) {
          const status = document.getElementById('delete-completed-incident-status');
          if (status) status.textContent = result.error;
        }
      });
    }
  }

  function initializeReportsPage(context = {}) {
    const root = document.getElementById('report');
    if (!root) return;
    if (!initialized) {
      root.addEventListener('click', handleReportClick);
      document.querySelectorAll('[data-report-shortcut]').forEach((button) => {
        button.addEventListener('click', () => {
          const tab = root.querySelector(`[data-report-tab="${button.dataset.reportShortcut}"]`);
          if (tab) selectReportTab(tab);
        });
      });
      initialized = true;
      root.dataset.lifecycleInitialized = 'true';
    }
    root.dataset.lifecycleContext = context.sourcePage || 'navigation';
    if (context.incidentId) root.dataset.activeIncidentId = context.incidentId;
    const api = reportsApi();
    const activeId = context.incidentId || api?.getActiveIncidentId?.();
    const incident = activeId ? api?.getIncidentById?.(activeId) : null;
    const prefill = window.HazMatIQ.buildIcsPrefill?.(incident || undefined);
    if (prefill?.incidentId) root.dataset.icsPrefillIncidentId = prefill.incidentId;
    api?.renderIncidentLists?.();
    if (incident && root.dataset.defaultIcsIncident !== incident.incidentId) {
      root.dataset.defaultIcsIncident = incident.incidentId;
      const currentTab = root.querySelector('[data-report-tab="current"]');
      if (currentTab) selectReportTab(currentTab);
      window.setTimeout(() => {
        if (document.getElementById('report')?.classList.contains('active')) api?.openIncidentIcsForm?.(incident.incidentId, '201');
      }, 0);
    }
  }

  window.HazMatIQ ||= {};
  window.HazMatIQ.initializeReportsPage = initializeReportsPage;
  if (document.getElementById('report')?.classList.contains('active')) initializeReportsPage();
})();
