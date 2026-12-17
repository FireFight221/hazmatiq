/* Reference browsing only: NIOSH source entries cannot select or modify incident hazards. */
(() => {
  const $ = (id) => document.getElementById(id);
  const panel = $('chemical-reference-library');
  if (!panel) return;
  const form = $('chemical-library-form');
  const source = $('chemical-library-source');
  const query = $('chemical-library-query');
  const results = $('chemical-library-results');
  const status = $('chemical-library-status');
  const reference = $('chemical-library-reference');
  const prev = $('chemical-library-prev');
  const next = $('chemical-library-next');
  const limit = 25;
  let offset = 0;
  let requestNumber = 0;
  let loaded = false;
  const node = (tag, text) => {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  };
  async function json(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error('Reference data unavailable');
    return response.json();
  }
  async function summary() {
    try {
      const data = await json('/api/chemicals/library');
      $('chemical-library-coverage').textContent =
        `${data.chemicalCompanion.recordCount.toLocaleString()} Chemical Companion records • ${data.niosh.recordCount.toLocaleString()} official NIOSH references • ${data.cameo.recordCount.toLocaleString()} CAMEO datasheets (${data.cameo.governmentFieldRecordCount.toLocaleString()} with selected government-attributed fields; restricted fields excluded).`;
    } catch {
      $('chemical-library-coverage').textContent = 'Source coverage unavailable. Retry when connected to the EMERGENZ server.';
    }
  }
  async function showReference(id, selected) {
    const current = ++requestNumber;
    reference.hidden = true;
    try {
      const profile = await json('/api/' + (selected === 'cameo' ? 'cameo' : 'niosh') + '/reference/' + encodeURIComponent(id));
      if (current !== requestNumber) return;
      const title = node('h3', profile.name);
      const caution = node('p', (selected === 'cameo' ? 'CAMEO datasheet: selected government-attributed fields only; restricted and unattributed fields excluded. ' : 'CDC/NIOSH reference only. ') + 'Confirm substance, form, conditions and applicable source guidance; this record does not enable operational modeling.');
      const link = node('a', 'Original ' + (selected === 'cameo' ? 'NOAA CAMEO' : 'CDC/NIOSH') + ' source');
      link.href = profile.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const fields = document.createElement('dl');
      for (const section of profile.sections) {
        const sourceValue = section.sourceText ?? (section.sourceValues
          ? Object.entries(section.sourceValues).map(([key, value]) => key + ': ' + value).join(' • ')
          : section.value);
        fields.append(node('dt', section.label + (section.sourceAttribution ? ' ' + section.sourceAttribution : '')), node('dd', sourceValue));
      }
      const close = node('button', 'Close reference');
      close.type = 'button';
      close.className = 'ghost-btn';
      close.addEventListener('click', () => { reference.hidden = true; });
      reference.replaceChildren(title, caution, node('p', 'Source retrieved: ' + profile.retrieved), link, fields, close);
      reference.hidden = false;
    } catch {
      if (current === requestNumber) status.textContent = 'Reference record unavailable.';
    }
  }
  async function browse(reset = false) {
    if (reset) offset = 0;
    const current = ++requestNumber;
    const selected = source.value;
    const endpoint = selected === 'niosh' ? '/api/niosh/reference' : selected === 'cameo' ? '/api/cameo/reference' : '/api/chemicals/catalog';
    const params = new URLSearchParams({ q: query.value, offset: String(offset), limit: String(limit) });
    status.textContent = 'Loading reference records…';
    reference.hidden = true;
    results.replaceChildren();
    prev.disabled = next.disabled = true;
    try {
      const data = await json(endpoint + '?' + params);
      if (current !== requestNumber) return;
      for (const record of data.records) {
        const identifiers = selected === 'niosh' ? record.indexedCas.join(', ') : selected === 'cameo' ? `${record.fieldCount} local source fields` : [record.cas, record.un && 'UN/NA ' + record.un].filter(Boolean).join(' · ');
        const button = node('button', record.name + (identifiers ? ' · ' + identifiers : ''));
        button.className = 'ghost-btn';
        button.type = 'button';
        button.addEventListener('click', async () => {
          if (selected !== 'master') return showReference(record.id, selected);
          try {
            await openChemicalById(record.masterChemicalId);
          } catch {
            status.textContent = 'Chemical profile unavailable.';
          }
        });
        results.append(button);
      }
      status.textContent = data.total ? `${offset + 1}–${offset + data.records.length} of ${data.total.toLocaleString()} source records` : 'No matching reference records.';
      prev.disabled = offset === 0;
      next.disabled = !data.hasMore;
    } catch {
      if (current === requestNumber) status.textContent = 'Reference catalogue unavailable. Retry when connected to the EMERGENZ server.';
    }
  }
  panel.addEventListener('toggle', () => {
    if (panel.open && !loaded) { loaded = true; void summary(); void browse(true); }
  });
  // A failed operational identity search can still find reference-only records.
  // This never opens an incident profile or makes a source record model eligible.
  window.HazMatIQ ||= {};
  window.HazMatIQ.browseChemicalReferences = (value) => {
    source.value = /^\s*(?:CAS\s*)?\d{2,7}-\d{2}-\d\s*$/i.test(value) ? 'niosh' : 'cameo';
    query.value = value;
    panel.open = true;
    if (!loaded) { loaded = true; void summary(); }
    void browse(true);
  };
  form.addEventListener('submit', (event) => { event.preventDefault(); void browse(true); });
  source.addEventListener('change', () => void browse(true));
  prev.addEventListener('click', () => { offset = Math.max(0, offset - limit); void browse(); });
  next.addEventListener('click', () => { offset += limit; void browse(); });
})();
