# Compatibilità tra app, server e dati — FitWeek

Riferimento per chi aggiorna un server o un'app (incarico 01 §9). Descrive ciò che il codice fa alla 1.30.2; le
prove sul telefono mancano ancora (stato in `docs/ROADMAP.md`).

## Cosa porta una versione

| Parte | Dove | Regola |
|---|---|---|
| Versione | `APP_VERSION` in `app/__init__.py` | uguale per server, webapp e APK della stessa build |
| Schema del DB | `MIGRATIONS` in `app/migrations.py` (20 alla 1.39.0: `weight_logs`; 19 alla 1.34.0: `set_logs.note`; 18 alla 1.30.0) | solo in avanti, additivo e idempotente; backup automatico prima di ogni migrazione |
| Protocollo di collegamento | `PROTOCOL` in `app/sync.py` e `static/js/pairing.js` (1 dalla 1.30.0) | cambia solo se un'app più vecchia non può più capire `/api/v1/sync/*` |
| Archivio del telefono | `MIGRATIONS` in `static/js/archive.js` (3 dalla 1.29.1) | solo in avanti, sul telefono |
| Bozza del primo avvio | `WIZARD_VERSION` in `static/js/wizard.js` (1) | una bozza più nuova non si prosegue: resta intera (`unrecoverable`) |
| Backup | `fitweek-backup-v1`…`v6` | il server e l'app leggono tutte; scrivono v6 dalla 1.39.0 (`weight_logs`); un'app fino alla 1.38 rifiuta un file v6 |
| Programma | `fitweek.program` v1, v2 | l'app legge entrambe; scrive v2 |
| `versionCode` Android | MAJOR·10000 + MINOR·100 + PATCH | PATCH sotto 100; non scende mai |

## App e server di versioni diverse

| App ↓ / Server → | fino alla 1.29 | 1.30.0 e successivi |
|---|---|---|
| **fino alla 1.28** | funziona | funziona: ignora `other_open`, `owner`, `/sync/*`; una 1.28 non ha il layout della seduta |
| **1.29.x** (mai rilasciata) | funziona | **da non usare**: `choicesOf` della 1.29 si ferma sulla voce `owner` scritta da un'app 1.30.1 (corretto nella 1.30.1) |
| **1.30.x** | funziona, ma "Collega a un server" dice che il server è troppo vecchio (manca `/api/v1/sync/info`); il controllo di identità e generazione all'avvio si salta | funziona |

Seduta 1.41.0 (D-118): le voci `reps.<id>` e `rest.<id>` della seduta ("solo oggi") esistono dalla 1.41: un server fino alla 1.40 le rifiuta con 422 (server prima dell'app) e un'app fino alla 1.40 non apre bene una seduta che le contiene (va aggiornata).

Pesate (1.39.0, D-116): un'app fino alla 1.38 con un server 1.39 continua a salvarle (passano dal blob alla tabella),
ma non vede quelle scritte da un'app 1.39 finché non si aggiorna. Un'app 1.39 con un server fino alla 1.38 non funziona
(`/api/v1/weights` assente): server prima. Un telefono senza server 1.39 si collega solo a un server 1.39 (backup v6).

Regola generale: **prima si aggiorna il server, poi l'app** (l'APK si compila solo dopo il deploy). Un server più
nuovo deve accettare le scritture di un'app più vecchia: nuovi campi solo facoltativi, nessun campo tolto
dalle risposte.

## Ritorno a una versione precedente

Lo schema non torna indietro. Per tornare a un server più vecchio si ripristina il backup pre-migrazione
(`/data/backups/pre-migration-NNN-*.sqlite`, `scripts/restore.sh`) **e** si installa la versione corrispondente.
Un ripristino cambia la generazione del server: i telefoni collegati sospendono l'invio e chiedono cosa fare (D-105).

## Canali Android

| Canale | Id applicazione | Distribuito | Note |
|---|---|---|---|
| `next` | `app.fitweek.personal.next` | sì, dal proprio server (`mobile/dist`) | l'unico in uso dalla 1.12.1 (D-038) |
| `stable` | `app.fitweek.personal` | no | vecchio guscio M6, resta compilabile |
| prova | id diverso, scelto alla compilazione | mai | per provare una build accanto all'app vera senza toccarne i dati; si compila fuori da `mobile/dist` (`APK_OUT`) |

Identità e chiave: stesso id e stessa chiave (`/opt/fitweek-secrets/`) a ogni versione dello stesso canale, altrimenti
Android non installa l'aggiornamento sopra l'app esistente. La chiave va conservata (`scripts/backup-offsite.sh`).

## Installare o aggiornare il server da una versione su GitHub

Le versioni si indicano con un tag `vX.Y.Z` sul repository. Per installare una versione precisa:

```bash
git clone --branch vX.Y.Z https://github.com/Giggi-98/fitweek-app.git && cd fitweek-app
# poi come in docs/INSTALL.md: .env, volume, docker compose up -d --build
```

Per aggiornare un server già installato a una versione precisa:

```bash
git fetch --tags
scripts/backup.sh prima-di-vX.Y.Z
git checkout vX.Y.Z
docker compose up -d --build        # migrazioni automatiche, con backup prima
curl -s http://INDIRIZZO:8088/api/health   # deve rispondere con la versione X.Y.Z
```

Stato: i tag sul repository arrivano a `v1.8.0`; dalla 1.9 le versioni sono solo in `app/__init__.py` e in
`docs/ROADMAP.md`. Pubblicare i tag mancanti (e in futuro una release con l'APK) è una scelta del titolare del
repository: finché non c'è, si aggiorna da `main` come in `docs/INSTALL.md`.
