# Sicurezza, Token e Accesso HTTP/HTTPS

Questo documento descrive il modello di sicurezza di FitWeek per l'uso quotidiano su rete locale (LAN), VPN e app Android autonoma.

---

## 1. Cosa viaggia sulla rete con `http://`

Nella configurazione predefinita il server ascolta su `http://192.168.222.200:8088` (solo rete locale, mai esposto su Internet — regola 8 di `CLAUDE.md`).

Quando accedi tramite un indirizzo `http://`:
- **Cosa è visibile sulla stessa rete Wi‑Fi/LAN**: chiunque sia già connesso alla stessa rete locale e intercetti i pacchetti può vedere in chiaro la password al momento del login, il cookie di sessione (webapp) o l'intestazione `Authorization: Bearer` (app Android), oltre ai dati di allenamento, pasti, spesa e peso in transito.
- **Sulla tua rete domestica**: il rischio è limitato ai dispositivi presenti sulla tua Wi‑Fi di casa.
- **Su reti Wi‑Fi esterne (bar, palestra, ufficio)**: non usare mai `http://` diretto; per questo motivo la schermata di accesso mostra un avviso esplicito quando l'indirizzo inizia con `http://`.

---

## 2. Perché serve la VPN fuori casa

- Il server di casa non deve mai essere esposto direttamente su Internet in HTTP (nessun port-forwarding della porta `8088` sul router).
- **In palestra o in 4G/5G**:
  1. L'app Android autonoma (`fitweek-next.apk`) funziona **offline**: dopo 2,5 secondi se il server non risponde compare il pulsante **"Lavora offline"**, che apre subito la copia locale e accoda serie, pasti, sonno e pesate sul telefono, inviandoli automaticamente al rientro sul Wi‑Fi di casa.
  2. Se vuoi sincronizzare in tempo reale anche fuori casa, attiva una **VPN verso casa** (Tailscale o WireGuard): il tunnel VPN cifra tutto il traffico tra il telefono e il server anche se l'URL interno è `http://`.

---

## 3. Opzioni per attivare HTTPS

### Opzione A — Tailscale (consigliata)
1. Installa Tailscale sul mini PC e sul telefono Android (stesso account).
2. Tutto il traffico passa sul tunnel WireGuard cifrato punto‑a‑punto, sia in casa sia fuori casa in 4G, senza aprire porte sul router.
3. Volendo anche un certificato HTTPS valido nel browser (`https://<nome>.<tailnet>.ts.net`), abilita MagicDNS + HTTPS Certificates nella console Tailscale ed esegui sul server:
   ```bash
   tailscale serve --bg 8088
   ```
   Poi imposta `COOKIE_SECURE=true` in `.env` e ricompila l'APK con il nuovo indirizzo `https://...`.

### Opzione in uso dalla 1.36.0 — Caddy di Armony con Let's Encrypt (D-113)
1. Il Caddy di Armony (`/home/gigi/armony/deploy/Caddyfile`) ha un secondo sito `armony-net.ddns.net:8466` che passa a `192.168.222.200:8088`, con lo stesso certificato del sito di Armony e HSTS.
2. Sul router (MikroTik): `dst-nat` della porta pubblica `8443` verso `192.168.222.200:8466` e regola `forward` che la accetta, **solo DNAT** (l'indirizzo di chi si collega non va cambiato). Sul server: `ufw allow 8466/tcp`. Mai inoltrare né aprire la `8088`. Da casa con l'indirizzo pubblico servono le due regole di ritorno come per Armony (`dst-nat` da `192.168.222.0/24` verso l'indirizzo pubblico sulla `8443` e `masquerade` verso `192.168.222.200:8466`); senza, in casa si usa `http://192.168.222.200:8088`. Provato da fuori il 2026-12-18: 200 da 4 nodi di check-host.net.
3. FitWeek si fida di `X-Forwarded-For`/`-Proto` solo da `127.0.0.1` e `192.168.222.200` (`FORWARDED_ALLOW_IPS` in `docker-compose.yml`). Il cookie è `Secure` da solo quando la richiesta arriva in HTTPS: `COOKIE_SECURE` resta `false` perché in casa si entra anche in HTTP.
4. Da Internet: 5 tentativi falliti al minuto per indirizzo e 20 ogni 15 minuti per tutti gli indirizzi pubblici insieme. `APP_PASSWORD` deve essere casuale e di almeno 16 caratteri (il server lo segnala nel log all'avvio).
5. Sul telefono: Impostazioni → Backup e ripristino → **Cambia indirizzo** → `https://armony-net.ddns.net:<porta pubblica>`. Accetta solo lo stesso server.

### Opzione B — Reverse proxy locale (Caddy) con CA locale
1. Avvia Caddy davanti a `127.0.0.1:8088` con `tls internal` per l'indirizzo `https://fitweek.lan` (o `https://192.168.222.200`).
2. Esporta il certificato radice (`root.crt`) generato da Caddy e installalo su Android (*Impostazioni → Sicurezza e privacy → Altre impostazioni di sicurezza → Installa da memoria dispositivo → Certificato CA*).
3. Imposta `COOKIE_SECURE=true` in `.env`.

---

## 3b. Cosa esce dal server e cosa resta sul telefono (1.12)

- **Verso l'esterno**: dalla 1.23.3 nessuna chiamata (la ricerca su Open Food Facts è stata tolta con le funzioni alimentari, D-051). Fino alla 1.23.2: solo il testo cercato o le cifre del codice a barre.
- **Scanner**: tolto dall'APK con la 1.23.1.
- **Copia sul telefono**: l'app autonoma tiene in `localStorage` anche le righe di diario, sonno, promemoria, catalogo e spese (fino a 60 giorni). Non è cifrata: la protegge il blocco schermo del telefono. All'uscita viene eliminata con il resto della copia locale.

## 4. Protezione dei token e delle sessioni

- **Webapp (browser)**: usa un cookie `HttpOnly`, `SameSite=Lax`. Il token non viene mai restituito nel corpo JSON del login web né letto da JavaScript.
- **App Android autonoma**:
  - Usa il plugin nativo Capacitor **`SecureToken`** (`SecureTokenPlugin.java`), che cifra il token con una chiave AES‑256‑GCM custodita nell'**Android Keystore** hardware del telefono (`fitweek_token_key`), salvando solo il testo cifrato e l'IV nelle `SharedPreferences` private dell'app.
  - All'avvio, un eventuale token salvato in passato in `localStorage` (`fitweek.token.v1`) viene migrato automaticamente nel Keystore e rimosso da `localStorage` **solo dopo che la scrittura nel Keystore è confermata**: se il Keystore fallisce il vecchio valore resta (altrimenti al riavvio si perderebbe la sessione) e la migrazione si ritenta all'avvio successivo. Un token nuovo (accesso o rinnovo) non viene mai scritto in chiaro: con il Keystore guasto vale solo finché l'app resta aperta.
- **Rinnovo scorrevole**:
  - Ogni sessione registra `last_seen_at` sul server: finché l'app viene usata almeno una volta entro `SESSION_MAX_AGE_S` (30 giorni), la sessione resta attiva senza interrompere l'utente.
  - Dopo 24 ore dall'emissione della firma, il server emette un token rinnovato (`X-Renewed-Token` per l'app, cookie aggiornato per il browser).
  - Le sessioni inattive da oltre 30 giorni vengono eliminate automaticamente.
- **Controllo dei dispositivi e uscita pulita**:
  - In *Impostazioni → Dati e accesso → Sessione* è visibile l'elenco dei dispositivi attivi con la data di ultima attività e il pulsante **Revoca** per invalidare un singolo dispositivo senza disconnettere gli altri.
  - Il pulsante **Esci** revoca la sessione sul server e cancella sul dispositivo il token nel Keystore, la copia locale delle risposte (`cache`), la coda e gli stati temporanei. Se sul dispositivo ci sono modifiche non ancora arrivate al server (coda, modifiche rifiutate, stato in attesa), prima si tenta un ultimo invio e poi l'uscita chiede conferma dicendo quante sono: senza conferma non si esce e nulla viene toccato; con la conferma vengono eliminate davvero e non ripartono al prossimo accesso (`static/js/logout.js`).
  - L'uscita non si dà per riuscita se non lo è (1.10.4, FW-REV-010). Server che non risponde: nella webapp l'uscita non avviene e viene detto (il cookie lo toglie solo il server); nell'app Android si può uscire dal solo dispositivo dopo un avviso esplicito che la sessione resta valida sul server finché non viene revocata da *Dati e accesso* o scade. Keystore che non conferma l'eliminazione (riletto dopo `clear`): l'utente viene avvisato, il token rimasto non viene più usato agli avvii successivi e l'eliminazione si ritenta a ogni avvio. Limite noto: in quel caso il token resta fisicamente nel Keystore finché questo non torna a funzionare, e il dispositivo, una volta uscito, non può più revocare da solo la propria sessione.
  - Aggiornamento dall'app (1.11.0, D-033). L'app ha il permesso `REQUEST_INSTALL_PACKAGES`: può proporre ad Android l'installazione di un APK scaricato dal proprio server, mai in silenzio (Android chiede conferma). Il file viene accettato solo se la sua impronta SHA-256 coincide con quella dichiarata dal server; su HTTP in LAN questo esclude un download corrotto, non un attaccante in rete, contro il quale vale il controllo di Android: stessa chiave di firma dell'app installata e versione non inferiore. Chi ottenesse la chiave in `/opt/fitweek-secrets` **e** il controllo del server o della rete potrebbe proporre un aggiornamento malevolo: la chiave va custodita come prima. Il download richiede la sessione (token o cookie) e parte solo su richiesta dell'utente.
  - Uscita che non si conclude (1.10.7, FW-REV-010, D-032). Se **insieme** il server non revoca la sessione, il Keystore non conferma l'eliminazione e né `localStorage` né il cookie della WebView registrano l'uscita, nulla impedirebbe all'app di rientrare da sola qualora la memoria tornasse scrivibile prima della riapertura. In quel caso l'uscita non avviene: l'utente resta collegato, i dati sul dispositivo non vengono eliminati e un avviso dice di riprovare (server raggiungibile o spazio liberato). Se invece la sessione è stata revocata, l'uscita si conclude: il token rimasto non è più valido e, se l'app lo rilegge, il server risponde 401 e compare l'accesso. Il token non viene mai scritto in chiaro; se però era ancora in `localStorage` perché la migrazione al Keystore non era riuscita, in questo caso resta dov'era (1.11.1, D-034): è l'unica copia persistente e senza di essa il dispositivo non potrebbe più revocare la propria sessione.

