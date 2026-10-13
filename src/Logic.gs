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

function saveGeneric_(table, input, hooks) {
  var ctx = settingsCtx_();
  var existing = input.id ? findById_(table, input.id) : null;
  if (input.id && !existing) throw new AppError('NON_TROVATO', 'Record non trovato: ' + input.id);
  var merged = existing ? Object.assign({}, existing, input) : Object.assign({}, input);
  if (existing) checkVersion_(existing, input);
  if (hooks && hooks.before) merged = hooks.before(merged, existing, ctx) || merged;
  var res = normalizeRecord_(table, merged, ctx, { isUpdate: !!existing });
  failIf_(res.errors);
  var rec = res.rec;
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

function saveSoggetto_(input) {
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

function saveServizio_(input) {
  return saveGeneric_('Servizi', input, {
    before: function (m, ex, ctx) {
      if (!ex) {
        servizioDefaults_(m, ctx);
      }
      return m;
    }
  });
}

function saveOpportunita_(input) {
  return saveGeneric_('Opportunita', input, {
    before: function (m) {
      if (!m.data_apertura) m.data_apertura = todayRome_();
      if (!m.committente_id && m.cliente_id) {
        var c = findById_('Soggetti', m.cliente_id);
        if (c) m.committente_id = c.committente_predefinito_id || c.id;
      }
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

function saveSpesa_(input) {
  return saveGeneric_('Spese', input, {
    before: function (m, ex) { return spesaDefaults_(m, !ex, input); }
  });
}

// ---------- attività ----------

function allData_() {
  return {
    attivita: readTable_('Attivita'), compensi: readTable_('Compensi'), documenti: readTable_('Documenti'),
    pagamenti: readTable_('Pagamenti'), spese: readTable_('Spese'), opportunita: readTable_('Opportunita'),
    soggetti: readTable_('Soggetti'), servizi: readTable_('Servizi')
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
  if (isBlank_(m.fatturabile)) m.fatturabile = srv ? (srv.fatturabile_default || 'da_verificare') : 'da_verificare';

  // committente predefinito: uguale al cliente, o committente predefinito del cliente
  if (!m.committente_id && cli) m.committente_id = cli.committente_predefinito_id || cli.id;
  if (!m.committente_id && srv && srv.committente_predefinito_id) m.committente_id = srv.committente_predefinito_id;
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

  failIf_(res0.errors);
  return { rec: tmp, importo: importo, tipo: tipo };
}

/** Costruisce (senza scrivere) il record Compenso collegato a un'attività. */
function newCompensoRecord_(att, importo, srv, ctx) {
  var r = normalizeRecord_('Compensi', {
    attivita_id: att.id, opportunita_id: att.opportunita_id, committente_id: att.committente_id,
    descrizione: att.descrizione, data_maturazione: att.data, importo_lordo: importo, stato_compenso: 'maturato',
    fatturabile: att.fatturabile, stato_documento: att.fatturabile === 'si' ? 'da_emettere' : 'da_verificare',
    trattamento_fiscale: srv ? srv.trattamento_fiscale : '',
    accantonamento_pct: srv ? srv.accantonamento_pct : '',
    ritenuta_applica: srv ? (srv.ritenuta_default || 'no') : 'no', ritenuta_pct: srv ? srv.ritenuta_pct : ''
  }, { settings: ctx.settings, exists: function (t, id) { return (t === 'Attivita' && id === att.id) || ctx.exists(t, id); } }, {});
  failIf_(r.errors);
  return r.rec;
}

/** Allinea (crea/aggiorna/elimina) il Compenso collegato all'attività. Restituisce il compenso o null. */
function syncCompenso_(att, importo, srv, ctx) {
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
  var stDoc = att.fatturabile === 'si' ? 'da_emettere' : 'da_verificare';
  if (!comp) {
    var nr = newCompensoRecord_(att, importo, srv, ctx);
    nr.id = newId_('Compensi');
    stamp_(nr, true);
    insertMany_('Compensi', [nr]);
    return nr;
  }
  var upd = Object.assign({}, comp, {
    importo_lordo: importo, committente_id: att.committente_id, data_maturazione: att.data,
    opportunita_id: att.opportunita_id, fatturabile: att.fatturabile, descrizione: comp.descrizione || att.descrizione
  });
  if (comp.stato_documento === 'da_verificare' || comp.stato_documento === 'da_emettere') upd.stato_documento = stDoc;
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

function saveAttivita_(input) {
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
  if (existing) { rec.id = existing.id; rec.creato_il = existing.creato_il; stamp_(rec, false); }
  else { rec.id = newId_('Attivita'); stamp_(rec, true); }
  var srv = rec.servizio_id ? findById_('Servizi', rec.servizio_id) : null;
  // il compenso prima dell'attività: se fallisce, nulla viene scritto
  if (existing) updateRecord_('Attivita', rec); else insertMany_('Attivita', [rec]);
  try { syncCompenso_(rec, p.importo, srv, ctx); }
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

function saveCompenso_(input) {
  var out = saveGeneric_('Compensi', input, {
    before: function (m, ex) {
      if (!m.data_maturazione) m.data_maturazione = todayRome_();
      if (!m.committente_id) {
        var a = m.attivita_id ? findById_('Attivita', m.attivita_id) : null;
        var o = m.opportunita_id ? findById_('Opportunita', m.opportunita_id) : null;
        m.committente_id = (a && a.committente_id) || (o && o.committente_id) || '';
      }
      if (m.attivita_id) {
        var other = readTable_('Compensi').filter(function (c) { return c.attivita_id === m.attivita_id && c.id !== m.id; })[0];
        if (other) throw new AppError('DUPLICATO', 'Esiste già un compenso collegato a questa attività (' + other.id + ').');
      }
      return m;
    },
    after: function (rec) {
      if (rec.attivita_id) { // mantiene allineata l'attività
        var a = findById_('Attivita', rec.attivita_id);
        if (a && num_(a.importo_compenso) !== num_(rec.importo_lordo)) {
          a.importo_compenso = rec.importo_lordo; a.compenso_tipo = 'manuale'; stamp_(a, false);
          updateRecord_('Attivita', a);
        }
      }
    }
  });
  return out;
}

/** Ricalcola lo stato documento in base ai documenti emessi (solo da/verso stati automatici). */
function refreshDocStatus_(compensoId) {
  var c = findById_('Compensi', compensoId);
  if (!c) return;
  var emessi = sumField_(readTable_('Documenti').filter(function (d) { return d.compenso_id === compensoId && d.stato === 'emesso'; }), 'importo');
  var imp = num_(c.importo_lordo), next = c.stato_documento;
  if (emessi + 0.004 >= imp && imp > 0) next = 'emesso';
  else if (c.stato_documento === 'emesso') next = 'da_emettere';
  if (next !== c.stato_documento) { c.stato_documento = next; stamp_(c, false); updateRecord_('Compensi', c); }
}

function saveDocumento_(input) {
  var rec = saveGeneric_('Documenti', input, {
    before: function (m) {
      if (!m.data) m.data = todayRome_();
      if (!m.committente_id && m.compenso_id) { var c = findById_('Compensi', m.compenso_id); if (c) m.committente_id = c.committente_id; }
      return m;
    }
  });
  refreshDocStatus_(rec.compenso_id);
  return rec;
}

function savePagamento_(input) {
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
  });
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
        countRefs_('Servizi', 'committente_predefinito_id', id);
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
    case 'Documenti': case 'Pagamenti': case 'Spese': break;
    default: block('Eliminazione non consentita per questa tabella.');
  }
  deleteRecord_(table, id);
  if (table === 'Documenti') refreshDocStatus_(rec.compenso_id);
  return { id: id };
}
