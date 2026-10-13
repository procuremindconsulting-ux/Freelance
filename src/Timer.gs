/**
 * Timer.gs — cronometro e countdown.
 * Lo stato è salvato nel foglio «Timer» come istanti (ISO) + millisecondi accumulati:
 * la durata si ricostruisce sempre da questi dati, mai da un contatore JavaScript.
 */

function activeTimer_() {
  return readTable_('Timer').filter(function (t) { return t.stato === 'in_corso' || t.stato === 'in_pausa'; })[0] || null;
}

/** Ultimo timer concluso non ancora registrato come attività (ultimi 7 giorni). */
function pendingTimer_() {
  var limit = Date.now() - 7 * 86400000;
  return readTable_('Timer').filter(function (t) {
    return t.stato === 'concluso' && !t.attivita_id && Date.parse(t.fine_iso || t.aggiornato_il) > limit;
  }).sort(function (a, b) { return a.fine_iso < b.fine_iso ? 1 : -1; })[0] || null;
}

function timerView_(t, nowMs) {
  if (!t) return null;
  var el = timerElapsedMs_(t, nowMs);
  return Object.assign({}, t, { elapsed_ms: el, now_ms: nowMs });
}

function timerProposal_(t) {
  var min = Math.round(num_(t.accumulato_ms) / 60000);
  var start = new Date(t.inizio_iso), end = new Date(t.fine_iso);
  return {
    timer_id: t.id,
    data: Utilities.formatDate(start, APP.TZ, 'yyyy-MM-dd'),
    ora_inizio: Utilities.formatDate(start, APP.TZ, 'HH:mm'),
    ora_fine: Utilities.formatDate(end, APP.TZ, 'HH:mm'),
    durata_min: min,
    cliente_id: t.cliente_id, servizio_id: t.servizio_id, opportunita_id: t.opportunita_id, note: t.nota,
    origine: 'timer'
  };
}

function timerState_() {
  var now = Date.now();
  var a = activeTimer_();
  var p = a ? null : pendingTimer_();
  return { attivo: timerView_(a, now), in_attesa: p ? { timer: timerView_(p, now), proposta: timerProposal_(p) } : null, now_ms: now };
}

function timerStart_(input) {
  var ex = activeTimer_();
  if (ex) return Object.assign(timerState_(), { gia_attivo: true });
  var ctx = settingsCtx_();
  var tipo = input.tipo === 'countdown' ? 'countdown' : 'cronometro';
  var target = '';
  if (tipo === 'countdown') {
    target = Math.round(num_(input.durata_target_min));
    if (target < 15 || target % 15 !== 0) throw new AppError('VALIDAZIONE', 'Il countdown deve essere un multiplo di 15 minuti (15, 30, 45, 60, …).');
  }
  var now = nowIso_();
  var res = normalizeRecord_('Timer', {
    tipo: tipo, stato: 'in_corso', inizio_iso: now, ultimo_avvio_iso: now, accumulato_ms: 0, durata_target_min: target,
    cliente_id: input.cliente_id, servizio_id: input.servizio_id, opportunita_id: input.opportunita_id, nota: input.nota
  }, ctx, {});
  failIf_(res.errors);
  res.rec.id = newId_('Timer');
  stamp_(res.rec, true);
  insertMany_('Timer', [res.rec]);
  return timerState_();
}

function timerAction_(action, input) {
  var t = input && input.id ? findById_('Timer', input.id) : activeTimer_();
  if (!t) throw new AppError('NON_TROVATO', 'Nessun timer attivo');
  var now = Date.now(), nowI = new Date(now).toISOString();
  if (action === 'pause') {
    if (t.stato !== 'in_corso') return timerState_(); // idempotente
    t.accumulato_ms = timerElapsedMs_(t, now); t.ultimo_avvio_iso = ''; t.stato = 'in_pausa';
  } else if (action === 'resume') {
    if (t.stato !== 'in_pausa') return timerState_();
    t.ultimo_avvio_iso = nowI; t.stato = 'in_corso';
  } else if (action === 'stop') {
    if (t.stato === 'concluso') return Object.assign(timerState_(), { proposta: timerProposal_(t) });
    if (t.stato !== 'in_corso' && t.stato !== 'in_pausa') throw new AppError('VINCOLO', 'Il timer non è attivo');
    t.accumulato_ms = timerElapsedMs_(t, now); t.ultimo_avvio_iso = ''; t.fine_iso = nowI; t.stato = 'concluso';
    stamp_(t, false); updateRecord_('Timer', t);
    return Object.assign(timerState_(), { proposta: timerProposal_(t) });
  } else if (action === 'discard') {
    if (t.stato === 'concluso' && t.attivita_id) throw new AppError('VINCOLO', 'Il timer è già stato registrato');
    t.stato = 'annullato'; t.ultimo_avvio_iso = ''; t.fine_iso = t.fine_iso || nowI;
  }
  stamp_(t, false);
  updateRecord_('Timer', t);
  return timerState_();
}
