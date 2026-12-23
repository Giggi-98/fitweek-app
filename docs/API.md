# API

Base: stessa origine della SPA. Formato JSON. Errori: `{"detail": "messaggio"}`. OpenAPI/Swagger disabilitati in produzione (`docs_url=None`).

## Endpoint al 2026-11-09 (storico: le sezioni successive, in ordine di versione, li aggiornano)

| Metodo | Path | Auth | Origin check | Descrizione |
|---|---|---|---|---|
| GET | `/api/health` | no | — | `{"ok": true}`; usato dall'healthcheck Docker |
| POST | `/api/login` | no | sì | body `{password}` → 200 + cookie `fitweek_session`; 401 se errata |
| POST | `/api/logout` | no | sì | cancella il cookie; **da M1 revoca anche la sessione sul server** (al 2026-11-09 il token restava valido) |
| GET | `/api/state` | sì | — | `{version, data}` |
| PUT | `/api/state` | sì | sì | body `{version, data}`; 409 se versione obsoleta; 400 se mancano chiavi; 413 se > 2 MB → `{ok, version}` |
| GET | `/api/backup` | sì | — | `{format: "fitweek-backup-v1", version, data}` come allegato |
| GET | `/api/original-pdf` | sì | — | PDF della scheda |
| GET | `/`, `/static/*` | no | — | SPA |

Comportamenti difettosi noti: corpo non JSON o JSON non-oggetto → **500** (deve essere 400); `data` non validato nei tipi.

## Convenzioni per i nuovi endpoint

- Prefisso versionato: `/api/v1/...`. `/api/state` resta come compatibilità finché esistono domini nel blob.
- Risorse al plurale, verbi HTTP standard: `GET /api/v1/sessions?from=&to=`, `POST /api/v1/sessions`, `PATCH /api/v1/sessions/{id}`.
- **Idempotenza**: le creazioni accettano `id` UUID dal client; ripetere la stessa richiesta non duplica (`PUT /api/v1/set-logs/{id}` = upsert).
- Validazione Pydantic: 422 con dettaglio campo per campo; mai 500 per input dell'utente.
- Concorrenza: per risorse modificabili `updated_at` o `ETag` + `If-Match` → 412 su conflitto, limitato alla singola risorsa.
- Date ISO-8601; numeri in unità SI nel nome campo (`weight_kg`, `price_eur`).
- Scritture: auth + controllo `Origin`; cookie SameSite=Lax.
- Paginazione per liste lunghe: `?limit=&cursor=`.

## Endpoint pianificati (sintesi)

| Milestone | Endpoint |
|---|---|
| M1 | `GET /api/v1/meta` (versione app/schema), backup server-side `POST /api/v1/backups` |
| M2 | `GET /api/v1/today` (giorno, sessione prevista, settimana programma), `programs`, `sessions`, `set-logs`, `exercises/{id}/history` |
| M3 | `body-measurements`, `stats/weekly` |
| M4 | `meal-plan`, `meal-templates`, `foods` |
| M5 | `shopping-lists`, `shopping-items`, `inventory` |
| M8 | `assistant/suggestions` (solo proposte; applicazione esplicita) |

## API v1 implementate (M2, 2026-11-09)

Tutte richiedono login; le scritture verificano `Origin`. Errori di validazione: 422 `{detail, errors:[{field, error}]}`.

| Metodo | Path | Note |
|---|---|---|
| GET | `/api/v1/today` | `{date, weekday, routine, program_week, program_weeks, program_over, paused, active_session, done_today[]}` (fuso Europe/Rome; `routine` dal calendario `schedule` o, con `rotation`, quella dopo l'ultima seduta conclusa; `program_weeks` = `programWeeks` o 8; `program_over` = programma finito; `paused` = programma in pausa: settimana ferma al giorno della pausa e nessuna giornata proposta; D-053–D-056) |
| PUT | `/api/v1/program-week` | `{week}` → sposta `profile.startDate` (lunedì) e incrementa la versione del blob |
| GET | `/api/v1/workout-sessions?routine=&status=&limit=&offset=` | sedute non eliminate, più recenti prima, con `sets[]`; `offset` (1.27.16) salta le prime N, per scaricare lo storico completo a pagine |
| GET | `/api/v1/workout-sessions/{id}` | 404 se assente/eliminata |
| POST | `/api/v1/workout-sessions` | `{id, routine, week, date, plan?, status?}` (`plan` = fotografia del programma all'avvio, 1.25.3, D-061; restituita con la seduta e nel backup, `null` se assente); idempotente (stesso id → stessa seduta); `status` `in_progress` (predefinito, `started_at` dal server) o `skipped` (giornata non fatta, senza `started_at`, 1.25.7, D-065) |
| PATCH | `/api/v1/workout-sessions/{id}` | campi parziali: `status, routine, week, date, ended_at, duration_min, cardio_min, notes`; `status=done` calcola `ended_at`/durata se mancanti |
| DELETE | `/api/v1/workout-sessions/{id}` | eliminazione logica (`deleted_at`) |
| PUT | `/api/v1/workout-sessions/{id}/sets/{exercise_id}/{set_index}` | `{kg, reps, rir, completed}`; upsert sulla chiave naturale |
| DELETE | `/api/v1/workout-sessions/{id}/sets/{exercise_id}/{set_index}` | rimuove la serie |
| POST | `/api/v1/restore` | backup `fitweek-backup-v1`…`v4`; sostituisce stato e sedute dopo un backup SQLite `pre-restore-*`; per gli altri domini vedi "API 1.10.5" |

`GET /api/backup` ora produce `fitweek-backup-v2`: `{format, version, data, workout_sessions[]}`.

## API v1 giornata (M4, 2026-11-09)

| Metodo | Path | Note |
|---|---|---|
| GET | `/api/v1/meal-templates` | pasti abituali attivi |
| PUT/DELETE | `/api/v1/meal-templates/{id}` | upsert `{slot, name, kcal?, protein_g?, nutrition_source?, nutrition_note, position}`; senza fonte ma con kcal → `estimate` |
| GET | `/api/v1/meal-logs?from=&to=` | diario |
| PUT/DELETE | `/api/v1/meal-logs/{id}` | upsert `{date, slot, status eaten\|skipped, description, template_id?, kcal?, protein_g?, nutrition_source?, note}`; con `template_id` e senza kcal eredita i valori del pasto abituale |
| GET | `/api/v1/reminders` | tutti |
| PUT/DELETE | `/api/v1/reminders/{id}` | `{weekday 0-6, time HH:MM, kind, slot?, title, action, enabled}`; `log_meal` richiede `slot` |
| PUT | `/api/v1/reminders/{id}/ack` | `{date, status done\|dismissed\|snoozed, snooze_minutes?}` |
| GET | `/api/v1/agenda?date=` | promemoria del giorno con `state` (done/skipped/snoozed/pending), `due`, `due_at`, `detail` |
| GET | `/api/v1/weekly-summary?week_start=` | giorni + totali teorici (vedi `app/daily.py`) |

Slot pasto: `lunch, snack, pre_workout, dinner, other`. Backup: `fitweek-backup-v3` aggiunge `meal_templates`, `meal_logs`, `reminders`; il ripristino di v1/v2 non tocca queste tabelle.

## App Android (M6)

| Metodo | Path | Note |
|---|---|---|
| GET | `/api/v1/app/android` | `{available, version, version_code, size, sha256, built_at, server_url, app_id}` |
| GET | `/api/v1/app/android/download` | APK (`application/vnd.android.package-archive`), 404 se non compilato |

## API 1.8 (2026-11-10)

Tutte sotto `/api/v1`, con autenticazione; le scritture hanno il controllo `Origin`.

| Metodo | Path | Descrizione |
|---|---|---|
| GET | `/sleep?from=&to=` | Notti registrate (default: ultimi 60 giorni) → `{items: [{date, bed_time, wake_time, duration_min, source, note}], summary: {nights, duration_avg_min, bedtime_avg}}`. `date` è il giorno del risveglio. |
| PUT | `/sleep/{date}` | `{bed_time "HH:MM", wake_time "HH:MM", source?: manual\|health_connect, note?}` → upsert. |
| DELETE | `/sleep/{date}` | Eliminazione logica. |
| GET | `/exercise-notes` | `{items: [{exercise_id, note, updated_at}]}` (solo note non vuote). |
| PUT | `/exercise-notes/{exercise_id}` | `{note}`; nota vuota = rimossa dall'elenco. |
| GET | `/grocery-spend?limit=` | Spesa reale per settimana, più recenti prima → `{items: [{week_start, amount, note}]}`. |
| PUT | `/grocery-spend/{date}` | `{amount, note?}`; qualsiasi giorno viene riportato al lunedì della sua settimana. |
| DELETE | `/grocery-spend/{week_start}` | Rimuove il totale di quella settimana. |
| GET | `/food-search?q=` | Ricerca prodotti su Open Food Facts (D-018) → `{enabled, source, items: [{code, name, brand, kcal_100g, protein_100g, serving_g}]}`. 3–60 caratteri; cache in memoria; 429 oltre 10 ricerche al minuto; 502 se il servizio non risponde; `enabled: false` con `FOOD_SEARCH=off`. |

Modifiche a endpoint esistenti:
- `GET /weekly-summary`: `days[].sleep` (notte con risveglio in quel giorno o `null`), `totals.sleep`, `targets: {protein_g, kcal}` (riferimenti scelti dall'utente nel profilo, `null` se assenti).
- `PUT /workout-sessions/{id}/sets/...`: `rir` (0–4, dove 4 = "4 o più") ora è usato dall'interfaccia; va rimandato a ogni modifica della serie, altrimenti viene azzerato.
- `GET /api/backup` → `fitweek-backup-v4` (aggiunge `sleep_logs`, `exercise_notes`, `grocery_spend`); il ripristino accetta v1–v4 e non tocca le tabelle assenti dal file.
- Blob (`/api/state`): `profile.proteinTarget`, `profile.kcalTarget` (facoltativi), `groceries[].recurring`.
- `nutrition_source` ammette anche `off` (valore da Open Food Facts).

## API 1.9 (2026-11-10) — app autonoma

- `POST /api/login` accetta `client: "web" | "app"` (predefinito `web`). Con `app` risponde `{ok, token, max_age_s}` senza cookie; con `web` imposta il cookie e non restituisce mai il token.
- Tutte le rotte autenticate accettano il token sia dal cookie sia da `Authorization: Bearer <token>`; `POST /api/logout` revoca la sessione in entrambi i casi.
- CORS: solo per le origini in `APP_ORIGINS` (predefinite `http://localhost`, `https://localhost`, `capacitor://localhost`), senza credenziali, intestazioni `Authorization` e `Content-Type`. Le stesse origini sono ammesse dal controllo `Origin` delle scritture.
- `GET /api/v1/app/android` aggiunge `next` (metadati dell'APK di prova o `null`); `GET /api/v1/app/android/download?channel=stable|next`.

## API 1.21 (2026-11-23) — promemoria eliminati con il segno (D-046)

- `DELETE /api/v1/reminders/{id}`: legge `X-Edited-At`; se il promemoria è stato modificato dopo, risponde `{ok, stale: true}` e resta. Altrimenti lo elimina e lascia un segno (`reminder_tombstones`) con l'orario.
- `PUT /api/v1/reminders/{id}`: una modifica più vecchia del segno di eliminazione risponde `{ok, stale: true}` e non ricrea il promemoria; una più nuova lo ricrea e toglie il segno. Chiude il limite di D-036 (e la frase "`DELETE /reminders/{id}` … senza questo controllo" della sezione 1.12).
- Ripristino con il dominio `reminders`: i segni di eliminazione vengono azzerati.

## API 1.17 (2026-11-23) — curva del battito della seduta (D-042)

- `PUT /api/v1/workout-heart/{session_id}`: campo facoltativo `curve` = `[[secondi dall'inizio 0–21600, media, massimo], …]` (al più 1000 punti, battito 30–240, media ≤ massimo; altrimenti 422). Senza `curve` (o `null`) la curva salvata si cancella.
- `GET /api/v1/workout-sessions[/{id}]`: `heart.curve` (lista o `null`). Stesso campo nel backup dentro `workout_sessions[].heart` (v5 invariato).

## API 1.15 (2026-11-23) — avvisi in tempo reale, HRV, SpO2, pesate dalla bilancia (D-041)

| Metodo | Path | Descrizione |
|---|---|---|
| GET | `/api/v1/events` | Flusso `text/event-stream` (sessione richiesta, cookie o `Bearer`). Dopo ogni scrittura riuscita (POST/PUT/PATCH/DELETE con stato < 400): `event: change` con `data: {"domain", "by"}`. `domain` = `state` (`/api/state`), `restore`, oppure il primo segmento dopo `/api/v1/` (es. `workout-sessions`, `meal-logs`, `sleep`); accessi, uscite e dispositivi collegati non generano avvisi. `by` = intestazione `X-Client-Id` di chi ha scritto (`[A-Za-z0-9_-]{1,64}`, altrimenti `null`). Commento `: ping` ogni 20 s; il flusso si chiude se la sessione non è più valida. Oltre 20 flussi aperti → 429. Nessun dato nel flusso: si rilegge con le API del dominio. |

Modifiche a endpoint esistenti:
- Tutte le scritture accettano `X-Client-Id` (aggiunta anche alle intestazioni CORS ammesse).
- `GET/PUT /api/v1/health-days`: campi `hrv_ms` (1–500, media del giorno) e `spo2` (50–100 %, media del giorno), `null` = non registrato. Stessi campi in `/sync/snapshot` e nel dominio `health_days` del backup (v5 invariato: i file senza i campi nuovi restano validi).
- Stato a blob, `weights[]`: campo `source` (`manual` predefinito, `health_connect` = dalla bilancia).

## API 1.14 (2026-11-17) — dati dall'orologio (Health Connect, D-040)

I valori li legge l'app Android da Health Connect e li invia dalla coda offline, con `X-Edited-At`; il server non legge mai l'orologio.

| Metodo | Path | Descrizione |
|---|---|---|
| GET | `/api/v1/health-days?from=&to=` | Passi e battito a riposo per giorno (default: ultimi 60 giorni) → `{items: [{date, steps, resting_hr}]}`; `null` = l'orologio non l'ha registrato. |
| PUT | `/api/v1/health-days/{date}` | `{steps?: 0–200000, resting_hr?: 25–220}` → upsert; scrittura più vecchia del dato salvato → `{ok, stale: true}`. |
| PUT | `/api/v1/workout-heart/{session_id}` | `{avg_bpm: 30–230, max_bpm: 30–240, samples ≥ 1}` (media ≤ massimo) → upsert. 404 se la seduta non esiste; su una seduta eliminata `{ok, kept: true}` senza applicare. |

Modifiche a endpoint esistenti:
- `PUT /api/v1/sleep/{date}`: campi facoltativi `deep_min`, `light_min`, `rem_min`, `awake_min` (0–1440, `null` = fase non registrata). Con `source: health_connect` la scrittura **non si applica** se la notte è stata scritta a mano o eliminata: risposta `{ok, kept: true}`. `GET /sleep` restituisce anche i quattro campi.
- `GET /api/v1/workout-sessions[/{id}]`: ogni seduta ha `heart: {avg_bpm, max_bpm, samples}` o `null`.
- `GET /api/v1/sync/snapshot`: aggiunge `health_days`, `sleep_owned` (giorni delle notti scritte o eliminate dall'utente, che l'importazione non tocca) e i minuti per fase in `sleep_logs`.
- `GET /api/backup` → `fitweek-backup-v5`: aggiunge il dominio facoltativo `health_days`; il battito di ogni seduta viaggia dentro la seduta (`workout_sessions[].heart`). Il ripristino accetta v1–v5.

## API 1.13 (2026-11-16) — scheda modificabile e tipo di serie

- `GET /api/v1/program/original` → `{routines: {A: [...], B: [...], C: [...]}}`: la scheda verificata sul PDF, in sola lettura (per mostrare le differenze e ripristinare).
- `PUT /api/v1/workout-sessions/{id}/sets/{esercizio}/{n}`: campo `kind` = `normal` (predefinito) | `warmup` | `drop` | `failure`. Come `rir`, va rimandato a ogni modifica della serie. Le sedute restituite e il backup lo riportano per ogni serie; il ripristino di un backup senza `kind` mette `normal`.
- Blob (`/api/state`): `routines[giorno][]` accetta `rest` (15–600 secondi, facoltativo) e `muscle` (testo); `name` non può essere vuoto. Nuovo elenco `exerciseArchive` (esercizi non più in una giornata, stessa forma).
- Schema 10: `set_logs.kind`.

## API 1.12 (2026-11-16) — copia per l'app, codice a barre, proteine

| Metodo | Path | Descrizione |
|---|---|---|
| GET | `/api/v1/sync/snapshot?days=60` | Copia dei domini giornalieri in una sola lettura coerente → `{as_of, since, meal_logs, meal_templates, foods, reminders, reminder_acks, sleep_logs, exercise_notes, grocery_spend}`. Solo righe non eliminate; diario, sonno e conferme limitati agli ultimi `days` giorni (7–400); il resto completo. Stato a blob e sedute restano su `/api/state` e `/api/v1/workout-sessions`. |
| GET | `/api/v1/food-barcode/{codice}` | Prodotto di Open Food Facts dal codice a barre (8–14 cifre, altrimenti 422) → `{enabled, source, item}` con `item` come una voce di `/food-search` oppure `null` (codice sconosciuto, o prodotto senza nome o calorie). Stessa memoria, stesso limite (429) e stesso 502 di `/food-search`. |

Modifiche a endpoint esistenti:
- `GET /api/v1/agenda`: ogni voce ha `meal_id` (il pasto che ha chiuso o saltato il promemoria, altrimenti `null`).
- `PUT`/`DELETE` di `/meal-templates/{id}` e `/foods/{id}`, `PUT /reminders/{id}`, `PUT /grocery-spend/{data}`: leggono `X-Edited-At` come le altre scritture; una modifica più vecchia del dato salvato risponde `{ok: true, stale: true}` e non viene applicata. `DELETE /reminders/{id}` e `DELETE /grocery-spend/{settimana}` restano eliminazioni definitive senza questo controllo.
- Blob (`/api/state`): `profile.proteinPowder` = `null` oppure `{name, scoopG?, proteinG?, kcal?, source: "label"|"off"}` (valori per misurino).

## API 1.39.0 (2026-12-19) — pesate in tabella (D-116)

| Metodo | Path | Descrizione |
|---|---|---|
| GET | `/api/v1/weights` | `{items: [{date, weight, waist, note, source}]}`, tutte le non eliminate, dalla più vecchia |
| PUT | `/api/v1/weights/{date}` | body `{weight, waist?, note?, source?}` (`manual` \| `health_connect`); sostituisce la pesata del giorno. `source = health_connect` in un giorno che ha (o ha avuto) una pesata → `{ok, kept: true}`, non applicata; modifica più vecchia del dato salvato → `{ok, stale: true}` |
| DELETE | `/api/v1/weights/{date}` | segno di eliminazione (la bilancia non riscrive quel giorno) |

- `agenda` (pesata fatta) e `weekly-summary` (`weight_avg`, `weigh_ins`) leggono la tabella; `sync/snapshot` porta `weight_logs` (tutte) e `weight_deleted` (giorni eliminati).
- `PUT /api/state`: `weights` del blob è congelato; ciò che un'app fino alla 1.38 vi cambia passa nella tabella.
- Backup `fitweek-backup-v6` con il dominio `weight_logs`; un file fino al v5 porta le pesate in `data.weights`, che il ripristino converte e sostituisce (`replaced` contiene `weight_logs`).

## API 1.30.1 (2026-12-10) — unione e sedute aperte (D-106)
- `POST /api/v1/sync/import`: `merge: true` (server con dati) ed `extra_programs` (programmi salvati da aggiungere). Risposta in più: `merged`, `conflicts: [{id, copy}]`, `programs_not_added`. Senza `merge` un server con dati risponde ancora 409.
- `POST /api/v1/sync/import/{id}/catch-up`: per una seduta in conflitto la versione del telefono resta come copia (`source = "conflict"`).
- `GET /api/v1/today`: `other_open` = le altre sedute aperte (complete, fino a 5).
- `PUT /api/v1/workout-sessions/{id}/layout`: voce `owner` (id del dispositivo, `^[A-Za-z0-9_-]{1,64}$`).

## API 1.30.0 (2026-12-10) — server facoltativo (D-105)
Migrazione 18: `server_meta` (`server_id`, `generation`), `sync_imports` (`import_id`, `finished_at`, `sessions`, `state_version`).
- `GET /api/v1/sync/info` → `{server_id, generation, protocol, schema, app_version, empty, contains: [...]}`.
- `POST /api/v1/sync/import` `{import_id, backup}` (backup v5 come `/api/v1/restore`) → `{ok, already, sessions, version, server_id, generation}`; 409 se il server non è vuoto (controllo dentro la transazione), 422 se il file viola le chiavi del DB (nulla cambia). Stesso `import_id` = stesso esito, nessuna scrittura.
- `POST /api/v1/sync/import/{import_id}/catch-up` `{sessions, deleted, base_revs, state?, state_base?}` → `{ok, applied, conflicts, state: unchanged|applied|conflict}`; 404 per un'importazione sconosciuta.
- `POST /api/v1/restore`: in più incrementa `generation`.

## API 1.29.1 (2026-12-10) — scelte della seduta nella seduta (D-102)

- Le sedute hanno `layout` (`{v, at}`: valori e orario di ogni voce) e `rev` (sale a ogni modifica della seduta, delle sue serie o delle scelte).
- `PUT /api/v1/workout-sessions/{id}/layout` `{changes: {voce: valore|null}}` (1–100 voci; `X-Edited-At` come le altre scritture della coda). Voci: `order` (lista di id, ≤ 80), `closed.<id>`/`later.<id>`/`skipped.<id>`/`added.<id>` (`true`), `swapped.<id>`/`replaced.<id>` (id), `extra.<id>` (intero −20…20); `null` toglie la voce. Ogni voce si applica solo se la modifica è più recente dell'ultima per quella voce. Risposta `{ok, rev, stale: [voci non applicate]}`; 404 seduta inesistente; 422 voce non valida.
- Backup: `workout_sessions[].layout` e `rev` (facoltativi in lettura).

## API 1.29.0 (2026-12-10) — tempi e identità delle serie (D-101)

- `PUT /api/v1/workout-sessions/{id}/sets/{esercizio}/{n}`: campi facoltativi `set_id` (id stabile, `[A-Za-z0-9_.-]{1,80}`; usato solo alla creazione, poi resta), `logged_at` (quando la serie è stata segnata; la coda lo manda sempre perché tiene solo l'ultima modifica), `performed_at` + `time_basis` (`logged` predefinito, `declared`, `estimated`, `unknown`), `note` (1.34.0, D-112: nota della serie fino a 200 caratteri; assente = resta quella salvata, `""` = tolta). Risposta `{ok: true, set_id, rev}` (oppure `{ok: true, stale: true}` come prima). `logged_at` non cambia con una correzione: senza il campo resta quello salvato; cambia solo per una serie tolta dalle completate e segnata di nuovo.
- Le serie restituite (sedute, backup) hanno in più `set_id`, `performed_at`, `time_basis`, `updated_at`, `rev` e, dalla 1.34.0, `note`. Lo scarto delle scritture più vecchie (`X-Edited-At`) confronta `updated_at` della serie.
- Schema 17: colonne nuove di `set_logs` e `workout_sessions.layout`/`rev`.

## API 1.25.9 (2026-12-09) — diario dell'app (D-067)

| Metodo | Percorso | Corpo / risposta |
|---|---|---|
| POST | `/api/v1/client-logs` | `{client_id, app_version, platform: "web"\|"app"\|"shell", entries: [{at, level: "info"\|"warn"\|"error", source ≤ 40, message ≤ 500, detail ≤ 4000, count ≥ 1}]}` (1–200 voci) → `{stored}` |
| GET | `/api/v1/client-logs?limit=200&level=` | `{items: [...]}` dalla più recente, con `id` e `received_at` |

Con sessione; nessun avviso in tempo reale; fuori dal backup. Il server tiene 30 giorni e al massimo 20.000 voci.

Dalla 1.40.0 (D-117): `level` anche `"debug"` (tocchi e console, filtro `?level=debug`), lotti da 1 a 500 voci, al massimo 100.000 voci sul server. Nessun cambio di schema del DB.

## API 1.23.3 (2026-12-08) — alimentazione dismessa (D-051)

| Metodo | Percorso | Dalla 1.23.3 |
|---|---|---|
| PUT, DELETE | `/api/v1/meal-logs/{id}`, `/api/v1/meal-templates/{id}`, `/api/v1/foods/{id}`, `/api/v1/grocery-spend/{settimana}` | **410** `{"detail": "Pasti e spesa non fanno più parte di FitWeek…"}`, nessuna modifica |
| GET | `/api/v1/food-search`, `/api/v1/food-barcode/{codice}` | **410**; nessuna chiamata a Open Food Facts (`app/foodsearch.py` e `FOOD_SEARCH` tolti) |
| PUT | `/api/state` | **410** se cambia `meals`, `groceries`, `inventory` o `profile.budget/proteinTarget/kcalTarget/proteinPowder` (confronto dopo la validazione di entrambi i lati); invariati → come prima |
| GET | `/api/v1/meal-logs`, `/meal-templates`, `/foods`, `/takeaway`, `/grocery-spend`, agenda, riepilogo, `/sync/snapshot` | invariati: l'app 1.22 li chiede tutti all'avvio |

Il backup continua a contenere i domini alimentari e il ripristino li recupera. Un client vecchio con pasti in coda li vede tra le "Modifiche non inviate" (4xx definitivo), non li perde in silenzio.

## API 1.10.5 (2026-11-13) — contratto del ripristino da backup JSON (FW-ARCH-001)

`POST /api/v1/restore` non cambia comportamento: lo dichiara. La risposta ora contiene anche `replaced` e `kept` (chiavi dei domini), e l'app mostra lo stesso elenco **prima** della conferma (`static/js/backup.js`).

Regola: conta la **presenza del campo** nel file, non l'etichetta `format`. Campo presente, anche se elenco vuoto → il dominio viene sostituito (svuotato, se vuoto). Campo assente o `null` → il dominio resta com'è.

| Dominio (chiave) | Tabelle | v1 | v2 | v3 | v4 | v5 |
|---|---|---|---|---|---|---|
| `state` | `app_state` (profilo, scheda, piano pasti, lista spesa, dispensa, pesate) | sostituito | sostituito | sostituito | sostituito | sostituito |
| `workouts` | `workout_sessions`, `set_logs`, `workout_heart` (1.14) | sostituito (convertito da `data.workouts`) | sostituito | sostituito | sostituito | sostituito |
| `meal_templates`, `meal_logs`, `reminders`, `foods` | omonime | resta | resta | sostituito | sostituito | sostituito |
| `sleep_logs`, `exercise_notes`, `grocery_spend` | omonime | resta | resta | resta | sostituito | sostituito |
| `health_days` (1.14) | omonima | resta | resta | resta | resta | sostituito |

La colonna indica i file prodotti da quella versione dell'app; un file modificato a mano segue la regola della presenza del campo.

Dati che il backup JSON **non contiene** e cosa ne fa il ripristino:

| Dato | Effetto del ripristino |
|---|---|
| `set_tombstones` (segni di eliminazione delle serie) | azzerati sempre, insieme alle sedute |
| `reminder_acks` (fatto / non oggi / posticipa) | azzerati se `reminders` viene sostituito, altrimenti restano |
| voci eliminate (sedute, pasti, alimenti, sonno con `deleted_at`) | non sono nel file; spariscono dai domini sostituiti |
| `sessions` (accessi dei dispositivi) | mai toccati |
| orari tecnici (`updated_at`, `created_at` di pasti abituali, alimenti, promemoria, sonno, note, spese) | riscritti con l'ora del ripristino |

Prima di ogni ripristino il server salva l'intero database in `/data/backups/pre-restore-*.sqlite`; tutte le sostituzioni avvengono in una sola transazione. Un file che viola una chiave del database (es. due notti di sonno nella stessa data) viene rifiutato con **422** e la transazione annulla tutto: nessun dominio cambia (1.10.6). Per riavere esattamente lo stato di un momento passato serve il backup SQLite (`scripts/restore.sh`), non il JSON. Test: `tests/test_restore_matrix.py`, `tests/js/backup.test.mjs`, e2e `ux`.

## API 1.10.4 (2026-11-13) — orari delle modifiche al millisecondo (FW-REV-009)

- `X-Edited-At` è conservato e confrontato **al millisecondo** (prima veniva troncato al secondo: due modifiche fatte nello stesso secondo e arrivate in ordine inverso risultavano contemporanee e vinceva la più vecchia, anche sopra un'eliminazione). Vale per tutte le rotte che accettano l'intestazione.
- A parità esatta di orario (stesso millisecondo) vale l'ultima arrivata.
- I campi che riportano l'orario della modifica (`logged_at` delle serie, `updated_at`/`deleted_at` di pasti, sonno e note) ora hanno i millisecondi, es. `2026-11-13T12:49:10.900+01:00`. I valori già salvati al secondo restano validi e confrontabili: nessuna migrazione.
- Nessuna rotta nuova, nessun cambio di schema (resta 9).

## API 1.10.3 (2026-11-13) — serie eliminate ed esportazione coerente

Nessun contratto cambia; cambiano due comportamenti (finding FW-REV-002 e FW-REV-004).

- `DELETE /api/v1/workout-sessions/{id}/sets/{exercise}/{n}` ricorda l'orario dell'eliminazione (`X-Edited-At`, o adesso) nella tabella `set_tombstones`, anche se la serie non era ancora arrivata al server. Un `PUT` sulla stessa posizione con `X-Edited-At` **precedente** all'eliminazione non ricrea la serie e risponde `200 {"ok": true, "stale": true}`; un `PUT` più recente la ricrea normalmente. Un'eliminazione più vecchia della serie salvata resta `stale` come prima. Per una seduta inesistente il `DELETE` risponde `{"ok": true}` senza scrivere nulla.
- Limiti: gli orari sono quelli dichiarati dal dispositivo, al millisecondo dalla 1.10.4 (prima al secondo) (come per `X-Edited-At`); il ripristino di un backup azzera i segni di eliminazione insieme alle sedute.
- `GET /api/backup`: tutte le tabelle sono lette nella stessa transazione di lettura, quindi il file descrive un solo istante anche se intanto un altro dispositivo scrive. Formato invariato (`fitweek-backup-v4`); i segni di eliminazione non fanno parte del file.

## API 1.10.1 (2026-11-12) — orario della modifica

Le scritture che passano dalla coda offline dichiarano quando sono state fatte con l'intestazione `X-Edited-At` (ISO 8601, es. `2026-11-12T17:05:00.000Z`). Vale per `PUT`/`DELETE` di `/api/v1/workout-sessions/{id}/sets/{exercise}/{n}`, `/api/v1/meal-logs/{id}`, `/api/v1/sleep/{giorno}` e per `PUT /api/v1/exercise-notes/{exercise}`, `/api/v1/health-days/{giorno}` e `/api/v1/workout-heart/{seduta}` (1.14).

- Se il dato salvato è stato modificato **dopo** quell'orario, la scrittura non viene applicata e la risposta è `200 {"ok": true, "stale": true}` (non è un errore: il client non deve ritentare).
- Altrimenti la scrittura è applicata e l'orario salvato (`logged_at` per le serie, `updated_at` per gli altri) è quello dichiarato, mai nel futuro.
- Senza intestazione, o con un valore non valido, vale l'orario del server (comportamento precedente).
- CORS: l'intestazione è ammessa per le origini dell'app autonoma (`APP_ORIGINS`).
- Non coperti: `PATCH`/`DELETE` delle sedute, promemoria, pasti abituali, catalogo, spesa settimanale (scritture fatte solo in linea).

## API 1.10.2 (2026-11-12) — sessioni, rinnovo scorrevole e quantità con unità

- `GET /api/v1/sessions`: restituisce l'elenco dei dispositivi attivi `{"items": [{"id", "created_at", "last_seen_at", "user_agent", "current"}]}` ordinato per `last_seen_at` decrescente.
- `DELETE /api/v1/sessions/{id}` (con controllo `Origin`): revoca il singolo dispositivo indicato (`404` se inesistente); se coincide con la sessione corrente rimuove anche il cookie.
- **Rinnovo scorrevole**: ogni richiesta autenticata aggiorna `last_seen_at` sul server (la scadenza di `SESSION_MAX_AGE_S` scorre in avanti a ogni uso); quando la firma del token ha più di 24 ore il server emette un nuovo token nell'intestazione `X-Renewed-Token` (esposta via CORS per l'app autonoma) o aggiorna il cookie `fitweek_session`.
- Blob (`/api/state`):
  - `groceries[]` e `inventory[]` accettano `amount` (numero ≥ 0, facoltativo) e `unit` (`g`, `kg`, `ml`, `l`, `pz`, `conf`, o stringa vuota), oltre a `qty` testuale; `groceries[].price` può essere `null` o `0` quando non inserito dall'utente.
  - `meals[Giorno].items` contiene gli ingredienti strutturati del piano `[{name, amount, unit, category, slot}]` usati da `Genera dal piano` (`fabbisogno − dispensa`, escludendo i secondi delle cene lun–ven).
