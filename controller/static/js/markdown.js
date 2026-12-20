/* Small Markdown renderer. Builds DOM nodes with text only, so README content can never inject HTML.
   Pass { untrusted: true } for agent output: links then show their URL as plain text, and HTML comments stay visible. */
window.renderMarkdown = (source, opts = {}) => {
  const el = (tag, text) => { const n = document.createElement(tag); if (text != null) n.textContent = text; return n; };
  const inline = (node, text) => {
    const re = /`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      node.append(text.slice(last, m.index)); last = re.lastIndex;
      if (m[1]) node.append(el('code', m[1]));
      else if (m[2] || m[3]) { const n = el(m[2] ? 'strong' : 'em'); n.textContent = m[2] || m[3]; node.append(n); }
      else if (opts.untrusted) { node.append(m[4] + ' '); node.append(el('code', m[5])); }
      else if (/^https?:/i.test(m[5])) { const a = el('a', m[4]); a.href = m[5]; a.target = '_blank'; a.rel = 'noopener noreferrer'; node.append(a); }
      else node.append(m[4]);
    }
    node.append(text.slice(last)); return node;
  };
  const root = el('div'); root.className = 'md';
  const lines = String(source || '').replace(opts.untrusted ? /$^/ : /<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)/, special = /^\s*(```|#{1,6}\s|>|\|)/;
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  for (let i = 0; i < lines.length;) {
    const line = lines[i]; let m;
    if (!line.trim()) i++;
    else if (/^\s*```/.test(line)) {
      const code = []; for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      i++; root.append(el('pre', code.join('\n')));
    } else if ((m = line.match(/^(#{1,6})\s+(.*)/))) { root.append(inline(el('h' + Math.min(m[1].length + 1, 6)), m[2])); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { root.append(el('hr')); i++; }
    else if (/^\s*\|/.test(line)) {
      const table = el('table'); let head = true;
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        if (/^[\s|:-]+$/.test(lines[i])) continue;
        const tr = el('tr'); cells(lines[i]).forEach(c => tr.append(inline(el(head ? 'th' : 'td'), c))); table.append(tr); head = false;
      }
      root.append(table);
    } else if (item.test(line)) {
      const list = el(/^\s*\d/.test(line) ? 'ol' : 'ul'); let li;
      for (; i < lines.length; i++) {
        if ((m = lines[i].match(item))) { li = inline(el('li'), m[3]); li.style.marginLeft = m[1].length * 8 + 'px'; list.append(li); }
        else if (li && /^\s+\S/.test(lines[i]) && !special.test(lines[i])) inline(li, ' ' + lines[i].trim());
        else break;
      }
      root.append(list);
    } else if (/^\s*>/.test(line)) {
      const q = []; for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s*>\s?/, ''));
      root.append(inline(el('blockquote'), q.join(' ')));
    } else {
      const p = [line.trim()]; for (i++; i < lines.length && lines[i].trim() && !special.test(lines[i]) && !item.test(lines[i]); i++) p.push(lines[i].trim());
      root.append(inline(el('p'), p.join(' ')));
    }
  }
  return root;
};
