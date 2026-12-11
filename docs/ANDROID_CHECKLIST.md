# Checklist di Verifica Reale — Samsung S25 Ultra

Da compilare sul telefono reale dopo l'installazione di `fitweek-next.apk` (*Impostazioni → App Android → Scarica la versione di prova*).

Stato: `[ ]` da provare · `[x]` superato · `[!]` anomalia rilevata

---

## 1. Installazione e permessi
- [ ] **Installazione affiancata**: `fitweek-next.apk` ("FitWeek β", `app.fitweek.personal.next`) si installa senza sovrascrivere l'app stabile.
- [ ] **Avviso HTTP al login**: nella schermata di accesso con indirizzo `http://192.168.222.200:8088` compare la nota sulla connessione HTTP non cifrata.
- [ ] **Accesso e Keystore**: il login va a buon fine e in *Impostazioni → Dati e accesso → Sessione* il telefono compare come dispositivo attivo ("Questo dispositivo").
- [!] **Permessi Samsung**: in *Impostazioni → App Android* dentro l'app risultano `Notifiche: consentite ✓` e `Orari esatti: consentiti ✓`; nelle impostazioni Android dell'app la batteria è su **Senza restrizioni**.

## 2. Notifiche locali
- [x] **Notifica ad app chiusa**: premendo *Notifica di prova* e chiudendo subito l'app (o spegnendo lo schermo), la notifica suona dopo 5 secondi; toccandola si apre FitWeek.
- [ ] **Posticipa ("Più tardi")**: toccando *Più tardi (15′)* su un promemoria, la notifica viene riprogrammata al nuovo orario e suona 15 minuti dopo anche a schermo spento.
- [ ] **Dopo il riavvio del telefono**: riavviando l'S25 Ultra e aprendo l'app (anche senza rete), i promemoria restano programmati.
- [ ] **Con risparmio energetico attivo**: attivando il risparmio energetico del telefono (con FitWeek su *Senza restrizioni*), la notifica del promemoria successivo arriva comunque all'orario previsto.

## 3. Funzionamento offline, 4G e palestra
- [ ] **Server muto in 4G ("Lavora offline")**: con Wi‑Fi spento e 4G attivo (senza VPN, quindi server di casa irraggiungibile), aprendo l'app compare entro ~2,5 secondi il pulsante **"Lavora offline"**; toccandolo l'app si apre subito con la copia locale.
- [ ] **Conferma manuale dell'esercizio**: avviando una seduta e spuntando tutte le serie previste di un esercizio, la scheda dell'esercizio resta aperta finché non si tocca **"Esercizio completato"**; i pulsanti **"Serie extra"** e **"Togli serie"** aggiungono/tolgono serie non registrate.
- [ ] **Serie e pesata in modalità aereo**: in modalità aereo, registrando una serie e una pesata, l'indicatore in alto mostra `Offline · dati delle HH:MM · 2 da inviare`; chiudendo e riaprendo l'app sempre in modalità aereo, la serie e la pesata sono ancora presenti.
- [ ] **Rientro in Wi‑Fi**: riattivando il Wi‑Fi di casa, l'indicatore passa da solo a `Sincronizzato` e i dati compaiono anche sul PC.

## 4. Conflitti PC / telefono e uscita
- [ ] **Modifica dal PC durante l'offline**: mentre il telefono è in modalità aereo con una pesata o un prodotto aggiunto, aggiungendo un altro alimento in dispensa dal PC e poi riconnettendo il telefono, entrambe le modifiche sono presenti senza sovrascritture silenziose (e se è stata toccata la stessa voce compare l'avviso con il nome della voce).
- [ ] **Eliminata sul telefono, modificata dal PC**: in modalità aereo eliminare un articolo della dispensa; dal PC cambiarne la quantità; riconnettendo, l'articolo resta con la quantità del PC e compare l'avviso "Eliminato qui ma modificato su un altro dispositivo".
- [ ] **Pranzo e cena dello stesso giorno**: in modalità aereo cambiare il pranzo di un giorno del piano; dal PC cambiare la cena dello stesso giorno; riconnettendo ci sono entrambe.
- [ ] **Serie corretta al volo**: con rete lenta, spuntare una serie e correggerne subito il carico (o toglierla): sul PC compare l'ultimo valore.
- [ ] **Serie eliminata dal PC**: registrare una serie e aspettare `Sincronizzato`; in modalità aereo correggerne il carico sul telefono; qualche minuto dopo eliminare quella serie dal PC (Progressi → modifica seduta); riattivando la rete sul telefono la serie non ricompare sul PC.
- [ ] **Uscita con modifiche non inviate**: in modalità aereo registrare una serie e toccare *Esci*: compare la richiesta di conferma con il numero di modifiche; con *Annulla* si resta dentro e la serie parte al rientro in rete.
- [ ] **Uscita pulita**: toccando *Esci* in *Impostazioni → Dati e accesso*, l'app torna alla schermata di accesso e la copia locale viene cancellata.
- [ ] **Uscita senza server** (1.10.4): in modalità aereo toccare *Esci*: compare l'avviso che la sessione resta valida sul server; con *Annulla* si resta dentro, con *OK* si torna all'accesso. Riaprendo l'app (anche con la rete) non si rientra da soli. Dal PC, in *Dati e accesso*, la sessione del telefono è ancora in elenco e si può revocare.

## 5. Aggiornamento dell'app (1.11.0)
Premessa: sul telefono c'è un'app **dalla 1.11.0 in su** (la prima va installata a mano dal browser) e sul server è stato compilato un APK più recente dello stesso canale.
- [ ] **Avviso**: aprendo l'app in Wi‑Fi compare "FitWeek X è disponibile" con il pulsante **Aggiorna**; in *Impostazioni → App Android* si leggono versione installata e versione disponibile.
- [ ] **Installazione**: toccando **Aggiorna** compare "Scarico l'aggiornamento…" e poi la finestra di Android. La prima volta Android chiede di consentire a FitWeek di *installare app sconosciute*: dopo il consenso, tornando indietro, l'installazione prosegue (se non prosegue, toccare di nuovo **Aggiorna**).
- [ ] **Dopo l'installazione**: l'app si riapre già con l'accesso fatto, i dati locali e le notifiche programmate; in *App Android* compare "App aggiornata" con la versione nuova.
- [ ] **Canali separati**: l'app di prova (β) propone solo la versione di prova, quella normale solo la normale.
- [ ] **Senza rete**: in modalità aereo non compare nessun avviso né errore; "Cerca aggiornamenti" dice che il controllo non è riuscito.
- [ ] **Via VPN** (solo dopo la diagnosi del blocco durante il download dal PC dell'ufficio): l'aggiornamento scarica senza far cadere la connessione.

## 6. Codice a barre, proteine e copia locale (1.12.0)
> Dalla 1.23 scanner, proteine e pasti non sono più nell'app (D-049): per una build 1.23 o successiva saltare le voci Scanner, Polvere e quelle sui pasti; restano valide le voci sulla copia locale.
Premessa: server alla 1.12.0 e APK compilato dopo il deploy.
- [ ] **Scanner**: in *Pasti → + Pasto → Aggiungi* il pulsante con il codice a barre apre la fotocamera di Google (la prima volta scarica il modulo: serve la rete). Android **non** chiede a FitWeek il permesso della fotocamera.
- [ ] **Prodotto trovato**: inquadrando una confezione compaiono nome, calorie e proteine per 100 g e la porzione in grammi; confronta i valori con l'etichetta.
- [ ] **Prodotto assente / fotocamera chiusa**: compare l'avviso, nessun valore viene inventato, l'editor resta com'è.
- [ ] **Polvere**: in *Impostazioni → Proteine in polvere* lo scanner compila nome e valori per misurino; dopo averli corretti sull'etichetta la fonte diventa "etichetta".
- [ ] **Shaker**: in *Oggi* tocca *Proteine*: misurini, acqua o latte, *Registra shaker*; la riga della giornata diventa "Registrato".
- [ ] **Giornata**: tocca un pasto già fatto → si apre "Modifica pasto" con le sue voci; tocca la pesata fatta → si corregge.
- [ ] **Editor con una mano**: le schede "Nel piatto" / "Aggiungi" e il pulsante di salvataggio si raggiungono con il pollice; la tastiera non copre il totale.
- [ ] **Senza rete (app β)**: in modalità aereo registra un pasto e rinomina un promemoria; giornata, proteine e diario si aggiornano subito; chiudi e riapri l'app: c'è ancora tutto. Togli la modalità aereo: l'indicatore torna "Sincronizzato" e dal PC si vedono le stesse modifiche.

## 7. Dati dall'orologio (1.14.0)
Premessa: server alla 1.14.0 e APK compilato dopo il deploy; OHealth con la scrittura su Health Connect attiva (verificato dall'utente il 2026-11-17).
- [ ] **Collegamento**: *Impostazioni → App Android → Dati dall'orologio → Collega Health Connect* apre la finestra di Android con sonno, passi, battito e battito a riposo; dopo il consenso il pannello dice cosa legge e cosa no.
- [ ] **Spiegazione dei dati**: nella finestra dei permessi, il link su come vengono usati i dati apre FitWeek senza errori.
- [ ] **Prima importazione**: in *Progressi → Sonno* compaiono le ultime notti con l'icona dell'orologio, gli orari corrispondono a OHealth (±1 minuto) e sotto l'elenco ci sono le fasi dell'ultima notte.
- [ ] **Notte a mano**: scrivi a mano una notte già importata, poi *Importa ora*: la notte resta come l'hai scritta. Eliminane un'altra: non ricompare.
- [ ] **Passi**: in *Progressi → Orologio* i passi di ieri coincidono con OHealth (con più fonti, ad esempio telefono e orologio, possono differire: annota di quanto).
- [ ] **Battito a riposo**: compare solo se OHealth lo scrive su Health Connect; se manca, annota se OHealth lo mostra comunque.
- [ ] **Battito in palestra**: dopo una seduta conclusa con l'orologio al polso, in *Progressi → Allenamento → Storico* compare "battito medio …, max … bpm"; confronta con OHealth.
- [ ] **Senza rete**: in modalità aereo *Importa ora* mette i valori in coda e Progressi li mostra; togliendo la modalità aereo arrivano al server (dal PC si vedono gli stessi numeri).
- [ ] **Permessi tolti**: toglili da *Permessi*; tornando nell'app il pannello lo dice e l'importazione non dà errori.

## 8. Battito dal vivo, nuovi dati e tempo reale (1.15.0)
Premessa: server alla 1.15.0 e APK compilato dopo il deploy.
- [ ] **Permessi nuovi**: *Permessi* mostra anche HRV, ossigeno nel sangue e peso; consentili.
- [ ] **Battito in seduta**: avvia una seduta con l'orologio al polso; entro qualche minuto la testata mostra "… bpm · media · max". Annota il ritardo rispetto all'orologio (dipende da OHealth).
- [ ] **Battito a fine seduta**: chiudendo la seduta, lo storico mostra il battito; riaprendo l'app più tardi può cambiare di poco (campioni arrivati dopo).
- [ ] **HRV, SpO2, bilancia**: compaiono solo se OHealth (o la bilancia) li scrive su Health Connect; annota quali ci sono.
- [ ] **Tempo reale**: con telefono e PC sulla stessa Wi-Fi, registra un pasto dal PC: compare sul telefono senza toccare nulla, entro un paio di secondi. Ripeti al contrario.
- [ ] **Schermo spento**: spegni lo schermo per qualche minuto, riaccendi: l'app si riallinea da sola.

## 9. Battito dentro l'allenamento (1.17.0)
- [ ] **Picco ultima serie**: durante la seduta, dopo aver segnato una serie, la testata mostra "picco ultima serie …" entro un paio di minuti (dipende da OHealth).
- [ ] **Riepilogo**: a fine seduta compaiono battito medio, massimo e la curva con le tacche delle serie (subito o dopo poco).
- [ ] **Storico**: in *Progressi → Allenamento*, "Dettaglio" di una seduta mostra il picco per serie e la curva; confronta un paio di valori con OHealth.

## 10. App per l'orologio Wear OS (1.19.0)
Premessa: server alla 1.19.0, APK del telefono e dell'orologio compilati insieme (`scripts/build-apk.sh`, stessa chiave).
- [ ] **Installazione**: sull'orologio *Impostazioni → Sistema → Info → tocca 7 volte il numero di build*, poi *Opzioni sviluppatore → Debug ADB* e *Debug tramite Wi-Fi* (annota indirizzo e porta). Dal server: `adb connect IP:PORTA` e `adb install mobile/dist/fitweek-wear.apk`. FitWeek compare tra le app dell'orologio.
- [ ] **Permessi**: al primo avvio l'orologio chiede sensori del corpo, attività fisica e notifiche: consenti.
- [ ] **Collegamento**: con FitWeek aperto sul telefono, l'orologio mostra "Oggi: giorno A/B/C" e "Inizia seduta".
- [ ] **Avvio dal polso**: "Inizia seduta" apre la seduta anche sul telefono; l'orologio mostra il primo esercizio.
- [ ] **Battito**: entro pochi secondi la testata della seduta sul telefono mostra il battito, che cambia ogni 1–2 s; a schermo dell'orologio spento continua ad arrivare.
- [ ] **Serie dal polso**: gira la corona per cambiare le ripetizioni, tocca "Serie fatta": la serie compare segnata sul telefono e parte il recupero su entrambi; alla fine l'orologio vibra.
- [ ] **Telefono in tasca**: con lo schermo del telefono spento per qualche minuto, segna una serie dal polso; riaccendendo, la serie e il battito ci sono.
- [ ] **Fine seduta** (dal telefono): il riepilogo mostra il battito con la curva; l'orologio torna a "Inizia seduta" e smette di misurare.

## 11. Scorciatoie e fine recupero (1.22.0)
- [x] **Scorciatoie** (dalla 1.23.1): tieni premuta l'icona di FitWeek: compaiono Allenamento e Pesata (non più Pasto); ognuna apre la schermata giusta, sia ad app chiusa sia ad app aperta.
- [ ] **Fine recupero in tasca**: segna una serie, esci dall'app (tasto Home) prima della fine del recupero: alla fine arriva la notifica "Recupero finito". Rientrando prima della fine, nessuna notifica.

---

## 12. Aggiornamento in background (1.25.8, D-066)

- [x] Dalla 1.25.8 installata e con accesso fatto: dopo un deploy di una versione più recente, entro un paio d'ore **su Wi-Fi e con l'app chiusa** arriva la notifica "FitWeek X è pronta" (Android decide l'orario del controllo; con i dati mobili non scarica).
- [ ] Toccando la notifica si apre l'app con la finestra "Installa ora"; "Installa ora" apre l'installatore di Android, che chiede conferma; dati e accesso restano.
- [ ] "Più tardi": la finestra non ricompare finché l'app resta aperta; si ripresenta alla riapertura; in Impostazioni → App Android c'è "Installa la X".
- [ ] Con una seduta aperta la finestra non compare: c'è solo l'avviso con "Installa".
- [ ] Con l'app aperta su Wi-Fi, un aggiornamento appena visto viene scaricato da solo e proposto al ritorno nell'app.
- [ ] Dopo l'installazione la finestra non ricompare (il file scaricato viene eliminato).
- [ ] Con le notifiche dell'app disattivate: nessuna notifica, la finestra all'apertura c'è comunque.

### Note / esito della prova
- Data prova:
- Versione APK provata: `1.10.2` (`next`) — le voci aggiunte con la 1.10.3 richiedono un APK `next` ricompilato dopo il deploy
- Osservazioni:


## 13. Diario dell'app (1.25.9, D-067)

- [x] Dopo l'apertura dell'app, `scripts/app-logs.sh 20` sul server mostra "Avvio app 1.25.9" con l'id del dispositivo.
- [ ] Senza rete l'app continua a funzionare; tornata la rete, le voci "→ rete" arrivano al server (Impostazioni → Dati e accesso → Diario dell'app: "Tutto inviato").
- [x] Dopo un aggiornamento in background, nel diario compaiono i passi del lavoro nativo (`android-update`: "Scaricata e verificata …").

## 14. Allenamento e assistenza (1.26.3–1.27.5)

Prove che i test e2e non possono fare (simulano appunti, Wake Lock e vibrazione nel browser).

- [ ] **Schermo acceso** (D-079): con una seduta aperta lo schermo non si spegne; con "Schermo acceso durante la seduta" tolto in Impostazioni si spegne come sempre.
- [ ] **Vibrazione** (D-079): a fine recupero e a ogni serie segnata vibra; spenta nelle preferenze, nessuna vibrazione.
- [ ] **Superserie** (D-078): due esercizi legati in Palestra → Programma → Modifica; in seduta dopo la serie del primo compare "Superserie: ora …" senza recupero, dopo il secondo parte il recupero. Anche con la serie segnata dall'orologio.
- [ ] **Copia diagnostica** (D-080): Impostazioni → Dati e accesso → Diario dell'app → "Copia diagnostica" dice "Diagnostica copiata" e il testo si incolla in un'altra app (nella WebView in HTTP gli appunti passano dal campo nascosto). Lo stesso per "Copia il prompt" nell'importazione di un programma.
- [ ] **Primi passi** (D-080): su un'installazione nuova Palestra mostra i tre modi di cominciare; "Importa" apre l'importazione.
- [ ] **Calendario** (D-082): in Progressi → Allenamento un giorno colorato apre la seduta; le frecce cambiano mese.
- [ ] **Uscita** (1.26.12): dopo "Esci" e la riapertura non resta nulla della copia locale (prova automatica in `standalone`, da confermare sul telefono).

### Note / esito della prova
- Data prova:
- Versione APK provata:
- Osservazioni:

---

## Prova del 2026-12-10 (dal server con `adb` via debug wireless)

Telefono: Samsung SM-S938B, Android 17 (SDK 37), WebView Chrome 158. App `next` 1.27.15 (12715), installata il 2026-11-10 e aggiornata più volte dall'app stessa. Comandi lanciati dal server; nessun dato di allenamento toccato.

- **Prova dello storage** (`experiments/storage-probe`, tolto dal repository il 2026-12-11: si recupera dalla storia di git): passi 1–7 PASS, risultati in `docs/F0_CONTEXT.md` §6.
- **Permessi** (§1): notifiche ✓ e orari esatti ✓ (schermata App Android e `appops`); installazione di app sconosciute consentita. **[!] Batteria**: l'app non è tra le esenzioni dall'ottimizzazione (`dumpsys deviceidle`), quindi probabilmente non è su "Senza restrizioni": da impostare a mano.
- **Notifiche** (§2): "Notifica di prova" con l'app in secondo piano (tasto Home) → arrivata ("Notifica di prova: funziona!"). 20 promemoria programmati come allarmi esatti dal 10 al 23 dicembre (`dumpsys alarm`). Nota: un arresto forzato cancella gli allarmi finché l'app non viene riaperta (comportamento di Android); alla riapertura sono stati riprogrammati.
- **Aggiornamento in background** (§12, voce 1): dal diario e da `dumpsys notification`, la 1.27.15 è stata scaricata e verificata da `UpdateWorker` alle 19:23:56 con l'app chiusa, con la notifica sul canale `fitweek-update` pubblicata allo stesso istante; installata alle 19:24:57. Lavoro WorkManager presente in `dumpsys jobscheduler`; controlli orari nel diario ("nessuna versione nuova ×14").
- **Diario** (§13): avvio, lavoro con la copia locale, coda ("Inviate 2 modifiche rimaste sul telefono") e passi nativi dell'aggiornamento arrivano al server.
- **Health Connect** (§7–8, parziale): permessi concessi per sonno, passi, battito, battito a riposo, HRV, SpO2, peso; ultima importazione 10 dic 19:24; Oggi mostra il sonno "dall'orologio". Confronto dei valori con OHealth non fatto.
- **Scorciatoie** (§11): `fitweek://open/training` apre Palestra con l'app aperta. Ad app chiusa e la scorciatoia Pesata non provate.
- **Archivio delle sedute** (1.27.16, D-097): aggiornata via `adb install -r` con l'APK pubblicato; dal diario "Archivio sul telefono aperto: schema 1, 0 sedute" al primo avvio, poi, dopo `am kill` e riapertura, "schema 1, 13 sedute" (13 sedute non eliminate sul server). Storico oltre 200 sedute non provato (servono più sedute di quelle dell'autore).
- **Battito di ogni serie** (1.27.19, D-098): Progressi → storico → seduta del 7/12 → "Battito di ogni serie" sul telefono: 17 serie con il battito, es. "Leg curl sdraiato #1 · 15 kg × 10 — da 125 a 135 · −52 in 1′", uguali al calcolo fatto sul server con gli stessi dati. Toccare un giorno del calendario apre la modifica della seduta (chiusa con Indietro, nulla salvato).
- **Non provato da qui**: tutto ciò che richiede di togliere la rete (il debug wireless cade con il Wi-Fi), di registrare dati veri (seduta, serie, pesata), di toccare finestre di sistema, e l'orologio.
