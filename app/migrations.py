"""Migrazioni versionate, idempotenti e solo additive.

Ogni migrazione è una funzione che riceve una connessione già in transazione.
Prima di applicare migrazioni a un DB che contiene dati viene creato un backup
automatico in <db_dir>/backups/pre-migration-*.sqlite.
"""
import json
import logging
import sqlite3
import uuid
from datetime import datetime
from pathlib import Path
from typing import Callable

from .db import backup_to, connect, transaction
from .seed import initial_state, legacy_initial_state

log = logging.getLogger("fitweek.migrations")

Migration = tuple[int, str, Callable[[sqlite3.Connection], None]]
EPOCH = "1970-01-01T00:00:00+00:00"  # orario di modifica sconosciuto: qualunque modifica vera è più recente


def _m001_app_state(c: sqlite3.Connection) -> None:
    c.execute(
        "CREATE TABLE IF NOT EXISTS app_state ("
        "id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, json TEXT NOT NULL)"
    )
    if not c.execute("SELECT 1 FROM app_state WHERE id=1").fetchone():
        c.execute(
            "INSERT INTO app_state VALUES (1, 1, ?)",
            (json.dumps(initial_state(), ensure_ascii=False),),
        )


def _m002_sessions(c: sqlite3.Connection) -> None:
    c.execute(
        "CREATE TABLE IF NOT EXISTS sessions ("
        "id TEXT PRIMARY KEY, created_at TEXT NOT NULL, user_agent TEXT NOT NULL DEFAULT '')"
    )


# Correzioni verificate sul PDF (docs/TRAINING_PROGRAM.md). Applicate solo se il valore
# corrente è esattamente quello errato del seed originale: non toccano modifiche dell'utente.
PROGRESSION_FIXES = {
    ("B", "b6"): ([3, 3, 3, 4, 4, 4, 4, 4], [3, 3, 3, 3, 4, 4, 4, 4]),
    ("C", "c5"): ([5, 5, 5, 5, 5, 6, 6, 6], [5, 5, 5, 5, 5, 5, 6, 6]),
}


def _m003_fix_progressions(c: sqlite3.Connection) -> None:
    row = c.execute("SELECT version, json FROM app_state WHERE id=1").fetchone()
    if not row:
        return
    version, blob = row
    state = json.loads(blob)
    changed = []
    for (day, ex_id), (wrong, right) in PROGRESSION_FIXES.items():
        for ex in state.get("routines", {}).get(day, []):
            if ex.get("id") == ex_id and ex.get("sets") == wrong:
                ex["sets"] = right
                changed.append(ex_id)
    if changed:
        # La versione aumenta: i client aperti riceveranno 409 invece di sovrascrivere la correzione.
        c.execute(
            "UPDATE app_state SET version=?, json=? WHERE id=1",
            (version + 1, json.dumps(state, ensure_ascii=False)),
        )
        log.info("progressioni corrette", extra={"fields": {"exercises": changed}})


def _m004_workout_tables(c: sqlite3.Connection) -> None:
    """Sedute e serie in tabelle dedicate (D-003/D-005). I workouts del blob vengono copiati;
    il blob resta intatto come riferimento/rollback ma non viene più usato dall'interfaccia."""
    c.execute(
        """CREATE TABLE IF NOT EXISTS workout_sessions (
            id TEXT PRIMARY KEY,
            routine TEXT NOT NULL,
            week INTEGER NOT NULL,
            date TEXT NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('in_progress','done','skipped')),
            started_at TEXT,
            ended_at TEXT,
            duration_min REAL,
            cardio_min REAL,
            notes TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'app',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
        )"""
    )
    c.execute("CREATE INDEX IF NOT EXISTS idx_ws_routine_date ON workout_sessions(routine, date)")
    c.execute(
        """CREATE TABLE IF NOT EXISTS set_logs (
            session_id TEXT NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
            exercise_id TEXT NOT NULL,
            set_index INTEGER NOT NULL,
            kg REAL,
            reps INTEGER,
            rir INTEGER,
            completed INTEGER NOT NULL DEFAULT 1,
            logged_at TEXT NOT NULL,
            PRIMARY KEY (session_id, exercise_id, set_index)
        )"""
    )
    row = c.execute("SELECT json FROM app_state WHERE id=1").fetchone()
    if not row:
        return
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    for w in json.loads(row[0]).get("workouts", []):
        if not all(w.get(k) for k in ("id", "routine", "date")):
            log.warning("seduta v1 incompleta non copiata", extra={"fields": {"id": w.get("id")}})
            continue
        c.execute(
            "INSERT OR IGNORE INTO workout_sessions (id, routine, week, date, status, duration_min, notes,"
            " source, created_at, updated_at) VALUES (?, ?, ?, ?, 'done', ?, ?, 'v1-blob', ?, ?)",
            (w["id"], w["routine"], w.get("week") or 1, w["date"], w.get("duration"), w.get("notes", ""), now, now),
        )
        for s in w.get("sets", []):
            if not s.get("exerciseId") or not s.get("set"):
                continue
            c.execute(
                "INSERT OR IGNORE INTO set_logs (session_id, exercise_id, set_index, kg, reps, completed,"
                " logged_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
                (w["id"], s["exerciseId"], s["set"], s.get("kg"), s.get("reps"), w["date"]),
            )


# Pasti abituali con valori nutrizionali STIMATI (medie indicative per porzione tipica, non
# misurate): sono marcati nutrition_source='estimate' e l'interfaccia li mostra come stima.
DEFAULT_MEAL_TEMPLATES = [
    # (id, slot, nome, kcal, proteine g, nota)
    ("t-mensa-primo", "lunch", "Primo + contorno (mensa)", 550, 15, "Porzione tipica di pasta/riso condito + verdure; molto variabile."),
    ("t-secondo", "dinner", "Secondo del lavoro", 300, 28, "Carne o pesce, porzione ~150 g cotta; variabile."),
    ("t-secondo-pane", "dinner", "Secondo del lavoro + pane", 430, 32, "Con ~50 g di pane."),
    ("t-secondo-verdure", "dinner", "Secondo del lavoro + verdure", 350, 29, "Con una porzione di verdure."),
    ("t-banana", "pre_workout", "Banana", 105, 1, "Banana media."),
    ("t-yogurt-greco", "pre_workout", "Yogurt greco 0% (170 g)", 100, 17, "Verifica l'etichetta del prodotto."),
    ("t-gallette", "pre_workout", "Gallette di riso (3)", 105, 2, "Verifica l'etichetta del prodotto."),
    ("t-frutta", "snack", "Frutta (1 porzione)", 70, 1, "Mela, pera, arancia…"),
    ("t-pasta-tonno", "lunch", "Pasta + tonno + verdure", 600, 30, "~90 g pasta, 1 scatoletta di tonno al naturale."),
    ("t-riso-legumi", "lunch", "Riso + legumi + verdure", 550, 20, "~80 g riso, 1 confezione di legumi."),
    ("t-pollo-patate", "dinner", "Pollo + patate + verdure", 550, 40, "~150 g pollo, ~200 g patate."),
    ("t-frittata", "dinner", "Frittata (2 uova) + pane + verdure", 450, 20, ""),
    ("t-dolce-colleghi", "other", "Dolce dei colleghi", 250, 4, "Molto variabile."),
    ("t-sushi", "other", "Sushi / cena fuori", 800, 35, "Molto variabile."),
]

GYM_DAYS = (0, 2, 4)
GYM_CODE = {0: "A", 2: "B", 4: "C"}


def default_reminders() -> list[tuple]:
    """Promemoria ricavati dalla routine dell'utente (CLAUDE.md). Tutti modificabili."""
    r = []
    for d in range(7):
        work = d < 5
        if work:
            r.append((d, "13:00", "meal", "lunch", "Pranzo al lavoro: cosa hai preso?", "log_meal"))
        else:
            r.append((d, "13:00", "meal", "lunch", "Pranzo", "log_meal"))
        if d in GYM_DAYS:
            r.append((d, "18:30", "meal", "pre_workout", "Spuntino pre-palestra", "log_meal"))
            r.append((d, "19:15", "workout", None, f"Palestra alle 19:30 · Giorno {GYM_CODE[d]}", "start_workout"))
            r.append((d, "22:30", "meal", "dinner", "Cena: secondo del lavoro", "log_meal"))
            r.append((d, "23:30", "sleep", None, "Verso il letto: obiettivo mezzanotte", "none"))
        else:
            r.append((d, "17:00", "meal", "snack", "Spuntino", "log_meal"))
            r.append((d, "20:00", "meal", "dinner", "Cena: secondo del lavoro" if work else "Cena: qualcosa di semplice da casa", "log_meal"))
            r.append((d, "23:45", "sleep", None, "Inizia a staccare: prova ad anticipare il sonno", "none"))
    r.append((1, "08:00", "weigh_in", None, "Pesata (a digiuno, dopo il bagno)", "log_weight"))
    r.append((4, "08:00", "weigh_in", None, "Pesata (a digiuno, dopo il bagno)", "log_weight"))
    r.append((6, "18:00", "shopping", None, "Ordina la spesa Esselunga (consegna lunedì)", "open_shopping"))
    return r


def _m005_meals_and_reminders(c: sqlite3.Connection) -> None:
    c.execute(
        """CREATE TABLE IF NOT EXISTS meal_templates (
            id TEXT PRIMARY KEY,
            slot TEXT NOT NULL,
            name TEXT NOT NULL,
            kcal REAL,
            protein_g REAL,
            nutrition_source TEXT,
            nutrition_note TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS meal_logs (
            id TEXT PRIMARY KEY,
            date TEXT NOT NULL,
            slot TEXT NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('eaten','skipped')),
            description TEXT NOT NULL DEFAULT '',
            template_id TEXT,
            kcal REAL,
            protein_g REAL,
            nutrition_source TEXT,
            note TEXT NOT NULL DEFAULT '',
            logged_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
        )"""
    )
    c.execute("CREATE INDEX IF NOT EXISTS idx_meal_logs_date ON meal_logs(date)")
    c.execute(
        """CREATE TABLE IF NOT EXISTS reminders (
            id TEXT PRIMARY KEY,
            weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
            time TEXT NOT NULL,
            kind TEXT NOT NULL,
            slot TEXT,
            title TEXT NOT NULL,
            action TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS reminder_acks (
            reminder_id TEXT NOT NULL,
            date TEXT NOT NULL,
            status TEXT NOT NULL CHECK(status IN ('done','dismissed','snoozed')),
            snooze_until TEXT,
            at TEXT NOT NULL,
            PRIMARY KEY (reminder_id, date)
        )"""
    )
    if _new_install(c):
        return
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    if not c.execute("SELECT 1 FROM meal_templates LIMIT 1").fetchone():
        for pos, (tid, slot, name, kcal, prot, note) in enumerate(DEFAULT_MEAL_TEMPLATES):
            c.execute(
                "INSERT INTO meal_templates VALUES (?, ?, ?, ?, ?, 'estimate', ?, ?, ?, ?, NULL)",
                (tid, slot, name, kcal, prot, note, pos, now, now),
            )
    if not c.execute("SELECT 1 FROM reminders LIMIT 1").fetchone():
        for d, time_, kind, slot, title, action in default_reminders():
            rid = f"r{d}-{time_.replace(':', '')}-{kind}"
            c.execute(
                "INSERT INTO reminders VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
                (rid, d, time_, kind, slot, title, action, now, now),
            )


# Catalogo piatti (mensa e casa) con valori STIMATI per porzione tipica: marcati 'estimate'.
# Categorie come nel menu della mensa aziendale. Si arricchisce con i piatti inseriti dall'utente.
DEFAULT_FOODS = [
    # (id, categoria, nome, kcal, proteine g, nota)
    ("f-pasta", "primo", "Pasta (porzione mensa, senza salsa)", 330, 11, "~90 g di pasta secca"),
    ("f-riso", "primo", "Riso (porzione, senza salsa)", 320, 6, "~85 g di riso crudo"),
    ("f-minestra", "primo", "Minestra / zuppa", 180, 6, ""),
    ("f-farro", "primo", "Insalata di farro con formaggio e verdure", 420, 14, ""),
    ("f-torta-salata", "primo", "Torta salata", 350, 10, ""),
    ("f-salsa-pomodoro", "salsa", "Salsa al pomodoro", 50, 2, ""),
    ("f-salsa-verdure", "salsa", "Salsa di verdure", 70, 2, ""),
    ("f-amatriciana", "salsa", "Salsa all'amatriciana", 140, 5, ""),
    ("f-burrino", "salsa", "Burro (burrino ~10 g)", 75, 0, ""),
    ("f-olio", "salsa", "Olio extravergine (1 cucchiaio)", 90, 0, ""),
    ("f-pollo", "secondo", "Petto di pollo ai ferri", 200, 35, "~150 g cotto"),
    ("f-scaloppina", "secondo", "Scaloppina al pomodoro", 260, 30, ""),
    ("f-pesce", "secondo", "Filetto di pesce gratinato", 220, 28, ""),
    ("f-mozzarella", "secondo", "Mozzarella fior di latte (125 g)", 315, 23, ""),
    ("f-cotto", "secondo", "Prosciutto cotto (100 g)", 215, 20, ""),
    ("f-ratatouille", "secondo", "Ratatouille", 120, 3, ""),
    ("f-spiedini", "piatto_unico", "Spiedini di carne mista", 350, 30, ""),
    ("f-verdure-vapore", "contorno", "Verdure al vapore (broccoli…)", 45, 4, ""),
    ("f-patate-forno", "contorno", "Patate al forno", 200, 4, ""),
    ("f-insalata", "contorno", "Insalata / cavolo cappuccio (senza condimento)", 30, 1, ""),
    ("f-mela", "frutta", "Mela", 80, 0, ""),
    ("f-yogurt", "frutta", "Yogurt (125 g)", 120, 4, ""),
    ("f-dessert", "dessert", "Dessert / torta (fetta)", 300, 4, ""),
    ("f-pane", "pane", "Pane, pagnottina (~100 g)", 270, 9, "2 pagnottine ≈ 200 g"),
    ("f-acqua", "altro", "Acqua", 0, 0, ""),
]


def _m006_meal_items_and_foods(c: sqlite3.Connection) -> None:
    """Pasti composti da più voci (vassoio della mensa) + catalogo piatti. Solo aggiunte."""
    cols = {r[1] for r in c.execute("PRAGMA table_info(meal_logs)")}
    if "items" not in cols:
        c.execute("ALTER TABLE meal_logs ADD COLUMN items TEXT")  # JSON: [{name, category, qty, kcal, protein_g, ...}]
    c.execute(
        """CREATE TABLE IF NOT EXISTS foods (
            id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            name TEXT NOT NULL,
            kcal REAL,
            protein_g REAL,
            nutrition_source TEXT,
            note TEXT NOT NULL DEFAULT '',
            use_count INTEGER NOT NULL DEFAULT 0,
            last_used TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
        )"""
    )
    c.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_foods_name ON foods(lower(name)) WHERE deleted_at IS NULL")
    now = datetime.now().astimezone().isoformat(timespec="seconds")
    if _new_install(c):
        return
    if not c.execute("SELECT 1 FROM foods LIMIT 1").fetchone():
        for fid, cat, name, kcal, prot, note in DEFAULT_FOODS:
            c.execute("INSERT INTO foods (id, category, name, kcal, protein_g, nutrition_source, note, created_at,"
                      " updated_at) VALUES (?, ?, ?, ?, ?, 'estimate', ?, ?, ?)", (fid, cat, name, kcal, prot, note, now, now))
    # Abitudine dichiarata dall'utente: dopo la palestra ~2 pagnottine di pane (~200 g) con il secondo.
    c.execute(
        "INSERT OR IGNORE INTO meal_templates VALUES ('t-secondo-pane2', 'dinner',"
        " 'Secondo del lavoro + 2 pagnottine (~200 g)', 840, 46, 'estimate', 'Secondo ~300 kcal + pane ~540 kcal.',"
        " 2, ?, ?, NULL)",
        (now, now),
    )


def _m007_sleep_notes_spend(c: sqlite3.Connection) -> None:
    """Sonno (per giorno di risveglio), note per esercizio, spesa reale settimanale. Solo aggiunte."""
    c.execute(
        """CREATE TABLE IF NOT EXISTS sleep_logs (
            date TEXT PRIMARY KEY,
            bed_time TEXT NOT NULL,
            wake_time TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'manual',
            note TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,
            deleted_at TEXT
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS exercise_notes (
            exercise_id TEXT PRIMARY KEY,
            note TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS grocery_spend (
            week_start TEXT PRIMARY KEY,
            amount REAL NOT NULL CHECK(amount >= 0),
            note TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        )"""
    )


def _parse_qty(text: str) -> tuple[float | None, str]:
    """Estrae (quantità numerica, unità) da una stringa libera (es. '2 × 500 g' → (1000.0, 'g'))."""
    import re

    s = (text or "").strip().lower().replace(",", ".")
    if not s:
        return None, ""
    mult = re.match(r"^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g|l|ml)\b", s)
    if mult:
        val, unit = float(mult.group(1)) * float(mult.group(2)), mult.group(3)
        return (val * 1000, "g") if unit == "kg" else (val * 1000, "ml") if unit == "l" else (val, unit)
    rng = re.match(r"^(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*(kg|g|l|ml)\b", s)
    if rng:
        val, unit = (float(rng.group(1)) + float(rng.group(2))) / 2, rng.group(3)
        return (val * 1000, "g") if unit == "kg" else (val * 1000, "ml") if unit == "l" else (round(val), unit)
    m = re.match(r"^(\d+(?:\.\d+)?)\s*(.*)$", s)
    if not m:
        return None, ""
    val, rest = float(m.group(1)), m.group(2).strip()
    if rest in ("kg", "chilo", "chili"):
        return val * 1000, "g"
    if rest in ("g", "gr", "grammi"):
        return val, "g"
    if rest in ("l", "lt", "litro", "litri"):
        return val * 1000, "ml"
    if rest in ("ml",):
        return val, "ml"
    if not rest or rest in ("pz", "pezzo", "pezzi", "uova"):
        return val, "pz"
    return val, "conf"


def _m008_sessions_and_quantities(c: sqlite3.Connection) -> None:
    """Rinnovo scorrevole delle sessioni (`last_seen_at`) + quantità numeriche con unità per spesa/dispensa
    e ingredienti strutturati per il piano settimanale. Solo aggiunte."""
    cols = {r[1] for r in c.execute("PRAGMA table_info(sessions)")}
    if "last_seen_at" not in cols:
        c.execute("ALTER TABLE sessions ADD COLUMN last_seen_at TEXT")
    c.execute("UPDATE sessions SET last_seen_at = created_at WHERE last_seen_at IS NULL")

    row = c.execute("SELECT version, json FROM app_state WHERE id=1").fetchone()
    if not row:
        return
    version, blob = row
    state = json.loads(blob)
    changed = False
    for section in ("groceries", "inventory"):
        for item in state.get(section, []):
            if "amount" not in item or "unit" not in item:
                amt, unit = _parse_qty(item.get("qty", ""))
                item.setdefault("amount", amt)
                item.setdefault("unit", unit)
                changed = True
    seed_meals = legacy_initial_state()["meals"]
    for day, d_obj in state.get("meals", {}).items():
        if isinstance(d_obj, dict) and "items" not in d_obj:
            d_obj["items"] = seed_meals.get(day, {}).get("items", [])
            changed = True
    if changed:
        c.execute(
            "UPDATE app_state SET version=?, json=? WHERE id=1",
            (version + 1, json.dumps(state, ensure_ascii=False)),
        )


def _m009_set_tombstones(c: sqlite3.Connection) -> None:
    """Segno di eliminazione per ogni posizione di serie (seduta, esercizio, numero): permette di scartare un
    PUT offline più vecchio dell'eliminazione, che altrimenti ricreerebbe la serie. Solo una tabella nuova:
    nessuna riga esistente viene toccata. I segni spariscono con la seduta (ON DELETE CASCADE)."""
    c.execute(
        """CREATE TABLE IF NOT EXISTS set_tombstones (
            session_id TEXT NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
            exercise_id TEXT NOT NULL,
            set_index INTEGER NOT NULL,
            deleted_at TEXT NOT NULL,
            PRIMARY KEY (session_id, exercise_id, set_index)
        )"""
    )


def _m010_set_kind(c: sqlite3.Connection) -> None:
    """Tipo di serie (normale, riscaldamento, drop set, a cedimento). Solo una colonna nuova con valore
    predefinito: le serie già registrate restano "normal" e nient'altro viene toccato."""
    if "kind" not in {row[1] for row in c.execute("PRAGMA table_info(set_logs)")}:
        c.execute("ALTER TABLE set_logs ADD COLUMN kind TEXT NOT NULL DEFAULT 'normal'")


def _m011_watch_data(c: sqlite3.Connection) -> None:
    """Dati dall'orologio letti da Health Connect (D-040): minuti per fase del sonno, passi e battito a riposo
    per giorno, battito medio e massimo per seduta. Colonne nullable e tabelle nuove: nulla di esistente cambia.
    Il battito sparisce con la seduta (ON DELETE CASCADE), come i segni di eliminazione delle serie."""
    cols = {row[1] for row in c.execute("PRAGMA table_info(sleep_logs)")}
    for col in ("deep_min", "light_min", "rem_min", "awake_min"):
        if col not in cols:
            c.execute(f"ALTER TABLE sleep_logs ADD COLUMN {col} INTEGER")
    c.execute(
        """CREATE TABLE IF NOT EXISTS health_days (
            date TEXT PRIMARY KEY,
            steps INTEGER CHECK(steps IS NULL OR steps >= 0),
            resting_hr INTEGER,
            updated_at TEXT NOT NULL
        )"""
    )
    c.execute(
        """CREATE TABLE IF NOT EXISTS workout_heart (
            session_id TEXT PRIMARY KEY REFERENCES workout_sessions(id) ON DELETE CASCADE,
            avg_bpm INTEGER NOT NULL,
            max_bpm INTEGER NOT NULL,
            samples INTEGER NOT NULL,
            updated_at TEXT NOT NULL
        )"""
    )


def _m012_watch_more(c: sqlite3.Connection) -> None:
    """Variabilità del battito (HRV, RMSSD in ms) e ossigeno nel sangue (SpO2, %) per giorno, letti dall'orologio
    tramite Health Connect (1.15). Colonne nullable: i giorni già salvati restano com'erano."""
    cols = {row[1] for row in c.execute("PRAGMA table_info(health_days)")}
    for col, kind in (("hrv_ms", "INTEGER"), ("spo2", "INTEGER")):
        if col not in cols:
            c.execute(f"ALTER TABLE health_days ADD COLUMN {col} {kind}")


def _m013_heart_curve(c: sqlite3.Connection) -> None:
    """Curva del battito della seduta (1.17): punti ogni 30 s con media e massimo, in JSON, per il grafico e il
    picco di ogni serie. Nullable: il battito già salvato resta com'era, senza curva."""
    if "curve" not in {row[1] for row in c.execute("PRAGMA table_info(workout_heart)")}:
        c.execute("ALTER TABLE workout_heart ADD COLUMN curve TEXT")


def _m014_reminder_tombstones(c: sqlite3.Connection) -> None:
    """Segno di eliminazione dei promemoria (1.21, chiude il limite di D-036): una modifica fatta offline prima
    dell'eliminazione e arrivata dopo non ricrea il promemoria. Solo una tabella nuova, come `set_tombstones`."""
    c.execute(
        """CREATE TABLE IF NOT EXISTS reminder_tombstones (
            id TEXT PRIMARY KEY,
            deleted_at TEXT NOT NULL
        )"""
    )


def _m015_session_plan(c: sqlite3.Connection) -> None:
    """Fotografia del programma nella seduta (1.25.3, D-061): nome del programma e della giornata, esercizi e serie
    previste all'avvio, in JSON. Nullable: le sedute già salvate restano com'erano e si leggono dal programma."""
    if "plan" not in {row[1] for row in c.execute("PRAGMA table_info(workout_sessions)")}:
        c.execute("ALTER TABLE workout_sessions ADD COLUMN plan TEXT")


def _m016_client_logs(c: sqlite3.Connection) -> None:
    """Diario dell'app (1.25.9, D-067): errori ed eventi mandati dai dispositivi, per capire come si comporta l'app
    sul telefono. Dati di diagnosi, non dell'utente: fuori dal backup, i più vecchi si eliminano da soli."""
    c.execute(
        """CREATE TABLE IF NOT EXISTS client_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            received_at TEXT NOT NULL,
            at TEXT NOT NULL,
            client_id TEXT NOT NULL,
            app_version TEXT NOT NULL,
            platform TEXT NOT NULL,
            level TEXT NOT NULL,
            source TEXT NOT NULL,
            message TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            count INTEGER NOT NULL DEFAULT 1
        )"""
    )
    c.execute("CREATE INDEX IF NOT EXISTS idx_client_logs_received ON client_logs(received_at)")


def _m017_set_times_and_session_layout(c: sqlite3.Connection) -> None:
    """Tempi e identità delle serie, seduta persistente (1.29.0, D-101). Solo colonne nuove:
    - `set_logs.set_id`: id stabile della serie (le vecchie: "esercizio.indice", unico nella seduta);
    - `set_logs.logged_at` resta il momento della registrazione (ora non cambia più con una correzione);
      `updated_at` + `rev` sono l'ultima modifica e la revisione; `performed_at` + `time_basis`
      (logged|declared|estimated|unknown) dicono quando è stata fatta davvero una serie inserita dopo;
    - `workout_sessions.layout`: occorrenze e scelte della seduta (JSON), `rev` della seduta."""
    cols = {row[1] for row in c.execute("PRAGMA table_info(set_logs)")}
    for col, kind in (("set_id", "TEXT"), ("performed_at", "TEXT"), ("time_basis", "TEXT NOT NULL DEFAULT 'logged'"),
                      ("updated_at", "TEXT"), ("rev", "INTEGER NOT NULL DEFAULT 1")):
        if col not in cols:
            c.execute(f"ALTER TABLE set_logs ADD COLUMN {col} {kind}")
    c.execute("UPDATE set_logs SET set_id = exercise_id || '.' || set_index WHERE set_id IS NULL")
    c.execute("UPDATE set_logs SET updated_at = logged_at WHERE updated_at IS NULL")
    cols = {row[1] for row in c.execute("PRAGMA table_info(workout_sessions)")}
    for col, kind in (("layout", "TEXT"), ("rev", "INTEGER NOT NULL DEFAULT 1")):
        if col not in cols:
            c.execute(f"ALTER TABLE workout_sessions ADD COLUMN {col} {kind}")


def _m018_server_identity(c: sqlite3.Connection) -> None:
    """Identità del server e importazioni dai telefoni (1.30.0, D-105). `server_meta.server_id` non dipende
    dall'indirizzo (cambiare URL non cambia archivio); `generation` cambia con un ripristino, così i telefoni rimasti
    indietro se ne accorgono. `sync_imports`: un'importazione già fatta non si ripete."""
    c.execute("CREATE TABLE IF NOT EXISTS server_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    c.execute("INSERT OR IGNORE INTO server_meta VALUES ('server_id', ?)", (uuid.uuid4().hex,))
    c.execute("INSERT OR IGNORE INTO server_meta VALUES ('generation', '1')")
    c.execute(
        """CREATE TABLE IF NOT EXISTS sync_imports (
            import_id TEXT PRIMARY KEY,
            finished_at TEXT NOT NULL,
            sessions INTEGER NOT NULL,
            state_version INTEGER NOT NULL
        )"""
    )


def _m019_set_notes(c: sqlite3.Connection) -> None:
    """Nota rapida per serie (1.34.0, P2.18): solo una colonna nuova, vuota per le serie di prima."""
    cols = {row[1] for row in c.execute("PRAGMA table_info(set_logs)")}
    if "note" not in cols:
        c.execute("ALTER TABLE set_logs ADD COLUMN note TEXT NOT NULL DEFAULT ''")


def _m020_weight_logs(c: sqlite3.Connection) -> None:
    """Pesate in tabella (1.39.0, D-116): una per giorno, con il segno di eliminazione come il sonno. Le pesate del
    blob vengono copiate (la prima di ogni giorno, se ce ne fosse più d'una); il campo `weights` del blob resta com'è,
    congelato come `workouts` dalla migrazione 4: nulla viene tolto."""
    c.execute(
        """CREATE TABLE IF NOT EXISTS weight_logs (
            date TEXT PRIMARY KEY,
            weight REAL NOT NULL CHECK(weight > 0),
            waist REAL,
            note TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'manual',
            updated_at TEXT NOT NULL,
            deleted_at TEXT
        )"""
    )
    row = c.execute("SELECT json FROM app_state WHERE id=1").fetchone()
    for w in (json.loads(row[0]).get("weights", []) if row else []):
        c.execute("INSERT OR IGNORE INTO weight_logs (date, weight, waist, note, source, updated_at)"
                  " VALUES (?, ?, ?, ?, ?, ?)",
                  (w["date"], w["weight"], w.get("waist"), w.get("note") or "", w.get("source") or "manual",
                   EPOCH))


MIGRATIONS: list[Migration] = [
    (1, "app_state", _m001_app_state),
    (2, "sessions", _m002_sessions),
    (3, "fix_progressions_b6_c5", _m003_fix_progressions),
    (4, "workout_tables", _m004_workout_tables),
    (5, "meals_and_reminders", _m005_meals_and_reminders),
    (6, "meal_items_and_foods", _m006_meal_items_and_foods),
    (7, "sleep_notes_spend", _m007_sleep_notes_spend),
    (8, "sessions_and_quantities", _m008_sessions_and_quantities),
    (9, "set_tombstones", _m009_set_tombstones),
    (10, "set_kind", _m010_set_kind),
    (11, "watch_data", _m011_watch_data),
    (12, "watch_more", _m012_watch_more),
    (13, "heart_curve", _m013_heart_curve),
    (14, "reminder_tombstones", _m014_reminder_tombstones),
    (15, "session_plan", _m015_session_plan),
    (16, "client_logs", _m016_client_logs),
    (17, "set_times_and_session_layout", _m017_set_times_and_session_layout),
    (18, "server_identity", _m018_server_identity),
    (19, "set_notes", _m019_set_notes),
    (20, "weight_logs", _m020_weight_logs),
]


def _applied(c: sqlite3.Connection) -> set[int]:
    c.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations ("
        "version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)"
    )
    return {r[0] for r in c.execute("SELECT version FROM schema_migrations")}


def _has_user_tables(c: sqlite3.Connection) -> bool:
    return bool(c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='app_state'").fetchone())


def _new_install(c: sqlite3.Connection) -> bool:
    """Vero mentre si crea un DB da zero (segno in una tabella TEMP, che non finisce nel file). Un'installazione nuova
    non riceve i promemoria della routine dell'autore, i pasti abituali né il catalogo alimentare (D-050); chi
    aggiorna un DB esistente li riceve come prima."""
    return bool(c.execute("SELECT 1 FROM sqlite_temp_master WHERE name='new_install'").fetchone())


def _prune(backup_dir: Path, keep: int) -> None:
    files = sorted(backup_dir.glob("pre-migration-*.sqlite"), key=lambda p: p.stat().st_mtime, reverse=True)
    for old in files[keep:]:
        old.unlink(missing_ok=True)


def run_migrations(db_path: Path, backup_dir: Path, keep_backups: int = 10) -> int:
    """Applica le migrazioni mancanti. Restituisce la versione di schema risultante."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with connect(db_path) as c:
        c.execute("PRAGMA journal_mode=WAL")
        applied = _applied(c)
        pending = [m for m in MIGRATIONS if m[0] not in applied]
        if not _has_user_tables(c):
            c.execute("CREATE TEMP TABLE IF NOT EXISTS new_install (x)")
        if pending and _has_user_tables(c):
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            dest = backup_dir / f"pre-migration-{pending[0][0]:03d}-{stamp}.sqlite"
            backup_to(c, dest)
            _prune(backup_dir, keep_backups)
            log.info("backup pre-migrazione creato", extra={"fields": {"file": dest.name}})
        for version, name, fn in pending:
            with transaction(c):
                fn(c)
                c.execute(
                    "INSERT INTO schema_migrations VALUES (?, ?, ?)",
                    (version, name, datetime.now().astimezone().isoformat(timespec="seconds")),
                )
            log.info("migrazione applicata", extra={"fields": {"version": version, "name": name}})
        return max([m[0] for m in MIGRATIONS])
