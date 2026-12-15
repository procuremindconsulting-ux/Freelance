# Freelance Tracker

App standalone (PWA) per attività, compensi, anticipi, spese e report da freelance.

Questo repository contiene solo il codice dell'app. I dati stanno nel repository privato **Freelance-dati**, nel file `data/workbook.json`.

## Pubblicazione

Pages serve la cartella radice del branch `claude/sweet-ptolemy-26aoqp` del repository `Freelance` (*Settings → Pages → Deploy from a branch*).

## Collegamento al repository dei dati

Al primo avvio, in **Altro → Impostazioni → Archivio dati su GitHub**, inserisci:

- **Repository:** `procuremindconsulting-ux/Freelance-dati`
- **File:** `data/workbook.json`
- **Branch:** `main`
- **Token:** un token fine-grained creato così:
  1. GitHub → *Settings → Developer settings → Personal access tokens → Fine-grained tokens*
  2. *Repository access:* solo `Freelance-dati`
  3. *Permissions → Repository permissions → Contents:* **Read and write**

Il token resta solo nel browser di quel dispositivo. Non va mai inserito in un file del repository.

Senza collegamento l'app salva i dati solo sul dispositivo.

## Come funziona il salvataggio

- Ogni modifica viene salvata subito sul dispositivo e poi inviata a GitHub dopo qualche secondo.
- Ogni salvataggio su GitHub è un commit: lo storico git contiene le versioni precedenti dei dati.
- Se il repository cambia da un altro dispositivo mentre questo ha modifiche non inviate, l'app chiede quale versione tenere.
- Senza rete le modifiche restano sul dispositivo e vengono inviate al ritorno della connessione.

## Installazione sul telefono

- **Android (Chrome):** menu ⋮ → *Installa app* (o *Aggiungi a schermata Home*).
- **iPhone (Safari):** Condividi → *Aggiungi a Home*.

## File

| File | Ruolo |
|---|---|
| `index.html` | App completa |
| `manifest.webmanifest` | Nome, icone, modalità a schermo intero |
| `sw.js` | Service worker: cache per l'uso offline |
| `icon-*.png`, `apple-touch-icon.png` | Icone |

Quando modifichi l'app, incrementa `CACHE` in `sw.js`, così i dispositivi scaricano la versione nuova.
