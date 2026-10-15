/* Collega l'interfaccia (che chiama google.script.run.api) al server simulato in-page. */
(function () {
  const src = document.getElementById('gs-src').textContent;
  const label = { memory: 'Solo in memoria: si perde alla chiusura', local: 'Salvato su questo browser', db: 'Salvato nell\'archivio privato' };
  const el = () => document.getElementById('saveState');
  FT.Store.status = function (st, msg) {
    const e = el(); if (!e) return;
    const t = st === 'saving' ? 'Salvataggio…' : st === 'error' ? 'Errore di salvataggio' : label[FT.Store.backend];
    e.textContent = t; e.title = msg || t; e.dataset.state = st === 'saved' ? (FT.Store.backend === 'memory' ? 'warn' : 'ok') : st;
  };
  window.__ready = FT.start(src).then((g) => { window.__gas = g; FT.Store.status('saved'); }).catch((e) => { window.__bootError = e; });
  window.google = { script: {} };
  Object.defineProperty(window.google.script, 'run', {
    get() {
      let ok = () => {}, fail = () => {};
      const o = {
        withSuccessHandler(f) { ok = f; return o; }, withFailureHandler(f) { fail = f; return o; },
        api(m, p) {
          window.__ready.then(() => {
            if (!window.__gas) throw new Error('Avvio non riuscito: ' + (window.__bootError && window.__bootError.message));
            ok(window.__gas.api(m, JSON.parse(JSON.stringify(p === undefined ? {} : p))));
          }).catch((e) => fail(e));
        }
      };
      return o;
    }
  });
})();
