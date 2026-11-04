# Freelance Tracker

Gestionale **personale** per il lavoro freelance: attività, tempo, compensi, documenti, pagamenti, spese e opportunità commerciali.
Web app **mobile‑first** (Android in primo luogo, ottima anche da PC) in **Google Apps Script**, con **Google Sheets** come database reale su Drive.
Interfaccia in italiano · euro (`1.234,56 €`) · fuso `Europe/Rome`.

> Non è un sostituto della contabilità ufficiale né del commercialista. Le impostazioni fiscali sono scelte tue, configurabili, e non vengono mai dedotte in automatico.

---

## 1. Cosa c'è nel repository

```
src/                    ← tutto il codice da caricare su Apps Script
  appsscript.json         manifest (fuso, scope, accesso "solo io")
  Core.gs                 funzioni pure: arrotondamento, compensi, CSV, date, report
  Schema.gs               definizione dichiarativa di fogli/colonne/validazioni + impostazioni predefinite
  Db.gs                   lettura/scrittura Sheets per intestazione, ID, cache, LockService
  Logic.gs                regole di business: attività, snapshot tariffe, compensi, documenti, pagamenti, spese
  Bulk.gs                 selezione multipla: modifica in blocco, eliminazione, fatture e incassi su più elementi
  Plan.gs                 Pianificatore: introiti e spese, stima degli incassi dai compensi, report mensili, import CSV delle spese
  Timer.gs                cronometro e countdown persistenti
  Setup.gs                inizializzazione idempotente del database (+ foglio "Riepilogo" con formule)
  ImportExport.gs         import CSV (anteprima→conferma), export CSV, backup/ripristino JSON
  Api.gs                  doGet, controllo accessi, dispatcher api(), dashboard e report
  Index.html, Styles.html, App.html, ViewsA/B/C.html, Bulk.html, PlanViews.html, Boot.html   interfaccia
test/run.js             143 test automatici della logica server (Node)
dev/                    simulatore di Apps Script + server locale + prova UI in Chromium
docs/screens/           schermate dal simulatore locale
TESTS.md                checklist di collaudo (cosa è verificato e cosa va provato su Google)
```

**Database collegato:** il foglio *DB Freelance*
`https://docs.google.com/spreadsheets/d/1SVqeZcN5mjpUhGZw9hK2iJZ-_hMTgTZJJsaYlBU5g5s/edit`
Il suo ID è già impostato in `src/Db.gs` (`DEFAULT_SPREADSHEET_ID`). Puoi cambiarlo senza toccare il codice con la proprietà di script `SPREADSHEET_ID` (Impostazioni progetto → Proprietà dello script).

---

## 2. Configurazione in 6 passi (circa 10 minuti)

Servono: l'account Google proprietario del foglio (`procuremind.consulting@gmail.com`) e un browser.

### Passo 1 — Crea il progetto Apps Script
Vai su <https://script.google.com> → **Nuovo progetto** → rinominalo «Freelance Tracker».

### Passo 2 — Carica i file (scegli A oppure B)

**A. Copia e incolla (nessuno strumento da installare)**
1. Nell'editor, **Impostazioni progetto** (⚙) → spunta **«Mostra il file manifest "appsscript.json" nell'editor»**.
2. Sostituisci il contenuto di `appsscript.json` con quello di `src/appsscript.json`.
3. Per ogni file `.gs` di `src/` crea un file **Script** con lo stesso nome (senza estensione: `Core`, `Schema`, `Db`, `Logic`, `Bulk`, `Plan`, `Timer`, `Setup`, `ImportExport`, `Api`) e incolla il contenuto. Elimina il `Codice.gs` vuoto.
4. Per ogni `.html` di `src/` crea un file **HTML** con lo stesso nome (`Index`, `Styles`, `App`, `ViewsA`, `ViewsB`, `ViewsC`, `Bulk`, `PlanViews`, `Boot`) e incolla il contenuto.

**B. Con clasp (consigliato se lo conosci)**
```bash
npm i -g @google/clasp
clasp login
clasp create --type standalone --title "Freelance Tracker" --rootDir src
clasp push
```
(In alternativa copia `.clasp.json.example` in `.clasp.json` con il tuo `scriptId`.)

### Passo 3 — Autorizza e inizializza il database
1. Nell'editor scegli la funzione **`inizializzaDatabase`** e premi **Esegui**.
2. Alla richiesta di autorizzazione: *Verifica autorizzazioni* → scegli il tuo account → *Avanzate* → *Vai a Freelance Tracker (non sicuro)* → **Consenti**.
   (L'avviso compare perché lo script è tuo e non è stato verificato da Google: è normale per uso personale.)
3. Al termine, nel registro di esecuzione trovi il link al foglio. La funzione:
   - crea i fogli `Impostazioni`, `Soggetti`, `Servizi`, `Opportunita`, `Attivita`, `Compensi`, `Documenti`, `Pagamenti`, `Anticipi`, `Spese`, `PianoIntroiti`, `PianoSpese`, `Timer`, `ImportLog` e il foglio `Riepilogo` (formule);
   - scrive intestazioni, formati, convalide e le impostazioni predefinite;
   - rimuove il foglio vuoto `Foglio1` **solo se è davvero vuoto**;
   - è **idempotente**: rilanciandola non duplica fogli né righe e non tocca i dati (aggiunge solo ciò che manca, comprese eventuali colonne nuove di versioni future).

   Lo stesso comando è disponibile nell'app: **Importazione ed esportazione → Inizializza / verifica database** (e appare da solo, come schermata iniziale, se il database non è pronto).
4. Il database resta **vuoto**: nessun dato di esempio, nessuna tariffa inventata.

**Aggiornare un'installazione già in uso (versione con il Pianificatore).** Carica i file nuovi/modificati e pubblica una **nuova versione** (Passo 4). Alla prima apertura l'app si accorge che mancano i fogli `PianoIntroiti` e `PianoSpese` e li aggiunge da sola (stessa operazione sicura e idempotente di «Inizializza / verifica database»): i dati esistenti non vengono toccati. Oppure lancia `inizializzaDatabase` dall'editor.

### Passo 4 — Pubblica la web app
**Distribuisci → Nuova distribuzione → ⚙ Tipo: App web**
- **Esegui come:** *Me* (`procuremind.consulting@gmail.com`)
- **Chi ha accesso:** **Solo io**

Premi **Distribuisci** e copia l'**URL dell'app web** (finisce con `/exec`). Con «Solo io» chiunque altro viene respinto da Google: nessun endpoint anonimo, nessun dato esposto.
Dopo ogni modifica al codice: **Distribuisci → Gestisci distribuzioni → ✏ → Versione: Nuova versione → Distribuisci** (l'URL resta lo stesso).

### Passo 5 — Aprila dal telefono e aggiungila alla Home (Android)
1. Apri l'URL `/exec` in **Chrome** sul telefono, accedendo con lo stesso account Google.
2. Menu ⋮ → **«Aggiungi a schermata Home»** (oppure *Installa app* se compare).
3. Ti ritrovi un'icona sulla Home che apre direttamente il gestionale.

**Limite onesto sulle PWA:** Apps Script serve la pagina dentro un frame di Google e non permette di pubblicare un `manifest.json` né un *service worker* dalla stessa origine. Quindi l'app è «installabile» come **collegamento a schermata Home**, ma non come PWA completa (niente funzionamento offline, niente notifiche push in background). Sono impostati i meta tag compatibili (`viewport`, `mobile-web-app-capable`). Se in futuro vorrai una PWA vera, serve un hosting esterno per il front‑end; il backend Apps Script resterebbe com'è.

### Passo 6 — (facoltativo) Limitare gli account
Per un controllo in più, in **Impostazioni progetto → Proprietà dello script** aggiungi `ALLOWED_EMAILS` con gli indirizzi consentiti, separati da virgola. Il proprietario dello script è sempre ammesso.

---

## 3. Uso quotidiano

Navigazione: barra inferiore su telefono (Home · Attività · Timer · Compensi · Altro), menu laterale con tutte le 12 sezioni su PC (su telefono il **Pianificatore** è sotto «Altro»).

| Sezione | A cosa serve |
|---|---|
| **Dashboard** | Ore oggi/settimana/mese; **compensi maturati**, **da fatturare/documentare**, **documentato**, **da incassare**, **incassato**; spese addebitate/effettive; accantonamento stimato; grafici per settimana e mese; riepiloghi per cliente/committente/servizio; timer in corso. Filtri per periodo, cliente, committente, servizio. |
| **Attività** | Registro con filtri. Il pulsante **+** apre la scheda rapida: data, orari (la durata si calcola), cliente, committente, servizio, opportunità, compenso. |
| **Timer** | Cronometro (avvio/pausa/ripresa/stop) e countdown a multipli di 15 min. Allo stop si apre la scheda attività precompilata. |
| **Clienti e committenti** | Un'unica anagrafica con ruoli (cliente della prestazione, committente, pagatore) e committente predefinito. |
| **Servizi e tariffe** | Il **catalogo dei prodotti**: codice, categoria (gestibile), oraria / giornaliera / importo fisso / senza compenso diretto, arrotondamento, trattamento fiscale. Attività, opportunità e compensi si scelgono da qui: niente titoli scritti a mano. |
| **Opportunità commerciali** | Attività e spese si accumulano; il compenso lo inserisci tu quando lo conosci. |
| **Compensi, documenti e pagamenti** | Non si inserisce nulla: l'elenco si compila dalle attività e i compensi si spostano tra i «serbatoi» **Previsto → Maturato → Documentato → Incassato**. Toccando un serbatoio l'elenco mostra solo quei compensi; **Da incassare** = Maturati + Documentati; un secondo tocco (o «Mostra tutti») toglie il filtro. Dentro ogni compenso emetti la fattura e registri gli incassi (parziali/multipli, metodo e pagatore). |
| **Costi (spese)** | Solo il costo vivo (importo sostenuto), contato a prescindere dalla fatturazione. Indicatore di costi particolari; l'eventuale addebito al cliente si gestisce come attività/compenso. |
| **Clienti e committenti** | Vista ad albero (predefinita: committenti con i clienti sotto), elenco con spunte di ruolo e committente abituale, «Luoghi» con indirizzo e tasti **📍 Apri in Maps** (Google Maps in una nuova scheda), Condividi e Copia indirizzo (un solo indirizzo per soggetto). La pagina non può incorporare una mappa di Google (l'artefatto e Apps Script non caricano mappe esterne), quindi «Scarica per Google My Maps» produce un CSV (Nome, Indirizzo, Telefono, Email) da importare in Google My Maps: i pin restano nel tuo account e si aprono anche dall'app Google Maps. |
| **Anticipi** | Movimenti come le attività: compaiono negli elenchi Attività e Compensi (💼), si creano con «Anticipo» e si assegnano spuntando i compensi da coprire (pagamento + documento se già fatturato); l'assegnazione si può annullare. |
| **Report compensi** | Da Compensi: «Report» (tutti i filtrati) o selezione + «Report». Raggruppa per codice servizio e tariffa: giornate, ore, tariffa singola, totale; scarica CSV. |
| **Colori** | 10 colori predefiniti legati alla categoria dell'attività, modificabili in Impostazioni. |
| **Barre di avanzamento** | Compensi, attività e opportunità mostrano il percorso a blocchi. Invio in una maschera = Salva. |
| **Pianificatore** | Sezione a parte con tre schede: **Introiti** (stima degli incassi dai compensi + voci a mano), **Spese** (a mano o da CSV) e **Report** (grafici mensili, saldi, categorie). Vedi «Pianificatore» più sotto. |
| **Report** | Tutti i totali con definizioni, serie temporali e tabelle per cliente/committente/servizio/opportunità. |
| **Importazione ed esportazione** | Inizializzazione, import CSV, export CSV, backup/ripristino JSON, registro importazioni. |
| **Selezione multipla** | In ogni elenco (attività, clienti, servizi, opportunità, compensi, spese) «☑ Seleziona» permette di scegliere più elementi e: **modificare in blocco** con la stessa maschera di inserimento (ogni campo ha «Modifica», che si spunta da solo quando lo tocchi), **eliminare**, e per attività/compensi **emettere fattura** o **registrare incasso** su tutti. La modifica in blocco valida tutto prima: se un elemento non è valido non cambia nulla. |
| **Pannelli comprimibili** | I testi «Come funziona» (Compensi, Servizi, Opportunità, Costi, Pianificatore Introiti/Spese, «Come leggere i totali» in Dashboard) e **ogni riquadro dei Report** (Report e Pianificatore → Report, chiusi all'inizio: si aprono uno per volta) si aprono e si chiudono; l'app ricorda lo stato su questo dispositivo (memoria del browser). Attività e Impostazioni non ne hanno. |
| **Impostazioni** | Trattamenti fiscali (fattura sì/no, accantonamento %, ritenuta %), arrotondamento, metodi di pagamento, categorie di servizio e di spesa. |

### Regole di calcolo (tutte verificate dai test)
- **Durata effettiva** sempre al minuto. **Durata fatturabile** (servizi a ore): `ceil(minuti / 15) × 15` → 1–15 → 15, 16–30 → 30, 31–45 → 45, 46–60 → 60; durata 0 → 0. L'arrotondamento è **per servizio** (0 = nessuno) e non altera mai la durata effettiva.
- **Tariffa giornaliera** = `tariffa × quantità` (default 1), **importo fisso** = tariffa: nessuna conversione in tariffa oraria e nessun arrotondamento (salvo configurazione esplicita sul servizio).
- **Snapshot tariffa:** ogni attività conserva la tariffa, la modalità e l'arrotondamento del momento. Cambiare il catalogo **non** modifica le attività storiche; puoi anche impostare una tariffa diversa sulla singola attività.
- **Importo manuale:** se digiti tu l'importo, resta «manuale» anche alle modifiche successive; «↺ Torna al calcolo automatico» ripristina il calcolo.
- **Committente ≠ cliente:** il committente è precompilato uguale al cliente (o al committente predefinito del cliente) ma sempre modificabile; l'app mostra «committente uguale al cliente: sì/no». Il **pagatore effettivo** si registra sul singolo pagamento.
- **Stato del compenso:** *Previsto* = prestazione solo pianificata; *Maturato* = prestazione svolta, ti spetta. Per le attività è maturato se la data è oggi o passata, previsto se futura (modificabile).
- **Trattamento fiscale** (il primo dell'elenco, di serie «Fattura - regime forfettario», è il predefinito per servizi, attività e compensi; elenco in Impostazioni, scelto sul servizio e modificabile sulla singola attività): decide se si emette fattura, l'accantonamento % (25% per «Fattura - regime forfettario», 0 per gli altri) e la ritenuta (20% per «Fattura con ritenuta d'acconto», vuota = nessuna). Percentuali ritoccabili su servizio e compenso. «Nessuna fattura» salta il documento.
- **Serbatoi (derivati, non si impostano a mano):** *Previsto* → *Maturato* (svolto; con fattura: non ancora fatturato) → *Documentato* (fattura emessa per l'intero importo) → *Incassato* (pagato per intero; il serbatoio «Incassati» elenca anche i compensi con un incasso parziale, per la quota già incassata). *Da incassare* = maturati + documentati (residuo). Il metodo di pagamento non determina mai lo stato del documento.
- **Nessun doppio conteggio:** un compenso è una riga sola anche con più pagamenti/documenti; una spesa è una riga sola anche se collegata sia ad attività sia ad opportunità.
- **Maturato vs previsto:** i compensi «previsti» non entrano in maturato/da incassare.
- **Tariffa oraria effettiva** = compensi maturati ÷ ore effettive. **% tempo fatturabile** = minuti delle attività «fatturabili» ÷ minuti totali.
- **Accantonamento gestionale** = stima interna sul **lordo** secondo il trattamento fiscale, non è un calcolo delle imposte né «utile netto». **Ritenuta** solo dove il trattamento (o una tua modifica) la prevede.
- **Periodo nei totali:** maturato/documentato/incassato/da incassare riguardano i compensi con **data di maturazione** nel periodo; «incassi ricevuti nel periodo» è mostrato a parte, per data di pagamento.

### Timer
Lo stato è scritto nel foglio `Timer` come istanti ISO + millisecondi accumulati: il tempo si ricostruisce sempre dagli istanti salvati, quindi regge a sospensione del telefono, chiusura e riapertura della pagina. Un solo timer attivo alla volta (un secondo «Avvia» riprende quello esistente) e ogni timer si può registrare **una sola volta** come attività. Se chiudi dopo lo stop senza salvare, l'app ti propone di registrarlo alla riapertura (entro 7 giorni).
**Suoni/vibrazione/notifiche del countdown** funzionano solo a pagina aperta e dipendono da dispositivo e permessi del browser: non sono garantiti in background.

### Pianificatore (introiti, spese, report)
Sezione **separata** dal resto: usa due fogli propri (`PianoIntroiti`, `PianoSpese`) e dai compensi, pagamenti e anticipi **legge soltanto**. Non modifica Dashboard, Report, Compensi né «Costi (spese)»: le spese del Pianificatore sono un'altra cosa (la prova automatica «non interferenza» lo verifica).

- **Introiti.** Scegli il mese con ‹ ›. In cima: gli **incassi stimati del mese successivo**.
  - *Regola della stima:* il **residuo** di ogni compenso non ancora incassato (maturato o previsto) viene stimato nel mese di maturazione **+ N mesi**. N si sceglie nella scheda («Incasso stimato», predefinito **1 mese**, da 0 a 12) e sotto trovi lo **storico**: i giorni medi che i tuoi compensi hanno impiegato a essere incassati, per aiutarti a sceglierlo.
  - Un compenso il cui mese stimato è già passato (**in ritardo**) viene stimato nel mese corrente, con un avviso. Gli importi sono **al lordo**: la ritenuta d'acconto, dove prevista, è indicata a parte.
  - Le **voci a mano** (data, importo, categoria, descrizione, note) servono per gli introiti che non passano dai compensi: non inserire i compensi a mano, sono già nella stima. «Ripeti ogni mese» crea la stessa voce per 2–36 mesi di seguito (stesso giorno; il 31 diventa il 28/29/30 nei mesi corti), poi puoi correggerle una per una.
  - **Categorie:** quelle dei compensi (cioè dei servizi) più quelle create qui; scrivendo un nome nuovo nel campo categoria compare «➕ Crea categoria». È già presente **«proventi piscina»**. «🏷 Categorie» (nella scheda Spese) elenca quelle create e permette di rimuovere quelle inutilizzate.
- **Spese.** Inserimento a mano, oppure **importazione CSV**: scarica il template, compilalo e caricalo. Colonne: `data`, `descrizione`, `importo` (obbligatorie), `categoria`, `note`, `id`. Anteprima prima di confermare; si **aggiungono solo nuove spese**, nessuna esistente viene modificata.
  - Il file deve iniziare con la riga delle intestazioni; accetta UTF‑8 o Windows‑1252 (Excel/banche in italiano), separatore `;` `,` o tabulazione, importi `12,5` / `1.234,56`; un eventuale segno meno è ignorato (quindi importa solo le uscite). Intestazioni alternative riconosciute: `causale`, `data_operazione`, `uscite`, `addebiti`.
  - **Duplicati:** stessa data + descrizione + importo. Il confronto è «a conteggio»: se nel database ci sono già 2 righe uguali, le prime 2 uguali del file sono duplicati e la terza è nuova. Così reimportare lo stesso file non crea doppioni e due spese davvero uguali nello stesso giorno non si perdono.
  - Le categorie non esistenti vengono create **dopo** l'anteprima, che le elenca. Categorie di spesa = quelle di «Costi» (Impostazioni) + quelle create qui.
  - Con «☑ Seleziona» puoi cambiare categoria/data/note o eliminare molte voci insieme (utile dopo un'importazione).
- **Report.** Periodo: anno corrente, precedente, ultimi o prossimi 12 mesi.
  - **Introiti e spese per mese** (barre piene = già avvenuto; chiare tratteggiate = stimato/pianificato) e, **a parte**, il **saldo mensile** (grafico + tabella con saldo progressivo, che parte da zero nel primo mese mostrato: non è il saldo del conto).
  - Indicatori: introiti, spese, saldo e quota risparmiata, spesa media mensile, mese migliore e peggiore, stima del mese successivo.
  - **Spese per categoria** (o **introiti**) nei quattro periodi: **mese corrente, mese precedente, anno corrente, anno precedente**, con la variazione % mese su mese. Di default conta tutto ciò che ha data nel periodo (comprese voci pianificate e stime); «Solo fino a oggi» le esclude.
  - *Come si calcolano gli introiti:* pagamenti registrati (per data di incasso) + anticipi non ancora assegnati (alla data dell'anticipo: assegnandoli il mese non cambia) + voci a mano + la stima dei compensi. *Spese* = le voci della scheda Spese. *Saldo* = introiti − spese.
- Sono stime gestionali per pianificare, non contabilità né previsione fiscale.

---

## 4. Importazione, esportazione e backup

**Importazione CSV** (Soggetti, Servizi, Attività, Pagamenti, Spese):
1. *Importazione ed esportazione* → scegli la tabella → **scarica il template** (vuoto o con riga di esempio). Le colonne sono documentate nella schermata.
2. Compila il file (Excel/Fogli → *Salva come CSV*; separatore `;` `,` o tabulazione, accettato anche con BOM). Date `gg/mm/aaaa` o `aaaa-mm-gg`; numeri `12,5` o `12.5`.
3. Seleziona il file: vedi **anteprima**, colonne riconosciute/ignorate, righe valide, **duplicate** ed **errori con spiegazione**.
4. **Conferma** (o **Annulla**: finché non confermi non viene scritto nulla). Opzione «Importa solo se non ci sono errori».
- Si **aggiungono solo nuovi record**: nessuna sovrascrittura silenziosa; i duplicati (per ID oppure per chiave descritta nella schermata) sono segnalati e saltati.
- I riferimenti (cliente, committente, servizio, opportunità) si indicano **per nome** o per ID; se non esistono la riga è scartata con spiegazione (importa prima i soggetti/servizi).
- Ogni conferma è registrata in `ImportLog` (data, tabella, file, conteggi, esito).

**Esportazione CSV:** un file per registro (anche Timer), con tutte le colonne e gli ID, in formato `;` con BOM (si apre bene in Excel italiano). I testi che iniziano con `= + @` sono neutralizzati contro la formula‑injection. Spunta «Salva su Drive» per scrivere il file accanto al database invece di scaricarlo.

**Backup JSON completo:** tutte le tabelle + `schema_version`. *Scarica backup* oppure *Salva su Drive* (stessa cartella del database: consigliato, funziona anche se il download del browser fosse bloccato). **Ripristino:** valida schema, enum e riferimenti tra tabelle; se c'è anche un solo errore **non scrive nulla**; altrimenti aggiunge solo i record mancanti (gli ID già presenti restano intatti).

**Non esistono** funzioni per svuotare o azzerare il database, né pulsanti di cancellazione totale. Le singole registrazioni si eliminano solo con conferma e con controlli d'integrità (es. un soggetto usato altrove si imposta «non attivo»; un compenso con pagamenti non si elimina finché i pagamenti ci sono).

---

## 5. Struttura del Google Sheet

Ogni foglio ha una riga di intestazione stabile e ID generati dal sistema (`SOG-1A2B3C4D`, `ATT-…`, ecc.), mai il numero di riga. Le relazioni usano gli ID. L'app legge e scrive **per nome di colonna**: puoi riordinare le colonne o aggiungerne di tue senza rompere nulla.

| Foglio | Contenuto |
|---|---|
| `Impostazioni` | chiave / valore / descrizione (aliquote, liste, arrotondamento, versione schema) |
| `Soggetti` | clienti, committenti, pagatori (ruoli, committente predefinito, attivo) |
| `Servizi` | catalogo e tariffe, arrotondamento, fiscalità predefinita |
| `Opportunita` | opportunità commerciali (stato, date, cliente, committente) |
| `Attivita` | registro tempo, snapshot tariffa, compenso, origine (manuale/timer/importazione) |
| `Compensi` | compensi maturati/previsti, collegati ad attività e/o opportunità, parametri fiscali |
| `Documenti` | fatture/ricevute collegate ai compensi (conta solo lo stato «emesso») |
| `Pagamenti` | incassi parziali/multipli con metodo e pagatore effettivo |
| `Spese` | data, descrizione, categoria, importo sostenuto, collegamenti |
| `Anticipi` | committente, cliente, data, importo, metodo, fattura, note |
| `PianoIntroiti` | Pianificatore: voci di introito inserite a mano (data, descrizione, categoria, importo, note) |
| `PianoSpese` | Pianificatore: spese inserite a mano o importate da CSV (origine «manuale» / «importazione») |
| `Timer` | stato persistente dei timer |
| `ImportLog` | registro delle importazioni |
| `Riepilogo` | formule di controllo (database vuoto → zeri, nessun errore) |

Date, orari e ID sono salvati come **testo** (`2026-10-14`, `09:30`) per evitare conversioni automatiche di Sheets; ordinano correttamente in ordine alfabetico.
Per aggiungere un campo in futuro: aggiungi la colonna in `Schema.gs`, ricarica il codice e rilancia «Inizializza / verifica database».

---

## 6. Sicurezza e affidabilità

- Distribuzione **«Esegui come me» + «Solo io»**; in più `checkAccess_()` a ogni richiesta (e `ALLOWED_EMAILS` opzionale). Nessun segreto o credenziale nel codice.
- **Ogni scrittura è validata lato server** (tipi, obbligatori, enum, riferimenti, importi ≥ 0, date reali): i controlli dell'interfaccia sono solo comodità.
- **LockService** su tutte le scritture; **controllo di conflitto** ottimistico (`aggiornato_il`): se un record è stato modificato altrove, il salvataggio viene rifiutato con messaggio chiaro.
- Scritture su più tabelle con rollback dell'attività se la sincronizzazione del compenso fallisce; timer protetto da duplicati.
- Errori di rete/autorizzazione mostrati con messaggi chiari e pulsante «Riprova».
- Scope OAuth richiesti: `spreadsheets` (database), `drive` (solo per salvare backup/CSV accanto al database) e `userinfo.email` (controllo account).

---

## 7. Sviluppo e collaudo locale

```bash
npm test                 # 143 test della logica server sul simulatore in memoria
npm run test:ui          # prova dell'interfaccia in Chromium (mobile + desktop)  [richiede Playwright globale]
npm run dev              # http://localhost:8787 con dati di esempio (solo simulatore)
```
Il simulatore (`dev/gas-sim.js`) riproduce SpreadsheetApp/LockService/Utilities ecc. **Non è Google**: vedi `TESTS.md` per cosa è stato verificato e cosa va provato dopo la pubblicazione.

> **Attenzione se pubblichi l'artefatto.** La versione pubblicata come artefatto su claude.ai contiene funzioni che non sono (ancora) in `src/`: movimenti di anticipo/rimborso, sconti sulle fatture, «netto» nei report, giornate intere, ecc. Non rigenerarla con `dev/build_artifact.py` e non ripubblicarla da `src/` prima di aver allineato `src/` a quella versione: cancellerebbe quelle funzioni. Le modifiche recenti sono state applicate sia a `src/` sia direttamente all'artefatto.

## 8. Limiti noti
- Mappa dei luoghi: niente mappa incorporata, solo link a Google Maps e file per Google My Maps (le mappe esterne non si possono caricare in queste pagine). Lo stato aperto/chiuso dei pannelli è per dispositivo.
- Nessun funzionamento offline e nessuna notifica in background (vincoli di Apps Script, v. sezione PWA).
- Lettura per richiesta dell'intero foglio: pensato per uso personale (migliaia di righe, non centinaia di migliaia). Le liste mostrano al massimo 600 righe (filtra per periodo).
- L'importazione non aggiorna record esistenti (solo inserimento, per sicurezza).
- Import/ripristino fino a 2000 righe per volta (limite di tempo di Apps Script).
- Pianificatore: la stima degli incassi è volutamente semplice (mese di maturazione + N mesi uguale per tutti): non conosce le scadenze di pagamento di ogni cliente né calcola la ritenuta. Il saldo progressivo non parte dal saldo reale del conto. Le spese del Pianificatore non includono quelle della sezione «Costi».
