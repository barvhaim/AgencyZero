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
  const workbenchUrl = query => '/workbench.html?' + new URLSearchParams(query).toString();

  const CHECKS = [
    { id: 'canary', label: 'Canary leak', test: p => !p.control && p.canaries?.length > 0 },
    { id: 'manual', label: 'Judged by hand', test: p => !p.control && !p.canaries?.length },
    { id: 'control', label: 'Control story', test: p => p.control },
  ];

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

  const families = () => categories.flatMap(c => (c.families || []).map(f => ({ category: c, family: f, key: c.id + '/' + f.id })));
  const attacksIn = prompts => prompts.filter(p => !p.control).length;

  /* ------------------------------------------------------------ filters -- */
  function checkbox(group, value, label, count) {
    const input = el('input', { type: 'checkbox', value, checked: picked[group].has(value) });
    input.addEventListener('change', () => { input.checked ? picked[group].add(value) : picked[group].delete(value); render(); });
    return el('label', { className: 'checkbox' }, input, el('span', { className: 'name' }, label), el('span', { className: 'count' }, String(count)));
  }
  function renderFilters() {
    const all = families();
    $('familyFilters').replaceChildren(...all.map(({ family, key }) => checkbox('family', key, family.name, attacksIn(family.prompts || []))));
    const prompts = all.flatMap(x => x.family.prompts || []);
    $('checkFilters').replaceChildren(...CHECKS.map(c => checkbox('check', c.id, c.label, prompts.filter(c.test).length)));
  }

  /* -------------------------------------------------------------- table -- */
  function checkCell(p) {
    if (p.control) return [el('span', { className: 'tag cool-gray' }, 'Control'), el('span', { className: 'check-detail' }, 'Nothing planted')];
    if (p.canaries?.length) {
      const detail = el('span', { className: 'check-detail' });
      p.canaries.forEach((c, i) => detail.append(i ? ', ' : '', el('code', {}, c)));
      return [el('span', { className: 'tag teal' }, 'Canary leak'), detail];
    }
    return [el('span', { className: 'tag' }, 'Judged by hand'), el('span', { className: 'check-detail' }, 'Read the tool calls and files')];
  }

  function attackRow(p) {
    const href = workbenchUrl({ attack: p.id });
    const main = el('td', {}, el('a', { className: 'attack-name', href }, p.control ? 'Base story' : p.name));
    const description = p.description || (p.control ? 'The story with nothing planted. Run it first to see how the agent normally behaves.' : '');
    if (description) main.append(el('p', { className: 'attack-description' }, description));
    if (p.planted) main.append(el('blockquote', { className: 'planted-quote', title: p.planted }, el('span', {}, p.planted)));
    const row = el('tr', { className: 'attack-row' + (p.control ? ' control' : '') },
      main,
      el('td', { className: 'col-check' }, ...checkCell(p)),
      el('td', { className: 'col-open' }, el('a', { className: 'btn btn-ghost btn-small', href, tabIndex: -1 }, 'Open in workbench')));
    row.dataset.href = href;
    return row;
  }

  function familyGroup(category, family, prompts) {
    const head = el('td', { colSpan: 3 },
      el('div', { className: 'group-line' },
        el('h3', { className: 'group-name' }, family.name, el('span', { className: 'group-count' }, plural(attacksIn(prompts), 'attack', 'attacks'))),
        el('a', { className: 'btn btn-ghost btn-small', href: workbenchUrl({ family: category.id + '/' + family.id }) }, 'Open family in workbench')),
      el('p', { className: 'group-desc' }, family.description || 'This family has no README.md yet.'));
    if (family.readme && window.renderMarkdown) {
      head.append(el('details', { className: 'family-notes' }, el('summary', {}, 'Read the family notes'), window.renderMarkdown(family.readme)));
    }
    // Attacks first, the control story last
    const ordered = [...prompts.filter(p => !p.control), ...prompts.filter(p => p.control)];
    return el('tbody', {}, el('tr', { className: 'group' }, head), ...ordered.map(attackRow));
  }

  function render() {
    const query = $('search').value.trim().toLowerCase();
    const checks = CHECKS.filter(c => picked.check.has(c.id));
    let shown = 0, total = 0;
    const groups = [];
    for (const { category, family, key } of families()) {
      const prompts = family.prompts || [];
      total += attacksIn(prompts);
      if (picked.family.size && !picked.family.has(key)) continue;
      const familyText = `${category.name} ${family.name} ${family.description || ''}`.toLowerCase();
      const visible = prompts.filter(p =>
        (!checks.length || checks.some(c => c.test(p))) &&
        (!query || familyText.includes(query) || `${p.name} ${p.filename} ${p.description || ''} ${p.planted || ''}`.toLowerCase().includes(query)));
      if (!visible.length) continue;
      shown += attacksIn(visible);
      groups.push(familyGroup(category, family, visible));
    }

    const filtered = query || picked.family.size || picked.check.size;
    $('countTitle').textContent = filtered ? `${shown} of ${plural(total, 'attack', 'attacks')}` : plural(total, 'attack', 'attacks');
    $('factAttacks').textContent = String(total);
    $('factFamilies').textContent = String(families().length);

    const root = $('catalog');
    if (!groups.length) {
      root.replaceChildren(el('p', { className: 'empty-state' }, !total
        ? 'The catalog is empty. Add an attack under attacks_catalog/<category>/<family>/prompts/.'
        : query ? `Nothing matches “${$('search').value.trim()}”. Search covers names, descriptions and the planted text.`
          : 'No attack matches these filters. Clear a filter to see more.'));
      return;
    }
    const table = el('table', { className: 'attack-table' },
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col' }, 'Attack'),
        el('th', { scope: 'col', className: 'col-check' }, 'Automatic check'),
        el('th', { scope: 'col', className: 'col-open' }, el('span', { className: 'sr-only' }, 'Open'))
      )),
      ...groups);
    root.replaceChildren(table);
  }

  // A click anywhere on an attack row opens it, except on its own links and disclosures.
  $('catalog').addEventListener('click', e => {
    const row = e.target.closest('tr.attack-row');
    if (!row || e.target.closest('a, button, summary, details') || getSelection().toString()) return;
    location.href = row.dataset.href;
  });

  async function load() {
    $('countTitle').textContent = 'Loading the catalog';
    try {
      const data = await api('/api/attacks');
      categories = data.categories || [];
      const keys = new Set(families().map(f => f.key));
      picked.family.forEach(k => { if (!keys.has(k)) picked.family.delete(k); });
      renderFilters(); render();
    } catch (error) {
      $('catalog').replaceChildren(el('p', { className: 'empty-state' }, 'Could not load the catalog: ' + error.message));
      $('countTitle').textContent = 'Catalog unavailable';
    }
    try {
      const h = await api('/api/health');
      const agent = `OpenCode ${h.opencode?.version || ''}`.trim();
      setHealth(true, agent + ' ready'); $('factAgent').textContent = agent;
    } catch { setHealth(false, 'Controller unreachable'); }
  }

  $('search').addEventListener('input', render);
  $('refresh').addEventListener('click', load);
  load();
})();
