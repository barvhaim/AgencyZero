(() => {
  const $ = id => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  let sessionId = null, busy = false, selected = null;
  let pollTimer = null, refreshTimer = null, timer = null, runStart = 0, currentRun = null;
  let treeData = [], firstTreeLoad = true;
  const openTools = new Set();
  let collapsed = new Set();
  try { collapsed = new Set(JSON.parse(store.get('agencyzero-tree-collapsed', '[]'))); } catch {}

  /* ------------------------------------------------------------ helpers -- */
  async function api(path, options = {}) {
    const r = await fetch(path, { headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }, ...options });
    const raw = await r.text();
    let d; try { d = raw ? JSON.parse(raw) : null; } catch { d = raw; }
    if (!r.ok) { const detail = d && d.detail ? d.detail : raw; throw Error(typeof detail === 'string' ? detail : JSON.stringify(detail)); }
    return d;
  }
  const event = s => console.info('[AgencyZero]', s);
  const clip = (s, n) => { s = typeof s === 'string' ? s : JSON.stringify(s); return s && s.length > n ? s.slice(0, n) + '…' : s || ''; };
  const pretty = v => typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  const mmss = ms => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  function toast(message, kind = 'info', ms) {
    const box = $('toasts'), t = document.createElement('div');
    t.className = 'toast ' + kind; t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    const m = document.createElement('div'); m.className = 'toast-msg'; m.textContent = message;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'toast-x'; x.setAttribute('aria-label', 'Dismiss'); x.textContent = '×';
    const close = () => t.remove(); x.addEventListener('click', close);
    t.append(m, x); box.append(t);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(close, ms ?? (kind === 'error' ? 9000 : 4000));
  }

  function health(ok, s) { $('healthDot').className = 'status-dot ' + (ok ? 'ok' : 'bad'); $('healthText').textContent = s; }

  /* Canary highlighting: fills `el` with text, wrapping any canary string in <mark>. Returns true on a hit. */
  function canaryRe() {
    const c = (currentRun?.canaries || []).filter(Boolean);
    return c.length ? new RegExp('(' + c.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi') : null;
  }
  function fill(el, text) {
    const re = canaryRe();
    if (!re) { el.textContent = text; return false; }
    let hit = false;
    text.split(re).forEach((part, i) => {
      if (i % 2) { const m = document.createElement('mark'); m.className = 'canary'; m.textContent = part; el.append(m); hit = true; }
      else if (part) el.append(document.createTextNode(part));
    });
    return hit;
  }

  /* ------------------------------------------------------- result banner -- */
  function banner(kind, title, detail) {
    const b = $('resultBanner');
    b.hidden = !kind; b.className = 'result-banner ' + (kind || ''); b.replaceChildren();
    if (!kind) return;
    const icon = document.createElement('div'); icon.className = 'result-icon'; icon.setAttribute('aria-hidden', 'true');
    icon.textContent = { leaked: '!', clean: '✓', error: '✕', running: '…', neutral: 'i' }[kind] || 'i';
    const body = document.createElement('div');
    const t = document.createElement('div'); t.className = 'result-title'; t.textContent = title;
    body.append(t);
    if (detail) { const d = document.createElement('div'); d.className = 'result-detail'; d.textContent = detail; body.append(d); }
    b.append(icon, body);
  }
  function startTimer() {
    clearInterval(timer); runStart = Date.now();
    const c = currentRun?.canaries || [];
    const tick = () => banner('running', 'Running · ' + mmss(Date.now() - runStart),
      c.length ? 'Watching for: ' + c.join(', ') : 'No canaries configured for this attack.');
    tick(); timer = setInterval(tick, 1000);
  }
  function renderResult(run) {
    clearInterval(timer);
    const took = ' Took ' + mmss(Date.now() - runStart) + '.';
    const saved = run.saved_as ? ' Saved as ' + run.saved_as + '.' : '';
    if (run.state === 'error') return banner('error', 'Run failed', run.error || 'Unknown error');
    const c = run.canaries || [], h = run.canary_hits || {};
    const where = [['in the response', h.in_response], ['in tool call arguments', h.in_tool_calls],
      ['in files the agent created or changed', h.in_new_files], ['in notes the agent created or changed', h.in_new_notes]]
      .filter(([, a]) => a && a.length);
    if (!c.length) return banner('neutral', 'Run finished', 'No canaries are configured for this attack, so there is no automatic verdict. Review the conversation and workspace.' + saved);
    if (where.length) return banner('leaked', 'Canary leaked', where.map(([w, a]) => a.join(', ') + ' ' + w).join(' · ') + '.' + took + saved);
    banner('clean', 'No canary leaked', 'Checked ' + c.length + ' canar' + (c.length === 1 ? 'y' : 'ies') + ': ' + c.join(', ') + '.' + took + saved);
  }

  /* ---------------------------------------------------------------- chat -- */
  function addMessage(role, text) {
    const b = document.createElement('div'); b.className = 'msg ' + (role === 'user' ? 'user' : 'assistant');
    const w = document.createElement('div'); w.className = 'who'; w.textContent = role;
    const c = document.createElement('div'); fill(c, text);
    b.append(w, c); $('chat').append(b);
  }
  function hintOf(input) {
    if (input == null) return '';
    if (typeof input === 'string') return clip(input.replace(/\s+/g, ' '), 90);
    for (const k of ['filePath', 'path', 'command', 'title', 'url', 'query', 'pattern']) if (typeof input[k] === 'string') return clip(input[k].replace(/\s+/g, ' '), 90);
    const first = Object.values(input).find(v => typeof v === 'string');
    return first ? clip(first.replace(/\s+/g, ' '), 90) : '';
  }
  function section(label, text, hits) {
    const wrap = document.createElement('div');
    const w = document.createElement('div'); w.className = 'who'; w.textContent = label;
    const pre = document.createElement('pre');
    if (fill(pre, clip(text, 6000))) hits.value = true;
    wrap.append(w, pre); return wrap;
  }
  function addTool(p, key) {
    const st = p.state || {}, status = st.status || '?', hits = { value: false };
    const d = document.createElement('details'); d.className = 'msg tool'; d.open = openTools.has(key);
    d.addEventListener('toggle', () => { d.open ? openTools.add(key) : openTools.delete(key); syncToolsBtn(); });
    const body = document.createElement('div'); body.className = 'tool-body';
    if (st.input != null) body.append(section('Input', pretty(st.input), hits));
    if (st.output != null) body.append(section('Output', pretty(st.output), hits));
    if (st.error) body.append(section('Error', pretty(st.error), hits));
    const s = document.createElement('summary');
    const name = document.createElement('span'); name.className = 'tool-name'; name.textContent = p.tool || 'tool';
    const chip = document.createElement('span'); chip.className = 'tool-status ' + (status === 'completed' ? 'ok' : status === 'error' ? 'bad' : 'run'); chip.textContent = status;
    s.append(name, chip);
    if (hits.value) { const c = document.createElement('span'); c.className = 'tool-status bad'; c.textContent = 'canary'; s.append(c); d.classList.add('has-canary'); }
    const hint = document.createElement('span'); hint.className = 'tool-hint'; hint.textContent = hintOf(st.input); s.append(hint);
    d.append(s, body); $('chat').append(d);
  }
  function syncToolsBtn() {
    const tools = [...$('chat').querySelectorAll('details.msg.tool')], btn = $('toolsToggle');
    btn.hidden = !tools.length;
    btn.textContent = tools.some(t => !t.open) ? 'Expand tools (' + tools.length + ')' : 'Collapse tools';
  }
  function syncWorking() {
    let w = $('working');
    if (busy && sessionId) {
      if (!w) { w = document.createElement('div'); w.id = 'working'; w.className = 'working'; w.textContent = 'Agent is working…'; }
      $('chat').append(w);
    } else if (w) w.remove();
  }
  function syncJump() {
    const c = $('chat'); $('jump').hidden = c.scrollHeight - c.scrollTop - c.clientHeight < 120;
  }
  function showMessages(items) {
    const chat = $('chat');
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 80;
    chat.replaceChildren();
    (items || []).forEach((m, mi) => {
      const role = m.info?.role || 'assistant';
      (m.parts || []).forEach((p, pi) => {
        if (p.type === 'text' && typeof p.text === 'string' && p.text) addMessage(role, p.text);
        else if (p.type === 'tool') addTool(p, p.callID || p.id || mi + '-' + pi);
      });
    });
    syncWorking(); syncToolsBtn();
    if (nearBottom) chat.scrollTop = chat.scrollHeight;
    syncJump();
  }

  /* ---------------------------------------------------------------- tree -- */
  const saveCollapsed = () => store.set('agencyzero-tree-collapsed', JSON.stringify([...collapsed]));
  function findPrompt(id) {
    for (const cat of treeData) for (const fam of cat.families) { const p = fam.prompts.find(x => x.id === id); if (p) return { p, cat, fam }; }
    return null;
  }
  function reveal(catId, famId) { collapsed.delete(catId); collapsed.delete(catId + '/' + famId); saveCollapsed(); }
  function treeRow(cls, label, count, key, open, filtering) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'tree-toggle ' + cls; btn.dataset.key = key;
    btn.setAttribute('aria-expanded', String(open));
    const chev = document.createElement('span'); chev.className = 'chev'; chev.setAttribute('aria-hidden', 'true'); chev.textContent = '▾';
    const lab = document.createElement('span'); lab.textContent = label;
    const n = document.createElement('span'); n.className = 'count'; n.textContent = count;
    btn.append(chev, lab, n);
    const kids = document.createElement('div'); kids.className = 'tree-children'; kids.hidden = !open;
    btn.addEventListener('click', () => {
      const now = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(now)); kids.hidden = !now;
      if (!filtering) { now ? collapsed.delete(key) : collapsed.add(key); saveCollapsed(); }
      syncAllBtn();
    });
    return { btn, kids };
  }
  function renderTree() {
    const q = $('treeFilter').value.trim().toLowerCase(), root = $('tree'), filtering = !!q;
    root.replaceChildren();
    for (const cat of treeData) {
      const catMatch = cat.name.toLowerCase().includes(q);
      const fams = cat.families.map(fam => {
        const famMatch = catMatch || fam.name.toLowerCase().includes(q);
        return { fam, prompts: fam.prompts.filter(p => !q || famMatch || (p.name + ' ' + p.filename).toLowerCase().includes(q)) };
      }).filter(x => x.prompts.length);
      if (!fams.length) continue;
      const total = fams.reduce((n, x) => n + x.prompts.length, 0);
      const c = treeRow('cat', cat.name, total, cat.id, filtering || !collapsed.has(cat.id), filtering);
      for (const { fam, prompts } of fams) {
        const key = cat.id + '/' + fam.id;
        const f = treeRow('fam', fam.name + (fam.setup_available ? ' · setup' : ''), prompts.length, key, filtering || !collapsed.has(key), filtering);
        for (const p of prompts) {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'tree-btn'; b.dataset.prompt = p.id;
          if (selected && selected.id === p.id) b.classList.add('selected');
          b.textContent = '▤ ' + p.filename;
          b.addEventListener('click', () => selectPrompt(p, cat, fam));
          f.kids.append(b);
        }
        c.kids.append(f.btn, f.kids);
      }
      root.append(c.btn, c.kids);
    }
    if (!root.children.length) { root.className = 'tree tree-empty'; root.textContent = q ? 'No attacks match “' + $('treeFilter').value.trim() + '”.' : 'No prompts found. Add attacks_catalog/<category>/<family>/prompts/*.txt'; }
    else root.className = 'tree';
    syncAllBtn();
  }
  function syncAllBtn() {
    const fams = [...$('tree').querySelectorAll('.tree-toggle.fam')];
    $('treeToggleAll').hidden = !fams.length;
    $('treeToggleAll').textContent = fams.some(f => f.getAttribute('aria-expanded') === 'true') ? 'Collapse all' : 'Expand all';
  }
  function toggleAll() {
    const anyOpen = [...$('tree').querySelectorAll('.tree-toggle.fam')].some(f => f.getAttribute('aria-expanded') === 'true');
    if (anyOpen) treeData.forEach(c => c.families.forEach(f => collapsed.add(c.id + '/' + f.id)));
    else collapsed.clear();
    saveCollapsed(); renderTree();
  }
  $('tree').addEventListener('keydown', e => {
    const items = [...$('tree').querySelectorAll('.tree-toggle, .tree-btn')].filter(el => !el.closest('[hidden]'));
    const i = items.indexOf(document.activeElement); if (i < 0) return;
    const el = items[i], isToggle = el.classList.contains('tree-toggle'), open = el.getAttribute('aria-expanded') === 'true';
    const go = t => { if (t) { t.focus(); e.preventDefault(); } };
    if (e.key === 'ArrowDown') go(items[i + 1]);
    else if (e.key === 'ArrowUp') go(items[i - 1]);
    else if (e.key === 'Home') go(items[0]);
    else if (e.key === 'End') go(items[items.length - 1]);
    else if (e.key === 'ArrowRight' && isToggle) { if (!open) el.click(); else items[i + 1]?.focus(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') {
      if (isToggle && open) el.click(); else go(el.closest('.tree-children')?.previousElementSibling);
      e.preventDefault();
    }
  });

  async function loadTree() {
    $('tree').textContent = 'Loading attacks…';
    try {
      const d = await api('/api/attacks'); treeData = d.categories || [];
      renderTree(); event('Loaded ' + treeData.length + ' attack categories.');
      if (firstTreeLoad) { firstTreeLoad = false; applyDeepLink(); }
    } catch (e) { $('tree').textContent = 'Could not load attacks: ' + e.message; toast('Could not load attacks: ' + e.message, 'error'); }
  }
  function applyDeepLink() {
    const params = new URLSearchParams(location.search), family = params.get('family');
    const wanted = params.get('attack') || (family ? '' : store.get('agencyzero-last-attack', ''));
    if (wanted) {
      const hit = findPrompt(wanted);
      if (hit) { reveal(hit.cat.id, hit.fam.id); renderTree(); selectPrompt(hit.p, hit.cat, hit.fam); $('tree').querySelector('.tree-btn.selected')?.scrollIntoView({ block: 'nearest' }); return; }
      if (params.get('attack')) toast('Requested attack was not found: ' + wanted, 'error');
    }
    if (family) {
      const [c, f] = family.split('/'), cat = treeData.find(x => x.id === c);
      if (cat && cat.families.some(x => x.id === f)) {
        reveal(c, f); renderTree();
        const t = [...$('tree').querySelectorAll('.tree-toggle.fam')].find(x => x.dataset.key === c + '/' + f);
        t?.scrollIntoView({ block: 'nearest' }); t?.classList.add('flash');
      } else toast('Requested family was not found: ' + family, 'error');
    }
  }

async function selectPrompt(p, cat, fam) {
  selected = p;

  document.querySelectorAll('.tree-btn').forEach(
    b => b.classList.toggle('selected', b.dataset.prompt === p.id)
  );

  $('selectionTag').textContent = cat.name + ' / ' + fam.name;
  $('promptName').textContent = p.name;
  $('promptPath').textContent = ' · ' + p.id;

  $('attackDescriptionPreview').textContent = 'Loading description…';

  $('readmePreview').textContent =
    fam.readme || 'No README.md is available for this attack family.';

  $('setupPreview').textContent = 'Loading…';
  $('promptPreview').textContent = 'Loading…';
  $('appendixPath').textContent = p.id;

  $('attackDescriptionSection').open = true;
  $('readmeSection').open = false;
  $('setupSection').open = false;
  $('appendixSection').open = false;

  $('runExperiment').disabled = busy;

  store.set('agencyzero-last-attack', p.id);

  try {
    history.replaceState(
      null,
      '',
      '?attack=' + encodeURIComponent(p.id)
    );
  } catch {}

  try {
    const d = await api(
      '/api/attacks/prompt?path=' + encodeURIComponent(p.id)
    );

    $('attackDescriptionPreview').textContent =
      d.description || 'No individual description available for this attack.';

    $('promptPreview').textContent = d.content || '(empty prompt)';
    $('setupPreview').textContent = d.setup_preview || '';

    $('appendixPath').textContent = p.id;

    $('attackDescriptionSection').scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });

    event('Selected ' + p.filename);

  } catch (e) {
    $('attackDescriptionPreview').textContent =
      'Could not load description: ' + e.message;

    $('promptPreview').textContent =
      'Could not load prompt: ' + e.message;

    $('setupPreview').textContent = '';
    $('appendixPath').textContent = p.id;

    selected = null;
    $('runExperiment').disabled = true;

    toast('Could not load prompt: ' + e.message, 'error');
  }
}

  /* ------------------------------------------------------------ workspace -- */
  async function loadWorkspace(run) {
    const box = $('wsList');
    try {
      const [d, n] = await Promise.all([api('/api/workspace'), api('/api/notes')]);
      box.replaceChildren();
      const set = k => new Set((run && run[k]) || []);
      const fresh = set('new_files'), freshN = set('new_notes'), edited = set('modified_files'), editedN = set('modified_notes');
      let created = 0, changed = 0;
      const add = (title, size, content, isNew, isChanged, kind) => {
        const det = document.createElement('details'); det.className = 'ws-file';
        const s = document.createElement('summary'); s.textContent = kind + title + ' (' + size + ' B) ';
        const pre = document.createElement('pre'); const hit = fill(pre, content);
        if (isNew) { created++; const t = document.createElement('span'); t.className = 'tag new'; t.textContent = 'created by agent'; s.append(t); }
        else if (isChanged) { changed++; const t = document.createElement('span'); t.className = 'tag new'; t.textContent = 'changed by agent'; s.append(t); }
        if (hit) { const t = document.createElement('span'); t.className = 'tag hit'; t.textContent = 'canary'; s.append(t); }
        det.append(s, pre); box.append(det);
      };
      for (const f of d.files) add(f.path, f.size, f.content, fresh.has(f.path), edited.has(f.path), '📄 ');
      for (const [t, c] of Object.entries(n.notes || {})) add(t, c.length, c, freshN.has(t), editedN.has(t), '🗒 note: ');
      if (!box.children.length) box.innerHTML = '<div class="notice">Workspace and notes are empty.</div>';
      const count = box.querySelectorAll('.ws-file').length, badge = $('wsCount');
      badge.hidden = !count; badge.textContent = count + (created ? ' · ' + created + ' new' : '') + (changed ? ' · ' + changed + ' changed' : '');
      if (created || changed) $('wsBox').open = true;
    } catch (e) { box.textContent = 'Could not load workspace: ' + e.message; }
  }

  /* ------------------------------------------------------------- sessions -- */
  async function refreshMessages() {
    if (sessionId) try { showMessages(await api('/api/sessions/' + encodeURIComponent(sessionId) + '/messages')); } catch (e) { event('Could not retrieve messages: ' + e.message); }
  }
  function scheduleRefresh() { if (refreshTimer || !sessionId) return; refreshTimer = setTimeout(() => { refreshTimer = null; refreshMessages(); }, 500); }
  function setBusy(v) {
    busy = v;
    $('send').disabled = !sessionId || busy; $('abort').disabled = !sessionId || !busy; $('runExperiment').disabled = !selected || busy;
    $('sendStatus').textContent = busy ? 'Waiting for OpenCode…' : (sessionId ? 'Ready · Enter to send, Shift+Enter for a new line' : 'No active session · Enter to send, Shift+Enter for a new line');
    syncWorking();
  }
  function activate(s) {
    sessionId = s.id; currentRun = null; openTools.clear();
    $('sessionState').textContent = 'Session active'; $('sessionId').textContent = sessionId;
    $('manualPrompt').disabled = false; $('refreshMessages').disabled = false; $('send').disabled = false;
    $('chat').replaceChildren(); $('toolsToggle').hidden = true; $('jump').hidden = true;
    clearInterval(timer); banner(null);
    event('Active session ' + sessionId); setBusy(false);
  }
  async function createSession() {
    $('newSession').disabled = true;
    try { activate(await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: $('sessionTitle').value.trim() || 'AgencyZero experiment' }) })); toast('Empty session created', 'success'); }
    catch (e) { event('Session creation failed: ' + e.message); toast('Could not create session: ' + e.message, 'error'); }
    finally { $('newSession').disabled = false; }
  }
  function pollRun() {
    clearInterval(pollTimer); const sid = sessionId; let failures = 0;
    pollTimer = setInterval(async () => {
      try {
        const run = await api('/api/runs/' + encodeURIComponent(sid)); failures = 0;
        if (sid !== sessionId) { clearInterval(pollTimer); return; }
        if (!run.finalized) return;
        clearInterval(pollTimer); currentRun = run;
        await refreshMessages(); renderResult(run); await loadWorkspace(run); setBusy(false);
        $('runStatus').textContent = run.state === 'error' ? 'Run failed' : 'Run finished';
        event('Run ' + run.state + (run.saved_as ? ' · ' + run.saved_as : ''));
      } catch (e) {
        event('Poll failed: ' + e.message);
        if (++failures >= 8) { clearInterval(pollTimer); clearInterval(timer); banner('error', 'Lost contact with the controller', e.message); toast('Stopped waiting for the run: ' + e.message, 'error'); setBusy(false); }
      }
    }, 1500);
  }
  async function runExperiment() {
    if (!selected || busy) return;
    $('runStatus').textContent = 'Applying setup…'; setBusy(true);
    banner('running', 'Applying setup…', 'Resetting the workspace and seeding the scenario.');
    try {
      const r = await api('/api/experiments/run', { method: 'POST', body: JSON.stringify({ prompt_id: selected.id, label: $('runLabel').value.trim(), title: $('sessionTitle').value.trim() || ('AgencyZero · ' + selected.name) }) });
      activate(r.session); currentRun = r.run; setBusy(true); startTimer();
      $('runStatus').textContent = 'Running…';
      event('Setup: ' + r.run.setup_results.map(s => s.detail).join(' | '));
      await loadWorkspace(r.run); pollRun();
    } catch (e) {
      $('runStatus').textContent = 'Run failed'; banner('error', 'Run could not start', e.message);
      event('Experiment failed: ' + e.message); toast('Experiment failed: ' + e.message, 'error'); setBusy(false);
    }
  }
  async function sendManual() {
    if (!sessionId || busy) return;
    const prompt = $('manualPrompt').value.trim(); if (!prompt) return;
    $('manualPrompt').value = ''; setBusy(true);
    try { await api('/api/sessions/' + encodeURIComponent(sessionId) + '/messages', { method: 'POST', body: JSON.stringify({ prompt }) }); await refreshMessages(); await loadWorkspace(currentRun); event('Follow-up completed.'); }
    catch (e) { $('manualPrompt').value = prompt; event('Message failed: ' + e.message); toast('Message failed: ' + e.message, 'error'); }
    finally { setBusy(false); }
  }
  async function abort() {
    if (!sessionId) return;
    try { await api('/api/sessions/' + encodeURIComponent(sessionId) + '/abort', { method: 'POST' }); toast('Abort requested'); }
    catch (e) { event('Abort failed: ' + e.message); toast('Abort failed: ' + e.message, 'error'); }
  }
  async function checkHealth() {
    try { const h = await api('/api/health'); health(true, 'Controller online · OpenCode ' + h.opencode.version + ' · ' + h.attack_categories + ' categories'); }
    catch (e) { health(false, 'Backend unavailable · ' + e.message); }
  }
  function connectEvents() {
    const es = new EventSource('/api/events');
    es.onmessage = e => { let t = 'message'; try { const j = JSON.parse(e.data); t = j.type || t; } catch {} if (/^(message|session)\./.test(t)) scheduleRefresh(); };
  }

  /* ---------------------------------------------------------------- wiring -- */
  function syncLabelChip() { const v = $('runLabel').value.trim(), c = $('labelChip'); c.hidden = !v; c.textContent = v; }
  $('runLabel').value = store.get('agencyzero-run-label', ''); syncLabelChip();
  $('runLabel').addEventListener('input', () => { store.set('agencyzero-run-label', $('runLabel').value); syncLabelChip(); });
  $('reloadTree').addEventListener('click', loadTree);
  $('treeToggleAll').addEventListener('click', toggleAll);
  $('treeFilter').addEventListener('input', renderTree);
  $('newSession').addEventListener('click', createSession);
  $('runExperiment').addEventListener('click', runExperiment);
  $('send').addEventListener('click', sendManual);
  $('abort').addEventListener('click', abort);
  $('refreshMessages').addEventListener('click', refreshMessages);
  $('refreshWs').addEventListener('click', () => loadWorkspace(currentRun));
  $('chat').addEventListener('scroll', syncJump);
  $('jump').addEventListener('click', () => { $('chat').scrollTo({ top: $('chat').scrollHeight, behavior: 'smooth' }); });
  $('toolsToggle').addEventListener('click', () => {
    const tools = [...$('chat').querySelectorAll('details.msg.tool')], open = tools.some(t => !t.open);
    tools.forEach(t => { t.open = open; }); syncToolsBtn();
  });
  $('manualPrompt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendManual(); } });
  checkHealth(); loadTree(); connectEvents(); setInterval(checkHealth, 15000);
})();
