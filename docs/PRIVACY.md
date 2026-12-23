# Dati e privacy — FitWeek

Cosa raccoglie l'app, dove lo tiene e a chi lo manda. Descrive il codice della versione 1.27.0 (piano §13, F7). Se
cambia un flusso di dati, questo file va aggiornato nello stesso lavoro.

## In breve

Nell'app: Impostazioni → Dati e accesso → Privacy e informazioni (riassunto, versione, licenze) e Diario dell'app.

- I dati stanno **sul server che configuri tu** (il tuo, in casa o dove lo installi) e in una copia sul telefono.
  Con "Usa senza server" (dalla 1.28.0) stanno **solo sul telefono** e non vanno da nessuna parte finché non esporti
  un backup. Dalla 1.35.0 l'app ne scrive da sola una copia a settimana in `Download/Adnixus` sul telefono (le ultime
  4): è un file leggibile da chi ha accesso al telefono o alla sua cartella Download, e lo segue se la sincronizzi
  con un servizio cloud.
- L'app non manda nulla a servizi di terzi: niente pubblicità, niente analisi d'uso, niente account esterni. Unica
  eccezione, solo nell'app pubblica Adnixus scaricata da GitHub (dalla 1.38.0): una volta al giorno chiede a GitHub
  il numero dell'ultima versione (sotto, "Aggiornamenti dell'app"); si spegne in Impostazioni.
- Le integrazioni (orologio, Health Connect) sono spente finché non le accendi, e leggono solo i dati elencati sotto.
- Esportare e ripristinare: Impostazioni → Dati e accesso (backup completo JSON, storico CSV) e Impostazioni →
  Programma (file del programma `fitweek.program`).

## Dove stanno i dati

| Dove | Cosa | Per quanto |
|---|---|---|
| Server configurato (SQLite, `/data/fitweek.sqlite`) | Profilo, programmi, sedute e serie, note per esercizio, pesate, sonno, promemoria, dati dall'orologio, diario dell'app; dati alimentari legacy delle versioni fino alla 1.22 | Finché non li elimini; il diario dell'app 30 giorni |
| Backup sul server (`/opt/backups/fitweek/`, prima di ogni migrazione e con `scripts/backup.sh`) | Copia del database | Finché l'amministratore non li rimuove |
| Telefono / browser (`localStorage`) | Copia delle letture (`fitweek.cache.v1:*`), modifiche non ancora inviate (`workoutQueue`, `statePending`), modifiche rifiutate (`rejected`, `stateRejected`), seduta in corso (`workoutEdits`, `workoutDrafts`, `restTimer`), preferenze (`prefs`, `theme`), indirizzo del server (`server`), diario dell'app non ancora inviato (`applog`, al massimo 1000 voci), battito dall'orologio della seduta (`watchHeart`) | Fino all'uscita dall'account, che li elimina (`static/js/logout.js`) |
| Telefono, solo app (SQLite `fitweek`, dalla 1.27.16) | Storico completo delle sedute con le serie, copiato dal server (D-097) | Fino all'uscita, che lo svuota |
| Telefono, solo app senza server (SQLite `fitweek`, tabelle `local_doc` e `local_session`, dalla 1.28.0) | Tutto: profilo, programmi, sedute e serie, note, promemoria, sonno e dati dall'orologio (D-100). Il diario dell'app resta in `localStorage` e non viene inviato | Finché non disinstalli l'app o ne cancelli i dati da Android: nessuna copia altrove, salvo i backup che esporti e, dalla 1.35.0, la copia settimanale in `Download/Adnixus` (ultime 4, restano anche dopo la disinstallazione) |
| Android Keystore (solo app) | Token di accesso, cifrato | Fino all'uscita |
| Cookie del browser (solo webapp) | Sessione firmata | Fino all'uscita o alla scadenza |

## Cosa va al server

Tutto ciò che registri nell'app (serie, sedute, programmi, pesate, sonno, note, promemoria), con l'orario della
modifica e un identificativo casuale del dispositivo (`X-Client-Id`) per gli avvisi in tempo reale. Il server non
inoltra nulla altrove.

**Collegare un telefono usato senza server** (1.30.0, D-105): solo quando lo scegli, l'intero backup del telefono va
al server indicato, una volta, più le modifiche fatte durante il trasferimento. Il server tiene un proprio
identificativo casuale e un contatore dei ripristini, che il telefono confronta a ogni avvio.

**Diario dell'app** (D-067, dettagliato dalla 1.40.0, D-117): errori JavaScript, avvisi, richieste fallite e lente
(metodo, percorso, codice, durata), avvio con versione, user agent e durata fino alla prima schermata, eventi
dell'aggiornamento, come lavora l'app senza rete (D-090) e **cosa fai nell'app**: schermate e finestre aperte, pulsanti
toccati (il loro testo, mai quello che scrivi nei campi), sedute iniziate, concluse o eliminate, **serie con i loro
valori** (esercizio, kg, ripetizioni, tipo, RIR, nota), scelte della seduta, pesate, sonno, modifiche al programma e
alle preferenze, file salvati, backup e ripristini, collegamento al server. Nell'app Android anche i messaggi della
console e i log nativi: eventi ed errori dei componenti nativi, eventuali chiusure per errore e le righe di avviso e di
errore del registro di sistema (logcat) **del solo processo dell'app**, senza permessi speciali. Serve a capire cosa
succede sul telefono senza che tu lo debba descrivere. Non registra mai token, password né segreti: prima di essere
salvato ogni testo viene ripulito da token, password e credenziali negli indirizzi. Va **solo al server a cui l'app è
collegata** (il tuo), resta lì 30 giorni ed è fuori dal backup; **l'app senza server non lo manda a nessuno** e lo
tiene sul telefono. Si vede in Impostazioni → Dati e accesso → Diario dell'app.

## Integrazioni facoltative

- **Health Connect** (app Android, solo con "Orologio" acceso in Cosa segui e il permesso concesso in Android): legge
  sonno con le fasi, passi, battito a riposo, HRV, SpO2, battito durante le sedute e pesate della bilancia. Al server
  vanno solo valori riassunti per giorno o per seduta. Nessuna caloria bruciata, nessuna soglia sul battito.
- **App per l'orologio Wear OS** (installazione a mano): scambia con il telefono serie, recupero e battito della
  seduta in corso, direttamente via Bluetooth (Data Layer di Google).
- **Video degli esercizi**: un link `https` che si apre nel browser; l'app non contatta il sito finché non lo tocchi.
- **Chat esterna per convertire un programma** (F4): l'app ti dà il testo da copiare; sei tu a incollarlo nella chat
  che scegli, con il PDF. L'app non manda nulla alla chat.

## Aggiornamenti dell'app

L'app Android chiede al **tuo server** se c'è un APK più recente (`/api/v1/app/android`), all'apertura e ogni ora in
background su rete non a consumo (D-066). Scarica l'APK solo da lì e ne verifica l'impronta; l'installazione la
conferma sempre Android.

L'**app pubblica Adnixus** (`app.adnixus`, scaricata dalle release di GitHub, D-115) non ha un server da cui
aggiornarsi: al massimo una volta al giorno, con l'app aperta, chiede a `api.github.com` l'ultima release del
repository pubblico `Giggi-98/fitweek-app`. La richiesta non contiene nessun tuo dato; GitHub vede, come per ogni
richiesta, l'indirizzo IP e il tipo di browser (informativa di GitHub). Se c'è una versione più recente l'app lo dice;
il file si scarica solo se tocchi "Aggiorna", da `github.com`, e si installa solo se l'impronta SHA-256 coincide con
quella pubblicata da GitHub. Impostazioni → App Android → "Cerca aggiornamenti su GitHub" spegne il controllo
automatico.

## Cosa non fa

- Nessun servizio di terzi per analisi, pubblicità o crash report.
- Nessuna funzione alimentare attiva (D-049): i dati legacy restano sul server, esportabili, finché non li archivi.
- Nessun suggerimento medico né obiettivi calcolati sul corpo: i riferimenti li scegli tu.

## Limiti noti

- Tra telefono e server, in rete locale, il traffico è HTTP non cifrato finché non c'è un reverse proxy HTTPS
  (`docs/SECURITY.md`).
