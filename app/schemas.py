"""Validazione dello stato applicativo (formato blob v1).

I modelli rifiutano campi sconosciuti: se il frontend aggiunge un campo, va aggiunto qui
(e in docs/DATA_MODEL.md). I limiti sono larghi per non rifiutare dati legittimi, ma
impediscono tipi errati (es. HTML al posto di un numero) e payload anomali.
"""
import re
from datetime import date as _date
from typing import Annotated, Any, Literal, Optional

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator


def _real_date(v: str) -> str:
    """Il formato da solo non basta: rifiuta date inesistenti come 2026-10-34."""
    if v:
        _date.fromisoformat(v)
    return v

Id = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
Key = Annotated[str, StringConstraints(min_length=1, max_length=20)]
IsoDate = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}$"), AfterValidator(_real_date)]
OptIsoDate = Annotated[str, StringConstraints(pattern=r"^(\d{4}-\d{2}-\d{2})?$"), AfterValidator(_real_date)]
HttpsUrl = Annotated[str, StringConstraints(pattern=r"^(https://[^\s\"'<>]{1,300})?$")]


def Text(max_length: int) -> Any:  # noqa: N802 - alias di tipo
    return Annotated[str, StringConstraints(max_length=max_length)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProteinPowder(Strict):
    """Proteine in polvere dell'utente. Valori PER MISURINO, copiati dall'etichetta: l'app non li stima."""
    name: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    scoopG: Optional[float] = Field(default=None, gt=0, le=200)
    proteinG: Optional[float] = Field(default=None, ge=0, le=200)
    kcal: Optional[float] = Field(default=None, ge=0, le=1000)
    source: Literal["label", "off"] = "label"  # off = valori letti da Open Food Facts dal codice a barre


class Profile(Strict):
    name: Text(100) = ""
    # Facoltativi dalla 1.23.2: un'installazione nuova non ha dati corporei né budget (legacy, D-049).
    age: Optional[float] = Field(default=None, ge=0, le=120)
    height: Optional[float] = Field(default=None, ge=0, le=260)
    startingWeight: Optional[float] = Field(default=None, ge=0, le=500)
    budget: Optional[float] = Field(default=None, ge=0, le=100_000)
    week: int = Field(ge=1, le=52)
    startDate: IsoDate
    pausedSince: Optional[IsoDate] = None  # programma in pausa da questo giorno (D-056)
    keepLastWeek: Optional[bool] = None  # finito il programma, l'utente ha scelto di continuare con l'ultima settimana (D-057)
    gymDays: list[Text(20)] = Field(default_factory=list, max_length=7)
    notes: Text(5000) = ""
    # Riferimenti giornalieri scelti dall'utente (mai calcolati né prescritti dall'app).
    proteinTarget: Optional[float] = Field(default=None, ge=0, le=500)
    kcalTarget: Optional[float] = Field(default=None, ge=0, le=10_000)
    proteinPowder: Optional[ProteinPowder] = None


class Exercise(Strict):
    id: Id
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    reps: Text(20)
    sets: list[Annotated[int, Field(ge=0, le=20)]] = Field(min_length=1, max_length=52)
    video: HttpsUrl = ""
    # Scelti dall'utente nell'editor della scheda (1.13); assenti negli esercizi del PDF mai modificati.
    rest: Optional[int] = Field(default=None, ge=15, le=600)  # recupero in secondi; None = quello predefinito
    muscle: Text(30) = ""
    # Seconda occorrenza dello stesso movimento nella giornata (F3.11, D-063): id dell'esercizio che ripete.
    # Ha un id suo, quindi serie e storico restano separati.
    of: Optional[Id] = None
    # Passo dei pulsanti +/− del carico per questo esercizio (D-072, es. manubri da 2 kg); None = preferenza generale.
    step: Optional[float] = Field(default=None, ge=0.25, le=50)
    # Istruzioni del programma per questo esercizio (D-074: tecnica, tempo, presa scritti nella scheda); diverse dalla
    # nota personale della macchina (`exercise_notes`) e dalla nota della seduta.
    notes: Text(500) = ""
    # Superserie (D-078): esercizi vicini della stessa giornata con lo stesso `group`.
    group: Optional[Id] = None
    # Come leggere le serie registrate (D-091): carico di UN manubrio (None = totale/non indicato) e ripetizioni per
    # lato. Cambiano solo le etichette: volume e record restano sui numeri registrati, mai raddoppiati.
    load: Optional[Literal["perDumbbell"]] = None
    perSide: Optional[bool] = None
    # Regola dell'obiettivo della serie (D-093): None = serie per serie, "all" = il carico sale quando tutte le serie
    # erano in cima, "none" = nessun obiettivo (predefinita per i programmi importati, piano §7.5).
    progression: Optional[Literal["all", "none"]] = None

    @model_validator(mode="after")
    def _not_of_itself(self):
        if self.of == self.id:
            raise ValueError("Un esercizio non può essere un'altra occorrenza di sé stesso")
        return self


class WorkoutSet(Strict):
    exerciseId: Id
    set: int = Field(ge=1, le=50)
    kg: float = Field(ge=0, le=1000)
    reps: int = Field(ge=0, le=500)


class Workout(Strict):
    id: Id
    routine: Key
    week: int = Field(ge=1, le=52)
    date: IsoDate
    duration: Optional[float] = Field(default=None, ge=0, le=1440)
    sets: list[WorkoutSet] = Field(max_length=500)
    notes: Text(5000) = ""


class WeightReading(Strict):
    id: Id
    date: IsoDate
    weight: float = Field(gt=0, le=500)
    waist: Optional[float] = Field(default=None, ge=0, le=300)
    note: Text(500) = ""
    source: Literal["manual", "health_connect"] = "manual"  # health_connect = dalla bilancia, via Health Connect


class Measurement(Strict):
    """Misure corporee in cm (P2.16), tutte facoltative ma almeno una; si aggiungono, mai al posto di quelle di prima."""
    id: Id
    date: IsoDate
    arm: Optional[float] = Field(default=None, gt=0, le=300)
    chest: Optional[float] = Field(default=None, gt=0, le=300)
    thigh: Optional[float] = Field(default=None, gt=0, le=300)
    note: Text(200) = ""

    @model_validator(mode="after")
    def _one_value(self):
        if self.arm is None and self.chest is None and self.thigh is None:
            raise ValueError("almeno una misura")
        return self


class PlanIngredient(Strict):
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    amount: float = Field(gt=0, le=100_000)
    unit: Text(20) = "g"
    category: Text(40) = "Altro"
    slot: Literal["lunch", "pre", "dinner"] = "dinner"


class MealDay(Strict):
    lunch: Text(1000) = ""
    pre: Text(1000) = ""
    dinner: Text(1000) = ""
    items: list[PlanIngredient] = Field(default_factory=list, max_length=40)


class GroceryItem(Strict):
    id: Id
    name: Text(120)
    qty: Text(60)
    amount: Optional[float] = Field(default=None, ge=0, le=100_000)
    unit: Text(20) = ""
    price: Optional[float] = Field(default=0, ge=0, le=10_000)
    checked: bool = False
    category: Text(40) = "Altro"
    recurring: bool = False  # si compra ogni settimana: resta in lista dopo la consegna


class InventoryItem(Strict):
    id: Id
    name: Text(120)
    qty: Text(60)
    amount: Optional[float] = Field(default=None, ge=0, le=100_000)
    unit: Text(20) = ""
    expiry: OptIsoDate = ""


class Features(Strict):
    """Cosa l'utente segue oltre all'allenamento (D-052). Assente = tutto attivo (installazioni precedenti)."""
    weight: bool = True
    sleep: bool = True
    watch: bool = True


def _days_exist(routines, schedule, day_names):
    missing = sorted({r for r in [*(schedule or {}).values(), *(day_names or {})] if r not in routines})
    if missing:
        raise ValueError(f"Calendario con giornate inesistenti: {', '.join(missing)}")


Weekday = Literal["0", "1", "2", "3", "4", "5", "6"]


class ProgramFileInfo(Strict):
    """Programma importato da un file `fitweek.program` (D-068): impronta del contenuto (riconosce lo stesso file
    importato di nuovo) e punti che l'utente deve ancora verificare sul documento originale."""
    fingerprint: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{16}$")]
    importedAt: IsoDate
    checks: list[Text(300)] = Field(default_factory=list, max_length=200)  # come MAX_CHECKS in programfile.js


DeloadWeeks = Annotated[list[Annotated[int, Field(ge=1, le=52)]], Field(max_length=52)]


class SavedProgram(Strict):
    """Programma messo da parte (D-060): le stesse parti del programma attivo, da ricaricare quando si torna a lui."""
    id: Key
    name: Text(60)
    routines: dict[Key, list[Exercise]] = Field(max_length=20)
    dayNames: Optional[dict[Key, Text(40)]] = None
    schedule: Optional[dict[Weekday, Key]] = None
    rotation: Optional[bool] = None
    programWeeks: Optional[int] = Field(default=None, ge=1, le=52)
    deloadWeeks: Optional[DeloadWeeks] = None
    authorProgram: Optional[bool] = None
    savedAt: Optional[IsoDate] = None
    programFile: Optional[ProgramFileInfo] = None

    @model_validator(mode="after")
    def _days(self):
        _days_exist(self.routines, self.schedule, self.dayNames)
        return self


class ProgramRevision(Strict):
    """Versione del programma (D-064): com'era prima delle modifiche di un giorno; il calendario non ne fa parte."""
    id: Key
    programId: Key
    savedAt: IsoDate
    routines: dict[Key, list[Exercise]] = Field(max_length=20)
    dayNames: Optional[dict[Key, Text(40)]] = None
    programWeeks: Optional[int] = Field(default=None, ge=1, le=52)

    @model_validator(mode="after")
    def _days(self):
        _days_exist(self.routines, None, self.dayNames)
        return self


class AppState(Strict):
    profile: Profile
    features: Optional[Features] = None
    # Giorno della settimana ("0" = lunedì) → giornata; assente = calendario dell'autore (D-053).
    # Nomi delle giornate scelti dall'utente (D-059): chiave di `routines` → nome; senza nome, "Giorno A".
    dayNames: Optional[dict[Key, Text(40)]] = None
    # False = installazione nuova senza la scheda del PDF dell'autore (D-058); assente = c'è (installazione esistente).
    authorProgram: Optional[bool] = None
    # Durata del programma in settimane (D-055); assente = 8, la scheda dell'autore.
    programWeeks: Optional[int] = Field(default=None, ge=1, le=52)
    # Settimane di scarico scelte dall'utente (D-111): metà delle serie previste, stesso carico.
    deloadWeeks: Optional[DeloadWeeks] = None
    # Rotazione libera (D-054): ogni giorno propone la giornata dopo l'ultima fatta; il calendario conta le sedute.
    rotation: Optional[bool] = None
    schedule: Optional[dict[Weekday, Key]] = None
    # Programma attivo (D-060): nome e id; gli altri programmi stanno in `programs`.
    programId: Optional[Key] = None
    programName: Optional[Text(60)] = None
    programFile: Optional[ProgramFileInfo] = None  # del programma attivo, se importato (D-068)
    programs: list[SavedProgram] = Field(default_factory=list, max_length=20)
    programRevisions: list[ProgramRevision] = Field(default_factory=list, max_length=30)
    routines: dict[Key, list[Exercise]] = Field(max_length=20)
    workouts: list[Workout] = Field(max_length=10_000)
    # Esercizi usati in passato e non più in una giornata (tolti, sostituiti, usati solo in una seduta):
    # servono a dare un nome allo storico e a riproporli quando se ne aggiunge uno.
    exerciseArchive: list[Exercise] = Field(default_factory=list, max_length=300)
    # Storico collegato (D-062): id di un esercizio di prima → id dell'esercizio in cui confluisce il suo storico.
    exerciseLinks: Optional[dict[Id, Id]] = Field(default=None, max_length=300)
    weights: list[WeightReading] = Field(max_length=20_000)
    measurements: Optional[list[Measurement]] = Field(default=None, max_length=5_000)
    meals: dict[Key, MealDay] = Field(max_length=7)
    groceries: list[GroceryItem] = Field(max_length=500)
    inventory: list[InventoryItem] = Field(max_length=1000)
    habits: dict[str, Any] = Field(default_factory=dict)
    notes: list[Any] = Field(default_factory=list)
    appVersion: int = 1

    @model_validator(mode="after")
    def _schedule_uses_existing_routines(self):
        _days_exist(self.routines, self.schedule, self.dayNames)
        if any(a == b for a, b in (self.exerciseLinks or {}).items()):
            raise ValueError("Un esercizio non può essere collegato a sé stesso")
        return self


class StatePut(Strict):
    version: int = Field(ge=1)
    data: AppState


class LoginBody(Strict):
    password: Text(256)
    # "app": l'app Android autonoma non può usare il cookie (origine diversa) e riceve il token nel corpo.
    client: Literal["web", "app"] = "web"


# ---- API v1: allenamenti -------------------------------------------------------------------
IsoDateTime = Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?([+-]\d{2}:\d{2}|Z)?$")]
SessionStatus = Literal["in_progress", "done", "skipped"]


class PlanExercise(Strict):
    id: Id
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    reps: Text(20)
    sets: int = Field(ge=0, le=20)  # serie previste nella settimana della seduta
    rest: Optional[int] = Field(default=None, ge=15, le=600)
    muscle: Text(30) = ""


class SessionPlan(Strict):
    """Fotografia del programma all'avvio della seduta (D-061): lo storico non cambia se il programma cambia."""
    program: Text(60)
    day: Text(40)
    exercises: list[PlanExercise] = Field(max_length=60)


# Scelte della seduta (D-102): voci "tipo.esercizio" (o "order"), ognuna con il suo orario, così due dispositivi
# che cambiano voci diverse non si sovrascrivono. Stesse regole in static/js/workout/session.js (`validChange`).
LAYOUT_ENTRY = re.compile(r"^(order|owner|(closed|later|skipped|added|swapped|replaced|extra|reps|rest)\.[A-Za-z0-9_-]{1,64})$")
LAYOUT_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_LAYOUT_ENTRIES = 400


def valid_layout_value(entry: str, value: Any) -> bool:
    """Vero se `value` va bene per la voce (None = togli la voce)."""
    if value is None:
        return entry != "order"
    kind = entry.split(".")[0]
    if kind == "owner":  # dispositivo che conduce la seduta (D-106)
        return isinstance(value, str) and bool(LAYOUT_ID.match(value))
    if kind == "order":
        return isinstance(value, list) and len(value) <= 80 and all(isinstance(x, str) and LAYOUT_ID.match(x) for x in value)
    if kind in ("swapped", "replaced"):
        return isinstance(value, str) and bool(LAYOUT_ID.match(value))
    if kind == "extra":
        return isinstance(value, int) and not isinstance(value, bool) and -20 <= value <= 20
    if kind == "reps":  # ripetizioni solo per oggi (D-118)
        return isinstance(value, str) and 0 < len(value.strip()) and len(value) <= 20
    if kind == "rest":  # recupero solo per oggi, in secondi (D-118)
        return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 900
    return value is True


class SessionLayoutPut(Strict):
    changes: dict[str, Any] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def _entries(self):
        for entry, value in self.changes.items():
            if not LAYOUT_ENTRY.match(entry) or not valid_layout_value(entry, value):
                raise ValueError(f"Voce della seduta non valida: {entry}")
        return self


class SessionLayout(Strict):
    """Come è salvata: valori e orario di ogni voce."""
    v: dict[str, Any] = Field(default_factory=dict, max_length=MAX_LAYOUT_ENTRIES)
    at: dict[str, Text(40)] = Field(default_factory=dict, max_length=MAX_LAYOUT_ENTRIES)

    @model_validator(mode="after")
    def _entries(self):
        for entry, value in self.v.items():
            if not LAYOUT_ENTRY.match(entry) or value is None or not valid_layout_value(entry, value):
                raise ValueError(f"Voce della seduta non valida: {entry}")
        return self


class SessionCreate(Strict):
    id: Id
    routine: Key
    week: int = Field(ge=1, le=52)
    date: IsoDate
    plan: Optional[SessionPlan] = None  # assente nelle app fino alla 1.25.2
    # D-065: una giornata del calendario non fatta si registra già "saltata" (in una sola scrittura, anche senza rete)
    status: Literal["in_progress", "skipped"] = "in_progress"


class ClientLogEntry(Strict):
    """Una voce del diario dell'app (D-067, D-117): cosa è successo e cosa ha fatto l'utente, anche i valori delle
    serie; mai token, password o segreti. `debug`: tocchi e console (1.40.0)."""
    at: IsoDateTime
    level: Literal["debug", "info", "warn", "error"]
    source: Text(40)
    message: Text(500)
    detail: Text(4000) = ""
    count: int = Field(default=1, ge=1, le=100_000)  # voci uguali di fila contate in una


class ClientLogBatch(Strict):
    client_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
    app_version: Text(20)
    platform: Literal["web", "app", "shell"]
    entries: list[ClientLogEntry] = Field(min_length=1, max_length=500)  # BATCH in static/js/applog.js


class SessionPatch(Strict):
    status: Optional[SessionStatus] = None
    routine: Optional[Key] = None
    week: Optional[int] = Field(default=None, ge=1, le=52)
    date: Optional[IsoDate] = None
    ended_at: Optional[IsoDateTime] = None
    duration_min: Optional[float] = Field(default=None, ge=0, le=1440)
    cardio_min: Optional[float] = Field(default=None, ge=0, le=300)
    notes: Optional[Text(5000)] = None


HeartPoint = Annotated[list[int], Field(min_length=3, max_length=3)]  # [secondi dall'inizio, media, massimo]


class WorkoutHeartPut(Strict):
    """Battito durante una seduta, riassunto sul telefono dai campioni dell'orologio (Health Connect).
    `curve`: un punto ogni 30 s (1.17), per il grafico della seduta e il picco di ogni serie."""
    avg_bpm: int = Field(ge=30, le=230)
    max_bpm: int = Field(ge=30, le=240)
    samples: int = Field(ge=1, le=100_000)
    curve: Optional[list[HeartPoint]] = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _consistent(self) -> "WorkoutHeartPut":
        if self.avg_bpm > self.max_bpm:
            raise ValueError("il battito medio supera il massimo")
        for sec, avg, peak in self.curve or []:
            if not (0 <= sec <= 21_600 and 30 <= avg <= peak <= 240):
                raise ValueError("punto della curva non valido")
        return self


SetKind = Literal["normal", "warmup", "drop", "failure"]
# Quando è stata fatta una serie (D-101): `logged` = nel momento in cui è stata segnata; `declared`/`estimated` =
# orario in `performed_at` scritto o stimato dall'utente (serie inserita dopo); `unknown` = non si sa.
TimeBasis = Literal["logged", "declared", "estimated", "unknown"]
SetId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.-]{1,80}$")]


class SetLogPut(Strict):
    kg: Optional[float] = Field(default=None, ge=0, le=1000)
    reps: Optional[int] = Field(default=None, ge=0, le=500)
    rir: Optional[int] = Field(default=None, ge=0, le=10)
    completed: bool = True
    kind: SetKind = "normal"  # il riscaldamento non conta in volume, record e obiettivi
    # D-101: assenti nei client fino alla 1.28 (il server tiene i valori salvati)
    set_id: Optional[SetId] = None
    logged_at: Optional[IsoDateTime] = None  # quando è stata segnata la prima volta (anche se arriva dalla coda)
    performed_at: Optional[IsoDateTime] = None
    time_basis: TimeBasis = "logged"
    note: Optional[Text(200)] = None  # P2.18; assente (client fino alla 1.33) = resta quella salvata, "" = tolta


class ProgramWeekPut(Strict):
    week: int = Field(ge=1, le=52)


# Domini facoltativi di un backup JSON, nell'ordine in cui sono stati aggiunti al formato (v3, v4, v5, v6).
# Stato a blob e sedute ci sono sempre. Vedi `BackupRestore` e il contratto del ripristino in docs/API.md.
BACKUP_OPTIONAL_DOMAINS = ("meal_templates", "meal_logs", "reminders", "foods",
                           "sleep_logs", "exercise_notes", "grocery_spend", "health_days", "weight_logs")


class BackupRestore(BaseModel):
    """Backup v1 (solo stato), v2 (stato + sedute), v3, v4, v5 e v6 (più i domini facoltativi). Conta la presenza del
    campo, non l'etichetta del formato: un dominio assente (o `null`) NON viene toccato dal ripristino, uno
    presente, anche vuoto, viene sostituito. Le sedute sono validate qui sotto."""
    model_config = ConfigDict(extra="ignore")
    format: Literal["fitweek-backup-v1", "fitweek-backup-v2", "fitweek-backup-v3", "fitweek-backup-v4",
                    "fitweek-backup-v5", "fitweek-backup-v6"]
    data: AppState
    workout_sessions: list["BackupSession"] = Field(default_factory=list, max_length=10_000)
    # v3: assenti nei backup precedenti → None = non toccare le tabelle esistenti
    meal_templates: Optional[list["BackupMealTemplate"]] = Field(default=None, max_length=2000)
    meal_logs: Optional[list["BackupMealLog"]] = Field(default=None, max_length=50_000)
    reminders: Optional[list["BackupReminder"]] = Field(default=None, max_length=500)
    foods: Optional[list["BackupFood"]] = Field(default=None, max_length=5000)
    # v4
    sleep_logs: Optional[list["BackupSleep"]] = Field(default=None, max_length=20_000)
    exercise_notes: Optional[list["BackupExerciseNote"]] = Field(default=None, max_length=1000)
    grocery_spend: Optional[list["BackupGrocerySpend"]] = Field(default=None, max_length=2000)
    # v5
    health_days: Optional[list["BackupHealthDay"]] = Field(default=None, max_length=20_000)
    # v6: le pesate in tabella (D-116); fino al v5 stanno in data.weights
    weight_logs: Optional[list["BackupWeight"]] = Field(default=None, max_length=20_000)

    def weights(self) -> Optional[list["BackupWeight"]]:
        """Le pesate del file: `weight_logs` dal v6, altrimenti quelle di data.weights, una per giorno (la prima,
        come nella migrazione 20; sul telefono `backupWeights` in static/js/localserver.js). None = un file v6 senza
        pesate: la tabella resta com'è."""
        if self.weight_logs is not None or self.format == "fitweek-backup-v6":
            return self.weight_logs
        days: dict[str, BackupWeight] = {}
        for w in self.data.weights:
            days.setdefault(w.date, BackupWeight(**w.model_dump(exclude={"id"})))
        return list(days.values())


class BackupSet(Strict):
    exercise_id: Id
    set_index: int = Field(ge=1, le=50)
    kg: Optional[float] = Field(default=None, ge=0, le=1000)
    reps: Optional[int] = Field(default=None, ge=0, le=500)
    rir: Optional[int] = Field(default=None, ge=0, le=10)
    completed: bool = True
    kind: SetKind = "normal"
    logged_at: Text(40)
    set_id: Optional[SetId] = None  # D-101, dai backup 1.29
    performed_at: Optional[Text(40)] = None
    time_basis: TimeBasis = "logged"
    updated_at: Optional[Text(40)] = None
    rev: int = Field(default=1, ge=1)
    note: Text(200) = ""


class BackupSession(Strict):
    id: Id
    routine: Key
    week: int = Field(ge=1, le=52)
    date: IsoDate
    status: SessionStatus
    started_at: Optional[Text(40)] = None
    ended_at: Optional[Text(40)] = None
    duration_min: Optional[float] = Field(default=None, ge=0, le=1440)
    cardio_min: Optional[float] = Field(default=None, ge=0, le=300)
    notes: Text(5000) = ""
    source: Text(20) = "app"
    created_at: Text(40)
    updated_at: Text(40)
    sets: list[BackupSet] = Field(default_factory=list, max_length=500)
    heart: Optional[WorkoutHeartPut] = None  # v5
    plan: Optional[SessionPlan] = None  # dalla 1.25.3 (D-061)
    layout: Optional[SessionLayout] = None  # dalla 1.29.1 (D-102)
    rev: int = Field(default=1, ge=1)





# ---- API v1: pasti e promemoria (M4) -------------------------------------------------------
MealSlot = Literal["lunch", "snack", "pre_workout", "dinner", "other"]
NutritionSource = Literal["estimate", "label", "manual", "off"]  # off = Open Food Facts
HHMM = Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")]
ReminderKind = Literal["meal", "workout", "weigh_in", "shopping", "sleep", "custom"]
ReminderAction = Literal["log_meal", "start_workout", "log_weight", "open_shopping", "none"]


class MealTemplatePut(Strict):
    slot: MealSlot
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    kcal: Optional[float] = Field(default=None, ge=0, le=5000)
    protein_g: Optional[float] = Field(default=None, ge=0, le=500)
    nutrition_source: Optional[NutritionSource] = None
    nutrition_note: Text(300) = ""
    position: int = Field(default=0, ge=0, le=10_000)


FoodCategory = Literal["primo", "salsa", "secondo", "contorno", "piatto_unico", "frutta", "dessert", "pane", "altro"]


class MealItem(Strict):
    """Una voce del vassoio. kcal/protein_g sono PER PORZIONE; qty moltiplica (es. 2 pagnottine)."""
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    category: FoodCategory = "altro"
    qty: float = Field(default=1, gt=0, le=20)
    kcal: Optional[float] = Field(default=None, ge=0, le=5000)
    protein_g: Optional[float] = Field(default=None, ge=0, le=500)
    nutrition_source: Optional[NutritionSource] = None
    food_id: Optional[Id] = None
    takeaway: bool = False  # "lo porto a casa" (es. il secondo della mensa per cena)


class FoodPut(Strict):
    category: FoodCategory
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    kcal: Optional[float] = Field(default=None, ge=0, le=5000)
    protein_g: Optional[float] = Field(default=None, ge=0, le=500)
    nutrition_source: Optional[NutritionSource] = None
    note: Text(300) = ""


class MealLogPut(Strict):
    date: IsoDate
    slot: MealSlot
    status: Literal["eaten", "skipped"] = "eaten"
    description: Text(300) = ""
    template_id: Optional[Id] = None
    kcal: Optional[float] = Field(default=None, ge=0, le=5000)
    protein_g: Optional[float] = Field(default=None, ge=0, le=500)
    nutrition_source: Optional[NutritionSource] = None
    note: Text(500) = ""
    items: list[MealItem] = Field(default_factory=list, max_length=30)


class ReminderPut(Strict):
    weekday: int = Field(ge=0, le=6)
    time: HHMM
    kind: ReminderKind
    slot: Optional[MealSlot] = None
    title: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    action: ReminderAction = "none"
    enabled: bool = True


class ReminderAck(Strict):
    date: IsoDate
    status: Literal["done", "dismissed", "snoozed"]
    snooze_minutes: Optional[int] = Field(default=None, ge=1, le=240)


StageMinutes = Optional[Annotated[int, Field(ge=0, le=1440)]]


class SleepPut(Strict):
    bed_time: HHMM
    wake_time: HHMM
    source: Literal["manual", "health_connect"] = "manual"
    note: Text(300) = ""
    # minuti per fase, solo dall'orologio (Health Connect); null = fase non registrata
    deep_min: StageMinutes = None
    light_min: StageMinutes = None
    rem_min: StageMinutes = None
    awake_min: StageMinutes = None


class WeightPut(Strict):
    """Una pesata per giorno (1.39.0, D-116): stessi limiti di `WeightReading`, la pesata del blob congelato."""
    weight: float = Field(gt=0, le=500)
    waist: Optional[float] = Field(default=None, ge=0, le=300)
    note: Text(500) = ""
    source: Literal["manual", "health_connect"] = "manual"  # health_connect = dalla bilancia, via Health Connect


class HealthDayPut(Strict):
    """Valori del giorno letti dall'orologio; null = l'orologio non li ha registrati."""
    steps: Optional[int] = Field(default=None, ge=0, le=200_000)
    resting_hr: Optional[int] = Field(default=None, ge=25, le=220)
    hrv_ms: Optional[int] = Field(default=None, ge=1, le=500)  # variabilità del battito (RMSSD), media del giorno
    spo2: Optional[int] = Field(default=None, ge=50, le=100)  # ossigeno nel sangue in %, media del giorno


class ExerciseNotePut(Strict):
    note: Text(500)


class GrocerySpendPut(Strict):
    amount: float = Field(ge=0, le=10_000)
    note: Text(200) = ""


class _Stamps(BaseModel):
    model_config = ConfigDict(extra="ignore")  # tollera colonne aggiunte in futuro


class BackupMealTemplate(_Stamps, MealTemplatePut):
    model_config = ConfigDict(extra="ignore")
    id: Id
    nutrition_note: Optional[Text(300)] = ""


class BackupMealLog(_Stamps, MealLogPut):
    model_config = ConfigDict(extra="ignore")
    id: Id
    logged_at: Text(40)


class BackupFood(_Stamps, FoodPut):
    model_config = ConfigDict(extra="ignore")
    id: Id
    note: Optional[Text(300)] = ""
    use_count: int = Field(default=0, ge=0)


class BackupReminder(_Stamps, ReminderPut):
    model_config = ConfigDict(extra="ignore")
    id: Id


class BackupSleep(_Stamps, SleepPut):
    model_config = ConfigDict(extra="ignore")
    date: IsoDate


class BackupExerciseNote(_Stamps, ExerciseNotePut):
    model_config = ConfigDict(extra="ignore")
    exercise_id: Id


class BackupGrocerySpend(_Stamps, GrocerySpendPut):
    model_config = ConfigDict(extra="ignore")
    week_start: IsoDate


class BackupHealthDay(_Stamps, HealthDayPut):
    model_config = ConfigDict(extra="ignore")
    date: IsoDate


class BackupWeight(_Stamps, WeightPut):
    model_config = ConfigDict(extra="ignore")
    date: IsoDate


BackupRestore.model_rebuild()
