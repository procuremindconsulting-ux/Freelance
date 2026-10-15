/* Runtime dell'artefatto: simulatore di Google Sheets/Apps Script nel browser + archivio persistente.
   Il codice server (src/*.gs) gira IDENTICO, dentro GasServer(...). */
'use strict';
const FT = (function () {
  const uuid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  function fmtInTz(d, tz, fmt) {
    const parts = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach((p) => { parts[p.type] = p.value; });
    return fmt.replace('yyyyMMdd', parts.year + parts.month + parts.day).replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
      .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
  }
  let onDirty = () => {};

  class Range {
    constructor(sheet, r, c, nr, nc) { this.sheet = sheet; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
    getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sheet._get(this.r + i, this.c + j)); out.push(row); } return out; }
    getValue() { return this.sheet._get(this.r, this.c); }
    setValues(v) {
      if (v.length !== this.nr || (v[0] && v[0].length !== this.nc)) throw new Error('setValues: dimensioni non coerenti');
      for (let i = 0; i < v.length; i++) for (let j = 0; j < v[i].length; j++) this.sheet._set(this.r + i, this.c + j, v[i][j]);
      return this;
    }
    setValue(x) { this.sheet._set(this.r, this.c, x); return this; }
    setFormula(f) { this.sheet._set(this.r, this.c, f); return this; }
    getFormula() { return ''; }
  }
  ['setNumberFormat', 'setFontWeight', 'setBackground', 'setFontColor', 'setDataValidation', 'setWrap', 'setHorizontalAlignment', 'clearContent']
    .forEach((m) => { Range.prototype[m] = function () { return this; }; });

  class Sheet {
    constructor(ss, name, data) { this.ss = ss; this.name = name; this.grid = (data && data.grid) || []; this.maxRows = (data && data.maxRows) || 1000; this.maxCols = (data && data.maxCols) || 26; }
    getName() { return this.name; }
    _get(r, c) { const row = this.grid[r - 1]; const v = row ? row[c - 1] : undefined; return v === undefined || v === null ? '' : v; }
    _set(r, c, v) {
      if (r > this.maxRows) throw new Error('Range fuori dai limiti del foglio (riga ' + r + ')');
      if (c > this.maxCols) throw new Error('Range fuori dai limiti del foglio (colonna ' + c + ')');
      while (this.grid.length < r) this.grid.push([]);
      const row = this.grid[r - 1]; while (row.length < c) row.push('');
      row[c - 1] = v; onDirty();
    }
    getLastRow() { for (let i = this.grid.length - 1; i >= 0; i--) if (this.grid[i].some((x) => x !== '' && x !== undefined && x !== null)) return i + 1; return 0; }
    getLastColumn() { let m = 0; this.grid.forEach((r) => { for (let j = r.length - 1; j >= 0; j--) if (r[j] !== '' && r[j] !== undefined && r[j] !== null) { m = Math.max(m, j + 1); break; } }); return m; }
    getMaxRows() { return this.maxRows; } getMaxColumns() { return this.maxCols; }
    insertRowsAfter(a, n) { this.maxRows += n; onDirty(); } insertColumnsAfter(a, n) { this.maxCols += n; onDirty(); }
    getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
    getDataRange() { return new Range(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
    deleteRow(r) { this.grid.splice(r - 1, 1); onDirty(); }
    setFrozenRows() { return this; } setColumnWidth() { return this; }
    toJSON() { return { name: this.name, grid: this.grid, maxRows: this.maxRows, maxCols: this.maxCols }; }
  }
  class Spreadsheet {
    constructor(saved) {
      this.sheets = saved && saved.length ? saved.map((s) => new Sheet(this, s.name, s)) : [new Sheet(this, 'Foglio1')];
    }
    getId() { return 'artefatto-di-prova'; } getName() { return 'DB Freelance (prova)'; } getUrl() { return ''; }
    getSheets() { return this.sheets.slice(); }
    getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
    insertSheet(n) { if (this.getSheetByName(n)) throw new Error('Esiste già un foglio ' + n); const s = new Sheet(this, n); this.sheets.push(s); onDirty(); return s; }
    deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); onDirty(); }
  }

  function GasServer(gsSource, ss) {
    const SpreadsheetApp = {
      openById() { return ss; }, create() { return ss; },
      newDataValidation() { const b = { requireValueInList() { return b; }, setAllowInvalid() { return b; }, build() { return {}; } }; return b; }
    };
    const props = {};
    const PropertiesService = { getScriptProperties() { return { getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; } }; } };
    const LockService = { getScriptLock() { return { waitLock() {}, releaseLock() {} }; } };
    const Utilities = { getUuid: uuid, formatDate: (d, tz, f) => fmtInTz(d, tz, f), sleep() {} };
    const Session = { getEffectiveUser: () => ({ getEmail: () => 'artefatto' }), getActiveUser: () => ({ getEmail: () => 'artefatto' }) };
    const nope = () => { throw new Error('Salvataggio su Drive non disponibile nella versione di prova'); };
    const DriveApp = { getFileById: nope, getRootFolder: nope };
    const ScriptApp = { getService: () => ({ getUrl: () => '' }) };
    const HtmlService = {};
    const body = gsSource + '\nreturn { api: api };';
    return new Function('SpreadsheetApp', 'PropertiesService', 'LockService', 'Utilities', 'Session', 'DriveApp', 'ScriptApp', 'HtmlService', body)(
      SpreadsheetApp, PropertiesService, LockService, Utilities, Session, DriveApp, ScriptApp, HtmlService);
  }

  /* ---------- archivio persistente (db privato dell'artefatto → localStorage → memoria) ---------- */
  const Store = {
    backend: 'memory', db: null, coll: null, saved: [], timer: null, chain: Promise.resolve(), ss: null, status: () => {},
    async init() {
      try {
        const c = window.claude;
        if (c && c.use) {
          const [d, u] = await Promise.all([c.use('db'), c.use('user')]);
          const id = d && u ? await u.id() : null;
          if (d && id) { this.db = d; this.coll = d.collection('data/users/' + id); this.backend = 'db'; }
        }
      } catch (e) { /* ripiega */ }
      if (!this.db) { try { localStorage.setItem('ft_probe', '1'); localStorage.removeItem('ft_probe'); this.backend = 'local'; } catch (e) { this.backend = 'memory'; } }
    },
    async load() {
      let sheets = null;
      try {
        if (this.backend === 'db') {
          const snap = await this.coll.get();
          const docs = {}; snap.docs.forEach((d) => { docs[d.id] = d.data(); });
          const meta = docs['ftmeta'];
          if (meta && meta.names) {
            sheets = meta.names.map((name, k) => {
              let txt = ''; for (let i = 0; i < meta.chunks[k]; i++) txt += (docs['ftsh' + k + 'c' + i] || {}).s || '';
              return JSON.parse(txt);
            });
            this.saved = meta.names.map((n, k) => ({ n: meta.chunks[k], hash: null }));
          }
        } else if (this.backend === 'local') {
          const t = localStorage.getItem('ft_workbook'); if (t) sheets = JSON.parse(t);
        }
      } catch (e) { this.status('error', 'Lettura dati non riuscita: ' + (e.message || e)); }
      return sheets;
    },
    dirty() {
      this.status('saving');
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.chain = this.chain.then(() => this.flush()).catch(() => {}); }, 350);
    },
    async flush() {
      if (!this.ss) return;
      const json = this.ss.sheets.map((s) => JSON.stringify(s.toJSON()));
      try {
        if (this.backend === 'db') {
          const CH = 90000; // caratteri per documento (limite 256 KiB serializzati, con margine per gli accenti)
          const chunks = json.map((j) => Math.max(1, Math.ceil(j.length / CH)));
          for (let k = 0; k < json.length; k++) {
            const h = json[k].length + ':' + hashStr(json[k]);
            const prev = this.saved[k];
            if (prev && prev.hash === h) continue;
            for (let i = 0; i < chunks[k]; i++) await this.coll.doc('ftsh' + k + 'c' + i).set({ s: json[k].slice(i * CH, (i + 1) * CH) });
            if (prev) for (let i = chunks[k]; i < prev.n; i++) await this.coll.doc('ftsh' + k + 'c' + i).delete();
            this.saved[k] = { n: chunks[k], hash: h };
          }
          for (let k = json.length; k < this.saved.length; k++) for (let i = 0; i < this.saved[k].n; i++) await this.coll.doc('ftsh' + k + 'c' + i).delete();
          this.saved.length = json.length;
          await this.coll.doc('ftmeta').set({ names: this.ss.sheets.map((s) => s.name), chunks, aggiornato: new Date().toISOString() });
        } else if (this.backend === 'local') {
          localStorage.setItem('ft_workbook', '[' + json.join(',') + ']');
        }
        this.status('saved');
      } catch (e) { this.status('error', e.message || String(e)); }
    }
  };
  function hashStr(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h; }
  Spreadsheet.prototype._noop = null;

  return {
    Store,
    async start(gsSource) {
      await Store.init();
      const saved = await Store.load();
      const ss = new Spreadsheet(saved);
      Store.ss = ss;
      onDirty = () => Store.dirty();
      return GasServer(gsSource, ss);
    }
  };
})();
