# Piano di migliorie — Adnixus (dal 2026-12-11, versione 1.32.0)

Analisi della situazione e proposta generale di lavoro. Si aggiunge a `docs/EVOLUTION_PLAN.md`, che resta il backlog
di riferimento per le fasi F0–F8: qui l'ordine di priorità da oggi, con le cose emerse dall'uso reale.
Stati come nel piano (§11.4): *implementato*, *verificato automaticamente*, *provato sul dispositivo*, *rilasciato*.

## 1. Situazione attuale

### Cosa c'è e funziona (rilasciato)

- **Allenamento**: seduta a sé con una mano (registra dopo la serie, recupero con +15 s, "Fallo dopo" per la
  macchina occupata, cambio esercizio, serie extra, tipi di serie, RIR, obiettivo della serie dalla progressione
  doppia, record, superserie, allenamento libero salvabile come giornata). Dalla 1.32.0 una seduta senza serie si
  annulla da Allenamento con un tocco.
- **Programmi**: più programmi, giornate con nome, calendario fisso o rotazione, durata, pausa, fine del ciclo,
  versioni del programma, import/export `fitweek.program` con il kit per la chat, scheda del PDF dell'autore
  ripristinabile. Dalla 1.32.0 un catalogo di 188 esercizi da palestra con ricerca e link al video.
- **Progressi**: ultime 4 settimane contro le 4 prima, volume settimanale, record recenti, andamento per esercizio,
  serie per gruppo, costanza, calendario e storico modificabile; peso, sonno e orologio facoltativi.
- **Dati**: server facoltativo; uso senza server con archivio SQLite sul telefono; backup e ripristino su file;
  coda offline idempotente; sincronizzazione e collegamento a un server (D-100, D-105, D-106).
- **Grafica**: Adnixus (grafite e lime) su Allenamento, seduta, Programma, primo avvio, Impostazioni e
  Progressi → Allenamento.

### Cosa non è ancora verificato

| Area | Stato reale | Rischio |
|---|---|---|
| Test e2e (Playwright, 13 file) | scritti per l'interfaccia 1.30; **non aggiornati né eseguiti** dalla 1.31.0 | una regressione dell'interfaccia passa inosservata fino all'uso |
| Checklist Android (`docs/ANDROID_CHECKLIST.md`) | mai completata; solo avvio e fondamenta provati sul telefono | aggiornamento in background, notifiche, scorciatoie mai visti funzionare |
| Health Connect e app per l'orologio | mai provati su un dispositivo vero | funzioni dichiarate che potrebbero non andare |
| Unione con un server che ha dati, più dispositivi | mai provati sul telefono (D-106) | conflitti reali mai visti |
| Instabilità di `reliability.e2e.js` | causa non trovata (moduli JS mai serviti) | potrebbe toccare anche la webapp |

### Debiti tecnici

- **Rete in chiaro**: HTTP in LAN, nessun HTTPS (`docs/SECURITY.md`). Va bene in casa, non per altri utenti.
- **Backup fuori disco**: `OFFSITE_DEST` non configurato; i backup stanno sullo stesso disco del server.
- ~~**Capacitor 6** con `connect-client` in alpha~~: dalla 1.37.0 Capacitor 9.2 e `connect-client` 1.1.0 stabile (D-114).
- **File grandi**: `views/logger.js` (1.100 righe), `views/settings.js` (780), `app.css` (1.175, con sezioni v3 e
  v4 sovrapposte). Rendono costoso ogni ritocco.
- **Regole doppie** server/telefono (`app/daily.py` ↔ `local.js`, `/today` ↔ `localserver.js`): corrette solo se
  il test di confronto `localfirst` gira, e oggi gli e2e sono fermi.
- **Pesate nel blob** `app_state` invece che in una tabella come sonno e sedute.
- **Dati alimentari legacy** ancora sul server (solo lettura, D-049/D-051).

### Interfaccia non ancora rifatta

Progressi → Peso, Sonno e Orologio; pagina Promemoria; "Giornata" (fuori dal menu dalla 1.31.0); finestre
secondarie (storia dell'esercizio, modifica di una seduta passata, importazione); impaginazione da computer di
Programma e Impostazioni.

## 2. Priorità

**P0 — affidabilità prima di tutto il resto** (senza questi, ogni rilascio è alla cieca)

1. ~~Aggiornare gli e2e alla nuova interfaccia.~~ Fatto nella 1.35.0 per il set essenziale `E2E_ONLY=core` (`screens`, `workout`, `logger`, `localfirst`, `nosrv`, `pairing`, `merge`); gli altri 11 file restano da aggiornare. *M*
2. Completare la checklist Android sul telefono dell'autore, una sezione alla volta, segnando l'esito. *M, serve l'autore*
3. Configurare `OFFSITE_DEST` (chiavetta o disco di rete) e un backup automatico notturno. *S, serve l'autore*
4. ~~Esportazione automatica di un backup sul telefono nell'uso senza server (una copia a settimana in Download).~~ Fatto nella 1.35.0 (`Download/Adnixus`, ultime 4, Android 10+); da provare sul telefono. *S*

**P1 — finire Adnixus** (incarico 02, incrementi 2–4)

0. ~~Regressione della serie in più~~: corretta nella 1.32.1 ("Serie in più, solo oggi" sotto le serie e nel menu ⋯, con "Una serie in meno" finché non è registrata).
5. ~~Peso, Sonno e Orologio nello stile nuovo~~: fatto nella 1.33.0.
6. ~~"Giornata"~~: i promemoria di oggi stanno in Allenamento, la vista è tolta (1.33.0, D-110).
7. ~~Pagina Promemoria e finestre secondarie~~: fatto nella 1.33.0.
8. ~~Computer~~: Impostazioni su due colonne (1.33.0); le scorciatoie 1–4 erano già sulle tre aree. Programma resta a una colonna con le giornate a schede.
9. ~~Pulizia di `app.css`~~: tolte le regole delle viste sparite (1.193 → 959 righe, 1.33.0); il riordino per componente resta da fare.

**P2 — allenamento più utile** (funzioni nuove, in ordine di valore per chi si allena)

10. ~~Scheda dell'esercizio dal catalogo~~: fatto nella 1.34.0 (tecnica scritta da noi, nessuna immagine).
11. ~~Video preferito~~: fatto nella 1.34.0.
12. ~~Settimana di scarico~~: fatto nella 1.34.0: metà serie per eccesso, stesso carico (D-111).
13. ~~Riscaldamento proposto~~: fatto nella 1.34.0: 40/60/80 %, bozze da confermare.
14. **Promemoria del recupero a schermo spento** affidabile anche senza orologio (notifica già presente: da provare
    sul telefono, punto 2). *S*
15. ~~Riepilogo della settimana~~: fatto nella 1.34.0: scheda in Allenamento la domenica sera e il lunedì.
16. ~~Misure corporee~~: fatto nella 1.34.0.
17. ~~Libreria di programmi di esempio~~: fatto nella 1.34.0: full body, upper/lower, push/pull/legs.
18. ~~Note vocali~~: nota rapida per serie fatta nella 1.34.0 (D-112); note vocali scartate.

**P3 — usabile da altre persone** (F6–F7)

19. ~~HTTPS~~: dalla 1.36.0 dietro il Caddy di Armony con Let's Encrypt (D-113); provato dal telefono fuori casa il
    2026-12-18; resta la regola di ritorno sul router per usare lo stesso indirizzo da casa. *M, serve l'autore*
20. ~~Più utenti su un server~~: non serve (D-113): l'app pubblica si usa solo sul telefono, il server resta di
    una persona.
21. ~~Distribuzione: APK firmato scaricabile con le istruzioni di `docs/INSTALL.md`~~: dalla 1.38.0 app pubblica `app.adnixus` nelle release di GitHub, aggiornamenti da lì (D-115). Play Store solo dopo P0 completo. *L*
22. ~~Aggiornamento a Capacitor 7/8 e `connect-client` stabile.~~ Fatto nella 1.37.0 con Capacitor 9.2 (D-114); da provare sul telefono (margini edge-to-edge, notifiche, Health Connect). *M*
23. ~~Pesate in tabella~~: fatto nella 1.39.0 (`weight_logs`, migrazione 20, D-116).

**P4 — manutenzione continua**

24. Dividere `views/logger.js` e `views/settings.js` in moduli per sezione senza cambiare comportamento, con gli e2e
    accesi come rete. *M*
25. Archiviare i dati alimentari legacy in un file di backup dedicato e togliere le API in sola lettura, quando
    nessuna app 1.22 è più in giro (verificabile dal diario delle app). *S*
26. Trovare la causa dell'instabilità di `reliability.e2e.js`. *M*

## 3. Sequenza proposta

1. **Subito** (prossimo incremento): P0.1 e2e, P0.4 backup sul telefono.
2. **Con l'autore**: P0.2 checklist Android, P0.3 backup fuori disco, decisione su "Giornata" (P1.6).
3. **Poi**: P1 completo, rilasciato a blocchi.
4. **Poi**: P2 nell'ordine indicato, un incremento per funzione, ognuno con test e rilascio.
5. **Solo dopo P0 e P1**: P3, perché porta l'app ad altre persone.

## 4. Cosa resta fuori

Alimentazione, pasti e spesa (D-049). Consigli medici o soglie sul battito (regola 4). Calcoli che si presentano
come certezze: il massimale resta una stima e i suggerimenti restano proposte da confermare.
