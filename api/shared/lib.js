/* Bandkalender – gemeinsame Server-Funktionen.
   Daten liegen als JSON im Azure-Blob-Container (STORE_URL = Container-URL mit SAS).
   Zugang: MASTER_KEY (Boris, darf alles) oder ein persönlicher Musiker-Schlüssel aus keys.json. */
'use strict';
const crypto = require('crypto');

// Besetzung: Reihenfolge = Spalten in der App. admin = Master, opt = zählt nicht für den Match.
const BAND = [
  { name: 'Boris', ini: 'Bo', admin: true },
  { name: 'Carsten', ini: 'Ca' },
  { name: 'Michael', ini: 'Mi' },
  { name: 'Nutty', ini: 'Nu' },
  { name: 'Chris', ini: 'Ch' },
  { name: 'Paulette', ini: 'Pa', opt: true }
];

function httpErr(status, msg) { const e = new Error(msg); e.status = status; return e; }
function json(status, obj) {
  return { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, body: JSON.stringify(obj) };
}
function randKey(n) { return crypto.randomBytes(n).toString('base64url').slice(0, n); }

// ---------------- Speicher (Azure Blob über SAS-URL) ----------------
function blobUrl(name) {
  const s = process.env.STORE_URL || '';
  if (!s) throw httpErr(500, 'Speicher (STORE_URL) ist nicht eingerichtet.');
  const [base, q] = s.split('?');
  return base.replace(/\/+$/, '') + '/' + encodeURIComponent(name) + (q ? '?' + q : '');
}
// liefert { data, etag } – data = null, wenn die Datei noch nicht existiert
async function getJson(name) {
  const r = await fetch(blobUrl(name), { cache: 'no-store' });
  if (r.status === 404) return { data: null, etag: null };
  if (!r.ok) throw httpErr(500, 'Speicher nicht lesbar (' + r.status + ').');
  return { data: await r.json(), etag: r.headers.get('etag') };
}
// schreibt nur, wenn sich die Datei seit dem Lesen nicht geändert hat (sonst false)
async function putJson(name, obj, etag) {
  const h = { 'x-ms-blob-type': 'BlockBlob', 'Content-Type': 'application/json' };
  if (etag) h['If-Match'] = etag; else h['If-None-Match'] = '*';
  const r = await fetch(blobUrl(name), { method: 'PUT', headers: h, body: JSON.stringify(obj) });
  if (r.status === 412 || r.status === 409) return false;
  if (!r.ok) throw httpErr(500, 'Speicher nicht beschreibbar (' + r.status + ').');
  return true;
}
// liest, ändert und schreibt – bei gleichzeitigen Änderungen bis zu 5 Versuche
async function update(name, empty, fn) {
  for (let i = 0; i < 5; i++) {
    const { data, etag } = await getJson(name);
    const d = data || empty();
    const res = fn(d);
    if (await putJson(name, d, etag)) return { data: d, res };
    await new Promise(r => setTimeout(r, 120 + Math.random() * 250));
  }
  throw httpErr(503, 'Gerade ändern mehrere gleichzeitig – bitte nochmal versuchen.');
}

// ---------------- Zugang ----------------
function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
async function keys() {
  return update('keys.json', () => ({ links: [] }), d => {
    // fehlende Musiker-Schlüssel beim ersten Aufruf anlegen
    BAND.forEach((b, k) => { if (!b.admin && !d.links.some(l => l.who === k && !l.revoked)) d.links.push({ who: k, key: randKey(24), created: new Date().toISOString() }); });
  }).then(r => r.data);
}
async function auth(req) {
  const k = String((req.headers || {})['x-band-key'] || '');
  if (!k || !/^[A-Za-z0-9_-]{16,}$/.test(k)) throw httpErr(401, 'Bitte deinen persönlichen Link öffnen.');
  const master = process.env.MASTER_KEY || '';
  if (master.length >= 16 && same(k, master)) return { master: true, who: BAND.findIndex(b => b.admin) };
  const { data } = await getJson('keys.json');
  const l = data && data.links.find(x => !x.revoked && same(x.key, k));
  if (!l) throw httpErr(401, 'Dieser Link ist nicht (mehr) gültig.');
  return { master: false, who: l.who };
}

// ---------------- Daten ----------------
const EMPTY = () => ({ entries: [], events: [] });
async function loadData() { const { data } = await getJson('data.json'); return data || EMPTY(); }
function view(d, a) { return { band: BAND, me: a.who, master: a.master, entries: d.entries, events: d.events, now: Date.now() }; }

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const txt = (s, n) => String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
const minOk = v => Number.isInteger(v) && v >= 0 && v <= 1440;

function cleanEntry(e, a) {
  if (!e || !ISO.test(e.date) || !['g', 'r'].includes(e.type) || !minOk(e.from) || !minOk(e.to) || e.to <= e.from) throw httpErr(400, 'Eintrag unvollständig.');
  const who = a.master ? e.who : a.who;
  if (!Number.isInteger(who) || !BAND[who]) throw httpErr(400, 'Unbekannter Musiker.');
  return { date: e.date, who, type: e.type, from: e.from, to: e.to, note: txt(e.note, 60) };
}
function cleanEvent(e) {
  if (!e || !ISO.test(e.date) || !txt(e.title, 60)) throw httpErr(400, 'Bitte Titel und Datum angeben.');
  const f = e.from == null ? null : e.from, t = e.to == null ? null : e.to;
  if ((f != null && !minOk(f)) || (t != null && !minOk(t)) || (f != null && t != null && t <= f)) throw httpErr(400, 'Uhrzeit ungültig.');
  return { date: e.date, title: txt(e.title, 60), from: f, to: t };
}

// alle Tage von a bis b (einschließlich) als JJJJ-MM-TT
function dateRange(a, b, max) {
  if (!ISO.test(String(a)) || !ISO.test(String(b)) || b <= a) throw httpErr(400, 'Zeitraum ungültig.');
  const out = [];
  for (let t = Date.parse(a + 'T00:00:00Z'), end = Date.parse(b + 'T00:00:00Z'); t <= end; t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
    if (out.length > max) throw httpErr(400, 'Zeitraum zu lang (höchstens 3 Monate).');
  }
  return out;
}

module.exports = { dateRange, BAND, httpErr, json, randKey, getJson, putJson, update, keys, auth, loadData, view, EMPTY, cleanEntry, cleanEvent };
