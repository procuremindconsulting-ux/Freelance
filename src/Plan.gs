/**
 * Plan.gs — Pianificatore di introiti e spese.
 *
 * Sezione AUTONOMA: usa due tabelle proprie (PianoIntroiti, PianoSpese) e legge soltanto — senza mai
 * modificarli — compensi, pagamenti e anticipi per stimare gli incassi. Le tabelle e le funzioni esistenti
 * (Spese/Costi, Compensi, Report, Dashboard…) non cambiano comportamento.
 *
 * Modello: ogni importo del pianificatore diventa un «movimento» {tipo, fonte, stato, m (mese), categoria, importo}:
 *  - introito / incasso   pagamento registrato su un compenso (reale)
 *  - introito / anticipo  parte di un anticipo non ancora assegnata ai compensi (reale)
 *  - introito / stima     residuo di un compenso, stimato nel mese «maturazione + ritardo» (previsto)
 *  - introito / manuale   voce inserita a mano (reale se la data è passata, altrimenti prevista)
 *  - spesa / manuale|importazione   voce di spesa (reale se la data è passata, altrimenti pianificata)
 * Report, categorie e saldi sono semplici somme di questi movimenti.
 */

var PLAN = { LAG_MAX: 12, MAX_REPEAT: 36, MAX_MONTHS: 36, LIST_MAX: 1000 };
var PLAN_CAT_ANTICIPI = 'Anticipi da assegnare';

// ---------- mesi (stringhe 'aaaa-mm') ----------

function ymValid_(s) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || '')); }

function ymAdd_(ym, n) {
  var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return y + '-' + pad2_(m + 1);
}

/** Elenco dei mesi da a a b (inclusi). */
function ymRange_(a, b) {
  var out = [], k = a, guard = 0;
  while (k <= b && guard++ < 600) { out.push(k); k = ymAdd_(k, 1); }
  return out;
}

/** Stessa data n mesi dopo; se il mese di arrivo è più corto si usa il suo ultimo giorno (31 gennaio + 1 = 28 febbraio). */
function dateAddMonths_(ymd, n) {
  var ym = ymAdd_(ymd.slice(0, 7), n), last = +monthEnd_(ym + '-01').slice(8, 10);
  return ym + '-' + pad2_(Math.min(+ymd.slice(8, 10), last));
}

function planMonth_(m, cur) { return ymValid_(m) ? m : cur; }

function planLag_(settings) {
  var n = toNumber_(settings && settings.piano_ritardo_incasso_mesi);
  if (n === null || isNaN(n)) return 1;
  return Math.max(0, Math.min(PLAN.LAG_MAX, Math.round(n)));
}

// ---------- categorie ----------
// Introiti: categorie dei servizi (da cui derivano quelle dei compensi) + quelle create nel pianificatore.
// Spese: categorie dei costi + quelle create nel pianificatore.

function planDedup_(arr) {
  var seen = {}, out = [];
  arr.forEach(function (x) {
    var k = lower_(x);
    if (k && !seen[k]) { seen[k] = true; out.push(String(x).trim()); }
  });
  return out;
}

function planCatEntrateBase_(settings, servizi) {
  return planDedup_(settingList_(settings, 'categorie_servizio').concat((servizi || []).map(function (s) { return s.categoria; })));
}
function planCatIntroiti_(settings, servizi) {
  return planDedup_(planCatEntrateBase_(settings, servizi).concat(settingList_(settings, 'piano_categorie_entrate')));
}
function planCatSpese_(settings) {
  return planDedup_(settingList_(settings, 'categorie_spesa').concat(settingList_(settings, 'piano_categorie_spese')));
}

/** Nome canonico: se la categoria esiste già (maiuscole ignorate) si usa la sua grafia. */
function canonCat_(list, name) {
  var n = String(name === null || name === undefined ? '' : name).trim();
  if (!n) return '';
  var k = lower_(n);
  for (var i = 0; i < list.length; i++) if (lower_(list[i]) === k) return list[i];
  return n;
}

function planCatKey_(tipo) {
  if (tipo === 'entrata') return 'piano_categorie_entrate';
  if (tipo === 'spesa') return 'piano_categorie_spese';
  throw new AppError('VALIDAZIONE', 'Tipo di categoria non valido (entrata o spesa).');
}

function planCatKnown_(tipo, settings) {
  return tipo === 'entrata' ? planCatIntroiti_(settings, readTable_('Servizi')) : planCatSpese_(settings);
}

function planCatName_(nome) {
  var n = String(nome === null || nome === undefined ? '' : nome).trim();
  if (!n) throw new AppError('VALIDAZIONE', 'Scrivi il nome della categoria.');
  if (n.length > 60) throw new AppError('VALIDAZIONE', 'Il nome della categoria è troppo lungo (massimo 60 caratteri).');
  if (/[,;\r\n]/.test(n)) throw new AppError('VALIDAZIONE', 'Il nome della categoria non può contenere virgole o punti e virgola.');
  return n;
}

/** Aggiunge la categoria all'elenco del pianificatore se non esiste ancora. Restituisce {nome, creata}. */
function planAddCategoria_(tipo, nome) {
  var key = planCatKey_(tipo), n = planCatName_(nome), st = readSettings_();
  var known = planCatKnown_(tipo, st), hit = canonCat_(known, n);
  if (known.some(function (x) { return lower_(x) === lower_(n); })) return { nome: hit, creata: false };
  var vals = {};
  vals[key] = settingList_(st, key).concat([n]).join(',');
  saveSettings_(vals);
  return { nome: n, creata: true };
}

/** Rimuove una categoria creata nel pianificatore, solo se nessuna voce la usa. */
function planRemoveCategoria_(tipo, nome) {
  var key = planCatKey_(tipo), st = readSettings_(), k = lower_(nome);
  var extra = settingList_(st, key);
  if (!extra.some(function (x) { return lower_(x) === k; })) throw new AppError('VINCOLO', 'Questa categoria non è stata creata nel pianificatore: si gestisce da Impostazioni o dai servizi.');
  var tab = tipo === 'entrata' ? 'PianoIntroiti' : 'PianoSpese';
  var used = readTable_(tab).filter(function (r) { return lower_(r.categoria) === k; }).length;
  if (used) throw new AppError('VINCOLO', 'La categoria è usata da ' + used + (used === 1 ? ' voce' : ' voci') + ': cambia prima la loro categoria (selezione multipla → Modifica).');
  var vals = {};
  vals[key] = extra.filter(function (x) { return lower_(x) !== k; }).join(',');
  saveSettings_(vals);
  return { rimossa: true };
}

function planCategorie_() {
  var st = readSettings_(), servizi = readTable_('Servizi');
  function usage(tab) { var m = {}; readTable_(tab).forEach(function (r) { var k = lower_(r.categoria); if (k) m[k] = (m[k] || 0) + 1; }); return m; }
  function block(base, extraKey, tab) {
    var u = usage(tab), bk = {};
    base.forEach(function (x) { bk[lower_(x)] = true; });
    return {
      base: base.map(function (x) { return { nome: x, usata: u[lower_(x)] || 0 }; }),
      extra: planDedup_(settingList_(st, extraKey)).filter(function (x) { return !bk[lower_(x)]; }).map(function (x) { return { nome: x, usata: u[lower_(x)] || 0 }; })
    };
  }
  return {
    entrate: block(planCatEntrateBase_(st, servizi), 'piano_categorie_entrate', 'PianoIntroiti'),
    spese: block(settingList_(st, 'categorie_spesa'), 'piano_categorie_spese', 'PianoSpese')
  };
}

// ---------- salvataggio voci ----------

function planEnsureCat_(tipo, nome, settings) {
  if (!nome) return;
  var known = tipo === 'entrata' ? planCatIntroiti_(settings, readTable_('Servizi')) : planCatSpese_(settings);
  if (!known.some(function (x) { return lower_(x) === lower_(nome); })) planAddCategoria_(tipo, nome);
}

function planPrepare_(m, tipo, ctx) {
  if (!m.data) m.data = todayRome_();
  var known = tipo === 'entrata' ? planCatIntroiti_(ctx.settings, readTable_('Servizi')) : planCatSpese_(ctx.settings);
  m.categoria = canonCat_(known, m.categoria);
  if (!String(m.descrizione === null || m.descrizione === undefined ? '' : m.descrizione).trim() && m.categoria) m.descrizione = m.categoria;
  if (m.categoria && m.categoria.length > 60) throw new AppError('VALIDAZIONE', 'Il nome della categoria è troppo lungo (massimo 60 caratteri).');
  return m;
}

function savePianoIntroito_(input, dry) {
  return saveGeneric_('PianoIntroiti', input, {
    before: function (m, ex, ctx) { return planPrepare_(m, 'entrata', ctx); },
    after: function (rec, ex, ctx) { planEnsureCat_('entrata', rec.categoria, ctx.settings); }
  }, dry);
}

function savePianoSpesa_(input, dry) {
  return saveGeneric_('PianoSpese', input, {
    before: function (m, ex, ctx) { return planPrepare_(m, 'spesa', ctx); },
    after: function (rec, ex, ctx) { planEnsureCat_('spesa', rec.categoria, ctx.settings); }
  }, dry);
}

/**
 * Crea o modifica una voce. p: {table, record, ripeti?}. Con ripeti = N (solo in creazione) la voce viene
 * creata N volte, una al mese (stesso giorno). Si valida tutto prima di scrivere: o tutte o nessuna.
 */
function planSave_(p) {
  var table = p.table;
  if (table !== 'PianoIntroiti' && table !== 'PianoSpese') throw new AppError('TABELLA', 'Scrittura non consentita su ' + table);
  var fn = table === 'PianoIntroiti' ? savePianoIntroito_ : savePianoSpesa_;
  var rec = p.record || {};
  var n = (!rec.id && p.ripeti) ? Math.round(num_(p.ripeti)) : 1;
  if (n < 1) n = 1;
  if (n > PLAN.MAX_REPEAT) throw new AppError('VALIDAZIONE', 'Puoi ripetere una voce al massimo per ' + PLAN.MAX_REPEAT + ' mesi.');
  if (n === 1) return { creati: rec.id ? 0 : 1, record: fn(rec) };
  var d0 = normDate_(rec.data);
  if (!d0) throw new AppError('VALIDAZIONE', 'Per ripetere la voce serve una data valida (gg/mm/aaaa).');
  var inputs = [];
  for (var i = 0; i < n; i++) inputs.push(Object.assign({}, rec, { data: dateAddMonths_(d0, i) }));
  inputs.forEach(function (x) { fn(x, true); });
  var out = inputs.map(function (x) { return fn(x, false); });
  return { creati: out.length, record: out[0] };
}

function planSaveSettings_(p) {
  var n = toNumber_(p.ritardo_mesi);
  if (n === null || isNaN(n) || n < 0 || n > PLAN.LAG_MAX || Math.round(n) !== n) throw new AppError('VALIDAZIONE', 'Il ritardo di incasso è un numero intero di mesi tra 0 e ' + PLAN.LAG_MAX + '.');
  saveSettings_({ piano_ritardo_incasso_mesi: String(n) });
  return { ritardo_mesi: n };
}

// ---------- movimenti ----------

function planData_() {
  return { data: allData_(), intro: readTable_('PianoIntroiti'), spese: readTable_('PianoSpese'), settings: readSettings_(), today: todayRome_() };
}

/**
 * Costruisce tutti i movimenti del pianificatore. P: {data, intro, spese, settings, today}.
 * Restituisce {ev, stime, views, ctx, cur, lag, catsIn, catsOut}. Funzione pura (nessuna scrittura).
 */
function planEvents_(P) {
  var ctx = buildCtx_(P.data, P.settings), cur = P.today.slice(0, 7), lag = planLag_(P.settings);
  var catsIn = planCatIntroiti_(P.settings, P.data.servizi), catsOut = planCatSpese_(P.settings);
  var compById = indexBy_(P.data.compensi, 'id'), views = {}, ev = [], stime = [];
  P.data.compensi.forEach(function (c) { views[c.id] = compensoView_(c, ctx); });
  function catC(c) { return canonCat_(catsIn, catOf_(views[c.id].servizio_id, '', ctx)); }
  function stato(d) { return d <= P.today ? 'reale' : 'previsto'; }

  // incassi registrati
  P.data.pagamenti.forEach(function (pg) {
    var c = compById[pg.compenso_id];
    if (!c || !pg.data) return;
    ev.push({ tipo: 'introito', fonte: 'incasso', stato: 'reale', data: pg.data, m: pg.data.slice(0, 7), categoria: catC(c), importo: num_(pg.importo), rif: pg.id, compenso_id: c.id });
  });
  // anticipi ricevuti e non ancora assegnati: i soldi sono già arrivati. Quando vengono assegnati diventano pagamenti
  // con la stessa data dell'anticipo, quindi il mese non cambia.
  (P.data.anticipi || []).forEach(function (a) {
    var r = anticipoView_(a, ctx).residuo;
    if (r > 0.004 && a.data) ev.push({ tipo: 'introito', fonte: 'anticipo', stato: 'reale', data: a.data, m: a.data.slice(0, 7), categoria: PLAN_CAT_ANTICIPI, importo: r, rif: a.id });
  });
  // stima: il residuo di ogni compenso si incassa «ritardo» mesi dopo la maturazione; ciò che avrebbe dovuto
  // essere incassato in un mese già passato (arretrato) viene messo nel mese corrente.
  P.data.compensi.forEach(function (c) {
    var v = views[c.id], base = String(c.data_maturazione || '').slice(0, 7);
    if (v.residuo <= 0.004 || !ymValid_(base)) return;
    var target = ymAdd_(base, lag), arretrato = target < cur;
    if (arretrato) target = cur;
    var rit = v.importo > 0 ? v.ritenuta * v.residuo / v.importo : 0;
    var e = { tipo: 'introito', fonte: 'stima', stato: 'previsto', data: '', m: target, categoria: catC(c), importo: v.residuo, rif: c.id, compenso_id: c.id, arretrato: arretrato, previsto: !v.maturato, ritenuta: round2_(rit) };
    ev.push(e); stime.push(e);
  });
  // voci manuali
  P.intro.forEach(function (r) {
    if (!r.data) return;
    ev.push({ tipo: 'introito', fonte: 'manuale', stato: stato(r.data), data: r.data, m: r.data.slice(0, 7), categoria: canonCat_(catsIn, r.categoria), importo: num_(r.importo), rif: r.id });
  });
  P.spese.forEach(function (r) {
    if (!r.data) return;
    ev.push({ tipo: 'spesa', fonte: r.origine === 'importazione' ? 'importazione' : 'manuale', stato: stato(r.data), data: r.data, m: r.data.slice(0, 7), categoria: canonCat_(catsOut, r.categoria), importo: num_(r.importo), rif: r.id });
  });
  return { ev: ev, stime: stime, views: views, ctx: ctx, cur: cur, lag: lag, catsIn: catsIn, catsOut: catsOut };
}

/** Somme mensili. mesi: ['aaaa-mm', …]. Introiti e spese separati in reali e previsti/pianificati; saldo e saldo progressivo. */
function planMonthly_(ev, mesi, cur) {
  var idx = {}, rows = mesi.map(function (k) {
    var r = { k: k, introiti_reali: 0, introiti_previsti: 0, spese_reali: 0, spese_previste: 0, corrente: k === cur, futuro: k > cur };
    idx[k] = r; return r;
  });
  ev.forEach(function (e) {
    var r = idx[e.m];
    if (!r) return;
    var f = e.tipo === 'introito' ? (e.stato === 'reale' ? 'introiti_reali' : 'introiti_previsti') : (e.stato === 'reale' ? 'spese_reali' : 'spese_previste');
    r[f] += e.importo;
  });
  var prog = 0;
  rows.forEach(function (r) {
    ['introiti_reali', 'introiti_previsti', 'spese_reali', 'spese_previste'].forEach(function (f) { r[f] = round2_(r[f]); });
    r.introiti = round2_(r.introiti_reali + r.introiti_previsti);
    r.spese = round2_(r.spese_reali + r.spese_previste);
    r.saldo = round2_(r.introiti - r.spese);
    prog += r.saldo;
    r.progressivo = round2_(prog);
  });
  return rows;
}

/**
 * Totali per categoria nei quattro periodi di confronto: mese corrente, mese precedente, anno corrente, anno precedente.
 * Con soloOggi si contano solo i movimenti con data già passata (le stime dei compensi, che non hanno un giorno, restano fuori).
 */
function planCategorie4_(ev, tipo, today, soloOggi) {
  var cur = today.slice(0, 7), prev = ymAdd_(cur, -1), y = today.slice(0, 4), py = String(+y - 1);
  var KEYS = ['mese_corrente', 'mese_precedente', 'anno_corrente', 'anno_precedente'];
  var map = {}, tot = { mese_corrente: 0, mese_precedente: 0, anno_corrente: 0, anno_precedente: 0 };
  ev.forEach(function (e) {
    if (e.tipo !== tipo) return;
    if (soloOggi && !(e.data && e.data <= today)) return;
    var hit = { mese_corrente: e.m === cur, mese_precedente: e.m === prev, anno_corrente: e.m.slice(0, 4) === y, anno_precedente: e.m.slice(0, 4) === py };
    if (!KEYS.some(function (k) { return hit[k]; })) return;
    var key = lower_(e.categoria), r = map[key];
    if (!r) { r = map[key] = { nome: e.categoria || 'Senza categoria', vuota: !e.categoria, mese_corrente: 0, mese_precedente: 0, anno_corrente: 0, anno_precedente: 0 }; }
    KEYS.forEach(function (k) { if (hit[k]) { r[k] += e.importo; tot[k] += e.importo; } });
  });
  var rows = Object.keys(map).map(function (k) {
    var r = map[k]; KEYS.forEach(function (x) { r[x] = round2_(r[x]); }); return r;
  }).sort(function (a, b) {
    return (b.anno_corrente - a.anno_corrente) || (b.mese_corrente - a.mese_corrente) || (lower_(a.nome) < lower_(b.nome) ? -1 : 1);
  });
  KEYS.forEach(function (k) { tot[k] = round2_(tot[k]); });
  return { righe: rows, totali: tot, periodi: { mese_corrente: cur, mese_precedente: prev, anno_corrente: y, anno_precedente: py } };
}

/** Giorni medi tra la maturazione e l'ultimo incasso dei compensi già incassati per intero (dato storico, solo informativo). */
function planRitardoMedio_(P, E) {
  var tot = 0, n = 0;
  P.data.compensi.forEach(function (c) {
    var v = E.views[c.id];
    if (!v.maturato || v.importo <= 0 || v.stato_incasso !== 'incassato' || !v.ultimo_incasso) return;
    var d = daysBetween_(c.data_maturazione, v.ultimo_incasso);
    if (isNaN(d) || d < 0) return; // incassato prima della maturazione (es. anticipo): non indica un ritardo
    tot += d; n++;
  });
  return n ? { giorni: Math.round(tot / n), n: n } : { giorni: null, n: 0 };
}

function planSort_(rows, withCreated) {
  return rows.sort(function (a, b) {
    var x = a.data + (withCreated ? a.creato_il : ''), y = b.data + (withCreated ? b.creato_il : '');
    return x < y ? -1 : (x > y ? 1 : 0);
  });
}

// ---------- schede ----------

/** Scheda Introiti: mese scelto, stima del mese successivo, voci manuali. p: {mese?} */
function planIntroiti_(p) {
  var P = planData_(), E = planEvents_(P), cur = E.cur, mese = planMonth_(p.mese, cur), next = ymAdd_(cur, 1);
  var tot = { ricevuto: 0, stimato: 0, manuale: 0 }, cats = {};
  E.ev.forEach(function (e) {
    if (e.tipo !== 'introito' || e.m !== mese) return;
    var k = lower_(e.categoria), r = cats[k] || (cats[k] = { nome: e.categoria || 'Senza categoria', vuota: !e.categoria, ricevuto: 0, stimato: 0, manuale: 0 });
    var f = e.fonte === 'stima' ? 'stimato' : (e.fonte === 'manuale' ? 'manuale' : 'ricevuto');
    r[f] += e.importo; tot[f] += e.importo;
  });
  var categorie = Object.keys(cats).map(function (k) {
    var r = cats[k]; r.ricevuto = round2_(r.ricevuto); r.stimato = round2_(r.stimato); r.manuale = round2_(r.manuale); r.totale = round2_(r.ricevuto + r.stimato + r.manuale); return r;
  }).sort(function (a, b) { return (b.totale - a.totale) || (lower_(a.nome) < lower_(b.nome) ? -1 : 1); });

  var nx = { mese: next, totale: 0, maturati: 0, previsti: 0, n: 0, ritenuta: 0, manuali: 0 };
  E.ev.forEach(function (e) {
    if (e.tipo !== 'introito' || e.m !== next) return;
    if (e.fonte === 'stima') { nx.totale += e.importo; if (e.previsto) nx.previsti += e.importo; else nx.maturati += e.importo; nx.n++; nx.ritenuta += e.ritenuta; }
    else if (e.fonte === 'manuale') nx.manuali += e.importo;
  });
  ['totale', 'maturati', 'previsti', 'ritenuta', 'manuali'].forEach(function (k) { nx[k] = round2_(nx[k]); });

  var arr = { n: 0, importo: 0 };
  E.stime.forEach(function (e) { if (e.arretrato) { arr.n++; arr.importo += e.importo; } });
  arr.importo = round2_(arr.importo);

  var compById = indexBy_(P.data.compensi, 'id'), sog = E.ctx.sogById;
  var stime = E.stime.filter(function (e) { return e.m === mese; }).map(function (e) {
    var c = compById[e.compenso_id], v = E.views[c.id];
    return { compenso_id: c.id, data: c.data_maturazione, descrizione: c.descrizione || '', committente: c.committente_id && sog[c.committente_id] ? sog[c.committente_id].nome : '',
      cliente: v.cliente_id && sog[v.cliente_id] ? sog[v.cliente_id].nome : '', categoria: e.categoria, importo: e.importo, totale: v.importo, arretrato: !!e.arretrato, previsto: !!e.previsto, ritenuta: e.ritenuta };
  }).sort(function (a, b) { return a.data < b.data ? -1 : (a.data > b.data ? 1 : 0); });

  var voci = planSort_(P.intro.filter(function (r) { return r.data.slice(0, 7) === mese; }), true);
  return {
    oggi: P.today, mese: mese, mese_corrente: cur, mese_successivo: next,
    parametri: { ritardo_mesi: E.lag, storico: planRitardoMedio_(P, E) },
    prossimo: nx, arretrati: arr,
    totali: { ricevuto: round2_(tot.ricevuto), stimato: round2_(tot.stimato), manuale: round2_(tot.manuale), totale: round2_(tot.ricevuto + tot.stimato + tot.manuale) },
    categorie: categorie, stime: stime, voci: voci.slice(0, PLAN.LIST_MAX), troncato: voci.length > PLAN.LIST_MAX,
    categorie_disponibili: E.catsIn
  };
}

/** Scheda Spese: mese scelto, ripartizione per categoria, elenco. p: {mese?} */
function planSpese_(p) {
  var P = planData_(), cur = P.today.slice(0, 7), mese = planMonth_(p.mese, cur), prev = ymAdd_(mese, -1);
  var catsOut = planCatSpese_(P.settings), sum = { totale: 0, reali: 0, pianificate: 0, precedente: 0 }, cats = {};
  var rows = P.spese.filter(function (r) { return r.data.slice(0, 7) === mese; });
  P.spese.forEach(function (r) { if (r.data.slice(0, 7) === prev) sum.precedente += num_(r.importo); });
  rows.forEach(function (r) {
    var imp = num_(r.importo), cat = canonCat_(catsOut, r.categoria), k = lower_(cat);
    sum.totale += imp;
    if (r.data <= P.today) sum.reali += imp; else sum.pianificate += imp;
    var c = cats[k] || (cats[k] = { nome: cat || 'Senza categoria', vuota: !cat, totale: 0, n: 0 });
    c.totale += imp; c.n++;
  });
  var categorie = Object.keys(cats).map(function (k) {
    var c = cats[k]; c.totale = round2_(c.totale); c.perc = sum.totale > 0 ? Math.round(c.totale / sum.totale * 1000) / 10 : 0; return c;
  }).sort(function (a, b) { return (b.totale - a.totale) || (lower_(a.nome) < lower_(b.nome) ? -1 : 1); });
  planSort_(rows, true);
  return {
    oggi: P.today, mese: mese, mese_corrente: cur,
    totali: { totale: round2_(sum.totale), reali: round2_(sum.reali), pianificate: round2_(sum.pianificate), precedente: round2_(sum.precedente), n: rows.length },
    categorie: categorie, voci: rows.slice(0, PLAN.LIST_MAX), troncato: rows.length > PLAN.LIST_MAX, categorie_disponibili: catsOut
  };
}

/** Report: serie mensile (da → a), saldi, KPI e categorie nei quattro periodi. p: {da?, a?, solo_oggi?} */
function planReport_(p) {
  var P = planData_(), E = planEvents_(P), cur = E.cur;
  var da = ymValid_(p.da) ? p.da : cur.slice(0, 4) + '-01', a = ymValid_(p.a) ? p.a : cur.slice(0, 4) + '-12';
  if (a < da) throw new AppError('VALIDAZIONE', 'L\'intervallo del report non è valido: il mese finale precede quello iniziale.');
  var mesi = ymRange_(da, a);
  if (mesi.length > PLAN.MAX_MONTHS) throw new AppError('VALIDAZIONE', 'Intervallo troppo ampio: massimo ' + PLAN.MAX_MONTHS + ' mesi.');
  var serie = planMonthly_(E.ev, mesi, cur);
  var t = { introiti: 0, spese: 0, introiti_previsti: 0, spese_previste: 0 };
  serie.forEach(function (r) { t.introiti += r.introiti; t.spese += r.spese; t.introiti_previsti += r.introiti_previsti; t.spese_previste += r.spese_previste; });
  var best = null, worst = null;
  serie.forEach(function (r) {
    if (!r.introiti && !r.spese) return; // un mese senza movimenti non è né il migliore né il peggiore
    if (!best || r.saldo > best.saldo) best = r;
    if (!worst || r.saldo < worst.saldo) worst = r;
  });
  var saldo = round2_(t.introiti - t.spese);
  var totali = { introiti: round2_(t.introiti), spese: round2_(t.spese), saldo: saldo, introiti_previsti: round2_(t.introiti_previsti), spese_previste: round2_(t.spese_previste),
    risparmio_pct: t.introiti > 0 ? Math.round(saldo / t.introiti * 1000) / 10 : null,
    media_spese: mesi.length ? round2_(t.spese / mesi.length) : 0,
    mese_migliore: best ? { k: best.k, saldo: best.saldo } : null, mese_peggiore: worst ? { k: worst.k, saldo: worst.saldo } : null };
  var next = ymAdd_(cur, 1), stNext = 0, arr = 0;
  E.stime.forEach(function (e) { if (e.m === next) stNext += e.importo; if (e.arretrato) arr += e.importo; });
  var solo = p.solo_oggi === true || p.solo_oggi === 'true' || p.solo_oggi === 'si';
  return {
    oggi: P.today, mese_corrente: cur, da: da, a: a, serie: serie, totali: totali,
    stima_mese_successivo: { mese: next, importo: round2_(stNext) }, arretrati: round2_(arr), ritardo_mesi: E.lag,
    categorie: { spese: planCategorie4_(E.ev, 'spesa', P.today, solo), introiti: planCategorie4_(E.ev, 'introito', P.today, solo), solo_oggi: solo }
  };
}

// ---------- importazione CSV delle spese ----------

/** [nome, obbligatorio, descrizione, esempio] */
var PLAN_IMPORT_COLS = [
  ['data', true, 'gg/mm/aaaa oppure aaaa-mm-gg', '15/11/2026'],
  ['descrizione', true, '', 'Affitto studio'],
  ['importo', true, 'Importo della spesa in euro (positivo; un eventuale segno meno viene ignorato)', '450,00'],
  ['categoria', false, 'Se non esiste viene creata (la vedi nell\'anteprima)', 'affitto'],
  ['note', false, '', ''],
  ['id', false, 'Se presente, serve a evitare duplicati', '']
];
var PLAN_IMPORT_ALIASES = {
  causale: 'descrizione', descrizione_operazione: 'descrizione', data_operazione: 'data', data_contabile: 'data',
  uscite: 'importo', uscita: 'importo', addebiti: 'importo', addebito: 'importo', dare: 'importo'
};
var PLAN_IMPORT_DEDUP = 'ID, oppure stessa data + descrizione + importo (se la stessa riga compare più volte nel file, quelle già presenti nel database vengono saltate e le altre importate)';

function planImportSpecs_() {
  return { table: 'PianoSpese', label: 'Spese del pianificatore', dedup: PLAN_IMPORT_DEDUP,
    cols: PLAN_IMPORT_COLS.map(function (c) { return { n: c[0], req: c[1], d: c[2], ex: c[3] }; }) };
}

function planImportTemplate_(esempio) {
  var hd = PLAN_IMPORT_COLS.map(function (c) { return c[0]; });
  return { filename: 'template_pianospese.csv', csv: toCsv_(hd, esempio ? [PLAN_IMPORT_COLS.map(function (c) { return c[3]; })] : []) };
}

function planSpesaKey_(r) { return ['ps', r.data, lower_(r.descrizione), num_(r.importo).toFixed(2)].join('|'); }

/**
 * Importa spese da CSV (anteprima → conferma). Solo inserimento: nessun record esistente viene toccato.
 * Le righe identiche sono confrontate «a conteggio»: se nel database ci sono già k righe con la stessa chiave, le prime k del file
 * sono duplicati e le altre sono nuove. Così due spese davvero uguali nello stesso giorno non si perdono e reimportare lo stesso
 * file non crea doppioni.
 */
function planImportSpese_(csvText, filename, commit, strict) {
  var parsed = parseCsv_(csvText);
  if (!parsed.headers.length) throw new AppError('FILE', 'Il file è vuoto o non è un CSV valido.');
  var hdNorm = parsed.headers.map(function (h) { var n = normHeader_(h); return PLAN_IMPORT_ALIASES[n] || HEADER_ALIASES[n] || n; });
  var known = {};
  PLAN_IMPORT_COLS.forEach(function (c) { known[c[0]] = true; });
  var riconosciute = [], ignorate = [];
  hdNorm.forEach(function (h, i) { (known[h] ? riconosciute : ignorate).push(parsed.headers[i]); });
  var mancanti = PLAN_IMPORT_COLS.filter(function (c) { return c[1] && hdNorm.indexOf(c[0]) < 0; }).map(function (c) { return c[0]; });
  if (mancanti.length) throw new AppError('INTESTAZIONI', 'Intestazioni mancanti: ' + mancanti.join(', ') + '. Scarica il template per il formato corretto.');
  if (parsed.rows.length > MAX_IMPORT_ROWS) throw new AppError('FILE', 'Troppe righe (' + parsed.rows.length + '): massimo ' + MAX_IMPORT_ROWS + ' per importazione. Dividi il file.');

  var settings = readSettings_(), ctx = { settings: settings, exists: exists_ };
  var cats = planCatSpese_(settings), gen = idGen_('PianoSpese'), idsDb = idMap_('PianoSpese');
  var inDb = {}, seen = {}, batchIds = {}, results = [], plan = [];
  readTable_('PianoSpese').forEach(function (r) { var k = planSpesaKey_(r); inDb[k] = (inDb[k] || 0) + 1; });

  function push(i, stato, msg, sintesi) { results.push({ riga: i + 1, stato: stato, messaggio: msg || '', sintesi: sintesi || '' }); }
  parsed.rows.forEach(function (row, i) {
    var o = {};
    hdNorm.forEach(function (h, j) { if (h) o[h] = row[j] === undefined ? '' : String(row[j]).trim(); });
    var sint = (o.data || '') + ' ' + (o.descrizione || '');
    try {
      var amount = toNumber_(o.importo);
      if (amount === null) return push(i, 'errore', 'Campo obbligatorio: importo', sint);
      if (isNaN(amount)) return push(i, 'errore', 'Numero non valido in «importo»: ' + o.importo, sint);
      if (o.categoria) planCatName_(o.categoria); // nome non valido (virgole, troppo lungo): la riga è scartata, nulla viene scritto a metà
      var res = normalizeRecord_('PianoSpese', { data: o.data, descrizione: o.descrizione, categoria: canonCat_(cats, o.categoria), importo: Math.abs(amount), origine: 'importazione', note: o.note }, ctx, {});
      if (res.errors.length) return push(i, 'errore', res.errors.join(' · '), sint);
      var rec = res.rec, key = planSpesaKey_(rec);
      if (o.id && idsDb[o.id]) return push(i, 'duplicata', 'ID già presente nel database: riga saltata (nessun aggiornamento)', sint);
      if (o.id && batchIds[o.id]) return push(i, 'duplicata', 'ID ripetuto nel file', sint);
      seen[key] = (seen[key] || 0) + 1;
      if (!o.id && seen[key] <= (inDb[key] || 0)) return push(i, 'duplicata', 'Già presente nel database (stessa data, descrizione e importo)', sint);
      if (o.id) batchIds[o.id] = true;
      rec.id = o.id || gen(); rec.creato_il = nowIso_(); rec.aggiornato_il = rec.creato_il;
      plan.push(rec);
      push(i, 'nuova', '', rec.data + ' · ' + rec.descrizione + ' · ' + rec.importo.toFixed(2).replace('.', ',') + ' €');
    } catch (e) {
      push(i, 'errore', e instanceof AppError ? e.message : 'Errore: ' + e.message, sint);
    }
  });

  var nuoveCat = [], nk = {};
  plan.forEach(function (r) {
    if (r.categoria && !cats.some(function (x) { return lower_(x) === lower_(r.categoria); }) && !nk[lower_(r.categoria)]) { nk[lower_(r.categoria)] = true; nuoveCat.push(r.categoria); }
  });
  var n = { righe: results.length, nuove: 0, duplicate: 0, errori: 0 }, totale = 0;
  results.forEach(function (r) { if (r.stato === 'nuova') n.nuove++; else if (r.stato === 'duplicata') n.duplicate++; else n.errori++; });
  plan.forEach(function (r) { totale += r.importo; });
  var summary = {
    table: 'PianoSpese', filename: filename || '', conteggi: n, totale_nuove: round2_(totale), nuove_categorie: nuoveCat,
    modalita: 'Solo inserimento di nuove spese: quelle esistenti non vengono modificate',
    intestazioni: { riconosciute: riconosciute, ignorate: ignorate },
    anteprima: { headers: parsed.headers, rows: parsed.rows.slice(0, 5) },
    righe: results.filter(function (r) { return r.stato !== 'nuova'; }).concat(results.filter(function (r) { return r.stato === 'nuova'; })).slice(0, 300),
    commit: commit, inserite: 0, esito: 'anteprima'
  };
  if (!commit) return summary;
  if (strict && n.errori > 0) {
    logImport_('PianoSpese', filename, 'strict', n, 0, 'annullata: presenti righe con errori');
    summary.esito = 'annullata'; summary.messaggio = 'Importazione annullata: ci sono righe con errori e hai scelto di importare solo file senza errori.';
    return summary;
  }
  if (plan.length) {
    insertMany_('PianoSpese', plan);
    nuoveCat.forEach(function (c) { planAddCategoria_('spesa', c); });
  }
  summary.inserite = plan.length;
  summary.esito = plan.length ? 'completata' : 'nessuna riga inserita';
  summary.messaggio = plan.length + ' spese inserite' + (nuoveCat.length ? ', ' + nuoveCat.length + (nuoveCat.length === 1 ? ' categoria creata' : ' categorie create') : '') +
    (n.duplicate ? ', ' + n.duplicate + ' duplicate saltate' : '') + (n.errori ? ', ' + n.errori + ' righe con errori scartate' : '') + '.';
  logImport_('PianoSpese', filename, 'inserimento', n, plan.length, summary.esito);
  resetCache_();
  return summary;
}
