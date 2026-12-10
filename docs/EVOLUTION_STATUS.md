# Stato del piano di evoluzione — FitWeek

Risposta a `docs/EVOLUTION_PLAN.md`, aggiornata al **2026-12-10, versione 1.30.2** (incarico 01 "Fondamenta" concluso nel
codice; passaggio di consegne per la UI in `docs/UI_HANDOFF.md`). Per chi ha scritto il piano (o
per un'altra IA) che deve sapere con precisione cosa è stato fatto, cosa no e cosa serve decidere. Le fonti di
dettaglio sono `docs/ROADMAP.md` (una riga per incremento, con le verifiche eseguite) e `docs/DECISIONS.md`
(D-048…D-107, una decisione per incremento). Gli stati seguono il piano §11.4: *implementato*, *verificato
automaticamente*, *provato sul dispositivo*, *rilasciato*. Si dichiara solo ciò che è stato eseguito davvero.

## In una riga per fase

| Fase | Stato | Cosa resta |
|---|---|---|
| F0 Contesto e storage | ✅ chiusa | — |
| F1 Solo allenamento, dati legacy protetti | ✅ chiusa, rilasciata | — |
| F2 Archivio locale e avvio senza server | ✅ chiusa nel codice, provata sul telefono (APK di prova) | rilascio |
| F3 Programmi generici | ✅ chiusa, rilasciata | — |
| F4 Import/export programmi | ✅ chiusa, rilasciata | — |
| F5 Allenamento potenziato | ✅ chiusa, rilasciata | prova sul telefono dei singoli punti |
| F6 Server facoltativo e sincronizzazione | 🔄 implementata, provata in parte sul telefono, non rilasciata | deploy, prova dell'unione e di più dispositivi, schermata dei conflitti (fase grafica) |
| F7 Pronta per altre persone | 🔄 metà | inglese, licenza, testi della scheda dell'autore nell'APK, canale di distribuzione |
| F8 Restyling grafico | ⏸ fermo per scelta dell'autore | aspetta il prompt con i binari |

Server in produzione e APK `next` pubblicato: **1.28.0** (deploy del 2026-12-10). Codice su `main`: **1.30.2**, non
ancora rilasciato. Test alla 1.30.2: 235 pytest, 265 test JS, 18 file e2e Playwright (ultimo giro completo, alla
1.29.1: 336 PASS; poi i file toccati, elenco in `docs/UI_HANDOFF.md` §8).

## Cosa è stato fatto, per fase

### F0 — chiusa
- Inventario e mappa dei dati: `docs/F0_CONTEXT.md`. Fixture di migrazione con 260 sedute (`tests/legacy_fixture.py`).
- **Prova dello storage sul telefono reale** (Samsung S25 Ultra, Android 17), 7 passi su 7: scrittura, transazione
  fallita annullata, dati presenti dopo l'arresto forzato, migrazione, esportazione, ripristino, 50.000 serie in
  2,1 s e lettura indicizzata in 33 ms. Scelta: `@capacitor-community/sqlite` 6.0.2 (D-096).

### F1 — chiusa (1.23.0–1.23.5)
- Pasti, spesa, dispensa e proteine fuori dal frontend; API e tabelle restano sul server in sola lettura (scritture
  410), esportabili, mai cancellate (D-049, D-051).
- Installazione nuova senza dati dell'autore (D-050) e senza la sua scheda (D-058); peso, sonno e orologio
  facoltativi (D-052).

### F2 — quasi chiusa
- 1.27.16 (D-097): archivio SQLite sul telefono con **tutto** lo storico delle sedute (prima solo le ultime 200).
  *Provato sul telefono*: dopo l'arresto del processo l'archivio ha le stesse 13 sedute del server.
- 1.28.0 (D-100): **"Usa senza server"** nella schermata d'accesso. `static/js/localserver.js` risponde a tutte le
  richieste dell'API dal telefono con le stesse forme del server (stato con versione e 409, `/today` con calendario,
  rotazione e pausa, sedute, serie, battito, settimana del programma, backup v5, ripristino); dati nelle tabelle
  `local_doc` e `local_session`, una transazione per richiesta. Backup con la finestra "Salva" di Android (plugin
  nativo `FileSave`, Storage Access Framework, nessun permesso), ripristino da file. Senza server nessuna chiamata
  di rete (verificato dall'e2e `nosrv`).
- **Manca**: la prova dell'uso senza server su un telefono; il passaggio "senza server → server" è F6.

### F3 — chiusa (17 incrementi, 1.24.0–1.27.9)
Giorni della palestra scelti (D-053), rotazione libera (D-054), durata (D-055), pausa (D-056), fine del programma con
scelta dell'utente (D-057), nomi delle giornate (D-059), più programmi (D-060), fotografia del programma nella seduta
(D-061), storico collegato tra esercizi (D-062), stesso esercizio due volte (D-063), versioni del programma (D-064),
giornate saltate (D-065), duplicare una giornata (D-083), ordine delle giornate (D-086), bozza dell'editor (D-087),
copia di una settimana (D-089).

### F4 — chiusa (1.26.0–1.27.15)
Formato `fitweek.program` v1 e v2 con superserie (`static/js/workout/programformat.js`, specifica in
`docs/PROGRAM_FORMAT.md`), kit per la chat (schema + esempio + prompt), importatore con anteprima e limiti dichiarati,
export, aggiornamento del programma in uso con le differenze (D-069), punti da verificare collegati all'esercizio
(D-088). Scelta diversa dal piano §6: la correzione *prima di salvare* si fa sul testo ("Correggi il testo"), le
correzioni fini nell'editor dopo l'importazione, invece di un secondo editor dentro l'anteprima (D-095).

### F5 — chiusa (1.26.3–1.27.17)
Tutti i punti del piano §7: duplicare un programma e storico CSV (D-070), allenamento libero (D-071, D-077), passo del
peso per esercizio (D-072), confronto tra periodi (D-073), istruzioni per esercizio (D-074), precedente del movimento
o della stessa giornata (D-075), obiettivo della serie spiegato e disattivabile (D-076), regola dell'obiettivo per
esercizio con i programmi importati senza obiettivi (D-093), superserie (D-078), vibrazione e schermo acceso come
preferenze (D-079), calendario delle sedute (D-082), kg di un manubrio e ripetizioni per lato (D-091), kg/lb con i
dati sempre in kg (D-094).
In più, su richiesta dell'autore: **battito di ogni serie** dall'orario in cui è segnata (picco, partenza, recupero
in 60 s) e del singolo esercizio nel tempo (D-098). *Provato sul telefono* con i dati veri: nella seduta del 7/12,
17 serie con il loro battito.

### Incarico 01 "Fondamenta" (1.29.0–1.30.2, D-101–D-107)
- Serie con id stabile e tempi distinti (segnata, dichiarata, ultima modifica): una correzione non sposta la serie né
  il suo battito (D-101).
- Logger fuori ordine: scelte della seduta salvate nella seduta (Dopo, Salta oggi, sostituzione dopo alcune serie,
  ordine, serie extra), serie già fatta con orario dichiarato o sconosciuto, recupero legato alla sua serie, comandi
  dell'orologio con l'id della seduta (D-102).
- Scrittura sul telefono prima dell'invio: validazione uguale a quella del server (fixture comune), coda in SQLite che
  sopravvive all'arresto, errore del telefono distinto da "offline" (D-103).
- Primo avvio guidato: modello, ripresa, completamento senza doppioni; **nessuna schermata** (D-104).
- F6: collegamento di un telefono senza server a un server vuoto o con dati (unione), identità e generazione del
  server, credenziali scadute e server ripristinato che sospendono solo l'invio, scollegamento che tiene i dati,
  sedute aperte su più dispositivi con passaggio di conduzione (D-105, D-106).
- Ripristino sul telefono con copia recuperabile e verifica; migrazioni 17–18 provate sulle 260 sedute della fixture;
  `docs/COMPATIBILITY.md`; APK di prova con un altro id (D-107).

### F6 — implementata, non rilasciata
Vedi sopra. Prova nativa del 2026-12-10 sul Samsung S25 Ultra (Android 17) con l'APK di prova `app.fitweek.test` 1.30.2,
installato via adb accanto all'app vera (non toccata) e disinstallato alla fine; server di prova usa-e-getta, poi
tolto. WebView guidata via adb, arresto del processo con `am force-stop`. **11 controlli su 11 passati**: archivio
SQLite nativo con coda durevole; seduta senza server con serie e "Dopo"; dopo l'arresto forzato stessa seduta, stesso
id della serie, "Dopo" ancora lì; collegamento al server vuoto con stessa seduta, stessi id e stessa revisione; serie
segnata con il server e arresto subito dopo, arrivata al server alla riapertura; accesso scaduto (sessioni revocate
sul server): si continua, "Invio sospeso", la serie parte dopo il nuovo accesso; server ripristinato: invio sospeso;
scollegamento con le 3 serie rimaste sul telefono; nessun errore JavaScript.
Restano: deploy della 1.30.x, prova sul telefono dell'unione con un server che ha dati e di più dispositivi, schermata di confronto dei conflitti
(oggi le copie in conflitto compaiono nello storico come sedute in più), fusione campo per campo dello stato.

### F7 — a metà (1.27.0–1.27.1)
Fatti: `docs/INSTALL.md`, `docs/PRIVACY.md`, `docs/RECOVERY.md`, diagnostica da copiare, "Primi passi" con il programma
vuoto, privacy e licenze nell'app, sezione rilascio e distribuzione in `docs/DEPLOYMENT.md`.
**Decisioni dell'autore che servono**: licenza del codice; se togliere dall'APK i testi della sua scheda (focus,
cardio, battiti del PDF) spostandoli nei suoi dati; canale di distribuzione pubblico (oggi l'APK si scarica solo dal
proprio server). Poi la traduzione in inglese.

### F8 — ferma
L'autore ha scelto: dopo F2, stile **sportivo e deciso** (scuro, contrasti forti, un accento acceso), **allenamento al
centro** (schede: Allenamento, Storico/Progressi, Programma; peso, sonno, promemoria e orologio secondari), prima un
**prototipo** delle schermate principali a 390 px da approvare. Ha chiesto di fermarsi finché non prepara un prompt con
i binari.

## Vincoli tecnici che il prompt grafico deve rispettare

- Nessuna build e nessun framework: ES modules nativi, CSS a token (`static/css/tokens.css`, `app.css`), icone Lucide
  (`static/js/icons.js`). Design system attuale: `docs/DESIGN_SYSTEM.md`.
- CSP senza `unsafe-inline`: **niente attributo `style`** nell'HTML generato (c'è un test); le misure dinamiche passano
  da `data-pct-h`/`data-pct-w`/`data-vars`.
- Orari sempre a 24 ore, niente `type="time"`/`type="date"` nativi per i dati frequenti.
- Mobile-first (390 px), con la stessa app anche su computer (≥ 1280 px); tema chiaro e scuro.
- Accessibilità già presente da non perdere: schede con `role=tab`/`tabpanel`, scelte con `radiogroup`, mai un
  pulsante dentro una `label`, rimozioni annullabili dal toast invece di conferme.
- I test e2e cliccano per selettori (`[data-tab=…]`, `[data-view=…]`, `[data-start]`, `[data-check]`…): un restyling
  che sposta i pannelli aggiorna anche i test.
- Viste oggi: Oggi (`views/dashboard.js`), Palestra con la seduta (`views/training.js`), Progressi
  (`views/progress.js`), Impostazioni (`views/settings.js`); finestre in `<dialog>`.

## Verifiche su telefono e orologio

Provati sul telefono reale (2026-12-10): notifiche e sveglie esatte, aggiornamento dell'app in background ad app
chiusa, diario dell'app, permessi di Health Connect e sonno importato, scorciatoia Allenamento, archivio dello
storico, battito per serie. Provati con l'APK di prova (2026-12-10): uso senza server, coda durevole dopo l'arresto, collegamento, accesso
scaduto, server ripristinato, scollegamento (`docs/UI_HANDOFF.md` §9). **Mai provati**: le altre novità delle
1.29–1.30 elencate nello stesso §9, l'app per l'orologio Wear OS, il lavoro senza rete
in palestra con una seduta vera (le sedute vere dell'autore lo usano già, ma senza una prova guidata della checklist).
Checklist: `docs/ANDROID_CHECKLIST.md`.

## Differenze rispetto al piano da conoscere

- Il processo con i reviewer ChatGPT è terminato (D-048): nessun handoff; questo file è un resoconto, non una richiesta
  di approvazione.
- F5 è stata fatta prima di F2 perché F2 aspettava la prova dello storage sul telefono.
- Correzioni nate dai dati veri: una giornata rifatta lo stesso giorno conta una volta (D-092); le sedute arrivate dalla
  coda tengono inizio e fine veri (D-099), con la correzione delle 10 sedute dell'autore fatta con il suo consenso.
