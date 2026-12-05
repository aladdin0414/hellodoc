"""Exercise the comparator with scripted HTTP and PostgreSQL observations."""
import base64
from contextlib import nullcontext, redirect_stderr, redirect_stdout
from copy import deepcopy
import hashlib
import hmac
from io import StringIO
import json
from pathlib import Path
import sys
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts/migration"))
import compare_auth as compare


FAMILY = "00000000-0000-4000-8000-000000000001"
PARENT = "00000000-0000-4000-8000-000000000002"
CHILD = "00000000-0000-4000-8000-000000000003"
PRIVATE = "private-test-value"
CAPTURE = json.loads((compare.ROOT / "tests/migration/fixtures/auth_contract.json").read_text())


class ScriptedTrack:
    def __init__(self, drift):
        self.drift = drift
        self.target = SimpleNamespace(user_id=1, catalog={"flyway": ["original"]})
        self.issued_at = int(time.time())

    def service(self, engine, target, secret, binary):
        self.secret = secret
        self.logged_out = False
        return nullcontext(engine)

    def jwt(self, subject, ttl, **extra):
        def encode(value):
            return base64.urlsafe_b64encode(value).decode().rstrip("=")

        header = encode(b'{"alg":"HS512"}')
        payload = encode(json.dumps(dict(sub=subject, iat=self.issued_at, exp=self.issued_at + ttl, **extra)).encode())
        signature = hmac.digest(self.secret.encode(), f"{header}.{payload}".encode(), hashlib.sha512)
        return f"{header}.{payload}.{encode(signature)}"

    def request(self, engine, path, locale, body=None, bearer=None, media="application/json"):
        vectors = CAPTURE[locale]
        if path == "/api/system/info":
            success = {"status": 200, "contentType": "application/json", "body": {"status": "UP"}}
            if bearer == self.access or self.drift == "ignored Bearer on system/info":
                return success
            header, payload, signature = bearer.split(".")
            # Require the same access JWT header and claims with a different 64-byte signature.
            original_header, original_payload, original_signature = self.access.split(".")
            if (header, payload) != (original_header, original_payload):
                raise ValueError("unexpected public access claims")
            signature_bytes = base64.urlsafe_b64decode(signature + "==")
            if len(signature_bytes) != 64 or signature_bytes == base64.urlsafe_b64decode(original_signature + "=="):
                raise ValueError("unexpected public access signature")
            result = deepcopy(vectors["login.invalidBearer"])
            if self.drift == "wrong public error":
                result["body"]["error"] = PRIVATE
            return result

        endpoint = path.removeprefix("/api/auth/")
        if bearer:
            suffix = "invalidBearer"
        elif media == "text/plain":
            suffix = "wrongMedia"
        elif not body:
            suffix = "missingFields"
        elif endpoint == "register" and hasattr(self, "username"):
            suffix = "duplicate"
        elif endpoint == "login" and body["password"] == "incorrect":
            suffix = "wrongPassword"
        elif endpoint == "refresh-token" and body["refreshToken"] == "invalid":
            suffix = "invalid"
        elif endpoint == "refresh-token" and self.logged_out:
            suffix = "afterLogout"
        else:
            suffix = "success"
        result = deepcopy(vectors[f"{endpoint}.{suffix}"])
        if suffix == "success":
            data = result["body"]["data"]
            if endpoint == "register":
                self.username = body["username"]
                data.update(id=2, createTime="2026-01-01T00:00:00Z", updateTime="2026-01-01T00:00:00Z")
            elif endpoint in ("login", "refresh-token"):
                roles = ["ROLE_user", "ROLE_admin"] if self.drift == "extra role" else ["ROLE_user"]
                data["accessToken"] = self.jwt(self.username, 86400, roles=roles)
                data["refreshToken"] = self.jwt(
                    self.username, 7 * 86400, type="access" if self.drift == "wrong token type" else "refresh",
                    jti=PARENT if endpoint == "login" else CHILD, family=FAMILY,
                )
                if endpoint == "login":
                    self.access = data["accessToken"]
            elif endpoint == "logout":
                self.logged_out = True
        if suffix == "afterLogout":
            if self.drift == "wrong business code":
                result["body"]["code"] = 0
            elif self.drift == "missing null":
                del result["body"]["data"]
        return result

    def sql(self, target, query):
        if query.startswith("INSERT INTO kb_knowledge_base"):
            return ""
        if "row_to_json(u)" in query:
            return "original user|original resource"
        if "FROM sys_login_log" in query:
            return "0" if self.drift == "missing audit" else "1"
        if "FROM sys_refresh_token WHERE" in query:
            return "1"
        if "FROM sys_user_role" in query:
            return "user"
        if "FROM sys_refresh_token p, sys_refresh_token c" in query:
            parent = PRIVATE if self.drift == "wrong parent" else PARENT
            suffix = "LOGOUT|1" if self.logged_out else "|0"
            return f"{parent}|{CHILD}|ROTATED|{suffix}"
        raise ValueError("unexpected fixture query")


class DriftTests(unittest.TestCase):
    def run_comparator(self, drift=None):
        track = ScriptedTrack(drift)
        diagnostic = StringIO()
        output = StringIO()
        with (
            patch.object(compare, "main", side_effect=lambda: compare.run_track(
                track.target, ("java", "go"), None, {"en": CAPTURE["en"]}
            )),
            patch.object(compare, "service", side_effect=track.service),
            patch.object(compare, "request", side_effect=track.request),
            patch.object(compare, "fixture_sql", side_effect=track.sql),
            patch.object(compare, "catalog", return_value=track.target.catalog),
            redirect_stderr(diagnostic),
            redirect_stdout(output),
        ):
            status = compare.cli()
        return status, diagnostic.getvalue(), output.getvalue()

    def test_valid_track_passes(self):
        status, diagnostic, output = self.run_comparator()
        self.assertEqual((status, diagnostic), (0, ""))
        self.assertEqual(output, "java/PG -> go/PG (en): 20 H2 capture vectors passed\n")

    def test_track_rejects_drift(self):
        for drift, field in (
            ("wrong business code", "refresh-token.afterLogout"),
            ("missing null", "refresh-token.afterLogout"),
            ("wrong token type", "signed claims"),
            ("extra role", "signed claims"),
            ("missing audit", "login audit"),
            ("wrong parent", "committed session"),
            ("ignored Bearer on system/info", "public invalid access"),
            ("wrong public error", "public invalid access"),
        ):
            with self.subTest(drift=drift):
                status, diagnostic, output = self.run_comparator(drift)
                self.assertEqual(status, 1)
                self.assertEqual(diagnostic, f"auth comparator failed: contract mismatch: {field}\n")
                self.assertEqual(output, "")
