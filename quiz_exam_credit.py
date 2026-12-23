"""Show an authenticated paper-exam pass in practice views, not as a quiz attempt log."""
import re

_IDENT = r"[$a-zA-Z_][$a-zA-Z_0-9]*"
_COUNT = re.compile(
    rf"(?P<start>function\s+{_IDENT}\(\s*(?P<q>{_IDENT})\s*\)\s*\{{\s*)"
    rf"return\s+(?P<read>{_IDENT}\(\s*(?P=q)\s*,\s*{_IDENT}\s*\)\s*\?\?\s*"
    r"\{\s*attempts\s*:\s*0\s*,\s*correct\s*:\s*0\s*,\s*lastCorrect\s*:\s*null\s*\})\s*;?\s*\}"
)


def patch_exam_credit(source):
    """Patch only the read-model function; neither record(), sync nor daily data is changed."""
    def insert(m):
        return m["start"] + "return globalThis.quizExamCredit.count(" + m["q"] + "," + m["read"] + ");}"
    code, n = _COUNT.subn(insert, source)
    if n != 1:
        raise ValueError(f"Personal exam credit display hook mismatch: {n}")
    return code
