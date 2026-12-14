// Alle Termine lesen (jeder mit gültigem Link)
const L = require('../shared/lib.js');
module.exports = async function (context, req) {
  try {
    const a = await L.auth(req);
    context.res = L.json(200, L.view(await L.loadData(), a));
  } catch (e) {
    context.res = L.json(e.status || 500, { error: e.message });
  }
};
