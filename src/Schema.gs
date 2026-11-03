/**
 * Schema.gs — definizione dichiarativa delle tabelle (fogli) e delle colonne.
 * Per aggiungere un campo in futuro: aggiungi la colonna in fondo alla lista e
 * rilancia "Inizializza / verifica database": le colonne mancanti vengono accodate
 * senza toccare i dati esistenti.
 *
 * Tipi: text, num, int, date, time, datetime, enum, ref.
 * Opzioni: req, en (valori ammessi), enS (chiave Impostazioni con l'elenco),
 *          ref (tabella collegata), def (default), min, fmt ('money').
 */

var SI_NO = ['si', 'no'];
var SI_NO_VERIFICA = ['si', 'no', 'da_verificare'];

function C_(n, t, o) {
  var c = { n: n, t: t };
  if (o) for (var k in o) c[k] = o[k];
  return c;
}

var SYS_COLS = function () { return [C_('creato_il', 'datetime', { sys: true }), C_('aggiornato_il', 'datetime', { sys: true })]; };

var TABLES = {
  Soggetti: {
    prefix: 'SOG', label: 'Soggetti',
    cols: [C_('id', 'text', { sys: true }),
      C_('nome', 'text', { req: true }),
      C_('tipo', 'enum', { en: ['persona', 'azienda', 'altro'], def: 'persona' }),
      C_('email', 'text'), C_('telefono', 'text'), C_('note', 'text'),
      C_('indirizzo', 'text'), C_('cap', 'text'), C_('citta', 'text'), C_('provincia', 'text'),
      C_('ruoli', 'text'), // elenco separato da virgole: cliente,committente,pagatore
      C_('committente_predefinito_id', 'ref', { ref: 'Soggetti' }),
      C_('attivo', 'enum', { en: SI_NO, def: 'si' })].concat(SYS_COLS())
  },
  Servizi: {
    prefix: 'SRV', label: 'Servizi',
    cols: [C_('id', 'text', { sys: true }),
      C_('nome', 'text', { req: true }),
      C_('codice', 'text'), // codice alfanumerico del prodotto a catalogo (univoco)
      C_('categoria', 'text'), C_('descrizione', 'text'), C_('colore', 'text'), C_('icona', 'text'),
      C_('modalita_prezzo', 'enum', { req: true, en: ['oraria', 'giornaliera', 'fisso', 'nessuno'], def: 'oraria' }),
      C_('tariffa', 'num', { fmt: 'money', min: 0 }),
      C_('durata_giornata_min', 'int', { min: 1 }),
      C_('arrotondamento_min', 'int', { min: 0 }), // 0 = nessun arrotondamento
      C_('fatturabile_default', 'enum', { en: SI_NO_VERIFICA, def: 'da_verificare' }),
      C_('trattamento_fiscale', 'text'),
      C_('accantonamento_pct', 'num', { min: 0 }),
      C_('ritenuta_default', 'enum', { en: SI_NO, def: 'no' }),
      C_('ritenuta_pct', 'num', { min: 0 }),
      C_('committente_predefinito_id', 'ref', { ref: 'Soggetti' }),
      C_('attivo', 'enum', { en: SI_NO, def: 'si' })].concat(SYS_COLS())
  },
  Opportunita: {
    prefix: 'OPP', label: 'Opportunità',
    cols: [C_('id', 'text', { sys: true }),
      C_('nome', 'text', { req: true }),
      C_('cliente_id', 'ref', { ref: 'Soggetti', req: true }),
      C_('servizio_id', 'ref', { ref: 'Servizi' }),
      C_('categoria', 'text'),
      C_('committente_id', 'ref', { ref: 'Soggetti' }),
      C_('data_apertura', 'date', { req: true }),
      C_('data_chiusura', 'date'),
      C_('stato', 'enum', { req: true, en: ['aperta', 'vinta', 'persa', 'sospesa'], def: 'aperta' }),
      C_('note', 'text')].concat(SYS_COLS())
  },
  Attivita: {
    prefix: 'ATT', label: 'Attività',
    cols: [C_('id', 'text', { sys: true }),
      C_('data', 'date', { req: true }),
      C_('ora_inizio', 'time'), C_('ora_fine', 'time'),
      C_('durata_min', 'int', { req: true, min: 0 }),
      C_('durata_fatt_min', 'int', { min: 0 }),
      C_('cliente_id', 'ref', { ref: 'Soggetti' }),
      C_('committente_id', 'ref', { ref: 'Soggetti' }),
      C_('committente_uguale', 'enum', { en: SI_NO }),
      C_('categoria', 'text'),
      C_('servizio_id', 'ref', { ref: 'Servizi' }),
      C_('descrizione', 'text'), C_('note', 'text'),
      C_('origine', 'enum', { en: ['manuale', 'timer', 'importazione'], def: 'manuale' }),
      C_('opportunita_id', 'ref', { ref: 'Opportunita' }),
      C_('modalita_prezzo_snap', 'enum', { en: ['oraria', 'giornaliera', 'fisso', 'nessuno'] }),
      C_('tariffa_snap', 'num', { fmt: 'money', min: 0 }),
      C_('arrotondamento_snap', 'int', { min: 0 }),
      C_('durata_giornata_snap', 'int', { min: 0 }),
      C_('quantita', 'num', { min: 0 }),
      C_('importo_compenso', 'num', { fmt: 'money', min: 0 }),
      C_('compenso_tipo', 'enum', { en: ['calcolato', 'manuale', 'nessuno'], def: 'nessuno' }),
      C_('fatturabile', 'enum', { en: SI_NO_VERIFICA, def: 'da_verificare' }), // derivato dal trattamento fiscale
      C_('trattamento_fiscale', 'text'),
      C_('timer_id', 'text')].concat(SYS_COLS())
  },
  Compensi: {
    prefix: 'CMP', label: 'Compensi',
    cols: [C_('id', 'text', { sys: true }),
      C_('attivita_id', 'ref', { ref: 'Attivita' }),
      C_('opportunita_id', 'ref', { ref: 'Opportunita' }),
      C_('committente_id', 'ref', { ref: 'Soggetti' }),
      C_('descrizione', 'text'),
      C_('data_maturazione', 'date', { req: true }),
      C_('importo_lordo', 'num', { req: true, fmt: 'money', min: 0 }),
      C_('stato_compenso', 'enum', { req: true, en: ['previsto', 'maturato'], def: 'maturato' }),
      C_('fatturabile', 'enum', { en: SI_NO_VERIFICA, def: 'da_verificare' }),
      C_('stato_documento', 'text'), // derivato dai documenti emessi e dal trattamento fiscale
      C_('trattamento_fiscale', 'text'), C_('note_fiscali', 'text'),
      C_('accantonamento_pct', 'num', { min: 0 }),
      C_('ritenuta_applica', 'enum', { en: SI_NO, def: 'no' }),
      C_('ritenuta_pct', 'num', { min: 0 }),
      C_('note', 'text')].concat(SYS_COLS())
  },
  Anticipi: {
    prefix: 'ANT', label: 'Anticipi',
    cols: [C_('id', 'text', { sys: true }),
      C_('committente_id', 'ref', { ref: 'Soggetti', req: true }),
      C_('cliente_id', 'ref', { ref: 'Soggetti' }), // facoltativo: limita l'assegnazione ai compensi di questo cliente
      C_('data', 'date', { req: true }),
      C_('importo', 'num', { req: true, fmt: 'money', min: 0.01 }),
      C_('metodo', 'enum', { req: true, enS: 'metodi_pagamento' }),
      C_('pagatore_id', 'ref', { ref: 'Soggetti' }),
      C_('fattura_numero', 'text'), C_('fattura_data', 'date'), // se compilata: anticipo già fatturato
      C_('note', 'text')].concat(SYS_COLS())
  },
  Documenti: {
    prefix: 'DOC', label: 'Documenti',
    cols: [C_('id', 'text', { sys: true }),
      C_('compenso_id', 'ref', { ref: 'Compensi', req: true }),
      C_('committente_id', 'ref', { ref: 'Soggetti' }),
      C_('tipo', 'enum', { en: ['fattura', 'ricevuta', 'altro'], def: 'fattura' }),
      C_('numero', 'text'),
      C_('data', 'date', { req: true }),
      C_('importo', 'num', { req: true, fmt: 'money', min: 0 }),
      C_('stato', 'enum', { en: ['bozza', 'emesso', 'annullato'], def: 'emesso' }),
      C_('note', 'text'),
      C_('anticipo_id', 'ref', { ref: 'Anticipi' })].concat(SYS_COLS())
  },
  Pagamenti: {
    prefix: 'PAG', label: 'Pagamenti',
    cols: [C_('id', 'text', { sys: true }),
      C_('compenso_id', 'ref', { ref: 'Compensi', req: true }),
      C_('data', 'date', { req: true }),
      C_('importo', 'num', { req: true, fmt: 'money', min: 0.01 }),
      C_('metodo', 'enum', { req: true, enS: 'metodi_pagamento' }),
      C_('pagatore_id', 'ref', { ref: 'Soggetti' }),
      C_('note', 'text'),
      C_('anticipo_id', 'ref', { ref: 'Anticipi' })].concat(SYS_COLS())
  },
  Spese: {
    prefix: 'SPE', label: 'Spese',
    cols: [C_('id', 'text', { sys: true }),
      C_('data', 'date', { req: true }),
      C_('categoria', 'text'),
      C_('descrizione', 'text', { req: true }),
      C_('costo_effettivo', 'num', { fmt: 'money', min: 0 }),
      C_('importo_addebitato', 'num', { fmt: 'money', min: 0 }),
      C_('committente_id', 'ref', { ref: 'Soggetti' }),
      C_('importo_riconosciuto', 'num', { fmt: 'money', min: 0 }),
      C_('stato_riconoscimento', 'enum', { en: ['non_addebitata', 'da_richiedere', 'richiesta', 'riconosciuta', 'parziale', 'non_riconosciuta'], def: 'non_addebitata' }),
      C_('e_trasferta', 'enum', { en: SI_NO, def: 'no' }),
      C_('attivita_id', 'ref', { ref: 'Attivita' }),
      C_('opportunita_id', 'ref', { ref: 'Opportunita' }),
      C_('ricevuta_rif', 'text'), C_('note', 'text')].concat(SYS_COLS())
  },
  // --- Pianificatore: tabelle proprie, separate da Spese/Compensi (nessuna interferenza con il resto dell'app) ---
  PianoIntroiti: {
    prefix: 'PIN', label: 'Pianificatore · introiti',
    cols: [C_('id', 'text', { sys: true }),
      C_('data', 'date', { req: true }),
      C_('descrizione', 'text', { req: true }),
      C_('categoria', 'text'),
      C_('importo', 'num', { req: true, fmt: 'money', min: 0.01 }),
      C_('note', 'text')].concat(SYS_COLS())
  },
  PianoSpese: {
    prefix: 'PSP', label: 'Pianificatore · spese',
    cols: [C_('id', 'text', { sys: true }),
      C_('data', 'date', { req: true }),
      C_('descrizione', 'text', { req: true }),
      C_('categoria', 'text'),
      C_('importo', 'num', { req: true, fmt: 'money', min: 0.01 }),
      C_('origine', 'enum', { en: ['manuale', 'importazione'], def: 'manuale' }),
      C_('note', 'text')].concat(SYS_COLS())
  },
  Timer: {
    prefix: 'TMR', label: 'Timer',
    cols: [C_('id', 'text', { sys: true }),
      C_('tipo', 'enum', { req: true, en: ['cronometro', 'countdown'] }),
      C_('stato', 'enum', { req: true, en: ['in_corso', 'in_pausa', 'concluso', 'annullato'] }),
      C_('inizio_iso', 'datetime'), C_('fine_iso', 'datetime'), C_('ultimo_avvio_iso', 'datetime'),
      C_('accumulato_ms', 'num'),
      C_('durata_target_min', 'int'),
      C_('cliente_id', 'ref', { ref: 'Soggetti' }),
      C_('servizio_id', 'ref', { ref: 'Servizi' }),
      C_('opportunita_id', 'ref', { ref: 'Opportunita' }),
      C_('nota', 'text'),
      C_('attivita_id', 'text')].concat(SYS_COLS())
  },
  ImportLog: {
    prefix: 'IMP', label: 'ImportLog',
    cols: [C_('id', 'text', { sys: true }),
      C_('data_ora', 'datetime'), C_('tabella', 'text'), C_('file', 'text'), C_('modalita', 'text'),
      C_('righe', 'int'), C_('inserite', 'int'), C_('duplicate', 'int'), C_('errori', 'int'), C_('esito', 'text')]
  }
};

/** Ordine di creazione/esportazione (rispetta le dipendenze tra tabelle). */
var TABLE_ORDER = ['Soggetti', 'Servizi', 'Opportunita', 'Attivita', 'Compensi', 'Anticipi', 'Documenti', 'Pagamenti', 'Spese', 'PianoIntroiti', 'PianoSpese', 'Timer', 'ImportLog'];
/** Tabelle incluse nel backup JSON/ripristino (Timer e ImportLog esclusi). */
var BACKUP_TABLES = ['Soggetti', 'Servizi', 'Opportunita', 'Attivita', 'Compensi', 'Anticipi', 'Documenti', 'Pagamenti', 'Spese', 'PianoIntroiti', 'PianoSpese'];

var SETTINGS_SHEET = 'Impostazioni';
var SETTINGS_HEADERS = ['chiave', 'valore', 'descrizione'];

/** [chiave, valore predefinito, descrizione, tipo] — tipo: pct | int | list | text */
var DEFAULT_SETTINGS = [
  ['schema_version', '1', 'Versione dello schema (non modificare)', 'text'],
  ['timezone', 'Europe/Rome', 'Fuso orario (informativo; l\'app usa Europe/Rome)', 'text'],
  ['arrotondamento_default_min', '15', 'Arrotondamento predefinito per i nuovi servizi a ore (minuti, 0 = nessuno)', 'int0'],
  ['durata_giornata_default_min', '480', 'Durata standard della giornata per i nuovi servizi (minuti)', 'int'],
  ['accantonamento_pct', '25', 'Accantonamento prudenziale gestionale (% sul lordo). NON è un calcolo ufficiale delle imposte', 'pct'],
  ['ritenuta_pct', '20', 'Ritenuta d\'acconto predefinita (%), applicata solo dove la scegli esplicitamente', 'pct'],
  ['metodi_pagamento', 'contanti,bonifico,PayPal,Satispay,altro', 'Metodi di pagamento (separati da virgola)', 'list'],
  ['categorie_servizio', 'consulenza,ripetizioni,apnea / acque libere,promozione mutualistica,promozione oro,riunioni,amministrazione,formazione,trasferta,altro', 'Categorie di servizio (separate da virgola)', 'list'],
  ['categorie_spesa', 'trasferta,energia,pedaggio,treno / mezzi,vitto e alloggio,materiali,altro', 'Categorie di spesa (separate da virgola)', 'list'],
  ['colori_categorie', JSON.stringify({ 'consulenza': '#2563eb', 'ripetizioni': '#65a30d', 'apnea / acque libere': '#0891b2', 'promozione mutualistica': '#7c3aed', 'promozione oro': '#d97706', 'riunioni': '#475569', 'amministrazione': '#92400e', 'formazione': '#db2777', 'trasferta': '#dc2626', 'altro': '#0f766e' }), 'Colore di ogni categoria di servizio (10 tinte)', 'colors'],
  ['regimi_fiscali', JSON.stringify([
    { nome: 'Fattura - regime forfettario', fattura: 'si', accantonamento_pct: 25, ritenuta_pct: null },
    { nome: 'Fattura con ritenuta d\'acconto', fattura: 'si', accantonamento_pct: 0, ritenuta_pct: 20 },
    { nome: 'Nessuna fattura', fattura: 'no', accantonamento_pct: 0, ritenuta_pct: null }]),
    'Trattamenti fiscali: se prevedono fattura, accantonamento % e ritenuta % (modificabili dalle Impostazioni)', 'regimi'],
  // Pianificatore (si gestiscono dalla sezione «Pianificatore»)
  ['piano_ritardo_incasso_mesi', '1', 'Pianificatore: mesi tra la maturazione di un compenso e il suo incasso stimato (0-12)', 'int0'],
  ['piano_categorie_entrate', 'proventi piscina', 'Pianificatore: categorie di introito create oltre a quelle dei compensi (separate da virgola)', 'text'],
  ['piano_categorie_spese', '', 'Pianificatore: categorie di spesa create oltre a quelle dei costi (separate da virgola)', 'text']
];

function tableDef_(t) {
  var d = TABLES[t];
  if (!d) throw new AppError('TABELLA', 'Tabella sconosciuta: ' + t);
  return d;
}

function colDef_(t, name) {
  var cols = tableDef_(t).cols;
  for (var i = 0; i < cols.length; i++) if (cols[i].n === name) return cols[i];
  return null;
}

function colLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function settingList_(settings, key) {
  return String((settings && settings[key]) || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
}

/**
 * Normalizza e valida un record rispetto allo schema.
 * ctx: {settings, exists(tableName, id)}. Restituisce {rec, errors[]}.
 * Le colonne di sistema (id, creato_il, aggiornato_il) vengono gestite altrove.
 */
function normalizeRecord_(table, input, ctx, opts) {
  opts = opts || {};
  var def = tableDef_(table), rec = {}, errors = [];
  def.cols.forEach(function (c) {
    var raw = input[c.n];
    if (raw === undefined && !opts.isUpdate && c.def !== undefined && !c.sys) raw = c.def;
    if (raw === undefined) raw = '';
    if (c.sys) { rec[c.n] = isBlank_(raw) ? '' : raw; return; }
    var label = c.n.replace(/_/g, ' ');
    var v = raw;
    if (typeof v === 'string') v = v.trim();
    if (isBlank_(v)) {
      if (c.req) errors.push('Campo obbligatorio: ' + label);
      rec[c.n] = '';
      return;
    }
    switch (c.t) {
      case 'num': case 'int': {
        var n = toNumber_(v);
        if (n === null || isNaN(n)) { errors.push('Numero non valido in «' + label + '»: ' + v); v = ''; break; }
        if (c.t === 'int') n = Math.round(n); else n = Math.round(n * 1e6) / 1e6;
        if (c.min !== undefined && n < c.min) { errors.push('«' + label + '» deve essere ≥ ' + c.min); }
        v = n; break;
      }
      case 'date': {
        var d = normDate_(v);
        if (d === null) { errors.push('Data non valida in «' + label + '»: ' + v + ' (usa gg/mm/aaaa o aaaa-mm-gg)'); v = ''; } else v = d;
        break;
      }
      case 'time': {
        var t = normTime_(v);
        if (t === null) { errors.push('Orario non valido in «' + label + '»: ' + v + ' (usa HH:MM)'); v = ''; } else v = t;
        break;
      }
      case 'datetime': v = String(v); break;
      case 'enum': {
        var list = c.enS ? settingList_(ctx.settings, c.enS) : c.en;
        var hit = (list || []).filter(function (x) { return lower_(x) === lower_(v); })[0];
        if (hit === undefined) errors.push('Valore non ammesso in «' + label + '»: ' + v + ' (ammessi: ' + (list || []).join(', ') + ')');
        else v = hit;
        break;
      }
      case 'ref': {
        v = String(v);
        if (ctx.exists && !ctx.exists(c.ref, v)) errors.push('Riferimento inesistente in «' + label + '»: ' + v);
        break;
      }
      default: {
        v = String(v);
        if (v.length > 2000) { errors.push('Testo troppo lungo in «' + label + '»'); v = v.slice(0, 2000); }
      }
    }
    rec[c.n] = v;
  });
  return { rec: rec, errors: errors };
}
