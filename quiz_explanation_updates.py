"""Apply editorial updates inside the normal authenticated Pages build."""
from __future__ import annotations

import gzip
import hashlib
import json
import re
import secrets

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from pages_crypto import PackageError

BANK_NAME = "quiz-bank.bin"


def apply_explanation_updates(bank_package: dict, updates: list[dict]) -> None:
    banks = bank_package["banks"]
    positions = {}
    for bank_name in {row["bank"] for row in updates}:
        bank = banks[bank_name]
        if "sections" not in bank:
            continue
        index = {}
        for section in bank["sections"]:
            for question in section["questions"]:
                index.setdefault(question["id"], []).append(question)
        positions[bank_name] = index

    validated = []
    for row in updates:
        bank_name, question_id, field = (row[k] for k in ("bank", "id", "field"))
        bank = banks[bank_name]
        if field == "explanation" and "variants" in bank:
            targets, key = [bank["variants"][question_id]], field
        elif re.fullmatch(r"items\.[0-9a-f]{8}", field):
            targets, key = [bank["items"].setdefault(question_id, {})], field.split(".")[1]
        elif field in {"explanation", "answerNote.summary"}:
            targets, key = positions[bank_name][question_id], field
            if field == "answerNote.summary":
                targets, key = [question["answerNote"] for question in targets], "summary"
        else:
            raise PackageError("Unsupported quiz explanation update field.")
        before, after = row["before_sha256"], row["text"]
        if not isinstance(after, str) or not after.strip() or not targets:
            raise PackageError("Invalid quiz explanation update.")
        for target in targets:
            existing = target.get(key)
            existing_digest = hashlib.sha256(existing.encode()).hexdigest() if existing is not None else None
            if existing != after and existing_digest != before:
                raise PackageError(f"Quiz explanation update no longer matches {bank_name}/{question_id}/{field}.")
            validated.append((target, key, after))

    for target, key, after in validated:
        target[key] = after


def patch_encrypted_bank(ciphertext: bytes, key: bytes, specification: bytes) -> bytes:
    aead = AESGCM(key)
    aad = BANK_NAME.encode()
    try:
        bank = json.loads(gzip.decompress(aead.decrypt(ciphertext[:12], ciphertext[12:], aad)))
        apply_explanation_updates(bank, json.loads(specification))
        packed = gzip.compress(json.dumps(bank, ensure_ascii=False, allow_nan=False,
                                          separators=(",", ":")).encode(), compresslevel=6, mtime=0)
        nonce = secrets.token_bytes(12)
        result = nonce + aead.encrypt(nonce, packed, aad)
        if len(result) > 32 * 1024 * 1024:
            raise PackageError("Updated quiz bank exceeds browser size limit.")
        return result
    except PackageError:
        raise
    except (KeyError, ValueError, TypeError) as exc:
        if isinstance(exc, KeyError) and exc.args and isinstance(exc.args[0], str):
            raise PackageError(f"Quiz explanation update target missing: {exc.args[0]}.") from None
        raise PackageError("Quiz explanation updates could not be applied.") from None
