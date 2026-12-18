# Recuperare i dati — FitWeek

Cosa fare per cambiare telefono, mettere al sicuro i dati, ripristinarli e scollegare un dispositivo (piano §13, F7).
Descrive la versione 1.27.0, in cui il server è ancora necessario (l'archivio solo sul telefono è F2).

## Le tre esportazioni

| Cosa | Dove | Serve a | Non è |
|---|---|---|---|
| **Backup completo** (JSON, `fitweek-backup-v5`) | Webapp: Impostazioni → Dati e accesso → Scarica backup | Ripristinare tutto: programmi, sedute e serie, pesate, sonno, note, promemoria, dati dall'orologio | Un file da leggere a mano |
| **Programma** (`fitweek.program`, JSON) | Impostazioni → Programma → Esporta | Passare un programma a un'altra installazione o a una chat | Lo storico |
| **Storico in CSV** (una riga per serie) | Impostazioni → Dati e accesso → Storico in CSV | Leggere i dati in un foglio di calcolo | Un backup: non si ripristina (D-070) |

Il server fa anche un backup ogni notte e uno prima di ogni migrazione (`/opt/backups/fitweek/`). Per una copia fuori
dal disco del server: `OFFSITE_DEST=/percorso scripts/backup-offsite.sh` (cifrata, con prova di decifratura).

## Cambiare telefono

1. Sul telefono vecchio apri Impostazioni → Dati e accesso: se ci sono "Modifiche non inviate", aspetta che partano
   (o tocca l'indicatore in alto → "Invia ora"). Finché sono lì, esistono solo su quel telefono.
2. Sul telefono nuovo apri FitWeek dal browser, accedi, e in Impostazioni → App Android scarica l'APK.
3. Installa l'app, scrivi l'indirizzo del server e la password: i dati arrivano dal server.
4. Sul telefono vecchio esci (Impostazioni → Dati e accesso → Esci): la sessione viene revocata e i dati del
   dispositivo vengono eliminati.

### Senza server (dalla 1.28.0)

I dati sono solo sul telefono (D-100). Sul vecchio: Impostazioni → Dati e accesso → Esporta backup, e salva il file
dove il nuovo telefono lo raggiunge (cloud, computer). Sul nuovo: installa l'app, "Usa senza server", poi Impostazioni
→ Dati e accesso → Ripristina da file. Dalla 1.35.0, su Android 10 o successivo, l'app scrive da sola una copia a
settimana in `Download/Adnixus` (tiene le ultime 4): resta anche se disinstalli l'app, ma non se perdi o azzeri il
telefono. Copiala altrove ogni tanto, o tieni sincronizzata quella cartella. Senza una copia fuori dal telefono,
perdere o azzerare il telefono vuol dire perdere i dati.

### Da senza server a un server (dalla 1.30.0)

Impostazioni → Dati e accesso → Collega a un server (D-105). Il server deve essere vuoto (appena installato): l'app
mostra indirizzo e cosa trasferisce, poi manda tutto, comprese le modifiche fatte mentre il trasferimento era in
corso. Se la connessione cade, riprova: riprende senza inviare due volte. I dati restano anche sul telefono.
**Scollega dal server** (stesso punto, app collegata) copia sul telefono i dati di adesso e continua senza server; sul
server non si cancella nulla. Se il server viene ripristinato da un backup, o all'indirizzo risponde un altro
archivio, l'app smette di inviare finché non scegli tu (Stato dei dati, toccando l'indicatore in alto). Con l'accesso
scaduto ci si continua ad allenare: l'invio riparte dopo un nuovo accesso.

## Ripristinare un backup

Webapp: Impostazioni → Dati e accesso → scegli il file e conferma. Prima della conferma l'app dice cosa viene
sostituito e cosa resta: un backup sostituisce solo le parti che contiene (matrice in `docs/API.md`, "API 1.10.5").
Un file non valido viene rifiutato senza cambiare nulla. Dall'app Android collegata a un server il ripristino non c'è:
si fa dal browser. Nell'app senza server sì, dallo stesso punto (dalla 1.30.2, D-107): prima controlla tutto il file
(una serie impossibile o una seduta doppia lo fanno rifiutare senza cambiare nulla), mette da parte una copia dei
dati attuali, sostituisce e verifica; se la verifica non torna rimette la copia. "Torna ai dati di prima del
ripristino" rimette la copia su richiesta.

Dal server (amministratore): `scripts/restore.sh` con un file di `/opt/backups/fitweek/`.

## Uscire o scollegare un dispositivo

- **Esci** (Impostazioni → Dati e accesso): elimina dal dispositivo token, copia dei dati e coda. Se restano modifiche
  non inviate chiede prima conferma; se il server non revoca la sessione o il telefono non conferma l'eliminazione del
  token, lo dice e non dà l'uscita per riuscita (D-028, D-031, D-032).
- **Sessioni attive** (Impostazioni → Dati e accesso): elenco dei dispositivi collegati; da qui ne revochi uno, per
  esempio un telefono perso.

## Se qualcosa va storto

- Impostazioni → Dati e accesso → Diario dell'app: errori e richieste fallite di quel dispositivo (vanno anche al
  server, `scripts/app-logs.sh`).
- "Modifiche non inviate": le modifiche che il server ha rifiutato restano lì, non vengono buttate.
- Se il server non risponde all'avvio dell'app compare "Lavora offline": si usa la copia sul telefono e le modifiche
  partono quando il server torna.
