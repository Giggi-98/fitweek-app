"""Funzioni alimentari dismesse (D-049, D-051): rifiuto chiaro delle scritture dei client vecchi.

I dati restano nelle tabelle, nel blob, nel backup e nelle letture usate dall'app 1.22 all'avvio. Un client vecchio
non può però crearne o cambiarne: le sue scritture ricevono 410 e finiscono tra le "Modifiche non inviate", dove
l'utente le vede, invece di sparire o di ricreare pasti in silenzio.
"""
import json
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException
from pydantic import ValidationError

from .schemas import AppState

RETIRED_DETAIL = ("Pasti e spesa non fanno più parte di FitWeek: la modifica non è stata salvata. "
                  "I dati già registrati restano nel backup. Aggiorna l'app.")

# (metodi, percorso) delle API alimentari che scrivevano o chiamavano Open Food Facts.
RETIRED = (
    (["PUT", "DELETE"], "/meal-templates/{key}"),
    (["PUT", "DELETE"], "/meal-logs/{key}"),
    (["PUT", "DELETE"], "/foods/{key}"),
    (["PUT", "DELETE"], "/grocery-spend/{key}"),
    (["GET"], "/food-search"),
    (["GET"], "/food-barcode/{key}"),
)

# Parti del blob `app_state` che appartengono solo alle funzioni dismesse.
LEGACY_STATE_KEYS = ("meals", "groceries", "inventory")
LEGACY_PROFILE_KEYS = ("budget", "proteinTarget", "kcalTarget", "proteinPowder")


def _retired() -> None:
    raise HTTPException(status_code=410, detail=RETIRED_DETAIL)


def build_router(require_session: Callable) -> APIRouter:
    r = APIRouter(prefix="/api/v1", dependencies=[Depends(require_session)])
    for methods, path in RETIRED:
        r.add_api_route(path, _retired, methods=methods, include_in_schema=False)
    return r


def _legacy_part(state: dict) -> str:
    profile = state.get("profile", {})
    part = {k: state.get(k) for k in LEGACY_STATE_KEYS} | {k: profile.get(k) for k in LEGACY_PROFILE_KEYS}
    return json.dumps(part, sort_keys=True, ensure_ascii=False)


def reject_legacy_changes(incoming: dict, current: dict) -> None:
    """410 se una scrittura del blob cambia pasti, spesa, dispensa o i campi alimentari del profilo.

    Il confronto avviene dopo la stessa validazione su entrambi i lati, così i valori predefiniti aggiunti dal modello
    non contano come modifiche: un client vecchio che salva una pesata con il resto invariato passa."""
    try:
        current = AppState.model_validate(current).model_dump(mode="json")
    except ValidationError:  # stato salvato da una versione precedente e non più valido: si confronta com'è
        pass
    if _legacy_part(incoming) != _legacy_part(current):
        _retired()
