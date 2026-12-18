# Installare FitWeek per sé — FitWeek

Guida per chi vuole usare l'app (piano §13, F7). Il modo più semplice è **l'app Adnixus da sola sul telefono**, senza
server (sotto). Chi vuole anche un server suo, sempre acceso in casa (Linux con Docker), trova i passi più avanti.
Configurazione dell'istanza dell'autore: `docs/DEPLOYMENT.md`.

## L'app sul telefono, senza server (dalla 1.38.0)

1. Dal telefono Android (8.0 o successivo) apri la pagina delle release:
   `https://github.com/Giggi-98/fitweek-app/releases/latest` e scarica `adnixus-X.Y.Z.apk`.
2. Aprilo. Android avvisa che è un'app esterna al Play Store: consenti al browser di *installare app sconosciute*,
   poi *Installa*. Per controllare il file: l'impronta SHA-256 è accanto al file nella pagina della release.
3. Apri Adnixus e tocca **Inizia**: i dati stanno solo sul telefono. Ogni settimana l'app ne salva una copia in
   `Download/Adnixus` (le ultime 4); tienine una anche fuori dal telefono (cloud, computer).
4. Aggiornamenti: una volta al giorno l'app controlla su GitHub se c'è una versione nuova e la propone; si installa
   sopra quella che hai, con i dati. Si spegne in Impostazioni → App Android (`docs/PRIVACY.md`).

Adnixus pubblica è un'app diversa da quella che si compila per un proprio server (`app.adnixus` invece di
`app.fitweek.personal.next`): le due si installano una accanto all'altra. Più avanti la puoi collegare a un server tuo
(Impostazioni → Backup e ripristino → Collega a un server, `docs/RECOVERY.md`).

## Cosa serve

- Linux con Docker e il plugin `docker compose`.
- Per l'app Android: Docker basta anche per compilarla (l'immagine di build scarica SDK e Gradle, qualche GB).
- Il telefono nella stessa rete del server, oppure una VPN (WireGuard, Tailscale) per usarlo fuori casa.

## Server

```bash
git clone https://github.com/Giggi-98/fitweek-app.git && cd fitweek-app
cp .env.example .env
#   APP_PASSWORD: la password per entrare (almeno 10 caratteri)
#   SESSION_SECRET: almeno 32 caratteri a caso, es. openssl rand -hex 32
docker volume create fitweek_data
```

In `docker-compose.yml` cambia la riga `ports` con l'indirizzo del tuo server: per esempio
`"192.168.1.20:8088:8080"` (solo quell'indirizzo) oppure `"8088:8080"` (tutte le interfacce del computer). Poi:

```bash
docker compose up -d --build
docker inspect fitweek --format '{{.State.Health.Status}}'   # dopo qualche secondo: healthy
```

Apri `http://INDIRIZZO:8088` dal browser del telefono ed entra con `APP_PASSWORD`. Un'installazione nuova parte vuota:
nessun programma, profilo vuoto, peso, sonno e orologio spenti (si accendono in Impostazioni → Cosa segui). In
Palestra, "Primi passi" propone di scrivere un programma, importarne uno o allenarsi subito.

**Mai esporre la porta su Internet in HTTP**: per l'uso fuori casa VPN, oppure reverse proxy HTTPS con
`COOKIE_SECURE=true` (`docs/SECURITY.md`).

## App Android

```bash
scripts/build-apk.sh http://INDIRIZZO:8088 next
```

- La prima volta crea la chiave di firma in `/opt/fitweek-secrets/` (fuori dal repository). **Conservala**: senza
  quella chiave non si possono installare aggiornamenti sopra l'app già installata (bisogna disinstallarla).
- L'APK finisce in `mobile/dist/`, che il server serve dopo l'accesso: dal browser del telefono, Impostazioni → App
  Android → Scarica APK. Android chiede di consentire l'installazione da quella fonte.
- Compilare di nuovo con una versione più alta lo **pubblica**: l'app installata lo trova e propone l'aggiornamento
  (D-033, D-066). Prima si aggiorna il server, poi si compila l'APK.

## Aggiornare

```bash
git pull
scripts/backup.sh prima-di-aggiornare     # copia coerente del database in /opt/backups/fitweek/
docker compose up -d --build              # le migrazioni partono da sole, con un backup automatico prima
scripts/build-apk.sh http://INDIRIZZO:8088 next
```

`scripts/deploy.sh` fa gli stessi passi con test e controlli, ma è scritto per l'istanza dell'autore (indirizzo e
porta in `docs/DEPLOYMENT.md`): leggilo prima di usarlo.

## Senza server

Dalla 1.28.0 l'app si può usare anche senza installare il server: nella schermata d'accesso "Usa senza server". I dati
stanno solo sul telefono (D-100): l'app ne scrive una copia a settimana in `Download/Adnixus` (dalla 1.35.0, Android 10
o successivo), e da Impostazioni → Dati e accesso → Esporta backup ne salvi una quando vuoi; tienine una copia fuori
dal telefono. Ci si può collegare a un server in seguito (dalla 1.30.0, `docs/RECOVERY.md`).

## Backup e dati

- Copia coerente: `scripts/backup.sh [etichetta]`; ripristino: `scripts/restore.sh <file.sqlite>`.
- Copia cifrata fuori dal disco, con la chiave dell'APK: `OFFSITE_DEST=/percorso scripts/backup-offsite.sh`.
- Mai `docker volume rm fitweek_data` né copiare il file `.sqlite` a server acceso.
- Cosa contiene l'installazione e dove va: `docs/PRIVACY.md`. Cambiare telefono, esportare, ripristinare:
  `docs/RECOVERY.md`.

## Limiti di oggi

- L'app Android non è mai stata provata su un telefono reale (`docs/ANDROID_CHECKLIST.md`); integrazioni con
  l'orologio e Health Connect nemmeno.
- Una sola persona per installazione: c'è una password sola, non account separati.
- La licenza del progetto non è ancora stata scelta dal titolare: prima di ridistribuire, chiedi.
