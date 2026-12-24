# Freelance Tracker

App standalone (PWA) per attività, compensi, anticipi, spese e report da freelance.

Questo repository contiene solo il codice dell'app. I dati stanno nel repository privato **Freelance-dati**, nel file `data/workbook.json`.

## Pubblicazione

Ogni push su `main` pubblica l'app su GitHub Pages con il workflow `.github/workflows/pages.yml` (*Settings → Pages → Source: GitHub Actions*), come per le altre app.

## Collegamento al repository dei dati

Al primo avvio, in **Altro → Impostazioni → Archivio dati su GitHub**, inserisci:

- **Repository:** `procuremindconsulting-ux/Freelance-dati`
- **File:** `data/workbook.json`
- **Branch:** `main` (se non esiste, l'app usa da sola il branch predefinito del repository)
- **Token:** un token fine-grained creato così:
  1. GitHub → *Settings → Developer settings → Personal access tokens → Fine-grained tokens*
  2. *Repository access:* solo `Freelance-dati`
  3. *Permissions → Repository permissions → Contents:* **Read and write**

Il token resta solo nel browser di quel dispositivo. Non va mai inserito in un file del repository.

Senza collegamento l'app salva i dati solo sul dispositivo.

## Portare i dati da una versione precedente

1. Nella vecchia app: *Importazione ed esportazione → Scarica backup*.
2. In questa app, dopo il collegamento a GitHub: *Importazione ed esportazione → Ripristina da backup JSON → Conferma*. In un archivio vuoto vengono riportate anche le impostazioni.

Il backup contiene dati personali: non va caricato in questo repository, che è pubblico.

## Come funziona il salvataggio

- L'archivio è il file nel repository privato: a ogni apertura l'app legge da lì, a ogni modifica salva lì. Senza collegamento chiede il token e non crea archivi nuovi.
- Sul dispositivo restano solo il token e una copia temporanea per lavorare senza rete.
- Se la lettura da GitHub non riesce, l'app mostra l'errore e non salva nulla. Un archivio vuoto non sovrascrive mai uno pieno.
- Se i dati cambiano da un altro dispositivo, tornando nell'app vengono ricaricati.
- Ogni salvataggio è un commit: le versioni precedenti si recuperano dallo storico del repository dei dati.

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
