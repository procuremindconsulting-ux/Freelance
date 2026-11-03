/**
 * gas-sim.js — simulatore minimale dei servizi Google Apps Script (SpreadsheetApp, LockService, ...)
 * per eseguire il codice di src/*.gs in Node, in memoria. Serve SOLO per test e sviluppo locale.
 * Non sostituisce una prova reale su Google: vedi README / TESTS.md.
 */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SRC = path.join(__dirname, '..', 'src');
const GS_ORDER = ['Core', 'Schema', 'Db', 'Logic', 'Bulk', 'Plan', 'Timer', 'Setup', 'ImportExport', 'Api'];

function fmtInTz(d, tz, fmt) {
  const parts = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).forEach(p => { parts[p.type] = p.value; });
  return fmt.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
    .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
}

class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sheet._get(this.r + i, this.c + j)); out.push(row); }
    return out;
  }
  getValue() { return this.sheet._get(this.r, this.c); }
  setValues(v) {
    if (v.length !== this.nr || (v[0] && v[0].length !== this.nc)) throw new Error('setValues: dimensioni non coerenti ' + v.length + 'x' + (v[0] || []).length + ' vs ' + this.nr + 'x' + this.nc);
    for (let i = 0; i < v.length; i++) for (let j = 0; j < v[i].length; j++) this.sheet._set(this.r + i, this.c + j, v[i][j]);
    return this;
  }
  setValue(x) { this.sheet._set(this.r, this.c, x); return this; }
  setFormula(f) { this.sheet._set(this.r, this.c, f); this.sheet.formulas.push(f); return this; }
  getFormula() { return ''; }
}
// metodi di formattazione: no-op concatenabili
['setNumberFormat', 'setFontWeight', 'setBackground', 'setFontColor', 'setDataValidation', 'setWrap', 'setHorizontalAlignment', 'clearContent']
  .forEach(m => { Range.prototype[m] = function () { return this; }; });

class Sheet {
  constructor(ss, name) { this.ss = ss; this.name = name; this.grid = []; this.maxRows = 1000; this.maxCols = 26; this.formulas = []; }
  getName() { return this.name; }
  _get(r, c) { const row = this.grid[r - 1]; const v = row ? row[c - 1] : undefined; return v === undefined ? '' : v; }
  _set(r, c, v) {
    if (r > this.maxRows) throw new Error('Range fuori dai limiti del foglio (riga ' + r + ' > ' + this.maxRows + ')');
    if (c > this.maxCols) throw new Error('Range fuori dai limiti del foglio (colonna ' + c + ' > ' + this.maxCols + ')');
    while (this.grid.length < r) this.grid.push([]);
    const row = this.grid[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = v;
  }
  getLastRow() { for (let i = this.grid.length - 1; i >= 0; i--) if (this.grid[i].some(x => x !== '' && x !== undefined)) return i + 1; return 0; }
  getLastColumn() { let m = 0; this.grid.forEach(r => { for (let j = r.length - 1; j >= 0; j--) if (r[j] !== '' && r[j] !== undefined) { m = Math.max(m, j + 1); break; } }); return m; }
  getMaxRows() { return this.maxRows; }
  insertRowsAfter(after, n) { this.maxRows += n; }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(after, n) { this.maxCols += n; }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
  getDataRange() { return new Range(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  deleteRow(r) { this.grid.splice(r - 1, 1); }
  setFrozenRows() { return this; }
  setColumnWidth() { return this; }
}

class Spreadsheet {
  constructor(id, name) { this.id = id; this.name = name; this.sheets = [new Sheet(this, 'Foglio1')]; }
  getId() { return this.id; }
  getName() { return this.name; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
  getSheets() { return this.sheets.slice(); }
  getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
  insertSheet(n) { if (this.getSheetByName(n)) throw new Error('Esiste già un foglio con nome ' + n); const s = new Sheet(this, n); this.sheets.push(s); return s; }
  deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
}

function createEnv(opts = {}) {
  const state = { now: opts.now || Date.parse('2026-10-14T09:00:00Z'), spreadsheets: {}, props: {}, files: [], locks: 0 };
  const dbId = opts.spreadsheetId || '1SVqeZcN5mjpUhGZw9hK2iJZ-_hMTgTZJJsaYlBU5g5s';
  if (opts.emptySpreadsheet !== false) state.spreadsheets[dbId] = new Spreadsheet(dbId, 'DB Freelance');

  class FakeDate extends Date {
    constructor(...a) { if (a.length === 0) super(state.now); else super(...a); }
    static now() { return state.now; }
  }
  const sandbox = {
    console, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, isFinite, isNaN, parseInt, parseFloat, Intl, Date: FakeDate, Map, Set, Promise,
    SpreadsheetApp: {
      openById(id) { const s = state.spreadsheets[id]; if (!s) throw new Error('Documento non trovato: ' + id); return s; },
      create(name) { const id = 'NEW' + crypto.randomBytes(4).toString('hex'); state.spreadsheets[id] = new Spreadsheet(id, name); return state.spreadsheets[id]; },
      newDataValidation() { const b = { requireValueInList() { return b; }, setAllowInvalid() { return b; }, build() { return {}; } }; return b; }
    },
    LockService: { getScriptLock() { return { waitLock() { state.locks++; }, releaseLock() {} }; } },
    PropertiesService: { getScriptProperties() { return { getProperty: k => (k in state.props ? state.props[k] : null), setProperty: (k, v) => { state.props[k] = v; } }; } },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz, fmt) => fmtInTz(d, tz, fmt),
      sleep() {}
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'procuremind.consulting@gmail.com' }), getActiveUser: () => ({ getEmail: () => 'procuremind.consulting@gmail.com' }) },
    DriveApp: {
      getFileById() { return { getParents() { let used = false; return { hasNext: () => !used, next: () => { used = true; return { getName: () => 'Cartella', createFile: (n, t) => { state.files.push({ n, t }); return { getUrl: () => 'https://drive.google.com/file/' + n }; } }; } }; } }; },
      getRootFolder() { return { getName: () => 'Il mio Drive', createFile: (n, t) => { state.files.push({ n, t }); return { getUrl: () => 'x' }; } }; }
    },
    HtmlService: {}, ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }) }
  };
  const ctx = vm.createContext(sandbox);
  GS_ORDER.forEach(n => vm.runInContext(fs.readFileSync(path.join(SRC, n + '.gs'), 'utf8'), ctx, { filename: n + '.gs' }));
  const call = (method, payload) => {
    const r = JSON.parse(vm.runInContext('api', ctx)(method, payload));
    return r;
  };
  const ok = (method, payload) => { const r = call(method, payload); if (!r.ok) throw new Error(method + ' → ' + r.error.code + ': ' + r.error.message); return r.data; };
  return { ctx, state, call, ok, run: (code) => vm.runInContext(code, ctx), spreadsheet: () => state.spreadsheets[dbId], dbId };
}

module.exports = { createEnv, SRC, GS_ORDER };
