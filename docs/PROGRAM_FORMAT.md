# Formato `fitweek.program` v2 (F4, D-068; v2: superserie, D-085)

File di scambio dei programmi di allenamento: si importa ed esporta in Impostazioni → Programma. Nome consigliato
`nome-del-programma.fitweek.json`, UTF-8, JSON puro (al massimo 512 KB).

**Fonte unica del contratto**: `static/js/workout/programformat.js` (`SCHEMA`, JSON Schema 2020-12; `EXAMPLE`;
`conversionPrompt()`). Lo stesso schema è quello che l'importatore verifica (`static/js/jsonschema.js`, che rifiuta
le parole chiave che non controlla) e quello che il prompt per la chat contiene. Cambiarlo = nuova `schemaVersion`.

## Struttura

| Campo | Contenuto |
|---|---|
| `format` | sempre `"fitweek.program"` |
| `schemaVersion` | `2` (separata dalla versione dell'app). L'app legge anche i file `1`, che sono un v2 senza `group` |
| `program` | `title` (≤ 60), `description` (≤ 1000), `weeks` (1–52 o `null` = non indicata), `days` (1–20) |
| `program.days[]` | `key` (locale al file), `title` (≤ 40), `exercises` (≤ 40): una voce per **ogni presenza** dell'esercizio |
| `exercises[]` | `key` (univoca nel file), `exerciseKey` (→ `catalog`), `group` (v2: stessa stringa per esercizi vicini eseguiti a giro, superserie o circuito; `null` se da solo), `prescriptions` (1–52), `notes` |
| `prescriptions[]` | `weeks` (le settimane in cui vale), `setGroups` (≤ 10; vuoto = esercizio assente in quelle settimane) |
| `setGroups[]` | `count` (1–20), `kind` (`normal\|warmup\|drop\|failure`), `target`, `restSeconds` (o `null`), `load` (o `null`) |
| `target` | `{type:"reps", min, max}` · `{type:"time", seconds}` · `{type:"text", text}` (≤ 20, testo originale) |
| `load` | `{value, unit: kg\|lb\|percent1RM, basis: total\|perDumbbell\|added\|assisted\|unspecified}` |
| `catalog[]` | `key`, `name` (≤ 120), `modality`, `equipment`, `muscleGroup`, `videoUrl` (solo `https://`), `notes` |
| `source` | `kind` (`pdf\|fitweek\|manual\|example`), `fileName` (meglio `null`) |
| `unresolved[]` | dubbi della conversione: `path`, `original`, `page`, `reason` |

Un valore assente resta `null` o stringa vuota: niente numeri inventati. Nessun dato personale (sedute, date,
misure, account, server) appartiene al file.

## Cosa fa l'app

1. **Rifiuta** (nulla viene salvato): JSON illeggibile, altro `format`, `schemaVersion` diversa da 1 e 2, campi non previsti o
   fuori dai limiti, key doppie, `exerciseKey` senza catalogo, settimane oltre `weeks`, `min` > `max`. Il messaggio
   dice dove ("Seduta A → Lat machine → settimana 2"), con il percorso tecnico per la chat.
2. **Da verificare** (si importa, i punti restano annotati nel programma finché l'utente non li segna come verificati, uno per uno o tutti):
   le voci di `unresolved`, settimane senza prescrizione (contate senza serie), settimane in due prescrizioni (vale la
   prima), durata assente (si usa l'ultima settimana citata).
3. **Non importato**, dichiarato nell'anteprima, perché il programma di FitWeek oggi ha per esercizio un solo testo di
   ripetizioni, un recupero e il numero di serie per settimana: carichi, serie di riscaldamento, tipo delle serie,
   ripetizioni o recuperi diversi tra serie o settimane (resta il primo), durata al posto delle ripetizioni (resta
   come testo, es. "30 s"), più di 20 serie in una settimana. Le `notes` dell'esercizio (e del catalogo) diventano le
   istruzioni del programma (D-074).
4. L'importazione crea un **programma salvato, non attivo**, con ids nuovi; la seconda presenza dello stesso movimento
   nella giornata diventa un'altra occorrenza (`of`, D-063). Lo stesso contenuto importato di nuovo è riconosciuto
   dall'impronta (`programFile.fingerprint`) e si può importare solo come copia.

5. **Aggiornare il programma in uso** (D-069), dall'anteprima: prima le differenze, poi giornate, esercizi e durata del
   file sostituiscono quelli del programma in uso. Gli esercizi con lo stesso nome tengono il loro id (storico e
   record continuano), quelli che escono vanno in archivio, la versione di prima resta tra le versioni.

## Esportazione

Le superserie (D-078) diventano `group` ("s1", "s2"… per giornata); un `group` senza un esercizio vicino dello stesso gruppo è un limite dichiarato in anteprima e l'esercizio si fa da solo.

Un carico con `basis: "perDumbbell"` rende l'esercizio "kg di un manubrio" (D-091); il valore resta un limite dichiarato.

Non esportati (il formato non li prevede): passo del peso per esercizio (D-072), kg di un manubrio e ripetizioni per lato (D-091), programmi salvati oltre a quello scelto, calendario.

Il programma in uso o uno salvato diventa un file v2: una voce di catalogo per movimento (stesso nome, video e gruppo),
le settimane raggruppate per numero di serie, `"8–10"` → `reps 8–10`, `"12"` → `reps 12`, `"30 s"` → `time 30`, ogni
altro testo → `text`. La scheda del PDF dell'autore esportata e reimportata dà le stesse giornate, serie per
settimana, ripetizioni, video e gruppi (test `tests/js/programfile.test.mjs` sulla fixture tenuta uguale a
`app/seed.py`).
