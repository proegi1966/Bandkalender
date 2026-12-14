
(function () {
  const $ = id => document.getElementById(id);
  const pad = n => String(n).padStart(2, '0');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

  let BAND = [];                               // kommt vom Server (api/shared/lib.js)
  const AX0 = 8 * 60, AX1 = 24 * 60;          // Zeitachse 08–24 Uhr
  const MIN_MATCH = 30;                         // Match erst ab 30 Minuten

  const store = {
    get(k, d) { try { const v = localStorage.getItem('bk_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('bk_' + k, JSON.stringify(v)); } catch (e) {} }
  };

  const T = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const hm = m => (m >= 1440 ? '24:00' : pad(Math.floor(m / 60)) + ':' + pad(m % 60));
  // ---------- Zugang: persönlicher Schlüssel aus dem Link (?k=…), danach im Gerät gemerkt ----------
  (function takeKey() {
    try {
      const u = new URL(location.href), k = u.searchParams.get('k');
      if (k) { store.set('key', k); u.searchParams.delete('k'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash); }
    } catch (e) {}
  })();
  const KEY = store.get('key', '');

  const state = {
    me: 0, master: false, loaded: false,
    m0: (() => { const t = new Date(); return t.getFullYear() * 12 + t.getMonth(); })(),
    view: store.get('view', 'q'),
    yv: new Date().getFullYear(),
    entries: [], events: [],
    seen: store.get('seen', null)
  };
  const isMaster = () => state.master;
  const viewer = () => isMaster() ? 'master' : String(state.me);
  if (!state.seen) { state.seen = { ts: Date.now(), ids: [] }; store.set('seen', state.seen); }   // beim allerersten Öffnen ist nichts „neu“
  function isNew(x) { return (x.ts || 0) > state.seen.ts && x.by !== viewer() && state.seen.ids.indexOf(x.id) < 0; }
  function newItems() { return state.entries.filter(isNew).map(e => ({ k: 'e', x: e })).concat(state.events.filter(isNew).map(e => ({ k: 'v', x: e }))); }
  function markSeen(ids) { state.seen.ids = state.seen.ids.concat(ids); store.set('seen', state.seen); }
  function markAllSeen() { state.seen = { ts: Date.now(), ids: [] }; store.set('seen', state.seen); }

  // ---------- Server ----------
  async function api(path, body) {
    const r = await fetch('/api/' + path, {
      method: body ? 'POST' : 'GET', cache: 'no-store',
      headers: Object.assign({ 'x-band-key': KEY }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { const err = new Error(j.error || ('Fehler ' + r.status)); err.status = r.status; throw err; }
    return j;
  }
  function take(j) {
    BAND = j.band; if (!(state.loaded && j.master)) state.me = j.me; state.master = !!j.master; state.entries = j.entries || []; state.events = j.events || [];
    if (!state.loaded) { state.loaded = true; }
  }
  function setStatus(msg, err) { $('status').innerHTML = msg ? '<span class="' + (err ? 'warn' : '') + '">' + esc(msg) + '</span>' : ''; }
  let busy = false;
  async function reload(quiet) {
    if (busy || !KEY) return;
    try { take(await api('data')); setStatus(''); render(); }
    catch (e) { if (e.status === 401) { store.set('key', ''); renderLogin(e.message); } else setStatus('Keine Verbindung – ' + e.message, true); }
  }
  async function send(body) {
    busy = true;
    try { const j = await api('save', body); take(j); render(); return j.saved; }
    finally { busy = false; }
  }
  function renderLogin(msg) {
    $('tabs').innerHTML = ''; ['btnAdd', 'btnWho', 'btnNew'].forEach(id => $(id).hidden = true);
    $('main').innerHTML = '<div class="login"><h1>Bandkalender</h1><p>' + esc(msg || 'Bitte öffne die App über deinen persönlichen Link.') + '</p><p>Den Link bekommst du von Boris.</p></div>';
  }
  const save = () => {};

  // ---------- Intervall-Rechnung ----------
  function merge(list) {
    const s = list.map(x => [x[0], x[1]]).sort((a, b) => a[0] - b[0]), out = [];
    for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push(x); }
    return out;
  }
  function minus(A, B) {
    let res = A;
    for (const [b0, b1] of B) {
      const nx = [];
      for (const [a0, a1] of res) {
        if (b1 <= a0 || b0 >= a1) { nx.push([a0, a1]); continue; }
        if (b0 > a0) nx.push([a0, b0]);
        if (b1 < a1) nx.push([b1, a1]);
      }
      res = nx;
    }
    return res;
  }
  function intersect(A, B) {
    const out = [];
    for (const [a0, a1] of A) for (const [b0, b1] of B) { const s = Math.max(a0, b0), e = Math.min(a1, b1); if (e > s) out.push([s, e]); }
    return merge(out);
  }
  function dayInfo(iso) {
    const es = state.entries.filter(e => e.date === iso);
    const per = BAND.map((_, k) => {
      const g = merge(es.filter(e => e.who === k && e.type === 'g').map(e => [e.from, e.to]));
      const r = merge(es.filter(e => e.who === k && e.type === 'r').map(e => [e.from, e.to]));
      return { g, r, eff: minus(g, r) };
    });
    // Wer nichts eingetragen hat, zählt nicht. Wer nur „kann nicht“ eingetragen hat, ist außerhalb dieser Zeiten frei.
    // Optionale Mitglieder (Paulette) zählen für den Match nicht und erzeugen keinen roten Strich.
    const core = per.filter((_, k) => !BAND[k].opt);
    const gs = core.filter(p => p.g.length), open = per.map((p, k) => (!BAND[k].opt && !p.g.length && !p.r.length) ? k : -1).filter(k => k >= 0);
    let match = gs.length >= 2 ? [[0, 1440]] : [];
    core.forEach(p => { if (p.g.length) match = intersect(match, p.eff); else if (p.r.length) match = minus(match, p.r); });
    match = match.filter(m => m[1] - m[0] >= MIN_MATCH);
    // Füllstand: wie viele können wann (15-Minuten-Raster)
    const lvl = [];
    for (let t = AX0; t < AX1; t += 15) {
      let n = 0, red = false;
      per.forEach((p, k) => { if (p.eff.some(([a, b]) => a <= t && b >= t + 15)) n++; if (!BAND[k].opt && p.r.some(([a, b]) => a <= t && b >= t + 15)) red = true; });
      lvl.push({ t, n, red });
    }
    const ev = state.events.filter(e => e.date === iso);
    const yes = per.map((p, k) => p.g.length ? k : -1).filter(k => k >= 0), no = per.map((p, k) => (!p.g.length && p.r.length) ? k : -1).filter(k => k >= 0);
    return { es, per, match, open, gs: gs.length, lvl, ev, yes, no };
  }

  // ---------- Darstellung ----------
  const pct = m => ((Math.min(Math.max(m, AX0), AX1) - AX0) / (AX1 - AX0) * 100);
  const span = (a, b) => 'left:' + pct(a).toFixed(2) + '%;width:' + Math.max(pct(b) - pct(a), .6).toFixed(2) + '%';
  function gridLines(cls) {
    let h = '';
    for (let t = AX0 + 120; t < AX1; t += 120) h += '<i class="hl' + (t % 360 === 0 ? ' big' : '') + '" style="left:' + pct(t) + '%"></i>';
    return h;
  }
  function miniTimeline(info) {
    const n = BAND.length, lh = 100 / n;
    let h = '<span class="tl">' + gridLines();
    info.per.forEach((p, k) => {
      const top = 'top:calc(' + (k * lh).toFixed(3) + '% + .5px);height:calc(' + lh.toFixed(3) + '% - 1px);';
      p.g.forEach(([a, b]) => { h += '<i class="tb g" style="' + top + span(a, b) + '"></i>'; });
      p.r.forEach(([a, b]) => { h += '<i class="tb r' + (BAND[k].opt ? ' opt' : '') + '" style="' + top + span(a, b) + '"></i>'; });
    });
    info.match.forEach(([a, b]) => { h += '<i class="match" style="' + span(a, b) + '" title="Alle: ' + hm(a) + '–' + hm(b) + '"></i>'; });
    return h + '</span>';
  }
  function fillTimeline(info) {
    const n = BAND.length;
    let h = '<span class="tl fl">' + gridLines(), i = 0;
    while (i < info.lvl.length) {
      let j = i; while (j + 1 < info.lvl.length && info.lvl[j + 1].n === info.lvl[i].n) j++;
      const c = info.lvl[i].n;
      if (c) h += '<i class="lv" style="' + span(info.lvl[i].t, info.lvl[j].t + 15) + ';height:' + (c / n * 100).toFixed(1) + '%;opacity:' + (0.35 + 0.65 * c / n).toFixed(2) + '"></i>';
      i = j + 1;
    }
    i = 0;
    while (i < info.lvl.length) {
      if (!info.lvl[i].red) { i++; continue; }
      let j = i; while (j + 1 < info.lvl.length && info.lvl[j + 1].red) j++;
      h += '<i class="rd" style="' + span(info.lvl[i].t, info.lvl[j].t + 15) + '"></i>';
      i = j + 1;
    }
    info.match.forEach(([a, b]) => { h += '<i class="match" style="' + span(a, b) + '"></i>'; });
    h += '</span>';
    const lab = info.match.length ? info.match.map(([a, b]) => hm(a).replace(':00', '') + '–' + hm(b).replace(':00', '')).join(' · ') : '';
    return h + '<span class="mlab">' + lab + '</span>';
  }
  function evLabel(e) { return (e.from != null ? hm(e.from) + (e.to != null ? '–' + hm(e.to) : '') + ' ' : '') + e.title; }
  function evTail(info) {
    return '<span class="evs">' + info.ev.map(e => '<span class="ev">★ ' + esc(evLabel(e)) + '</span>').join('') + '</span>' +
      ((info.yes.length || info.no.length) ? '<span class="evc"><b class="y">✓' + info.yes.length + '</b> <b class="n">✕' + info.no.length + '</b></span>' : '');
  }
  function chipsFor(info) {
    return info.per.map((p, k) => {
      const c = p.g.length && p.r.length ? 'cgr' : p.g.length ? 'cg' : p.r.length ? 'cr' : '';
      return '<span class="chip ' + c + (k === 0 ? ' bs' : '') + (k === state.me ? ' me' : '') + '"></span>';
    }).join('');
  }
  function iniHead() { return BAND.map((b, k) => '<span class="ini' + (k === state.me ? ' me' : '') + (b.opt ? ' opt' : '') + '"' + (b.opt ? ' title="optional"' : '') + '>' + esc(b.ini) + '</span>').join(''); }
  const isoOf = (Y, m, d) => Y + '-' + pad(m + 1) + '-' + pad(d);
  function todayIso() { const t = new Date(); return isoOf(t.getFullYear(), t.getMonth(), t.getDate()); }
  function isoWeek(Y, m, d) {
    const t = new Date(Date.UTC(Y, m, d)); const dn = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - dn); const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil(((t - y0) / 86400000 + 1) / 7);
  }

  function renderTabs() {
    const a = state.m0, b = a + 2, Ya = Math.floor(a / 12), Yb = Math.floor(b / 12);
    $('tabs').innerHTML = '<button type="button" class="nav" data-nav="-1" aria-label="zurück">‹</button>' +
      '<button type="button" class="today-btn" data-nav="0">Heute</button>' +
      '<button type="button" class="nav" data-nav="1" aria-label="weiter">›</button>' +
      '<span class="seg"><button type="button" data-v="q" aria-pressed="' + (state.view === 'q') + '">3 Monate</button><button type="button" data-v="y" aria-pressed="' + (state.view === 'y') + '">Jahr</button></span>';
    $('yearLbl').textContent = state.view === 'y' ? state.yv : '';
    $('btnWho').textContent = isMaster() ? 'Master: ' + BAND[state.me].name + ' ▾' : BAND[state.me].name;
    $('btnWho').title = isMaster() ? 'Eintragen als … / Links' : '';
    $('btnWho').disabled = !isMaster();
    const n = newItems().length;
    $('btnNew').hidden = !n; $('btnNew').textContent = '🖕 ' + n + ' neu';
    ['btnAdd', 'btnWho'].forEach(id => $(id).hidden = false);
  }

  function renderYear(anim) {
    const Y = state.yv;
    let h = '<div class="qwrap"><div class="ygrid' + anim + '">';
    for (let m = 0; m < 12; m++) {
      h += '<div class="ycol"><div class="ymn">' + MON[m] + '</div><div class="mhead"><span class="sp"></span><span class="gap"></span>' + iniHead() + '</div>';
      const dim = new Date(Y, m + 1, 0).getDate();
      for (let d = 1; d <= 31; d++) {
        if (d > dim) { h += '<div class="row empty"></div>'; continue; }
        const iso = isoOf(Y, m, d), wd = new Date(Y, m, d).getDay(), info = dayInfo(iso);
        let cls = wd === 0 ? 'sun wkend' : '';
        if (iso === todayIso()) cls += ' today';
        // PR = alle Pflicht-Musiker (ohne Paulette) haben grün eingetragen, PRm = Match, aber noch nicht alle
        const core = BAND.filter(x => !x.opt).length, full = info.gs === core;
        const mk = info.ev.length ? '<span class="mk gig" title="' + esc(info.ev.map(evLabel).join(', ')) + '">Gig</span>'
          : info.match.length ? (full ? '<span class="mk pr" title="Probe – alle ' + core + ': ' : '<span class="mk prm" title="Probe möglich – ' + info.gs + ' von ' + core + ': ') + info.match.map(([a, b]) => hm(a) + '–' + hm(b)).join(', ') + '">' + (full ? 'PR' : 'PRm') + '</span>' : '<span class="mk"></span>';
        h += '<button type="button" class="row ' + cls + (d === 1 ? ' first' : '') + '" data-d="' + iso + '" aria-label="' + d + '. ' + MON[m] + (info.ev.length ? ', Gig' : info.match.length ? ', Probe möglich' : '') + '">' +
          '<span class="fer"></span><span class="lbl cell bs be">' + d + ' ' + WD[wd] + '</span><span class="gap"></span>' + chipsFor(info) + '<span class="gap"></span>' + mk + '</button>';
      }
      h += '</div>';
    }
    h += '</div></div><div class="legend"><span><i class="sw" style="background:var(--g-bg)"></i>kann</span><span><i class="sw" style="background:var(--r-bg)"></i>kann nicht</span>' +
      '<span><span class="mk gig" style="height:14px;line-height:14px">Gig</span> Sondertermin</span><span><span class="mk pr" style="height:14px;line-height:14px">PR</span> Probe (alle 5 können)</span><span><span class="mk prm" style="height:14px;line-height:14px">PRm</span> Probe möglich (Match, noch nicht alle eingetragen)</span><span>Tag antippen für Details</span></div>';
    $('main').innerHTML = h;
  }

  function render(dir) {
    renderTabs();
    const anim = dir ? ' slide' + (dir > 0 ? 'L' : 'R') : '';
    if (state.view === 'y') { renderYear(anim); return; }
    let h = '<div class="qwrap"><div class="qgrid' + anim + '">';
    for (let j = 0; j < 3; j++) {
      const abs = state.m0 + j, Y = Math.floor(abs / 12), m = abs % 12;
      h += '<div class="mcol"><div class="mhead"><span class="sp"></span><span class="gap"></span>' + iniHead() + '<span class="gap"></span><span class="mn">' + MON[m] + ' <span class="yr">' + Y + '</span></span></div>';
      const dim = new Date(Y, m + 1, 0).getDate();
      for (let d = 1; d <= 31; d++) {
        if (d > dim) { h += '<div class="row empty"></div>'; continue; }
        const iso = isoOf(Y, m, d), wd = new Date(Y, m, d).getDay(), info = dayInfo(iso);
        let cls = wd === 0 ? 'sun wkend' : '';
        if (iso === todayIso()) cls += ' today';
        const kw = wd === 1 && !info.es.length && !info.ev.length ? '<span class="kw">KW ' + isoWeek(Y, m, d) + '</span>' : '';
        h += '<button type="button" class="row ' + cls + (d === 1 ? ' first' : '') + '" data-d="' + iso + '" aria-label="' + d + '. ' + MON[m] + (info.match.length ? ', gemeinsame Zeit' : '') + '">' +
          '<span class="fer"></span><span class="lbl cell bs be">' + d + ' ' + WD[wd] + '</span><span class="gap"></span>' + chipsFor(info) +
          '<span class="gap"></span><span class="tail cell bs be">' + (info.es.concat(info.ev).some(isNew) ? '<span class="nw" title="neu">🖕</span>' : '') + (info.ev.length ? evTail(info) : info.es.length ? fillTimeline(info) : '') + kw + '</span></button>';
      }
      h += '</div>';
    }
    h += '</div></div>' +
      '<div class="legend"><span><i class="sw" style="background:var(--g-bg)"></i>kann (Zeitfenster)</span>' +
      '<span><i class="sw" style="background:var(--r-bg)"></i>kann nicht</span>' +
      '<span><i class="sw" style="background:linear-gradient(135deg,var(--g-bg) 50%,var(--r-bg) 50%)"></i>beides</span>' +
      '<span><span class="ev">★ Sondertermin</span> ✓ kann · ✕ kann nicht</span>' +
      '<span><b>Pa</b> optional (zählt nicht für den Match)</span>' +
      '<span><i class="sw" style="box-shadow:inset 0 0 0 2px var(--navy)"></i>Match: alle Eingetragenen können (ab 30 Min.)</span>' +
      '<span>Zeitleiste 8–24 Uhr: Höhe = wie viele können · roter Strich = jemand kann nicht</span><span>🖕 = neu seit deinem letzten Besuch</span></div>';
    $('main').innerHTML = h;
  }

  // ---------- Overlays ----------
  function overlay(html) {
    const el = $('sheet'); el.innerHTML = '<div class="panel">' + html + '</div>'; el.hidden = false;
    el.onclick = ev => { if (ev.target === el || ev.target.closest('[data-close]')) close(); };
  }
  function close() { const el = $('sheet'); el.hidden = true; el.innerHTML = ''; }
  const closeBtn = '<button type="button" class="close" data-close aria-label="Schließen">✕</button>';
  function longDate(iso) { const [Y, m, d] = iso.split('-').map(Number); return WDL[new Date(Y, m - 1, d).getDay()] + ', ' + d + '. ' + MON[m - 1] + ' ' + Y; }

  function bigTimeline(info, noMatch) {
    let h = '<div class="btl">';
    info.per.forEach((p, k) => {
      h += '<span class="nm' + (k === state.me ? ' me' : '') + '" style="grid-row:' + (k + 1) + '">' + esc(BAND[k].name) + (BAND[k].opt ? ' <em>opt.</em>' : '') + '</span>';
      h += '<span class="trk" style="grid-column:2;grid-row:' + (k + 1) + '">' + gridLines();
      p.g.forEach(([a, b]) => { h += '<i class="tb g" style="' + span(a, b) + '"></i>'; });
      p.r.forEach(([a, b]) => { h += '<i class="tb r' + (BAND[k].opt ? ' opt' : '') + '" style="' + span(a, b) + '"></i>'; });
      h += '</span>';
    });
    h += '<span class="nm" style="grid-row:7">Zusammen</span><span class="trk fl" style="grid-column:2;grid-row:7;height:30px">' + gridLines();
    info.lvl.forEach(l => { if (l.n) h += '<i class="lv" style="' + span(l.t, l.t + 15) + ';height:' + (l.n / BAND.length * 100).toFixed(1) + '%;opacity:' + (0.35 + 0.65 * l.n / BAND.length).toFixed(2) + '"></i>'; if (l.red) h += '<i class="rd" style="' + span(l.t, l.t + 15) + '"></i>'; });
    h += '</span>';
    h += '<span class="axis" style="grid-column:2;grid-row:8">';
    for (let t = AX0; t <= AX1; t += 120) h += '<span style="left:' + pct(t) + '%">' + (t / 60) + '</span>';
    h += '</span><span class="area">';
    if (!noMatch) info.match.forEach(([a, b]) => { h += '<i class="bigmatch" style="' + span(a, b) + '"></i>'; });
    return h + '</span></div>';
  }

  function openDay(iso) {
    const info = dayInfo(iso);
    const newIds = info.es.concat(info.ev).filter(isNew).map(x => x.id);
    let res;
    const openTxt = info.open.length ? '<small>Noch keine Angabe: ' + esc(info.open.map(k => BAND[k].name).join(', ')) + '</small>' : '';
    if (info.match.length) {
      const cnt = BAND.filter(x => !x.opt).length - info.open.length;
      res = '<div class="mres ok">' + (info.open.length ? 'Alle ' + cnt + ' Eingetragenen' : 'Alle') + ' können: ' + info.match.map(([a, b]) => hm(a) + '–' + hm(b) + ' Uhr').join(' und ') + openTxt + '</div>';
    } else if (info.gs < 2) {
      res = '<div class="mres no">Noch zu wenige Zeitfenster für einen Match' + openTxt + '</div>';
    } else {
      res = '<div class="mres no">Kein gemeinsamer Zeitraum (mind. 30 Min.)' + openTxt + '</div>';
    }
    if (info.ev.length) {
      const nm = ks => ks.map(k => BAND[k].name).join(', ') || '–';
      const openAll = info.per.map((p, k) => (!p.g.length && !p.r.length) ? k : -1).filter(k => k >= 0);
      res = '<div class="mres no" style="font-weight:500"><b style="color:#1B4A10">✓ Kann:</b> ' + esc(nm(info.yes)) + '<br><b style="color:#7A1010">✕ Kann nicht:</b> ' + esc(nm(info.no)) + '<br><b>Offen:</b> ' + esc(nm(openAll)) + '</div>';
    }
    const isAdmin = isMaster();
    const evHtml = info.ev.map(e => '<div class="evbox"><span>★ ' + esc(evLabel(e)) + '</span>' + (isAdmin ? '<span class="apact"><button type="button" class="mini" data-eedit="' + e.id + '" aria-label="Bearbeiten">✎</button><button type="button" class="mini" data-edel="' + e.id + '" aria-label="Löschen">🗑</button></span>' : '') + '</div>').join('');
    let list = '';
    info.es.slice().sort((a, b) => a.who - b.who || a.from - b.from).forEach(e => {
      list += '<div class="apl ent"><i class="dotc" style="background:var(--' + e.type + ')"></i>' +
        '<span class="t" style="width:auto;min-width:96px">' + hm(e.from) + '–' + hm(e.to) + '</span>' +
        '<span class="x">' + (newIds.indexOf(e.id) >= 0 ? '🖕 ' : '') + '<b>' + esc(BAND[e.who].name) + '</b> ' + (e.type === 'g' ? 'kann' : 'kann nicht') + (e.note ? ' · ' + esc(e.note) : '') + (e.grp ? '<small class="grp">Zeitraum ' + esc(grpSpan(e.grp)) + '</small>' : '') + '</span>' +
        (e.who === state.me || isMaster() ? '<span class="apact"><button type="button" class="mini" data-edit="' + e.id + '" aria-label="Bearbeiten">✎</button><button type="button" class="mini" data-del="' + e.id + '"' + (e.grp ? ' data-grp="' + e.grp + '"' : '') + ' aria-label="Löschen">🗑</button></span>' : '') + '</div>';
    });
    overlay('<div class="ph"><div><h2>' + longDate(iso) + '</h2><div class="sub">' + (info.ev.length ? 'Sondertermin – wer kann?' : 'Wer kann wann?') + '</div></div>' + closeBtn + '</div>' + evHtml +
      (info.es.length ? bigTimeline(info, info.ev.length > 0) : '') + res +
      (list ? '<div class="sec">EINTRÄGE</div>' + list : '<div class="hint">Noch keine Einträge an diesem Tag.</div>') +
      '<button type="button" class="primary" id="addHere">+ Mein Eintrag für diesen Tag</button>' +
      (isAdmin && !info.ev.length ? '<button type="button" class="secondary" id="evHere">★ Sondertermin anlegen</button>' : ''));
    $('addHere').onclick = () => openEntry(iso);
    if (newIds.length) { markSeen(newIds); render(); }
    if ($('evHere')) $('evHere').onclick = () => openEvent(iso);
    $('sheet').querySelectorAll('[data-edel]').forEach(b => b.onclick = async () => {
      if (b.dataset.sure) {
        let old; b.disabled = true;
        try { old = await send({ op: 'delEvent', id: b.dataset.edel }); } catch (e) { b.textContent = '⚠'; b.title = e.message; return; }
        askShare('❌ Sondertermin abgesagt: ' + sd(iso) + ' ' + evLabel(old), iso);
      }
      else { b.dataset.sure = '1'; b.textContent = 'Löschen?'; }
    });
    $('sheet').querySelectorAll('[data-eedit]').forEach(b => b.onclick = () => openEvent(iso, state.events.find(e => e.id === b.dataset.eedit)));
    $('sheet').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (b.dataset.sure) {
        let old; b.disabled = true;
        try { old = await send({ op: 'delEntry', id: b.dataset.del }); } catch (e) { b.textContent = '⚠'; b.title = e.message; return; }
        askShare('🎸 Bandkalender: Eintrag von ' + BAND[old.who].name + ' am ' + sd(iso) + ' (' + (old.type === 'g' ? 'kann' : 'kann nicht') + ', ' + rng(old) + ') gelöscht' + matchLine(iso), iso);
      }
      else {
        b.dataset.sure = '1'; b.textContent = b.dataset.grp ? 'nur Tag' : 'Löschen?';
        if (b.dataset.grp) {
          const g = document.createElement('button'); g.type = 'button'; g.className = 'mini'; g.textContent = 'ganzer Zeitraum';
          b.after(g);
          g.onclick = async () => {
            const span = grpSpan(b.dataset.grp); g.disabled = true; b.disabled = true;
            let r;
            try { r = await send({ op: 'delGroup', grp: b.dataset.grp }); } catch (e) { g.textContent = '⚠ ' + e.message; return; }
            const x = r.first;
            askShare('🎸 Bandkalender: Zeitraum von ' + BAND[x.who].name + ' (' + span + ', ' + (x.type === 'g' ? 'kann' : 'kann nicht') + ') gelöscht', iso);
          };
        }
      }
    });
    $('sheet').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openEntry(iso, state.entries.find(e => e.id === b.dataset.edit)));
  }

  function addDays(iso, n) { const [Y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(Y, m - 1, d + n)); return t.toISOString().slice(0, 10); }
  function dayDiff(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
  function grpSpan(g) { const ds = state.entries.filter(e => e.grp === g).map(e => e.date).sort(); return ds.length ? sd(ds[0]) + '–' + sd(ds[ds.length - 1]) : ''; }

  function openEntry(iso, ed) {
    const type = ed ? ed.type : 'g';
    const allDay = ed ? (ed.from <= AX0 && ed.to >= 1440) : false;
    overlay('<div class="ph"><div><h2>' + (ed ? 'Eintrag ändern' : 'Neuer Eintrag') + '</h2><div class="sub">für ' + esc(BAND[ed ? ed.who : state.me].name) + '</div></div>' + closeBtn + '</div>' +
      '<form class="tf" id="ef">' +
      '<div class="kind"><label class="g"><input type="radio" name="k" value="g"' + (type === 'g' ? ' checked' : '') + '>✓ Ich kann</label>' +
      '<label class="r"><input type="radio" name="k" value="r"' + (type === 'r' ? ' checked' : '') + '>✕ Ich kann nicht</label>' +
      (isMaster() && !ed ? '<label class="e"><input type="radio" name="k" value="e">★ Sondertermin</label>' : '') + '</div>' +
      '<div class="drow"><div class="fld"><label for="fd" id="fdl">Datum</label><input type="date" id="fd" value="' + (ed ? ed.date : iso) + '" required></div>' +
      (ed ? '' : '<button type="button" class="rbtn" id="frg" aria-pressed="false">Zeitraum</button>') + '</div>' +
      (ed ? '' : '<div class="fld" id="fd2w" hidden><label for="fd2">bis einschließlich</label><input type="date" id="fd2" value="' + addDays(iso, 1) + '"></div>') +
      '<label class="chk"><input type="checkbox" id="fa"' + (allDay ? ' checked' : '') + '> ganzer Tag</label>' +
      '<div class="two" id="ftimes"><div class="fld"><label for="ff">von</label><input type="time" id="ff" step="900" value="' + (ed ? hm(ed.from) : '17:00') + '"></div>' +
      '<div class="fld"><label for="ft">bis</label><input type="time" id="ft" step="900" value="' + (ed ? (ed.to >= 1440 ? '00:00' : hm(ed.to)) : '19:30') + '"></div></div>' +
      '<div class="fld"><label for="fn">Notiz (optional)</label><input id="fn" maxlength="60" value="' + (ed ? esc(ed.note) : '') + '" placeholder="z. B. Schicht, Urlaub"></div>' +
      '<div class="hint">„bis 00:00“ bedeutet Mitternacht. Mehrere Zeitfenster am selben Tag sind möglich.</div>' +
      '<div class="err" id="fe"></div><button class="primary" type="button" id="efSave">Speichern</button></form>');
    const sync = () => { $('ftimes').style.display = $('fa').checked ? 'none' : ''; };
    $('fa').onchange = sync; sync();
    if ($('frg')) $('frg').onclick = () => {
      const on = $('frg').getAttribute('aria-pressed') !== 'true';
      $('frg').setAttribute('aria-pressed', on); $('fd2w').hidden = !on; $('fdl').textContent = on ? 'vom' : 'Datum';
      if (on && $('fd2').value <= $('fd').value) $('fd2').value = addDays($('fd').value, 1);
      if (on && document.querySelector('input[name=k]:checked').value === 'r') { $('fa').checked = true; sync(); }
    };
    $('ef').querySelectorAll('input[name=k]').forEach(r => r.onchange = () => { if (r.value === 'e' && r.checked) openEvent($('fd').value || iso); });
    const doSave = async () => {
      const date = $('fd').value, k = document.querySelector('input[name=k]:checked').value;
      let from = AX0, to = 1440;
      if (!$('fa').checked) {
        if (!$('ff').value || !$('ft').value) { $('fe').textContent = 'Bitte von und bis angeben.'; return; }
        from = T($('ff').value); to = T($('ft').value); if (to === 0) to = 1440;
        if (to <= from) { $('fe').textContent = '„bis“ muss nach „von“ liegen.'; return; }
      }
      if (!date) { $('fe').textContent = 'Bitte ein Datum wählen.'; return; }
      const range = $('frg') && $('frg').getAttribute('aria-pressed') === 'true';
      if (range) {
        const date2 = $('fd2').value;
        if (!date2 || date2 <= date) { $('fe').textContent = '„bis“-Datum muss nach dem Startdatum liegen.'; return; }
        if (dayDiff(date, date2) > 92) { $('fe').textContent = 'Höchstens 3 Monate am Stück.'; return; }
        const btn = $('efSave'); btn.disabled = true; btn.textContent = 'Speichere …';
        let r;
        try { r = await send({ op: 'putRange', entry: { who: state.me, date, type: k, from, to, note: $('fn').value.trim() }, dateTo: date2 }); }
        catch (e) { $('fe').textContent = e.message; btn.disabled = false; btn.textContent = 'Speichern'; return; }
        const x = r.first;
        askShare('🎸 Bandkalender: ' + BAND[x.who].name + (x.type === 'g' ? ' kann' : ' kann nicht') + ' vom ' + sd(date) + ' bis ' + sd(date2) + ', ' + rng(x) + (x.note ? ' (' + x.note + ')' : ''), date);
        return;
      }
      const btn = $('efSave'); btn.disabled = true; btn.textContent = 'Speichere …';
      let rec;
      try { rec = await send({ op: 'putEntry', entry: { id: ed ? ed.id : undefined, who: ed ? ed.who : state.me, date, type: k, from, to, note: $('fn').value.trim() } }); }
      catch (e) { $('fe').textContent = e.message; btn.disabled = false; btn.textContent = 'Speichern'; return; }
      const who = BAND[rec.who].name;
      const txt = '🎸 Bandkalender: ' + who + (rec.type === 'g' ? ' kann' : ' kann nicht') + ' am ' + sd(date) + ', ' + rng(rec) + (rec.note ? ' (' + rec.note + ')' : '') + (ed ? ' (geändert)' : '') + matchLine(date);
      askShare(txt, date);
    };
    $('efSave').onclick = doSave;
    $('ef').onsubmit = ev => { ev.preventDefault(); doSave(); };
  }

  function openEvent(iso, ed) {
    overlay('<div class="ph"><div><h2>' + (ed ? 'Sondertermin ändern' : 'Neuer Sondertermin') + '</h2><div class="sub">z. B. Auftritt – die anderen können weiter grün/rot eintragen</div></div>' + closeBtn + '</div>' +
      '<form class="tf" id="vf">' +
      '<div class="fld"><label for="vt">Titel</label><input id="vt" maxlength="60" required value="' + (ed ? esc(ed.title) : '') + '" placeholder="Auftritt in der Funzel"></div>' +
      '<div class="fld"><label for="vd">Datum</label><input type="date" id="vd" required value="' + (ed ? ed.date : iso) + '"></div>' +
      '<div class="two"><div class="fld"><label for="vf1">Beginn (optional)</label><input type="time" id="vf1" step="900" value="' + (ed && ed.from != null ? hm(ed.from) : '') + '"></div>' +
      '<div class="fld"><label for="vf2">Ende (optional)</label><input type="time" id="vf2" step="900" value="' + (ed && ed.to != null ? (ed.to >= 1440 ? '00:00' : hm(ed.to)) : '') + '"></div></div>' +
      '<div class="err" id="ve"></div><button class="primary" type="button" id="vfSave">Speichern</button></form>');
    const doEvSave = async () => {
      const title = $('vt').value.trim(), date = $('vd').value;
      if (!title || !date) { $('ve').textContent = 'Bitte Titel und Datum angeben.'; return; }
      const f = $('vf1').value ? T($('vf1').value) : null; let t = $('vf2').value ? T($('vf2').value) : null;
      if (t === 0) t = 1440;
      if (f != null && t != null && t <= f) { $('ve').textContent = '„Ende“ muss nach „Beginn“ liegen.'; return; }
      const btn = $('vfSave'); btn.disabled = true; btn.textContent = 'Speichere …';
      let rec;
      try { rec = await send({ op: 'putEvent', event: { id: ed ? ed.id : undefined, date, title, from: f, to: t } }); }
      catch (e) { $('ve').textContent = e.message; btn.disabled = false; btn.textContent = 'Speichern'; return; }
      askShare('⭐ ' + (ed ? 'Sondertermin geändert' : 'Neuer Sondertermin') + ': ' + sd(date) + ' ' + evLabel(rec) + '\nBitte im Bandkalender eintragen, ob ihr könnt (grün/rot).', date);
    };
    $('vfSave').onclick = doEvSave;
    $('vf').onsubmit = ev => { ev.preventDefault(); doEvSave(); };
  }

  // ---------- WhatsApp-Hinweis ----------
  function sd(iso) { const [Y, m, d] = iso.split('-').map(Number); return WD[new Date(Y, m - 1, d).getDay()] + ' ' + pad(d) + '.' + pad(m) + '.'; }
  function rng(e) { return (e.from <= AX0 && e.to >= 1440) ? 'ganztägig' : hm(e.from) + '–' + hm(e.to); }
  function matchLine(iso) {
    const i = dayInfo(iso);
    if (i.ev.length) return '';
    return i.match.length ? '\n✅ Match: ' + i.match.map(([a, b]) => hm(a) + '–' + hm(b)).join(' und ') + ' Uhr' : '';
  }
  function askShare(text, iso) {
    text += '\n👉 ' + location.origin;
    overlay('<div class="ph"><div><h2>In WhatsApp-Gruppe melden?</h2><div class="sub">Gespeichert ✓ – willst du die Band informieren?</div></div>' + closeBtn + '</div>' +
      '<div class="fld"><label for="wt">Nachricht (änderbar)</label><textarea id="wt" rows="4" class="wtxt">' + esc(text) + '</textarea></div>' +
      '<a class="primary wa" id="waGo" href="#" target="_blank" rel="noopener">' +
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1 2.7.1.2 1.8 2.8 4.5 3.9 1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>' +
      'In WhatsApp senden</a>' +
      '<div class="hint">WhatsApp öffnet sich mit dem Text – dort eure Band-Gruppe auswählen und absenden.</div>' +
      '<button type="button" class="secondary" id="waNo">Nicht melden</button>');
    const upd = () => { $('waGo').href = 'https://wa.me/?text=' + encodeURIComponent($('wt').value); };
    $('wt').oninput = upd; upd();
    $('waGo').onclick = () => { try { navigator.clipboard && navigator.clipboard.writeText($('wt').value); } catch (e) {} setTimeout(() => { close(); if (iso) openDay(iso); }, 300); };
    $('waNo').onclick = () => { close(); if (iso) openDay(iso); };
  }

  function openNew() {
    const items = newItems().sort((a, b) => a.x.date < b.x.date ? -1 : 1);
    overlay('<div class="ph"><div><h2>🖕 Neu seit deinem letzten Besuch</h2><div class="sub">Tippen öffnet den Tag</div></div>' + closeBtn + '</div>' +
      items.map(it => '<button type="button" class="apl nwi" data-d="' + it.x.date + '"><span class="t" style="width:auto;min-width:78px">' + sd(it.x.date) + '</span><span class="x">' +
        (it.k === 'v' ? '★ ' + esc(evLabel(it.x)) : '<b>' + esc(BAND[it.x.who].name) + '</b> ' + (it.x.type === 'g' ? 'kann' : 'kann nicht') + ', ' + rng(it.x)) + '</span></button>').join('') +
      '<button type="button" class="primary" id="allSeen">Alles gesehen</button>');
    $('sheet').querySelectorAll('.nwi').forEach(b => b.onclick = () => openDay(b.dataset.d));
    $('allSeen').onclick = () => { markAllSeen(); close(); render(); };
  }
  function openWho() {
    overlay('<div class="ph"><div><h2>Master-App</h2><div class="sub">Eintragen als … (du kannst für alle eintragen und Sondertermine anlegen)</div></div>' + closeBtn + '</div>' +
      '<div class="pick">' + BAND.map((b, k) => '<button type="button" data-k="' + k + '" aria-pressed="' + (k === state.me) + '">' + esc(b.name) + (b.admin ? ' ★' : '') + '</button>').join('') + '</div>' +
      '<div class="sec">PERSÖNLICHE LINKS</div>' +
      '<div class="hint">Jeder Musiker bekommt seinen eigenen Link. Damit kann er nur für sich selbst eintragen. „Neu“ macht den alten Link sofort ungültig.</div>' +
      '<div class="links" id="lnk"><div class="hint">Lade …</div></div>');
    $('sheet').querySelectorAll('[data-k]').forEach(b => b.onclick = () => { state.me = +b.dataset.k; close(); render(); });
    const show = (j) => {
      const url = k => location.origin + '/?k=' + k;
      $('lnk').innerHTML = j.links.sort((a, b) => a.who - b.who).map(l => '<div class="lrow"><b>' + esc(l.name) + '</b><span class="lact">' +
        '<button type="button" class="secondary" data-copy="' + esc(url(l.key)) + '">Link kopieren</button>' +
        '<a class="secondary wsend" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent('Hallo ' + l.name + ', hier ist dein persönlicher Link zum Bandkalender (bitte nicht weitergeben):\n' + url(l.key)) + '">per WhatsApp</a>' +
        '<button type="button" class="secondary" data-renew="' + l.who + '">Neu</button></span></div>').join('');
      $('lnk').querySelectorAll('[data-copy]').forEach(b => b.onclick = () => { try { navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'kopiert ✓'; } catch (e) { b.textContent = 'nicht möglich'; } });
      $('lnk').querySelectorAll('[data-renew]').forEach(b => b.onclick = async () => {
        if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Sicher?'; return; }
        b.disabled = true; try { show(await api('links', { action: 'renew', who: +b.dataset.renew })); } catch (e) { b.textContent = '⚠ ' + e.message; }
      });
    };
    api('links').then(show).catch(e => { $('lnk').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }

  // ---------- Ereignisse ----------
  $('tabs').onclick = ev => {
    const v = ev.target.closest('[data-v]');
    if (v) {
      if (state.view === v.dataset.v) return;
      if (v.dataset.v === 'y') state.yv = Math.floor((state.m0 + 1) / 12);
      else { const t0 = new Date(); state.m0 = state.yv === t0.getFullYear() ? t0.getFullYear() * 12 + t0.getMonth() : state.yv * 12; }
      state.view = v.dataset.v; store.set('view', state.view); render(); return;
    }
    const b = ev.target.closest('[data-nav]'); if (!b) return;
    const n = +b.dataset.nav, t = new Date();
    if (state.view === 'y') { state.yv = n === 0 ? t.getFullYear() : state.yv + n; render(n); return; }
    if (n === 0) { state.m0 = t.getFullYear() * 12 + t.getMonth(); render(); }
    else { state.m0 += n; render(n); }
  };
  $('main').onclick = ev => { const r = ev.target.closest('.row[data-d]'); if (r) openDay(r.dataset.d); };
  $('btnAdd').onclick = () => openEntry(todayIso());
  $('btnWho').onclick = () => { if (isMaster()) openWho(); };
  $('btnNew').onclick = openNew;
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
  if (!KEY) renderLogin();
  else {
    setStatus('Lade …');
    reload();
    // regelmäßig und beim Zurückkehren in die App aktualisieren
    setInterval(() => { if (!document.hidden && $('sheet').hidden) reload(); }, 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && $('sheet').hidden) reload(); });
    window.addEventListener('focus', () => { if ($('sheet').hidden) reload(); });
  }
})();
