# Prova di storage SQLite (fase F0)

APK di prova **isolato**, non è FitWeek: id `app.fitweek.storageprobe`, firma debug di Gradle, nessun server,
non va in `mobile/dist` e non viene distribuito. Serve a provare su un telefono vero
`@capacitor-community/sqlite` 6.0.2 con Capacitor 6.2.3 (piano di evoluzione, §4.3).

## Compilare

```bash
experiments/storage-probe/build.sh /percorso/uscita              # APK con il plugin + package-lock.json
experiments/storage-probe/build.sh /percorso/uscita --no-sqlite  # stessa app senza plugin, per misurarne il peso
```

Usa l'immagine `fitweek-android-builder:1` (vedi `mobile/build/Dockerfile`) e le cache in `~/.cache/fitweek-android`.
Se nella cartella c'è `package-lock.json` la build usa `npm ci`, altrimenti lo genera e lo copia nella cartella di uscita.

## Provare sul telefono

`adb install -r storage-probe-sqlite-debug.apk`, poi i pulsanti in quest'ordine:

1. **Scrivi**: una seduta e 5 serie in una transazione (`beginTransaction` + `run` + `executeSet` + `commitTransaction`).
2. **Transazione fallita**: due serie e poi una chiave doppia; il conteggio non deve cambiare. Provata sia con
   transazione esplicita sia con `executeSet(transaction: true)`.
3. Chiudere l'app a forza (Impostazioni → App → Arresto forzato), riaprirla e premere **Leggi**: i dati devono esserci.
4. **Migra a v2**: `ALTER TABLE set_entry ADD COLUMN rir INT` + tabella `schema_version`, eseguita due volte di fila.
5. **Esporta**: JSON fatto dalla pagina (dimensione e tempo) e `exportToJson` del plugin.
6. **Ripristina**: il JSON nel database `fitweek_probe_restore` in una transazione e confronto riga per riga.
7. **Bulk**: 50 000 serie (50 sedute × 1000) a blocchi da 1000, ognuno in una transazione; tempo dell'inserimento
   e di `SELECT … WHERE session_id = ?` con indice, più il piano della query.

Ogni riga del registro dice PASS/FAIL e resta salvata (localStorage) dopo la chiusura dell'app.
"Azzera tutto" elimina i due database.

## Note sul plugin (lette dal codice di 6.0.2)

- Su Android usa sempre SQLCipher (`net.zetetic:android-database-sqlcipher:4.5.3`), anche senza cifratura:
  `libsqlcipher.so` per 4 ABI entra nell'APK.
- `executeSet` con `values` come array di array costruisce un solo `INSERT … VALUES (…),(…)` scrivendo i valori
  nel testo SQL (con `DatabaseUtils.sqlEscapeString`), non come parametri legati.
- `rollbackTransaction` chiude la transazione senza `setTransactionSuccessful`, cioè la annulla.
