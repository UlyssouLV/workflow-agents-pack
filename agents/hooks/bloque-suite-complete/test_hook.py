#!/usr/bin/env python3
"""Preuve que le hook refuse une suite de tests complète hors demande de l'utilisateur."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from hook import _est_lancer_tests_complet, _est_pytest_complet

_HOOK = Path(__file__).resolve().parent / "hook.py"


def _bash(commande: str) -> dict:
    return {"hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command": commande}}


class TestReconnaitLaSuiteComplete(unittest.TestCase):
    def test_bloque_pytest_sans_chemin(self) -> None:
        for commande in (
            "pytest",
            "python -m pytest -q",
            "uv run pytest -n 3",
            "cd backend && .venv/Scripts/python.exe -m pytest",
            "PYTHONPATH=src python3 -m pytest -x",
        ):
            with self.subTest(commande=commande):
                self.assertTrue(_est_pytest_complet(_bash(commande)))

    def test_bloque_pytest_sur_un_dossier_tests_de_premier_niveau(self) -> None:
        for commande in (
            "python -m pytest backend/tests --rootdir=backend -c backend/pyproject.toml",
            "pytest services/api/tests/ -n 3",
            'pytest "backend\\tests"',
            "pytest tests",
        ):
            with self.subTest(commande=commande):
                self.assertTrue(_est_pytest_complet(_bash(commande)))

    def test_laisse_passer_les_tests_cibles(self) -> None:
        for commande in (
            "pytest backend/tests/test_api.py",
            "python -m pytest tests/test_x.py::test_y -q",
            "pytest backend/tests/api",
            "pytest backend/tests -k notes",
            "pytest --lf",
            "pytest tests/test_a.py tests/test_b.py",
            "python -m pytest --version",
            "pytest --collect-only -q",
        ):
            with self.subTest(commande=commande):
                self.assertFalse(_est_pytest_complet(_bash(commande)))

    def test_laisse_passer_une_simple_mention(self) -> None:
        for commande in (
            "git commit -m \"Tests : pytest backend/tests vert\"",
            "git commit -F - <<'EOF'\nSuites :\npytest\nEOF\n",
            "grep -rn pytest pyproject.toml",
            "npm test",
            "cargo test --workspace",
        ):
            with self.subTest(commande=commande):
                self.assertFalse(_est_pytest_complet(_bash(commande)))

    def test_ignore_les_autres_outils(self) -> None:
        payload = {"tool_name": "Write", "tool_input": {"command": "pytest"}}
        self.assertFalse(_est_pytest_complet(payload))

    def test_reconnait_le_shell_cursor(self) -> None:
        self.assertTrue(_est_pytest_complet({"hook_event_name": "beforeShellExecution", "command": "pytest"}))

    def test_reconnait_lancer_tests_avec_a(self) -> None:
        self.assertTrue(_est_lancer_tests_complet({"tool_name": "Skill", "tool_input": {"skill": "lancer-tests", "args": "-a"}}))
        self.assertFalse(_est_lancer_tests_complet({"tool_name": "Skill", "tool_input": {"skill": "lancer-tests"}}))
        self.assertFalse(_est_lancer_tests_complet({"tool_name": "Skill", "tool_input": {"skill": "commit", "args": "-a -p"}}))


class TestDecision(unittest.TestCase):
    def _lancer(self, payload: dict, dernier_message: str | None = None) -> subprocess.CompletedProcess:
        with tempfile.TemporaryDirectory() as dossier:
            if dernier_message is not None:
                transcript = Path(dossier) / "transcript.jsonl"
                lignes = [
                    {"type": "user", "message": {"role": "user", "content": dernier_message}},
                    {"type": "user", "message": {"role": "user", "content": [{"type": "tool_result", "content": "ok"}]}},
                ]
                transcript.write_text("\n".join(json.dumps(l) for l in lignes), encoding="utf-8")
                payload = {**payload, "transcript_path": str(transcript)}
            return subprocess.run(
                [sys.executable, str(_HOOK)], input=json.dumps(payload), capture_output=True, text=True, encoding="utf-8"
            )

    def test_refuse_pendant_un_ticket(self) -> None:
        resultat = self._lancer(_bash("pytest"), "Implémente le ticket #700")
        self.assertEqual(resultat.returncode, 2)
        self.assertIn("Suite complète refusée", resultat.stderr)
        self.assertEqual(json.loads(resultat.stdout)["hookSpecificOutput"]["permissionDecision"], "deny")

    def test_permet_quand_l_utilisateur_le_demande(self) -> None:
        for message in ("/t -a", "Finalise la version", "lance la suite complète"):
            with self.subTest(message=message):
                self.assertEqual(self._lancer(_bash("pytest"), message).returncode, 0)

    def test_permet_les_tests_cibles(self) -> None:
        self.assertEqual(self._lancer(_bash("pytest tests/test_x.py"), "Implémente #700").returncode, 0)

    def test_refus_au_format_cursor(self) -> None:
        resultat = self._lancer({"hook_event_name": "beforeShellExecution", "command": "pytest", "cursor_version": "1"})
        self.assertEqual(resultat.returncode, 2)
        self.assertEqual(json.loads(resultat.stdout)["permission"], "deny")


if __name__ == "__main__":
    unittest.main()
