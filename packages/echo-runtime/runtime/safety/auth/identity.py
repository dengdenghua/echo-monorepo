from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
import os
import threading
import time
import uuid
from collections import OrderedDict
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .session_revocation import SessionRevocations

ANONYMOUS_ACTOR = "anonymous"

# Bounded memo of API-key verification outcomes, keyed by a per-process keyed
# fingerprint of the presented token (never the token itself).  Without it every
# request -- and every *invalid* bearer -- runs PBKDF2 (200k iterations) against
# every stored key.  A cached miss is only trusted while the key set is
# unchanged; a cached hit is re-checked against the live hash table.
_VERIFY_CACHE_MAX = 2048
_VERIFY_CACHE_PEPPER = os.urandom(32)


def _token_fingerprint(plaintext: str) -> bytes:
    return hmac.new(_VERIFY_CACHE_PEPPER, plaintext.encode("utf-8"), hashlib.sha256).digest()


@dataclass(frozen=True)
class Identity:
    actor_id: str
    roles: tuple[str, ...] = ()
    metadata: dict[str, Any] = field(default_factory=dict)


class IdentityStore:
    def __init__(self) -> None:
        self._by_hash: dict[str, Identity] = {}
        self._by_actor: dict[str, Identity] = {}
        self._lock = threading.RLock()
        # fingerprint -> (stored hash | None for a miss, key-set generation)
        self._verify_cache: OrderedDict[bytes, tuple[str | None, int]] = OrderedDict()
        self._key_generation = 0
        self._session_revocations = SessionRevocations()

    def add(
        self,
        identity: Identity,
        *,
        api_key_hash: str | None = None,
        api_key_plaintext: str | None = None,
    ) -> None:
        if api_key_plaintext is not None and api_key_hash is not None:
            raise ValueError("provide either api_key_hash or api_key_plaintext, not both")

        with self._lock:
            if identity.actor_id in self._by_actor:
                raise ValueError(f"duplicate actor_id: {identity.actor_id!r}")

            h: str | None = None
            if api_key_plaintext is not None:
                h = hash_api_key(api_key_plaintext)
            elif api_key_hash is not None:
                h = _normalize_hash(api_key_hash)

            if h is not None:
                if api_key_plaintext is not None and any(
                    _verify_plaintext_against_hash(api_key_plaintext, existing)
                    for existing in self._by_hash
                ):
                    raise ValueError("api key hash collision with an existing identity")
                self._by_hash[h] = identity
                self._key_generation += 1  # invalidates cached misses

            self._by_actor[identity.actor_id] = identity

    def remove(self, actor_id: str) -> bool:
        with self._lock:
            identity = self._by_actor.pop(actor_id, None)
            if identity is None:
                return False
            self._by_hash = {h: idn for h, idn in self._by_hash.items() if idn.actor_id != actor_id}
            self._key_generation += 1
            return True

    def verify_api_key(self, plaintext: str) -> Identity | None:
        if not plaintext:
            return None
        fingerprint = _token_fingerprint(plaintext)
        with self._lock:
            cached = self._verify_cache.get(fingerprint)
            if cached is not None:
                stored, generation = cached
                if stored is not None and stored in self._by_hash:
                    self._verify_cache.move_to_end(fingerprint)
                    return self._by_hash[stored]
                if stored is None and generation == self._key_generation:
                    self._verify_cache.move_to_end(fingerprint)
                    return None
            generation = self._key_generation
            candidates = list(self._by_hash.items())
        # PBKDF2 runs outside the lock so one slow verification cannot stall
        # every other request's authentication.
        match: tuple[str, Identity] | None = None
        for stored, identity in candidates:
            if _verify_plaintext_against_hash(plaintext, stored):
                match = (stored, identity)
                break
        with self._lock:
            if match is not None and match[0] not in self._by_hash:
                match = None  # key removed while verifying
            self._verify_cache[fingerprint] = (match[0] if match else None, generation)
            self._verify_cache.move_to_end(fingerprint)
            while len(self._verify_cache) > _VERIFY_CACHE_MAX:
                self._verify_cache.popitem(last=False)
            if match is None:
                return None
            return self._by_hash.get(match[0], match[1])

    def verify_jwt(
        self,
        token: str,
        *,
        secret: str,
        leeway_seconds: int = 0,
        required_issuer: str | None = None,
        required_audience: str | None = None,
        trust_jwt_sub: bool = False,
    ) -> Identity | None:
        try:
            claims = verify_jwt_hs256(
                token,
                secret=secret,
                leeway_seconds=leeway_seconds,
                required_issuer=required_issuer,
                required_audience=required_audience,
            )
        except JWTError:
            return None
        if self._session_revocations.contains(token):
            return None
        sub = claims.get("sub")
        if not isinstance(sub, str) or not sub:
            return None
        with self._lock:
            existing = self._by_actor.get(sub)
        if existing is not None:
            return existing
        if not trust_jwt_sub:
            return None
        roles_raw = claims.get("roles") or claims.get("role") or []
        roles: tuple[str, ...]
        if isinstance(roles_raw, str):
            roles = (roles_raw,)
        elif isinstance(roles_raw, (list, tuple)):
            roles = tuple(str(r) for r in roles_raw)
        else:
            roles = ()
        meta: dict[str, Any] = {
            k: v
            for k, v in claims.items()
            if k not in ("sub", "exp", "iat", "roles", "role", "iss", "aud")
        }
        meta.setdefault("synthesized_from_jwt", True)
        return Identity(actor_id=sub, roles=roles, metadata=meta)

    def revoke_jwt(self, token: str, **verification: Any) -> bool:
        if self.verify_jwt(token, **verification) is None:
            return False
        self._session_revocations.add(token)
        return True

    def get(self, actor_id: str) -> Identity | None:
        with self._lock:
            return self._by_actor.get(actor_id)

    def set_roles(self, actor_id: str, roles: tuple[str, ...]) -> bool:
        """Replace durable roles while preserving actor metadata and API keys."""

        normalized = tuple(dict.fromkeys(str(role) for role in roles if str(role)))
        with self._lock:
            identity = self._by_actor.get(actor_id)
            if identity is None:
                return False
            updated = Identity(actor_id, normalized, identity.metadata)
            self._by_actor[actor_id] = updated
            self._by_hash = {
                key: updated if item.actor_id == actor_id else item
                for key, item in self._by_hash.items()
            }
            return True

    def merge_metadata(self, actor_id: str, updates: Mapping[str, Any]) -> bool:
        """Update metadata keys on an existing identity; returns whether anything changed."""

        if not updates:
            return False
        with self._lock:
            identity = self._by_actor.get(actor_id)
            if identity is None:
                return False
            merged = dict(identity.metadata)
            changed = False
            for key, value in updates.items():
                if merged.get(key) != value:
                    merged[key] = value
                    changed = True
            if not changed:
                return False
            updated = Identity(actor_id, identity.roles, merged)
            self._by_actor[actor_id] = updated
            self._by_hash = {
                key: updated if item.actor_id == actor_id else item
                for key, item in self._by_hash.items()
            }
            return True

    def __len__(self) -> int:
        with self._lock:
            return len(self._by_actor)

    def actor_ids(self) -> list[str]:
        with self._lock:
            return list(self._by_actor.keys())

    @classmethod
    def load_from_yaml(cls, path: str | Path) -> IdentityStore:
        try:
            import yaml  # type: ignore[import-untyped]
        except ImportError as e:
            raise RuntimeError("PyYAML required for IdentityStore.load_from_yaml") from e

        p = Path(path)
        if not p.exists():
            raise FileNotFoundError(f"identities file not found: {p}")
        data = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
        raw = data.get("identities") if isinstance(data, dict) else None
        if not isinstance(raw, list):
            raise ValueError(f"{p}: 'identities' must be a list")

        store = cls()
        for i, item in enumerate(raw):
            if not isinstance(item, dict):
                raise ValueError(f"{p}: identities[{i}] must be a mapping")
            if "actor_id" not in item:
                raise ValueError(f"{p}: identities[{i}] missing actor_id")
            identity = Identity(
                actor_id=str(item["actor_id"]),
                roles=tuple(item.get("roles") or ()),
                metadata=dict(item.get("metadata") or {}),
            )
            store.add(
                identity,
                api_key_hash=item.get("api_key_hash"),
            )
        return store


class DurableIdentityStore(IdentityStore):
    """IdentityStore that survives process restarts.

    Authenticated actors used to live only in memory, so every backend
    restart silently invalidated every outstanding JWT: ``verify_jwt`` (and
    the realtime WebSocket handshake) requires the token's subject to be
    registered in this store, and the login that registered it was gone.
    The result was a client stuck in an endless reconnect loop showing
    "restoring connection". This subclass mirrors every mutation to a JSON
    file and reloads it on startup, so pre-restart tokens keep resolving
    until they expire. Only hashes are persisted (PBKDF2 api_key hashes),
    never plaintext secrets.
    """

    _VERSION = 1

    def __init__(self, path: str | Path) -> None:
        super().__init__()
        self._path = Path(path)
        self._session_revocations = SessionRevocations(self._path.with_suffix(".revocations.db"))
        self._log = logging.getLogger(__name__)
        # Set when the file exists but could not be read: writing then would
        # replace every stored identity with whatever this process holds.
        self._persist_blocked = False
        self._load()

    # ── disk mirror ────────────────────────────────────────────

    @staticmethod
    def _read(path: Path) -> list[Any]:
        """The ``identities`` rows of *path*; raises ``ValueError`` if corrupt."""
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise ValueError(str(exc)) from exc
        items = raw.get("identities") if isinstance(raw, dict) else None
        if not isinstance(items, list):
            raise ValueError("missing identities list")
        return items

    def _load(self) -> None:
        items: list[Any] | None = None
        try:
            items = self._read(self._path)
        except FileNotFoundError:  # noqa: BLE001 — first run: fall back to .bak, else empty
            pass
        except ValueError as exc:
            # Keep the damaged file for recovery instead of overwriting it on
            # the next save, then fall back to the last good copy.
            quarantine = self._path.with_name(
                f"{self._path.name}.corrupt-{time.strftime('%Y%m%d-%H%M%S')}"
            )
            try:
                os.replace(self._path, quarantine)
                self._log.error(
                    "identity store %s is corrupt (%s); moved to %s", self._path, exc, quarantine
                )
            except OSError as move_exc:
                self._persist_blocked = True
                self._log.error(
                    "identity store %s is corrupt (%s) and could not be moved aside (%s); "
                    "not saving identities this run",
                    self._path,
                    exc,
                    move_exc,
                )
        except OSError as exc:
            # Exists but unreadable (locked, permissions): never overwrite it.
            self._persist_blocked = True
            self._log.error(
                "identity store %s unreadable (%s); not saving identities this run",
                self._path,
                exc,
            )
            return
        if items is None:
            backup = self._path.with_suffix(self._path.suffix + ".bak")
            try:
                items = self._read(backup)
            except (OSError, ValueError):
                return
            self._log.warning("identity store restored from %s", backup)
        for item in items:
            if not isinstance(item, dict) or not str(item.get("actor_id") or "").strip():
                continue
            try:
                super().add(
                    Identity(
                        actor_id=str(item["actor_id"]),
                        roles=tuple(str(r) for r in (item.get("roles") or ())),
                        metadata=dict(item.get("metadata") or {}),
                    ),
                    api_key_hash=item.get("api_key_hash"),
                )
            except ValueError:
                # Duplicate or corrupt row — skip it, keep the rest.
                continue

    def _save(self) -> None:
        with self._lock:
            hash_by_actor: dict[str, str] = {}
            for stored_hash, identity in self._by_hash.items():
                hash_by_actor.setdefault(identity.actor_id, stored_hash)
            rows = [
                {
                    "actor_id": actor_id,
                    "roles": list(identity.roles),
                    "metadata": identity.metadata,
                    "api_key_hash": hash_by_actor.get(actor_id),
                }
                for actor_id, identity in self._by_actor.items()
            ]
        payload = {"version": self._VERSION, "identities": rows}
        if self._persist_blocked:
            self._log.warning(
                "identity store %s left untouched (unreadable at startup)", self._path
            )
            return
        from runtime.platform.io.atomic import atomic_write_json

        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            # Rotates the previous file to ``.bak`` (the load fallback); 0600
            # because the rows hold API-key hashes.
            atomic_write_json(self._path, payload, mode=0o600)
        except OSError as exc:
            # Persisting is an optimization for token continuity; failing to
            # write must never take down the auth path itself.
            self._log.warning("identity store save to %s failed: %s", self._path, exc)

    # ── mutators (mirror to disk) ──────────────────────────────

    def add(
        self,
        identity: Identity,
        *,
        api_key_hash: str | None = None,
        api_key_plaintext: str | None = None,
    ) -> None:
        with self._lock:
            super().add(
                identity,
                api_key_hash=api_key_hash,
                api_key_plaintext=api_key_plaintext,
            )
            self._save()

    def remove(self, actor_id: str) -> bool:
        with self._lock:
            removed = super().remove(actor_id)
            if removed:
                self._save()
            return removed

    def set_roles(self, actor_id: str, roles: tuple[str, ...]) -> bool:
        with self._lock:
            updated = super().set_roles(actor_id, roles)
            if updated:
                self._save()
            return updated

    def merge_metadata(self, actor_id: str, updates: Mapping[str, Any]) -> bool:
        with self._lock:
            updated = super().merge_metadata(actor_id, updates)
            if updated:
                self._save()
            return updated


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


# Audit H2: API keys are hashed with PBKDF2-HMAC-SHA256 and a per-key random
# salt so a leaked database cannot be brute-forced with rainbow tables / GPU
# batches. Format: ``pbkdf2_sha256$<iterations>$<salt_hex>$<digest_hex>``.
# The legacy deterministic ``sha256:<hex>`` format is still accepted on verify
# so pre-existing ``api_key_hash`` configs keep working.
_PBKDF2_ITERATIONS = 200_000
_PBKDF2_SALT_BYTES = 16


def hash_api_key(plaintext: str) -> str:
    if not plaintext:
        raise ValueError("cannot hash empty key")
    salt = os.urandom(_PBKDF2_SALT_BYTES)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        plaintext.encode("utf-8"),
        salt,
        _PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${_PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def _normalize_hash(h: str) -> str:
    h = h.strip()
    if h.startswith("pbkdf2_sha256$"):
        return h
    if h.startswith("sha256:"):
        return h
    if len(h) == 64 and all(c in "0123456789abcdef" for c in h.lower()):
        return f"sha256:{h.lower()}"
    raise ValueError(
        f"unsupported hash format: {h[:20]}... (expect pbkdf2_sha256$... or sha256:<hex>)"
    )


def _verify_plaintext_against_hash(plaintext: str, stored_hash: str) -> bool:
    """Constant-time-ish verify of ``plaintext`` against a stored hash spec."""
    if stored_hash.startswith("pbkdf2_sha256$"):
        try:
            _prefix, iters_s, salt_hex, digest_hex = stored_hash.split("$")
            iterations = int(iters_s)
            salt = bytes.fromhex(salt_hex)
            expected = bytes.fromhex(digest_hex)
            actual = hashlib.pbkdf2_hmac("sha256", plaintext.encode("utf-8"), salt, iterations)
            return hmac.compare_digest(actual, expected)
        except (ValueError, TypeError):
            return False
    if stored_hash.startswith("sha256:"):
        digest = hashlib.sha256(plaintext.encode("utf-8")).hexdigest()
        return hmac.compare_digest(stored_hash[len("sha256:") :].lower(), digest)
    return False


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


class JWTError(Exception):
    pass


def _b64url_decode(s: str) -> bytes:
    s_bytes = s.encode("ascii")
    padding = b"=" * (-len(s_bytes) % 4)
    return base64.urlsafe_b64decode(s_bytes + padding)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def encode_jwt_hs256(
    claims: dict[str, Any],
    *,
    secret: str,
    header_extra: dict[str, Any] | None = None,
) -> str:
    if not secret:
        raise ValueError("secret must be non-empty")
    # Separate logins must remain distinct even within the same second, so
    # revoking one session never revokes a freshly issued replacement.
    claims = {"jti": uuid.uuid4().hex, **claims}
    header = {"alg": "HS256", "typ": "JWT", **(header_extra or {})}
    header_b = _b64url_encode(
        json.dumps(header, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    claims_b = _b64url_encode(
        json.dumps(claims, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    signing_input = f"{header_b}.{claims_b}".encode("ascii")
    sig = hmac.new(
        secret.encode("utf-8"),
        signing_input,
        hashlib.sha256,
    ).digest()
    return f"{header_b}.{claims_b}.{_b64url_encode(sig)}"


def verify_jwt_hs256(
    token: str,
    *,
    secret: str,
    leeway_seconds: int = 0,
    required_issuer: str | None = None,
    required_audience: str | None = None,
    now: int | None = None,
) -> dict[str, Any]:
    if not isinstance(token, str) or not secret:
        raise JWTError("invalid inputs")

    parts = token.split(".")
    if len(parts) != 3:
        raise JWTError(f"malformed token (got {len(parts)} parts, expected 3)")
    header_b, claims_b, sig_b = parts

    try:
        header_raw = _b64url_decode(header_b)
        claims_raw = _b64url_decode(claims_b)
        sig = _b64url_decode(sig_b)
    except (ValueError, binascii.Error) as e:
        raise JWTError(f"base64 decode failed: {e}") from e

    try:
        header = json.loads(header_raw)
        claims = json.loads(claims_raw)
    except (json.JSONDecodeError, UnicodeDecodeError) as e:
        raise JWTError(f"json decode failed: {e}") from e

    if not isinstance(header, dict) or not isinstance(claims, dict):
        raise JWTError("header/claims must be JSON objects")

    alg = header.get("alg")
    if alg != "HS256":
        raise JWTError(f"unsupported alg: {alg!r} (only HS256 allowed)")

    signing_input = f"{header_b}.{claims_b}".encode("ascii")
    expected = hmac.new(
        secret.encode("utf-8"),
        signing_input,
        hashlib.sha256,
    ).digest()
    if not hmac.compare_digest(expected, sig):
        raise JWTError("signature mismatch")

    exp = claims.get("exp")
    if not isinstance(exp, (int, float)):
        raise JWTError("missing or invalid 'exp' claim")
    current = now if now is not None else int(time.time())
    if current > exp + leeway_seconds:
        raise JWTError(f"token expired (exp={int(exp)}, now={current}, leeway={leeway_seconds})")

    nbf = claims.get("nbf")
    if isinstance(nbf, (int, float)) and current + leeway_seconds < nbf:
        raise JWTError(f"token not yet valid (nbf={int(nbf)}, now={current})")

    if required_issuer is not None and claims.get("iss") != required_issuer:
        raise JWTError(f"issuer mismatch (got {claims.get('iss')!r}, expected {required_issuer!r})")

    if required_audience is not None:
        aud = claims.get("aud")
        aud_list = aud if isinstance(aud, list) else ([aud] if aud else [])
        if required_audience not in aud_list:
            raise JWTError(f"audience mismatch (got {aud!r}, expected {required_audience!r})")

    return claims
