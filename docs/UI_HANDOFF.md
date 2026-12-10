# Passaggio di consegne per la UI — FitWeek

Per la chat che implementerà la specifica grafica (F8). Chiude l'incarico `FITWEEK_01_FONDAMENTA.md`: fondamenta
locali, sincronizzazione facoltativa, contratti di wizard e logger. Descrive il codice com'è; le schermate di oggi
sono provvisorie (componenti esistenti) e si possono ridisegnare, **i contratti qui sotto no** senza una decisione
nuova in `docs/DECISIONS.md`.

## 1. Riferimento

- **Commit applicativo di riferimento**: `46d7835` su `main` (versione **1.30.2**). Questo file sta nel commit
  documentale successivo, che cambia solo documentazione. Prima di lavorare: `git log --oneline 46d7835..HEAD` e
  `git diff --stat 46d7835 HEAD -- app static tests scripts mobile` per vedere cosa è cambiato dopo.
- **Versioni dei contratti**: schema del DB 18 (`app/migrations.py`); protocollo di collegamento 1 (`PROTOCOL` in
  `app/sync.py` e `static/js/pairing.js`); archivio del telefono 3 (`MIGRATIONS` in `static/js/archive.js`); bozza
  del primo avvio 1 (`WIZARD_VERSION`); backup `fitweek-backup-v5`; programma `fitweek.program` v2. Matrice in
  `docs/COMPATIBILITY.md`.
- **Stato del checkout** al momento della consegna: `main` allineato a `origin/main`; non tracciati e da non
  committare i documenti dell'autore `FITWEEK_00…03` nella radice. Dopo la consegna, deploy della **1.30.2** del
  2026-12-10 (lanciato dall'autore): server in uso e APK `next` in `mobile/dist` alla 1.30.2, migrazioni 17 e 18
  applicate, stesse sedute (15) e serie (273) di prima.
- **Artefatti**: APK di prova `/root/fitweek-prova/fitweek-test.apk` (1.30.2, id `app.fitweek.test`, server
  predefinito `http://192.168.222.200:18089`, SHA-256 che comincia con `7c87711f3cfe814c`), fuori dal repository e mai
  in `mobile/dist`.

## 2. Decisioni dell'incarico

D-101 tempi e identità delle serie · D-102 scelte della seduta nella seduta · D-103 scrittura sul telefono prima
dell'invio · D-104 bozza del primo avvio · D-105 server facoltativo, identità, generazione, credenziali scadute ·
D-106 unione e sedute su più dispositivi · D-107 ripristino sicuro, migrazioni, compatibilità, APK di prova.
Dettaglio di ogni API nuova in `docs/API.md` (sezioni 1.29.0–1.30.1).

## 3. Moduli e funzioni da usare

| Ambito | Modulo | Funzioni |
|---|---|---|
| Primo avvio | `static/js/wizard.js` | `STEPS`, `newDraft`, `stepsFor`, `setStep`, `validateStep`, `resumeStep`, `summaryOf`, `abandon`, `finishDraft` (azione finale), `loadDraft`/`saveDraft`, `migrateDraft` |
| Seduta: scelte | `static/js/workout/session.js` | `choicesOf`, `exerciseStatus`, `nextExercise`, `plannedToday`, `progressOf`, azioni `close`/`later`/`skipToday`/`unskip`/`swap`/`addToday`/`extraSets`/`move`, `mergeLayout`, `validChange`, `ownSession` |
| Seduta: serie | `static/js/workout/setrecord.js` | `momentOf` (momento della serie per battito e tempi), `nextSet`, `putBody` |
| Seduta: vista | `static/js/views/training.js` | `writeSet(session, ex, idx, values, completed, {performed_at, time_basis})`, `changeLayout(changes, s)`, `openLateSet`, `startSession`, `lead(s)` |
| Recupero | `static/js/workout/timer.js` | `startRest(sec, origin)`, `restInfo()`, `stopRestFrom(origin)` |
| Scritture | `static/js/workout/queue.js` | `enqueue(method, path, body, key)` → `Promise<{ok, key, at, persisted}>`, `commit()`, `flush()`, `writeState()`, `holdReplication`/`resumeReplication`/`replicationHold` |
| Validazione | `static/js/validate.js` | `invalidWrite(method, path, body)`, `invalidBackup(file)` |
| API sul telefono | `static/js/localserver.js` (+ `localdb.js`) | `handle(db, req)`; letture e scritture con le forme del server |
| Collegamento | `static/js/pairing.js` | `categoriesOf`, `refusalOf(info, merge)`, `programsOf`, `pair(deps)`, `changesSince`, `linkStatus`, `savedLink`, `acceptServer`, `forgetLink`, `pairingError` |
| Ripristino | `static/js/restorelocal.js` | `restoreOnPhone(file, request)`, `undoRestore(request)`, `savedCopy()` |
| Stato dei dati | `static/js/status.js` | `openStatus(signInAgain)`, `pendingSummary` |
| Server | `app/sync.py`, `app/workouts.py` | `/api/v1/sync/{info,import,import/{id}/catch-up}`, `merge_layout`, `/today` con `other_open` |

Interfacce provvisorie da ridisegnare: `views/serverlink.js` (collegamento e scollegamento), i pulsanti in
Impostazioni → Dati (`data-pair`, `data-unpair`, `data-undo-restore`), gli avvisi `devicesNote` in Palestra, la
finestra "Serie già fatta", le righe di Stato dei dati. **Il wizard non ha schermate**: va disegnato sopra
`wizard.js`.

## 4. Strutture e invarianti

**Serie** (`set_logs`, D-101): `set_id` stabile; `logged_at` = quando è stata segnata, **non cambia** con una
correzione; `performed_at` + `time_basis` (`logged|declared|estimated|unknown`) per una serie inserita dopo;
`updated_at` + `rev` per lo scarto delle scritture più vecchie. Il momento per battito e grafici è `momentOf(set)`:
mai `logged_at` direttamente. Una serie "già fatta" non avvia il recupero e non prende il battito.

**Layout della seduta** (D-102): `{v: {voce: valore}, at: {voce: orario}}`, ogni voce vince con il suo orario. Voci:
`order`, `owner`, `closed.<ex>`, `later.<ex>`, `skipped.<ex>`, `added.<ex>`, `swapped.<ex>`, `replaced.<ex>`,
`extra.<ex>`. Stati di un esercizio da `exerciseStatus`: `not_started`, `partial`, `done`, `skipped`, `later`,
`replaced`. Solo un'azione dell'utente chiude un esercizio; aprirne un altro (focus) non cambia lo stato. "Dopo" ≠
"Salta oggi". Sostituire dopo alcune serie: le serie fatte restano all'originale (`replaced`), il resto va al nuovo
(`added`). Riscaldamento ed extra non riempiono le serie previste (`progressOf`).

**Sedute aperte** (D-106): `/today.active_session` + `other_open` (fino a 5). `ownSession` sceglie quella che questo
dispositivo conduce (`owner` = `deviceId()`). Due sedute nate senza rete restano entrambe; nessuna si elimina da sola.

**Bozza del primo avvio** (D-104): `{id, version, status: open|completed|abandoned|unrecoverable, createdAt,
updatedAt, lastValid, data, result?}`; passi `preferences`, `program`, `rhythm`, `summary`; `rhythm` solo per
"create"/"import". Finché non si completa lo stato non cambia; completare due volte non crea doppioni (id `p-…`,
`w-…` derivati dalla bozza). Nessun dato corporeo nel wizard; il server non è un passo.

**Scrittura** (D-103): azione → `invalidWrite` → transazione sul telefono (`persisted: true` dopo il commit SQLite
dell'outbox, o localStorage nel browser) → replica quando c'è un server. Un dato non valido non entra in coda.

**Collegamento** (D-105/D-106): `server_id` (non dipende dall'URL) e `generation` (sale a ogni ripristino del server);
importazione con `import_id` ripetibile; recupero delle modifiche fatte durante il trasferimento; conflitti mai
risolti in silenzio (copia `source = "conflict"`).

## 5. Stati, errori ed eventi per la UI

`writeState()`: `{pending, persisting, storageError, lastPersistedAt, rejected, durable, hold}`. Indicatore `#sync`
(`data-state`): `ok`, `saving`, `offline`, `error`; testi: "Sincronizzato", "Salvataggio (n)", "Offline · dati delle
hh:mm", "Non salvato", **"Non salvato sul telefono"** (errore locale, D-103, diverso da offline), **"Invio sospeso"**
(D-105). `hold`: `auth` (accesso scaduto: si continua sul telefono, "Accedi di nuovo"), `restored` (server
ripristinato), `other-server` (altro archivio allo stesso indirizzo): per gli ultimi due "Invia comunque a questo
server". Eventi: `fitweek:changed` (dopo ogni scrittura confermata da `commit()`), `fitweek:rest` (recupero).
Errori di `enqueue`: `{ok: false, error: "invalid"}` con toast "Dato non valido, non salvato". Collegamento:
`refusalOf` (versione diversa, server con dati senza unione), `pairingError` (server di prima della 1.30.0).
Ripristino: `restoreOnPhone` → `{ok: false, error}` con il punto del file che non va.

## 6. Offline, ripresa, più dispositivi, ripristino

- Senza server (`localOnly()`): nessuna richiesta di rete; tutto in `localserver.js` con le forme del server.
- Con server e senza rete: letture dalla copia del telefono, scritture in coda con l'orario della modifica.
- Arresto del processo: outbox in SQLite (`archive.js` migrazione 3) unita a localStorage da `restoreQueue()`; bozza
  del wizard in SQLite `meta` + localStorage (vince la più recente).
- Credenziali scadute: le letture rispondono dalla copia, l'invio si sospende (`hold = auth`), nulla si perde.
- Più dispositivi: stessa seduta → serie unite per serie e orario; "Continua qui" passa la conduzione.
- Ripristino sul server: cambia la generazione → i telefoni sospendono l'invio. Ripristino sul telefono: copia di
  prima, verifica, ritorno possibile.

## 7. Fixture e dati dimostrativi (senza dati personali)

`tests/legacy_fixture.py` (260 sedute sintetiche, tutti i tipi di serie, esercizio archiviato, domini alimentari);
`tests/fixtures/write-validation.json` (scritture valide e non, verificate da pytest e node); `EXAMPLE` in
`static/js/workout/programformat.js` (programma d'esempio); i server finti in `tests/js/pairing.test.mjs`. La scheda
dell'autore e i suoi dati non sono fixture.

## 8. Prove eseguite (2026-12-10, container usa-e-getta, nessun dato reale)

- `scripts/check.sh`: 235 pytest passati; 265 test JS passati.
- e2e (`E2E_ONLY=…`, un container nuovo per file): giro completo dopo la 1.29.1: 15 file, 336 PASS. Poi, file
  toccati: `pairing` 14 (3 lanci di fila), `merge` 5, `devices` 6, `logger` 10, `workout` 45, `wear` 12, `localfirst`
  16, `program` 63, `reliability` 28, `standalone` 18, `nosrv` 10, `live` 5, `native` 31, `ux` 39, `health` 27,
  `screens` 5 PASS.
- Prova nativa sul telefono: 11 controlli su 11 (§9).

## 9. Prova sul dispositivo e limiti

- APK di prova: `TEST_APP_ID=app.fitweek.test APK_OUT=<cartella> scripts/build-apk.sh http://<server-di-prova> next`
  (nome "FitWeek prova", WebView guidabile via adb, nessun aggiornamento automatico).
- Prova nativa del 2026-12-10 sul Samsung S25 Ultra (Android 17) con l'APK di prova `app.fitweek.test` 1.30.2,
  installato via adb accanto all'app vera (non toccata) e disinstallato alla fine; server di prova usa-e-getta, poi
  tolto. WebView guidata via adb, arresto del processo con `am force-stop`. **11 controlli su 11 passati**: archivio
  SQLite nativo con coda durevole; seduta senza server con serie e "Dopo"; dopo l'arresto forzato stessa seduta, stesso
  id della serie, "Dopo" ancora lì; collegamento al server vuoto con stessa seduta, stessi id e stessa revisione; serie
  segnata con il server e arresto subito dopo, arrivata al server alla riapertura; accesso scaduto (sessioni revocate
  sul server): si continua, "Invio sospeso", la serie parte dopo il nuovo accesso; server ripristinato: invio sospeso;
  scollegamento con le 3 serie rimaste sul telefono; nessun errore JavaScript.
- Non provati su un telefono: unione con un server che ha dati, più dispositivi sulla stessa seduta, ripristino da
  file sul telefono, serie "già fatta", sostituzione dopo alcune serie, l'app Wear OS (il comando dall'orologio ora
  porta `sid`).
- Limiti noti: nessuna schermata di confronto per le copie in conflitto; lo stato del telefono non si fonde campo per
  campo con quello del server; i tag GitHub arrivano alla v1.8.0; `reliability.e2e.js` a volte resta su
  "Caricamento…" (problema noto, CLAUDE.md).

## 10. Disponibile alla UI / esplicitamente assente

Disponibile: tutte le funzioni del §3, le API di `docs/API.md`, i testi di stato del §5.
Assente (da non simulare nella UI): schermate del wizard; confronto e risoluzione guidata dei conflitti; fusione
campo per campo dello stato; lingua inglese (F7); canale pubblico dell'APK; qualunque funzione alimentare (D-049).
