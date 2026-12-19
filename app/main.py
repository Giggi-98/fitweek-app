"""Applicazione FastAPI. Avvio: uvicorn app.main:create_app --factory"""
import json
import logging
import sqlite3
import time

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import APP_VERSION
from .config import BASE_DIR, Settings, load_settings
from .db import backup_to, connect, snapshot, transaction
from .logging_setup import setup_logging
from .migrations import run_migrations
from .schemas import BACKUP_OPTIONAL_DOMAINS, BackupRestore, LoginBody, StatePut
from .security import (
    BASE_HEADERS,
    COOKIE_NAME,
    CSP,
    LoginRateLimiter,
    SessionManager,
    check_origin,
    is_remote,
    password_matches,
    request_token,
)
from . import clientlog, daily, events, legacy, mirror, sync, tracking
from .workouts import build_router, heart_curve_json, load_sessions, now_iso

log = logging.getLogger("fitweek.http")
STATIC_DIR = BASE_DIR / "static"
WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
PDF_PATH = BASE_DIR / "resources" / "scheda-originale.pdf"


def insert_session(c: sqlite3.Connection, s: dict) -> None:
    """Una seduta del backup nelle tabelle (serie, battito, scelte e revisioni come nel file): ripristino,
    importazione da un telefono e recupero delle sedute cambiate durante il trasferimento (sync.py)."""
    s = dict(s)
    sets = s.pop("sets")
    heart = s.pop("heart", None)
    s["plan"] = json.dumps(s["plan"], ensure_ascii=False) if s.get("plan") else None
    s["layout"] = json.dumps(s["layout"], ensure_ascii=False) if s.get("layout") else None
    cols = ", ".join(s)
    c.execute(f"INSERT OR REPLACE INTO workout_sessions ({cols}) VALUES ({','.join('?' * len(s))})",
              tuple(s.values()))
    for x in sets:
        c.execute(
            "INSERT OR REPLACE INTO set_logs (session_id, exercise_id, set_index, kg, reps, rir,"
            " completed, kind, logged_at, set_id, performed_at, time_basis, updated_at, rev, note)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (s["id"], x["exercise_id"], x["set_index"], x["kg"], x["reps"], x["rir"],
             int(x["completed"]), x.get("kind", "normal"), x["logged_at"],
             x.get("set_id") or f"{x['exercise_id']}.{x['set_index']}", x.get("performed_at"),
             x.get("time_basis", "logged"), x.get("updated_at") or x["logged_at"], x.get("rev", 1), x.get("note") or ""),
        )
    if heart:
        c.execute("INSERT INTO workout_heart (session_id, avg_bpm, max_bpm, samples, curve,"
                  " updated_at) VALUES (?,?,?,?,?,?)",
                  (s["id"], heart["avg_bpm"], heart["max_bpm"], heart["samples"],
                   heart_curve_json(heart.get("curve")), s["updated_at"]))


def write_backup(c: sqlite3.Connection, body: BackupRestore, replace: bool = True) -> tuple[int, list[str], int]:
    """Scrive il contenuto di un backup nel DB, dentro la transazione di chi chiama: stato, sedute (con serie, battito,
    scelte e revisioni) e i domini facoltativi presenti nel file; quelli assenti restano com'erano. Un backup v1
    (sedute dentro data.workouts) viene convertito nelle tabelle dedicate. Usata dal ripristino e dall'importazione
    di un telefono in un server vuoto (sync.py, D-105). Con `replace=False` (unione con un server che ha già dati,
D-106) non cancella nulla e non tocca stato e sedute: chi chiama passa solo righe che il server non ha.
@returns (nuova versione dello stato, domini scritti, sedute)"""
    weights = body.weights()  # fino al v5 dentro data.weights (D-116)
    present = [d for d in BACKUP_OPTIONAL_DOMAINS if (weights if d == "weight_logs" else getattr(body, d)) is not None]
    sessions_in = [s.model_dump() for s in body.workout_sessions]
    if body.format == "fitweek-backup-v1":
        now = now_iso()
        for w in body.data.workouts:
            sessions_in.append({
                "id": w.id, "routine": w.routine, "week": w.week, "date": w.date, "status": "done",
                "started_at": None, "ended_at": None, "duration_min": w.duration, "cardio_min": None,
                "notes": w.notes, "source": "v1-backup", "created_at": now, "updated_at": now,
                "sets": [{"exercise_id": x.exerciseId, "set_index": x.set, "kg": x.kg, "reps": x.reps,
                          "rir": None, "completed": True, "logged_at": w.date} for x in w.sets],
            })
    version = c.execute("SELECT version FROM app_state WHERE id=1").fetchone()[0]
    if replace:
        blob = json.dumps(body.data.model_dump(mode="json"), ensure_ascii=False)
        c.execute("UPDATE app_state SET version=?, json=? WHERE id=1", (version + 1, blob))
        if replace:
            c.execute("DELETE FROM set_logs")
        if replace:
            c.execute("DELETE FROM workout_sessions")
        for s in sessions_in:
            insert_session(c, s)
    now = now_iso()
    if body.meal_templates is not None:
        if replace:
            c.execute("DELETE FROM meal_templates")
        for t in body.meal_templates:
            c.execute("INSERT INTO meal_templates (id, slot, name, kcal, protein_g, nutrition_source,"
                      " nutrition_note, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                      (t.id, t.slot, t.name, t.kcal, t.protein_g, t.nutrition_source,
                       t.nutrition_note or "", t.position, now, now))
    if body.meal_logs is not None:
        if replace:
            c.execute("DELETE FROM meal_logs")
        for m in body.meal_logs:
            items = json.dumps([i.model_dump() for i in m.items], ensure_ascii=False) if m.items else None
            c.execute("INSERT INTO meal_logs (id, date, slot, status, description, template_id, kcal,"
                      " protein_g, nutrition_source, note, logged_at, updated_at, items)"
                      " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                      (m.id, m.date, m.slot, m.status, m.description, m.template_id, m.kcal,
                       m.protein_g, m.nutrition_source, m.note, m.logged_at, now, items))
    if body.foods is not None:
        if replace:
            c.execute("DELETE FROM foods")
        for f in body.foods:
            c.execute("INSERT INTO foods (id, category, name, kcal, protein_g, nutrition_source, note,"
                      " use_count, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                      (f.id, f.category, f.name, f.kcal, f.protein_g, f.nutrition_source, f.note or "",
                       f.use_count, now, now))
    if body.sleep_logs is not None:
        if replace:
            c.execute("DELETE FROM sleep_logs")
        for s in body.sleep_logs:
            c.execute("INSERT INTO sleep_logs (date, bed_time, wake_time, source, note, deep_min,"
                      " light_min, rem_min, awake_min, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                      (s.date, s.bed_time, s.wake_time, s.source, s.note, s.deep_min, s.light_min,
                       s.rem_min, s.awake_min, now))
    if body.exercise_notes is not None:
        if replace:
            c.execute("DELETE FROM exercise_notes")
        for n in body.exercise_notes:
            c.execute("INSERT INTO exercise_notes VALUES (?,?,?)", (n.exercise_id, n.note, now))
    if body.grocery_spend is not None:
        if replace:
            c.execute("DELETE FROM grocery_spend")
        for g in body.grocery_spend:
            c.execute("INSERT INTO grocery_spend VALUES (?,?,?,?)", (g.week_start, g.amount, g.note, now))
    if body.health_days is not None:
        if replace:
            c.execute("DELETE FROM health_days")
        for h in body.health_days:
            c.execute("INSERT INTO health_days (date, steps, resting_hr, hrv_ms, spo2, updated_at)"
                      " VALUES (?,?,?,?,?,?)", (h.date, h.steps, h.resting_hr, h.hrv_ms, h.spo2, now))
    if body.reminders is not None:
        if replace:
            c.execute("DELETE FROM reminder_acks")
            c.execute("DELETE FROM reminders")
            c.execute("DELETE FROM reminder_tombstones")  # i promemoria del file valgono tutti
        for r in body.reminders:
            c.execute("INSERT INTO reminders VALUES (?,?,?,?,?,?,?,?,?,?)",
                      (r.id, r.weekday, r.time, r.kind, r.slot, r.title, r.action, int(r.enabled), now, now))
    if weights is not None:
        if replace:
            c.execute("DELETE FROM weight_logs")
        for w in weights:
            c.execute("INSERT INTO weight_logs (date, weight, waist, note, source, updated_at) VALUES (?,?,?,?,?,?)",
                      (w.date, w.weight, w.waist, w.note, w.source, now))
    return version + 1, present, len(sessions_in)


def create_app(settings: Settings | None = None) -> FastAPI:
    setup_logging()
    settings = settings or load_settings()
    schema_version = run_migrations(settings.db_path, settings.backup_dir, settings.pre_migration_backups_kept)
    sessions = SessionManager(settings)
    sessions.purge_expired()
    limiter = LoginRateLimiter(settings.login_max_failures, settings.login_window_s)
    def cookie_secure(request: Request) -> bool:
        """Cookie solo HTTPS dietro il proxy (X-Forwarded-Proto) o con COOKIE_SECURE; in casa in HTTP il login resta."""
        return settings.cookie_secure or request.url.scheme == "https"

    remote_limiter = LoginRateLimiter(settings.remote_login_max_failures, settings.remote_login_window_s)
    if len(settings.app_password) < 16:
        log.warning("APP_PASSWORD corta: con il server raggiungibile da Internet usane una casuale di almeno 16 caratteri")

    app = FastAPI(title="FitWeek", version=APP_VERSION, docs_url=None, redoc_url=None, openapi_url=None)

    app.state.app_origins = settings.app_origins
    hub = app.state.hub = events.Hub()
    # CORS solo per l'app autonoma: niente cookie (allow_credentials resta falso), autenticazione con token.
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.app_origins), allow_methods=["*"],
                       allow_headers=["Authorization", "Content-Type", "X-Edited-At", "X-Client-Id"],
                       expose_headers=["X-Renewed-Token"], max_age=600)

    # ---- middleware e gestione errori ---------------------------------------------------
    @app.middleware("http")
    async def headers_and_logging(request: Request, call_next):
        started = time.perf_counter()
        response = await call_next(request)
        if request.method in WRITE_METHODS and response.status_code < 400:
            domain = events.domain_of(request.url.path)
            if domain:
                hub.publish(domain, events.client_id(request))
        response.headers.update(BASE_HEADERS)
        renewed = getattr(request.state, "renewed_token", None)
        if renewed:
            if getattr(request.state, "used_bearer", False):
                response.headers["X-Renewed-Token"] = renewed
            else:
                response.set_cookie(
                    COOKIE_NAME, renewed, httponly=True, samesite="lax", secure=cookie_secure(request),
                    max_age=settings.session_max_age_s, path="/",
                )
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Content-Security-Policy"] = CSP
            response.headers["Cache-Control"] = "no-cache"
        if request.url.path.startswith("/api/"):
            response.headers.setdefault("Cache-Control", "no-store")
        elif request.url.path.startswith("/static/"):
            # Rivalida sempre (ETag): dopo un deploy il browser non usa file JS/CSS vecchi.
            response.headers["Cache-Control"] = "no-cache"
        if request.url.path != "/api/health":
            log.info(
                "request",
                extra={"fields": {
                    "method": request.method,
                    "path": request.url.path,
                    "status": response.status_code,
                    "ms": round((time.perf_counter() - started) * 1000, 1),
                }},
            )
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        problems = [
            {"field": ".".join(str(p) for p in e.get("loc", ())[1:]), "error": e.get("msg", "")}
            for e in exc.errors()[:20]
        ]
        return JSONResponse(status_code=422, content={"detail": "Dati non validi", "errors": problems})

    # ---- dipendenze ---------------------------------------------------------------------
    def require_session(request: Request) -> str:
        sid, renewed = sessions.verify(request_token(request))
        if not sid:
            raise HTTPException(status_code=401, detail="Accesso richiesto")
        if renewed:
            request.state.renewed_token = renewed
            request.state.used_bearer = request.headers.get("authorization", "")[:7].lower() == "bearer "
        return sid

    def client_key(request: Request) -> str:
        return request.client.host if request.client else "unknown"

    # ---- auth ---------------------------------------------------------------------------
    @app.post("/api/login", dependencies=[Depends(check_origin)])
    def login(body: LoginBody, request: Request):
        key = client_key(request)
        remote = is_remote(key)
        wait = limiter.retry_after(key) or (remote and remote_limiter.retry_after("remote"))
        if wait:
            raise HTTPException(
                status_code=429,
                detail="Troppi tentativi. Riprova tra poco.",
                headers={"Retry-After": str(wait)},
            )
        if not password_matches(body.password, settings.app_password):
            limiter.record_failure(key)
            if remote:
                remote_limiter.record_failure("remote")
            log.warning("login fallito", extra={"fields": {"client": key}})
            raise HTTPException(status_code=401, detail="Password errata")
        limiter.reset(key)
        token = sessions.create(request.headers.get("user-agent", ""))
        if body.client == "app":
            return {"ok": True, "token": token, "max_age_s": settings.session_max_age_s}
        response = JSONResponse({"ok": True})
        response.set_cookie(
            COOKIE_NAME, token, httponly=True, samesite="lax", secure=cookie_secure(request),
            max_age=settings.session_max_age_s, path="/",
        )
        return response

    @app.post("/api/logout", dependencies=[Depends(check_origin)])
    def logout(request: Request):
        sid = sessions.session_id(request_token(request))
        if sid:
            sessions.revoke(sid)
        response = JSONResponse({"ok": True})
        response.delete_cookie(COOKIE_NAME, path="/")
        return response

    @app.post("/api/logout-all", dependencies=[Depends(check_origin), Depends(require_session)])
    def logout_all():
        sessions.revoke_all()
        response = JSONResponse({"ok": True})
        response.delete_cookie(COOKIE_NAME, path="/")
        return response

    @app.get("/api/v1/sessions")
    def list_sessions(sid: str = Depends(require_session)):
        return {"items": sessions.list_sessions(sid)}

    @app.delete("/api/v1/sessions/{target_id}", dependencies=[Depends(check_origin)])
    def revoke_session(target_id: str, sid: str = Depends(require_session)):
        if not sessions.revoke(target_id):
            raise HTTPException(status_code=404, detail="Sessione non trovata")
        response = JSONResponse({"ok": True})
        if target_id == sid:
            response.delete_cookie(COOKIE_NAME, path="/")
        return response

    # ---- stato ----------------------------------------------------------------------------
    def read_state() -> tuple[int, dict]:
        with connect(settings.db_path) as c:
            version, blob = c.execute("SELECT version, json FROM app_state WHERE id=1").fetchone()
        return version, json.loads(blob)

    @app.get("/api/state", dependencies=[Depends(require_session)])
    def get_state():
        version, data = read_state()
        return {"version": version, "data": data}

    @app.put("/api/state", dependencies=[Depends(check_origin), Depends(require_session)])
    def put_state(body: StatePut):
        blob = json.dumps(body.data.model_dump(mode="json"), ensure_ascii=False)
        if len(blob.encode("utf-8")) > settings.max_state_bytes:
            raise HTTPException(status_code=413, detail="Dati troppo grandi")
        with connect(settings.db_path) as c, transaction(c):
            current, current_json = c.execute("SELECT version, json FROM app_state WHERE id=1").fetchone()
            if body.version != current:
                raise HTTPException(
                    status_code=409,
                    detail="Dati modificati da un altro dispositivo.",
                    headers={"X-Current-Version": str(current)},
                )
            new, old = json.loads(blob), json.loads(current_json)
            legacy.reject_legacy_changes(new, old)
            tracking.bridge_blob_weights(c, old.get("weights", []), new.get("weights", []))
            c.execute("UPDATE app_state SET version=?, json=? WHERE id=1", (current + 1, blob))
        return {"ok": True, "version": current + 1}

    @app.get("/api/backup", dependencies=[Depends(require_session)])
    def backup():
        """Esportazione JSON: una sola fotografia del DB, non una lettura per tabella in istanti diversi."""
        with connect(settings.db_path) as c, snapshot(c):
            version, blob = c.execute("SELECT version, json FROM app_state WHERE id=1").fetchone()
            sessions_ = load_sessions(c, limit=100_000)
            c.row_factory = sqlite3.Row
            extra = {t: [dict(r) for r in c.execute(f"SELECT * FROM {t} WHERE {w}")]
                     for t, w in (("meal_templates", "deleted_at IS NULL"), ("meal_logs", "deleted_at IS NULL"),
                                  ("reminders", "1"))}
            for r in extra["reminders"]:
                r["enabled"] = bool(r["enabled"])
            for m in extra["meal_logs"]:
                m["items"] = json.loads(m["items"]) if m.get("items") else []
            extra["foods"] = [dict(r) for r in c.execute("SELECT * FROM foods WHERE deleted_at IS NULL")]
            extra["sleep_logs"] = [dict(r) for r in c.execute("SELECT * FROM sleep_logs WHERE deleted_at IS NULL")]
            extra["exercise_notes"] = [dict(r) for r in c.execute("SELECT * FROM exercise_notes")]
            extra["grocery_spend"] = [dict(r) for r in c.execute("SELECT * FROM grocery_spend")]
            extra["health_days"] = [dict(r) for r in c.execute("SELECT * FROM health_days")]
            extra["weight_logs"] = [dict(r) for r in c.execute("SELECT * FROM weight_logs WHERE deleted_at IS NULL")]
        stamp = time.strftime("%Y%m%d")
        return JSONResponse(
            {"format": "fitweek-backup-v6", "version": version, "data": json.loads(blob),
             "workout_sessions": sessions_, **extra},
            headers={"Content-Disposition": f'attachment; filename="fitweek-backup-{stamp}.json"'},
        )

    @app.post("/api/v1/restore", dependencies=[Depends(check_origin), Depends(require_session)])
    def restore(body: BackupRestore):
        """Sostituisce stato e sedute con il contenuto del backup, dopo un backup SQLite automatico.
        I domini facoltativi sono sostituiti solo se presenti nel file; quelli assenti restano com'erano.
        La risposta elenca gli uni (`replaced`) e gli altri (`kept`): è il contratto mostrato all'utente.
        Cambia la generazione del server (D-105): i telefoni collegati se ne accorgono e chiedono cosa fare."""
        with connect(settings.db_path) as c:
            backup_to(c, settings.backup_dir / f"pre-restore-{time.strftime('%Y%m%d-%H%M%S')}.sqlite")
            try:
                with transaction(c):
                    version, present, count = write_backup(c, body)
                    sync.bump_generation(c)
            except sqlite3.IntegrityError as e:
                # file malformato (es. due notti nella stessa data): la transazione ha già annullato tutto
                raise HTTPException(422, f"backup non valido: {e}") from e
        return {"ok": True, "version": version, "sessions": count,
                "replaced": ["state", "workouts", *present],
                "kept": [d for d in BACKUP_OPTIONAL_DOMAINS if d not in present]}

    # ---- app Android ----------------------------------------------------------------------
    def apk_meta(channel: str = "stable") -> dict | None:
        stem = "fitweek" if channel == "stable" else "fitweek-next"  # next = versione di prova, appId diverso
        apk, meta = settings.downloads_dir / f"{stem}.apk", settings.downloads_dir / f"{stem}-apk.json"
        if not apk.is_file() or not meta.is_file():
            return None
        try:
            return json.loads(meta.read_text())
        except (OSError, ValueError):
            return None

    @app.get("/api/v1/app/android", dependencies=[Depends(require_session)])
    def android_info():
        meta = apk_meta()
        return {"available": meta is not None, **(meta or {}), "next": apk_meta("next")}

    @app.get("/api/v1/app/android/download", dependencies=[Depends(require_session)])
    def android_download(channel: str = Query(default="stable", pattern="^(stable|next)$")):
        meta = apk_meta(channel)
        if not meta:
            raise HTTPException(status_code=404, detail="APK non ancora compilato")
        stem = "fitweek" if channel == "stable" else "fitweek-next"
        return FileResponse(
            settings.downloads_dir / f"{stem}.apk",
            media_type="application/vnd.android.package-archive",
            filename=f"{stem}-{meta.get('version', 'app')}.apk",
        )

    app.include_router(build_router(settings, require_session))
    app.include_router(daily.build_router(settings, require_session))
    app.include_router(tracking.build_router(settings, require_session))
    app.include_router(legacy.build_router(require_session))
    app.include_router(clientlog.build_router(settings, require_session))
    app.include_router(mirror.build_router(settings, require_session))
    app.include_router(sync.build_router(settings, require_session, write_backup, insert_session))
    app.include_router(events.build_router(hub, require_session, lambda r: sessions.verify(request_token(r))[0] is not None))

    @app.get("/api/original-pdf", dependencies=[Depends(require_session)])
    def original_pdf():
        return FileResponse(PDF_PATH, media_type="application/pdf", filename="scheda-originale.pdf")

    # ---- servizio -------------------------------------------------------------------------
    @app.get("/api/health")
    def health():
        with connect(settings.db_path) as c:
            c.execute("SELECT 1 FROM app_state WHERE id=1").fetchone()
        return {"ok": True, "version": APP_VERSION, "schema": schema_version}

    @app.get("/")
    def index():
        return FileResponse(STATIC_DIR / "index.html")

    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
    return app
