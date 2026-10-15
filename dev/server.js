/**
 * Server di sviluppo locale: serve l'interfaccia di src/ e sostituisce google.script.run
 * con chiamate HTTP verso il simulatore in memoria (dev/gas-sim.js).
 * Uso: node dev/server.js [--seed] [--port 8787]
 * NB: è un ambiente di prova, non Google. Il comportamento reale su Apps Script va verificato dopo la pubblicazione.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createEnv, SRC } = require('./gas-sim.js');

const SHIM = `<script>
(function(){
  function mk(){ var ok=function(){}, fail=function(){}; var o={
    withSuccessHandler:function(f){ok=f;return o;}, withFailureHandler:function(f){fail=f;return o;},
    api:function(m,p){ fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({m:m,p:p})}).then(function(r){return r.text();}).then(ok).catch(fail); } }; return o; }
  window.google={script:{}}; Object.defineProperty(window.google.script,'run',{get:mk});
})();
</script>`;

function page() {
  let html = fs.readFileSync(path.join(SRC, 'Index.html'), 'utf8');
  html = html.replace(/<\?!= include\('(\w+)'\) \?>/g, (_, n) => fs.readFileSync(path.join(SRC, n + '.html'), 'utf8'));
  return html.replace('</head>', SHIM + '</head>');
}

function seed(env) {
  const ok = env.ok;
  const FORF = 'Fattura - regime forfettario', NOFAT = 'Nessuna fattura';
  const sog = (nome, extra) => ok('save', { table: 'Soggetti', record: Object.assign({ nome }, extra || {}) });
  const silvio = sog('Silvio', { ruoli: 'committente' });
  const vos = sog('VOS', { tipo: 'azienda', ruoli: 'cliente', committente_predefinito_id: silvio.id });
  const pages = sog('Pages Italia', { tipo: 'azienda', ruoli: 'cliente,committente' });
  const genitore = sog('Anna Bianchi (genitore)', { ruoli: 'cliente,pagatore' });
  const cons = ok('save', { table: 'Servizi', record: { nome: 'Consulenza', codice: 'CONS01', categoria: 'consulenza', modalita_prezzo: 'oraria', tariffa: 50, trattamento_fiscale: FORF, colore: '#0f766e' } });
  const rip = ok('save', { table: 'Servizi', record: { nome: 'Ripetizioni', codice: 'RIP01', categoria: 'ripetizioni', modalita_prezzo: 'oraria', tariffa: 25, trattamento_fiscale: NOFAT, colore: '#b45309' } });
  const giorn = ok('save', { table: 'Servizi', record: { nome: 'Giornata in azienda', codice: 'GIO01', categoria: 'consulenza', modalita_prezzo: 'giornaliera', tariffa: 280, arrotondamento_min: 0, trattamento_fiscale: FORF, colore: '#1d4ed8' } });
  const promo = ok('save', { table: 'Servizi', record: { nome: 'Promozione mutualistica', codice: 'PRO01', categoria: 'promozione mutualistica', modalita_prezzo: 'nessuno', colore: '#7c3aed' } });
  const today = env.run('todayRome_()');
  const d = (n) => env.run(`addDays_('${today}', ${n})`);
  const opp = ok('save', { table: 'Opportunita', record: { nome: 'Contratto Pages Italia', cliente_id: pages.id, servizio_id: promo.id, data_apertura: d(-20) } });
  const A = (rec) => ok('save', { table: 'Attivita', record: rec });
  A({ data: today, ora_inizio: '09:00', ora_fine: '09:40', cliente_id: vos.id, servizio_id: cons.id });
  const a2 = A({ data: d(-1), durata_min: 95, cliente_id: vos.id, committente_id: silvio.id, servizio_id: cons.id });
  A({ data: d(-2), durata_min: 480, cliente_id: pages.id, servizio_id: giorn.id });
  A({ data: d(-3), durata_min: 60, cliente_id: genitore.id, servizio_id: rip.id });
  A({ data: d(-4), durata_min: 50, cliente_id: pages.id, servizio_id: promo.id, opportunita_id: opp.id });
  const a5 = A({ data: d(-9), durata_min: 70, cliente_id: pages.id, servizio_id: promo.id, opportunita_id: opp.id });
  A({ data: d(-40), durata_min: 120, cliente_id: vos.id, servizio_id: cons.id });
  A({ data: d(5), durata_min: 120, cliente_id: pages.id, servizio_id: cons.id }); // pianificata: compenso previsto
  const comps = ok('list', { table: 'Compensi' }).rows;
  const c1 = comps.find((c) => c.attivita_id === a2.id);
  ok('save', { table: 'Pagamenti', record: { compenso_id: c1.id, importo: 40, metodo: 'bonifico', data: d(-1) } });
  ok('save', { table: 'Documenti', record: { compenso_id: c1.id, numero: '12/2026', data: d(-1), importo: c1.importo_lordo } });
  ok('save', { table: 'Spese', record: { data: d(-9), descrizione: 'Trasferta Milano', categoria: 'trasferta', e_trasferta: 'si', costo_effettivo: 14.5, importo_addebitato: 95, attivita_id: a5.id } });
}

function startServer(env, port) {
  const html = () => page();
  const srv = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/rpc') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        try {
          const { m, p } = JSON.parse(body);
          const out = env.run('api')(m, JSON.parse(JSON.stringify(p === undefined ? {} : p)));
          res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(out);
        } catch (e) { res.writeHead(500); res.end(String(e)); }
      });
      return;
    }
    if (req.url.startsWith('/__now')) { // utile per i test: avanza l'orologio simulato
      const n = Number(new URL(req.url, 'http://x').searchParams.get('ms'));
      if (n) env.state.now += n;
      res.writeHead(200); res.end(String(env.state.now)); return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html());
  });
  return new Promise((resolve) => srv.listen(port, () => resolve(srv)));
}

module.exports = { startServer, seed };

if (require.main === module) {
  const args = process.argv.slice(2);
  const port = Number((args[args.indexOf('--port') + 1]) || 8787);
  const env = createEnv({ now: args.includes('--real-time') ? Date.now() : undefined });
  if (args.includes('--setup') || args.includes('--seed')) env.ok('setup');
  if (args.includes('--seed')) seed(env);
  startServer(env, port).then(() => console.log('Freelance Tracker (simulatore) su http://localhost:' + port));
}
