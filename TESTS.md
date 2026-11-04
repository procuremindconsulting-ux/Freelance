# Collaudo — cosa è verificato e cosa resta da provare

**Stato onesto:** la logica del server e l'interfaccia sono state verificate in un **simulatore locale** di Apps Script/Sheets (Node + Chromium). **Nessuna verifica è ancora stata eseguita su Google Apps Script / Google Sheets reali**, perché da questo ambiente non è possibile eseguire script né scrivere celle nel tuo Drive (è stato solo confermato che il file *DB Freelance* esiste, è tuo e ancora vuoto). Le voci «🔶 da verificare su Google» vanno provate dopo la pubblicazione con la checklist al fondo.

Legenda: ✅ verificato col simulatore · 🔶 da verificare su Google · ➖ non applicabile

## Verifiche automatiche (`npm test` → 143 ok · `npm run test:ui` → 44 ok)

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

### Pianificatore (introiti, spese, report) — 37 test server + 11 passi UI

| Punto | Stato | Dove |
|---|---|---|
| Fogli `PianoIntroiti`/`PianoSpese` e impostazioni predefinite (ritardo 1 mese, categoria «proventi piscina») | ✅ simulatore · 🔶 su Google | `Pianificatore: database…` |
| Aggiornamento di un database già in uso: i fogli nuovi si aggiungono da soli, i dati restano | ✅ simulatore · 🔶 su Google | `aggiornamento di un database già in uso` |
| Voci a mano: validazione server, conflitto, eliminazione, ripetizione mensile (28/29/30/31, tutto o niente, max 36) | ✅ + UI | `voce di introito…`, `ripetizione…` |
| Categorie: dai compensi + create al volo, nessun doppione, nomi non validi, rimozione solo se inutilizzate | ✅ + UI | `categorie: creazione al volo…` |
| Stima incassi: maturazione + N mesi, residuo di incassi parziali, arretrati nel mese corrente, previsti, ritardo 0/1/2 | ✅ (numeri verificati a mano) + UI | `Pianificatore: stima degli incassi…` |
| Ritenuta indicata a parte, compenso senza servizio, storico giorni medi, anticipi non assegnati (stesso mese prima/dopo l'assegnazione) | ✅ | stessa sezione |
| Report: serie mensile reale/stimata, saldi e progressivo, KPI, intervalli e validazione, categorie nei 4 periodi, «solo fino a oggi», database vuoto | ✅ + UI (mobile, desktop, tema scuro) | `Pianificatore: spese e report` |
| Import CSV spese: anteprima senza scritture, errori, categorie nuove annunciate, duplicati «a conteggio», modalità «solo se tutto valido», intestazioni alternative, ID, file Windows‑1252 | ✅ + UI | `Pianificatore: importazione CSV…` |
| Selezione multipla (modifica in blocco con lista bianca, tutto o niente, eliminazione) | ✅ + UI | `selezione multipla…` |
| Backup/ripristino includono il Pianificatore; un backup vecchio si ripristina | ✅ | `Pianificatore: backup…` |
| **Non interferenza**: report, dashboard, costi, compensi e attività identici prima/dopo l'uso del Pianificatore; le sue letture non scrivono nulla | ✅ + UI | `NON INTERFERENZA` |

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

### Pianificatore (da eseguire dopo aver pubblicato la nuova versione)

14. [ ] **Aggiornamento:** apri l'URL `/exec`. Il database esistente si aggiorna da solo: nel foglio compaiono `PianoIntroiti` e `PianoSpese` con intestazioni, e i dati di prima (soggetti, attività, compensi…) sono intatti. Nelle `Impostazioni` compaiono `piano_ritardo_incasso_mesi` (1), `piano_categorie_entrate` («proventi piscina») e `piano_categorie_spese` (vuota).
15. [ ] **Stima:** con compensi veri, apri Pianificatore → Introiti: «Incassi stimati a *mese successivo*» corrisponde ai compensi non incassati del mese corrente (a ritardo 1). Controlla un compenso parzialmente incassato (conta solo il residuo) e uno vecchio non pagato (compare come «oltre il termine» nel mese corrente).
16. [ ] **Voci e ripetizione:** aggiungi una voce «proventi piscina» ripetuta 3 mesi: 3 righe in `PianoIntroiti`, date come testo `aaaa-mm-gg`, importo numerico.
17. [ ] **Import CSV reale:** prova un estratto della tua banca (solo uscite, o con colonna «uscite»): intestazioni riconosciute, accenti corretti (UTF‑8 e Windows‑1252), anteprima coerente. Conferma e riconferma lo stesso file: la seconda volta 0 nuove. *(I formati reali delle banche variano: se il file ha righe di testo prima delle intestazioni va ripulito.)*
18. [ ] **Report su telefono:** i due grafici e le tabelle restano leggibili, senza scroll orizzontale della pagina (le tabelle possono scorrere al loro interno).
19. [ ] **Prestazioni:** con qualche centinaio di compensi e di spese, le tre schede si aprono in un tempo accettabile (ogni apertura rilegge i fogli come il resto dell'app).

### Compensi, pannelli e Luoghi (modifiche del 4 novembre)

20. [ ] **Compensi → «Da incassare»:** con un cliente che ha compensi già incassati e uno da incassare, il tasto mostra lo stesso numero di compensi dell'importo (un secondo tocco toglie il filtro). *(✅ verificato nel simulatore: `compensi: «Da incassare»…`)*
21. [ ] **Pannelli:** apri «Come funziona» in Servizi, chiudi e riapri l'app: resta aperto; Report e Pianificatore → Report partono tutti chiusi. *(✅ simulatore · 🔶 su Google: la memoria usa `localStorage` dell'iframe di Apps Script; se il browser lo blocca, lo stato vale solo finché la pagina resta aperta.)*
22. [ ] **Luoghi → Google Maps:** «📍 Apri in Maps» apre Google Maps sull'indirizzo; «Scarica per Google My Maps» scarica il CSV e l'importazione in My Maps posiziona i pin (colonna Indirizzo) con il nome come titolo. *(🔶 solo su Google: il simulatore verifica link e file, non l'importazione.)*

Se un punto fallisce, annota messaggio e passaggi: il codice è modulare e i test locali permettono di riprodurre quasi ogni problema di logica.
