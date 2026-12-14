// Eintrag oder Sondertermin speichern / löschen
//  Musiker: nur eigene Einträge.  Master (Boris): alle Einträge und Sondertermine.
const L = require('../shared/lib.js');
module.exports = async function (context, req) {
  try {
    if (req.method !== 'POST') throw L.httpErr(405, 'Nur POST.');
    const a = await L.auth(req);
    const b = req.body || {};
    const by = a.master ? 'master' : String(a.who);
    const { data, res } = await L.update('data.json', L.EMPTY, d => {
      const now = Date.now();
      if (b.op === 'putEntry') {
        const e = L.cleanEntry(b.entry, a);
        const old = b.entry.id ? d.entries.find(x => x.id === b.entry.id) : null;
        if (b.entry.id && !old) throw L.httpErr(404, 'Eintrag nicht gefunden – evtl. schon gelöscht.');
        if (old && !a.master && old.who !== a.who) throw L.httpErr(403, 'Nur eigene Einträge änderbar.');
        if (old && !a.master) e.who = old.who;
        const rec = Object.assign({ id: old ? old.id : L.randKey(10) }, e, old && old.grp ? { grp: old.grp } : {}, { ts: now, by });
        d.entries = d.entries.filter(x => x.id !== rec.id).concat(rec);
        return rec;
      }
      if (b.op === 'putRange') {
        // gleicher Eintrag für jeden Tag von entry.date bis dateTo (höchstens 93 Tage)
        const e = L.cleanEntry(b.entry, a);
        const days = L.dateRange(e.date, b.dateTo, 93);
        const grp = L.randKey(10), recs = days.map(date => Object.assign({ id: L.randKey(10) }, e, { date, grp, ts: now, by }));
        d.entries = d.entries.concat(recs);
        return { first: recs[0], count: recs.length, grp };
      }
      if (b.op === 'delGroup') {
        const grp = String(b.grp || '');
        const recs = d.entries.filter(x => x.grp && x.grp === grp);
        if (!recs.length) throw L.httpErr(404, 'Zeitraum nicht gefunden.');
        if (!a.master && recs.some(x => x.who !== a.who)) throw L.httpErr(403, 'Nur eigene Einträge löschbar.');
        d.entries = d.entries.filter(x => x.grp !== grp);
        return { first: recs[0], count: recs.length };
      }
      if (b.op === 'delEntry') {
        const old = d.entries.find(x => x.id === b.id);
        if (!old) throw L.httpErr(404, 'Eintrag nicht gefunden.');
        if (!a.master && old.who !== a.who) throw L.httpErr(403, 'Nur eigene Einträge löschbar.');
        d.entries = d.entries.filter(x => x.id !== b.id);
        return old;
      }
      if (b.op === 'putEvent' || b.op === 'delEvent') {
        if (!a.master) throw L.httpErr(403, 'Sondertermine kann nur Boris anlegen.');
        if (b.op === 'delEvent') {
          const old = d.events.find(x => x.id === b.id);
          if (!old) throw L.httpErr(404, 'Sondertermin nicht gefunden.');
          d.events = d.events.filter(x => x.id !== b.id);
          return old;
        }
        const e = L.cleanEvent(b.event);
        const old = b.event.id ? d.events.find(x => x.id === b.event.id) : null;
        if (b.event.id && !old) throw L.httpErr(404, 'Sondertermin nicht gefunden.');
        const rec = Object.assign({ id: old ? old.id : L.randKey(10) }, e, { ts: now, by });
        d.events = d.events.filter(x => x.id !== rec.id).concat(rec);
        return rec;
      }
      throw L.httpErr(400, 'Unbekannte Aktion.');
    });
    context.res = L.json(200, Object.assign(L.view(data, a), { saved: res }));
  } catch (e) {
    context.res = L.json(e.status || 500, { error: e.message });
  }
};
