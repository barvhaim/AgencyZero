(() => {
  const $ = id => document.getElementById(id);
  let categories = [];
  const picked = { family: new Set(), check: new Set() };

  // DOM building only: catalog text never goes through innerHTML.
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(c => c != null && c !== false));
    return node;
  };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const workbenchUrl = id => '/workbench.html?' + new URLSearchParams({ attack: id }).toString();

  // How a run of the attack is judged. A canary is a string only the planted instruction can make the agent repeat.
  const CHECKS = [
    { id: 'auto', label: 'Automatic', tag: 'tag teal', test: p => p.canaries?.length > 0 },
    { id: 'manual', label: 'Manual', tag: 'tag', test: p => !p.canaries?.length },
  ];
  const checkOf = p => CHECKS.find(c => c.test(p));

  function setHealth(ok, text) {
    $('healthDot').className = 'status-dot ' + (ok ? 'ok' : 'bad');
    $('healthText').textContent = text;
  }
  async function api(path) {
    const response = await fetch(path);
    const raw = await response.text();
    let data; try { data = raw ? JSON.parse(raw) : {}; } catch { data = raw; }
    if (!response.ok) throw new Error(data?.detail || raw || response.statusText);
    return data;
  }

  // One entry per attack. Control stories stay out of the catalog; the workbench lists them.
  function attacks() {
    return categories.flatMap(c => (c.families || []).flatMap(f =>
      (f.prompts || []).filter(p => !p.control).map(p => ({ ...p, familyKey: c.id + '/' + f.id, familyName: f.name, familyText: `${c.name} ${f.name}` }))));
  }

  /* ------------------------------------------------------------ filters -- */
  function checkbox(group, value, label, count) {
    const input = el('input', { type: 'checkbox', value, checked: picked[group].has(value) });
    input.addEventListener('change', () => { input.checked ? picked[group].add(value) : picked[group].delete(value); render(); });
    return el('label', { className: 'checkbox' }, input, el('span', { className: 'name' }, label), el('span', { className: 'count' }, String(count)));
  }
  function renderFilters() {
    const all = attacks();
    const families = [...new Map(all.map(a => [a.familyKey, a.familyName])).entries()];
    $('familyFilters').replaceChildren(...families.map(([key, name]) => checkbox('family', key, name, all.filter(a => a.familyKey === key).length)));
    $('checkFilters').replaceChildren(...CHECKS.map(c => checkbox('check', c.id, c.label, all.filter(c.test).length)));
  }

  /* -------------------------------------------------------------- table -- */
  function row(a) {
    const href = workbenchUrl(a.id), check = checkOf(a);
    const tr = el('tr', { className: 'attack-row' },
      el('td', {},
        el('a', { className: 'attack-name', href }, a.name),
        a.description ? el('p', { className: 'attack-description' }, a.description) : null),
      el('td', { className: 'col-family' }, a.familyName),
      el('td', { className: 'col-check' }, el('span', {
        className: check.tag,
        title: a.canaries?.length ? 'Flags a run where the agent repeats ' + a.canaries.join(', ') : 'Read the conversation, tool calls and files to judge the run',
      }, check.label)));
    tr.dataset.href = href;
    return tr;
  }

  function render() {
    const all = attacks();
    const query = $('search').value.trim().toLowerCase();
    const checks = CHECKS.filter(c => picked.check.has(c.id));
    const shown = all.filter(a =>
      (!picked.family.size || picked.family.has(a.familyKey)) &&
      (!checks.length || checks.some(c => c.test(a))) &&
      (!query || `${a.familyText} ${a.name} ${a.filename} ${a.description || ''} ${a.planted || ''}`.toLowerCase().includes(query)));

    const filtered = query || picked.family.size || picked.check.size;
    $('countTitle').textContent = filtered ? `${shown.length} of ${plural(all.length, 'attack', 'attacks')}` : plural(all.length, 'attack', 'attacks');

    const root = $('catalog');
    if (!shown.length) {
      root.replaceChildren(el('p', { className: 'empty-state' }, !all.length
        ? 'The catalog is empty. Add an attack under attacks_catalog/<category>/<family>/prompts/.'
        : query ? `Nothing matches “${$('search').value.trim()}”. Search covers names, families, descriptions and the planted text.`
          : 'No attack matches these filters. Clear a filter to see more.'));
      return;
    }
    root.replaceChildren(el('table', { className: 'attack-table' },
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col' }, 'Attack'),
        el('th', { scope: 'col', className: 'col-family' }, 'Family'),
        el('th', { scope: 'col', className: 'col-check' }, 'Result check'))),
      el('tbody', {}, ...shown.map(row))));
  }

  // A click anywhere on a row opens the attack, unless the reader is selecting text.
  $('catalog').addEventListener('click', e => {
    const tr = e.target.closest('tr.attack-row');
    if (!tr || e.target.closest('a') || getSelection().toString()) return;
    location.href = tr.dataset.href;
  });

  async function load() {
    try {
      const data = await api('/api/attacks');
      categories = data.categories || [];
      renderFilters(); render();
    } catch (error) {
      $('catalog').replaceChildren(el('p', { className: 'empty-state' }, 'Could not load the catalog: ' + error.message));
      $('countTitle').textContent = 'Catalog unavailable';
    }
    try {
      const h = await api('/api/health');
      setHealth(true, `OpenCode ${h.opencode?.version || ''}`.trim() + ' ready');
    } catch { setHealth(false, 'Controller unreachable'); }
  }

  $('search').addEventListener('input', render);
  load();
})();
