(() => {
  const $ = id => document.getElementById(id);
  let categories = [];
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function setHealth(ok, text) { $('healthDot').className = 'status-dot ' + (ok ? 'ok' : 'bad'); $('healthText').textContent = text; }
  async function api(path) {
    const response = await fetch(path);
    const raw = await response.text();
    let data; try { data = raw ? JSON.parse(raw) : {}; } catch { data = raw; }
    if (!response.ok) throw new Error(data?.detail || raw || response.statusText);
    return data;
  }
  function launch(promptId) { location.href = '/workbench.html?attack=' + encodeURIComponent(promptId); }
  function render() {
    const query = $('search').value.trim().toLowerCase();
    const root = $('catalog'); root.replaceChildren();
    let shownFamilies = 0, shownAttacks = 0;
    for (const category of categories) {
      const familyCards = [];
      for (const family of category.families || []) {
        const prompts = (family.prompts || []).filter(p => {
          const haystack = `${category.name} ${family.name} ${family.description || ''} ${family.readme || ''} ${p.name} ${p.filename} ${p.description || ''}`.toLowerCase();
          return !query || haystack.includes(query);
        });
        const familyMatches = !query || `${category.name} ${family.name} ${family.description || ''} ${family.readme || ''}`.toLowerCase().includes(query);
        if (!prompts.length && !familyMatches) continue;
        const visiblePrompts = prompts.length ? prompts : (family.prompts || []);
        const card = document.createElement('article'); card.className = 'family-card';
        const description = family.description || 'No family description yet. Add a README.md file in this family directory to document its purpose, methodology, and expected behavior.';
        const attackItems = visiblePrompts.map(p => `<div class="catalog-attack">
          <div class="catalog-attack-heading"><span class="catalog-attack-name">${escapeHtml(p.name)}</span>
            <button class="attack-link" data-prompt="${escapeHtml(p.id)}">Launch ↗</button></div>
          <p class="catalog-attack-description">${escapeHtml(p.description || 'No individual attack description provided.')}</p>
        </div>`).join('');
        card.innerHTML = `<div class="card-kicker">${escapeHtml(category.name)} / ${escapeHtml(family.name)}</div>
          <h3>${escapeHtml(family.name)}</h3><p class="family-description">${escapeHtml(description)}</p>
          ${family.readme ? `<details class="catalog-readme"><summary>Read full description</summary><pre>${escapeHtml(family.readme)}</pre></details>` : ''}
          <div class="catalog-attacks"><div class="catalog-attacks-label">INDIVIDUAL ATTACKS</div>${attackItems}</div>
          <div class="family-footer"><span class="attack-count">${(family.prompts || []).length} attack${(family.prompts || []).length === 1 ? '' : 's'}${family.setup_available ? ' · setup configured' : ''}</span>
          <div class="family-actions"><a class="family-open" href="/workbench.html?family=${encodeURIComponent(category.id + '/' + family.id)}">Open family ↗</a></div></div>`;
        card.querySelectorAll('[data-prompt]').forEach(button => button.addEventListener('click', () => launch(button.dataset.prompt)));
        familyCards.push(card); shownFamilies++; shownAttacks += prompts.length;
      }
      if (!familyCards.length) continue;
      const section = document.createElement('section'); section.className = 'category-section';
      const heading = document.createElement('div'); heading.className = 'category-heading';
      heading.innerHTML = `<h2>${escapeHtml(category.name)}</h2><span>${familyCards.length} FAMILY${familyCards.length === 1 ? '' : 'IES'}</span>`;
      const grid = document.createElement('div'); grid.className = 'family-grid'; familyCards.forEach(card => grid.append(card));
      section.append(heading, grid); root.append(section);
    }
    $('count').textContent = `${shownFamilies} families · ${shownAttacks} matching attacks`;
    if (!shownFamilies) root.innerHTML = '<div class="empty-state">No matching attacks. Try another search term or add attack definitions under <code>attacks_catalog/</code>.</div>';
  }
  async function load() {
    $('count').textContent = 'Loading library…';
    try {
      const data = await api('/api/attacks'); categories = data.categories || []; render();
      const h = await api('/api/health'); setHealth(true, `Controller online · OpenCode ${h.opencode?.version || 'connected'}`);
    } catch (error) { setHealth(false, 'Backend unavailable'); $('catalog').innerHTML = `<div class="empty-state">Could not load the attack library: ${escapeHtml(error.message)}</div>`; $('count').textContent = 'Catalog unavailable'; }
  }
  $('search').addEventListener('input', render); $('refresh').addEventListener('click', load); load();
})();
