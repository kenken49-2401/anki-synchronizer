"""Apply editorial updates inside the normal authenticated Pages build."""
from __future__ import annotations

import base64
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


def unseal_chemistry_sections(data: bytes, private_key) -> list:
    return unseal_sections(data, private_key, b"quiz-chemistry-supplement-v1")


def unseal_sections(data: bytes, private_key, purpose: bytes) -> list:
    """Only the authenticated build may read a source supplement."""
    import io
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding

    try:
        if len(data) > 2_000_000:
            raise ValueError
        envelope = json.loads(data)
        wrapped = base64.b64decode(envelope["wrapped"], validate=True)
        key = private_key.decrypt(wrapped, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()),
                                                        algorithm=hashes.SHA256(), label=None))
        blob = base64.b64decode(envelope["ciphertext"], validate=True)
        packed = AESGCM(key).decrypt(blob[:12], blob[12:], purpose)
        with gzip.GzipFile(fileobj=io.BytesIO(packed)) as reader:
            clear = reader.read(4_000_001)
        if len(clear) > 4_000_000:
            raise ValueError
        sections = json.loads(clear)["sections"]
        if not isinstance(sections, list) or not sections:
            raise ValueError
        return sections
    except Exception:
        raise PackageError("Protected question supplement failed validation.") from None


def append_chemistry_sections(bank: dict, sections: list) -> None:
    """Never replace existing IDs or alter answer history."""
    existing = bank["banks"]["chemistry.json"]["sections"]
    by_id = {s["id"]: s for s in existing}
    used = {q["id"] for s in existing for q in s["questions"]}
    for section in sections:
        sid = section["id"]
        if not re.fullmatch(r"s-chem-261223-[a-z0-9-]+", sid):
            raise PackageError("Unexpected chemistry section ID.")
        if sid in by_id:
            if by_id[sid] == section:
                continue
            raise PackageError("Chemistry section ID conflict.")
        for q in section["questions"]:
            if (not q["id"].startswith(sid + "-q") or q["id"] in used
                    or q["kind"] != "true-false" or q["choices"] != ["正しい", "誤り"]
                    or type(q["answer"]) is not int or q["answer"] not in (0, 1)
                    or not q["prompt"].strip() or not q["explanation"].strip()):
                raise PackageError("Invalid chemistry question or duplicate ID.")
            used.add(q["id"])
        existing.append(section)
        by_id[sid] = section


def append_public_center_questions(bank: dict, rows: list) -> None:
    """Fill missing original booklet questions in their own yearly sets only."""
    data = bank["banks"]["public-studies.json"]
    sets = {s["id"]: s for s in data["sections"]}
    existing = {q["id"]: q for s in data["sections"] for q in s["questions"]}
    for row in rows:
        sid = row["id"]
        year = re.fullmatch(r"s-center-public-(20[0-9]{2})-main", sid)
        if not year or sid not in sets:
            raise PackageError("Unknown public Center source set.")
        book = f"gendai-{year[1]}-main"
        for q in row["questions"]:
            number = q["number"]
            ref = q["booklet"]
            if (type(number) is not int or not 1 <= number <= 40
                    or q["id"] != f"{sid}-q{number}" or q["kind"] != "booklet-mark"
                    or ref["id"] != book or not 1 <= ref["page"] <= data["booklets"][book]["pages"]
                    or q["choices"] != list("①②③④⑤⑥⑦⑧⑨")
                    or type(q["answer"]) is not int or not 0 <= q["answer"] < len(q["choices"])):
                raise PackageError("Invalid public Center source question.")
            old = existing.get(q["id"])
            if old is not None:
                if old.get("answer") != q["answer"] or old.get("booklet") != ref:
                    raise PackageError("Conflicting public Center source question.")
                continue
            sets[sid]["questions"].append(q)
            existing[q["id"]] = q
        sets[sid]["questions"].sort(key=lambda q: q["number"])


def reorganize_english_class_decks(bank: dict) -> None:
    """Rename collections while retaining every source question and ID."""
    english = bank["banks"].get("english-tw26-exercises.json")
    if english is not None:
        totals, ids = {}, set()
        for section in english["sections"]:
            sid = section["id"]
            if re.fullmatch(r"s-english-tw26-t\d+-\d+", sid):
                target = "英単語テスト"
            elif re.fullmatch(r"s-english-tw26-\d+-\d+[ab]", sid):
                target = "テストゼミ"
            elif sid == "s-english-tw26-grammar09":
                target = "授業プリント"
            else:
                raise PackageError("Unknown English class section")
            if section.get("collection") not in ("英語授業演習", target):
                raise PackageError("English source collection changed")
            section["collection"] = target
            n,k = totals.get(target,(0,0))
            totals[target] = (n+1,k+len(section["questions"]))
            for q in section["questions"]:
                if q["id"] in ids:
                    raise PackageError("Duplicate English ID")
                ids.add(q["id"])
        if totals != {"英単語テスト":(8,236),"テストゼミ":(14,457),"授業プリント":(1,29)}:
            raise PackageError("English class inventory changed")


def append_public_split_sections(bank: dict, sections: list) -> None:
    """Add independent source-grounded options, leaving original annual IDs intact."""
    existing = bank["banks"]["public-studies.json"]["sections"]
    by_id = {section["id"]: section for section in existing}
    used = {q["id"] for section in existing for q in section["questions"]}
    for section in sections:
        sid = section["id"]
        if not re.fullmatch(r"s-public-split-[1-9][0-9]?", sid):
            raise PackageError("Invalid public split section ID")
        if sid in by_id:
            if by_id[sid] == section:
                continue
            raise PackageError("Public split section conflict")
        if section.get("collection") != "センター試験 現代社会（集中講義・分野別）" or not section.get("questions"):
            raise PackageError("Invalid public split collection")
        for i, q in enumerate(section["questions"], 1):
            sources = q.get("sourceChoices")
            if (not isinstance(sources, list) or not sources
                    or not all(isinstance(source,str) and re.fullmatch(r"20[0-9]{2}-[0-9]{1,2}-[A-Ea-eア-ウ0-9]+",source) for source in sources)
                    or q.get("id") != "s-public-choice-" + sources[0] or q["id"] in used
                    or q.get("number") != i or q.get("kind") != "true-false"
                    or q.get("choices") != ["正しい", "誤り"] or type(q.get("answer")) is not int or q["answer"] not in (0,1)
                    or not q.get("prompt","").strip() or not q.get("explanation","").strip()):
                raise PackageError("Invalid independent public question")
            used.add(q["id"])
        existing.append(section)
        by_id[sid] = section


def patch_encrypted_bank(ciphertext: bytes, key: bytes, specification: bytes,
                         chemistry_sections: list | None = None, public_sections: list | None = None, public_split_sections: list | None = None) -> bytes:
    aead = AESGCM(key)
    aad = BANK_NAME.encode()
    try:
        bank = json.loads(gzip.decompress(aead.decrypt(ciphertext[:12], ciphertext[12:], aad)))
        apply_explanation_updates(bank, json.loads(specification))
        reorganize_english_class_decks(bank)
        if chemistry_sections:
            append_chemistry_sections(bank, chemistry_sections)
        if public_sections:
            append_public_center_questions(bank, public_sections)
        if public_split_sections:
            append_public_split_sections(bank, public_split_sections)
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
