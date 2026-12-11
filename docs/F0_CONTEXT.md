# F0 — Contesto e prova architetturale (2026-12-07)

Prima fase del piano di evoluzione (`docs/EVOLUTION_PLAN.md`, decisione D-048). Qui c'è ciò che è stato **verificato
sul checkout**, non ciò che il piano ipotizzava. Stati usati: *implementato*, *verificato automaticamente*, *provato
sul dispositivo*, *rilasciato* (piano §11.4).

## 1. Punto di partenza

| Voce | Valore letto |
|---|---|
| `main` | `0238f9a0ae72194fe65fb8b59d8f206e853bcc99`, pulito, uguale a `origin/main` (lo SHA citato dal piano) |
| Versione | 1.22.0 (`app/__init__.py`), schema DB 14, Capacitor 6.2.3, `connect-client` 1.1.0-alpha08 |
| APK distribuito | `mobile/dist/fitweek-next.apk`, 5.428.566 byte, id `app.fitweek.personal.next` |
| Frontend | 784 KB in `static/` (JS 441 KB), nessuna dipendenza runtime |
| Test prima di F0 | pytest 141, JS 148, e2e 14 file |

## 2. Assunzioni del piano controllate sul codice

Tutte confermate; nessuna da correggere nel piano. Precisazioni:

| Rif. | Esito | Dove |
|---|---|---|
| R1 avvio con server obbligatorio | confermato: `boot()` mostra il login se l'app non ha un token; `bundle-www.sh` vuole l'URL | `static/js/main.js`, `scripts/bundle-www.sh` |
| R2 assunzioni personali | confermato: `GYM` lun/mer/ven = A/B/C, `PROGRAM_WEEKS = 8`, cardio e battiti del PDF; anche `app/domain.py SCHEDULE` lato server | `static/js/constants.js`, `app/domain.py` |
| R3 copia parziale | confermato: `?limit=200` sedute; `/api/v1/sync/snapshot` 60 giorni per diario/sonno/dati orologio. In più: **un backup JSON non può contenere più di 10.000 sedute** (`BackupRestore.workout_sessions`, `AppState.workouts`) | `static/js/store.js`, `app/mirror.py`, `app/schemas.py` |
| R4 identità = posizione | confermato: chiave `set_logs (session_id, exercise_id, set_index)`, stessa chiave in `set_tombstones`; lo stesso esercizio due volte nella seduta è impossibile | `app/migrations.py` |
| R5 pasti nel contratto | confermato: `AppState` richiede `meals`, `groceries`, `inventory`; `Profile` ha `budget`, `proteinTarget`, `kcalTarget`, `proteinPowder` | `app/schemas.py` |
| R6 "solo oggi" sul dispositivo | confermato: `fitweek.workoutEdits.v1` in `localStorage`, fuori da coda, backup e server | `static/js/views/training.js` |
| R8 Android | confermato: due id (`app.fitweek.personal` vecchio guscio, `.next` app autonoma) e 5 plugin nativi generati da `build-inside.sh` | `mobile/build/build-inside.sh` |

## 3. Cosa si riutilizza, generalizza, elimina, migra

| Riutilizzare così com'è | Generalizzare | Eliminare dal prodotto | Migrare (dati) |
|---|---|---|---|
| Logger per serie, timer a scadenza, dischi, schermo acceso, riepilogo condivisibile (`workout/*`) | Scheda → programmi multipli con revisioni (`program.js`, `exercise.js`, `seed.py`) | Pasti, diario, abituali, catalogo, shaker, polvere (`meals.js`, `composer.js`, `shaker.js`, `protein.js`) — **tolti dal frontend in 1.23** | `routines` + `exerciseArchive` → programma legacy con le sue revisioni |
| Calcoli puri (`calc.js`, `stats.js`), grafici (`chart.js`) | Giorni A/B/C e settimana calcolata dal lunedì → rotazione o calendario (`domain.py`, `constants.js`) | Spesa, dispensa, spese reali, lista dal piano (`shopping.js`, `planProposal`) — **tolti in 1.23** | `workout_sessions` + `set_logs` → sedute e serie con identità propria |
| Coda idempotente e regole D-022/D-026 (`queue.js`) | Copia del server (`local.js`, `cache.js`) → archivio locale completo | Ricerca Open Food Facts e codice a barre (`foodsearch.py`, `barcode.js` tolto in 1.23, plugin `BarcodeScan` ancora nella build) | `fitweek.workoutEdits.v1` → dentro la seduta persistente |
| Keystore, uscita fail-closed (`platform.js`, `logout.js`) | Login obbligatorio → server facoltativo (`main.js`, `platform.js`) | Promemoria di pasti e spesa — **filtrati in 1.23** (restano nei dati) | `weights`, `sleep_logs`, `health_days`, `exercise_notes`, `workout_heart` → domini facoltativi |
| Componenti UI accessibili (`ui.js`), token CSS | Backup v5 → `fitweek.backup` con generazione di sincronizzazione | Endpoint alimentari sul server — **ancora attivi** per i client vecchi e la coda | `meal_*`, `foods`, `grocery_spend`, `meals/groceries/inventory` del blob → archivio legacy esportabile, mai cancellato in automatico |
| Health Connect, Wear OS (facoltativi) | Profilo con dati corporei → preferenze minime | Profilo personale come default (`seed.py`) | Profilo personale → dati dell'installazione esistente |

## 4. Mappa dei dati attuali

| Dove | Domini | Destino |
|---|---|---|
| SQLite, tabelle | `workout_sessions`, `set_logs`, `set_tombstones`, `workout_heart`, `exercise_notes` | nucleo: nuovo modello in F2/F3 |
| SQLite, tabelle | `sleep_logs`, `health_days`, `reminders`, `reminder_acks`, `reminder_tombstones` | facoltativi; promemoria di pasti/spesa esclusi |
| SQLite, tabelle | `meal_logs`, `meal_templates`, `foods`, `grocery_spend` | legacy (esportabili) |
| SQLite, blob `app_state` | `profile`, `routines`, `exerciseArchive`, `weights` | programma legacy, misure |
| SQLite, blob `app_state` | `meals`, `groceries`, `inventory`, `workouts` (congelato dalla migrazione 4) | legacy |
| Telefono, `localStorage` | coda `fitweek.workoutQueue.v1`, stato in attesa/rifiutato, copia `confirmed`, `workoutEdits`, preferenze timer, cache GET | coda e copia da portare nell'archivio locale (F2); preferenze nelle impostazioni |
| Telefono, Keystore | token | invariato |

Fixture di migrazione: `tests/legacy_fixture.py` costruisce un archivio 1.22 sintetico (260 sedute su 18 mesi,
tutti i tipi di serie, RIR, carichi assenti, serie non completate, un esercizio tolto dalla scheda ma presente
nello storico, battito di una seduta, b6/c5 con le progressioni del PDF, pasti/spesa/promemoria alimentari).
`tests/test_legacy_fixture.py` la ripristina in un'installazione 1.22 e verifica che il backup la restituisca
uguale: è la base su cui F2 dovrà dimostrare la stessa fedeltà (QA-04, QA-08).

## 5. Finding delle vecchie review ancora pertinenti

Dal Ledger su `origin/review/engineering` (archivio, non più aggiornato). Nessuno è stato chiuso da un reviewer;
quelli sotto restano rischi da riverificare quando il lavoro tocca quell'area, con l'ID originale:

| ID | Area | Pertinenza nel piano |
|---|---|---|
| FW-REV-001, 002, 009 | coda delle serie, segni di eliminazione, orari al ms | F2/F6: il nuovo protocollo deve conservarne le regole (QA-13) |
| FW-REV-005, 006, 010 | token, uscita, coda dopo il logout | F6: "scollega server" ≠ "cancella dati locali" (§8.5) |
| FW-REV-008 | eliminazione locale contro modifica remota | F6: conflitti conservati (§8.3) |
| FW-REV-004 | export coerente tra tabelle | F2: il backup locale va letto in una transazione |
| FW-REV-003 | fusione del piano pasti | non più pertinente al prodotto (pasti fuori, D-049); il codice di fusione resta finché il blob ha `meals` |

## 6. Prova di storage (piano §4.3)

**Stato: provata sul dispositivo il 2026-12-10, tutti i passi PASS; scelta in D-096.** Sorgenti in
`experiments/storage-probe/` (tolto il 2026-12-11 a fase chiusa, si recupera dalla storia di git; APK isolato, id `app.fitweek.storageprobe`, firma debug, mai in `mobile/dist`).

Misurato (build del 2026-12-07 con l'immagine `fitweek-android-builder:1`):

| APK di prova | Dimensione |
|---|---|
| con `@capacitor-community/sqlite` 6.0.2 | 18.325.126 byte |
| stessa app senza plugin | 3.686.324 byte |
| `fitweek-next.apk` attuale (release) | 5.428.566 byte |

- Il plugin aggiunge ~14,6 MB: quasi tutto `libsqlcipher.so` per 4 ABI (arm64-v8a 3,6 MB, armeabi-v7a 2,2 MB,
  x86 3,5 MB, x86_64 4,0 MB), presente anche senza cifratura. Limitando le ABI (`abiFilters`) a arm64-v8a si
  scenderebbe a ~+4,7 MB (3,6 MB di libreria + ~1,1 MB di codice): **non provato**.
- Compatibile con il progetto: AGP 8.2.1, compileSdk/targetSdk 34, minSdk 26 accettato. Licenza MIT; dipendenze
  native SQLCipher 4.5.3 (licenza da verificare sul sito Zetetic), Room 2.6.1, `security-crypto` in alpha.
- Dal codice (non eseguito): `rollbackTransaction` annulla davvero; `executeSet(transaction: true)` annulla da solo
  in caso di errore; `executeSet` con più righe scrive i valori nel testo SQL (con escape), non come parametri.

Alternative valutate, senza preferenza prima della prova sul telefono:

1. **Plugin community** con `abiFilters`: mantenuto, transazioni e migrazioni pronte; costo in peso e dipendenze.
2. **Plugin proprio** su `android.database.sqlite` (5 plugin nativi propri già esistono): nessuna libreria nativa,
   API minima (`execute`, `query`, transazione), ma manutenzione a carico del progetto.
3. **IndexedDB nella WebView**: zero dipendenze, ma storage della pagina (limiti, possibile eliminazione, nessuna
   transazione multi-store controllata dal nativo) e niente accesso dal codice nativo di Health Connect/Wear.

### Risultati sul telefono (2026-12-10)

Samsung SM-S938B, Android 17 (SDK 37), WebView Chrome 158. APK della prova installato con `adb` via debug wireless;
pulsanti premuti dal server con il protocollo DevTools della WebView (build debug), registro letto dalla pagina.

| Passo | Esito |
|---|---|
| 1. Scrivi | seduta + 5 serie in una transazione → PASS |
| 2. Transazione fallita | begin/commit: prima 5, dopo 5 (`UNIQUE constraint failed`) → PASS; `executeSet(transaction: true)`: dopo 5, nessuna transazione rimasta aperta → PASS |
| 3. Arresto forzato (`am force-stop`, processo verificato chiuso) + riapertura + Leggi | 1 seduta e 5 serie, valori identici (QA-02) |
| 4. Migra a v2 due volte | prima applicata, seconda nessun cambio → PASS |
| 5. Esporta | JSON della pagina 1374 byte in 16 ms; `exportToJson` 1199 byte in 8 ms |
| 6. Ripristina | 46 ms, tutte le righe uguali → PASS |
| 7. Bulk | 50 000 serie a blocchi da 1000 in 2100 ms; `SELECT` per seduta 1000 righe in 33 ms, con l'indice (`SEARCH … USING INDEX idx_set_entry_session`) → PASS |

Criterio di uscita di F0 su questo punto soddisfatto: scelta in `docs/DECISIONS.md` D-096.

## 7. Verifiche eseguite in F0

- `tests/test_legacy_fixture.py`: 2 test, passati (pytest nel container `fitweek:test`).
- Build dell'APK di prova con e senza plugin: riuscite, misure sopra. Passi sul telefono: **non eseguiti**.
