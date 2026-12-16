/* VibePress visual page editor (adapted from the owner's page-editor handoff). Loaded by Admin > Pages; no third-party code. */
const PageEditor = (() => {
  const $ = (h) => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstChild; };

  function mount(root, opts) {
    const pages = opts.pages.map(p => ({ ...p, draft: null, dirty: false }));
    let cur = null, mode = 'visual', saved = null, doc = null, srcEdited = false;

    const el = $(`<div class="pe">
      <div class="pe-top">
        <div class="pe-title"></div>
        <div class="seg device" role="group" aria-label="Preview width">
          <button data-w="100%" aria-pressed="true">Desktop</button><button data-w="768px" aria-pressed="false">Tablet</button><button data-w="390px" aria-pressed="false">Phone</button>
        </div>
        <div class="seg" role="group" aria-label="Editor mode">
          <button data-m="visual" aria-pressed="true">Visual</button><button data-m="source" aria-pressed="false">HTML</button>
        </div>
        <button class="btn" data-act="panel" aria-pressed="true">Design panel</button>
        <button class="btn primary" data-act="save" disabled>Save page</button>
      </div>
      <div class="pe-side"><h2>Pages</h2><div class="list"></div></div>
      <div class="pe-tools">
        <div class="grp"><button class="tb" data-c="undo" title="Undo (Ctrl+Z)">Undo</button><button class="tb" data-c="redo" title="Redo">Redo</button></div>
        <div class="grp"><select class="tb" data-act="block" aria-label="Text style">
          <option value="P">Paragraph</option><option value="H1">Heading 1</option><option value="H2">Heading 2</option><option value="H3">Heading 3</option><option value="BLOCKQUOTE">Quote</option><option value="PRE">Code block</option></select></div>
        <div class="grp">
          <button class="tb" data-c="bold" title="Bold (Ctrl+B)"><b>B</b></button>
          <button class="tb" data-c="italic" title="Italic (Ctrl+I)"><i>I</i></button>
          <button class="tb" data-c="underline" title="Underline (Ctrl+U)"><u>U</u></button>
          <button class="tb" data-c="strikeThrough" title="Strikethrough"><s>S</s></button></div>
        <div class="grp">
          <label class="clrl">Text <input class="tb clr" type="color" data-color="foreColor" value="#18212b" aria-label="Text color" title="Text color"></label>
          <label class="clrl">Highlight <input class="tb clr" type="color" data-color="hiliteColor" value="#fff59d" aria-label="Highlight color" title="Highlight color"></label>
          <button class="tb" data-c="hiliteColor" data-v="transparent" title="Remove highlight">No highlight</button></div>
        <div class="grp">
          <select class="tb" data-fx="font" aria-label="Font"><option value="">Font</option><option>Georgia</option><option>Palatino</option><option>Trebuchet MS</option><option>Verdana</option><option>Courier New</option><option>Impact</option></select>
          <select class="tb" data-fx="size" aria-label="Font size"><option value="">Size</option><option>12px</option><option>14px</option><option>16px</option><option>18px</option><option>24px</option><option>32px</option><option>48px</option><option>64px</option></select>
          <select class="tb" data-fx="fx" aria-label="Type effect"><option value="">Effects</option><option value="shadow">Drop shadow</option><option value="glow">Glow</option><option value="outline">Outline</option><option value="gradient">Gradient text</option><option value="retro">Retro 3D</option><option value="marker">Marker highlight</option><option value="wavy">Wavy underline</option><option value="caps">Small caps</option><option value="wide">Wide spaced</option><option value="none">Remove effect</option></select></div>
        <div class="grp">
          <button class="tb" data-c="justifyLeft" title="Align left">Left</button>
          <button class="tb" data-c="justifyCenter" title="Center">Center</button>
          <button class="tb" data-c="justifyRight" title="Align right">Right</button></div>
        <div class="grp">
          <button class="tb" data-c="insertUnorderedList" title="Bulleted list">Bullets</button>
          <button class="tb" data-c="insertOrderedList" title="Numbered list">Numbers</button>
          <button class="tb" data-c="outdent" title="Outdent">&larr;</button>
          <button class="tb" data-c="indent" title="Indent">&rarr;</button></div>
        <div class="grp">
          <button class="tb" data-act="link">Link</button>
          <button class="tb" data-act="unlink">Unlink</button>
          <button class="tb" data-act="image">Image</button>
          <button class="tb" data-act="table">Table</button>
          <button class="tb" data-c="insertHorizontalRule">Divider</button>
          <button class="tb" data-c="removeFormat" title="Clear formatting">Clear</button></div>
      </div>
      <div class="pe-main" data-mode="visual">
        <iframe class="pe-frame" title="Page canvas" sandbox="allow-same-origin"></iframe>
        <textarea class="pe-src" spellcheck="false" aria-label="Page HTML"></textarea>
        <div class="pe-status" role="status"></div>
      </div>
    </div>`);
    root.appendChild(el);
    if (opts.side) { const sd = el.querySelector('.pe-side'); sd.textContent = ''; sd.appendChild(opts.side); }
    const q = (s) => el.querySelector(s);
    const frame = q('.pe-frame'), src = q('.pe-src'), status = q('.pe-status'), saveBtn = q('[data-act=save]');
    const tools = q('.pe-tools'), main = q('.pe-main');

    function toast(msg) { status.textContent = msg; status.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => status.classList.remove('on'), 1800); }

    function serialize() {
      if (!doc) return cur.html;
      const c = doc.documentElement.cloneNode(true);
      c.querySelectorAll('[data-pe]').forEach(n => n.remove());
      const b = c.querySelector('body'); b.removeAttribute('contenteditable'); b.removeAttribute('spellcheck');
      return '<!DOCTYPE html>\n' + c.outerHTML;
    }
    const current = () => mode === 'source' ? src.value : serialize();

    function renderList() {
      const l = q('.list'); if (l) l.innerHTML = '';
      if (l) pages.forEach(p => {
        const b = document.createElement('button');
        b.setAttribute('aria-current', p === cur);
        b.innerHTML = `<span></span><span class="path"></span>`;
        b.children[0].textContent = p.title; b.children[1].textContent = p.path || '';
        if (p.dirty) { const d = document.createElement('i'); d.className = 'dot'; d.title = 'Unsaved changes'; b.insertBefore(d, b.children[1]); }
        b.onclick = () => open(p);
        l.appendChild(b);
      });
      q('.pe-title').innerHTML = '';
      const t = q('.pe-title'); t.textContent = cur ? cur.title : '';
      if (cur && cur.path) { const s = document.createElement('small'); s.textContent = cur.path; t.appendChild(s); }
      saveBtn.disabled = !(cur && cur.dirty);
    }

    function setDirty(v) { if (cur.dirty !== v) { cur.dirty = v; renderList(); } }

    function open(p) {
      if (cur && cur !== p) { collectExt(); cur.draft = current(); }
      cur = p; saved = null; srcEdited = false;
      loadInto(p.draft ?? p.html);
      renderList();
    }
    function loadInto(html) {
      doc = null; frame.srcdoc = html; src.value = html;
    }

    frame.addEventListener('load', () => {
      doc = frame.contentDocument; if (!doc || !doc.body) return;
      const st = doc.createElement('style'); st.setAttribute('data-pe', '');
      st.textContent = 'body{outline:none;min-height:100vh}img{cursor:pointer}img:hover{outline:2px dashed #0b6e6e}table td,table th{min-width:40px}a{cursor:text}';
      doc.head.appendChild(st);
      doc.body.contentEditable = 'true'; doc.body.spellcheck = true;
      doc.execCommand('styleWithCSS', false, false);
      doc.execCommand('defaultParagraphSeparator', false, 'p');
      doc.addEventListener('input', () => setDirty(true));
      doc.addEventListener('selectionchange', () => { const s = doc.getSelection(); if (s.rangeCount) saved = s.getRangeAt(0); syncTools(); });
      doc.addEventListener('click', (e) => { const a = e.target.closest('a'); if (a) e.preventDefault(); }, true);
      doc.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); } });
      doc.addEventListener('paste', (e) => { e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData('text/plain'); doc.execCommand('insertText', false, t); });
      syncTools();
    });
    src.addEventListener('input', () => { srcEdited = true; setDirty(true); });
    src.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); const s = src.selectionStart; src.setRangeText('  ', s, src.selectionEnd, 'end'); }
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); save(); }
    });

    function syncTools() {
      if (!doc) return;
      trackTarget();
      tools.querySelectorAll('[data-c]').forEach(b => {
        const c = b.dataset.c; if (!/^(bold|italic|underline|strikeThrough|justify|insert(Un)?orderedList)/.test(c)) return;
        let on = false; try { on = doc.queryCommandState(c); } catch (e) {}
        b.setAttribute('aria-pressed', on);
      });
      let v = ''; try { v = doc.queryCommandValue('formatBlock').toUpperCase().replace(/[<>]/g, ''); } catch (e) {}
      const sel = q('[data-act=block]'); sel.value = [...sel.options].some(o => o.value === v) ? v : 'P';
    }

    function run(cmd, val) {
      if (mode !== 'visual' || !doc) return;
      frame.contentWindow.focus(); restore();
      const css = cmd === 'foreColor' || cmd === 'hiliteColor';
      if (css) doc.execCommand('styleWithCSS', false, true);
      doc.execCommand(cmd, false, val);
      if (css) doc.execCommand('styleWithCSS', false, false);
      setDirty(true); syncTools();
    }
    function restore() { if (!saved) return; const s = doc.getSelection(); s.removeAllRanges(); s.addRange(saved); }

    // ---- dialog helper
    function ask(title, fields, ok) {
      const d = $(`<dialog><h3></h3><form method="dialog"></form></dialog>`);
      d.querySelector('h3').textContent = title;
      const f = d.querySelector('form');
      fields.forEach(x => {
        if (x.type === 'checkbox') { f.insertAdjacentHTML('beforeend', `<label class="chk"><input type="checkbox" name="${x.name}"> ${x.label}</label>`); return; }
        f.insertAdjacentHTML('beforeend', `<label for="f-${x.name}">${x.label}</label><input id="f-${x.name}" name="${x.name}" type="${x.type || 'text'}" value="${(x.value || '').replace(/"/g, '&quot;')}" ${x.accept ? 'accept="' + x.accept + '"' : ''}>`);
      });
      f.insertAdjacentHTML('beforeend', `<div class="row"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Apply</button></div>`);
      document.body.appendChild(d); d.showModal();
      d.addEventListener('close', () => { if (d.returnValue === 'ok') ok(Object.fromEntries([...f.elements].filter(e => e.name).map(e => [e.name, e.type === 'checkbox' ? e.checked : e.type === 'file' ? e.files[0] : e.value]))); d.remove(); });
      d.querySelector('input').focus();
    }

    const actions = {
      block() { run('formatBlock', q('[data-act=block]').value); },
      link() {
        if (mode !== 'visual') return;
        const s = doc.getSelection(); const a = s.anchorNode && (s.anchorNode.parentElement || s.anchorNode).closest('a');
        ask('Link', [{ name: 'url', label: 'Web address', type: 'url', value: a ? a.getAttribute('href') : 'https://' }, { name: 'blank', label: 'Open in a new tab', type: 'checkbox' }], v => {
          run('createLink', v.url);
          if (v.blank) { const s2 = doc.getSelection(); const l = s2.anchorNode && (s2.anchorNode.parentElement || s2.anchorNode).closest('a'); if (l) { l.target = '_blank'; l.rel = 'noopener'; } }
        });
      },
      unlink() { run('unlink'); },
      image() {
        if (mode !== 'visual') return;
        ask('Insert image', [{ name: 'url', label: 'Image address', type: 'url' }, { name: 'file', label: 'Or upload a file', type: 'file', accept: 'image/*' }, { name: 'alt', label: 'Description (for screen readers)' }], async v => {
          let url = v.url;
          if (v.file) url = opts.onUpload ? await opts.onUpload(v.file) : await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(v.file); });
          if (!url) return;
          run('insertHTML', `<img src="${url.replace(/"/g, '&quot;')}" alt="${(v.alt || '').replace(/"/g, '&quot;')}" style="max-width:100%;height:auto">`);
        });
      },
      table() {
        if (mode !== 'visual') return;
        ask('Insert table', [{ name: 'r', label: 'Rows', value: '3' }, { name: 'c', label: 'Columns', value: '3' }], v => {
          const r = Math.min(+v.r || 2, 30), c = Math.min(+v.c || 2, 12);
          let h = '<table style="border-collapse:collapse;width:100%"><tbody>';
          for (let i = 0; i < r; i++) { h += '<tr>'; for (let j = 0; j < c; j++) h += `<${i ? 'td' : 'th'} style="border:1px solid #bbb;padding:6px 8px">${i ? '&nbsp;' : 'Heading'}</${i ? 'td' : 'th'}>`; h += '</tr>'; }
          run('insertHTML', h + '</tbody></table><p><br></p>');
        });
      },
      async save() { await save(); }
    };

    async function save() {
      if (!cur) return;
      collectExt();
      const html = current();
      saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
      try {
        cur.html = html; cur.draft = null;
        if (opts.onSave) { const r = await opts.onSave({ id: cur.id, title: cur.title, path: cur.path, html }); if (r && typeof r === 'object') { if (r.id) cur.id = r.id; if (r.path) cur.path = r.path; if (r.title) cur.title = r.title; } }
        for (const [h, e] of Object.entries(cur.ext || {})) if (e.text !== e.orig) { await opts.saveCss(h, e.text); e.orig = e.text; }
        cur.dirty = false; toast('Page saved');
      } catch (err) { cur.dirty = true; toast('Could not save: ' + (err.message || 'unknown error')); }
      saveBtn.textContent = 'Save page'; renderList();
    }

    function setMode(m) {
      if (m === mode) return;
      if (m === 'source') { src.value = serialize(); }
      else if (srcEdited) { doc = null; frame.srcdoc = src.value; srcEdited = false; }
      mode = m; main.dataset.mode = m;
      el.querySelectorAll('[data-m]').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
      tools.querySelectorAll('.tb').forEach(b => b.disabled = m === 'source');
    }

    // ---- design panel: element styles, type effects, menu designer, stylesheet editor
    const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const panel = $(`<aside class="pe-panel" aria-label="Design panel">
      <div class="seg tabs"><button data-t="el" aria-pressed="true">Element</button><button data-t="menu" aria-pressed="false">Menu</button><button data-t="css" aria-pressed="false">Stylesheet</button></div>
      <section data-p="el"></section><section data-p="menu" hidden></section><section data-p="css" hidden></section></aside>`);
    el.appendChild(panel); el.classList.add('panel-open');
    const pq = s => panel.querySelector(s), elBox = pq('[data-p=el]'), menuBox = pq('[data-p=menu]'), cssBox = pq('[data-p=css]');
    let target = null, menuEl = null, sheet = null, bp = 'all';
    const BLOCK = /^(P|H[1-6]|LI|DIV|BLOCKQUOTE|TD|TH|PRE)$/;

    function trackTarget() {
      const s = doc.getSelection(); if (!s || !s.anchorNode) return;
      const n = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement;
      if (n && n !== doc.documentElement && n !== target) { target = n; renderEl(); }
    }
    frame.addEventListener('load', () => {
      if (!doc || !doc.body) return; target = null; menuEl = null;
      doc.addEventListener('click', e => { target = e.target; renderEl(); });
      Object.keys(cur.ext || {}).forEach(applyExt);
      renderEl(); renderCss();
    });
    function applyCss(css) {
      if (mode !== 'visual' || !doc) return;
      frame.contentWindow.focus(); restore();
      const s = doc.getSelection();
      if (s.rangeCount && !s.isCollapsed) {
        const r = s.getRangeAt(0), sp = doc.createElement('span');
        sp.style.cssText = css; sp.appendChild(r.extractContents()); r.insertNode(sp); s.selectAllChildren(sp);
      } else if (target) {
        const b = target.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,div,a,span') || target; b.style.cssText += ';' + css;
      }
      setDirty(true); renderEl();
    }
    const FX = {
      shadow: 'text-shadow:2px 2px 4px rgba(0,0,0,.35)',
      glow: 'text-shadow:0 0 6px currentColor,0 0 16px currentColor',
      outline: '-webkit-text-stroke:1px currentColor;-webkit-text-fill-color:transparent',
      gradient: 'background:linear-gradient(90deg,#0b6e6e,#2f5bea,#c2410c);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent',
      retro: 'text-shadow:3px 3px 0 #f4b400,6px 6px 0 #0b6e6e',
      marker: 'background:linear-gradient(transparent 55%,#fde68a 55%)',
      wavy: 'text-decoration:underline wavy #c2410c;text-underline-offset:4px',
      caps: 'font-variant:small-caps;letter-spacing:.06em',
      wide: 'letter-spacing:.2em;text-transform:uppercase'
    };
    const FXP = ['text-shadow', '-webkit-text-stroke', '-webkit-text-fill-color', 'background', '-webkit-background-clip', 'background-clip', 'text-decoration', 'text-underline-offset', 'font-variant', 'letter-spacing', 'text-transform'];
    function clearFx() {
      let n = target;
      while (n && n !== doc.body) {
        FXP.forEach(p => n.style.removeProperty(p)); if (!n.getAttribute('style')) n.removeAttribute('style');
        if (BLOCK.test(n.tagName)) break; n = n.parentElement;
      }
      setDirty(true); renderEl();
    }
    tools.addEventListener('change', e => {
      const s = e.target.closest('[data-fx]'); if (!s || !s.value) return;
      const k = s.dataset.fx, v = s.value; s.value = '';
      if (k === 'font') applyCss('font-family:' + v); else if (k === 'size') applyCss('font-size:' + v);
      else if (v === 'none') clearFx(); else applyCss(FX[v]);
    });

    // Element inspector
    const ALIGN = ['left', 'center', 'right', 'justify'], FONTS = ['Georgia', 'Palatino', 'Trebuchet MS', 'Verdana', 'Courier New', 'Impact', 'system-ui'];
    const FIELDS = [['Font', 'fontFamily', 'sel', FONTS], ['Size', 'fontSize'], ['Weight', 'fontWeight', 'sel', ['300', '400', '500', '600', '700', '800']], ['Line height', 'lineHeight'], ['Letter spacing', 'letterSpacing'], ['Case', 'textTransform', 'sel', ['none', 'uppercase', 'lowercase', 'capitalize']], ['Align', 'textAlign', 'sel', ALIGN], ['Text color', 'color', 'color'], ['Background', 'backgroundColor', 'color'], ['Padding', 'padding'], ['Margin', 'margin'], ['Border', 'border'], ['Corner radius', 'borderRadius'], ['Width', 'width'], ['Shadow', 'boxShadow']];
    const hex = c => { const m = c && c.match(/[\d.]+/g); if (!m || (m.length > 3 && +m[3] === 0)) return '#ffffff'; return '#' + m.slice(0, 3).map(x => Math.round(+x).toString(16).padStart(2, '0')).join(''); };

    const kebab = p => p.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
    // Responsive overrides live in <style id="pe-responsive"> as @media (max-width) rules keyed by data-r
    function readResp() {
      const s = doc.getElementById('pe-responsive'), m = {}; if (!s) return m;
      const re = /@media \(max-width:(\d+)px\)\{((?:\[data-r="[^"]+"\]\{[^}]*\})*)\}/g, re2 = /\[data-r="([^"]+)"\]\{([^}]*)\}/g; let a, b;
      while ((a = re.exec(s.textContent))) {
        m[a[1]] = {}; re2.lastIndex = 0;
        while ((b = re2.exec(a[2]))) { const o = m[a[1]][b[1]] = {}; b[2].split(';').filter(Boolean).forEach(d => { const i = d.indexOf(':'); o[d.slice(0, i).trim()] = d.slice(i + 1).replace(/\s*!important\s*$/, '').trim(); }); }
      }
      return m;
    }
    function setProp(prop, val) {
      if (bp === 'all') { target.style[prop] = val; return; }
      if (!target.dataset.r) target.dataset.r = 'r' + Date.now().toString(36).slice(-5);
      let s = doc.getElementById('pe-responsive');
      if (!s) { s = doc.createElement('style'); s.id = 'pe-responsive'; doc.head.appendChild(s); }
      const m = readResp(), id = target.dataset.r; m[bp] = m[bp] || {}; const o = m[bp][id] = m[bp][id] || {};
      if (val) o[kebab(prop)] = val; else delete o[kebab(prop)];
      s.textContent = Object.keys(m).sort((x, y) => y - x).map(k => `@media (max-width:${k}px){` + Object.entries(m[k]).map(([i, d]) => `[data-r="${i}"]{` + Object.entries(d).map(([p, v]) => `${p}:${v} !important`).join(';') + '}').join('') + '}').join('\n');
    }
    function renderEl() {
      const nv = target && target.closest && target.closest('nav[data-menu]');
      if (nv && nv !== menuEl) { try { menu = Object.assign({ hover: '#3fb3ae', hbg: '#26323f', stack: 'yes', bp: '720' }, JSON.parse(nv.dataset.menu)); menuEl = nv; renderMenu(); } catch (e) {} }
      else if (!nv && menuEl) { menuEl = null; renderMenu(); }
      if (!target || !doc) { elBox.innerHTML = '<p class="hint">Click any text, image or block on the page to style it.</p>'; return; }
      const cs = doc.defaultView.getComputedStyle(target), st = {};
      const ov = bp === 'all' ? null : (readResp()[bp] || {})[target.dataset.r] || {};
      FIELDS.forEach(f => st[f[1]] = ov ? ov[kebab(f[1])] || '' : target.style[f[1]]);
      elBox.innerHTML = `<div class="sel">&lt;${target.tagName.toLowerCase()}&gt;</div><label>Apply to<select data-bp><option value="all">All screens</option><option value="900">Tablet (up to 900px)</option><option value="600">Phone (up to 600px)</option></select></label><label>CSS class<input data-cls value="${esc(target.className)}" placeholder="e.g. hero"></label>` +
        FIELDS.map(([l, p, t, o]) => `<label>${l}` + (t === 'sel' ? `<select data-prop="${p}"><option value="">inherit</option>${o.map(x => `<option>${esc(x)}</option>`).join('')}</select>`
          : t === 'color' ? `<span><input type="color" data-prop="${p}" value="${hex(cs[p])}"> <button class="btn" data-x="${p}" title="Remove">&times;</button></span>`
          : `<input data-prop="${p}" value="${esc(st[p])}" placeholder="${esc(cs[p])}">`) + '</label>').join('') +
        '<button class="btn" data-reset>Clear inline styles</button>';
      elBox.querySelectorAll('select[data-prop]').forEach(s => s.value = st[s.dataset.prop] || '');
      elBox.querySelector('[data-bp]').value = bp;
    }
    elBox.addEventListener('change', e => {
      const i = e.target; if (!target) return;
      if (i.hasAttribute('data-bp')) {
        bp = i.value; const w = el.querySelector('[data-w="' + ({ all: '100%', 900: '768px', 600: '390px' })[bp] + '"]'); if (w) w.click(); renderEl(); return;
      }
      if (i.dataset.prop) setProp(i.dataset.prop, i.value);
      else if (i.hasAttribute('data-cls')) { target.className = i.value.trim(); if (!target.className) target.removeAttribute('class'); }
      else return; setDirty(true);
    });
    elBox.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b || !target) return;
      if (b.dataset.x) setProp(b.dataset.x, ''); else if (b.hasAttribute('data-reset')) target.removeAttribute('style'); else return;
      setDirty(true); renderEl();
    });

    // Menu designer
    let menu = { items: [{ t: 'Home', u: '/' }, { t: 'About', u: '/about' }, { t: 'Contact', u: '/contact' }], layout: 'row', align: 'flex-start', bg: '#18212b', color: '#ffffff', gap: '22', pad: '14', font: '15', radius: '0', hover: '#3fb3ae', hbg: '#26323f', stack: 'yes', bp: '720' };
    function menuHtml(m) {
      m.id = m.id || 'm' + Date.now().toString(36).slice(-5);
      const c = '.' + m.id, col = m.layout === 'col', link = i => `<a href="${esc(i.u)}">${esc(i.t)}</a>`;
      let body = '';
      for (let k = 0; k < m.items.length; k++) {
        const it = m.items[k]; if (it.l) continue; let kids = '';
        for (let j = k + 1; j < m.items.length && m.items[j].l; j++) kids += link(m.items[j]);
        body += kids ? `<div class="d">${link(it)}<div class="dd">${kids}</div></div>` : link(it);
      }
      const css = `${c}{display:flex;flex-direction:${col ? 'column' : 'row'};gap:${m.gap}px;padding:${m.pad}px 20px;background:${m.bg};justify-content:${m.align};align-items:${col ? 'stretch' : 'center'};border-radius:${m.radius}px}` +
        `${c} a{color:${m.color};text-decoration:none;font-size:${m.font}px;font-weight:500;padding:4px 8px;border-radius:4px;display:block}${c} a:hover{color:${m.hover};background:${m.hbg}}` +
        `${c} .d{position:relative}${c} .dd{display:none;flex-direction:column;position:${col ? 'static' : 'absolute'};top:100%;left:0;min-width:170px;background:${m.bg};padding:6px;border-radius:6px;z-index:20}${c} .d:hover .dd{display:flex}` +
        (m.stack === 'yes' ? `@media(max-width:${m.bp}px){${c}{flex-direction:column;align-items:stretch}${c} .dd{position:static;display:flex;padding:0 0 0 14px}}` : '');
      return `<nav class="${m.id}" data-menu="${esc(JSON.stringify(m))}"><style>${css}</style>${body}</nav>`;
    }
    function renderMenu() {
      menuBox.innerHTML = `<p class="hint">${menuEl ? 'Editing the selected menu.' : 'Build a menu, then insert it at the cursor. Click a menu on the page to edit it later.'}</p>` +
        menu.items.map((it, n) => `<div class="mi"><input data-f="t" data-n="${n}" value="${esc(it.t)}" aria-label="Label" placeholder="Label"><input data-f="u" data-n="${n}" value="${esc(it.u)}" aria-label="Link" placeholder="/link"><button class="btn" data-a="lvl" data-n="${n}" aria-pressed="${!!it.l}" title="Show as a dropdown item under the item above" aria-label="Toggle dropdown item">&rarr;</button><button class="btn" data-a="up" data-n="${n}" aria-label="Move up">&uarr;</button><button class="btn" data-a="dn" data-n="${n}" aria-label="Move down">&darr;</button><button class="btn" data-a="del" data-n="${n}" aria-label="Remove">&times;</button></div>`).join('') +
        `<button class="btn" data-a="add">Add item</button>
        <label>Layout<select data-k="layout"><option value="row">Horizontal</option><option value="col">Vertical</option></select></label>
        <label>Align<select data-k="align"><option value="flex-start">Left</option><option value="center">Center</option><option value="flex-end">Right</option><option value="space-between">Spread</option></select></label>
        <label>Background<input type="color" data-k="bg"></label><label>Link color<input type="color" data-k="color"></label>
        <label>Gap (px)<input data-k="gap"></label><label>Padding (px)<input data-k="pad"></label><label>Font size (px)<input data-k="font"></label><label>Corner radius (px)<input data-k="radius"></label>
        <label>Hover color<input type="color" data-k="hover"></label><label>Hover background<input type="color" data-k="hbg"></label>
        <label>Stack on mobile<select data-k="stack"><option value="yes">Yes</option><option value="no">No</option></select></label><label>Mobile breakpoint (px)<input data-k="bp"></label>
        <button class="btn primary" data-a="ins">${menuEl ? 'Update menu' : 'Insert menu'}</button>${menuEl ? '<button class="btn" data-a="new">New menu</button>' : ''}`;
      menuBox.querySelectorAll('[data-k]').forEach(i => i.value = menu[i.dataset.k]);
    }
    menuBox.addEventListener('input', e => {
      const i = e.target;
      if (i.dataset.k) menu[i.dataset.k] = i.value; else if (i.dataset.f) menu.items[+i.dataset.n][i.dataset.f] = i.value;
    });
    menuBox.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return; const a = b.dataset.a, n = +b.dataset.n, it = menu.items;
      if (a === 'add') it.push({ t: 'New link', u: '/' });
      else if (a === 'del') it.splice(n, 1);
      else if (a === 'up' && n > 0) [it[n - 1], it[n]] = [it[n], it[n - 1]];
      else if (a === 'dn' && n < it.length - 1) [it[n + 1], it[n]] = [it[n], it[n + 1]];
      else if (a === 'lvl' && n > 0) it[n].l = it[n].l ? 0 : 1;
      else if (a === 'new') { menuEl = null; menu.id = ''; }
      else if (a === 'ins') {
        if (!menuEl) menu.id = '';
        const h = menuHtml(menu);
        if (menuEl) { const t = $(h); menuEl.replaceWith(t); menuEl = t; setDirty(true); } else run('insertHTML', h + '<p><br></p>');
      }
      renderMenu();
    });

    // Stylesheet editor
    const sheets = () => [...doc.querySelectorAll('style:not([data-pe])')].filter(s => !s.closest('nav[data-menu]'));
    // Linked .css files: edited through a live <style data-pe="ext"> override (stripped on save), written back via opts.saveCss
    const extOf = () => (cur.ext = cur.ext || {});
    const extNode = h => [...doc.querySelectorAll('style[data-pe=ext]')].find(s => s.dataset.href === h) || null;
    const linkHrefs = () => opts.loadCss && opts.saveCss ? [...doc.querySelectorAll('link[rel~=stylesheet][href]')].map(l => l.getAttribute('href')) : [];
    const entries = () => [...sheets().map(n => ({ n })), ...linkHrefs().map(href => ({ href, n: extNode(href) }))];
    function applyExt(href) {
      const e = extOf()[href], l = [...doc.querySelectorAll('link[rel~=stylesheet]')].find(x => x.getAttribute('href') === href);
      if (!e || !l) return null;
      let st = extNode(href);
      if (!st) { st = doc.createElement('style'); st.setAttribute('data-pe', 'ext'); st.dataset.href = href; l.after(st); }
      st.textContent = e.text; if (l.sheet) l.sheet.disabled = true; return st;
    }
    function collectExt() {
      if (!doc || !cur) return;
      doc.querySelectorAll('style[data-pe=ext]').forEach(n => { const e = extOf()[n.dataset.href]; if (e) e.text = n.textContent; });
    }
    async function loadExt(href) {
      cssBox.innerHTML = '<p class="hint">Loading ' + esc(href) + '…</p>';
      try {
        if (!extOf()[href]) { const text = await opts.loadCss(href); extOf()[href] = { orig: text, text }; }
        sheet = applyExt(href); renderCss();
      } catch (err) { cssBox.innerHTML = '<p class="hint">Could not load ' + esc(href) + '.</p>'; toast('Could not load ' + href); }
    }
    function renderCss() {
      if (!doc) { cssBox.innerHTML = ''; return; }
      const list = entries();
      if (!list.some(x => x.n && x.n === sheet)) sheet = (list.find(x => x.n) || {}).n || null;
      if (!sheet && list[0] && list[0].href) { loadExt(list[0].href); return; }
      cssBox.innerHTML = (sheet ? `<label>Sheet<select data-s>${list.map((x, i) => `<option value="${i}" ${x.n === sheet ? 'selected' : ''}>${x.href ? 'File: ' + esc(x.href) : x.n.id ? '#' + esc(x.n.id) : 'Stylesheet ' + (i + 1)}</option>`).join('')}</select></label><textarea class="code" spellcheck="false" aria-label="Stylesheet CSS"></textarea>` : '<p class="hint">This page has no embedded stylesheet yet.</p>') +
        `<button class="btn" data-a="new">New stylesheet</button>${sheet ? '<button class="btn" data-a="fmt">Tidy</button>' : ''}<p class="hint">Changes apply live. ${opts.loadCss && opts.saveCss ? 'Linked .css files are written back when you save the page.' : 'Linked .css files need the loadCss and saveCss hooks to be editable.'}</p>`;
      if (sheet) cssBox.querySelector('textarea').value = sheet.textContent;
    }
    cssBox.addEventListener('input', e => { if (e.target.matches('textarea') && sheet) { sheet.textContent = e.target.value; setDirty(true); } });
    cssBox.addEventListener('change', e => { if (e.target.matches('[data-s]')) { const x = entries()[+e.target.value]; if (x.n) { sheet = x.n; renderCss(); } else loadExt(x.href); } });
    cssBox.addEventListener('click', e => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 'new') { sheet = doc.createElement('style'); sheet.id = 'custom-' + Date.now().toString(36).slice(-4); sheet.textContent = '/* your styles */\n'; doc.head.appendChild(sheet); setDirty(true); }
      else if (b.dataset.a === 'fmt' && sheet) { sheet.textContent = sheet.textContent.replace(/\s+/g, ' ').replace(/\s*{\s*/g, ' {\n  ').replace(/;\s*(?!})/g, ';\n  ').replace(/\s*}\s*/g, '\n}\n\n').trim() + '\n'; setDirty(true); }
      renderCss();
    });

    panel.querySelector('.tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-t]'); if (!b) return;
      panel.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-pressed', x === b));
      panel.querySelectorAll('section').forEach(s => s.hidden = s.dataset.p !== b.dataset.t);
      ({ el: renderEl, menu: renderMenu, css: renderCss })[b.dataset.t]();
    });
    const pbtn = q('[data-act=panel]');
    pbtn.onclick = () => pbtn.setAttribute('aria-pressed', el.classList.toggle('panel-open'));
    renderMenu();

    // ---- wiring
    tools.addEventListener('mousedown', e => { if (!e.target.closest('select,input')) e.preventDefault(); });
    tools.addEventListener('change', e => { const i = e.target.closest('[data-color]'); if (i) run(i.dataset.color, i.value); });
    tools.addEventListener('click', e => {
      const b = e.target.closest('[data-c],[data-act]'); if (!b || b.tagName === 'SELECT') return;
      if (b.dataset.c) run(b.dataset.c, b.dataset.v); else actions[b.dataset.act]();
    });
    q('[data-act=block]').addEventListener('change', actions.block);
    saveBtn.onclick = save;
    el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => setMode(b.dataset.m));
    el.querySelectorAll('[data-w]').forEach(b => b.onclick = () => {
      el.querySelectorAll('[data-w]').forEach(x => x.setAttribute('aria-pressed', x === b));
      frame.style.width = b.dataset.w;
    });
    window.addEventListener('beforeunload', e => { if (pages.some(p => p.dirty)) { e.preventDefault(); e.returnValue = ''; } });

    open(pages[0]);
    return { save, getHTML: current, loadHTML: h => { if (!cur) return; loadInto(h); setDirty(true); }, open: id => open(pages.find(p => p.id === id)), el,
      insertText: t => {                                                    // puts text at the cursor, in the visual view or in the HTML source view
        if (mode === 'visual') { run('insertText', t); return true; }
        if (!src) return false; const s = typeof src.selectionStart === 'number' ? src.selectionStart : src.value.length, e2 = typeof src.selectionEnd === 'number' ? src.selectionEnd : s;
        src.value = src.value.slice(0, s) + t + src.value.slice(e2); src.focus(); src.setSelectionRange(s + t.length, s + t.length); src.dispatchEvent(new Event('input', { bubbles: true })); setDirty(true); return true;
      },
      markDirty: () => { if (cur) setDirty(true); },
      isDirty: () => pages.some(p => p.dirty),
      setMeta: m => { if (!cur) return; if (m.title != null) cur.title = m.title; if (m.path != null) cur.path = m.path; renderList(); } };
  }
  return { mount };
})();

window.PageEditor = PageEditor;
