/**
 * Logic.gs — regole di business e operazioni di scrittura validate lato server.
 * Tutte le funzioni di scrittura sono chiamate dentro withLock_().
 */

function stamp_(rec, isNew, keepCreated) {
  var now = nowIso_();
  if (isNew && !(keepCreated && rec.creato_il)) rec.creato_il = now;
  rec.aggiornato_il = now;
  return rec;
}

function failIf_(errors) {
  if (errors && errors.length) throw new AppError('VALIDAZIONE', errors.join(' · '), errors);
}

/** Verifica del conflitto di aggiornamento (ottimistico) sulla base di aggiornato_il. */
function checkVersion_(existing, input) {
  if (input.aggiornato_il && existing.aggiornato_il && input.aggiornato_il !== existing.aggiornato_il) {
    throw new AppError('CONFLITTO', 'Questo record è stato modificato altrove (es. da un altro dispositivo). Ricarica la lista e riprova.');
  }
}

// ---------- generico (Soggetti, Servizi, Opportunita, Spese ...) ----------

function saveGeneric_(table, input, hooks, dry) {
  var ctx = settingsCtx_();
  var existing = input.id ? findById_(table, input.id) : null;
  if (input.id && !existing) throw new AppError('NON_TROVATO', 'Record non trovato: ' + input.id);
  var merged = existing ? Object.assign({}, existing, input) : Object.assign({}, input);
  if (existing) checkVersion_(existing, input);
  if (hooks && hooks.before) merged = hooks.before(merged, existing, ctx) || merged;
  var res = normalizeRecord_(table, merged, ctx, { isUpdate: !!existing });
  failIf_(res.errors);
  var rec = res.rec;
  if (dry) return rec; // solo validazione: nessuna scrittura
  if (existing) {
    rec.id = existing.id; rec.creato_il = existing.creato_il;
    stamp_(rec, false);
    updateRecord_(table, rec);
  } else {
    rec.id = newId_(table);
    stamp_(rec, true);
    insertMany_(table, [rec]);
  }
  if (hooks && hooks.after) hooks.after(rec, existing, ctx);
  return rec;
}

function saveSoggetto_(input, dry) {
  return saveGeneric_('Soggetti', input, {
    before: function (m, ex) {
      if (m.id && m.committente_predefinito_id === m.id) m.committente_predefinito_id = '';
      return m;
    }
  });
}

function servizioDefaults_(m, ctx) {
  if (isBlank_(m.arrotondamento_min)) m.arrotondamento_min = (m.modalita_prezzo === 'oraria' || isBlank_(m.modalita_prezzo)) ? num_(ctx.settings.arrotondamento_default_min) : 0;
  if (isBlank_(m.durata_giornata_min)) m.durata_giornata_min = num_(ctx.settings.durata_giornata_default_min) || 480;
  return m;
}

/**
 * Controlli sul servizio a catalogo: codice alfanumerico univoco, trattamento fiscale presente nell'elenco.
 * Modifica m (codice ripulito, nome canonico del regime). Restituisce l'elenco degli errori.
 */
function servizioChecks_(m, ctx, batchCodes) {
  var errors = [];
  var cod = String(m.codice === undefined || m.codice === null ? '' : m.codice).trim();
  if (cod) {
    if (!/^[A-Za-z0-9._\-\/]+$/.test(cod)) errors.push('Il codice può contenere solo lettere, numeri e . _ - /');
    var dup = readTable_('Servizi').filter(function (s) { return s.id !== m.id && lower_(s.codice) === lower_(cod); })[0];
    if (dup) errors.push('Il codice «' + cod + '» è già usato dal servizio «' + dup.nome + '»');
    if (batchCodes) { if (batchCodes[lower_(cod)]) errors.push('Il codice «' + cod + '» è ripetuto nel file'); else batchCodes[lower_(cod)] = true; }
  }
  m.codice = cod;
  var reg = regimeByName_({ regimi: parseRegimi_(ctx.settings) }, m.trattamento_fiscale);
  if (!isBlank_(m.trattamento_fiscale) && !reg) errors.push('Trattamento fiscale non presente nell\'elenco: ' + m.trattamento_fiscale);
  if (!reg && isBlank_(m.trattamento_fiscale) && m.modalita_prezzo !== 'nessuno') reg = defaultRegime_(ctx.settings); // predefinito: il primo (forfettario)
  if (reg) m.trattamento_fiscale = reg.nome;
  return errors;
}

function saveServizio_(input, dry) {
  return saveGeneric_('Servizi', input, {
    before: function (m, ex, ctx) {
      if (!ex) servizioDefaults_(m, ctx);
      failIf_(servizioChecks_(m, ctx));
      return m;
    }
  }, dry);
}

function saveOpportunita_(input, dry) {
  return saveGeneric_('Opportunita', input, {
    before: function (m) {
      if (!m.data_apertura) m.data_apertura = todayRome_();
      if (!m.committente_id && m.cliente_id) {
        var c = findById_('Soggetti', m.cliente_id);
        if (c) m.committente_id = c.committente_predefinito_id || c.id;
      }
      if (!m.categoria && m.servizio_id) { var sv = findById_('Servizi', m.servizio_id); if (sv) m.categoria = sv.categoria || ''; }
      var da = normDate_(m.data_apertura), dc = normDate_(m.data_chiusura);
      if (da && dc && dc < da) throw new AppError('VALIDAZIONE', 'La data di chiusura precede la data di apertura.');
      return m;
    }
  });
}

function spesaDefaults_(m, isNew, input) {
  var a = m.attivita_id ? findById_('Attivita', m.attivita_id) : null;
  var o = m.opportunita_id ? findById_('Opportunita', m.opportunita_id) : null;
  if (a && !m.opportunita_id && a.opportunita_id) m.opportunita_id = a.opportunita_id;
  var add = toNumber_(m.importo_addebitato);
  if (!m.committente_id && add > 0) m.committente_id = (a && a.committente_id) || (o && o.committente_id) || '';
  if (isBlank_(m.stato_riconoscimento) || (isNew && !input.stato_riconoscimento)) m.stato_riconoscimento = add > 0 ? 'da_richiedere' : 'non_addebitata';
  return m;
}

function saveSpesa_(input, dry) {
  return saveGeneric_('Spese', input, {
    before: function (m, ex) { return spesaDefaults_(m, !ex, input); }
  }, dry);
}

// ---------- attività ----------

function allData_() {
  return {
    attivita: readTable_('Attivita'), compensi: readTable_('Compensi'), documenti: readTable_('Documenti'),
    pagamenti: readTable_('Pagamenti'), spese: readTable_('Spese'), opportunita: readTable_('Opportunita'),
    soggetti: readTable_('Soggetti'), servizi: readTable_('Servizi'), anticipi: readTable_('Anticipi')
  };
}

/**
 * Prepara un record Attività (validazione, snapshot tariffa, arrotondamento, compenso).
 * input.importo_manuale (bool): il compenso è stato digitato dall'utente.
 * Restituisce {rec, importo, compenso_tipo}.
 */
function prepareAttivita_(input, existing, ctx) {
  var m = existing ? Object.assign({}, existing, input) : Object.assign({}, input);
  if (!m.data) m.data = todayRome_();

  // durata
  var d = toNumber_(m.durata_min);
  if ((d === null || isNaN(d)) && m.ora_inizio && m.ora_fine) {
    var calc = minutesBetween_(m.ora_inizio, m.ora_fine);
    if (calc !== null) m.durata_min = calc;
  }

  var srv = m.servizio_id ? findById_('Servizi', m.servizio_id) : null;
  var cli = m.cliente_id ? findById_('Soggetti', m.cliente_id) : null;

  // snapshot tariffa: nuovo record, oppure servizio cambiato, oppure snapshot mancante
  var srvChanged = !!existing && (existing.servizio_id || '') !== (m.servizio_id || '');
  if (!existing || srvChanged || isBlank_(m.modalita_prezzo_snap)) {
    m.modalita_prezzo_snap = srv ? srv.modalita_prezzo : 'nessuno';
    m.arrotondamento_snap = srv ? num_(srv.arrotondamento_min) : 0;
    m.durata_giornata_snap = srv ? num_(srv.durata_giornata_min) : '';
    var tIn = input.tariffa_snap;
    var stale = srvChanged && !isBlank_(tIn) && num_(tIn) === num_(existing.tariffa_snap); // il client ha rimandato la vecchia tariffa
    m.tariffa_snap = (!isBlank_(tIn) && !stale) ? tIn : (srv ? srv.tariffa : '');
  }
  if (!m.categoria && srv) m.categoria = srv.categoria || '';
  // il titolo dell'attività è il nome del prodotto a catalogo
  var oldSrv = existing && existing.servizio_id ? findById_('Servizi', existing.servizio_id) : null;
  if (srv && (!m.descrizione || (srvChanged && oldSrv && m.descrizione === oldSrv.nome))) m.descrizione = srv.nome;

  // trattamento fiscale: dal servizio, modificabile sulla singola attività
  var tIn2 = input.trattamento_fiscale;
  var staleT = srvChanged && !isBlank_(tIn2) && lower_(tIn2) === lower_(existing.trattamento_fiscale);
  if (!existing || srvChanged || isBlank_(m.trattamento_fiscale)) m.trattamento_fiscale = (!isBlank_(tIn2) && !staleT) ? tIn2 : (srv ? srv.trattamento_fiscale : '');
  var reg = regimeByName_({ regimi: parseRegimi_(ctx.settings) }, m.trattamento_fiscale);
  if (reg) m.trattamento_fiscale = reg.nome;
  m.fatturabile = reg ? reg.fattura : 'da_verificare';

  // committente predefinito: uguale al cliente, o committente predefinito del cliente
  if (!m.committente_id && cli) m.committente_id = cli.committente_predefinito_id || cli.id;
  m.committente_uguale = (m.committente_id && m.cliente_id) ? (m.committente_id === m.cliente_id ? 'si' : 'no') : '';

  if (isBlank_(m.origine)) m.origine = input.timer_id ? 'timer' : 'manuale';
  if (input.timer_id) m.timer_id = input.timer_id;

  // durata fatturabile: sempre per servizi a ore; per gli altri solo se l'arrotondamento è configurato esplicitamente
  var res0 = normalizeRecord_('Attivita', m, ctx, { isUpdate: !!existing });
  var tmp = res0.rec;
  var durata = num_(tmp.durata_min);
  var modalita = tmp.modalita_prezzo_snap || 'nessuno';
  var step = num_(tmp.arrotondamento_snap);
  if (modalita === 'oraria' || step > 0) tmp.durata_fatt_min = roundBillable_(durata, step);
  else tmp.durata_fatt_min = '';

  // compenso
  var manual = input.importo_manuale === true || input.importo_manuale === 'true';
  var computed = computeCompenso_({ modalita: modalita, tariffa: tmp.tariffa_snap, durata_min: durata, durata_fatt_min: tmp.durata_fatt_min, quantita: tmp.quantita });
  var importo = null, tipo = 'nessuno';
  var typed = toNumber_(input.importo_compenso !== undefined ? input.importo_compenso : (existing && existing.compenso_tipo === 'manuale' ? existing.importo_compenso : ''));
  if (manual && typed !== null && !isNaN(typed)) { importo = round2_(typed); tipo = 'manuale'; }
  else if (!manual && existing && existing.compenso_tipo === 'manuale' && input.importo_compenso === undefined) {
    importo = num_(existing.importo_compenso); tipo = 'manuale';
  } else if (computed !== null) { importo = computed; tipo = 'calcolato'; }
  tmp.importo_compenso = importo === null ? '' : importo;
  tmp.compenso_tipo = tipo;
  if (importo !== null && importo < 0) res0.errors.push('Il compenso non può essere negativo');
  if (importo !== null && !reg && isBlank_(m.trattamento_fiscale)) { reg = defaultRegime_(ctx.settings); if (reg) { tmp.trattamento_fiscale = reg.nome; tmp.fatturabile = reg.fattura; } }
  if (importo !== null && !reg) res0.errors.push('Trattamento fiscale non presente nell\'elenco: ' + m.trattamento_fiscale);

  // stato del compenso: prestazione svolta (maturato) o solo pianificata (previsto)
  var sc = input.stato_compenso === 'previsto' || input.stato_compenso === 'maturato' ? input.stato_compenso : '';
  if (!existing && !sc) sc = tmp.data > todayRome_() ? 'previsto' : 'maturato';

  failIf_(res0.errors);
  return { rec: tmp, importo: importo, tipo: tipo, statoCompenso: sc };
}

/** Campi del compenso che derivano dal trattamento fiscale e dai documenti emessi (scritti per leggibilità del foglio). */
function derivedCompensoFields_(c, settings, docSum) {
  var reg = regimeByName_({ regimi: parseRegimi_(settings) }, c.trattamento_fiscale);
  var fattura = reg ? reg.fattura === 'si' : true;
  var imp = num_(c.importo_lordo);
  var ritPct = !isBlank_(c.ritenuta_pct) ? num_(c.ritenuta_pct) : (reg && reg.ritenuta_pct !== null ? reg.ritenuta_pct : 0);
  var rit = ritPct > 0; // una ritenuta allo 0% è come nessuna ritenuta
  var sd = c.stato_compenso !== 'maturato' ? '' : (!fattura ? 'nessuna_fattura' : (imp > 0 && docSum + 0.004 >= imp ? 'emesso' : (docSum > 0 ? 'parziale' : 'da_emettere')));
  return { fatturabile: reg ? reg.fattura : 'da_verificare', ritenuta_applica: rit ? 'si' : 'no', stato_documento: sd };
}

function emessiSum_(compensoId) {
  return sumField_(readTable_('Documenti').filter(function (d) { return d.compenso_id === compensoId && d.stato === 'emesso'; }), 'importo');
}

/** Costruisce (senza scrivere) il record Compenso collegato a un'attività. */
function newCompensoRecord_(att, importo, srv, ctx, stato) {
  var base = {
    attivita_id: att.id, opportunita_id: att.opportunita_id, committente_id: att.committente_id,
    descrizione: att.descrizione, data_maturazione: att.data, importo_lordo: importo, stato_compenso: stato || 'maturato',
    trattamento_fiscale: att.trattamento_fiscale,
    accantonamento_pct: srv ? srv.accantonamento_pct : '', ritenuta_pct: srv ? srv.ritenuta_pct : ''
  };
  var r = normalizeRecord_('Compensi', Object.assign(base, derivedCompensoFields_(base, ctx.settings, 0)), { settings: ctx.settings, exists: function (t, id) { return (t === 'Attivita' && id === att.id) || ctx.exists(t, id); } }, {});
  failIf_(r.errors);
  return r.rec;
}

/** Allinea (crea/aggiorna/elimina) il Compenso collegato all'attività. Restituisce il compenso o null. */
function syncCompenso_(att, importo, srv, ctx, stato) {
  var comp = readTable_('Compensi').filter(function (c) { return c.attivita_id === att.id; })[0] || null;
  if (importo === null || importo === undefined) {
    if (comp) {
      var hasChildren = readTable_('Pagamenti').some(function (p) { return p.compenso_id === comp.id; }) ||
        readTable_('Documenti').some(function (p) { return p.compenso_id === comp.id; });
      if (hasChildren) throw new AppError('VINCOLO', 'Il compenso collegato ha pagamenti o documenti: non posso rimuoverlo da qui. Modificalo nella sezione Compensi.');
      deleteRecord_('Compensi', comp.id);
    }
    return null;
  }
  if (!comp) {
    var nr = newCompensoRecord_(att, importo, srv, ctx, stato);
    nr.id = newId_('Compensi');
    stamp_(nr, true);
    insertMany_('Compensi', [nr]);
    return nr;
  }
  var upd = Object.assign({}, comp, {
    importo_lordo: importo, committente_id: att.committente_id, data_maturazione: att.data,
    opportunita_id: att.opportunita_id, descrizione: att.descrizione || comp.descrizione, trattamento_fiscale: att.trattamento_fiscale
  });
  if (stato) upd.stato_compenso = stato;
  Object.assign(upd, derivedCompensoFields_(upd, ctx.settings, emessiSum_(comp.id)));
  var r2 = normalizeRecord_('Compensi', upd, ctx, { isUpdate: true });
  failIf_(r2.errors);
  r2.rec.id = comp.id; r2.rec.creato_il = comp.creato_il;
  stamp_(r2.rec, false);
  updateRecord_('Compensi', r2.rec);
  return r2.rec;
}

function markTimerRegistered_(timerId, attId) {
  var t = findById_('Timer', timerId);
  if (!t) throw new AppError('NON_TROVATO', 'Timer non trovato');
  if (t.attivita_id) throw new AppError('DUPLICATO', 'Questo timer è già stato registrato come attività (' + t.attivita_id + ').');
  if (t.stato !== 'concluso') throw new AppError('VINCOLO', 'Il timer non è concluso: fermalo prima di registrare l\'attività.');
  t.attivita_id = attId;
  stamp_(t, false);
  updateRecord_('Timer', t);
}

function saveAttivita_(input, dry) {
  var ctx = settingsCtx_();
  var existing = input.id ? findById_('Attivita', input.id) : null;
  if (input.id && !existing) throw new AppError('NON_TROVATO', 'Attività non trovata');
  if (existing) checkVersion_(existing, input);
  if (!existing && input.timer_id) {
    var t = findById_('Timer', input.timer_id);
    if (t && t.attivita_id) throw new AppError('DUPLICATO', 'Questo timer è già stato registrato come attività.');
  }
  var p = prepareAttivita_(input, existing, ctx);
  var rec = p.rec;
  if (dry) return rec;
  if (existing) { rec.id = existing.id; rec.creato_il = existing.creato_il; stamp_(rec, false); }
  else { rec.id = newId_('Attivita'); stamp_(rec, true); }
  var srv = rec.servizio_id ? findById_('Servizi', rec.servizio_id) : null;
  // il compenso prima dell'attività: se fallisce, nulla viene scritto
  if (existing) updateRecord_('Attivita', rec); else insertMany_('Attivita', [rec]);
  try { syncCompenso_(rec, p.importo, srv, ctx, p.statoCompenso); }
  catch (e) {
    if (existing) updateRecord_('Attivita', existing); else deleteRecord_('Attivita', rec.id);
    throw e;
  }
  if (!existing && input.timer_id) {
    try { markTimerRegistered_(input.timer_id, rec.id); }
    catch (e2) { deleteRecord_('Attivita', rec.id); var c = readTable_('Compensi').filter(function (x) { return x.attivita_id === rec.id; })[0]; if (c) deleteRecord_('Compensi', c.id); throw e2; }
  }
  return rec;
}

// ---------- compensi / documenti / pagamenti ----------

function saveCompenso_(input, dry) {
  var out = saveGeneric_('Compensi', input, {
    before: function (m, ex, ctx) {
      if (!m.data_maturazione) m.data_maturazione = todayRome_();
      var a = m.attivita_id ? findById_('Attivita', m.attivita_id) : null;
      var o = m.opportunita_id ? findById_('Opportunita', m.opportunita_id) : null;
      if (!m.committente_id) m.committente_id = (a && a.committente_id) || (o && o.committente_id) || '';
      if (!m.descrizione) { var sv = o && o.servizio_id ? findById_('Servizi', o.servizio_id) : null; m.descrizione = (sv && sv.nome) || (o && o.nome) || (a && a.descrizione) || ''; }
      if (m.attivita_id) {
        var other = readTable_('Compensi').filter(function (c) { return c.attivita_id === m.attivita_id && c.id !== m.id; })[0];
        if (other) throw new AppError('DUPLICATO', 'Esiste già un compenso collegato a questa attività (' + other.id + ').');
      }
      var reg = regimeByName_({ regimi: parseRegimi_(ctx.settings) }, m.trattamento_fiscale);
      if (!reg && isBlank_(m.trattamento_fiscale)) reg = defaultRegime_(ctx.settings);
      if (!reg) throw new AppError('VALIDAZIONE', 'Trattamento fiscale non presente nell\'elenco: ' + m.trattamento_fiscale);
      m.trattamento_fiscale = reg.nome;
      return m;
    },
    after: function (rec) {
      if (rec.attivita_id) { // mantiene allineata l'attività
        var a = findById_('Attivita', rec.attivita_id);
        if (a && (num_(a.importo_compenso) !== num_(rec.importo_lordo) || a.trattamento_fiscale !== rec.trattamento_fiscale)) {
          a.importo_compenso = rec.importo_lordo; a.compenso_tipo = 'manuale'; a.trattamento_fiscale = rec.trattamento_fiscale; stamp_(a, false);
          updateRecord_('Attivita', a);
        }
      }
      refreshCompensoDerived_(rec.id);
    }
  }, dry);
  return (out && out.id && findById_('Compensi', out.id)) || out;
}

/** Ricalcola fatturabile / stato documento / ritenuta del compenso da trattamento fiscale e documenti emessi. */
function refreshCompensoDerived_(compensoId) {
  var c = findById_('Compensi', compensoId);
  if (!c) return;
  var d = derivedCompensoFields_(c, readSettings_(), emessiSum_(compensoId)), ch = false;
  Object.keys(d).forEach(function (k) { if (c[k] !== d[k]) { c[k] = d[k]; ch = true; } });
  if (ch) { stamp_(c, false); updateRecord_('Compensi', c); }
}

function saveDocumento_(input, dry) {
  var rec = saveGeneric_('Documenti', input, {
    before: function (m) {
      if (!m.data) m.data = todayRome_();
      if (!m.committente_id && m.compenso_id) { var c = findById_('Compensi', m.compenso_id); if (c) m.committente_id = c.committente_id; }
      return m;
    }
  }, dry);
  if (dry) return rec;
  refreshCompensoDerived_(rec.compenso_id);
  return rec;
}

function savePagamento_(input, dry) {
  var warn = [];
  var rec = saveGeneric_('Pagamenti', input, {
    before: function (m) {
      if (!m.data) m.data = todayRome_();
      return m;
    },
    after: function (r) {
      var c = findById_('Compensi', r.compenso_id);
      if (!c) return;
      var tot = sumField_(readTable_('Pagamenti').filter(function (p) { return p.compenso_id === r.compenso_id; }), 'importo');
      if (tot > num_(c.importo_lordo) + 0.004) warn.push('Attenzione: i pagamenti (' + tot.toFixed(2).replace('.', ',') + ' €) superano il compenso (' + num_(c.importo_lordo).toFixed(2).replace('.', ',') + ' €).');
    }
  }, dry);
  rec._avvisi = warn;
  return rec;
}

// ---------- eliminazioni (singolo record, con controlli di integrità) ----------

function countRefs_(table, field, id) {
  return readTable_(table).filter(function (r) { return r[field] === id; }).length;
}

function removeRecord_(table, id) {
  var rec = findById_(table, id);
  if (!rec) throw new AppError('NON_TROVATO', 'Record non trovato');
  function block(msg) { throw new AppError('VINCOLO', msg); }
  switch (table) {
    case 'Soggetti': {
      var n = countRefs_('Attivita', 'cliente_id', id) + countRefs_('Attivita', 'committente_id', id) + countRefs_('Opportunita', 'cliente_id', id) +
        countRefs_('Opportunita', 'committente_id', id) + countRefs_('Compensi', 'committente_id', id) + countRefs_('Pagamenti', 'pagatore_id', id) +
        countRefs_('Spese', 'committente_id', id) + countRefs_('Documenti', 'committente_id', id) + countRefs_('Soggetti', 'committente_predefinito_id', id) +
        countRefs_('Servizi', 'committente_predefinito_id', id) +
        countRefs_('Anticipi', 'committente_id', id) + countRefs_('Anticipi', 'cliente_id', id) + countRefs_('Anticipi', 'pagatore_id', id);
      if (n) block('Il soggetto è usato in ' + n + ' registrazioni: non può essere eliminato. Impostalo come «non attivo».');
      break;
    }
    case 'Servizi': {
      var m = countRefs_('Attivita', 'servizio_id', id) + countRefs_('Opportunita', 'servizio_id', id);
      if (m) block('Il servizio è usato in ' + m + ' registrazioni: non può essere eliminato. Impostalo come «non attivo».');
      break;
    }
    case 'Opportunita': {
      var o = countRefs_('Attivita', 'opportunita_id', id) + countRefs_('Compensi', 'opportunita_id', id) + countRefs_('Spese', 'opportunita_id', id);
      if (o) block('L\'opportunità ha ' + o + ' attività/compensi/spese collegati: scollegali prima di eliminarla.');
      break;
    }
    case 'Attivita': {
      var comp = readTable_('Compensi').filter(function (c) { return c.attivita_id === id; })[0];
      if (comp) {
        if (countRefs_('Pagamenti', 'compenso_id', comp.id) || countRefs_('Documenti', 'compenso_id', comp.id))
          block('L\'attività ha un compenso con pagamenti o documenti: eliminali prima dalla sezione Compensi.');
        deleteRecord_('Compensi', comp.id);
      }
      readTable_('Spese').filter(function (s) { return s.attivita_id === id; }).forEach(function (s) {
        s.attivita_id = ''; stamp_(s, false); updateRecord_('Spese', s);
      });
      readTable_('Timer').filter(function (t) { return t.attivita_id === id; }).forEach(function (t) {
        t.attivita_id = ''; t.stato = 'annullato'; stamp_(t, false); updateRecord_('Timer', t);
      });
      break;
    }
    case 'Compensi': {
      if (countRefs_('Pagamenti', 'compenso_id', id) || countRefs_('Documenti', 'compenso_id', id))
        block('Il compenso ha pagamenti o documenti collegati: eliminali prima.');
      if (rec.attivita_id) {
        var a = findById_('Attivita', rec.attivita_id);
        if (a) { a.importo_compenso = ''; a.compenso_tipo = 'nessuno'; stamp_(a, false); updateRecord_('Attivita', a); }
      }
      break;
    }
    case 'Anticipi': {
      if (countRefs_('Pagamenti', 'anticipo_id', id)) block('L\'anticipo è stato assegnato a dei compensi: usa «Annulla assegnazioni» prima di eliminarlo.');
      break;
    }
    case 'Documenti': case 'Pagamenti': case 'Spese': case 'PianoIntroiti': case 'PianoSpese': break;
    default: block('Eliminazione non consentita per questa tabella.');
  }
  deleteRecord_(table, id);
  if (table === 'Documenti') refreshCompensoDerived_(rec.compenso_id);
  return { id: id };
}

// ---------- anticipi ----------

function saveAnticipo_(input, dry) {
  return saveGeneric_('Anticipi', input, {
    before: function (m, ex) {
      if (!m.data) m.data = todayRome_();
      if (ex) {
        var usato = sumField_(readTable_('Pagamenti').filter(function (p) { return p.anticipo_id === ex.id; }), 'importo');
        if (num_(m.importo) + 0.004 < usato) throw new AppError('VALIDAZIONE', 'L\'importo non può essere inferiore a quanto è già stato assegnato ai compensi (' + usato.toFixed(2).replace('.', ',') + ' €).');
      }
      return m;
    }
  }, dry);
}

function anticipoUsato_(id) {
  return sumField_(readTable_('Pagamenti').filter(function (p) { return p.anticipo_id === id; }), 'importo');
}

/**
 * Assegna un anticipo ai compensi: per ogni compenso maturato con residuo, più vecchi prima, registra un pagamento
 * (con la data dell'anticipo) e, se l'anticipo è già fatturato e il compenso prevede fattura, il documento corrispondente.
 * p: {anticipo_id, compenso_ids?}. Senza compenso_ids: tutti i compensi maturati del committente (e del cliente, se indicato).
 */
function anticipoAlloca_(p) {
  var an = findById_('Anticipi', p.anticipo_id);
  if (!an) throw new AppError('NON_TROVATO', 'Anticipo non trovato');
  var ctx = buildCtx_(allData_(), readSettings_());
  var disponibile = anticipoView_(an, ctx).residuo;
  if (disponibile <= 0) throw new AppError('VALIDAZIONE', 'Questo anticipo è già stato assegnato per intero.');
  var comps;
  if (p.compenso_ids && p.compenso_ids.length) {
    var byId = indexBy_(readTable_('Compensi'), 'id');
    comps = p.compenso_ids.map(function (i) { return byId[i]; }).filter(Boolean);
  } else {
    comps = readTable_('Compensi').filter(function (c) {
      var v = compensoView_(c, ctx);
      return c.committente_id === an.committente_id && (!an.cliente_id || v.cliente_id === an.cliente_id);
    });
  }
  comps.sort(function (a, b) { return (a.data_maturazione + a.creato_il) < (b.data_maturazione + b.creato_il) ? -1 : 1; });
  var fatturato = !isBlank_(an.fattura_data), plan = [], saltati = [], resto = disponibile;
  comps.forEach(function (c) {
    if (resto <= 0.004) return;
    var v = compensoView_(c, ctx), label = bulkLabel_('Compensi', c);
    if (!v.maturato) { saltati.push({ label: label, messaggio: 'previsto: non ancora maturato' }); return; }
    if (v.residuo <= 0) { saltati.push({ label: label, messaggio: 'già incassato per intero' }); return; }
    var quota = round2_(Math.min(v.residuo, resto));
    resto = round2_(resto - quota);
    var item = { compenso: c, label: label, quota: quota,
      pagamento: { compenso_id: c.id, data: an.data, importo: quota, metodo: an.metodo, pagatore_id: an.pagatore_id || '', note: 'Da anticipo', anticipo_id: an.id } };
    if (fatturato && v.fattura === 'si' && v.da_documentare > 0) {
      item.documento = { compenso_id: c.id, tipo: 'fattura', numero: an.fattura_numero || '', data: an.fattura_data, importo: round2_(Math.min(v.da_documentare, quota)), stato: 'emesso', note: 'Anticipo fatturato', anticipo_id: an.id };
    }
    plan.push(item);
  });
  if (!plan.length) throw new AppError('VALIDAZIONE', 'Nessun compenso a cui assegnare l\'anticipo (maturati e non ancora incassati).', saltati);
  plan.forEach(function (it) { savePagamento_(it.pagamento, true); if (it.documento) saveDocumento_(it.documento, true); });
  plan.forEach(function (it) { savePagamento_(it.pagamento, false); if (it.documento) saveDocumento_(it.documento, false); });
  return { assegnati: plan.length, importo: round2_(disponibile - resto), residuo: resto, saltati: saltati,
    dettaglio: plan.map(function (it) { return { label: it.label, quota: it.quota, fatturata: !!it.documento }; }) };
}

/** Annulla tutte le assegnazioni di un anticipo (pagamenti e documenti generati). */
function anticipoRilascia_(id) {
  var an = findById_('Anticipi', id);
  if (!an) throw new AppError('NON_TROVATO', 'Anticipo non trovato');
  var pay = readTable_('Pagamenti').filter(function (p) { return p.anticipo_id === id; });
  var docs = readTable_('Documenti').filter(function (d) { return d.anticipo_id === id; });
  var comps = {};
  pay.forEach(function (p) { comps[p.compenso_id] = true; deleteRecord_('Pagamenti', p.id); });
  docs.forEach(function (d) { comps[d.compenso_id] = true; deleteRecord_('Documenti', d.id); });
  Object.keys(comps).forEach(function (c) { refreshCompensoDerived_(c); });
  return { pagamenti: pay.length, documenti: docs.length };
}


/**
 * Report sintetico dei compensi da contabilizzare: raggruppa per codice servizio e tariffa singola.
 * p: {filters, ids?}. Con ids si considerano solo i compensi selezionati (tra quelli che rispettano i filtri).
 * Giornate/ore: per i servizi a giornata = quantità; altrimenti ore fatturabili (e giornate equivalenti).
 */
function reportCompensi_(p) {
  var f = p.filters || {}, ids = p.ids && p.ids.length ? p.ids : null;
  var d = allData_(), st = readSettings_();
  var attById = indexBy_(d.attivita, 'id'), srvById = indexBy_(d.servizi, 'id');
  var defG = num_(st.durata_giornata_default_min) || 480;
  var pick = {}; if (ids) ids.forEach(function (i) { pick[i] = true; });
  var comps = compensiFiltrati_(f).filter(function (c) { return !ids || pick[c.id]; });
  if (!comps.length) throw new AppError('VALIDAZIONE', 'Nessun compenso da includere nel report.');
  var groups = {}, order = [], tot = { n: 0, giornate: 0, ore: 0, importo: 0 }, dmin = '', dmax = '';
  comps.forEach(function (c) {
    var att = attById[c.attivita_id] || null;
    var sid = (att && att.servizio_id) || c._v.servizio_id, srv = sid ? srvById[sid] : null;
    var modo = att ? (att.modalita_prezzo_snap || (srv && srv.modalita_prezzo) || '') : 'manuale';
    var tar = att && !isBlank_(att.tariffa_snap) ? num_(att.tariffa_snap) : (srv && !att ? num_(srv.tariffa) : null);
    var gmin = (att && num_(att.durata_giornata_snap)) || (srv && num_(srv.durata_giornata_min)) || defG;
    var ore = 0, gg = 0;
    if (att) {
      var min = !isBlank_(att.durata_fatt_min) ? num_(att.durata_fatt_min) : num_(att.durata_min);
      if (modo === 'giornaliera' && !isBlank_(att.quantita)) { gg = num_(att.quantita); ore = gg * gmin / 60; }
      else { ore = min / 60; gg = min / gmin; }
    }
    var key = [srv ? srv.codice || srv.id : (att ? '' : 'manuale'), modo, tar === null ? '' : tar].join('|');
    var g = groups[key];
    if (!g) {
      g = groups[key] = { codice: srv ? (srv.codice || '') : '', servizio: srv ? srv.nome : (att ? (att.descrizione || 'Attività senza servizio') : 'Compensi manuali'), modalita: modo, tariffa: tar, n: 0, giornate: 0, ore: 0, importo: 0 };
      order.push(key);
    }
    var imp = num_(c.importo_lordo);
    g.n++; g.giornate += gg; g.ore += ore; g.importo += imp;
    tot.n++; tot.giornate += gg; tot.ore += ore; tot.importo += imp;
    if (!dmin || c.data_maturazione < dmin) dmin = c.data_maturazione;
    if (!dmax || c.data_maturazione > dmax) dmax = c.data_maturazione;
  });
  var gruppi = order.map(function (k) {
    var g = groups[k]; g.giornate = Math.round(g.giornate * 100) / 100; g.ore = Math.round(g.ore * 100) / 100; g.importo = round2_(g.importo); return g;
  }).sort(function (a, b) { return (a.codice || '~') < (b.codice || '~') ? -1 : ((a.codice || '~') > (b.codice || '~') ? 1 : 0); });
  tot.giornate = Math.round(tot.giornate * 100) / 100; tot.ore = Math.round(tot.ore * 100) / 100; tot.importo = round2_(tot.importo);
  var hd = ['Codice', 'Servizio', 'Modalità', 'N. movimenti', 'Giornate', 'Ore', 'Tariffa singola', 'Totale'];
  var rows = gruppi.map(function (g) { return [g.codice, g.servizio, g.modalita, g.n, g.giornate, g.ore, g.tariffa === null ? '' : g.tariffa, g.importo]; });
  rows.push(['', 'TOTALE', '', tot.n, tot.giornate, tot.ore, '', tot.importo]);
  return { gruppi: gruppi, totali: tot, dal: dmin, al: dmax, csv: toCsv_(hd, rows), filename: stampName_('report_compensi', 'csv') };
}
