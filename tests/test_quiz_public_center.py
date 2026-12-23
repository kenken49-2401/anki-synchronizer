from copy import deepcopy

import pytest

from pages_crypto import PackageError
from quiz_explanation_updates import append_public_center_questions


def test_public_center_supplement_preserves_history_records_and_refuses_conflicts():
    sid = "s-center-public-2019-main"
    bid = "gendai-2019-main"
    old = {"id": sid+"-q2", "number": 2, "extra": "existing"}
    bank = {"banks": {"public-studies.json": {"booklets": {bid: {"pages": 32}}, "sections": [
        {"id": sid, "questions": [old]}]}, "chemistry.json": {"original": True}}, "media": {"old": "ok"}}
    q = {"id": sid+"-q1", "number": 1, "kind": "booklet-mark", "choices": list("①②③④⑤⑥⑦⑧⑨"),
         "booklet": {"id": bid, "page": 2, "intro": 1}, "answer": 1}
    rows = [{"id": sid, "questions": [q]}]
    append_public_center_questions(bank, rows)
    append_public_center_questions(bank, rows)
    items = bank["banks"]["public-studies.json"]["sections"][0]["questions"]
    assert items == [q, old] and items[1] is old
    assert bank["banks"]["chemistry.json"] == {"original": True}
    assert bank["media"] == {"old": "ok"}
    conflict = deepcopy(rows)
    conflict[0]["questions"][0]["answer"] = 0
    with pytest.raises(PackageError, match="Conflicting"):
        append_public_center_questions(bank, conflict)
