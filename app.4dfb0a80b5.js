'use strict';
(function () {
  const VERSION = '1.0.0';
  const PASS = 0.88, EXAM_N = 50, EXAM_PASS = 44, EXAM_SECS = 30 * 60;
  const LS_STATE = 'theoryB.state.v1', LS_SESSION = 'theoryB.session.v1';

  // ------------------------------------------------------------------ utils
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);
  const fmt = s => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/\n/g, '<br>');
  const strip = s => String(s).replace(/\*/g, '');
  const shuffle = arr => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pct = x => Math.round(x * 100) + '%';
  const fmtDate = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtClock = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  const clone = v => Array.isArray(v) ? v.slice() : v;
  const r3 = x => Math.round(x * 1000) / 1000;
  const KEYS = 'ABCDEF';
  function toast(msg, ms = 2400) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms);
  }
  function parseNum(v) {
    const s = String(v == null ? '' : v).trim().replace(/\s/g, '').replace(',', '.').replace(/[^0-9.\-]/g, '');
    if (!s || s === '.' || s === '-') return null;
    const n = Number(s); return Number.isFinite(n) ? n : null;
  }

  // ------------------------------------------------------------------ progress state
  const defState = () => ({ v: 1, steps: {}, tests: {}, revsum: {}, qstats: {}, mistakes: {}, cards: {}, exams: [],
    settings: { examEarly: false }, lastPage: null, lastExport: null, created: Date.now() });
  let ST = loadState();
  function loadState() {
    try { const s = JSON.parse(localStorage.getItem(LS_STATE)); if (s && s.v === 1) return Object.assign(defState(), s); } catch (e) { }
    return defState();
  }
  function save() {
    try { localStorage.setItem(LS_STATE, JSON.stringify(ST)); }
    catch (e) { toast('⚠ Could not save your progress (storage full?)'); }
  }
  const stepsOf = sid => ST.steps[sid] || (ST.steps[sid] = { words: 0, facts: 0, parts: {} });
  const sectionDone = sid => !!(ST.tests[sid] && ST.tests[sid].best >= PASS);
  const reviewDone = rid => !!(ST.tests['R' + rid] && ST.tests['R' + rid].best >= PASS);
  function sectionProgress(sec) {
    const s = stepsOf(sec.id); let n = 0, d = 0;
    n++; if (s.words) d++;
    sec.parts.forEach(p => { n++; if (s.parts[p.id]) d++; });
    n++; if (s.facts) d++;
    n++; if (sectionDone(sec.id)) d++;
    return d / n;
  }
  const reviewProgress = rv => ((ST.revsum[rv.id] ? 1 : 0) + (reviewDone(rv.id) ? 1 : 0)) / 2;
  const doneCount = () => DATA.sections.filter(s => sectionDone(s.id)).length;
  const reviewsDone = () => DATA.plan.filter(p => reviewDone(p.id)).length;
  const examUnlocked = () => (doneCount() >= DATA.total && reviewsDone() >= DATA.plan.length) || ST.settings.examEarly;
  const rangeTxt = secs => `Sections ${secs[0]}–${secs[secs.length - 1]}`;

  let SESSION = null;
  try { SESSION = JSON.parse(localStorage.getItem(LS_SESSION)); } catch (e) { SESSION = null; }
  function saveSession() { try { if (SESSION) localStorage.setItem(LS_SESSION, JSON.stringify(SESSION)); else localStorage.removeItem(LS_SESSION); } catch (e) { } }

  // ------------------------------------------------------------------ crypto & data
  let META = null, KEY = null, DATA = null;
  const Q = {}, CHK = {}, SEC = {}, REV = {}, CARDIMG = {};
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function getMeta() {
    if (!META) { const r = await fetch('meta.json', { cache: 'no-cache' }); if (!r.ok) throw new Error('meta'); META = await r.json(); }
    return META;
  }
  async function deriveKey(pw) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(META.salt), iterations: META.iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }
  const decrypt = buf => crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(buf, 0, 12) }, KEY, new Uint8Array(buf, 12));
  async function unlock(pw) {
    await getMeta();
    const key = await deriveKey(pw);
    const r = await fetch(META.data);
    if (!r.ok) throw new Error('offline');
    const buf = await r.arrayBuffer();
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(buf, 0, 12) }, key, new Uint8Array(buf, 12)); }
    catch (e) { throw new Error('wrong'); }
    KEY = key;
    const txt = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    DATA = JSON.parse(txt);
    DATA.questions.forEach(q => { Q[q.id] = q; });
    DATA.checks.forEach(q => { CHK[q.id] = q; });
    DATA.sections.forEach(s => { SEC[s.id] = s; });
    DATA.reviews.forEach(r => { REV[r.id] = r; });
    DATA.cards.forEach(c => { if (c.img) CARDIMG[c.img] = c; });
  }

  // encrypted image packs → blob URLs
  const packs = new Map();
  function getPack(f) {
    let p = packs.get(f);
    if (!p) {
      p = fetch(f).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); });
      p.catch(() => packs.delete(f));
      packs.set(f, p);
      if (packs.size > 3) packs.delete(packs.keys().next().value);
    }
    return p;
  }
  const urls = new Map(), pageLRU = [];
  function imageURL(kind, id) {
    const key = kind + ':' + id;
    if (urls.has(key)) return urls.get(key);
    const ent = kind === 'p' ? DATA.pages[id] : DATA.imgs[id];
    if (!ent) return Promise.reject(new Error('missing ' + key));
    const pr = getPack(ent.f)
      .then(buf => decrypt(buf.slice(ent.o, ent.o + ent.l)))
      .then(pt => URL.createObjectURL(new Blob([pt], { type: 'image/webp' })));
    pr.catch(() => urls.delete(key));
    urls.set(key, pr);
    if (kind === 'p') {
      pageLRU.push(key);
      while (pageLRU.length > 12) {
        const old = pageLRU.shift(), op = urls.get(old); urls.delete(old);
        if (op) op.then(u => setTimeout(() => URL.revokeObjectURL(u), 8000)).catch(() => { });
      }
    }
    return pr;
  }
  function hydrate(root) {
    $$('img[data-img]', root).forEach(img => {
      if (img.dataset.done) return; img.dataset.done = '1';
      imageURL('i', img.dataset.img).then(u => { img.src = u; }).catch(() => { img.alt = '⚠ picture could not be loaded'; });
    });
  }
  function imgTag(id, zoom = true, cls = '') {
    const m = DATA.imgs[id] || { w: 600, h: 400 };
    return `<img data-img="${esc(id)}" width="${m.w}" height="${m.h}" alt="" ${zoom ? 'data-zoom' : ''} class="${cls}" draggable="false">`;
  }
  const bookChip = p => `<span class="pref">📖 Book p. ${p}</span>`;   // page reference for the paper book

  // ------------------------------------------------------------------ pinch / pan / double-tap zoom
  function makeZoomer(box, img, opts = {}) {
    let s = 1, tx = 0, ty = 0, bw = 0, bh = 0, bx = 0, by = 0, g = null, lastTap = 0, ltx = 0, lty = 0;
    const pts = new Map();
    function layout() {
      const cw = box.clientWidth, ch = box.clientHeight;
      const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1;
      const r = Math.min(cw / iw, ch / ih);
      bw = iw * r; bh = ih * r; bx = (cw - bw) / 2; by = (ch - bh) / 2;
      Object.assign(img.style, { width: bw + 'px', height: bh + 'px', left: bx + 'px', top: by + 'px' });
      s = 1; tx = 0; ty = 0; apply();
    }
    function clamp() {
      const cw = box.clientWidth, ch = box.clientHeight, sw = bw * s, sh = bh * s;
      tx = sw <= cw ? (cw - sw) / 2 - bx : Math.min(-bx, Math.max(cw - sw - bx, tx));
      ty = sh <= ch ? (ch - sh) / 2 - by : Math.min(-by, Math.max(ch - sh - by, ty));
    }
    function apply() { img.style.transform = `translate(${tx}px,${ty}px) scale(${s})`; }
    function zoomAt(ns, cx, cy, u, v) {
      ns = Math.max(1, Math.min(6, ns));
      if (u === undefined) { u = (cx - bx - tx) / s; v = (cy - by - ty) / s; }
      s = ns; tx = cx - bx - u * s; ty = cy - by - v * s; clamp(); apply();
    }
    const rel = e => { const r = box.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    function down(e) {
      try { box.setPointerCapture(e.pointerId); } catch (_) { }
      pts.set(e.pointerId, rel(e));
      if (pts.size === 1) { const p = rel(e); g = { t: 'pan', x0: p.x, y0: p.y, tx0: tx, ty0: ty, t0: Date.now(), moved: false, dx: 0, dy: 0 }; }
      else if (pts.size === 2) {
        const [a, b] = [...pts.values()], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
        g = { t: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, s0: s, u: (cx - bx - tx) / s, v: (cy - by - ty) / s };
      }
    }
    function move(e) {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, rel(e));
      if (!g) return;
      if (g.t === 'pinch' && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        zoomAt(g.s0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0, (a.x + b.x) / 2, (a.y + b.y) / 2, g.u, g.v);
      } else if (g.t === 'pan') {
        const p = rel(e); g.dx = p.x - g.x0; g.dy = p.y - g.y0;
        if (Math.abs(g.dx) > 8 || Math.abs(g.dy) > 8) g.moved = true;
        if (s > 1.01) { tx = g.tx0 + g.dx; ty = g.ty0 + g.dy; clamp(); apply(); }
      }
    }
    function up(e) {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (g && g.t === 'pan' && pts.size === 0) {
        const p = rel(e);
        if (!g.moved && Date.now() - g.t0 < 300) {
          const t = Date.now();
          if (t - lastTap < 330 && Math.hypot(p.x - ltx, p.y - lty) < 35) { zoomAt(s > 1.4 ? 1 : 2.6, p.x, p.y); lastTap = 0; }
          else { lastTap = t; ltx = p.x; lty = p.y; }
        } else if (s <= 1.01 && opts.onSwipe && Math.abs(g.dx) > 60 && Math.abs(g.dx) > 1.4 * Math.abs(g.dy)) {
          opts.onSwipe(g.dx < 0 ? 1 : -1);
        }
        g = null;
      } else if (g && g.t === 'pinch') {
        if (pts.size === 1) { const q = [...pts.values()][0]; g = { t: 'pan', x0: q.x, y0: q.y, tx0: tx, ty0: ty, t0: 0, moved: true, dx: 0, dy: 0 }; }
        else if (pts.size === 0) g = null;
      }
    }
    box.addEventListener('pointerdown', down);
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    const wheel = e => { e.preventDefault(); const p = rel(e); zoomAt(s * (e.deltaY < 0 ? 1.2 : 1 / 1.2), p.x, p.y); };
    box.addEventListener('wheel', wheel, { passive: false });
    const ro = new ResizeObserver(() => layout()); ro.observe(box);
    if (img.complete && img.naturalWidth) layout(); else img.addEventListener('load', layout, { once: true });
    return {
      destroy() {
        ro.disconnect();
        box.removeEventListener('pointerdown', down); box.removeEventListener('pointermove', move);
        box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', up);
        box.removeEventListener('wheel', wheel);
      }
    };
  }
  let ZOOM = null, LBZ = null;
  function openLightbox(src) {
    const lb = $('#lightbox'), box = $('.lb-box', lb);
    box.classList.add('zoombox'); box.innerHTML = '';
    const big = new Image(); big.draggable = false; big.alt = ''; box.appendChild(big);
    lb.hidden = false;
    big.onload = () => { LBZ = makeZoomer(box, big); };
    big.src = src;
    history.pushState({ lb: 1 }, '');
  }
  function closeLightbox(fromPop) {
    const lb = $('#lightbox'); if (lb.hidden) return;
    lb.hidden = true; if (LBZ) { LBZ.destroy(); LBZ = null; } $('.lb-box', lb).innerHTML = '';
    if (!fromPop) history.back();
  }
  window.addEventListener('popstate', () => { if (!$('#lightbox').hidden) closeLightbox(true); });

  // ------------------------------------------------------------------ router
  const routes = [
    [/^#?\/?$/, renderHome],
    [/^#\/s\/(\d+)$/, renderSection],
    [/^#\/s\/(\d+)\/words$/, renderWords],
    [/^#\/s\/(\d+)\/part\/(\d+)$/, renderPart],
    [/^#\/s\/(\d+)\/facts$/, renderFacts],
    [/^#\/r\/(\d+)$/, renderReview],
    [/^#\/r\/(\d+)\/sum$/, renderReviewSum],
    [/^#\/quiz$/, renderQuiz],
    [/^#\/result$/, renderResult],
    [/^#\/practice$/, renderPractice],
    [/^#\/mistakes$/, renderMistakes],
    [/^#\/cards$/, renderCards],
    [/^#\/exam$/, renderExam],
    [/^#\/progress$/, renderProgress],
    [/^#\/settings$/, renderSettings],
  ];
  const SCROLL = new Map();
  let curHash = null, navCount = 0;
  function go(h) { if (location.hash === h || (h === '#/' && !location.hash)) route(); else location.hash = h; }
  function route() {
    if (!DATA) return;
    const h = location.hash || '#/';
    if (curHash && curHash !== h) SCROLL.set(curHash, window.scrollY);
    const same = curHash === h;
    curHash = h;
    stopTimer();
    if (ZOOM) { ZOOM.destroy(); ZOOM = null; }
    for (const k in CTX) delete CTX[k];
    document.body.classList.remove('fullview', 'notabs');
    for (const [re, fn] of routes) {
      const m = h.match(re);
      if (m) { fn(...m.slice(1)); if (!same) window.scrollTo(0, SCROLL.get(h) || 0); return; }
    }
    go('#/');
  }
  function setHeader(title, back, right = '') {
    $('#title').textContent = title;
    const b = $('#back'); b.hidden = !back; b.dataset.to = back || '';
    $('#hright').innerHTML = right;
  }
  const gear = `<button class="icon-btn" data-act="go" data-to="#/settings" aria-label="Settings">⚙️</button>`;
  function setTab(t) { $$('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === t)); }
  function view(html) { const v = $('#view'); v.innerHTML = html; hydrate(v); }

  // ------------------------------------------------------------------ actions (event delegation)
  const ACT = {};
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (el) { const fn = ACT[el.dataset.act]; if (fn) { e.preventDefault(); fn(el, e); } return; }
    const img = e.target.closest('img[data-zoom]');
    if (img && img.src) openLightbox(img.src);
  });
  $('#back').addEventListener('click', () => { const to = $('#back').dataset.to; if (to === '<') history.back(); else if (to) go(to); });
  ACT.go = el => go(el.dataset.to);
  ACT['lb-close'] = () => closeLightbox(false);
  ACT.update = () => { UPDATING = true; if (REG && REG.waiting) REG.waiting.postMessage({ type: 'skip-waiting' }); else location.reload(); };

  // ------------------------------------------------------------------ learning flow (sections + reviews)
  function flowItems() {
    const out = [];
    DATA.titles.forEach(t => {
      out.push({ t: 's', id: t.id });
      DATA.plan.filter(p => p.sections[p.sections.length - 1] === t.id).forEach(p => out.push({ t: 'r', id: p.id }));
    });
    return out;
  }
  function nextStep() {
    for (const it of flowItems()) {
      if (it.t === 's') {
        const sec = SEC[it.id]; if (!sec) return null;
        if (sectionDone(sec.id)) continue;
        const s = stepsOf(sec.id);
        if (!s.words) return { kind: 's', sec, label: 'Words', to: `#/s/${sec.id}/words` };
        const i = sec.parts.findIndex(p => !s.parts[p.id]);
        if (i >= 0) return { kind: 's', sec, label: `${sec.parts[i].id} ${sec.parts[i].title}`, to: `#/s/${sec.id}/part/${i}` };
        if (!s.facts) return { kind: 's', sec, label: 'Key facts', to: `#/s/${sec.id}/facts` };
        return { kind: 's', sec, label: 'Section test', btn: `<button class="btn block" data-act="start-test" data-sec="${sec.id}">▶ Start the section test</button>` };
      }
      const rv = REV[it.id]; if (!rv) return null;
      if (reviewDone(rv.id)) continue;
      if (!ST.revsum[rv.id]) return { kind: 'r', rv, label: 'Summary of the most important rules', to: `#/r/${rv.id}/sum` };
      return { kind: 'r', rv, label: 'Review test', btn: `<button class="btn block" data-act="start-review" data-rv="${rv.id}">▶ Start the review test</button>` };
    }
    return null;
  }
  function sectionRow(id) {
    const t = DATA.titles.find(x => x.id === id), sec = SEC[id];
    if (!sec) return `<div class="row disabled"><span class="ri">${id}</span><span class="rt"><b>${esc(t.title)}</b><span>Not added yet</span></span></div>`;
    const p = sectionProgress(sec), dn = sectionDone(sec.id);
    return `<a class="row" href="#/s/${sec.id}"><span class="ri">${dn ? '✅' : sec.id}</span><span class="rt"><b>${esc(sec.title)}</b>
      <span>Pages ${sec.pages[0]}–${sec.pages[1]} · ${dn ? 'Done · best test ' + pct(ST.tests[sec.id].best) : pct(p) + ' done'}</span>
      <div class="pbar" style="margin-top:6px"><i style="width:${p * 100}%"></i></div></span><span class="rr">›</span></a>`;
  }
  function reviewRow(id) {
    const pl = DATA.plan.find(p => p.id === id), rv = REV[id];
    if (!rv) return `<div class="row disabled review-row"><span class="ri">🔁</span><span class="rt"><b>Review ${id}</b><span>${rangeTxt(pl.sections)} · not added yet</span></span></div>`;
    const p = reviewProgress(rv), dn = reviewDone(id);
    return `<a class="row review-row" href="#/r/${id}"><span class="ri">${dn ? '✅' : '🔁'}</span><span class="rt"><b>Review ${id}</b>
      <span>${rangeTxt(pl.sections)} · ${dn ? 'Done · best ' + pct(ST.tests['R' + id].best) : pct(p) + ' done'}</span>
      <div class="pbar" style="margin-top:6px"><i style="width:${p * 100}%"></i></div></span><span class="rr">›</span></a>`;
  }
  const mistakeIds = () => Object.keys(ST.mistakes).filter(id => Q[id]);

  // ------------------------------------------------------------------ HOME / LEARN
  function renderHome() {
    setHeader('Theory B', null, gear); setTab('learn');
    const nx = nextStep(), done = doneCount();
    let h = `<div id="off-home" class="small muted" style="margin:-2px 2px 10px"></div>`;
    if (DEFERRED_INSTALL && !matchMedia('(display-mode: standalone)').matches)
      h += `<div class="card"><b>Install the app</b><p class="small muted" style="margin:4px 0 10px">Adds an icon to your home screen and opens full screen.</p><button class="btn primary block" data-act="install">📲 Install</button></div>`;
    if (SESSION && !SESSION.finished && SESSION.ids.every(id => Q[id]))
      h += `<a class="row" href="#/quiz"><span class="ri">⏸️</span><span class="rt"><b>Continue: ${esc(SESSION.title)}</b><span>Question ${SESSION.i + 1} of ${SESSION.ids.length}</span></span><span class="rr">›</span></a>`;
    h += `<div class="card hero"><div class="small muted">${done} of ${DATA.total} sections · ${reviewsDone()} of ${DATA.plan.length} reviews done</div>`;
    if (nx) {
      const title = nx.kind === 's' ? `Section ${nx.sec.id}: ${esc(nx.sec.title)}` : `Review ${nx.rv.id} · ${rangeTxt(nx.rv.sections)}`;
      h += `<h2 style="margin:4px 0 2px">${title}</h2><p class="muted" style="margin:0 0 12px">Next: ${esc(nx.label)}</p>`;
      h += nx.btn || `<a class="btn block" href="${nx.to}">▶ Continue</a>`;
    } else {
      const all = DATA.sections.length >= DATA.total && DATA.reviews.length >= DATA.plan.length;
      if (all && examUnlocked()) h += `<h2 style="margin:4px 0 6px">All ${DATA.total} sections and ${DATA.plan.length} reviews are done 🎉</h2><p class="muted" style="margin:0 0 12px">Now take the mock CBR exam – and keep practising your mistakes and the flashcards.</p><a class="btn primary block" href="#/exam">⏱️ Start the mock CBR exam</a>`;
      else h += `<h2 style="margin:4px 0 6px">Everything that is added is done 🎉</h2><p class="muted" style="margin:0">Keep practising your mistakes and flashcards${examUnlocked() ? ', or take the mock exam' : ''}.</p>`;
    }
    h += `</div><div class="section-title">Sections & reviews</div>`;
    flowItems().forEach(it => { h += it.t === 's' ? sectionRow(it.id) : reviewRow(it.id); });
    const nm = mistakeIds().length;
    h += `<div class="section-title">Practice</div>
      <a class="row" href="#/mistakes"><span class="ri">🔁</span><span class="rt"><b>My mistakes</b><span>Questions you got wrong come back</span></span>${nm ? `<span class="badge">${nm}</span>` : ''}<span class="rr">›</span></a>
      <a class="row" href="#/cards"><span class="ri">🃏</span><span class="rt"><b>Flashcards</b><span>${DATA.cards.length} signs, plates, markings & Dutch words</span></span><span class="rr">›</span></a>
      <a class="row" href="#/exam"><span class="ri">${examUnlocked() ? '⏱️' : '🔒'}</span><span class="rt"><b>Mock CBR exam</b><span>50 questions · 30 minutes · pass with 44</span></span><span class="rr">›</span></a>`;
    view(h); updateOfflineUI();
  }

  function renderSection(id) {
    const sec = SEC[id]; if (!sec) return go('#/');
    setHeader(`Section ${sec.id}`, '#/'); setTab('learn');
    const s = stepsOf(sec.id), t = ST.tests[sec.id], nWords = sec.words.reduce((a, g) => a + g.items.length, 0);
    const nm = mistakeIds().filter(q => Q[q].sec === sec.id).length;
    const allParts = sec.parts.every(p => s.parts[p.id]);
    let h = `<div class="card"><h2>${esc(sec.title)}</h2><p class="muted small" style="margin:0 0 10px">${esc(sec.intro)}</p>
      <span class="pref">📖 Book pages ${sec.pages[0]}–${sec.pages[1]}</span></div>
      <div class="steps">
      <a class="row ${s.words ? 'done' : ''}" href="#/s/${sec.id}/words"><span class="num">${s.words ? '✓' : 1}</span><span class="rt"><b>Words</b><span>${nWords} words for this section</span></span><span class="rr">›</span></a>
      <div class="row ${allParts ? 'done' : ''}" style="cursor:default"><span class="num">${allParts ? '✓' : 2}</span><span class="rt"><b>Lesson</b><span>${sec.parts.length} parts with pictures from the book</span></span></div>
      <div class="sub-list">`;
    sec.parts.forEach((p, i) => {
      h += `<a class="row" href="#/s/${sec.id}/part/${i}"><span class="ri">${s.parts[p.id] ? '<span class="check-ic">✓</span>' : '○'}</span><span class="rt"><b>${esc(p.id)} ${esc(p.title)}</b><span>p. ${p.pages.join(', ')}</span></span><span class="rr">›</span></a>`;
    });
    h += `</div>
      <a class="row ${s.facts ? 'done' : ''}" href="#/s/${sec.id}/facts"><span class="num">${s.facts ? '✓' : 3}</span><span class="rt"><b>Key facts to memorize</b><span>All the numbers on one screen</span></span><span class="rr">›</span></a>
      <button class="row ${sectionDone(sec.id) ? 'done' : ''}" data-act="start-test" data-sec="${sec.id}"><span class="num">${sectionDone(sec.id) ? '✓' : 4}</span><span class="rt"><b>Section test</b><span>${sec.questions.length} exam-level questions · pass with 88%${t ? ' · best ' + pct(t.best) : ''}</span></span><span class="rr">›</span></button>
      <button class="row" data-act="start-mistakes" data-sec="${sec.id}"><span class="num">5</span><span class="rt"><b>Review my mistakes</b><span>${nm ? nm + ' question(s) to fix' : 'Nothing to review yet'}</span></span>${nm ? `<span class="badge">${nm}</span>` : ''}<span class="rr">›</span></button>
      </div>`;
    view(h);
  }

  function renderWords(id) {
    const sec = SEC[id]; if (!sec) return go('#/');
    setHeader(`Words · Section ${sec.id}`, `#/s/${sec.id}`); setTab('learn');
    let h = `<p class="muted small" style="margin:2px 2px 10px">Learn these English words first – exam questions are short and one word can change the answer.</p>`;
    sec.words.forEach(g => {
      if (g.t) h += `<div class="section-title">${esc(g.t)}</div>`;
      h += `<div class="card" style="padding:4px 0">${g.items.map(w => `<div class="wordcard"><b>${esc(w.w)}</b> – ${fmt(w.m)}${w.e ? `<i>${esc(w.e)}</i>` : ''}</div>`).join('')}</div>`;
    });
    h += `<div class="section-title">Quick check</div><div class="card">${sec.wordcheck.map(checkHTML).join('')}</div>
      <button class="btn primary block" data-act="mark" data-kind="words" data-sec="${sec.id}" data-next="#/s/${sec.id}/part/0">Done ✓ – start the lesson ›</button>`;
    view(h);
  }

  function renderBlocks(blocks) {
    return blocks.map(b => {
      switch (b[0]) {
        case 'h': return `<h3>${fmt(b[1])}</h3>`;
        case 'p': return `<p>${fmt(b[1])}</p>`;
        case 'list': return `<ul>${b[1].map(x => `<li>${fmt(x)}</li>`).join('')}</ul>`;
        case 'img': {
          const m = DATA.imgs[b[1]];
          return `<figure>${imgTag(b[1])}<figcaption>${fmt(b[2] || '')} ${m ? bookChip(m.p) : ''}</figcaption></figure>`;
        }
        case 'signs': return `<div class="sgrid">${b[1].map(id => { const c = CARDIMG[id] || {}; return `<figure class="sg">${imgTag(id)}<figcaption><b>${esc(c.title || '')}</b>${fmt(c.text || '')}</figcaption></figure>`; }).join('')}</div>`;
        case 'svg': return `<figure class="svg">${DATA.svgs[b[1]] || ''}${b[2] ? `<figcaption>${fmt(b[2])}</figcaption>` : ''}</figure>`;
        case 'table': return `<div class="tbl"><table><thead><tr>${b[1].map(c => `<th>${fmt(c)}</th>`).join('')}</tr></thead><tbody>${b[2].map(r => `<tr>${r.map(c => `<td>${fmt(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        case 'tip': return `<div class="box tip"><span class="ic">⭐</span><div>${fmt(b[1])}</div></div>`;
        case 'warn': return `<div class="box warn"><span class="ic">⚠️</span><div><b>Exam trap:</b> ${fmt(b[1])}</div></div>`;
        case 'mem': return `<div class="box mem"><span class="ic">💡</span><div>${fmt(b[1])}</div></div>`;
        case 'words': return `<div class="box words"><div class="bt">New words</div>${b[1].map(w => `<div class="w"><b>${esc(w.w)}</b> – ${fmt(w.m)}</div>`).join('')}</div>`;
        case 'nl': return `<div class="box nl"><div class="bt">🇳🇱 Dutch on signs & in the exam</div>${b[1].map(w => `<div class="w"><b>${esc(w.w)}</b> – ${fmt(w.m)}</div>`).join('')}</div>`;
        default: return '';
      }
    }).join('');
  }

  function renderPart(id, idx) {
    const sec = SEC[id]; idx = +idx; const part = sec && sec.parts[idx]; if (!part) return go('#/');
    setHeader(`${part.id} ${part.title}`, `#/s/${sec.id}`); setTab('learn');
    const next = idx + 1 < sec.parts.length ? `#/s/${sec.id}/part/${idx + 1}` : `#/s/${sec.id}/facts`;
    let h = `<div class="card lesson"><div class="small muted" style="display:flex;justify-content:space-between;gap:8px;align-items:center">
      <span>Section ${sec.id} · part ${idx + 1} of ${sec.parts.length}</span>${bookChip(part.pages[0])}</div>${renderBlocks(part.blocks)}</div>`;
    if (part.check.length) h += `<div class="section-title">Quick check</div><div class="card">${part.check.map(checkHTML).join('')}</div>`;
    h += `<div class="btn-row">${idx > 0 ? `<a class="btn" href="#/s/${sec.id}/part/${idx - 1}">‹ Back</a>` : ''}
      <button class="btn primary" data-act="mark" data-kind="part" data-sec="${sec.id}" data-part="${esc(part.id)}" data-next="${next}">Done ✓ Next ›</button></div>`;
    view(h);
  }

  function factsHTML(list) { return list.map(([t, items]) => `<div class="card facts"><h2>${esc(t)}</h2><ul>${items.map(x => `<li>${fmt(x)}</li>`).join('')}</ul></div>`).join(''); }
  function renderFacts(id) {
    const sec = SEC[id]; if (!sec) return go('#/');
    setHeader(`Key facts · Section ${sec.id}`, `#/s/${sec.id}`); setTab('learn');
    let h = `<p class="muted small" style="margin:2px 2px 10px">📸 Take a screenshot of this page and review it before the exam.</p>` + factsHTML(sec.facts);
    if (sec.mem.length) h += `<div class="card"><h2>💡 Memory tricks</h2><ul>${sec.mem.map(x => `<li>${fmt(x)}</li>`).join('')}</ul></div>`;
    h += `<button class="btn primary block" data-act="mark" data-kind="facts" data-sec="${sec.id}" data-next="#/s/${sec.id}">Done ✓ – go to the section test ›</button>`;
    view(h);
  }
  ACT.mark = el => {
    const sid = el.dataset.sec, s = stepsOf(sid);
    if (el.dataset.kind === 'part') s.parts[el.dataset.part] = Date.now(); else s[el.dataset.kind] = Date.now();
    save(); go(el.dataset.next);
  };

  // reviews
  function renderReview(id) {
    const rv = REV[id]; if (!rv) return go('#/');
    setHeader(`Review ${rv.id}`, '#/'); setTab('learn');
    const t = ST.tests['R' + rv.id], sum = !!ST.revsum[rv.id], dn = reviewDone(rv.id);
    const nm = mistakeIds().filter(q => rv.sections.includes(Q[q].sec) || Q[q].rv === rv.id).length;
    view(`<div class="card"><h2>Review ${rv.id} · ${rangeTxt(rv.sections)}</h2><p class="muted small" style="margin:0">${esc(rv.intro)}</p></div>
      <div class="steps">
      <a class="row ${sum ? 'done' : ''}" href="#/r/${rv.id}/sum"><span class="num">${sum ? '✓' : 1}</span><span class="rt"><b>Summary</b><span>The most important rules and exam traps</span></span><span class="rr">›</span></a>
      <button class="row ${dn ? 'done' : ''}" data-act="start-review" data-rv="${rv.id}"><span class="num">${dn ? '✓' : 2}</span><span class="rt"><b>Review test</b><span>${rv.questions.length + rv.mix} mixed questions · pass with 88%${t ? ' · best ' + pct(t.best) : ''}</span></span><span class="rr">›</span></button>
      <button class="row" data-act="start-mistakes" data-rv="${rv.id}"><span class="num">3</span><span class="rt"><b>Review my mistakes</b><span>${nm ? nm + ' question(s) from these sections' : 'Nothing to review yet'}</span></span>${nm ? `<span class="badge">${nm}</span>` : ''}<span class="rr">›</span></button>
      </div>`);
  }
  function renderReviewSum(id) {
    const rv = REV[id]; if (!rv) return go('#/');
    setHeader(`Summary · Review ${rv.id}`, `#/r/${rv.id}`); setTab('learn');
    view(`<p class="muted small" style="margin:2px 2px 10px">${rangeTxt(rv.sections)} on one screen. 📸 Take a screenshot.</p>${factsHTML(rv.summary)}
      <button class="btn primary block" data-act="mark-rev" data-rv="${rv.id}">Done ✓ – go to the review test ›</button>`);
  }
  ACT['mark-rev'] = el => { ST.revsum[el.dataset.rv] = Date.now(); save(); go('#/r/' + el.dataset.rv); };

  // ------------------------------------------------------------------ question engine (all question types)
  // A "context" holds one question on screen: its answer so far (v), whether it is checked (locked) and the mode:
  // check (lesson quick check) · practice (tests) · exam (no feedback, can change) · result (read-only review)
  const CTX = {};
  function makeCtx(id, q, opts) {
    const c = Object.assign({ id, q, v: undefined, locked: false, mode: 'check', ord: null }, opts);
    if (!c.ord && q.o) c.ord = q.fixed ? q.o.map((_, i) => i) : shuffle(q.o.map((_, i) => i));
    if (c.v === undefined && (q.type === 'multi' || q.type === 'order')) c.v = [];
    CTX[id] = c; return c;
  }
  function answered(q, v) {
    switch (q.type) {
      case 'num': return parseNum(v) !== null;
      case 'multi': return Array.isArray(v) && v.length > 0;
      case 'order': return Array.isArray(v) && v.length === q.o.length;
      case 'hot': return Array.isArray(v) && v.length === 2;
      default: return v !== undefined && v !== null && v !== '';
    }
  }
  function isCorrect(q, v) {
    if (!answered(q, v)) return false;
    switch (q.type) {
      case 'num': return Math.abs(parseNum(v) - q.a) < 1e-9;
      case 'multi': { const s = v.slice().sort((a, b) => a - b); return s.length === q.a.length && s.every((x, i) => x === q.a[i]); }
      case 'order': return v.every((x, i) => x === q.a[i]);
      case 'hot': return q.hot.some(b => v[0] >= b[0] && v[0] <= b[2] && v[1] >= b[1] && v[1] <= b[3]);
      default: return Number(v) === q.a;
    }
  }
  function correctText(q) {
    switch (q.type) {
      case 'num': return `${q.a} ${esc(q.unit || '')}`;
      case 'multi': return q.a.map(i => fmt(q.o[i])).join(' · ');
      case 'order': return q.a.map((i, k) => `${k + 1}. ${fmt(q.o[i])}`).join(' → ');
      case 'hot': return 'the area marked in green on the picture';
      default: return fmt(q.o[q.a]);
    }
  }
  function fbHTML(q, v, book = true) {
    const ok = isCorrect(q, v), none = !answered(q, v);
    return `<div class="fb ${ok ? 'ok' : 'bad'}"><div class="h">${ok ? '✅ Correct' : none ? '❌ Not answered' : '❌ Not quite'}</div>
      ${ok ? '' : `<div>Correct answer: <b>${correctText(q)}</b></div>`}<div style="margin-top:4px">${fmt(q.x)}</div>
      ${book ? `<div style="margin-top:8px">${bookChip(q.p)}</div>` : ''}</div>`;
  }
  const boxStyle = b => `left:${b[0] * 100}%;top:${b[1] * 100}%;width:${(b[2] - b[0]) * 100}%;height:${(b[3] - b[1]) * 100}%`;
  function mediaHTML(c) {
    const q = c.q;
    if (!q.img && !q.svg) return '';
    const pic = q.img ? imgTag(q.img, false) : (DATA.svgs[q.svg] || '');
    const interactive = q.type === 'hot' || (q.type === 'order' && q.boxes);
    if (!interactive) return q.img ? `<figure class="qimg">${imgTag(q.img, true)}</figure>` : `<figure class="svg qimg">${pic}</figure>`;
    let over = '';
    if (q.type === 'hot') {
      if (c.locked && c.mode !== 'exam') over += q.hot.map(b => `<span class="hbox" style="${boxStyle(b)}"></span>`).join('');
      if (answered(q, c.v)) over += `<span class="hmark" style="left:${c.v[0] * 100}%;top:${c.v[1] * 100}%"></span>`;
    } else {
      (c.v || []).forEach((it, k) => { const b = q.boxes[it]; over += `<span class="obadge" style="left:${(b[0] + b[2]) * 50}%;top:${(b[1] + b[3]) * 50}%">${k + 1}</span>`; });
    }
    const act = c.locked ? '' : `data-act="${q.type === 'hot' ? 'htap' : 'opic'}" data-c="${c.id}"`;
    return `<figure class="qimg ${q.svg ? 'svg' : ''}"><div class="pic ${c.locked ? '' : 'live'}" ${act}>${pic}${over}</div></figure>`;
  }
  function checkRow(c, enabled, extra = '') {
    if (c.locked || c.mode === 'exam') return extra ? `<div class="btn-row tight">${extra}</div>` : '';
    return `<div class="btn-row tight">${extra}<button class="btn primary" data-act="qcheck" data-c="${c.id}" ${enabled ? '' : 'disabled'}>Check</button></div>`;
  }
  function interactHTML(c) {
    const q = c.q, L = c.locked, exam = c.mode === 'exam', show = L && !exam;
    switch (q.type) {
      case 'num': {
        const cls = show ? (isCorrect(q, c.v) ? 'right' : 'wrong') : '';
        return `<div class="numrow"><input inputmode="decimal" autocomplete="off" aria-label="Your answer" data-numfor="${c.id}" value="${c.v != null ? esc(c.v) : ''}" class="${cls}" ${L ? 'disabled' : ''}>
          <span class="unit">${esc(q.unit || '')}</span>${exam || L ? '' : `<button class="btn small" data-act="qcheck" data-c="${c.id}">Check</button>`}</div><div class="err" data-errfor="${c.id}"></div>`;
      }
      case 'multi': {
        const sel = new Set(c.v || []);
        const opts = c.ord.map(oi => {
          let cls = sel.has(oi) ? 'sel' : '';
          if (show) cls = q.a.includes(oi) ? (sel.has(oi) ? 'right' : 'right missed') : (sel.has(oi) ? 'wrong' : '');
          return `<button class="opt multi ${cls}" data-act="mtog" data-c="${c.id}" data-v="${oi}" ${L ? 'disabled' : ''}><span class="k cb">${sel.has(oi) ? '✓' : ''}</span><span>${fmt(q.o[oi])}</span></button>`;
        }).join('');
        return `<div class="opts">${opts}</div>${checkRow(c, sel.size > 0)}`;
      }
      case 'order': {
        const pos = new Map((c.v || []).map((it, k) => [it, k + 1]));
        const items = c.ord.map(oi => {
          const n = pos.get(oi);
          let cls = n ? 'sel' : '';
          if (show) cls = n && q.a[n - 1] === oi ? 'right' : 'wrong';
          return `<button class="opt order ${cls}" data-act="otap" data-c="${c.id}" data-v="${oi}" ${L ? 'disabled' : ''}><span class="k">${n || ''}</span><span>${fmt(q.o[oi])}</span></button>`;
        }).join('');
        const again = !L && (c.v || []).length ? `<button class="btn" data-act="oclear" data-c="${c.id}">↺ Start again</button>` : '';
        return `<div class="opts">${items}</div>${checkRow(c, answered(q, c.v), again)}`;
      }
      case 'hot': return checkRow(c, answered(q, c.v));
      default: return `<div class="opts">${c.ord.map((oi, k) => {
        let cls = '';
        if (exam && Number(c.v) === oi) cls = 'sel';
        if (show) { if (oi === q.a) cls = 'right'; else if (Number(c.v) === oi) cls = 'wrong'; }
        return `<button class="opt ${cls}" data-act="pick" data-c="${c.id}" data-v="${oi}" ${L ? 'disabled' : ''}><span class="k">${KEYS[k]}</span><span>${fmt(q.o[oi])}</span></button>`;
      }).join('')}</div>`;
    }
  }
  const HINT = { multi: 'More than one answer may be correct.', hot: 'Tap on the picture.' };
  function qHTML(c) {
    const q = c.q;
    let hint = q.type === 'order' ? (q.boxes ? 'Tap them in the right order – on the picture or on the buttons.' : 'Tap them in the right order.') : HINT[q.type];
    if (q.type === 'multi' && /more than one answer/i.test(q.q)) hint = '';
    let h = `<div class="qtext">${fmt(q.q)}</div>${hint ? `<div class="qhint">${hint}</div>` : ''}`;
    h += mediaHTML(c) + interactHTML(c);
    if (c.locked && c.mode !== 'exam') h += `<div class="fbx">${fbHTML(q, c.v, c.mode !== 'check')}</div>`;
    return h;
  }
  function paint(c) {
    const box = document.getElementById(c.id); if (!box) return;
    const old = box.querySelector('.qimg img, .qimg svg');
    box.innerHTML = qHTML(c);
    if (old) {   // keep the already-loaded picture: no flicker when the answer changes
      const nu = box.querySelector('.qimg img, .qimg svg');
      if (nu && nu.tagName === old.tagName && nu.getAttribute('data-img') === old.getAttribute('data-img')) {
        if (nu.hasAttribute('data-zoom')) old.setAttribute('data-zoom', ''); else old.removeAttribute('data-zoom');
        nu.replaceWith(old);
      }
    }
    hydrate(box);
    if (c.onPaint) c.onPaint(c);
  }
  function changed(c) { if (c.mode === 'exam' && c.save) c.save(); paint(c); }
  function commit(c) { c.locked = true; if (c.onCommit) c.onCommit(c.v); paint(c); }
  const ctxOf = el => { const c = CTX[el.dataset.c]; return c && !c.locked ? c : null; };
  function relPos(el, e) { const r = el.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; }
  function otoggle(c, v) { const a = c.v || []; c.v = a.includes(v) ? a.filter(x => x !== v) : a.concat(v); changed(c); }
  ACT.pick = el => { const c = ctxOf(el); if (!c) return; c.v = +el.dataset.v; if (c.mode === 'exam') changed(c); else commit(c); };
  ACT.mtog = el => { const c = ctxOf(el); if (!c) return; const v = +el.dataset.v, a = c.v || []; c.v = a.includes(v) ? a.filter(x => x !== v) : a.concat(v); changed(c); };
  ACT.otap = el => { const c = ctxOf(el); if (c) otoggle(c, +el.dataset.v); };
  ACT.oclear = el => { const c = ctxOf(el); if (!c) return; c.v = []; changed(c); };
  ACT.htap = (el, e) => { const c = ctxOf(el); if (!c) return; const p = relPos(el, e); c.v = [r3(p[0]), r3(p[1])]; changed(c); };
  ACT.opic = (el, e) => {
    const c = ctxOf(el); if (!c) return;
    const [x, y] = relPos(el, e), i = c.q.boxes.findIndex(b => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]);
    if (i >= 0) otoggle(c, i);
  };
  ACT.qcheck = el => {
    const c = ctxOf(el); if (!c) return;
    if (c.q.type === 'num') {
      const inp = $(`[data-numfor="${c.id}"]`), err = $(`[data-errfor="${c.id}"]`);
      if (parseNum(inp.value) === null) { err.textContent = 'Enter a number first'; inp.focus(); return; }
      c.v = inp.value.trim();
    }
    if (!answered(c.q, c.v)) { toast(c.q.type === 'order' ? 'Put all of them in order first' : 'Answer first'); return; }
    commit(c);
  };
  document.addEventListener('input', e => {
    const id = e.target.dataset && e.target.dataset.numfor; if (!id) return;
    const c = CTX[id]; if (!c || c.locked) return;
    c.v = e.target.value.trim();
    const err = $(`[data-errfor="${id}"]`); if (err) err.textContent = '';
    if (c.mode === 'exam' && c.save) c.save();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.dataset || !e.target.dataset.numfor) return;
    e.preventDefault();
    const c = CTX[e.target.dataset.numfor]; if (!c) return;
    if (c.mode === 'exam') ACT.next(); else { const b = $(`[data-act="qcheck"][data-c="${c.id}"]`); if (b && !b.disabled) b.click(); }
  });
  function checkHTML(id) {
    const q = CHK[id]; if (!q) return '';
    const c = makeCtx('chk-' + q.id, q, { mode: 'check' });
    return `<div class="check" id="${c.id}">${qHTML(c)}</div>`;
  }

  // ------------------------------------------------------------------ quiz sessions
  function startSession(mode, ids, extra) {
    if (!ids.length) { toast('No questions here yet'); return; }
    if (SESSION && !SESSION.finished && !confirm('Stop your current test and start a new one?')) return;
    const order = {};
    ids.forEach(id => { const q = Q[id]; if (q.o) order[id] = q.fixed ? q.o.map((_, i) => i) : shuffle(q.o.map((_, i) => i)); });
    SESSION = Object.assign({ mode, ids, i: 0, ans: {}, order, flag: {}, started: Date.now(), finished: false }, extra);
    saveSession(); go('#/quiz');
  }
  ACT['start-test'] = el => { const sec = SEC[el.dataset.sec]; startSession('test', shuffle(sec.questions), { sec: sec.id, title: `Section ${sec.id} test` }); };
  ACT['start-review'] = el => {
    const rv = REV[el.dataset.rv];
    const pool = DATA.questions.filter(q => rv.sections.includes(q.sec)).map(q => q.id);
    startSession('review', shuffle(rv.questions.concat(shuffle(pool).slice(0, rv.mix))), { rv: rv.id, title: `Review ${rv.id} test` });
  };
  ACT['start-mistakes'] = el => {
    const sid = el.dataset.sec ? +el.dataset.sec : null, rvid = el.dataset.rv ? +el.dataset.rv : null, rvq = el.dataset.rvq ? +el.dataset.rvq : null;
    let ids = mistakeIds();
    if (sid) ids = ids.filter(id => Q[id].sec === sid);
    if (rvid) ids = ids.filter(id => REV[rvid].sections.includes(Q[id].sec) || Q[id].rv === rvid);
    if (rvq) ids = ids.filter(id => Q[id].rv === rvq);
    if (!ids.length) { toast('No mistakes to review – well done!'); return; }
    startSession('mistakes', shuffle(ids), { sec: sid, title: 'My mistakes' });
  };
  ACT['start-topic'] = el => {
    const t = el.dataset.topic;
    startSession('topic', shuffle(DATA.questions.filter(q => q.topic === t).map(q => q.id)), { title: DATA.topics[t] || 'Topic' });
  };
  ACT['start-exam'] = () => {
    startSession('exam', shuffle(DATA.questions.map(q => q.id)).slice(0, EXAM_N), { title: 'Mock exam', deadline: Date.now() + EXAM_SECS * 1000 });
  };
  function record(id, ok) {
    const s = ST.qstats[id] || (ST.qstats[id] = { n: 0, ok: 0 });
    s.n++; if (ok) s.ok++; s.t = Date.now();
    if (!ok) ST.mistakes[id] = { streak: 0, t: Date.now() };
    else if (ST.mistakes[id]) { ST.mistakes[id].streak++; if (ST.mistakes[id].streak >= 2) delete ST.mistakes[id]; }
  }
  const sessionBack = S => S.mode === 'test' && S.sec ? `#/s/${S.sec}` : S.mode === 'review' ? `#/r/${S.rv}` : S.mode === 'mistakes' ? '#/mistakes' : '#/practice';

  function renderQuiz() {
    const S = SESSION;
    if (!S) return go('#/practice');
    if (S.finished) return go('#/result');
    if (!S.ids.every(id => Q[id])) { SESSION = null; saveSession(); toast('This test belonged to an older version'); return go('#/practice'); }
    const exam = S.mode === 'exam';
    if (exam && Date.now() >= S.deadline) return finishSession();
    setTab('practice');
    if (exam) document.body.classList.add('notabs');
    if (exam && S.ov) return renderOverview();
    const id = S.ids[S.i], q = Q[id], a = S.ans[id], n = S.ids.length;
    setHeader(S.title, null, (exam ? `<button class="icon-btn" data-act="ov" aria-label="Overview of all questions">☰</button>` : '') +
      `<button class="icon-btn" data-act="quit" aria-label="Stop">✕</button>`);
    if (!S.order[id] && q.o) S.order[id] = q.o.map((_, i) => i);
    const c = makeCtx('qz', q, { mode: exam ? 'exam' : 'practice', ord: S.order[id], v: a ? clone(a.v) : undefined, locked: !exam && !!a });
    c.onCommit = v => answer(v);
    c.save = () => { if (answered(q, c.v)) S.ans[id] = { v: clone(c.v), ok: isCorrect(q, c.v) }; else delete S.ans[id]; saveSession(); };
    c.onPaint = updateQuizBar;
    let h = `<div class="qtop"><span>Question ${S.i + 1} of ${n}</span>${exam ? '<span class="timer" id="timer">⏱</span>' : '<span id="qscore"></span>'}</div>
      <div class="pbar"><i style="width:${(S.i / n) * 100}%"></i></div>
      <div class="card qcard" id="qz" style="margin-top:12px">${qHTML(c)}</div>`;
    if (exam) {
      const fl = S.flag && S.flag[id];
      h += `<div class="btn-row exam-nav"><button class="btn" data-act="prev" ${S.i ? '' : 'disabled'}>‹ Previous</button>
        <button class="btn flag ${fl ? 'on' : ''}" data-act="flag" aria-pressed="${fl ? 'true' : 'false'}">🚩 Mark</button>
        <button class="btn primary" data-act="next">${S.i === n - 1 ? 'Overview' : 'Next ›'}</button></div>
        <p class="small muted" style="text-align:center">You can go back and change your answers. Results and explanations come at the end.</p>`;
    } else {
      h += `<button class="btn primary block" id="nextbtn" data-act="next" ${c.locked ? '' : 'disabled'}>${S.i === n - 1 ? 'Finish' : 'Next ›'}</button>`;
    }
    view(h);
    updateQuizBar();
    if (exam) startTimer();
  }
  function updateQuizBar() {
    const S = SESSION; if (!S) return;
    const sc = $('#qscore');
    if (sc) { const right = S.ids.filter(x => S.ans[x] && S.ans[x].ok).length; sc.textContent = `✅ ${right} / ${Object.keys(S.ans).length}`; }
    const nb = $('#nextbtn'); if (nb && CTX.qz) nb.disabled = !CTX.qz.locked;
  }
  function answer(v) {
    const S = SESSION, id = S.ids[S.i], q = Q[id];
    if (S.ans[id]) return;
    const ok = isCorrect(q, v);
    S.ans[id] = { v: clone(v), ok };
    record(id, ok); save(); saveSession();
    setTimeout(() => { const fb = $('#qz .fb'); if (fb) fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 60);
  }
  function moveTo(i) { const S = SESSION; S.i = i; S.ov = false; saveSession(); renderQuiz(); window.scrollTo(0, 0); }
  ACT.next = () => {
    const S = SESSION; if (!S) return;
    if (S.i < S.ids.length - 1) return moveTo(S.i + 1);
    if (S.mode === 'exam') { S.ov = true; saveSession(); renderQuiz(); window.scrollTo(0, 0); }
    else finishSession();
  };
  ACT.prev = () => { const S = SESSION; if (S && S.i > 0) moveTo(S.i - 1); };
  ACT.flag = el => {
    const S = SESSION, id = S.ids[S.i]; S.flag = S.flag || {};
    if (S.flag[id]) delete S.flag[id]; else S.flag[id] = 1;
    saveSession(); el.classList.toggle('on', !!S.flag[id]); el.setAttribute('aria-pressed', S.flag[id] ? 'true' : 'false');
  };
  ACT.ov = () => { SESSION.ov = true; saveSession(); renderQuiz(); window.scrollTo(0, 0); };
  ACT['ov-go'] = el => moveTo(+el.dataset.i);
  ACT['ov-back'] = () => moveTo(SESSION.i);
  ACT['exam-finish'] = () => {
    const S = SESSION, open = S.ids.filter(id => !S.ans[id]).length;
    if (!confirm(open ? `${open} question(s) are not answered. They count as wrong. Finish the exam now?` : 'Finish the exam and see your result?')) return;
    finishSession();
  };
  function renderOverview() {
    const S = SESSION, n = S.ids.length, open = S.ids.filter(id => !S.ans[id]).length, fl = Object.keys(S.flag || {}).length;
    setHeader('Overview', null, `<button class="icon-btn" data-act="quit" aria-label="Stop">✕</button>`);
    view(`<div class="qtop"><span>${n - open} of ${n} answered${fl ? ` · ${fl} marked` : ''}</span><span class="timer" id="timer">⏱</span></div>
      <div class="card"><div class="ovgrid">${S.ids.map((id, k) => `<button class="ov ${S.ans[id] ? 'done' : ''} ${S.flag && S.flag[id] ? 'flag' : ''} ${k === S.i ? 'cur' : ''}" data-act="ov-go" data-i="${k}">${k + 1}</button>`).join('')}</div>
      <div class="small muted" style="margin-top:10px">Blue = answered · white = not answered · orange = marked 🚩. Tap a number to go to that question.</div></div>
      <div class="btn-row"><button class="btn" data-act="ov-back">‹ Question ${S.i + 1}</button><button class="btn primary" data-act="exam-finish">Finish the exam</button></div>`);
    startTimer();
  }
  ACT.quit = () => {
    const S = SESSION; if (!S) return go('#/practice');
    if (S.mode === 'exam') { if (confirm('Stop the exam now? It will be scored with the answers you gave.')) finishSession(); return; }
    if (!confirm('Stop this practice? Your answers so far are kept in your statistics.')) return;
    const back = sessionBack(S); SESSION = null; saveSession(); go(back);
  };
  function finishSession() {
    const S = SESSION; if (!S) return;
    if (!S.finished) {
      stopTimer();
      const n = S.ids.length, right = S.ids.filter(id => S.ans[id] && S.ans[id].ok).length;
      Object.assign(S, { finished: true, ended: Date.now(), right, ov: false });
      if (S.mode === 'exam') {
        S.ids.forEach(id => { if (S.ans[id]) record(id, !!S.ans[id].ok); });
        S.need = n >= EXAM_N ? EXAM_PASS : Math.ceil(n * EXAM_PASS / EXAM_N);
        S.passed = right >= S.need;
        ST.exams.push({ t: Date.now(), right, n, need: S.need, passed: S.passed, secs: Math.round((S.ended - S.started) / 1000) });
      } else if (S.mode === 'test' || S.mode === 'review') {
        const key = S.mode === 'test' ? S.sec : 'R' + S.rv;
        const sc = right / n, t = ST.tests[key] || { best: 0, n: 0 };
        t.last = sc; t.best = Math.max(t.best || 0, sc); t.n = (t.n || 0) + 1; t.t = Date.now();
        ST.tests[key] = t; S.passed = sc >= PASS;
      }
      save(); saveSession();
    }
    go('#/result');
  }
  function renderResult() {
    const S = SESSION; if (!S || !S.finished) return go('#/practice');
    setHeader('Result', sessionBack(S)); setTab('practice');
    const n = S.ids.length, right = S.right, exam = S.mode === 'exam';
    let h = `<div class="card" style="text-align:center">`;
    if (exam) {
      h += `<div class="muted">Mock exam</div><div class="result-big ${S.passed ? 'pass' : 'fail'}">${right} / ${n}</div>
        <h2 class="${S.passed ? 'pass' : 'fail'}">${S.passed ? 'PASSED ✅' : 'NOT PASSED ❌'}</h2>
        <p class="muted small">Pass mark: ${S.need} correct${n < EXAM_N ? ` (scaled – only ${n} questions available)` : ''} · time used ${fmtClock(Math.min(EXAM_SECS, Math.round((S.ended - S.started) / 1000)))}</p>`;
    } else {
      const sc = right / n;
      h += `<div class="muted">${esc(S.title)}</div><div class="result-big ${sc >= PASS ? 'pass' : 'fail'}">${pct(sc)}</div><p>${right} of ${n} correct</p>`;
      if (S.mode === 'test') h += S.passed ? `<h2 class="pass">Section ${S.sec} completed ✅</h2>` : `<p class="fail"><b>Not yet – you need 88% (like the real exam).</b> Review your mistakes and try again.</p>`;
      if (S.mode === 'review') h += S.passed ? `<h2 class="pass">Review ${S.rv} completed ✅</h2>` : `<p class="fail"><b>Not yet – you need 88%.</b> Read the summary again, practise your mistakes and try again.</p>`;
    }
    const nm = mistakeIds().length;
    const mbtn = S.mode === 'review' ? `data-rv="${S.rv}"` : S.sec ? `data-sec="${S.sec}"` : '';
    h += `<div class="btn-row">${nm ? `<button class="btn primary" data-act="start-mistakes" ${mbtn}>🔁 Practise mistakes</button>` : ''}
      ${S.mode === 'test' ? `<button class="btn" data-act="start-test" data-sec="${S.sec}">↻ Try again</button>` : ''}
      ${S.mode === 'review' ? `<button class="btn" data-act="start-review" data-rv="${S.rv}">↻ Try again</button>` : ''}</div></div>`;
    if (exam) {
      const T = {};
      S.ids.forEach(id => { if (!(S.ans[id] && S.ans[id].ok)) { const t = Q[id].topic; T[t] = (T[t] || 0) + 1; } });
      const tl = Object.entries(T).sort((x, y) => y[1] - x[1]);
      if (tl.length) h += `<div class="card"><h2>Topics with mistakes</h2>${tl.map(([t, k]) => `<div class="trow"><span>${esc(DATA.topics[t] || t)}</span><b>${k}</b></div>`).join('')}
        <p class="small muted" style="margin:8px 0 0">Like the real CBR exam: afterwards you get a summary of the topics where you made mistakes.</p></div>`;
    }
    const list = exam ? S.ids : S.ids.filter(id => !(S.ans[id] && S.ans[id].ok));
    if (list.length) {
      h += `<div class="section-title">${exam ? 'All questions – review' : 'Your wrong answers'}</div>`;
      list.forEach((id, k) => {
        const q = Q[id], a = S.ans[id], ok = !!(a && a.ok);
        const c = makeCtx('res-' + k, q, { mode: 'result', ord: S.order[id] || null, v: a ? clone(a.v) : undefined, locked: true });
        h += `<div class="card review-item ${ok ? 'ok' : 'bad'}">${exam ? `<div class="small muted">Question ${S.ids.indexOf(id) + 1}${S.flag && S.flag[id] ? ' · 🚩 marked' : ''}</div>` : ''}<div id="${c.id}">${qHTML(c)}</div></div>`;
      });
    } else h += `<p class="empty">No wrong answers – perfect! 🎉</p>`;
    view(h);
  }
  let TIMER = null;
  function startTimer() {
    stopTimer();
    const tick = () => {
      if (!SESSION || SESSION.finished) return stopTimer();
      const left = Math.max(0, Math.round((SESSION.deadline - Date.now()) / 1000)), el = $('#timer');
      if (el) { el.textContent = '⏱ ' + fmtClock(left); el.classList.toggle('low', left < 300); }
      if (left <= 0) { stopTimer(); toast('Time is up!'); finishSession(); }
    };
    tick(); TIMER = setInterval(tick, 1000);
  }
  function stopTimer() { if (TIMER) { clearInterval(TIMER); TIMER = null; } }

  // ------------------------------------------------------------------ PRACTICE
  function renderPractice() {
    setHeader('Practice', null, gear); setTab('practice');
    const nm = mistakeIds().length;
    let h = `<div class="section-title">Section tests</div>`;
    DATA.sections.forEach(sec => {
      const t = ST.tests[sec.id];
      h += `<button class="row" data-act="start-test" data-sec="${sec.id}"><span class="ri">${sectionDone(sec.id) ? '✅' : '📝'}</span><span class="rt"><b>Section ${sec.id}: ${esc(sec.title)}</b><span>${sec.questions.length} questions · ${t ? 'best ' + pct(t.best) + ' · last ' + pct(t.last) : 'not taken yet'}</span></span><span class="rr">›</span></button>`;
    });
    if (DATA.reviews.length) {
      h += `<div class="section-title">Review tests (mixed)</div>`;
      DATA.reviews.forEach(rv => {
        const t = ST.tests['R' + rv.id];
        h += `<button class="row" data-act="start-review" data-rv="${rv.id}"><span class="ri">${reviewDone(rv.id) ? '✅' : '🔁'}</span><span class="rt"><b>Review ${rv.id} · ${rangeTxt(rv.sections)}</b><span>${rv.questions.length + rv.mix} questions · ${t ? 'best ' + pct(t.best) + ' · last ' + pct(t.last) : 'not taken yet'}</span></span><span class="rr">›</span></button>`;
      });
    }
    h += `<div class="section-title">Learn from mistakes</div>
      <a class="row" href="#/mistakes"><span class="ri">🔁</span><span class="rt"><b>My mistakes</b><span>Answer each one right twice to remove it</span></span>${nm ? `<span class="badge">${nm}</span>` : '<span class="badge ok">0</span>'}<span class="rr">›</span></a>
      <a class="row" href="#/progress"><span class="ri">🎯</span><span class="rt"><b>Weak topics</b><span>See and practise the topics you miss most</span></span><span class="rr">›</span></a>
      <a class="row" href="#/cards"><span class="ri">🃏</span><span class="rt"><b>Flashcards</b><span>${DATA.cards.filter(c => ST.cards[c.id]).length} of ${DATA.cards.length} known</span></span><span class="rr">›</span></a>
      <div class="section-title">Final check</div>
      <a class="row" href="#/exam"><span class="ri">${examUnlocked() ? '⏱️' : '🔒'}</span><span class="rt"><b>Mock CBR exam</b><span>${examUnlocked() ? '50 questions · 30 min · pass with 44' : 'Unlocks after all ' + DATA.total + ' sections and ' + DATA.plan.length + ' reviews'}</span></span><span class="rr">›</span></a>`;
    view(h);
  }
  function renderMistakes() {
    setHeader('My mistakes', '#/practice'); setTab('practice');
    const ids = mistakeIds();
    let h = `<div class="card"><p style="margin:0 0 10px">Questions you answered wrong are collected here. Answer one correctly <b>2 times in a row</b> and it leaves the list.</p>
      <button class="btn primary block" data-act="start-mistakes" ${ids.length ? '' : 'disabled'}>🔁 Practise all (${ids.length})</button></div>`;
    if (!ids.length) { view(h + `<p class="empty">No mistakes right now 🎉<br>Wrong answers from tests and the exam will appear here.</p>`); return; }
    const group = (title, list, attr) => {
      if (!list.length) return '';
      return `<div class="section-title" style="display:flex;justify-content:space-between;align-items:center">${title} (${list.length})<button class="chip" data-act="start-mistakes" ${attr}>Practise ›</button></div>` +
        list.map(id => { const m = ST.mistakes[id], q = Q[id]; return `<div class="row" style="cursor:default"><span class="ri small">${m.streak >= 1 ? '●○' : '○○'}</span><span class="rt"><b style="font-weight:500">${esc(strip(q.q).slice(0, 110))}${q.q.length > 110 ? '…' : ''}</b><span>${esc(DATA.topics[q.topic] || '')}</span></span></div>`; }).join('');
    };
    DATA.sections.forEach(sec => { h += group(`Section ${sec.id}`, ids.filter(id => Q[id].sec === sec.id), `data-sec="${sec.id}"`); });
    DATA.reviews.forEach(rv => { h += group(`Review ${rv.id}`, ids.filter(id => Q[id].rv === rv.id), `data-rvq="${rv.id}"`); });
    view(h);
  }

  // flashcards
  let CQ = null, CFLIP = false, CFILTER = 'todo', CSEC = 0;
  function buildDeck() {
    let list = CFILTER === 'todo' ? DATA.cards.filter(c => !ST.cards[c.id]) : CFILTER === 'nl' ? DATA.cards.filter(c => c.word) : DATA.cards;
    if (CSEC) list = list.filter(c => c.sec === CSEC);
    CQ = shuffle(list.map(c => c.id)); CFLIP = false;
  }
  function renderCards() {
    setHeader('Flashcards', '#/practice'); setTab('practice');
    if (!CQ) buildDeck();
    const known = DATA.cards.filter(c => ST.cards[c.id]).length;
    const chip = (f, label) => `<button class="chip" data-act="card-filter" data-f="${f}" style="${CFILTER === f ? '' : 'opacity:.55'}">${label}</button>`;
    const secs = [...new Set(DATA.cards.map(c => c.sec))].sort((a, b) => a - b);
    const opts = `<option value="0">All sections</option>` + secs.map(n => `<option value="${n}" ${CSEC === n ? 'selected' : ''}>Section ${n}${n === 13 ? ' – dashboard lights' : n === 14 ? ' – all signs' : ''} (${DATA.cards.filter(c => c.sec === n).length})</option>`).join('');
    let h = `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;flex-wrap:wrap"><span class="muted small">${known} of ${DATA.cards.length} known</span>
      <span>${chip('todo', 'Not known')} ${chip('nl', '🇳🇱 Dutch words')} ${chip('all', 'All')}</span></div>
      <select id="card-sec" class="cardsec" aria-label="Which section">${opts}</select>`;
    if (!CQ.length) {
      h += `<div class="card empty">${CFILTER === 'todo' ? 'You know all the cards 🎉' : 'No cards'}<div class="btn-row"><button class="btn" data-act="card-filter" data-f="all">Review all</button><button class="btn" data-act="card-reset">Reset</button></div></div>`;
      view(h); return;
    }
    const c = DATA.cards.find(x => x.id === CQ[0]);
    const front = c.img ? imgTag(c.img, false) : `<div class="fc-word"><span>🇳🇱</span>${esc(c.word)}</div>`;
    h += `<div class="card fc" data-act="flip">${front}`;
    h += CFLIP ? `<div class="fc-back"><h2>${esc(c.title)}</h2><p style="margin:0">${fmt(c.text)}</p><div style="margin-top:8px">${bookChip(c.p)}</div></div>`
      : `<div class="hint">${c.img ? 'What does this mean?' : 'What does this Dutch word mean?'} Tap to see the answer</div>`;
    h += `</div><div class="muted small" style="text-align:center;margin-bottom:8px">${CQ.length} card(s) left in this round</div>`;
    h += CFLIP ? `<div class="btn-row"><button class="btn" data-act="card-again">↻ Again</button><button class="btn primary" data-act="card-know">✓ I knew it</button></div>`
      : `<button class="btn primary block" data-act="flip">Show answer</button>`;
    view(h);
  }
  ACT.flip = () => { CFLIP = !CFLIP; renderCards(); };
  document.addEventListener('change', e => { if (e.target && e.target.id === 'card-sec') { CSEC = +e.target.value; buildDeck(); renderCards(); } });
  ACT['card-again'] = () => { const id = CQ.shift(); CQ.splice(Math.min(3, CQ.length), 0, id); CFLIP = false; renderCards(); };
  ACT['card-know'] = () => { ST.cards[CQ.shift()] = Date.now(); save(); CFLIP = false; renderCards(); };
  ACT['card-filter'] = el => { CFILTER = el.dataset.f; buildDeck(); renderCards(); };
  ACT['card-reset'] = () => { if (!confirm('Mark all flashcards as not known?')) return; ST.cards = {}; save(); CFILTER = 'todo'; buildDeck(); renderCards(); };

  // mock exam
  function renderExam() {
    setHeader('Mock CBR exam', '#/practice'); setTab('practice');
    const un = examUnlocked(), pool = DATA.questions.length;
    let h = `<div class="card"><h2>Like the real CBR exam</h2><ul style="margin:6px 0 0;padding-left:1.2em">
      <li><b>50</b> random questions, <b>30 minutes</b>, pass with <b>44</b> correct (max 6 mistakes)</li>
      <li>Question types: multiple choice, yes/no, type a number, tap on the picture, put in order, more than one answer</li>
      <li>You can go back, change answers and mark questions 🚩 (☰ = overview)</li>
      <li>No feedback during the exam – results, topics with mistakes and explanations at the end</li></ul></div>`;
    if (!un) {
      h += `<div class="card" style="text-align:center"><div style="font-size:2rem">🔒</div><p>The mock exam unlocks when all <b>${DATA.total}</b> sections and <b>${DATA.plan.length}</b> reviews are done (${doneCount()} of ${DATA.total} sections, ${reviewsDone()} of ${DATA.plan.length} reviews now).</p>
        <p class="small muted">Want to try it now? Turn on "Unlock the mock exam early" in Settings.</p><a class="btn" href="#/settings">⚙️ Settings</a></div>`;
    } else {
      if (pool < EXAM_N) h += `<p class="small muted">Only ${pool} questions are in the app so far, so this exam uses ${pool} questions and the pass mark is scaled to ${Math.ceil(pool * EXAM_PASS / EXAM_N)}.</p>`;
      h += `<button class="btn primary block" data-act="start-exam">▶ Start the exam</button>`;
    }
    h += `<div class="card" style="margin-top:12px"><h2>About the real theory test</h2><ul style="margin:6px 0 0;padding-left:1.2em" class="small">
      <li>Be there about 15 minutes early with a valid ID and your booking number.</li>
      <li>The real exam also has short video clips (about 5 seconds) – practise those on the CBR website or a practice site.</li>
      <li>In the English exam these words stay Dutch: <b>APK</b> (MOT), <b>autoweg</b> (highway), <b>brommobiel</b> (microcar), <b>erf</b> (home zone), <b>snorfiets</b> (motorised bicycle).</li>
      <li>Your result is valid for <b>1.5 years</b> – pass the practical test in that time.</li></ul>
</div>`;
    if (ST.exams.length) {
      h += `<div class="section-title">Your results</div>`;
      ST.exams.slice().reverse().forEach(x => { h += `<div class="row" style="cursor:default"><span class="ri">${x.passed ? '✅' : '❌'}</span><span class="rt"><b>${x.right} / ${x.n}</b><span>${fmtDate(x.t)} · ${fmtClock(Math.min(x.secs, EXAM_SECS))} min</span></span></div>`; });
    }
    view(h);
  }

  // ------------------------------------------------------------------ PROGRESS & SETTINGS
  function topicStats() {
    const T = {};
    Object.entries(ST.qstats).forEach(([id, s]) => {
      const q = Q[id]; if (!q) return;
      const t = T[q.topic] || (T[q.topic] = { n: 0, ok: 0 }); t.n += s.n; t.ok += s.ok;
    });
    return Object.entries(T).map(([k, v]) => ({ k, n: v.n, ok: v.ok, acc: v.ok / v.n })).sort((a, b) => a.acc - b.acc);
  }
  function renderProgress() {
    setHeader('Progress', null, gear); setTab('progress');
    let n = 0, ok = 0; Object.entries(ST.qstats).forEach(([id, s]) => { if (Q[id]) { n += s.n; ok += s.ok; } });
    const nm = mistakeIds().length;
    let h = `<div class="stat-grid"><div class="stat"><b>${doneCount()}/${DATA.total}</b><span>sections</span></div>
      <div class="stat"><b>${reviewsDone()}/${DATA.plan.length}</b><span>reviews</span></div><div class="stat"><b>${n ? pct(ok / n) : '–'}</b><span>correct (${n})</span></div></div>
      <div class="section-title">Sections & reviews</div>`;
    flowItems().forEach(it => { h += it.t === 's' ? sectionRow(it.id) : reviewRow(it.id); });
    const ts = topicStats().filter(t => t.n >= 3);
    h += `<div class="section-title">Weak topics</div>`;
    if (!ts.length) h += `<p class="muted small">Answer some test questions first – topics appear after 3 answers.</p>`;
    else ts.slice(0, 8).forEach(t => {
      const weak = t.acc < 0.8;
      h += `<div class="row" style="cursor:default"><span class="ri">${weak ? '⚠️' : '✅'}</span><span class="rt"><b>${esc(DATA.topics[t.k] || t.k)}</b><span>${pct(t.acc)} correct (${t.ok}/${t.n})</span>
        <div class="pbar" style="margin-top:6px"><i style="width:${t.acc * 100}%;background:${weak ? 'var(--bad)' : 'var(--ok)'}"></i></div></span>
        <button class="chip" data-act="start-topic" data-topic="${esc(t.k)}">Practise</button></div>`;
    });
    h += `<div class="section-title">Other</div>
      <a class="row" href="#/mistakes"><span class="ri">🔁</span><span class="rt"><b>My mistakes</b><span>${nm} to fix</span></span><span class="rr">›</span></a>
      <a class="row" href="#/cards"><span class="ri">🃏</span><span class="rt"><b>Flashcards</b><span>${DATA.cards.filter(c => ST.cards[c.id]).length} of ${DATA.cards.length} known</span></span><span class="rr">›</span></a>
      <a class="row" href="#/exam"><span class="ri">⏱️</span><span class="rt"><b>Mock exams</b><span>${ST.exams.length ? ST.exams.length + ' taken · best ' + Math.max(...ST.exams.map(x => x.right)) + '/' + ST.exams[0].n : 'none yet'}</span></span><span class="rr">›</span></a>
      <div class="section-title">Backup</div>
      <div class="card"><p class="small" style="margin:0 0 10px">Your progress is saved only on this phone. Save a backup file now and then (e.g. to Google Drive or send it to yourself).${ST.lastExport ? ` Last backup: ${fmtDate(ST.lastExport)}.` : ''}</p>
      <div class="btn-row"><button class="btn" data-act="export">💾 Save backup</button><button class="btn" data-act="import">📂 Restore</button></div>
      <input type="file" id="importfile" accept="application/json,.json" hidden></div>`;
    view(h);
    $('#importfile').addEventListener('change', importBackup);
  }
  function renderSettings() {
    setHeader('Settings', '#/progress'); setTab('progress');
    let h = `<div class="card"><h2>Offline</h2><div id="off-settings" class="small"></div>
      <div class="btn-row"><button class="btn small" data-act="check-update">Check for update</button></div></div>
      <div class="card"><h2>Storage</h2><div id="storage-info" class="small muted">Checking…</div></div>
      <div class="card"><label class="switch"><span><b>Unlock the mock exam early</b><br><span class="small muted">Normally it unlocks after all ${DATA.total} sections and ${DATA.plan.length} reviews.</span></span>
        <input type="checkbox" id="exam-early" ${ST.settings.examEarly ? 'checked' : ''}></label></div>
      <div class="card"><h2>Security</h2><p class="small muted" style="margin:0 0 10px">The book content is encrypted. The app asks for the password every time it starts.</p>
        <button class="btn block" data-act="lock">🔒 Lock now</button></div>
      <div class="card"><h2>Reset</h2><p class="small muted" style="margin:0 0 10px">Deletes all progress on this phone (make a backup first).</p>
        <button class="btn block" data-act="reset" style="color:var(--bad)">Delete all progress</button></div>
      <p class="small muted" style="text-align:center">Theory B · version ${esc(VERSION)} · ${DATA.sections.length} of ${DATA.total} sections · ${DATA.questions.length} test questions</p>`;
    view(h); updateOfflineUI();
    $('#exam-early').addEventListener('change', e => { ST.settings.examEarly = e.target.checked; save(); toast(e.target.checked ? 'Mock exam unlocked' : 'Mock exam locked again'); });
    (async () => {
      let txt = '';
      try {
        const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
        const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
        txt = `${persisted ? '✅ Protected: the phone will not delete the app data on its own.' : '⚠️ Not protected yet – install the app to the home screen and open it a few times.'}`;
        if (est) txt += `<br>Used: ${(est.usage / 1048576).toFixed(1)} MB`;
      } catch (e) { txt = 'Not available'; }
      if ($('#storage-info')) $('#storage-info').innerHTML = txt;
    })();
  }
  ACT.lock = () => { location.hash = ''; location.reload(); };
  ACT.reset = () => {
    if (!confirm('Delete ALL progress on this phone?')) return;
    if (!confirm('Are you sure? This cannot be undone.')) return;
    ST = defState(); save(); SESSION = null; saveSession(); toast('Progress deleted'); go('#/');
  };
  ACT['check-update'] = async () => {
    if (!REG) { toast('Offline mode is not available'); return; }
    try { await REG.update(); toast(REG.installing || REG.waiting ? 'Downloading the new version…' : 'You have the latest version'); }
    catch (e) { toast('No internet – try again later'); }
  };
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  ACT.export = async () => {
    ST.lastExport = Date.now(); save();
    const data = { app: 'theory-b', v: 1, exported: new Date().toISOString(), version: VERSION, state: ST };
    const name = `theory-b-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    try {
      const file = new File([blob], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Theory B backup' }); toast('Backup shared'); renderProgress(); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    download(blob, name); toast('Backup saved to Downloads'); renderProgress();
  };
  ACT.import = () => $('#importfile').click();
  function importBackup(e) {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const d = JSON.parse(r.result);
        if (d.app !== 'theory-b' || !d.state || d.state.v !== 1) throw new Error('bad');
        if (!confirm(`Restore the backup from ${fmtDate(d.exported)}? Your current progress on this phone will be replaced.`)) return;
        ST = Object.assign(defState(), d.state); save(); toast('Backup restored ✓'); go('#/progress'); route();
      } catch (err) { toast('⚠ This is not a valid backup file'); }
    };
    r.readAsText(f);
  }

  // ------------------------------------------------------------------ service worker & offline status
  let REG = null, UPDATING = false, DEFERRED_INSTALL = null, OFF = { state: 'checking' };
  function offlineHTML(detail) {
    const v = OFF.version ? ` · ${esc(String(OFF.version).split('-')[0])}` : '';
    if (OFF.state === 'ready') return `✅ Ready offline${v}${detail ? '<br><span class="muted">Everything is saved on this phone. It works in airplane mode.</span>' : ''}`;
    if (OFF.state === 'loading') {
      const p = OFF.total ? OFF.bytes / OFF.total : 0;
      return `⬇️ Saving for offline use… ${pct(p)} – keep the app open with internet<div class="pbar"><i style="width:${p * 100}%"></i></div>`;
    }
    if (OFF.state === 'unsupported' || OFF.state === 'error') return '⚠️ Offline mode is not available in this browser. Use Chrome.';
    return 'Checking offline status…';
  }
  function updateOfflineUI() {
    const a = $('#lock-offline'); if (a) a.innerHTML = offlineHTML(false);
    const b = $('#off-home'); if (b) b.innerHTML = offlineHTML(false);
    const c = $('#off-settings'); if (c) c.innerHTML = offlineHTML(true);
  }
  function askStatus() {
    return new Promise(res => {
      const t = REG && REG.active; if (!t) return res(null);
      const ch = new MessageChannel(), timer = setTimeout(() => res(null), 4000);
      ch.port1.onmessage = e => { clearTimeout(timer); res(e.data); };
      t.postMessage({ type: 'status' }, [ch.port2]);
    });
  }
  async function pollStatus() {
    const s = await askStatus();
    if (s) { OFF = { state: s.missing === 0 ? 'ready' : 'loading', bytes: s.bytes, total: s.total, version: s.version }; updateOfflineUI(); }
    if (!s || s.missing) setTimeout(pollStatus, 2500);
  }
  async function setupSW() {
    if (!('serviceWorker' in navigator)) { OFF = { state: 'unsupported' }; updateOfflineUI(); return; }
    navigator.serviceWorker.addEventListener('message', e => {
      const m = e.data || {};
      if (m.type === 'progress') {
        OFF = { state: m.done >= m.files ? 'ready' : 'loading', bytes: m.bytes, total: m.total, version: m.version };
        updateOfflineUI();
      }
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (UPDATING) location.reload(); });
    try {
      REG = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      if (REG.waiting && navigator.serviceWorker.controller) $('#update').hidden = false;
      REG.addEventListener('updatefound', () => {
        const w = REG.installing; if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) $('#update').hidden = false; });
      });
    } catch (e) { OFF = { state: 'error' }; updateOfflineUI(); return; }
    pollStatus();
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); DEFERRED_INSTALL = e; if (DATA && (location.hash || '#/') === '#/') renderHome(); });
  ACT.install = async () => {
    if (!DEFERRED_INSTALL) return;
    DEFERRED_INSTALL.prompt();
    try { await DEFERRED_INSTALL.userChoice; } catch (e) { }
    DEFERRED_INSTALL = null; route();
  };

  // ------------------------------------------------------------------ start
  async function init() {
    setupSW();
    const pw = $('#pw'), msg = $('#lock-msg'), btn = $('#unlock-btn');
    getMeta().then(m => { if (m.numeric) pw.setAttribute('inputmode', 'numeric'); }).catch(() => { });
    updateOfflineUI();
    $('#unlock-form').addEventListener('submit', async e => {
      e.preventDefault();
      if (!pw.value) { msg.textContent = 'Enter your password'; return; }
      btn.disabled = true; btn.textContent = 'Unlocking…'; msg.textContent = '';
      try {
        await unlock(pw.value);
        pw.value = '';
        $('#lock').hidden = true; $('#app').hidden = false;
        window.addEventListener('hashchange', () => { navCount++; route(); });
        route();
        try { if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) navigator.storage.persist(); } catch (_) { }
      } catch (err) {
        msg.textContent = err.message === 'wrong' ? 'Wrong password – try again' :
          err.message === 'offline' || err.message === 'meta' ? 'The app is not saved on this phone yet. Connect to the internet once.' : 'Something went wrong: ' + err.message;
        pw.select();
      } finally { btn.disabled = false; btn.textContent = 'Unlock'; }
    });
    setTimeout(() => pw.focus(), 50);
  }
  init();
})();
