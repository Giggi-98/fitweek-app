"""Archivio legacy sintetico (F0 del piano di evoluzione, §9.3-9.4): la forma dei dati di un'installazione
1.22 da portare nel nuovo modello. Nessun dato reale: date, carichi e note sono generati in modo deterministico.

Contiene apposta ciò che una migrazione può perdere senza accorgersene:
- più di 200 sedute (l'app legge solo le ultime 200) distribuite su più di 60 giorni (finestra della copia locale);
- tutti i tipi di serie, RIR, serie non completate, carichi assenti, note e battito di una seduta;
- un esercizio tolto dalla scheda e rimasto solo in `exerciseArchive`, usato in sedute vecchie;
- la scheda personale con le progressioni b6 [3,3,3,3,4,4,4,4] e c5 [5,5,5,5,5,5,6,6];
- domini alimentari (pasti, catalogo, spesa, dispensa, promemoria) che il nuovo prodotto non importa ma conserva.
"""
from __future__ import annotations

import random
from datetime import date, timedelta

SESSIONS = 260
FIRST_DAY = date(2025, 1, 6)  # un lunedì
ARCHIVED = {"id": "x-old-row", "name": "Rematore con bilanciere (tolto)", "reps": "8–10", "sets": [3] * 8,
            "video": "", "rest": None, "muscle": "Schiena"}


def build(seed_state: dict) -> dict:
    """Backup v5 completo a partire dallo stato seminato di una installazione nuova (GET /api/backup)."""
    rnd = random.Random(1022)
    state = {**seed_state, "exerciseArchive": [ARCHIVED]}
    state["weights"] = [{"id": f"w{i}", "date": (FIRST_DAY + timedelta(days=7 * i)).isoformat(),
                         "weight": round(90 - i * 0.1, 1), "waist": None, "note": "", "source": "manual"} for i in range(60)]
    state["groceries"] = [{"id": "g1", "name": "Yogurt greco", "qty": "4", "amount": 4, "unit": "pz", "price": 3.2,
                           "checked": False, "category": "Latticini", "recurring": True}]
    state["inventory"] = [{"id": "i1", "name": "Riso", "qty": "1 kg", "amount": 1000, "unit": "g", "expiry": ""}]

    routines = state["routines"]
    sessions = []
    for n in range(SESSIONS):
        routine = "ABC"[n % 3]
        day = FIRST_DAY + timedelta(days=7 * (n // 3) + 2 * (n % 3))
        week = (n // 3) % 8 + 1
        exercises = list(routines[routine])
        if n < 30 and routine == "A":
            exercises.append(ARCHIVED)  # storico di un esercizio non più nella scheda
        sets = []
        for ex in exercises:
            planned = ex["sets"][week - 1]
            if planned and n % 5 == 0:
                sets.append(_set(ex["id"], 1, rnd, kind="warmup"))
            for k in range(1, planned + 1):
                idx = k + (1 if planned and n % 5 == 0 else 0)
                kind = "failure" if k == planned and n % 7 == 0 else "normal"
                sets.append(_set(ex["id"], idx, rnd, kind=kind, completed=not (n % 11 == 0 and k == planned)))
            if n % 13 == 0 and planned:
                sets.append(_set(ex["id"], planned + 2, rnd, kind="drop"))
        started = f"{day.isoformat()}T19:3{n % 10}:00+01:00"
        sessions.append({
            "id": f"s{n:04d}", "routine": routine, "week": week, "date": day.isoformat(),
            "status": "skipped" if n % 37 == 36 else "done",
            "started_at": started, "ended_at": f"{day.isoformat()}T21:0{n % 10}:00+01:00",
            "duration_min": 90.0, "cardio_min": 10.0, "notes": "Spalla un po' rigida" if n % 9 == 0 else "",
            "source": "app", "created_at": started, "updated_at": started,
            "sets": sets if n % 37 != 36 else [],
            "heart": {"avg_bpm": 118, "max_bpm": 161, "samples": 300, "curve": [[0, 95, 101], [30, 120, 131]]}
            if n == SESSIONS - 1 else None,
        })

    last = sessions[-1]["date"]
    return {
        "format": "fitweek-backup-v5", "version": 1, "data": state, "workout_sessions": sessions,
        "meal_templates": [{"id": "t1", "slot": "lunch", "name": "Primo + contorno", "kcal": 650, "protein_g": 22,
                            "nutrition_source": "estimate", "nutrition_note": "", "position": 0, "use_count": 4}],
        "meal_logs": [{"id": "m1", "date": last, "slot": "dinner", "status": "eaten", "description": "",
                       "template_id": None, "kcal": 700, "protein_g": 40, "nutrition_source": "estimate", "note": "", "logged_at": f"{last}T22:40:00+01:00",
                       "items": [{"name": "Pollo", "category": "secondo", "qty": 1, "kcal": 300, "protein_g": 35,
                                  "nutrition_source": "estimate", "takeaway": False}]}],
        "reminders": [{"id": "r-dinner", "weekday": 0, "time": "22:30", "kind": "meal", "slot": "dinner",
                       "title": "Cena", "action": "log_meal", "enabled": True},
                      {"id": "r-gym", "weekday": 0, "time": "19:30", "kind": "workout", "slot": None,
                       "title": "Palestra", "action": "start_workout", "enabled": True}],
        "sleep_logs": [{"date": last, "bed_time": "00:10", "wake_time": "07:40", "note": "", "source": "manual"}],
        "exercise_notes": [{"exercise_id": "a1", "note": "Sedile al 4"}],
        "grocery_spend": [{"week_start": FIRST_DAY.isoformat(), "amount": 42.5, "note": ""}],
        "health_days": [{"date": last, "steps": 8400, "resting_hr": 61, "hrv_ms": None, "spo2": None}],
    }


def _set(exercise_id: str, index: int, rnd: random.Random, kind: str = "normal", completed: bool = True) -> dict:
    return {"exercise_id": exercise_id, "set_index": index,
            "kg": None if rnd.random() < 0.05 else round(rnd.uniform(10, 80) * 2) / 2,
            "reps": rnd.randint(6, 12), "rir": rnd.choice([None, None, 1, 2]), "completed": completed,
            "kind": kind, "logged_at": "2025-01-06T19:40:00+01:00"}
