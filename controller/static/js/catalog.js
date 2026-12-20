(() => {
  const $ = id => document.getElementById(id);
  let categories = [];

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(c => c != null && c !== false));
    return node;
  };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const workbenchUrl = query => '/workbench.html?' + new URLSearchParams(query).toString();

  function setHealth(ok, text) { $('healthDot').className = 'status-dot ' + (ok ? 'ok' : 'bad'); $('healthText').textContent = text; }
  async function api(path) {
    const response = await fetch(path);
    const raw = await response.text();
    let data; try { data = raw ? JSON.parse(raw) : {}; } catch { data = raw; }
    if (!response.ok) throw new Error(data?.detail || raw || response.statusText);
    return data;
  }

  function attackRow(p) {
    const row = el('li', { className: 'attack-row' + (p.control ? ' control' : '') },
      el('h4', {}, p.control ? p.name + ' (control)' : p.name),
      el('a', { className: 'btn btn-small', href: workbenchUrl({ attack: p.id }) }, 'Open in workbench'));
    const description = p.description || (p.control ? 'The story with nothing planted. Run it first to see normal behavior.' : '');
    if (description) row.append(el('p', { className: 'attack-description' }, description));
    if (p.planted) row.append(el('blockquote', { className: 'planted-quote', title: p.planted }, el('span', {}, p.planted)));
    if (p.canaries?.length) {
      const checks = el('p', { className: 'attack-checks' }, 'Automatic check: leaks of ');
      p.canaries.forEach((c, i) => checks.append(i ? ', ' : '', el('code', {}, c)));
      row.append(checks);
    }
    return row;
  }

  function familyBlock(category, family, prompts) {
    const info = el('div', { className: 'family-info' },
      el('h3', {}, family.name),
      family.description ? el('p', { className: 'family-description' }, family.description)
        : el('p', { className: 'family-description' }, 'No README.md in this family yet.'));
    if (family.readme && window.renderMarkdown) {
      info.append(el('details', { className: 'family-readme' }, el('summary', {}, 'Read the full notes'), window.renderMarkdown(family.readme)));
    }
    info.append(el('div', { className: 'family-actions' },
      el('a', { className: 'btn btn-small', href: workbenchUrl({ family: category.id + '/' + family.id }) }, 'Open family in workbench')));
    // Attacks first, the control story last
    const ordered = [...prompts.filter(p => !p.control), ...prompts.filter(p => p.control)];
    return el('article', { className: 'family' }, info, el('ul', { className: 'attack-list' }, ...ordered.map(attackRow)));
  }

  function render() {
    const query = $('search').value.trim().toLowerCase();
    const root = $('catalog'); root.replaceChildren();
    let shownFamilies = 0, shownAttacks = 0;
    for (const category of categories) {
      const blocks = [];
      let categoryAttacks = 0;
      for (const family of category.families || []) {
        const familyText = `${category.name} ${family.name} ${family.description || ''} ${family.readme || ''}`.toLowerCase();
        const familyMatches = !query || familyText.includes(query);
        const prompts = (family.prompts || []).filter(p => familyMatches ||
          `${p.name} ${p.filename} ${p.description || ''} ${p.planted || ''}`.toLowerCase().includes(query));
        if (!prompts.length) continue;
        blocks.push(familyBlock(category, family, prompts));
        shownFamilies++;
        const attacks = prompts.filter(p => !p.control).length;
        shownAttacks += attacks; categoryAttacks += attacks;
      }
      if (!blocks.length) continue;
      root.append(el('section', { className: 'category' },
        el('div', { className: 'category-head' }, el('h2', {}, category.name),
          el('span', {}, `${plural(categoryAttacks, 'attack', 'attacks')} in ${plural(blocks.length, 'family', 'families')}`)),
        ...blocks));
    }
    $('count').textContent = query ? plural(shownAttacks, 'attack matches', 'attacks match') : '';
    if (!shownFamilies) {
      root.append(el('p', { className: 'empty-state' }, query
        ? `Nothing matches “${$('search').value.trim()}”. Search covers names, descriptions and the planted text.`
        : 'The catalog is empty. Add an attack under attacks_catalog/<category>/<family>/prompts/.'));
    }
  }

  async function load() {
    $('count').textContent = 'Loading the catalog';
    try {
      const data = await api('/api/attacks'); categories = data.categories || []; render();
    } catch (error) {
      $('catalog').replaceChildren(el('p', { className: 'empty-state' }, 'Could not load the catalog: ' + error.message));
      $('count').textContent = '';
    }
    try { const h = await api('/api/health'); setHealth(true, `OpenCode ${h.opencode?.version || ''} ready`.replace('  ', ' ')); }
    catch (error) { setHealth(false, 'Controller unreachable'); }
  }

  $('search').addEventListener('input', render);
  $('refresh').addEventListener('click', load);
  load();
})();
