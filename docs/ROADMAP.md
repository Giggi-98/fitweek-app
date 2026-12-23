# Roadmap

## Piano di evoluzione (dal 2026-12-07, D-048)

Backlog centrale: `docs/EVOLUTION_PLAN.md`. Qui solo lo stato per fase e per incremento. Stati: **implementato**,
**verificato automaticamente**, **provato sul dispositivo**, **rilasciato** (piano §11.4); ⬜ da fare · 🔄 in corso · ✅ fatto.

| Fase | Risultato | Stato |
|---|---|---|
| F0 | Contesto, ritiro del processo con i reviewer, mappa dati, prova di storage | ✅ prova dello storage passata sul telefono (Android 17), scelta `@capacitor-community/sqlite` (D-096) |
| F1 | Solo allenamento: pasti/spesa fuori, onboarding generico, dati legacy protetti | ✅ incrementi 1–6 (1.23.0–1.23.5), rilasciati |
| F2 | Archivio locale completo, primo avvio senza server, backup/restore, migrazione | 🔄 incremento 2 (1.28.0): "Usa senza server", il server dentro il telefono con i dati in SQLite, backup su file e ripristino (D-100); 1 (1.27.16): storico completo delle sedute (D-097). Manca la prova sul telefono |
| F3 | Programmi generici, revisioni, calendario/rotazione | ✅ incrementi 1–17 (1.24.0–1.27.9): giorni della palestra, rotazione libera, durata, pausa e fine del programma; installazione nuova senza la scheda dell'autore, nomi delle giornate, più programmi, fotografia del programma nelle sedute, storico collegato tra esercizi; 11 (1.25.5): lo stesso esercizio due volte nella giornata; 12 (1.25.6): versioni del programma; 13 (1.25.7): giornate non fatte da recuperare o saltare; 14 (1.27.3): duplicare una giornata; 15 (1.27.6): ordine delle giornate; 16 (1.27.7): bozza dell'editor; 17 (1.27.9): copia di una settimana |
| F4 | Import/export programmi (`fitweek.program`), kit per la chat | ✅ incrementi 1–5 (1.26.0–1.27.15): formato v1 e v2 (superserie), kit per la chat, importatore con anteprima, export, aggiornamento del programma in uso con le differenze, punti da verificare collegati all'esercizio, testo da correggere prima di salvare (D-095) |
| F5 | Allenamento potenziato | ✅ incrementi 1–10 (1.26.3–1.26.13): duplicare un programma, storico in CSV, allenamento libero, passo del peso per esercizio, confronto tra periodi, istruzioni del programma per esercizio, precedente del movimento o della stessa giornata, obiettivo della serie spiegato e disattivabile, allenamento libero salvato come giornata, superserie, vibrazione e schermo acceso come preferenze, calendario delle sedute (1.27.2); poi kg di un manubrio e ripetizioni per lato (1.27.11), regola dell'obiettivo per esercizio (1.27.13), kg/lb (1.27.14): tutti i punti del piano §7 (prova sul telefono: no) |
| F6 | Server facoltativo e sincronizzazione | ⬜ |
| F7 | Preparazione alla distribuzione | 🔄 incrementi 1–2 (1.27.0–1.27.1): installazione generica, privacy, recupero dei dati, diagnostica da copiare, primi passi, informazioni e licenze nell'app |
| F8 | Progetto e implementazione grafica | 🔄 incarico 02: Adnixus confermata dall'autore e rilasciata con la 1.31.0 il 2026-12-11 (server e APK `next`): tre destinazioni, seduta a sé, primo avvio, Impostazioni e Progressi rifatti (D-108); dalla 1.33.0 (2026-12-18) tutte le pagine e le finestre nello stile nuovo, Giornata dentro Allenamento (D-110); e2e rimandati alla rifinitura |

### Incrementi

| Data | Incremento | Stato | Verifiche eseguite |
|---|---|---|---|
| 2026-12-07 | F0: inventario e mappa dati (`docs/F0_CONTEXT.md`), D-048, fixture di migrazione (`tests/legacy_fixture.py`), APK di prova dello storage | implementato; prova sul telefono da fare | pytest della fixture (2/2); build dell'APK di prova con e senza plugin |
| 2026-12-07 | F1.1 (1.23.0): pasti, spesa, shaker, codice a barre e promemoria alimentari fuori dal frontend; dati e API conservati (D-049) | implementato, verificato automaticamente; APK non ricompilato, non in produzione | `scripts/check.sh` (pytest 143, JS 139); `scripts/e2e.sh` 13 file tutti passati; schermate di Oggi e Impostazioni a 390 e 1280 px |
| 2026-12-08 | F1.2 (1.23.1): build Android senza plugin `BarcodeScan` (e `play-services-code-scanner`) e senza la scorciatoia "Pasto"; `APK_OUT` per compilare senza pubblicare | implementato, verificato automaticamente (build); non provato sul telefono, `mobile/dist` invariato | build `next` firmata in una cartella temporanea: riuscita, 5.083.026 byte (1.22: 5.428.566); nessuna classe `BarcodeScan`/code scanner nel dex; `shortcuts.xml` con solo `training` e `weight`; `scripts/check.sh` (pytest 143, JS 139) dopo aver corretto `test_edit_time`, che falliva tra le 00:00 e le 01:00 confrontando come testo una data UTC con una locale (fallisce prima della correzione, passa dopo) |
| 2026-12-08 | F1.3 (1.23.2): installazione nuova senza i dati dell'autore: profilo vuoto (età, altezza, peso iniziale, budget facoltativi), nessun piano pasti, spesa, promemoria, pasto abituale o catalogo; chi aggiorna un DB esistente riceve le stesse righe di prima (D-050) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 146, JS 139): 2 test nuovi falliscono sul codice precedente e passano dopo, il terzo (aggiornamento invariato) passa prima e dopo; `scripts/e2e.sh` 13 file: `daily` (contava più di 30 promemoria seminati) e `native` (si aspettava le notifiche dei promemoria predefiniti) corretti per creare i propri dati e rilanciati da soli, passati; `ux` scaduto al primo caricamento nel giro completo, passato rilanciato da solo (24/24); gli altri 10 passati; schermata di Impostazioni con il profilo vuoto a 390 px |
| 2026-12-08 | F1.4 (1.23.3): server senza scritture alimentari (410 chiaro, anche sul blob se cambia una parte alimentare), ricerca Open Food Facts tolta (nessun servizio esterno), letture conservate per l'app 1.22 installata (D-051) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 136, JS 138; nuovi `tests/test_legacy.py`); `scripts/e2e.sh` 13 file: 11 passati nel giro completo, `localfirst` e `v18` corretti (confronto sul diario non più letto dal telefono; dati legacy caricati con un ripristino) e passati rilanciati da soli (15/15, 14/14) |
| 2026-12-08 | F1.5 (1.23.4): "Cosa segui" in Impostazioni: peso, sonno e orologio facoltativi (un'installazione nuova segue solo l'allenamento, quelle esistenti restano com'erano), nessun dato cancellato (D-052) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 138, JS 139); `scripts/e2e.sh` 13 file: 12 passati nel giro completo (262 PASS), `ux` corretto (selettori del nuovo controllo) e passato 3 volte su 4 rilanciato da solo (25/25; un lancio in timeout in attesa della vista, già visto come instabilità) |
| 2026-12-08 | F1.6 (1.23.5): la schermata di accesso dell'app non propone più l'indirizzo LAN dell'istanza dell'autore (esempio generico); un test impedisce di reintrodurlo nel frontend (piano §3.3). `scripts/build-apk.sh` lo tiene come predefinito di sviluppo | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 139: il test nuovo fallisce prima e passa dopo; JS 139); e2e `standalone` (18 PASS) |
| 2026-12-08 | F3.1 (1.24.0): giorni della palestra scelti dall'utente in Impostazioni (`schedule` nel blob; assente = lun A, mer B, ven C), usati da server e telefono (D-053) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 140, JS 141); `scripts/e2e.sh` 13 file tutti passati (265 PASS, nuovo controllo in `ux`); `screens` rilanciato da solo dopo un ritocco a Progressi, passato |
| 2026-12-08 | F3.2 (1.24.1): rotazione libera: ogni giorno la giornata dopo l'ultima fatta, sul server e senza rete; costanza per settimana in rotazione (D-054) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 142, JS 142); `scripts/e2e.sh` 13 file: 12 passati nel giro completo (260 PASS); `ux` scaduto in attesa dell'avviso del ripristino (passo precedente alle novità), passato rilanciato da solo 2 volte su 2 (nuovo controllo della rotazione incluso) |
| 2026-12-08 | F3.3 (1.24.2): durata del programma scelta dall'utente (1–52 settimane) e fine del programma dichiarata in Palestra (D-055) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 144, JS 143); `scripts/e2e.sh` 13 file: 12 passati nel giro completo (266 PASS), `ux` fallito solo sul nuovo controllo (contava le settimane prima che Palestra fosse disegnata), corretto e passato da solo 2 volte su 2. Il blocco sull'avviso del ripristino visto in 2 giri completi precedenti non si è ripresentato: il passo ora riporta cosa c'è a schermo invece di scadere muto |
| 2026-12-08 | Rilascio del server 1.24.2 (F1.1–F3.3) sull'istanza in uso, lanciato dall'utente con `scripts/deploy.sh`; APK non ricompilato (sul telefono resta la 1.22) | server rilasciato; app Android non aggiornata | prima del deploy: la 1.24.2 avviata su una copia del backup notturno lascia il DB identico (conteggi di tutte le tabelle e impronte di ogni parte del blob) e risponde a oggi, sedute, stato, letture legacy e backup; deploy: 144 pytest, backup `pre-deploy-f0cff1e`, container healthy, `/api/health` 1.24.2 schema 14; dopo: backup `post-deploy-f0cff1e` identico a `pre-deploy` negli stessi conteggi e impronte, nessuna migrazione nei log |
| 2026-12-08 | F3.4 (1.24.3): pausa e ripresa del programma: settimane ferme durante la pausa, ripresa dalla stessa settimana (D-056) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 146, JS 144); `ux` da solo con il nuovo controllo: passato; `scripts/e2e.sh` 13 file tutti passati (268 PASS) |
| 2026-12-08 | F3.5 (1.24.4): a fine programma Palestra chiede se ricominciare, allungare di 4 settimane o continuare con l'ultima (D-057) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 147, JS 144); `scripts/e2e.sh` 13 file: 12 passati nel giro completo (267 PASS), `reliability` bloccato sulla schermata di caricamento dopo l'uscita; da solo: 4 lanci passati su 6 (sul codice precedente 3 su 3), instabilità all'avvio dopo l'uscita da indagare, in una parte che F3.5 non tocca. Dopo il giro: testata "Settimana N di M" con la durata scelta (era fissa a 8) e scelte a tutta larghezza, poi `ux` (30 PASS, schermate a 412 e 1280 px), `screens` e `reliability` (28 PASS) passati da soli |
| 2026-12-08 | Indagine sul blocco di `reliability` dopo l'uscita | causa non trovata; diagnosi aggiunta al test | 27 lanci da solo sul codice 1.24.4: 3 bloccati (più 1 nel giro completo); sul codice 1.24.3: 3 lanci, nessuno bloccato. In quello con la diagnosi: moduli tutti arrivati, nessuna richiesta in sospeso, nessuna chiamata API, `readyState` = `interactive`, avvio mai eseguito; nessun service worker, nessun await al livello dei moduli |
| 2026-12-08 | F3.6 (1.25.0): installazione nuova senza la scheda dell'autore (una giornata vuota in rotazione, niente PDF/cardio/BPM), giornate aggiunte e tolte dall'editor (D-058) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 148, JS 144); `ux` da solo con il nuovo controllo: passato; `scripts/e2e.sh` 13 file: 12 passati nel giro completo (268 PASS), `reliability` bloccato; la sua diagnosi ha mostrato che dopo il ricaricamento l'unico modulo mai arrivato è `sync.js`, importato anche da `settings.js` dalla 1.24.3 (F3.4): `resumedStart` spostato in `util.js`, dopo di che `reliability` è passato 15 volte su 15 da solo (prima 3 blocchi su 27) e `ux` è passato; **smentito dal giro della 1.25.1**: di nuovo bloccato, mancavano `local.js`, `stats.js`, `sync.js` |
| 2026-12-08 | F3.7 (1.25.1): nomi delle giornate scelti dall'utente, mostrati ovunque al posto della lettera (D-059) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 149, JS 145); `ux` da solo con il nuovo controllo: passato; `scripts/e2e.sh` 13 file: 265 PASS; `reliability` bloccato al ricaricamento dopo l'uscita (vedi riga F3.6), `v18` fallito perché lanciato alle 23:57 (il promemoria "futuro" del test è alle 23:57: ora il controllo si salta in quella finestra, dichiarandolo; rilanciato alle 00:02, passato con il salto dichiarato); `program` rilanciato dopo il cambio di un testo: passato; gli altri passati |
| 2026-12-09 | F3.8 (1.25.2): più programmi salvati, passaggio dall'uno all'altro senza perdere lo storico (D-060) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 150, JS 146); `ux` da solo con il nuovo controllo: passato; `scripts/e2e.sh` 13 file: 270 PASS, 12 file passati; `reliability` di nuovo bloccato al ricaricamento dopo l'uscita (mancavano ancora `local.js`, `stats.js`, `sync.js`, mai richiesti): la diagnosi ora mostra anche le richieste della pagina che si chiudeva |
| 2026-12-09 | F3.9 (1.25.3): la seduta fissa all'avvio la fotografia del programma (nomi, giornata, serie previste), migrazione 15 additiva (D-061) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 152, JS 147); e2e `ux`, `localfirst`, `wear`, `program` passati da soli (giro completo non eseguito); blocco di `reliability`: con il log del server stampato a ogni fallimento si vede che `stats.js`/`local.js` partono dal browser ma il server non li completa mai; ipotesi del keep-alive di uvicorn (5 s) provata con 400 s e smentita (di nuovo bloccato al terzo lancio), modifica tolta |
| 2026-12-09 | F3.10 (1.25.4): stesso nome riconosciuto nel selettore, storico collegato tra esercizi senza modificare le serie (D-062) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 153, JS 148); e2e `program` (con i nuovi controlli) e `ux` passati da soli; giro completo non eseguito |
| 2026-12-09 | Rilascio 1.25.4 sull'istanza in uso (deploy lanciato dall'utente) | rilasciato | test del deploy 153 passati; backup `pre-deploy-c07aa5a` e `pre-migration-015`; migrazione 15 applicata; confronto con il backup `post-deploy-c07aa5a`: 17 tabelle, conteggi uguali tranne `schema_migrations` (14 → 15), sezioni del blob identiche, 12 sedute e 225 serie identiche, nessuna seduta vecchia con fotografia; APK non ricompilato |
| 2026-12-09 | APK `next` 1.25.4 compilato in `mobile/dist` su richiesta dell'utente (pubblicato: l'app installata lo propone come aggiornamento) | rilasciato; non provato sul telefono | `scripts/build-apk.sh`: build firmata riuscita, `versionCode` 12504, 5.091.218 byte, server live già alla 1.25.4 (schema 15); ricompilato anche `fitweek-wear.apk` |
| 2026-12-09 | F3.11 (1.25.5): lo stesso esercizio due volte nella giornata, con id proprio, serie e storico separati e `of` = movimento (D-063) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 154, JS 149); e2e `program` (31 PASS, con i nuovi controlli), `ux` (34), `localfirst` (15) passati da soli; giro completo non eseguito |
| 2026-12-09 | Rilascio 1.25.5 sull'istanza in uso (deploy lanciato dall'utente) | server rilasciato; APK non ricompilato (resta la 1.25.4) | test del deploy 154 passati; backup `pre-deploy-a37562e`; container healthy, `/api/health` 1.25.5 schema 15; confronto con `post-deploy-a37562e`: 17 tabelle con conteggi uguali, tutte le parti del blob identiche, `set_logs` identiche |
| 2026-12-09 | F3.12 (1.25.6): versioni del programma, una per giorno di modifiche, da vedere e riprendere in Impostazioni → Programma (D-064) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 155, JS 151); e2e `program` (33 PASS), `ux` (34), `localfirst` (15), `reliability` (28), `screens` (5) passati da soli; giro completo non eseguito |
| 2026-12-09 | F3.13 (1.25.7): giornate del calendario non fatte in Palestra, da fare oggi o segnare saltate con Annulla (D-065) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 156, JS 152); e2e `ux` (35 PASS, nuovo controllo), `program` (33), `localfirst` (15), `reliability` (28), `screens` (5) passati da soli; giro completo non eseguito |
| 2026-12-09 | 1.25.8: aggiornamento dell'app in background (WorkManager ogni ora su Wi-Fi anche ad app chiusa, notifica, finestra "Installa ora" all'apertura; D-066) | implementato, verificato automaticamente; non rilasciato; mai provato su telefono | `scripts/check.sh` (pytest 156, JS 155); e2e `native` (31 PASS, nuovo controllo); build dell'APK fuori da `mobile/dist`: la prima falliva (`ListenableFuture` assente in compilazione, Guava 31.1-android dichiarata), poi riuscita, 5.386.672 byte |
| 2026-12-09 | Rilascio 1.25.8 sull'istanza in uso (deploy lanciato dall'utente) e APK `next` 1.25.8 pubblicato dal deploy | rilasciato; APK mai provato su telefono | backup `pre-deploy-9762518` e `post-deploy-9762518`: 17 tabelle con conteggi uguali, serie identiche; nel blob cambia solo `profile.week` (1 → 5) per un `PUT /api/v1/program-week` arrivato da un dispositivo durante il deploy, non dal deploy |
| 2026-12-09 | 1.25.9: diario dell'app mandato al server (errori, eccezioni, richieste fallite, avvio, aggiornamento in background), migrazione 16 additiva, `scripts/app-logs.sh` (D-067) | implementato, verificato automaticamente; non rilasciato; mai provato su telefono | `scripts/check.sh` (pytest 160, JS 159); e2e `ux` (36 PASS, nuovo controllo) e `native` (31 PASS); schermata del pannello a 390 px guardata; APK di verifica fuori da `mobile/dist` compilato (5.390.847 byte) |
| 2026-12-09 | F4.1 (1.26.0): formato `fitweek.program` v1 (schema = contratto dell'importatore), kit per la chat con prompt, schema ed esempio da copiare, importazione con anteprima (rifiuti motivati, punti da verificare, cosa non si importa) come programma salvato non attivo, esportazione (D-068) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 161, JS 169); e2e `program` (38 PASS, 5 nuovi), `ux` 36, `screens` 5, `localfirst` 15; schermate di anteprima e punti da verificare a 390 px guardate |
| 2026-12-09 | F4.2 (1.26.1): aggiornare il programma in uso da un file, con le differenze prima della conferma; stesso nome = stesso id (storico intatto), versione di prima salvata (D-069) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 161, JS 171); e2e `program` 40 PASS (2 nuovi); schermata delle differenze a 390 px guardata |
| 2026-12-09 | 1.26.2: punti da verificare di un programma importato chiusi uno per uno (✓), "Verificati tutti" se più di uno (D-068) | implementato, verificato automaticamente; non rilasciato | e2e `program` 40 PASS; schermata a 390 px guardata |
| 2026-12-09 | F5.1 (1.26.3): "Duplica" il programma in uso; "Storico in CSV" (una riga per serie, separato dal backup); diario dell'app con un solo 401 per apertura (D-070) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 161, JS 173); e2e `program` 42 PASS (2 nuovi), `ux` 36, `screens` 5; Dati e accesso a 1280 px guardata |
| 2026-12-09 | F5.2 (1.26.4): allenamento libero senza giornata del programma; correzione: la rotazione non conta più sedute eliminate o libere (D-071) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 162, JS 173; il test della rotazione fallisce con il codice di prima); e2e `program` 44 PASS (2 nuovi), `ux` 36, `screens` 5, `localfirst` 15; schermata della seduta libera a 390 px guardata |
| 2026-12-09 | F5.3 (1.26.5): passo del peso (+/− e progressione) scelto per esercizio dal menu in seduta (D-072) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 173); e2e `program` 45 PASS (1 nuovo) |
| 2026-12-09 | F5.4 (1.26.6): Progressi → confronto tra le ultime 4 settimane e le 4 prima, in tabella, con le regole di conteggio scritte (D-073) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 174); e2e `program` 46 PASS (1 nuovo); riquadro a 390 px guardato |
| 2026-12-09 | F5.5 (1.26.7): istruzioni del programma per esercizio (editor, seduta, importazione ed esportazione), distinte dalla nota personale (D-074) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 174); e2e `program` 47 PASS (2 controlli nuovi) |
| 2026-12-09 | F5.6 (1.26.8): in seduta il precedente può essere l'ultima volta del movimento (con la giornata indicata) o della stessa giornata, a scelta nelle preferenze (D-075) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 175); e2e `program` 48 PASS (1 nuovo) |
| 2026-12-09 | F5.7 (1.26.9): l'obiettivo della serie dice da quale serie e regola nasce; preferenza per spegnerlo (D-076) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 175); e2e `program` 49 PASS (1 nuovo, 1 aggiornato); riquadro a 390 px guardato |
| 2026-12-09 | F5.8 (1.26.10): dal riepilogo un allenamento libero diventa una giornata nuova del programma, con gli stessi esercizi e le serie fatte (D-077) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 176); e2e `program` 50 PASS (1 nuovo) |
| 2026-12-09 | F5.9 (1.26.11): superserie: esercizi vicini legati nell'editor della giornata; in seduta si alternano senza recupero, il recupero parte dopo l'ultimo (D-078) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 177); e2e `program` 51 PASS (1 nuovo) |
| 2026-12-09 | Correzione (1.26.12): l'app autonoma leggeva la versione del server all'avvio con `request`, che la salvava nella copia locale: dopo l'uscita restava `fitweek.cache.v1:/api/health` (regressione della 1.25.9, D-067). Ora `serverHealth()` la legge senza copia | corretto, verificato automaticamente; non rilasciato | e2e `standalone` fallito prima (chiave rimasta dopo l'uscita), 18 PASS dopo; giro completo `scripts/e2e.sh` del 2026-12-09: 293 PASS, gli unici altri FAIL erano controlli nuovi lanciati sul codice vecchio, poi passati |
| 2026-12-09 | F5.10 (1.26.13): vibrazione e schermo acceso in seduta si possono spegnere nelle preferenze (D-079) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 178 con `prefs.test.mjs`); e2e `program` 52 PASS (Wake Lock simulato) |
| 2026-12-09 | F7.1 (1.27.0): `docs/INSTALL.md`, `docs/PRIVACY.md`, `docs/RECOVERY.md`; "Copia diagnostica" nel diario dell'app; "Primi passi" con il programma vuoto e "Inizia" spento senza esercizi (D-080) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 179); e2e `ux` 38 PASS (2 nuovi, 1 aggiornato), `standalone` 18 PASS; schermata a 390 px guardata |
| 2026-12-09 | F7.2 (1.27.1): "Privacy e informazioni" in Dati e accesso: nessun servizio di terzi, versione, licenze di carattere e icone (D-081). Controllato l'APK: niente PDF né dati personali; restano i testi della scheda dell'autore in `ROUTINES` (`constants.js`), mostrati solo con quel programma | implementato, verificato automaticamente; non rilasciato | e2e `ux` 39 PASS (1 nuovo) |
| 2026-12-09 | F5.11 (1.27.2): calendario del mese in Storico allenamenti; un giorno apre la seduta (D-082) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 180); e2e `program` 53 PASS (1 nuovo); schermata a 390 px guardata |
| 2026-12-09 | F3.14 (1.27.3): duplicare una giornata dall'editor, con gli stessi esercizi e il loro storico (D-083) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 181); e2e `program` 54 PASS (1 nuovo) |
| 2026-12-09 | Correzione (1.27.4): le serie a corpo libero contano nel confronto tra periodi e nelle serie per gruppo (`isDoneSet`), senza volume inventato (D-084) | corretto, verificato automaticamente; non rilasciato | 2 test JS rossi prima, verdi dopo; `scripts/check.sh` (pytest 163, JS 183); e2e `program` 54 PASS; giro completo `scripts/e2e.sh` su 1.27.3: 13 file, 305 PASS, nessun FAIL |
| 2026-12-09 | F4.3 (1.27.5): formato `fitweek.program` v2 con `group` per superserie e circuiti, nel prompt, nell'importazione e nell'esportazione; i file v1 si leggono ancora (D-085) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 185); e2e `program` 54 PASS |
| 2026-12-09 | Rilascio 1.27.5 (contiene 1.25.9–1.27.5): deploy dell'utente, migrazione 16 (`client_logs`) con backup automatico, APK `next` 1.27.5 pubblicato | rilasciato | container `healthy`, `/api/health` 1.27.5 schema 16; backup prima/dopo confrontati: stato salvato identico, serie e sedute di prima intatte, in più solo la seduta B del 2026-12-09 arrivata dal telefono e 4 voci del diario; il diario mostra "Avvio app 1.27.5" da un telefono |
| 2026-12-09 | F3.15 (1.27.6): ordine delle giornate modificabile dall'editor, rispettato da rotazione e fusione offline (D-086) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 187; test della fusione rosso senza la correzione); e2e `program` 55 PASS |
| 2026-12-09 | F3.16 (1.27.7): bozza dell'editor dell'esercizio, ripresa dopo una chiusura per sbaglio; l'uscita cancella anche bozza e scelte di oggi (D-087) | implementato, verificato automaticamente; non rilasciato | e2e `program` 56 PASS, `standalone` 18 PASS (rosso prima della correzione dell'uscita, verde dopo); `scripts/check.sh` (pytest 163, JS 187) |
| 2026-12-09 | F4.4 (1.27.8): "Apri" su ogni punto da verificare porta all'editor del suo esercizio (D-088) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 188); e2e `program` 57 PASS; schermata guardata a 390 px |
| 2026-12-09 | F3.17 (1.27.9): copia delle serie di una settimana su altre, per una giornata o tutte, con anteprima (D-089) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 189); e2e `program` 58 PASS; finestra guardata a 390 px |
| 2026-12-09 | 1.27.10: il diario dell'app racconta il lavoro con la copia locale (letture dal telefono, coda, fusioni); l'uscita cancella tutti i dati dell'account dal telefono (D-090) | implementato, verificato automaticamente; non rilasciato | giro completo `scripts/e2e.sh` su 1.27.9: 13 file, 309 PASS; sulla 1.27.10: 12 file su 13 verdi (271 PASS), `ux` interrotto da un errore a intermittenza del test (dialogo già gestito), poi `ux` da solo 39 PASS dopo aver reso robusti due passaggi del test; `localfirst` 16 PASS, `standalone` 18 PASS (rosso prima della correzione dell'uscita) |
| 2026-12-09 | Rilascio 1.27.10 (contiene 1.27.6–1.27.10): deploy autorizzato dall'utente, nessuna migrazione, APK `next` 1.27.10 pubblicato | rilasciato | `scripts/deploy.sh`: pytest 163, container `healthy`, `/api/health` 1.27.10 schema 16; backup prima/dopo confrontati: tabelle, stato salvato e 273 serie identici |
| 2026-12-10 | F5.12 (1.27.11): kg di un manubrio e ripetizioni per lato, solo come etichette, dal menu in seduta, dall'editor e dall'importazione (D-091) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 163, JS 191); e2e `program` 59 PASS |
| 2026-12-10 | Correzione (1.27.12): una giornata rifatta lo stesso giorno conta una volta (riepilogo, telefono, confronto tra periodi); "Inizia" su una giornata già fatta oggi propone di correggere quella seduta (D-092) | corretto, verificato automaticamente; non rilasciato | pytest 164 (test nuovo rosso prima), JS 193; giro completo `scripts/e2e.sh`: 13 file, 312 PASS, nessun FAIL. Dati dell'utente: le due sedute B doppie del 2026-12-09 eliminate (logicamente) su sua richiesta, dopo backup |
| 2026-12-10 | Rilascio 1.27.12 (contiene 1.27.11–1.27.12): deploy dell'utente, nessuna migrazione, APK `next` 1.27.12 pubblicato | rilasciato | `scripts/deploy.sh`: pytest 164, container `healthy`, `/api/health` 1.27.12 schema 16; backup prima/dopo: tabelle, stato, serie e sedute identici |
| 2026-12-10 | F5.13 (1.27.13): regola dell'obiettivo per esercizio (serie per serie, quando tutte sono in cima, nessuno); programmi importati senza obiettivi; l'aggiornamento da file tiene le scelte dell'utente (D-093) | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 164, JS 195); giro completo `scripts/e2e.sh`: 12 file su 13 puliti (301 PASS); `v18` è caduto solo perché partito alle 23:58 (popup del promemoria di prova delle 23:57): test reso indipendente dall'ora, rilanciato alle 00:01 (12 PASS + 2 SKIP), `reliability` 28 PASS |
| 2026-12-10 | Rilascio 1.27.13: deploy dell'utente, nessuna migrazione, APK `next` 1.27.13 pubblicato | rilasciato | `scripts/deploy.sh`: pytest 164, container `healthy`, `/api/health` 1.27.13 schema 16; backup prima/dopo: tabelle, stato, serie e sedute identici |
| 2026-12-10 | F5.14 (1.27.14): kg o lb solo per mostrare e scrivere, dati sempre in kg, nessuna riscrittura dei valori confermati (D-094). F5 chiusa | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 164, JS 198); giro completo `scripts/e2e.sh`: 13 file, 315 PASS, nessun FAIL; Impostazioni a 390 px guardata |
| 2026-12-10 | F4.5 (1.27.15): il testo del programma resta nel campo dopo un rifiuto; "Correggi il testo" dall'anteprima (D-095). F4 chiusa | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 164, JS 198); e2e `program` 63 PASS |
| 2026-12-10 | Rilascio 1.27.15 (contiene 1.27.14–1.27.15): deploy dell'utente, nessuna migrazione, APK `next` 1.27.15 pubblicato | rilasciato | `scripts/deploy.sh`: pytest 164, container `healthy`, `/api/health` 1.27.15 schema 16, APK 12715; backup prima/dopo: tabelle, stato, serie e sedute identici |
| 2026-12-10 | F0: prova dello storage sul telefono dell'autore (SM-S938B, Android 17), passi 1–7 PASS; scelta dello storage (D-096). F0 chiusa | provato sul dispositivo | APK `experiments/storage-probe` via `adb` wireless, pulsanti e registro letti con DevTools della WebView; risultati in `docs/F0_CONTEXT.md` §6 |
| 2026-12-10 | F2.1 (1.27.16): storico completo delle sedute nell'archivio SQLite del telefono, `offset` nell'elenco delle sedute, APK solo ARM (12,2 MB) (D-097) | implementato, verificato automaticamente, provato sul dispositivo, rilasciato | `scripts/check.sh` (pytest 165, JS 207); e2e `standalone` 18, `localfirst` 16, `workout` 45 PASS; deploy dell'utente (backup prima/dopo identici); sul telefono (SM-S938B, Android 17) dal diario: archivio aperto con schema 1, dopo la chiusura del processo e la riapertura 13 sedute = 13 sul server |
| 2026-12-10 | F5.15 (1.27.17): battito di ogni serie (partenza, picco, recupero in 1′) dall'orario in cui è segnata, in riepilogo, storico e testata; battito dell'esercizio nel tempo e a parità di carico (D-098); unità del peso nel dettaglio dello storico | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 165, JS 210); e2e `health` 27, `program` 63, `wear` 12 PASS |
| 2026-12-10 | Rilascio 1.27.17: deploy dell'utente, APK pubblicato e installato sul telefono | rilasciato | `/api/health` 1.27.17; backup prima/dopo identici |
| 2026-12-10 | Correzione (1.27.18): inizio e fine di una seduta arrivata dalla coda sono quelli dichiarati dal telefono; il battito si cerca nei 30 giorni di Health Connect per le sedute senza curva (D-099) | implementato, verificato automaticamente; non rilasciato | pytest 166 (test che falliva prima); e2e `health` 27, `workout` 45, `localfirst` 16 PASS |
| 2026-12-10 | Dati dell'autore (con il suo consenso): inizio di 10 sedute (13/11–7/12) corretto a fine − durata (27/11: orario della prima serie), battito sbagliato del 25/11 e del 4/12 eliminato | fatto sul DB live | backup `fitweek-pre-fix-orari-sedute-20261210-202616.sqlite`; confronto prima/dopo: serie, stato e altri campi delle sedute identici, nessuna seduta con inizio dopo la prima serie |
| 2026-12-10 | Rilascio 1.27.18 e battito ritrovato: dopo l'installazione sul telefono, 9 sedute dal 13/11 al 7/12 hanno il battito della palestra da Health Connect | rilasciato, provato sul dispositivo | dal diario "Inviate 9 modifiche"; nel DB 9 righe `workout_heart` (24–83 campioni) |
| 2026-12-10 | Correzione (1.27.19): battito per serie con campioni radi (tratti disgiunti, niente recupero negativo) (D-098) | implementato, verificato automaticamente e sui dati veri; non rilasciato | JS 211 (test che falliva prima); e2e `health` 27 PASS; calcolo sulle 9 sedute vere: 11–18 serie su ~21 con il battito |
| 2026-12-10 | Rilascio 1.27.19: deploy dell'utente, APK installato sul telefono; battito di ogni serie visto sul telefono nella seduta del 7/12 | rilasciato, provato sul dispositivo | `/api/health` 1.27.19; serie 273, sedute 13, battito 9 prima e dopo; nessuna cartella temporanea né immagine FitWeek rimasta |
| 2026-12-10 | 1.27.20: l'APK non chiede più i permessi biometria e impronta che il plugin SQLite aggiungeva (FitWeek non cifra il database con l'impronta) | implementato, verificato sull'APK compilato; non rilasciato | manifest dell'APK di verifica: nessun `USE_BIOMETRIC`/`USE_FINGERPRINT` |
| 2026-12-10 | F2.2 (1.28.0): "Usa senza server" all'accesso; `localserver.js` risponde all'API dal telefono, dati in SQLite (`local_doc`, `local_session`), backup con la finestra "Salva" di Android (plugin `FileSave`), ripristino da file; niente avvisi, aggiornamenti, diario né `/api/health` senza server (D-100) | implementato, verificato automaticamente; non rilasciato, mai provato sul telefono | `scripts/check.sh` (pytest 166, JS 219); giro e2e completo 325 PASS, 1 FAIL di `program` per un controllo che leggeva il server prima del salvataggio (reso robusto, poi `program` 63 PASS due volte); e2e `nosrv` 9 PASS (nessuna richiesta al server); APK di verifica compilato con `FileSave` |
| 2026-12-10 | Rilascio 1.28.0: deploy dell'utente, APK installato sul telefono collegato al server | rilasciato, provato sul dispositivo (con server) | `/api/health` 1.28.0; serie 273, sedute 13, battito 9, versione dello stato 48 prima e dopo; diario: archivio migrato allo schema 2 con le 13 sedute; l'uso senza server non è stato provato sul telefono |
| 2026-12-10 | Incarico 01, tappa 1 (1.29.0): tempi e identità delle serie, correggere carico o RIR non sposta più la serie nel tempo né il suo battito; migrazione 17 (D-101) | implementato, verificato automaticamente; non rilasciato | pytest 172 (6 nuovi, falliti prima); JS 224; e2e `workout` 45, `health` 27, `nosrv` 9, `program` 63 PASS |
| 2026-12-10 | Incarico 01, tappe 2–3 (1.29.1): seduta persistente (scelte di oggi, "Dopo", salta e sostituisci dopo alcune serie, serie già fatta, recupero della sua serie, orologio con la seduta; D-102) e scrittura sul telefono prima dell'invio (validazione comune server/telefono, coda in SQLite con esito, errore del telefono distinto da offline; D-103) | implementato, verificato automaticamente; non rilasciato, non provato sul telefono | pytest 213 (layout 7, validazione 34 casi); JS 238 (+ wizard a parte); e2e giro completo dopo la tappa 2: 15 file, 336 PASS; dopo la tappa 3: `reliability` 28, `localfirst` 16, `nosrv` 9, `standalone` 18, `workout` 45, `health` 27, `logger` 10 PASS |
| 2026-12-10 | Incarico 01, tappa 5 (1.29.2): bozza del primo avvio guidato (passi con id stabili, ripresa, validazione, completamento idempotente, abbandono, versioni; D-104), senza schermate | implementato, verificato automaticamente | JS 248 (wizard 10) |
| 2026-12-10 | Incarico 01, tappa 6 (1.30.0): telefono senza server → server vuoto (identità e generazione del server, importazione ripetibile, recupero delle modifiche fatte durante il trasferimento, conflitti espliciti), credenziali scadute e server ripristinato che sospendono solo l'invio, scollegamento che tiene i dati (D-105) | implementato, verificato automaticamente; non rilasciato, non provato sul telefono | pytest 224 (sync 11); JS 256; e2e `pairing` 14 (3 lanci), `reliability` 28, `standalone` 18, `localfirst` 16, `nosrv` 9, `workout` 45, `live` 5, `native` 31, `logger` 10 |
| 2026-12-10 | Incarico 01, tappa 7 (1.30.1): unione con un server che ha già dati (seduta diversa in due versioni, programmi del telefono tra i salvati, nulla eliminato) e sedute aperte su più dispositivi (`other_open`, voce `owner`, "Continua qui", "Apri questa", "Concludila"; D-106) | implementato, verificato automaticamente; non rilasciato, non provato sul telefono | pytest 233; JS 261; e2e `devices` 6, `merge` 5, `pairing` 14, `logger` 10, `workout` 45, `wear` 12, `localfirst` 16, `program` 63, `reliability` 28, `standalone` 18, `nosrv` 9, `live` 5, `screens` 5 |
| 2026-12-10 | Incarico 01, tappa 8 (1.30.2): ripristino sul telefono con validazione completa, copia recuperabile, verifica e ritorno; migrazioni 17–18 provate sulle 260 sedute scritte con lo schema 16; `docs/COMPATIBILITY.md`; APK di prova con `TEST_APP_ID` (D-107) | implementato, verificato automaticamente; non rilasciato, non provato sul telefono | pytest 235; JS 265; e2e `nosrv` 10, `ux` 39, `reliability` 28, `pairing` 14 |
| 2026-12-10 | Incarico 01, chiusura: `docs/UI_HANDOFF.md` (fissato al commit applicativo `46d7835`), `docs/EVOLUTION_STATUS.md` alla 1.30.2, APK di prova `app.fitweek.test` compilato fuori da `mobile/dist` | implementato; **provato sul telefono** con l'APK di prova | S25 Ultra: 11/11 (senza server, arresto forzato, collegamento, accesso scaduto, server ripristinato, scollegamento); APK di prova disinstallato, server di prova tolto; `mobile/dist` invariato |
| 2026-12-11 | Incarico 02, incremento 1 (1.31.0): token grafite e lime, nome e segno Adnixus, Allenamento/Progressi/Programma, seduta `#log` con pannello degli esercizi e "Fallo dopo", primo avvio in quattro passi (D-108) | implementato, verificato automaticamente in parte; e2e da aggiornare; non rilasciato | pytest 235; JS 267; percorsi in Chromium 390/1280 px scuro e chiaro |
| 2026-12-11 | Incarico 02: Impostazioni rifatte (pagina a gruppi, una pagina per voce, salvataggio al tocco); dati dell'autore (13 sedute, dal 9/11 al 9/12) copiati nell'app di prova da una copia del DB vero | implementato; non rilasciato | JS 267; tutte le pagine delle impostazioni in Chromium a 390 px scuro e chiaro |
| 2026-12-11 | Incarico 02: Progressi → Allenamento rifatto: numeri delle ultime 4 settimane con lo scarto dalle 4 prima, volume per settimana a barre (`weeklyLoad`), record di carico recenti (`loadRecords`), andamento per esercizio, serie per gruppo, costanza e storico; ingresso animato con barre che crescono | implementato, verificato automaticamente in parte; e2e da aggiornare | JS 269 (2 test nuovi in `stats.test.mjs`); pytest 235; Progressi con i dati veri dell'autore in Chromium a 390 e 1280 px, scuro e chiaro |
| 2026-12-11 | Rilascio 1.31.0 (Adnixus): deploy del server e APK `next` pubblicato, su richiesta esplicita dell'autore | rilasciato; APK aggiornato via adb sul telefono dell'autore (1.30.2 → 1.31.0, dati conservati); e2e non aggiornati né eseguiti | `scripts/deploy.sh`: `scripts/check.sh` verde, backup `fitweek-pre-deploy-95c1e51-20261211-005849.sqlite`, container healthy, `/api/health` 1.31.0 schema 18; prima del rilascio l'app in modalità server provata in Chromium su una copia dei dati veri (seduta avviata, serie registrata e vista da un secondo dispositivo) |
| 2026-12-11 | 1.32.0: catalogo di 188 esercizi con ricerca e video (ricerca su YouTube) nella scelta dell'esercizio; "Cerca il video" sugli esercizi senza link; "Annulla seduta" per una seduta senza serie (D-109); piano di migliorie in `docs/PIANO_MIGLIORIE.md` | rilasciato il 2026-12-11 (server e APK `next`, aggiornato via adb sul telefono dell'autore; backup `fitweek-pre-deploy-fd9bd1e-20261211-011746.sqlite`); e2e da aggiornare | pytest 235; JS 272 (3 nuovi in `catalog.test.mjs`); percorso in Chromium a 390 px con i dati dell'autore |
| 2026-12-11 | Pulizia del repository: tolti `scripts/deploy-m1.sh`, `experiments/storage-probe` (F0 chiusa, D-096), `docs/PRODUCT_REQUIREMENTS.md`, `docs/AUDIT-2026-11-09.md`, `docs/EVOLUTION_STATUS.md` (superati da ROADMAP e `PIANO_MIGLIORIE.md`), le cache Python e 11 funzioni JS senza chiamanti (`bestLoads`, `isRecord`, `pop`, `bump`, `confetti`, `todayName`, `clamp`, `money`, `takeById`, `putBack`) con i 4 test che provavano solo quelle; trovata la regressione della serie in più (piano P1.0) | implementato, verificato automaticamente; nessun cambio di comportamento | `scripts/check.sh` (pytest 235, JS 268); percorsi in Chromium di catalogo e Progressi senza errori |
| 2026-12-11 | 1.32.1: torna la serie in più o in meno rispetto alle previste, solo per oggi (persa con la seduta nuova della 1.31.0): link "Serie in più, solo oggi" sotto le serie e voci nel menu ⋯ dell'esercizio; una serie in meno solo se non è registrata | rilasciato il 2026-12-11 (deploy lanciato dall'autore, APK `next` 1.32.1 pubblicato; backup `fitweek-pre-deploy-1461ea1-20261211-013142.sqlite`); e2e da aggiornare | pytest 235; JS 268 (dopo la pulizia); percorso in Chromium a 390 px con i dati dell'autore: 4 → 5 → 4 serie, quinta aggiunta dopo serie registrate, nessun errore |
| 2026-12-18 | 1.33.0 (P1 di `docs/PIANO_MIGLIORIE.md`, Adnixus completata): Progressi → Peso, Sonno e Orologio nello stile nuovo (riquadri, righe toccabili, pesata nuova e modifica nella stessa finestra); promemoria di oggi nella sezione "Oggi" di Allenamento e vista Giornata tolta (D-110); pagina Promemoria con elenco per giorno, interruttore e finestra; finestre secondarie senza riquadro con l'icona; nome Adnixus nei testi visibili; Impostazioni su due colonne da computer; `app.css` da 1.193 a 959 righe; `Esci` della barra laterale nascosto senza server | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 235, JS 260); `E2E_ONLY=screens scripts/e2e.sh` (giro di schermate a 390/1280 px, scuro e chiaro, finestre secondarie, modifica e interruttore di un promemoria: passato). Gli altri 17 file e2e **non eseguiti** (interfaccia 1.30, scelta dell'autore del 2026-12-18). Nessuna prova sul telefono |
| 2026-12-18 | Rilascio della 1.33.0: server e APK `next` (versionCode 13300) in `mobile/dist`, deploy lanciato dall'autore con `scripts/deploy.sh` | server rilasciato; APK pubblicato, non ancora installato sul telefono | prima del deploy `check.sh` (pytest 235) e backup `fitweek-pre-deploy-3463931-20261218-185754.sqlite`; dopo: container `healthy`, `/healthz` → 1.33.0, schema 18 |
| 2026-12-18 | 1.34.0 (P2 di `docs/PIANO_MIGLIORIE.md`): scheda dell'esercizio dal catalogo con tecnica, muscoli coinvolti e attrezzo, filtro per attrezzo nella scelta (P2.10); video scelto al posto della ricerca (P2.11); settimana di scarico scelta in Programma, metà serie per eccesso, stesso carico (P2.12, D-111); riscaldamento proposto 40/60/80 % con dischi per lato, come bozze da confermare (P2.13); riepilogo della settimana in Allenamento la domenica sera e il lunedì (P2.15); misure corporee braccio/petto/coscia in Progressi → Peso (P2.16); tre programmi di esempio dall'importazione (P2.17); nota rapida per serie, migrazione 19 (P2.18, D-112). P2.14 (recupero a schermo spento) resta da provare sul telefono | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 240, JS 270); `E2E_ONLY=screens scripts/e2e.sh` con le prove nuove (scarico, video, esempio salvato e non attivato, misure, riepilogo il lunedì, riscaldamento, nota della serie): passato. Gli altri 17 file e2e **non eseguiti** (scelta dell'autore del 2026-12-18) |
| 2026-12-18 | Rilascio della 1.34.0: server e APK `next` (versionCode 13400) in `mobile/dist`, deploy lanciato dall'autore con `scripts/deploy.sh`; migrazione 19 applicata | server rilasciato; APK pubblicato, non ancora installato sul telefono | prima del deploy `check.sh` (pytest 240) e backup `fitweek-pre-deploy-0c775b4-20261218-221606.sqlite`, più `pre-migration-019-20261218-221609.sqlite`; dopo: container `healthy`, `/healthz` → 1.34.0, schema 19 |
| 2026-12-18 | 1.35.0 (P0 di `docs/PIANO_MIGLIORIE.md`): copia automatica settimanale del backup nell'uso senza server in `Download/Adnixus`, ultime 4, plugin `FileSave.autoSave` con MediaStore, Android 10+ (P0.4); set essenziale degli e2e aggiornato all'interfaccia Adnixus, `E2E_ONLY=core` (P0.1). Corretti due difetti trovati dagli e2e: la nota di una bozza della 1.x non entrava più nella seduta importata (persa con la 1.31.0); con un promemoria "a letto" la riga "Sonno di stanotte" spariva da Oggi | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 240, JS 274); `E2E_ONLY=core`: screens 19, workout 48, logger 10, localfirst 16, nosrv 10, pairing 14, merge 5 PASS. Altri 11 file e2e non eseguiti. APK di verifica compilato fuori da `mobile/dist` (il codice nativo nuovo compila); copia in Download mai provata sul telefono |
| 2026-12-18 | Rilascio della 1.35.0: server e APK `next` (versionCode 13500), deploy lanciato dall'autore | server rilasciato; APK pubblicato | backup `fitweek-pre-deploy-a9f8c56-20261218-231443.sqlite`; `/healthz` → 1.35.0, schema 19 |
| 2026-12-18 | 1.36.0 (P3.19, D-113): server raggiungibile da Internet in HTTPS dietro il Caddy di Armony (`armony-net.ddns.net:8466`, stesso certificato), indirizzo vero del client solo dal proxy (`FORWARDED_ALLOW_IPS`), limite comune ai tentativi da indirizzi pubblici, cookie `Secure` in HTTPS, avviso se la password è corta; "Cambia indirizzo" del server nell'app, solo verso lo stesso archivio. App pubblica solo sul telefono: P3.20 (più utenti) non serve | implementato, verificato automaticamente; Caddy di Armony ricaricato; non rilasciato | `scripts/check.sh`; `tests/test_exposure.py`; prova con un container usa-e-getta (indirizzo da `X-Forwarded-For`, cookie `Secure` solo in HTTPS); `E2E_ONLY=pairing` con il cambio di indirizzo; Armony 200 sulla 8460 e FitWeek 200 sulla 8466 in HTTPS dopo il ricaricamento. Inoltro sul router e prova da fuori casa da fare |
| 2026-12-18 | Rilascio della 1.36.0: server e APK `next` (versionCode 13600), deploy lanciato dall'autore | server rilasciato; APK pubblicato; inoltro sul router non ancora fatto | backup `fitweek-pre-deploy-8245417-20261218-232607.sqlite`; `/healthz` → 1.36.0, schema 19; `FORWARDED_ALLOW_IPS` attivo; HTTPS sulla 8466 risponde 200; nessun avviso di password corta nel log |
| 2026-12-18 | 1.36.1: "Cambia indirizzo" funziona anche fuori casa, con il server attuale irraggiungibile e senza collegamento salvato (telefono entrato con la password): il nuovo indirizzo vale se accetta l'accesso del telefono, perché la sessione esiste solo nel database di quel server. Trovato dall'autore sul telefono | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh`; `E2E_ONLY=pairing` con il caso dell'indirizzo attuale irraggiungibile |
| 2026-12-18 | Rilascio della 1.36.1: server e APK `next` (versionCode 13601), deploy lanciato dall'autore | server rilasciato; APK pubblicato | backup `fitweek-pre-deploy-95b7cb2-20261218-234442.sqlite`; `/healthz` → 1.36.1, schema 19 |
| 2026-12-18 | Prova sul telefono dell'autore, fuori casa: APK 1.36.1 scaricato dalla webapp in HTTPS, "Cambia indirizzo" su `https://armony-net.ddns.net:8443`, app collegata (dal diario: rete tornata, 22 letture servite dalla copia nel frattempo, copia aggiornata dal server) | provato sul dispositivo | da casa l'indirizzo pubblico non risponde ancora (regola di ritorno sul router da sistemare) |
| 2026-12-19 | 1.37.0 (P3.22, D-114): app Android su Capacitor 9.2 (AGP 9.4, compileSdk 37, targetSdk 36, minSdk 26, edge-to-edge), Health Connect `connect-client` 1.1.0 stabile, builder con Node 24 e JDK 21, app per l'orologio compilata con AGP 9 | implementato, compilato; non rilasciato; mai provato sul telefono | APK di verifica fuori da `mobile/dist`: compilato al primo giro, `aapt` → minSdk 26, targetSdk 36, compileSdk 37, stessi permessi; orologio targetSdk 34. `scripts/check.sh`. Nessun e2e (il frontend non cambia) |
| 2026-12-19 | Rilascio della 1.37.0: server e APK `next` su Capacitor 9 (versionCode 13700), deploy lanciato dall'autore | server rilasciato; APK pubblicato, da provare sul telefono | backup `fitweek-pre-deploy-e2694c1-20261219-001158.sqlite`; `/healthz` → 1.37.0, schema 19 |
| 2026-12-19 | 1.38.0 (P3.21, D-115): app pubblica Adnixus (`app.adnixus`, canale `public`, nessun server proposto, chiave sua, `mobile/dist-public`), aggiornamenti dalle release di GitHub una volta al giorno con impronta SHA-256 (spegnibili), download nativo che segue i reindirizzamenti https; istruzioni in `docs/INSTALL.md`, controllo dichiarato in `docs/PRIVACY.md` | implementato, verificato automaticamente; release in bozza | `scripts/check.sh` (JS 278 con `update-github.test.mjs`); APK pubblico compilato e firmato |
| 2026-12-19 | Bozza di release `adnixus-v1.38.0` su GitHub con `adnixus-1.38.0.apk` (SHA-256 `452a323c…62ac`, uguale al `digest` calcolato da GitHub), note e istruzioni; chiave `adnixus-public.jks` creata e aggiunta a `scripts/backup-offsite.sh` | bozza, da pubblicare dall'autore; APK pubblico mai installato su un telefono | `apksigner`: firmato `CN=Adnixus`; `app-config.js` dell'APK senza server, `public: true` |
| 2026-12-23 | 1.41.0 (D-118): seduta ridisegnata dal prototipo approvato: durata al secondo, battito e numeri della seduta in alto, anelli degli esercizi, tabella delle serie con la proposta già scritta e il cerchio per registrarla, recupero con barra, chiusura automatica dell'esercizio con "+1 serie"/"Annulla", pannello "Adesso"/"Cambia" con "Solo oggi" o "Anche nel programma" (voci `reps.`/`rest.` della seduta) | implementato, verificato automaticamente; rilasciato il 2026-12-23 con il deploy (server 1.41.0, APK `next` versionCode 14100 in `mobile/dist`), insieme alla 1.40.0 | `scripts/check.sh` (pytest 253 con 1 nuovo, JS tutti verdi con i nuovi test di `session` e `program`); e2e `logger` aggiornato alla nuova seduta e passato (14 PASS: 4 nuovi su cerchio rapido, chiusura automatica, Annulla, solo oggi / nel programma); schermata a 390 px guardata; gli altri e2e `core` (`screens`, `workout`, `localfirst`, `nosrv`, `pairing`, `merge`) non eseguiti e `workout` usa ancora il pannello "Esercizi" tolto; mai provato sul telefono |
| 2026-12-23 | 1.40.0 (D-117): diario dell'app dettagliato, mandato solo al server collegato: viste, finestre, tocchi (`debug`), ogni scrittura della coda con i valori (sedute, serie con kg/ripetizioni/tipo/RIR, scelte della seduta, pesate, sonno, promemoria), modifiche a programma e preferenze, file, scritture dirette e richieste lente, avvio fino alla prima vista, tutta la console; log nativi Android con il registro condiviso `NativeLog` (plugin, lavoro in background, crash) e il logcat del solo processo dell'app; `scrub()` contro token e password; 1000 voci sul telefono, lotti da 500, 100.000 sul server, livello `debug` senza migrazione | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 252, 1 nuovo; JS 292, 11 nuovi in `applog-detail.test.mjs`, `applog.test.mjs` aggiornato ai nuovi limiti); APK di verifica `next` 1.40.0 compilato in una cartella temporanea (non pubblicato), `NativeLog` nel dex; nessun e2e eseguito; mai provato sul telefono (logcat, crash, lettura periodica) |
| 2026-12-19 | 1.39.0 (P3.23, D-116): pesate in tabella `weight_logs` (migrazione 20, additiva: il blob resta congelato), API `/api/v1/weights` per giorno dalla coda, bilancia che non riscrive un giorno eliminato, ponte per le app fino alla 1.38, backup v6, copia sul telefono e uso senza server allineati | implementato, verificato automaticamente; non rilasciato | `scripts/check.sh` (pytest 251, 8 nuovi; JS 281, 3 nuovi); e2e `core` (7 file) passati, `nosrv` aggiornato al formato v6 e rilanciato da solo; schermata di Progressi → Peso a 390 px guardata; gli altri 11 e2e non eseguiti |
| 2026-12-19 | Rilascio 1.39.0 sull'istanza in uso (deploy lanciato dall'autore) e APK `next` 1.39.0 pubblicato dal deploy | server rilasciato; APK mai provato sul telefono; app pubblica non ancora rilasciata | test del deploy 251 passati; backup `pre-deploy-bfd1624` e `pre-migration-020`; container healthy, `/api/health` 1.39.0 schema 20; `weight_logs` con le 2 pesate del blob, blob invariato (2 pesate); APK `versionCode` 13900 |
| 2026-12-23 | Release `adnixus-v1.39.0` pubblicata dall'autore: https://github.com/Giggi-98/fitweek-app/releases/tag/adnixus-v1.39.0 | rilasciato (pubblico); mai provato sul telefono | `releases/latest` senza accesso → `adnixus-v1.39.0`, non bozza, `digest` uguale; il file scaricato dal link pubblico ha lo stesso SHA-256 |
| 2026-12-23 | Bozza della release `adnixus-v1.39.0` (app pubblica `app.adnixus`, versionCode 13900) con l'APK firmato; da pubblicare dall'autore con `gh release edit adnixus-v1.39.0 --draft=false` | bozza, non pubblica; mai provata sul telefono | `scripts/build-apk.sh "" public` riuscito, 10.542.160 byte; file scaricato dalla bozza con lo stesso SHA-256 `c5b3f438…4750` |
| 2026-12-19 | Release `adnixus-v1.38.0` pubblicata dall'autore: https://github.com/Giggi-98/fitweek-app/releases/tag/adnixus-v1.38.0 | rilasciato (pubblico) | `releases/latest` senza accesso → tag giusto, non bozza, `digest` presente; il file scaricato seguendo 1 reindirizzamento ha lo stesso SHA-256 |
| 2026-12-19 | Rilascio della 1.38.0 per l'istanza dell'autore: server e APK `next` (versionCode 13800), deploy lanciato dall'autore | server rilasciato; APK pubblicato | backup `fitweek-pre-deploy-8868ddb-20261219-003533.sqlite`; `/healthz` → 1.38.0, schema 19 |

Prossimi passi di F1: le letture alimentari e calcoli dell'agenda si
tolgono quando nessun client 1.22 è più in uso (D-051). Scheda, giorni A/B/C e 8 settimane escono dai default con i programmi generici (F3).

---

## Cronologia fino alla 1.22 (milestone M1–M8 e review indipendenti, superate da D-048)

Adattata al codice reale (audit 2026-11-09). Rispetto alla proposta iniziale: la **schermata allenamento mobile** sale a M2 (massimo valore quotidiano) insieme alle fondamenta del frontend e al design system, perché il logger nuovo richiede comunque codice leggibile e token; light mode entra già in M2. Le milestone successive restano nell'ordine proposto.

Stato: ⬜ da fare · 🔄 in corso · ✅ fatto · ⏸ in attesa di autorizzazione

| # | Milestone | Stato |
|---|---|---|
| M1 | Stabilizzazione, protezione dati, sicurezza | ✅ in produzione dal 2026-11-09 (resta: verifica manuale da telefono) |
| M2 | Fondamenta frontend, design system, allenamento mobile | ✅ 2026-11-09 (parziali: RIR/RPE UI, note per esercizio, grafici → M3) |
| M3 | Dashboard "Oggi" e progressi | 🔄 progressi in 1.7.0, scheda "Adesso" in 1.10.2; restano misure aggiuntive e confronto settimane |
| M4 | Alimentazione, promemoria in app, riepilogo settimanale | ✅ 2026-11-09 (notifiche native → M6) |
| M5 | Spesa, dispensa, budget | ✅ spesa reale e ricorrenti in 1.8.0; quantità numeriche e lista generata dal piano in 1.10.2 |
| M6 | App Android (Capacitor) con notifiche native | ✅ 2026-11-09 · app autonoma con Keystore, copia locale e coda in prova (1.9.0 / 1.10.2, D-021, D-024) |
| M7 | Rifinitura: redesign v2 ✅ (1.5.0); accessibilità, performance, schede multiple ⬜ |
| M8 | Assistente AI opzionale e integrazioni | ⬜ |

---

## Review indipendente — correzioni lato maker (D-025)

Stato ufficiale dei finding: solo nel Ledger su `origin/review/engineering`. Qui c'è soltanto l'avanzamento del lavoro del maker.

Dal 2026-11-13 i reviewer sono quattro (D-027): oltre ai `FW-REV` del Ledger esistono `FW-ARCH` (`ARCHITECTURE_AUDIT.md`, `TECHNICAL_DEBT.md`), `FW-UX` (`UX_AUDIT.md`, `UX_BACKLOG.md`) e `FW-PROD` (`PRODUCT_REVIEW.md`, `PRODUCT_BACKLOG.md`), tutti sullo stesso branch e non copiati qui. Alla data, nessun `FW-ARCH`/`FW-UX`/`FW-PROD` è stato affrontato dal maker.

Baseline su `2dac1ab` (2026-11-13): verdetto **MODIFICHE RICHIESTE**, otto finding da analisi statica; report `docs/reviews/2026-11-13-2dac1ab.md` pubblicato su `review/engineering` (`b09e7ca`).

Ciclo 1 (1.10.3, 2026-11-13) — per tutti: **correzione implementata, in attesa di verifica indipendente**. Scelte in D-026.

| Finding | Riprodotto dal maker | Correzione | Test |
|---|---|---|---|
| FW-REV-001 (P1) | sì, test JS con rete comandata | `queue.js`: si toglie solo l'operazione inviata | `tests/js/queue.test.mjs`, e2e `reliability` §8 |
| FW-REV-002 (P1) | sì, pytest | `set_tombstones` (migrazione 9) + confronto in `put_set` | `tests/test_edit_time.py`, `tests/test_migrations.py` |
| FW-REV-003 (P1) | sì, test JS | `sync.js`: piano per giorno → pasto → ingrediente | `tests/js/sync.test.mjs` |
| FW-REV-004 (P2) | sì, pytest con scrittura a metà export | `db.snapshot()` in `GET /api/backup` | `tests/test_api.py` |
| FW-REV-005 (P2) | sì, test JS con Keystore finto guasto | `platform.js`: rimozione solo a scrittura confermata | `tests/js/platform.test.mjs` |
| FW-REV-006 (P2) | sì, test JS + e2e | `logout.js`: ultimo invio, poi conferma esplicita | `tests/js/queue.test.mjs`, e2e `reliability` §9 |
| FW-REV-008 (P2) | sì, test JS | `sync.js`: la voce resta, avviso dedicato | `tests/js/sync.test.mjs` |
| FW-REV-007 (P3) | confermato leggendo doc e seed | `docs/TRAINING_PROGRAM.md` riscritto; nessuna migrazione | `test_seed_progressions_match_the_pdf_table` |

Ciclo 2 (1.10.4, 2026-11-13), dal report `docs/reviews/2026-11-13-5e333bd.md` — **correzione implementata, in attesa di verifica indipendente**. Scelte in D-028.

| Finding | Riprodotto dal maker | Correzione | Test |
|---|---|---|---|
| FW-REV-009 (P1), completa FW-REV-002 | sì, pytest (3 test falliti prima) | `app/workouts.py`: `edit_time` al millisecondo | `tests/test_edit_time.py` |
| FW-REV-010 (P2) | sì, test JS (6 falliti prima) | `platform.js`: eliminazione riletta e segno di uscita; `logout.js`: avvisi e conferma | `tests/js/platform.test.mjs`, `tests/js/logout.test.mjs` |

Ciclo 3 (1.10.5, 2026-11-13), da `UX_AUDIT.md`/`UX_BACKLOG.md` — **correzione implementata, in attesa di verifica indipendente**. Scelte in D-029.

| Finding | Riprodotto dal maker | Correzione | Test |
|---|---|---|---|
| FW-UX-001 (P2) | sì, e2e `ux` (fallisce sul codice precedente) | `shopping.js`: `removeWithUndo`; `util.js`: `takeById`/`putBack` | `tests/js/ui.test.mjs`, e2e `ux` |
| FW-UX-003 (P2) | sì, e2e `ux`: 30 pulsanti dentro le label | `shopping.js` + `app.css`: `.shoprow` | e2e `ux` |
| FW-UX-002 (P2) | confermato leggendo `ui.js` | `ui.js`: sosta unica e `tabKey`; `main.js`: tasti e fuoco. **Parziale**: nessun `tabpanel` | `tests/js/ui.test.mjs`, e2e `ux` |

Ciclo 4 (1.10.5, 2026-11-13), da `ARCHITECTURE_AUDIT.md`/`TECHNICAL_DEBT.md` — **correzione implementata, in attesa di verifica indipendente**. Scelte in D-030.

| Finding | Riprodotto dal maker | Correzione | Test |
|---|---|---|---|
| FW-ARCH-001 (P2) | sì: pytest con dati sentinella per v1–v4 conferma la matrice; il testo della conferma prometteva "tutti i dati" | `main.py`: `replaced`/`kept` nella risposta; `backup.js` + `settings.js`: conferma e messaggio; matrice in `docs/API.md` | `tests/test_restore_matrix.py`, `tests/js/backup.test.mjs`, e2e `ux` |
| FW-ARCH-002 (P2) | confermato leggendo il documento | `docs/ARCHITECTURE.md` riscritto, storico in fondo | nessun test automatico (documento) |

Ciclo 6 (1.10.7, 2026-11-13), dal report `docs/reviews/2026-11-13-439dc83.md` (chat 01) e dagli aggiornamenti UX (chat 03) — **correzione implementata, in attesa di verifica indipendente**. Scelte in D-032.

| Finding | Riprodotto dal maker | Correzione | Test |
|---|---|---|---|
| FW-REV-010 (P2), residuo | sì: uscita data per fatta e rientro al riavvio con memoria tornata scrivibile | senza revoca, eliminazione né marcatore l'uscita non si conclude (`keepToken()`); avviso corretto se la sessione è revocata | `tests/js/logout.test.mjs` (2 nuovi, falliti prima) |
| FW-UX-002 (P2), completamento | sì: 5 elenchi con `role=tab` senza pannello, più la giornata in Palestra | pannelli per diario, piano, abituali, promemoria; `choices()` per tema e giornata | `tests/js/ui.test.mjs`, `tests/e2e/ux.e2e.js` (ogni scheda di ogni vista) |
| FW-UX-001 (P2), più rimozioni | sì: la seconda rimozione toglieva l'"Annulla" della prima | `removalToast()`: "N voci rimosse · Annulla tutte"; un avviso semplice non porta via l'azione | `tests/js/ui.test.mjs` (4, 2 falliti prima), `tests/e2e/ux.e2e.js` |

Ciclo 5 (1.10.6, 2026-11-13), dal report `docs/reviews/2026-11-13-e014e0d.md` (chat 01) e dagli aggiornamenti UX (chat 03) e architettura (chat 02) — **correzione implementata, in attesa di verifica indipendente**. Scelte in D-031.

| Finding | Riprodotto dal maker | Correzione | Test |
|---|---|---|---|
| FW-REV-010 (P2), caso limite | sì, test JS: Keystore guasto + localStorage che non scrive → rientro silenzioso riprodotto | `platform.js`: sovrascrittura a vuoto se `clear()` non conferma, marcatore di uscita su due canali (localStorage + cookie WebView), avvio fail-closed senza memoria scrivibile; `logout.js`: tre esiti con avviso dedicato | `tests/js/platform.test.mjs`, `tests/js/logout.test.mjs` |
| Undo spesa in volo + 409 (verifica chat 01) | nessun difetto riprodotto: serie dei PUT, fusione e guardia sull'id reggono | nessuna (verifica con test) | `tests/js/store.test.mjs` (nuovo), `tests/js/ui.test.mjs` (toast unico) |
| FW-UX-002 (P2), completamento | sì, e2e `ux` esteso | `ui.js`: `tabs()` con `aria-controls`/`id`, nuovo `tabpanel()`; cablato in 6 viste + 2 schede inline; dashboard con mappa scheda → riquadro. Tema (preferenza) senza pannello, segnalato alla chat 03 | `tests/js/ui.test.mjs`, e2e `ux` |
| FW-ARCH-001 (P2), verifica runtime | sì: file con chiave violata a metà ripristino → prima risposta 500 | `main.py`: `IntegrityError` → 422, transazione già presente annulla tutto | `tests/test_restore_matrix.py` |

Non fatto in questo ciclo: deploy (lo schema 9 arriva sull'istanza in uso solo al deploy, con backup pre-migrazione automatico), APK `next` ricompilato, prova su telefono reale.

## M1 — Stabilizzazione, protezione dati, sicurezza

**Obiettivo**: nessuna perdita di dati possibile per cause tecniche; codice versionato; errori gestiti; scheda coerente col PDF. Nessun cambiamento visibile importante oltre ai fix.

Attività:
1. ✅ Repo git dedicato in `/opt/fitweek-app` + `.gitignore` + commit iniziale dello stato attuale (D-012).
2. ✅ `scripts/backup.sh` / `restore.sh` (backup API SQLite, verifica integrità, rotazione); prova di ripristino su container usa-e-getta; timer host (D-007 per i dettagli del volume).
3. ✅ Volume con nome esplicito, migrato via backup (D-007).
4. Backend: corpo malformato → 400; `compare_digest` su bytes; validazione Pydantic di `PUT /api/state` (tipi e limiti per ogni dominio); header di sicurezza (CSP `default-src 'self'`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: same-origin`); rate limit login (es. 5 tentativi/min + backoff); `session_epoch` per invalidare le sessioni al logout/"esci da tutti i dispositivi"; logging strutturato (JSON, senza dati personali); `TZ=Europe/Rome`.
5. Migrazione dati idempotente: correzione `b6` e `c5` (TRAINING_PROGRAM.md), applicata solo se i valori correnti sono quelli errati del seed; backup prima. Correzione di `seed.py`.
6. Frontend (fix mirati sul file esistente, previa formattazione leggibile): `esc()` su tutti i valori interpolati; URL video solo `https:`; Impostazioni + Logout raggiungibili da mobile; bozza allenamento (incluse data, durata, note) in localStorage con ripristino; gestione 409 recuperabile (ricarica server + riapplica bozza); articoli senza categoria visibili; conferma eliminazione pesata.
7. Test: `tests/` con pytest + httpx (auth, rate limit, 400/401/403/409/413, validazione, backup) eseguiti nell'immagine Docker; `scripts/check.sh` (syntax check + test).
8. README allineato (porta, volume, backup).

Dipendenze: autorizzazione per 1–3 e per il deploy finale.

Criteri di accettazione:
- [x] `git log` mostra il commit iniziale; `.env` non è tracciato.
- [x] Un backup automatico esiste, supera `PRAGMA integrity_check` e un ripristino su container usa-e-getta restituisce gli stessi conteggi.
- [x] Nessun endpoint restituisce 500 per input malformato (test).
- [x] Uno stato con tipi errati (es. `weight` stringa HTML) è rifiutato con 422 (test).
- [x] Dopo 5 login errati in 1 minuto le richieste successive ricevono 429 (test).
- [x] Dopo il logout il vecchio cookie riceve 401 (test).
- [x] Le risposte includono gli header di sicurezza e la SPA funziona con la CSP (verifica manuale + test header).
- [x] Le serie previste di `b6` e `c5` coincidono col PDF nel DB live dopo la migrazione; gli altri esercizi invariati (test sulla migrazione).
- [x] Ricaricando la pagina a metà compilazione di un allenamento, i valori inseriti sono ancora presenti.
- [x] Da smartphone (< 750 px) si raggiungono Impostazioni e Logout.
- [x] Dopo un 409 l'utente può recuperare senza perdere la bozza.
- [x] `scripts/check.sh` passa; healthcheck `healthy` dopo il deploy.

Esito (2026-11-09): 20 test pytest; 16 controlli e2e Playwright (viewport iPhone) su container usa-e-getta; migrazione provata su copia del DB reale; ripristino provato su container/volume usa-e-getta; deploy con volume `fitweek_data`, healthcheck `healthy`, b6/c5 corretti nel DB live. Da fare: prova manuale sul telefono reale.
Test previsti: pytest API; test della migrazione su copia del DB live; verifica manuale da telefono (checklist in PR).
Rischi: la CSP può rompere stili inline presenti in `app.js` (mitigazione: spostare gli inline style in classi, o `style-src 'self' 'unsafe-inline'` temporaneo dichiarato); migrazione volume (mitigazione: il vecchio volume non viene cancellato).

## M2 — Fondamenta frontend, design system, allenamento mobile ✅

Obiettivo raggiunto: apri l'app → "Inizia Giorno A · W1" → ogni serie è precompilata (ultima seduta o serie precedente) → un tocco su ✓ la salva e avvia il recupero.

Fatto:
- Frontend in ES modules (D-002), CSS a token, tema chiaro/scuro/automatico, routing con hash, nav mobile a 6 voci.
- Tabelle `workout_sessions`/`set_logs` con migrazione dei workouts del blob (D-003, D-004); API v1 idempotenti (D-005).
- Settimana del programma calcolata dalla data di inizio, modificabile da Impostazioni (D-006).
- Logger: stepper kg/rip, precompilazione, ✓ = serie salvata, annulla serie con un tocco, serie extra, cardio, note, termina con riepilogo (volume marcato "calcolato", confronto con la seduta precedente), annulla seduta, recupero di sedute (scelta giorno/settimana).
- Coda offline persistente; seduta e timer sopravvivono a ricariche e schermo spento.
- Import delle bozze non salvate della versione 1.1.
- Backup JSON v2 con sedute; ripristino lato server con backup automatico.
- Dashboard "Oggi": CTA allenamento, timeline del giorno, settimana con sedute fatte, media peso 7 gg (calcolata).
- Progressi: medie settimanali (calcolate), tabella carichi recenti, storico da API.

Criteri di accettazione:
- [x] Seduta registrabile con 1 tocco per serie quando si ripetono i carichi (e2e).
- [x] Nessuna perdita dati: ricarica a metà seduta e serie inserite offline (e2e).
- [x] Workouts del blob migrati con conteggi identici (test migrazione).
- [x] Tema chiaro e scuro verificati (e2e + screenshot).
- [ ] Lighthouse accessibilità ≥ 90: non misurato (label, contrasto e target ≥ 44–48 px curati a mano).
- [ ] Prova su telefono reale.

Parziale/rimandato: RIR/RPE (colonna presente, UI no), note per singolo esercizio, grafici carichi per esercizio (M3), schede multiple (M7), wake lock schermo (richiede HTTPS).

## M3 — Dashboard "Oggi" e progressi
Obiettivo: la dashboard risponde a "cosa faccio adesso". Timeline del giorno basata sulla routine (lavoro, pre-gym, palestra, cena); CTA allenamento; trend peso con media mobile 7 gg (marcata "calcolata"); misure aggiuntive; grafici carichi per esercizio; confronto settimane; frequenza allenamenti.
Accettazione: dati calcolati distinti visivamente dai registrati; grafici con alternativa tabellare.

### 1.7.0 (2026-11-10) — fatto
- Peso: grafico su asse temporale reale (prima i punti erano equidistanti anche con pesate irregolari), media mobile sui 7 giorni di calendario marcata "calcolata", riquadri ultima pesata / media / variazione dall'inizio.
- Costanza: griglia settimane del programma × giorni A/B/C (fatta, non fatta, oggi, in programma), senza toni di rimprovero.
- Carichi per esercizio: scelta dell'esercizio, serie più pesante per seduta (grafico dalla seconda seduta), carico massimo, volume calcolato in tabella.
- Logger: trofeo sulla serie che supera il carico massimo precedente (la prima volta non è un record) e riepilogo dei record a fine seduta.
- Affidabilità: la coda offline ritenta gli errori passeggeri del server (5xx, 429) invece di scartare la serie; al ritorno sull'app si aggiornano anche agenda e settimana; orario della palestra in dashboard letto dal promemoria.
- Spesa: "Spuntati → dispensa", dispensa ordinata per scadenza con evidenza entro 3 giorni.
- Sicurezza: CSP senza `'unsafe-inline'` (D-017).
- Test: e2e non più dipendenti dal giorno della settimana (2 controlli fallivano dal martedì alla domenica).

Verificato: 62 pytest, 14 test JS, 68 controlli e2e su container usa-e-getta. Non verificato: telefono reale. In produzione dal 2026-11-10 (container healthy, schema 6 invariato).
Restano per M3: misure aggiuntive oltre a peso e girovita, confronto tra settimane, grafico del girovita.

## M4 — Alimentazione, promemoria in app, riepilogo settimanale ✅

Richiesta utente 2026-11-09: "le giornate sono tutte organizzate, quindi dovrà esserci un promemoria per ogni evento rilevante".

Fatto:
- 34 promemoria predefiniti dalla routine (pranzo, spuntino/pre-palestra, palestra, cena, sonno, pesata mar/ven 08:00, spesa domenica 18:00), modificabili per giorno in Impostazioni (orario, titolo, attivo, elimina, nuovi personalizzati).
- Con l'app aperta: popup all'orario (solo il più recente scaduto nelle ultime 3 h, nessuna raffica), sospesi durante l'allenamento; "Più tardi" (15′), "Non oggi".
- Popup pasto: "Come previsto" dal piano (eredita la stima se coincide con un pasto abituale), pasti abituali con un tocco, testo libero con kcal facoltative, "Saltato".
- Popup pesata; popup palestra/spesa che portano alla schermata giusta.
- Agenda di oggi in dashboard con stato (fatto, saltato, posticipato, da registrare); completamento automatico quando il dato viene registrato.
- Diario pasti per settimana con totale teorico per giorno; pasti abituali modificabili con fonte dei valori (stima/etichetta/inserito).
- Riepilogo settimanale: calorie e proteine medie teoriche con copertura, pasti registrati/previsti, allenamenti e serie, peso medio.
- Backup v3 (pasti, abituali, promemoria).

Criteri di accettazione:
- [x] Ogni evento della routine ha un promemoria modificabile (test API).
- [x] Dal popup all'inserimento salvato in 1 tocco per i pasti abituali/previsti (e2e).
- [x] Nessun valore nutrizionale senza fonte; somme marcate come stime e con pasti senza valori dichiarati (test + e2e).
- [x] Posticipo e "non oggi" funzionanti (test + e2e).
- [ ] Notifiche a schermo spento: non possibili in una webapp HTTP → M6 (Capacitor).

## M4b — Pasto composto, catalogo, modifiche successive ✅ (1.6.0, 2026-11-09)
Richiesta utente: registrare primo, salsa, secondo e contorno della mensa e scegliere poi il momento (pranzo, cena, spuntino); poter modificare dopo qualsiasi valore con ricalcolo; abitudine di 2 pagnottine (~200 g) dopo la palestra.
Fatto: editor del vassoio con categorie del menu della mensa, quantità a passi di ½, "porto a casa" (secondo per cena, escluso dal pranzo e proposto dal popup della cena insieme al pane), totale live, scelta pasto e giorno; catalogo piatti che impara; modifica di pasti, pesate e sedute passate. Layout web a tutta larghezza.
Da fare: inserimento del menu del giorno (foto o testo) per precompilare il catalogo della giornata — solo con decisione esplicita, nessun servizio esterno.

## 1.8.0 (2026-11-10) — funzioni potenziate e schermate uniformate

Richiesta utente: potenziare le funzioni, rendere coerente l'aspetto, agenda "col puntatore live in base all'ora", API pubbliche dove utili, pasti inseriti a mano da ritrovare la volta dopo, sonno "nel calderone", riferimenti di proteine e calorie.

Fatto:
- **Oggi**: linea del tempo verticale con eventi distanziati in proporzione all'orario, puntatore "adesso" che scorre (aggiornato ogni 15 s), conto alla rovescia al prossimo evento, azione sull'evento successivo; riquadri 2×2 con calorie e proteine rispetto ai riferimenti scelti dall'utente, sonno e peso (un tocco per registrare); avviso degli alimenti in scadenza.
- **Sonno**: registrazione di ora di letto e sveglia, durata calcolata, media settimanale in Oggi, pannello in Progressi con grafico dell'orario di letto.
- **Pasti**: ricerca nel catalogo mentre si scrive, ricerca prodotti su Open Food Facts con porzione in grammi (D-018), pasti recenti riselezionabili con un tocco, "scrivi tu" che entra nel catalogo con i suoi valori.
- **Palestra**: RIR facoltativo dopo il ✓, nota per esercizio che resta tra le sedute, proposta "+ passo di carico" quando l'ultima volta tutte le serie hanno raggiunto il massimo delle ripetizioni (precompila soltanto: la scheda non cambia).
- **Spesa**: totale reale pagato per settimana con storico rispetto al budget, flusso "Spesa arrivata" (spuntati in dispensa, i ricorrenti restano in lista), articoli "ogni settimana".
- **Aspetto**: stesse intestazioni, riquadri e pulsanti in tutte le viste; moduli lunghi a comparsa; icone al posto di emoji e simboli; meno testo esplicativo.
- Schema 7 (solo tabelle nuove), backup v4.

Verificato: 72 pytest, 20 test JS, 89 controlli e2e (telefono e desktop, Open Food Facts simulato nei test; la chiamata reale è stata provata a mano dal container). Non verificato: telefono reale; qualità dei dati di Open Food Facts per i prodotti Esselunga.
Non fatto: importazione del sonno dall'orologio (D-019), prezzi reali per articolo, lista della spesa generata dal piano, grafico del girovita, confronto tra settimane.

## M4c — Stime nutrizionali personali (in parte coperta da D-018)
Sostituire le stime generiche con quelle dei prodotti reali (etichette Esselunga, secondi del lavoro se hanno etichetta). Nessun database esterno senza decisione esplicita.

## M5 — Spesa, dispensa, budget
Liste per settimana con storico; quantità numeriche + unità; prezzo stimato vs reale; spesa effettiva vs budget; dispensa con luogo e scadenze; generazione lista = fabbisogno piano − inventario; esportazione testo; nessuna integrazione Esselunga automatica (D-010).

## M6 — App Android con notifiche native ✅

Richiesta 2026-11-09: Samsung S25 Ultra, APK scaricabile dalla pagina web.

Fatto:
- Progetto Capacitor 6 (`mobile/`), build e firma in Docker (`scripts/build-apk.sh`), chiave in `/opt/fitweek-secrets`.
- L'app carica la webapp dal server (sempre aggiornata senza reinstallare); pagina offline inclusa se il server non è raggiungibile.
- Notifiche locali per tutti i promemoria abilitati, prossimi 14 giorni, senza quelle di oggi già registrate; riallineamento all'avvio, al ritorno in primo piano, dopo ogni registrazione e modifica dei promemoria.
- Tocco sulla notifica → popup giusto; tasto indietro Android (chiude popup, torna indietro, riduce a icona).
- Impostazioni: download APK (solo dopo login) con istruzioni Samsung; dentro l'app stato permessi, orari esatti, numero notifiche, notifica di prova.

Criteri di accettazione:
- [x] APK firmato scaricabile dalla webapp (e2e).
- [x] Notifiche programmate correttamente dai promemoria del server (test JS + e2e con bridge simulato).
- [ ] Prova su S25 Ultra reale: installazione, notifiche ad app chiusa, battery optimization Samsung.
- [ ] Uso fuori casa: richiede VPN o HTTPS pubblico protetto (decisione utente).

Non fatto: offline completo (registrare senza server: oggi la coda locale copre brevi cali di rete, ma l'app deve poter caricare la pagina), iOS. (L'aggiornamento dell'APK dall'app è arrivato con la 1.11.0.)

## 1.22.0 (2026-11-23) — comodità Android e web (tappa 8 di 8)

Solo frontend e build Android. D-047: scorciatoie tenendo premuta l'icona (Allenamento, Pasto, Pesata), notifica di fine recupero con l'app in secondo piano, tasti rapidi sul computer (`?` per l'elenco).

Piano delle 8 tappe del 2026-11-23 completato nel repository (1.15.0–1.22.0). Nulla in produzione oltre la 1.14.0; nulla provato su telefono o orologio reali.

## 1.21.0 (2026-11-23) — ciclo dei dati (tappa 4 di 8)

Richiede la migrazione 14 (una tabella). D-046: finestra "Stato dei dati" dall'indicatore in alto; un promemoria eliminato non torna più da una modifica più vecchia arrivata dopo.

## 1.20.0 (2026-11-23) — pasti, spesa e Oggi più rapidi (tappa 7 di 8)

Solo frontend. D-045: "Frequenti" e "Come l'ultimo pranzo/cena" nell'editor del pasto, pasti abituali in righe con finestra di modifica, spesa con gli spuntati in fondo al reparto, sonno profondo in Oggi.

## 1.19.0 (2026-11-23) — app FitWeek per l'orologio Wear OS (tappa 3 di 8)

D-044. Nuovo APK `fitweek-wear.apk` (stessa chiave, installazione a mano con adb) e plugin `WatchLink` nell'app del telefono: seduta avviata dal polso, battito ogni 1–2 s anche a schermo spento, serie confermata al polso con le ripetizioni corrette dalla corona, recupero che vibra alla fine. Compilato; **mai provato su un orologio**.

## 1.18.0 (2026-11-23) — palestra con una mano (tappa 6 di 8)

Solo frontend. D-043: serie con un tocco (ripetizioni proposte), dischi per lato dal menu dell'esercizio, schermo acceso durante la seduta, riepilogo da condividere come testo.

## 1.17.0 (2026-11-23) — battito dentro l'allenamento (tappa 2 di 8)

Richiede la migrazione 13 (una colonna). D-042.
- Curva del battito di ogni seduta, con le serie segnate; picco del battito per ogni serie nello storico; durante la seduta "picco ultima serie".
- Riepilogo di fine seduta con battito medio, massimo, picco più alto e curva; durata confrontata con l'ultima stessa giornata.
- HRV nel tempo in Progressi → Orologio.
- Corretti: battito non calcolato per sedute brevissime; battito che poteva sparire dal riepilogo appena calcolato.

## 1.16.0 (2026-11-23) — fondamenta grafiche (tappa 5 di 8)

Solo frontend, nessuna migrazione. Nato da un giro fotografico di tutte le viste (nuovo e2e `screens`): sul telefono le schede principali mostrano il nome solo di quella attiva e non escono più dallo schermo; le file di schede lunghe scorrono con una sfumatura e portano in vista la voce scelta; il piano dei pasti non fa più scorrere la pagina in orizzontale; i badge "calcolato/stima" non spezzano più le etichette; via i sottotitoli di riempimento, il totale doppio del diario e il secondo "Pasto" per oggi; la spesa non mostra "0,00 €" quando i prezzi non ci sono. Dettagli in `docs/DESIGN_SYSTEM.md` (Aggiunte 1.16.0).

## 1.15.0 (2026-11-23) — orologio più vivo, avvisi in tempo reale (tappa 1 di 8)

Richiesta dell'utente (D-041). Nel repository, **non in produzione**; richiede la migrazione 12 (due colonne, con backup automatico all'avvio).
- **In palestra** (app Android): battito dell'orologio nella testata della seduta, riletto ogni minuto: ultimo valore, media e massimo. Alla chiusura il battito della seduta si calcola subito e si aggiorna per 24 ore se arrivano altri campioni.
- **Nuovi dati dall'orologio**: HRV e SpO2 per giorno in *Progressi → Orologio*; pesate dalla bilancia (solo nei giorni senza pesata, mai a modifica).
- **Correzione**: un permesso tolto non cancella più i valori già salvati degli ultimi giorni.
- **Tempo reale**: una modifica fatta da un dispositivo compare sugli altri in meno di un secondo (webapp e app, stessa rete), senza ricaricare e senza toccare un campo in compilazione.
- **Non fatto**: lettura con l'app chiusa (motivo in D-041).

Verificato dal maker: 135 pytest, 142 test JS, 291 controlli e2e in 12 file (nuovo: `live`; `health` esteso). **Non verificato**: nulla su telefono (HRV, SpO2 e peso da Health Connect, flusso degli avvisi nella WebView Android); APK non compilato; migrazione 12 mai eseguita sul DB reale.

Prossime tappe (ordine concordato): 5 grafica comune, 2 battito dentro l'allenamento, 6 palestra a una mano, 3 app per l'orologio Wear OS, 7 pasti/spesa/Oggi, 4 ciclo dei dati e meno tocchi, 8 comodità Android e web.

## 1.14.0 (2026-11-17) — dati dall'orologio (Health Connect)

Richiesta dell'utente (D-040): l'Oppo Watch scrive con OHealth su Health Connect (verificato dall'utente); l'app Android legge da lì e invia al server. Nel repository, **non in produzione**; richiede la migrazione 11 (colonne e tabelle nuove, con backup automatico all'avvio).
- **Sonno**: notte per giorno di risveglio con le fasi; le notti scritte o eliminate a mano non vengono mai toccate.
- **Passi e battito a riposo** per giorno, nuova scheda *Progressi → Orologio*; **battito medio e massimo** di ogni seduta nello storico.
- **Impostazioni → App Android → Dati dall'orologio**: collegamento, cosa viene letto, ultima importazione, "Importa ora", permessi.
- **Server**: `GET/PUT /health-days`, `PUT /workout-heart/{seduta}`, fasi in `/sleep`, `heart` nelle sedute, backup v5.

Verificato dal maker: 128 pytest, 137 test JS, 282 controlli e2e in 11 file (nuovo: `health`, con Health Connect simulato), compilazione di un APK `next` di prova in una cartella temporanea con una chiave usa-e-getta (plugin Kotlin compilato, permessi e dichiarazioni di Health Connect nel manifest, minSdk 26). **Non verificato: nulla su telefono** (quali dati scrive davvero OHealth, permessi, ritardi); migrazione 11 mai eseguita sul DB reale.

## 1.13.0 (2026-11-16) — scheda modificabile, gestione per esercizio, calcoli

Richiesta dell'utente (D-039). Nel repository, **non in produzione**; richiede la migrazione 10 (una colonna, con backup automatico all'avvio).
- **Scheda**: in Palestra → Programma → Modifica si riordina, aggiunge, sostituisce e toglie (con Annulla); per esercizio nome, ripetizioni, serie per settimana, recupero, gruppo, video. Segnale "modificato" e ripristino dal PDF per esercizio o per giornata.
- **In seduta**: menu dell'esercizio con sostituisci/salta solo oggi, sposta, recupero; "Aggiungi esercizio a questa seduta"; tipo di serie con un tocco sul numero; obiettivo della prossima serie con "Usa".
- **Calcoli**: massimale stimato, record di quattro tipi in tempo reale e nel riepilogo, confronto per esercizio con l'ultima volta, serie settimanali per gruppo muscolare, scheda dell'esercizio con grafico (carico, massimale, volume).

Verificato dal maker: 117 pytest, 130 test JS, 263 controlli e2e in 10 file (nuovo: `program`). **Non verificato: nulla su telefono; migrazione 10 mai eseguita sul DB reale.**

## 1.12.1 (2026-11-16) — un solo APK

Decisione dell'utente (D-038): si distribuisce solo l'app autonoma. Pagina di download con un solo APK, `scripts/build-apk.sh` compila `next` per default, nome dell'app "FitWeek". Il deploy della 1.12.0 è stato fatto dall'utente il 2026-11-16 (backup `fitweek-pre-deploy-4f806da-20261116-193135.sqlite`, container healthy).

## 1.12.0 (2026-11-16) — proteine in polvere, giornata modificabile, copia locale, codice a barre

Richieste dell'utente (D-035, D-036, D-037). Nel repository, **non in produzione**: nessun deploy, nessun APK pubblicato.
- **Proteine**: polvere in Impostazioni (valori dell'etichetta, anche dal codice a barre), riga "Shaker di proteine" nella giornata solo se c'è un riferimento, popup con quanto manca, shaker (misurini, acqua o latte) e alimenti alternativi dal catalogo.
- **La giornata**: ogni voce già fatta o saltata si riapre nel suo editor (pasto → "Modifica pasto", pesata → correzione del valore di oggi, palestra → Progressi).
- **Editor del pasto**: due zone ("Nel piatto" / "Aggiungi") affiancate su schermo largo e a schede su telefono; calorie e proteine per voce, correggibili; totale unico e salvataggio sempre visibili; piatto nuovo con proteine.
- **Copia locale**: l'app autonoma risponde da sola senza rete con le modifiche in coda già visibili; abituali, promemoria e spese passano dalla coda.
- **Codice a barre**: scanner nell'app Android, codice scrivibile ovunque, dati da Open Food Facts.
- **Server**: `GET /sync/snapshot`, `GET /food-barcode/{codice}`, `meal_id` nell'agenda, `profile.proteinPowder`, controllo dell'orario di modifica su abituali, catalogo, promemoria e spese. Nessun cambio di schema.

Verificato dal maker: 113 pytest, 117 test JS, 235 controlli e2e in 9 file (2 nuovi: `protein`, `localfirst`), compilazione di un APK `stable` di prova in una cartella temporanea (plugin `BarcodeScan`, nessun permesso CAMERA). **Non verificato: nulla su un telefono reale** (scanner, copia locale nell'APK); la chiamata vera a Open Food Facts per codice non è stata eseguita (nei test è simulata).

## 1.11.1 (2026-11-13) — uscita non conclusa con token non migrato

FW-REV-010, residuo trovato dalla chat 01 nel report `2026-11-13-24f1a8b.md` (verdetto MODIFICHE RICHIESTE): riprodotto, **correzione implementata, in attesa di verifica indipendente** (D-034). Test: 3 nuovi in `tests/js/logout.test.mjs`, il primo fallito prima della correzione. Solo frontend.

## 1.11.0 (2026-11-13) — l'app Android si aggiorna da sé

Richiesta dell'utente (D-033). L'app (canali `stable` e `next`) rileva che sul server c'è un APK più recente dello stesso canale, lo dice con un avviso e in *Impostazioni → App Android*, e al tocco lo scarica, ne verifica l'impronta e apre l'installatore di Android (che chiede conferma). Nessuna API nuova, nessun cambio di schema. Verificato: 105 pytest, 101 test JS (13 nuovi in `tests/js/update.test.mjs`), 179 controlli e2e (5 nuovi nel file `native`, con bridge simulato), compilazione dei due APK con il plugin `AppUpdate` e il permesso `REQUEST_INSTALL_PACKAGES`. **Non verificato: nulla su un telefono reale.** Stato: nel repository, **non in produzione**; le app già installate vanno aggiornate a mano una volta (non hanno ancora il plugin).

## 1.10.7 (2026-11-13) — uscita non conclusa, schede e opzioni, annullo di più rimozioni

Residuo di FW-REV-010 (l'uscita non si conclude se non c'è revoca, eliminazione né marcatore), FW-UX-002 completato su ogni `role=tab` con `choices()` per tema e giornata, FW-UX-001 con più rimozioni annullabili insieme: vedi la sezione "Review indipendente" in cima e D-032. Nessun cambio di schema né di API. Stato: nel repository, **non in produzione**; APK `next` da ricompilare (solo frontend: non dipende dal deploy).

## 1.10.6 (2026-11-13) — caso limite dell'uscita, schede complete, ripristino atomico

FW-REV-010 (rientro silenzioso quando Keystore e memoria del dispositivo falliscono insieme: uscita fail-closed su tre livelli), verifica con test dell'undo della spesa durante salvataggio in volo e 409 (nessun difetto), FW-UX-002 completato (associazione `aria-controls`/`tabpanel` in tutte le viste) e FW-ARCH-001 (file di backup malformato → 422 con annullamento completo, prima 500): vedi la sezione "Review indipendente" in cima e D-031. Nessun cambio di schema. Stato: nel repository, **non in produzione**; APK `next` da ricompilare dopo il deploy.

## 1.10.5 (2026-11-13) — finding UX della chat 03

FW-UX-001 (rimozione annullabile in lista e dispensa), FW-UX-003 (riga della lista senza pulsanti nella label), FW-UX-002 (schede da tastiera; collegamento scheda–pannello non fatto): vedi la sezione "Review indipendente" in cima e D-029. Poi FW-ARCH-001 (il ripristino dichiara cosa sostituisce e cosa lascia: due campi in più nella risposta, nessun cambio di comportamento) e FW-ARCH-002 (`docs/ARCHITECTURE.md` riscritto sul codice): D-030. Nessun cambio di schema. Stato: nel repository, **non in produzione**; APK `next` da ricompilare.

## 1.10.4 (2026-11-13) — correzioni della seconda review

FW-REV-009 (orari delle modifiche al millisecondo) e FW-REV-010 (uscita che non si dà per riuscita se non lo è): vedi la sezione "Review indipendente" in cima e D-028. Nessuna funzione nuova, nessun cambio di schema. Stato: nel repository, **non in produzione**; APK `next` da ricompilare dopo il deploy.

## 1.10.3 (2026-11-13) — correzioni della prima review indipendente

Otto finding del reviewer (FW-REV-001…008) corretti con test di riproduzione: vedi la sezione "Review indipendente" in cima e D-026. Nessuna funzione nuova. Stato: nel repository, **non in produzione**.

## 1.10.2 (2026-11-12) — token nel Keystore, sessioni a scorrimento, backup fuori disco, scheda "Adesso" e lista dal piano

Completamento del piano di consolidamento (D-024):

Fatto e verificato su container usa-e-getta (85 pytest, 44 test JS, 136 controlli e2e in 6 file):
- **Sicurezza e sessioni**: token dell'app autonoma custodito nell'Android Keystore (`SecureTokenPlugin.java`, AES-256-GCM) con migrazione automatica da `localStorage` e pulizia completa all'uscita (token, cache locale, coda e modifiche non inviate); rinnovo automatico a scorrimento dopo 24 h (`last_seen_at`, `X-Renewed-Token` / cookie); elenco dei dispositivi collegati e revoca singola (`GET /api/v1/sessions`, `DELETE /api/v1/sessions/{id}`); avviso `#http-warning` sulla schermata di accesso quando l'indirizzo è `http://`; guida completa in `docs/SECURITY.md` e checklist per S25 Ultra in `docs/ANDROID_CHECKLIST.md`.
- **Backup cifrato fuori disco**: `scripts/backup-offsite.sh` cifra (AES-256-CBC + PBKDF2) l'ultimo backup SQLite verificato e la chiave di firma dell'APK (`/opt/fitweek-secrets`), trasferisce verso `OFFSITE_DEST` (cartella montata o `scp`), verifica l'integrità (SHA-256 + prova di decifratura su archivio temporaneo) e supporta `--restore`.
- **Oggi — scheda "Adesso"**: `pickNowFocus()` in `static/js/timeline.js` mostra in cima a Oggi l'unica azione non completata in corso o imminente (−30 min … +90 min) senza duplicare il pulsante della palestra e nascondendosi durante una seduta aperta.
- **Dal piano alla dispensa alla lista**: quantità numerica `amount` + `unit` su lista spesa e dispensa (schema 8, migrazione additiva con estrazione dalle stringhe esistenti); ingredienti strutturati per giorno in `Pasti → Piano` (senza secondi per le cene lun–ven, coperti dal lavoro); pulsante `"Genera dal piano"` in `Spesa → Lista` con finestra di conferma che calcola `fabbisogno − dispensa non scaduta` nella stessa unità e lascia vuoto il prezzo se non già inserito dall'utente.

## 1.10.1 (2026-11-12) — consolidamento: nessuna perdita di dati, conflitti, notifiche

Richiesta utente: prima un prodotto stabile, poi nuove funzioni. Dettagli in D-022 e D-023.

Fatto e verificato su container usa-e-getta (83 pytest, 35 test JS, 128 controlli e2e in 6 file):
- App autonoma: tempo massimo sulle richieste, pulsante "Lavora offline" dopo 2,5 s, rientro in linea automatico.
- Palestra: esercizio completato solo su conferma, "Togli serie" accanto a "Serie extra".
- Coda e stato: nessuna scrittura scartata per errori del server; rifiuti in "Modifiche non inviate"; avviso a memoria piena.
- Conflitti: `X-Edited-At` su serie, pasti, sonno e note; avviso quando la stessa voce è cambiata su due dispositivi; scheda fusa per esercizio; una pesata per giorno; stato riletto al rientro.
- Notifiche: "Più tardi" riprogramma la notifica; le notifiche esistenti non vengono più cancellate prima di averne programmate di nuove.
- Test: nuovo `reliability.e2e.js`; `native.e2e.js` non dipende più dall'ora; attesa dopo l'avvio del container (Chromium annullava i caricamenti con `net::ERR_NETWORK_CHANGED`).

Stato del rilascio: in produzione dal 2026-11-12 (deploy `cd20548`, backup `pre-deploy-cd20548`, container healthy, schema 7 invariato). APK `next` 1.10.1 ricompilato dopo il deploy, con tutte le voci qui sopra. Regola per il futuro: se le pagine usano qualcosa di nuovo del server (qui l'intestazione `X-Edited-At`), l'APK va compilato dopo il deploy.

Da fare (in ordine): prova su S25 Ultra con checklist; token nel Keystore, rinnovo e elenco dispositivi, `docs/SECURITY.md` (serve la scelta su HTTPS); backup fuori dal server (serve la destinazione); scheda "Adesso" in dashboard; lista della spesa generata dal piano.
Non coperto: `X-Edited-At` per le modifiche alle sedute (`PATCH`/`DELETE`); notifiche oltre i 14 giorni senza aprire l'app.

## 1.10.0 (2026-11-11) — interfaccia a schede (design system v3)

Implementato e verificato (pytest 78, test JS, e2e Playwright dei 5 file) su container usa-e-getta. In produzione (verificato il 2026-11-12: `/api/health` risponde `1.10.0`, schema 7).

- Schede orizzontali in ogni vista (`tabs()`), niente elementi sovrapposti, Oggi a tutta altezza su desktop.
- Pasti: striscia dei 7 giorni + riepilogo del giorno; piano a griglia settimanale; abituali per momento del giorno.
- Spesa: Lista (categorie in colonne con subtotale) / Dispensa / Spese (colonne + tabella).
- Progressi: Peso / Allenamento / Sonno; grafici a linea disegnati alla larghezza reale.
- Impostazioni: Generale / Promemoria / App Android / Dati e accesso.
- Test: `workout.e2e.js` ora sceglie sempre il Giorno A (prima falliva nei giorni di palestra B/C). Nota: i test e2e restano sensibili all'orario a cavallo della mezzanotte (promemoria alle 23:57/23:59, date calcolate in UTC tra le 00:00 e le 01:00).

## 1.9.0 (2026-11-10) — app Android autonoma, tappa 1 di 2

Richiesta utente: app che funziona da sola e sincronizza con il server nei due sensi, poi un modello IA sul telefono (Google AI Edge) per leggere il menu della mensa.

Tappa 1, fatta: vedi D-021. APK di prova `mobile/dist/fitweek-next.apk` (canale `next`), scaricabile da Impostazioni → App Android nella webapp.
Verificato: 78 pytest, 29 test JS, 103 controlli e2e, compreso un percorso completo "accesso → serie e pesata senza rete → riavvio senza rete → modifica da un altro dispositivo → ritorno online e fusione". Non verificato: l'APK su un telefono vero.
Prova richiesta all'utente (S25 Ultra): installazione accanto all'app attuale, accesso, una serie e una pesata in modalità aereo, chiusura e riapertura dell'app, ritorno in Wi-Fi, notifica di prova.

Tappa 2, da fare dopo la conferma della tappa 1: plugin nativo con LiteRT-LM (Gemma scaricato dall'utente) e funzione "menu della mensa" con proposte da confermare; modulo spento di default (regola 7).

## M7 — Rifinitura
Accessibilità completa, performance, schede multiple / nuovo programma dopo le 8 settimane, sonno (registrazione leggera, opzionale).

## M8 — Assistente AI opzionale
Modulo isolato, disattivato di default, provider configurabile da env, consenso per invio dati con anteprima, sole proposte (D-009): pianificazione settimanale, riepilogo, pasti compatibili con la dispensa, lacune nei dati.

---

## Quick win (alto valore, basso rischio) — candidati per l'inizio di M1

1. `.gitignore` + repo dedicato + commit iniziale.
2. Correzione progressioni `b6`/`c5` (seed + migrazione idempotente).
3. Bozza allenamento in localStorage.
4. Impostazioni/Logout nella bottom nav mobile.
5. 400 invece di 500 su input malformato; `compare_digest` su bytes.
6. Header di sicurezza.
7. Escape completo delle interpolazioni + solo `https:` per i video.
8. `TZ=Europe/Rome` nel compose.
9. README allineato alla configurazione reale.
