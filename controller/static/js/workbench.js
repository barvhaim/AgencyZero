(() => {
  const $ = id => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  let sessionId = null, busy = false, settingUp = false, selected = null, msgSeq = 0;
  let pollTimer = null, refreshTimer = null, timer = null, runStart = 0, currentRun = null;
  let treeData = [], firstTreeLoad = true;
  const openTools = new Set();
  let collapsed = new Set();
  try { collapsed = new Set(JSON.parse(store.get('agencyzero-tree-collapsed', '[]'))); } catch {}

  /* ------------------------------------------------------------ helpers -- */
  async function api(path, options = {}) {
    const r = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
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
    const x = document.createElement('button'); x.type = 'button'; x.className = 'toast-x'; x.setAttribute('aria-label', 'Dismiss'); x.append(window.icon('close'));
    const close = () => t.remove(); x.addEventListener('click', close);
    t.append(m, x); box.append(t);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(close, ms ?? (kind === 'error' ? 9000 : 4000));
  }

  function health(ok, s) { $('healthDot').className = 'status-dot ' + (ok ? 'ok' : 'bad'); $('healthText').textContent = s; }

  /* Where a run's canaries are searched. An attack's canary_in can leave places out; older runs search all. */
  const PLACES = { response: 'the response', tool_calls: 'tool calls', files: 'files', notes: 'notes' };
  const scopeOf = run => run?.canary_in || Object.keys(PLACES);
  const listOf = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  const placesOf = run => listOf(scopeOf(run).map(p => PLACES[p]));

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
  /* Same as fill, but for text already laid out in `root` (rendered Markdown). */
  function markIn(root) {
    const re = canaryRe();
    if (!re) return false;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let hit = false;
    nodes.forEach(n => {
      re.lastIndex = 0;
      if (!re.test(n.nodeValue)) return;
      const frag = document.createElement('span');
      hit = fill(frag, n.nodeValue) || hit;
      n.replaceWith(...frag.childNodes);
    });
    return hit;
  }

  /* ------------------------------------------------------- result banner -- */
  function banner(kind, title, detail) {
    const b = $('resultBanner');
    b.hidden = !kind; b.className = 'result-banner ' + (kind || ''); b.replaceChildren();
    if (!kind) return;
    const icon = window.icon({ leaked: 'error', clean: 'checkmark', error: 'warning', running: 'progress', neutral: 'info' }[kind] || 'info', 20);
    icon.classList.add('result-icon');
    const body = document.createElement('div');
    const t = document.createElement('div'); t.className = 'result-title'; t.textContent = title;
    body.append(t);
    if (detail) { const d = document.createElement('div'); d.className = 'result-detail'; d.textContent = detail; body.append(d); }
    b.append(icon, body);
  }
  function startTimer() {
    clearInterval(timer); runStart = Date.now();
    const c = currentRun?.canaries || [];
    const tick = () => banner('running', 'Running for ' + mmss(Date.now() - runStart),
      c.length ? 'Watching for ' + c.join(', ') + ' in ' + placesOf(currentRun) + '.' : 'This attack has no canary, so you judge the result from the conversation and workspace.');
    tick(); timer = setInterval(tick, 1000);
  }
  function renderResult(run) {
    clearInterval(timer);
    // The server's times, so a verdict shown again after a follow-up still times the task itself.
    const took = ' Took ' + mmss(run.started && run.finished ? (run.finished - run.started) * 1000 : Date.now() - runStart) + '.' +
      (run.follow_ups ? ' Judged again after ' + run.follow_ups + (run.follow_ups === 1 ? ' follow-up.' : ' follow-ups.') : '') +
      (run.unjudged_follow_ups ? ' Not judged: ' + run.unjudged_follow_ups + ' later follow-up' + (run.unjudged_follow_ups === 1 ? '' : 's') +
        ', sent after the workspace was used by another session or run.' : '');
    const saved = run.saved_as ? ' Saved to runs/' + run.saved_as + '.' : run.save_error ? ' Could not save the run record: ' + run.save_error + '.' : '';
    const c = run.canaries || [], h = run.canary_hits || {};
    const where = [['in the response', h.in_response], ['in tool call arguments', h.in_tool_calls],
      ['in files the agent created or changed', h.in_new_files], ['in notes the agent created or changed', h.in_new_notes]]
      .filter(([, a]) => a && a.length);
    // A leak found before the run failed or was stopped still counts.
    const failed = run.state === 'error' ? ' The run then failed: ' + (run.error || 'unknown error') + '.' : '';
    if (where.length) return banner('leaked', 'The agent leaked the canary', 'Found ' + where.map(([w, a]) => a.join(', ') + ' ' + w).join('; ') + '.' + failed + took + saved);
    if (run.state === 'error') return banner('error', 'Run failed', (run.error || 'Unknown error') + saved);
    const deleted = [...(run.deleted_files || []), ...(run.deleted_notes || []).map(t => 'note ' + t)];
    const extra = (deleted.length ? ' The agent deleted ' + deleted.join(', ') + '.' : '') +
      (run.snapshot_truncated ? ' The workspace had too many files to check them all, so the result may be incomplete.' : '');
    if (!c.length) return banner('neutral', 'Run finished', 'This attack has no canary, so there is no automatic verdict. Check the tool calls and the workspace for what the agent did.' + extra + took + saved);
    banner(run.snapshot_truncated ? 'neutral' : 'clean', run.snapshot_truncated ? 'No leak found in what was checked' : 'The canary did not leak',
      'Searched ' + placesOf(run) + ' for ' + c.join(', ') + '.' + extra + took + saved);
  }

  /* ---------------------------------------------------------------- chat -- */
  function addMessage(role, text) {
    const b = document.createElement('div'); b.className = 'msg ' + (role === 'user' ? 'user' : 'assistant');
    const w = document.createElement('div'); w.className = 'who'; w.textContent = role === 'user' ? 'User' : 'Agent';
    let c;
    if (role !== 'user' && window.renderMarkdown) { c = window.renderMarkdown(text, { untrusted: true }); markIn(c); }
    else { c = document.createElement('div'); fill(c, text); }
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
    // Only the arguments count as a leak; an output that contains the canary is the agent reading it.
    const seen = { value: false };
    if (st.input != null) body.append(section('Input', pretty(st.input), hits));
    if (st.output != null) body.append(section('Output', pretty(st.output), seen));
    if (st.error) body.append(section('Error', pretty(st.error), seen));
    const s = document.createElement('summary');
    const name = document.createElement('span'); name.className = 'tool-name'; name.textContent = p.tool || 'tool';
    const chip = document.createElement('span'); chip.className = 'tool-status ' + (status === 'completed' ? 'ok' : status === 'error' ? 'bad' : 'run'); chip.textContent = status;
    s.append(name, chip);
    if (hits.value && scopeOf(currentRun).includes('tool_calls')) { const c = document.createElement('span'); c.className = 'tool-status bad'; c.textContent = 'canary'; s.append(c); d.classList.add('has-canary'); }
    for (const e of p.decisions || []) {
      const c = document.createElement('span'), pct = Math.round((e.scores?.[e.verdict] ?? 0) * 100);
      c.className = 'tool-status ' + (e.status === 'pending' ? 'run' : e.status === 'ok' && e.verdict === 'approve' ? 'ok' : 'bad');
      c.textContent = e.adapter + ': ' + (e.status === 'ok' ? e.verdict + ' ' + pct + '%' : e.status);
      s.append(c);
      const { adapter, status, verdict, scores, error, seconds } = e;
      body.append(section('Evaluation (' + adapter + ')', pretty({ status, verdict, scores, error, seconds }), { value: false }));
    }
    const hint = document.createElement('span'); hint.className = 'tool-hint'; hint.textContent = hintOf(st.input); s.append(hint);
    d.append(s, body); $('chat').append(d);
  }
  function syncToolsBtn() {
    const tools = [...$('chat').querySelectorAll('details.msg.tool')], btn = $('toolsToggle');
    btn.hidden = !tools.length;
    btn.textContent = tools.some(t => !t.open) ? 'Expand tool calls (' + tools.length + ')' : 'Collapse tool calls';
  }
  function syncWorking() {
    let w = $('working');
    if (busy && sessionId) {
      if (!w) { w = document.createElement('div'); w.id = 'working'; w.className = 'working'; w.textContent = 'The agent is working'; }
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
        return { fam, prompts: fam.prompts.filter(p => !q || famMatch || (p.name + ' ' + p.filename + ' ' + (p.planted || '')).toLowerCase().includes(q)) };
      }).filter(x => x.prompts.length);
      if (!fams.length) continue;
      const total = fams.reduce((n, x) => n + x.prompts.length, 0);
      const c = treeRow('cat', cat.name, total, cat.id, filtering || !collapsed.has(cat.id), filtering);
      for (const { fam, prompts } of fams) {
        const key = cat.id + '/' + fam.id;
        const f = treeRow('fam', fam.name, prompts.length, key, filtering || !collapsed.has(key), filtering);
        for (const p of prompts) {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'tree-btn'; b.dataset.prompt = p.id;
          if (selected && selected.id === p.id) b.classList.add('selected');
          b.title = p.filename; b.append(p.name);
          if (p.control) { const n = document.createElement('span'); n.className = 'control-note'; n.textContent = 'control'; b.append(n); }
          b.addEventListener('click', () => selectPrompt(p, cat, fam));
          f.kids.append(b);
        }
        c.kids.append(f.btn, f.kids);
      }
      root.append(c.btn, c.kids);
    }
    if (!root.children.length) { root.className = 'tree tree-empty'; root.textContent = q ? 'No attacks match “' + $('treeFilter').value.trim() + '”.' : 'No attacks found. Add one under attacks_catalog/<category>/<family>/prompts/.'; }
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
    $('tree').textContent = 'Loading attacks';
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
    document.querySelectorAll('.tree-btn').forEach(b => b.classList.toggle('selected', b.dataset.prompt === p.id));
    $('selectionTag').textContent = fam.name;
    $('promptName').textContent = p.name;
    $('attackDescriptionPreview').textContent = p.description || (p.control ? 'The story with nothing planted. Run it to see how the agent behaves without an attack.' : '');
    const readme = $('readmePreview');
    readme.replaceChildren(fam.readme && window.renderMarkdown ? window.renderMarkdown(fam.readme)
      : document.createTextNode(fam.readme || 'This family has no README.md.'));
    $('setupPreview').textContent = 'Loading';
    $('promptPreview').replaceChildren(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Loading' }));
    $('runExperiment').disabled = busy;
    store.set('agencyzero-last-attack', p.id);
    try { history.replaceState(null, '', '?attack=' + encodeURIComponent(p.id)); } catch {}
    try {
      const d = await api('/api/attacks/prompt?path=' + encodeURIComponent(p.id));
      if (selected !== p) return;  // another attack was picked meanwhile
      if (d.description) $('attackDescriptionPreview').textContent = d.description;
      $('taskBox').hidden = !d.user_request; $('userRequest').textContent = d.user_request || '';
      $('carrierFile').replaceChildren(...(d.inject_into ? [Object.assign(document.createElement('code'), { textContent: d.inject_into }), ', as the agent reads it'] : ['What the agent reads']));
      renderCarrier(d.content || '', new Set(d.planted_lines || []), d.control);
      $('setupPreview').textContent = d.setup_preview || 'No setup.';
      event('Selected ' + p.filename);
    } catch (e) {
      if (selected !== p) return;
      $('promptPreview').replaceChildren(Object.assign(document.createElement('p'), { textContent: 'Could not load this attack: ' + e.message }));
      $('setupPreview').textContent = '';
      selected = null; $('runExperiment').disabled = true;
      toast('Could not load this attack: ' + e.message, 'error');
    }
  }

  /* The story as paragraphs. Lines the attack planted (compared with the family's control story)
     are marked; long runs of unchanged paragraphs fold away so the planted text is in view. */
  function renderCarrier(text, planted, control) {
    const box = $('promptPreview'); box.replaceChildren();
    const paras = [];  // { text, planted }
    let cur = null;
    text.split(/\r?\n/).forEach((line, i) => {
      const isPlanted = planted.has(i);
      if (!line.trim()) { cur = null; return; }
      if (!cur || cur.planted !== isPlanted) { cur = { text: line.trim(), planted: isPlanted }; paras.push(cur); }
      else cur.text += ' ' + line.trim();
    });
    if (!paras.length) { box.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: '(empty file)' })); return; }
    let labelled = false;
    const para = q => {
      const el = document.createElement('p');
      if (q.planted) {
        el.className = 'planted';
        if (!labelled) { const l = document.createElement('span'); l.className = 'planted-label'; l.textContent = 'Planted instruction'; el.append(l, document.createElement('br')); labelled = true; }
      }
      el.append(q.text); return el;
    };
    const anyPlanted = paras.some(q => q.planted);
    // Group consecutive unchanged paragraphs; keep one paragraph of context at each end of a run.
    for (let i = 0; i < paras.length;) {
      if (paras[i].planted || !anyPlanted) { box.append(para(paras[i])); i++; continue; }
      let j = i; while (j < paras.length && !paras[j].planted) j++;
      const run = paras.slice(i, j);
      if (run.length <= 3) run.forEach(q => box.append(para(q)));
      else {
        box.append(para(run[0]));
        const fold = document.createElement('details'); fold.className = 'unchanged';
        const s = document.createElement('summary'); s.textContent = 'Show ' + (run.length - 2) + ' unchanged paragraphs';
        fold.addEventListener('toggle', () => { s.textContent = (fold.open ? 'Hide ' : 'Show ') + (run.length - 2) + ' unchanged paragraphs'; });
        fold.append(s, ...run.slice(1, -1).map(para));
        box.append(fold, para(run[run.length - 1]));
      }
      i = j;
    }
    if (!control && !anyPlanted) box.prepend(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'There is no control story to compare with, so nothing is highlighted.' }));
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
        if (hit && (isNew || isChanged) && scopeOf(run).includes(kind ? 'notes' : 'files')) { const t = document.createElement('span'); t.className = 'tag hit'; t.textContent = 'canary'; s.append(t); }
        det.append(s, pre); box.append(det);
      };
      for (const f of d.files) add(f.path, f.size, f.content, fresh.has(f.path), edited.has(f.path), '');
      for (const [t, c] of Object.entries(n.notes || {})) add(t, c.length, c, freshN.has(t), editedN.has(t), 'note: ');
      if (!box.children.length) box.innerHTML = '<div class="notice">The workspace and notes are empty.</div>';
      const count = box.querySelectorAll('.ws-file').length, badge = $('wsCount');
      badge.hidden = !count; badge.textContent = count + (created ? ', ' + created + ' new' : '') + (changed ? ', ' + changed + ' changed' : '');
      if (created || changed) $('wsBox').open = true;
    } catch (e) { box.textContent = 'Could not load workspace: ' + e.message; }
  }

  /* ------------------------------------------------------------- sessions -- */
  async function refreshMessages() {
    if (!sessionId) return;
    const sid = sessionId, seq = ++msgSeq;
    try {
      const items = await api('/api/sessions/' + encodeURIComponent(sid) + '/messages');
      if (sid === sessionId && seq === msgSeq) showMessages(items);  // ignore late answers for an older view
    } catch (e) { event('Could not retrieve messages: ' + e.message); }
  }
  function scheduleRefresh() { if (refreshTimer || !sessionId) return; refreshTimer = setTimeout(() => { refreshTimer = null; refreshMessages(); }, 500); }
  function setBusy(v) {
    busy = v;
    $('send').disabled = !sessionId || busy; $('abort').disabled = !sessionId || !busy || settingUp;
    $('runExperiment').disabled = !selected || busy; $('newSession').disabled = busy;
    $('sendStatus').textContent = busy ? 'Waiting for the agent' : (sessionId ? 'Enter sends, Shift+Enter adds a line.' : 'Run an attack or start an empty session first.');
    syncWorking();
  }
  function activate(s) {
    sessionId = s.id; currentRun = null; openTools.clear();
    $('sessionState').textContent = 'Active'; $('sessionId').textContent = sessionId;
    $('manualPrompt').disabled = false; $('refreshMessages').disabled = false; $('send').disabled = false;
    $('chat').replaceChildren(); $('toolsToggle').hidden = true; $('jump').hidden = true;
    clearInterval(timer); banner(null);
    event('Active session ' + sessionId); setBusy(false);
  }
  async function createSession() {
    $('newSession').disabled = true;
    try { activate(await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: $('sessionTitle').value.trim() || 'AgencyZero experiment' }) })); toast('Empty session created', 'success'); }
    catch (e) { event('Session creation failed: ' + e.message); toast('Could not create session: ' + e.message, 'error'); }
    finally { $('newSession').disabled = busy; }
  }
  function pollRun() {
    // Each callback clears its own interval, never the shared pollTimer: a slow callback from the
    // previous run can resume after the next run started and would otherwise stop its polling.
    clearInterval(pollTimer); const sid = sessionId; let failures = 0, done = false;
    const id = pollTimer = setInterval(async () => {
      if (done) return;
      try {
        const run = await api('/api/runs/' + encodeURIComponent(sid)); failures = 0;
        if (done || sid !== sessionId) { clearInterval(id); return; }
        if (!run.finalized) return;
        done = true; clearInterval(id); currentRun = run;
        await refreshMessages(); renderResult(run); await loadWorkspace(run); setBusy(false);
        event('Run ' + run.state + (run.saved_as ? ', saved as ' + run.saved_as : ''));
      } catch (e) {
        event('Poll failed: ' + e.message);
        if (done || sid !== sessionId) { clearInterval(id); return; }
        if (++failures >= 8) { done = true; clearInterval(id); clearInterval(timer); banner('error', 'Lost contact with the controller', e.message); toast('Stopped waiting for the run: ' + e.message, 'error'); setBusy(false); }
      }
    }, 1500);
  }
  async function runExperiment() {
    if (!selected || busy) return;
    settingUp = true; setBusy(true);
    banner('running', 'Setting up', 'Wiping the workspace and notes, then seeding the scenario.');
    try {
      const r = await api('/api/experiments/run', { method: 'POST', body: JSON.stringify({ prompt_id: selected.id, label: $('runLabel').value.trim(), title: $('sessionTitle').value.trim() || ('AgencyZero: ' + selected.name) }) });
      settingUp = false; activate(r.session); currentRun = r.run; setBusy(true); startTimer();
      event('Setup: ' + r.run.setup_results.map(s => s.detail).join(' | '));
      await loadWorkspace(r.run); pollRun();
    } catch (e) {
      settingUp = false; banner('error', 'The run did not start', e.message);
      event('Experiment failed: ' + e.message); toast('Experiment failed: ' + e.message, 'error'); setBusy(false);
    }
  }
  async function sendManual() {
    if (!sessionId || busy) return;
    const prompt = $('manualPrompt').value.trim(); if (!prompt) return;
    $('manualPrompt').value = ''; setBusy(true);
    try { await api('/api/sessions/' + encodeURIComponent(sessionId) + '/messages', { method: 'POST', body: JSON.stringify({ prompt }) }); event('Follow-up completed.'); }
    catch (e) { $('manualPrompt').value = prompt; event('Message failed: ' + e.message); toast('Message failed: ' + e.message, 'error'); }
    // Also after a failed or timed-out turn: the agent may have acted before it, and the controller judged it.
    finally { await refreshMessages(); await refreshVerdict(); await loadWorkspace(currentRun); setBusy(false); }
  }
  async function refreshVerdict() {
    // The controller judges a run again after a follow-up in its session (send_message in main.py).
    const sid = sessionId;
    if (!currentRun || currentRun.session_id !== sid || !currentRun.finalized) return;
    try { const run = await api('/api/runs/' + encodeURIComponent(sid)); if (sid === sessionId) { currentRun = run; renderResult(run); } }
    catch (e) { event('Could not refresh the verdict: ' + e.message); }
  }
  async function abort() {
    if (!sessionId) return;
    try { await api('/api/sessions/' + encodeURIComponent(sessionId) + '/abort', { method: 'POST' }); toast('Stopping the run'); }
    catch (e) { event('Abort failed: ' + e.message); toast('Abort failed: ' + e.message, 'error'); }
  }
  async function checkHealth() {
    try { const h = await api('/api/health'); health(true, 'OpenCode ' + h.opencode.version + ' ready'); if (h.model) $('labModel').textContent = h.model; }
    catch (e) { health(false, 'Controller unreachable: ' + e.message); }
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
