#!/usr/bin/env python3
"""Bloque une suite de tests complète hors demande de l'utilisateur.

Pendant le travail sur un ticket (`/implement`, `encadrer-implement`), seuls
les tests ciblés (`/t`, skill lancer-tests) sont permis. La suite complète
tourne dans la CI de la PR et au Finalise : `/t -a` tapé par l'utilisateur,
ou « Finalise la version ».

Bloqué : le skill lancer-tests avec `-a` ; une commande pytest en position de
commande sans chemin de test, ou dont les seuls chemins sont des dossiers
`tests` de premier niveau (`tests`, `backend/tests`,
`services/api/tests`). Permis : pytest sur des fichiers ou
sous-dossiers précis, `-k`, `--lf`, `npm test`, `cargo test`, une simple
mention de pytest (heredoc, chaîne entre guillemets), et tout le reste.

Claude Code (PreToolUse) et Cursor (preToolUse, beforeShellExecution).
Deny = exit 2.
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

_MESSAGE_BLOCAGE = (
    "Suite complète refusée : pendant le travail sur un ticket, seulement les "
    "tests ciblés (/t). La suite complète tourne dans la CI de la PR et au "
    "Finalise (/t -a si l'utilisateur le tape, ou « Finalise la version »)."
)

_OUTILS_SHELL = {"Bash", "PowerShell", "Shell"}
_DEMANDES = (
    "/t -a",
    "finalise la version",
    "finalize the version",
    "clôture la version",
    "cloture la version",
    "suite complète",
    "suite complete",
)
# Options de pytest suivies d'une valeur (la valeur n'est pas un chemin).
_OPTIONS_A_VALEUR = {
    "-m", "-n", "-c", "-p", "-o", "-W", "--rootdir", "--confcutdir",
    "--cov", "--cov-report", "--cov-config", "--maxfail", "--dist",
    "--numprocesses", "--basetemp", "--junitxml", "--durations", "--tb",
    "--deselect", "--ignore", "--ignore-glob", "--log-level", "--timeout",
}
# Options qui ne lancent aucun test.
_SANS_TESTS = {"--version", "-V", "-h", "--help", "--co", "--collect-only", "--fixtures", "--markers"}
_HEREDOC = re.compile(r"<<-?\s*['\"]?(\w+)['\"]?[^\n]*\n.*?\n\s*\1\s*(?:\n|$)", re.S)
_GUILLEMETS = re.compile(r"'[^']*'|\"(?:\\.|[^\"\\])*\"")
_ESPACES = re.compile(r"\s")
_SEGMENTS = re.compile(r"&&|\|\||[;|&()\n]")
_AFFECTATION = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=\S*")
_PYTHONS = {"python", "python3", "python.exe", "python3.exe", "py", "py.exe"}
_PYTESTS = {"pytest", "pytest.exe", "py.test"}
_LANCEURS = {"uv", "uv.exe", "poetry", "pdm", "hatch", "pipenv"}


def _charge() -> dict:
    brut = sys.stdin.buffer.read()
    if brut.startswith(b"\xef\xbb\xbf"):
        brut = brut[3:]
    texte = brut.decode("utf-8", errors="replace").strip()
    if not texte:
        return {}
    try:
        payload = json.loads(texte)
    except json.JSONDecodeError:
        return {}
    return payload if isinstance(payload, dict) else {}


def _est_cursor(payload: dict) -> bool:
    # Ne pas lower() : Claude envoie « PreToolUse », Cursor « preToolUse ».
    if payload.get("cursor_version"):
        return True
    return str(payload.get("hook_event_name") or "") in {"preToolUse", "beforeShellExecution"}


def _entree(payload: dict) -> dict:
    entree = payload.get("tool_input") or payload.get("input") or {}
    return entree if isinstance(entree, dict) else {}


def _est_lancer_tests_complet(payload: dict) -> bool:
    entree = _entree(payload)
    nom = str(entree.get("skill") or payload.get("skill") or "").strip().strip("/").lower()
    if not (nom == "lancer-tests" or nom.endswith(":lancer-tests")):
        return False
    return "-a" in str(entree.get("args") or "").split()


def _sans_texte(commande: str) -> str:
    # Corps de heredoc retirés ; une chaîne entre guillemets devient un seul
    # mot : un message de commit qui cite pytest ne lance rien.
    def _un_mot(correspondance: re.Match[str]) -> str:
        return _ESPACES.sub("_", correspondance.group()[1:-1])

    return _GUILLEMETS.sub(_un_mot, _HEREDOC.sub("\n", commande))


def _base(mot: str) -> str:
    return mot.replace("\\", "/").rsplit("/", 1)[-1].lower()


def _arguments_pytest(mots: list[str]) -> list[str] | None:
    # Les arguments de pytest quand il est en position de commande, sinon None.
    i = 0
    while i < len(mots) and _AFFECTATION.fullmatch(mots[i]):
        i += 1
    if i < len(mots) and _base(mots[i]) in {"env", "exec", "time"}:
        i += 1
    if i + 1 < len(mots) and _base(mots[i]) in _LANCEURS and mots[i + 1] == "run":
        i += 2
        while i < len(mots) and mots[i].startswith("-"):
            i += 1
    if i >= len(mots):
        return None
    if _base(mots[i]) in _PYTESTS:
        return mots[i + 1:]
    if _base(mots[i]) in _PYTHONS:
        j = i + 1
        while j < len(mots) and mots[j].startswith("-") and mots[j] != "-m":
            j += 1
        if j + 1 < len(mots) and mots[j] == "-m" and mots[j + 1] == "pytest":
            return mots[j + 2:]
    return None


def _est_dossier_tests_racine(chemin: str) -> bool:
    propre = chemin.replace("\\", "/").strip().rstrip("/")
    if "::" in propre or propre.endswith(".py"):
        return False
    parties = [p for p in propre.split("/") if p not in {"", "."}]
    return bool(parties) and parties[-1] == "tests" and "tests" not in parties[:-1]


def _pytest_complet(arguments: list[str]) -> bool:
    chemins: list[str] = []
    saute = False
    for mot in arguments:
        if saute:
            saute = False
            continue
        if mot.startswith("-"):
            if mot == "-k" or mot.startswith("-k=") or mot in {"--lf", "--last-failed", "--ff", "--failed-first"}:
                return False  # sélection : ciblé
            if mot in _SANS_TESTS:
                return False  # ne lance aucun test
            if mot in _OPTIONS_A_VALEUR:
                saute = True
            continue
        chemins.append(mot)
    return not chemins or all(_est_dossier_tests_racine(c) for c in chemins)


def _commande_shell(payload: dict) -> str:
    outil = str(payload.get("tool_name") or payload.get("tool") or "")
    evenement = str(payload.get("hook_event_name") or "")
    if outil not in _OUTILS_SHELL and evenement != "beforeShellExecution":
        return ""
    return str(payload.get("command") or _entree(payload).get("command") or "")


def _est_pytest_complet(payload: dict) -> bool:
    commande = _commande_shell(payload)
    if "pytest" not in commande:
        return False
    for segment in _SEGMENTS.split(_sans_texte(commande)):
        arguments = _arguments_pytest(segment.split())
        if arguments is not None and _pytest_complet(arguments):
            return True
    return False


def _texte_du_message(message: object) -> str:
    if isinstance(message, str):
        return message
    if isinstance(message, dict):
        return _texte_du_message(message.get("content") or "")
    if isinstance(message, list):
        morceaux = []
        for partie in message:
            if isinstance(partie, dict) and partie.get("type") == "text":
                morceaux.append(str(partie.get("text") or ""))
            elif isinstance(partie, str):
                morceaux.append(partie)
        return "\n".join(morceaux)
    return ""


def _dernier_message_utilisateur(chemin: str) -> str:
    if not chemin:
        return ""
    path = Path(chemin)
    if not path.is_file():
        return ""
    dernier = ""
    try:
        with path.open(encoding="utf-8") as flux:
            for ligne in flux:
                ligne = ligne.strip()
                if not ligne:
                    continue
                try:
                    evenement = json.loads(ligne)
                except json.JSONDecodeError:
                    continue
                if not isinstance(evenement, dict):
                    continue
                if str(evenement.get("type") or evenement.get("role") or "") not in {"user", "human"}:
                    continue
                texte = _texte_du_message(evenement.get("message") or evenement.get("content") or "")
                # Un résultat d'outil arrive aussi en « user », sans texte : sauté.
                if texte.strip():
                    dernier = texte
    except OSError:
        return ""
    return dernier


def _utilisateur_demande(texte: str) -> bool:
    minuscule = texte.lower()
    return any(demande in minuscule for demande in _DEMANDES)


def _bloquer(cursor: bool) -> int:
    sortie: dict = {
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": _MESSAGE_BLOCAGE,
        },
    }
    if cursor:
        sortie.update({"permission": "deny", "user_message": _MESSAGE_BLOCAGE, "agent_message": _MESSAGE_BLOCAGE})
    else:
        sortie.update({"decision": "block", "reason": _MESSAGE_BLOCAGE})
    json.dump(sortie, sys.stdout, ensure_ascii=False)
    print(_MESSAGE_BLOCAGE, file=sys.stderr)
    return 2


def _autoriser(cursor: bool) -> int:
    if cursor:
        json.dump({"permission": "allow"}, sys.stdout)
    return 0


def main() -> int:
    # Windows écrit en cp1252 par défaut : le message accentué doit arriver en UTF-8.
    for flux in (sys.stdout, sys.stderr):
        if hasattr(flux, "reconfigure"):
            flux.reconfigure(encoding="utf-8")
    payload = _charge()
    cursor = _est_cursor(payload)
    if not (_est_lancer_tests_complet(payload) or _est_pytest_complet(payload)):
        return _autoriser(cursor)
    transcript = str(payload.get("transcript_path") or os.environ.get("CURSOR_TRANSCRIPT_PATH") or "")
    if _utilisateur_demande(_dernier_message_utilisateur(transcript)):
        return _autoriser(cursor)
    return _bloquer(cursor)


if __name__ == "__main__":
    raise SystemExit(main())
