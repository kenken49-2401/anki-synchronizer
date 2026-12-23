"""Append only photograph-checked English test-zemi originals in the private build."""
import hashlib
import json
import re

from pages_crypto import PackageError


def add_originals_to_specification(specification: bytes, rows: list) -> bytes:
    updates = json.loads(specification)
    seen = set()
    for row in rows:
        qid = row.get("id")
        related = "\n\n【関連する元設問（出題内容は異なる）｜"
        original = "\n\n【原題｜"
        text = row.get("text")
        marker = related if isinstance(text, str) and related in text else original
        if (not isinstance(qid, str) or not re.fullmatch(r"tw26-\d+-\d+[ab]-[a-z0-9-]+", qid)
                or qid in seen or not re.fullmatch(r"[a-f0-9]{64}", row.get("before_sha256", ""))
                or not isinstance(row.get("text"), str)
                or text.count(original) + text.count(related) != 1
                or marker == related and "このカードとの違い：" not in text.partition(marker)[2]
                or not row["text"].partition(marker)[2].partition("】\n")[2].strip()
                or hashlib.sha256(row["text"].partition(marker)[0].encode()).hexdigest() != row["before_sha256"]):
            raise PackageError("Invalid English test-zemi source note.")
        seen.add(qid)
        updates.append({"bank": "english-tw26-exercises.json", "id": qid, "field": "explanation",
                        "before_sha256": row["before_sha256"], "text": row["text"]})
    return json.dumps(updates, ensure_ascii=False, separators=(",", ":")).encode()
