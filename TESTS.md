# Collaudo — cosa è verificato e cosa resta da provare

**Stato onesto:** la logica del server e l'interfaccia sono state verificate in un **simulatore locale** di Apps Script/Sheets (Node + Chromium). **Nessuna verifica è ancora stata eseguita su Google Apps Script / Google Sheets reali**, perché da questo ambiente non è possibile eseguire script né scrivere celle nel tuo Drive (è stato solo confermato che il file *DB Freelance* esiste, è tuo e ancora vuoto). Le voci «🔶 da verificare su Google» vanno provate dopo la pubblicazione con la checklist al fondo.

Legenda: ✅ verificato col simulatore · 🔶 da verificare su Google · ➖ non applicabile

## Verifiche automatiche (`npm test` → 106 ok · `npm run test:ui` → 30 ok)

| # | Punto richiesto (sez. 17 del prompt) | Stato | Dove |
|---|---|---|---|
| 1 | Creazione del database da zero | ✅ simulatore · 🔶 su Google | `Inizializzazione database` |
| 2 | Avvio su database vuoto (dashboard/report a zero) | ✅ + UI | `database vuoto…`, UI «dashboard vuota» |
| 3 | Creazione, modifica e lettura di un'attività | ✅ + UI | `Attività: …` |
| 4 | Tariffa oraria e arrotondamento al quarto d'ora (0,1,15,16,30,31,45,46,60,61…) | ✅ | `Core`, `crea attività 40 min` |
| 5 | Tariffe giornaliere e importi fissi (nessuna conversione oraria) | ✅ | `tariffa giornaliera…`, `importo fisso…` |
| 6 | Committente diverso dal cliente; precompilazione e predefinito | ✅ + UI | `committente diverso…`, UI nuova attività |
| 7 | Opportunità con più attività e compenso manuale successivo | ✅ + UI | `Opportunità commerciali…` |
| 8 | Costo effettivo e importo addebitato separati (+ riconosciuto) | ✅ + UI | `spese: costo effettivo 12…` |
| 9 | Pagamenti parziali e saldo residuo | ✅ + UI | `pagamento parziale e multiplo…` |
| 10 | Modifica tariffa ≠ modifica storico | ✅ | `cambiare la tariffa nel catalogo…` |
| 11 | Import CSV con righe valide, non valide, duplicate (+ reimport, strict, intestazioni mancanti) | ✅ + UI | `Importazione CSV` |
| 12 | Esportazione CSV, backup JSON, ripristino con validazione | ✅ + UI (download) | `Esportazione e backup` |
| 13 | Layout mobile (390×844) e desktop (1280×800), nessuno scroll orizzontale, tema scuro | ✅ Chromium simulato · 🔶 su telefono reale | `dev/ui-test.js`, `docs/screens/` |
| 14 | Timer dopo sospensione/riapertura pagina | ✅ (stato dai timestamp, reload pagina) · 🔶 sospensione reale del telefono | `Timer: …` |

Altre garanzie testate: validazione lato server (date inesistenti, enum, riferimenti), conflitto di aggiornamento, eliminazioni con integrità, nessuna funzione di svuotamento, scritture sotto lock, account non autorizzato respinto, doGet con controllo accessi, parità del calcolo client/server, distinzione maturato/documentato/incassato, accantonamento e ritenuta, compensi «previsti», filtri per periodo/cliente/committente, anti formula‑injection nell'export CSV, errore di rete gestito in UI.

## Non verificabile qui (🔶) — checklist da eseguire dopo la pubblicazione (≈ 15 min)

Esegui in ordine, sul **telefono Android (Chrome)** e una volta da **PC**:

1. [ ] `inizializzaDatabase` dall'editor: nessun errore; il foglio *DB Freelance* ora ha 12 fogli con intestazioni; `Foglio1` sparito. Rilancia: nessuna riga/foglio duplicato. *(Verifica anche che i formati «testo» delle colonne data non trasformino i valori.)*
2. [ ] Apri l'URL `/exec` con lo stesso account: la dashboard si carica con tutti zeri. Con un altro account Google (o in incognito) l'accesso è negato.
3. [ ] Crea un **cliente** e un **servizio orario** (es. 50 €/h). Nel foglio `Soggetti`/`Servizi` compaiono le righe con ID `SOG-…`/`SRV-…`.
4. [ ] Registra un'attività di **40 min**: «fatturabile 45 min», compenso 37,50 €. Controlla nel foglio `Attivita` e `Compensi`; le date devono restare testo `aaaa-mm-gg`.
5. [ ] Cambia la tariffa del servizio, riapri l'attività di prima: importo invariato.
6. [ ] Aggiungi un **pagamento parziale** e poi il saldo: stato «parziale» → «incassato», residuo corretto; un **documento** non cambia lo stato dell'incasso.
7. [ ] **Timer:** avvia, metti in pausa, **blocca lo schermo 2 minuti**, riapri: tempo corretto. Chiudi la scheda del browser, riapri l'URL: il timer è ancora lì. Stop → scheda precompilata → salva; il secondo salvataggio dello stesso timer è rifiutato.
8. [ ] **Countdown 15 min** con schermo acceso: suono/vibrazione al termine *(dipende dal dispositivo; non garantito in background)*.
9. [ ] **Import CSV:** scarica il template Soggetti, compilalo con 3 righe (1 errore, 1 duplicata), controlla anteprima, conferma, riverifica `ImportLog`. Reimporta lo stesso file: 0 inserite.
10. [ ] **Esportazione/backup:** scarica un CSV e il backup JSON (se il download non parte nell'iframe di Google, usa «Salva su Drive» e segnalalo). Prova «Ripristina» con lo stesso JSON: tutto «già presente».
11. [ ] **Aggiungi alla schermata Home** da Chrome → l'icona apre l'app. *(Aspettati un collegamento, non una PWA completa: v. README.)*
12. [ ] **Prestazioni:** con qualche centinaio di righe (anche da import) dashboard e liste restano sotto ~3 s.
13. [ ] **Conflitto:** apri la stessa attività su due dispositivi, salva dal primo, poi dal secondo: il secondo riceve il messaggio di conflitto.

Se un punto fallisce, annota messaggio e passaggi: il codice è modulare e i test locali permettono di riprodurre quasi ogni problema di logica.
