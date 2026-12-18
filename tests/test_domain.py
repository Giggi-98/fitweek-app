from datetime import date

from app import domain


def test_program_week_boundaries():
    start = date(2026, 11, 9)  # lunedì
    assert domain.program_week(start, date(2026, 11, 1)) == 1   # prima dell'inizio
    assert domain.program_week(start, date(2026, 11, 9)) == 1
    assert domain.program_week(start, date(2026, 11, 15)) == 1  # domenica stessa settimana
    assert domain.program_week(start, date(2026, 11, 16)) == 2
    assert domain.program_week(start, date(2026, 12, 28)) == 8
    assert domain.program_week(start, date(2027, 3, 1)) == 8    # dopo la fine


def test_start_date_for_week_roundtrip():
    today = date(2026, 11, 25)  # mercoledì
    for week in range(1, 9):
        start = domain.start_date_for_week(week, today)
        assert start.weekday() == 0
        assert domain.program_week(start, today) == week


def test_routine_for():
    assert domain.routine_for(date(2026, 11, 9)) == "A"
    assert domain.routine_for(date(2026, 11, 10)) is None
    assert domain.routine_for(date(2026, 11, 11)) == "B"
    assert domain.routine_for(date(2026, 11, 13)) == "C"
    assert domain.routine_for(date(2026, 11, 14)) is None
    assert domain.routine_for(date(2026, 11, 14), domain.schedule_of({"schedule": {"5": "B"}})) == "B"
    assert domain.schedule_of({}) == domain.DEFAULT_SCHEDULE


def test_planned_sets():
    assert domain.planned_sets([3, 3, 3, 3, 4, 4, 4, 4], 5) == 4
    assert domain.planned_sets([3, 4], 8) == 4
    assert domain.planned_sets([], 1) == 0


def test_next_in_rotation():
    assert domain.next_in_rotation(["A", "B", "C"], None) == "A"
    assert domain.next_in_rotation(["A", "B", "C"], "A") == "B"
    assert domain.next_in_rotation(["A", "B", "C"], "C") == "A"
    assert domain.next_in_rotation(["A", "B"], "Z") == "A"  # giornata tolta dalla scheda: si riparte
    assert domain.next_in_rotation([], "A") is None


def test_program_length_and_end():
    assert domain.weeks_of({}) == 8 and domain.weeks_of({"programWeeks": 4}) == 4
    start = date(2026, 11, 2)
    assert not domain.program_over(start, date(2026, 11, 29), 4)  # ultimo giorno della settimana 4
    assert domain.program_over(start, date(2026, 11, 30), 4)
    assert domain.program_week(start, date(2026, 12, 20), 4) == 4


def test_program_clock_stops_during_a_pause():
    assert domain.program_clock({"profile": {}}, date(2026, 12, 8)) == date(2026, 12, 8)
    paused = {"profile": {"pausedSince": "2026-11-20"}}
    assert domain.program_clock(paused, date(2026, 12, 8)) == date(2026, 11, 20)
    assert domain.program_clock(paused, date(2026, 11, 16)) == date(2026, 11, 16)  # settimane prima della pausa


def test_planned_sets_deload_is_half_rounded_up():
    from app.domain import is_deload, planned_sets
    assert planned_sets([3, 4, 5], 2, deload=True) == 2
    assert planned_sets([3, 4, 5], 3, deload=True) == 3
    assert planned_sets([1], 1, deload=True) == 1
    assert planned_sets([3, 4, 5], 2) == 4
    assert is_deload({"deloadWeeks": [2, 5]}, 5) and not is_deload({}, 1)
