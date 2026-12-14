// Persönliche Links der Musiker (nur Master): anzeigen und bei Bedarf erneuern
const L = require('../shared/lib.js');
module.exports = async function (context, req) {
  try {
    const a = await L.auth(req);
    if (!a.master) throw L.httpErr(403, 'Nur in der Master-App.');
    const b = req.body || {};
    if (req.method === 'POST' && b.action === 'renew' && Number.isInteger(b.who) && L.BAND[b.who] && !L.BAND[b.who].admin) {
      // alter Link wird sofort ungültig
      await L.update('keys.json', () => ({ links: [] }), d => {
        const t = new Date().toISOString();
        d.links.forEach(l => { if (l.who === b.who && !l.revoked) l.revoked = t; });
        d.links.push({ who: b.who, key: L.randKey(24), created: t });
      });
    }
    const ks = await L.keys();
    context.res = L.json(200, { links: ks.links.filter(l => !l.revoked).map(l => ({ who: l.who, name: L.BAND[l.who].name, key: l.key })) });
  } catch (e) {
    context.res = L.json(e.status || 500, { error: e.message });
  }
};
