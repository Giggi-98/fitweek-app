"""Regole di dominio pure (senza I/O), testate in tests/test_domain.py."""
from datetime import date, timedelta

PROGRAM_WEEKS = 8  # durata della scheda dell'autore: vale finché l'utente non ne sceglie una (`programWeeks`, D-055)
# Giorno della settimana (lunedì=0) → giornata della scheda. Fonte: routine dell'utente (CLAUDE.md).
# Calendario dell'autore (lun A, mer B, ven C): vale finché l'utente non ne sceglie uno (`schedule` nel blob, D-053).
DEFAULT_SCHEDULE = {0: "A", 2: "B", 4: "C"}


def program_week(start: date, today: date, weeks: int = PROGRAM_WEEKS) -> int:
    """Settimana del programma (1..weeks) contando a blocchi di 7 giorni da `start`.

    Prima dell'inizio restituisce 1; dopo la fine resta sull'ultima settimana.
    """
    elapsed = (today - start).days
    return min(weeks, max(1, elapsed // 7 + 1))


def weeks_of(state: dict) -> int:
    return state.get("programWeeks") or PROGRAM_WEEKS


def program_clock(state: dict, day: date) -> date:
    """Il giorno su cui si contano le settimane: con il programma in pausa resta quello della pausa (D-056)."""
    paused = state["profile"].get("pausedSince")
    return min(day, date.fromisoformat(paused)) if paused else day


def program_over(start: date, today: date, weeks: int) -> bool:
    """Il programma è finito: da qui in poi si ripete l'ultima settimana, e l'app lo dice (piano §5.3)."""
    return (today - start).days >= weeks * 7


def start_date_for_week(week: int, today: date) -> date:
    """Data di inizio tale che `today` cada nella settimana `week` (inizio = lunedì)."""
    monday = today - timedelta(days=today.weekday())
    return monday - timedelta(weeks=week - 1)


def schedule_of(state: dict) -> dict[int, str]:
    """Giorno della settimana (0 = lunedì) → giornata della scheda."""
    chosen = state.get("schedule")
    return DEFAULT_SCHEDULE if chosen is None else {int(k): v for k, v in chosen.items()}


def next_in_rotation(order: list[str], last: str | None) -> str | None:
    """Rotazione libera (D-054): la giornata dopo l'ultima fatta, nell'ordine della scheda; all'inizio la prima."""
    if not order:
        return None
    return order[(order.index(last) + 1) % len(order)] if last in order else order[0]


def routine_for(day: date, schedule: dict[int, str] = DEFAULT_SCHEDULE) -> str | None:
    return schedule.get(day.weekday())


def planned_sets(sets_by_week: list[int], week: int, deload: bool = False) -> int:
    """Serie previste nella settimana; in una settimana di scarico (D-111) la metà, arrotondata per eccesso."""
    if not sets_by_week:
        return 0
    n = sets_by_week[min(week, len(sets_by_week)) - 1]
    return -(-n // 2) if deload else n


def is_deload(state: dict, week: int) -> bool:
    """Settimana di scarico scelta dall'utente per il programma in uso (`deloadWeeks`, D-111)."""
    return week in (state.get("deloadWeeks") or [])


def _minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def sleep_minutes(bed_time: str, wake_time: str) -> int:
    """Durata del sonno tra due orari HH:MM; se il risveglio è "prima" si intende il giorno dopo."""
    return (_minutes(wake_time) - _minutes(bed_time)) % (24 * 60)


def average_clock(times: list[str]) -> str | None:
    """Media di orari serali/notturni. Gli orari sono contati da mezzogiorno, così 23:30 e 00:30
    danno 00:00 (e non 12:00 come farebbe una media aritmetica semplice)."""
    if not times:
        return None
    shifted = [(_minutes(t) - 12 * 60) % (24 * 60) for t in times]
    avg = (round(sum(shifted) / len(shifted)) + 12 * 60) % (24 * 60)
    return f"{avg // 60:02d}:{avg % 60:02d}"
