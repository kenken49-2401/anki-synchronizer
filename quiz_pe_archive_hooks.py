"""Fail-closed source anchors for the protected, per-device archive projection."""
import re
from quiz_english_restore import _string

V = r"[$a-zA-Z_][$a-zA-Z_0-9]*"
SEP = r"\s*[,;]\s*"
LIT = _string

def only(pattern, text, label):
    matches = list(re.finditer(pattern, text))
    if len(matches) != 1:
        raise ValueError(f"Politics archive hook mismatch ({label}): {len(matches)}")
    return matches[0]

def patch_pe_archive(source):
    # Anchor to the two subject maps, after public principles are rehomed.
    b = only(rf"(?P<p>{V})\.set\(\s*{LIT('public-studies')}\s*,\s*(?P<r>{V})\.originals\s*\){SEP}"
        rf"(?P<t>{V})\.set\(\s*{LIT('public-studies')}\s*,\s*\[\s*\.\.\.\(?\s*(?P=t)\.get\(\s*{LIT('public-studies')}\s*\)\s*\?\?\s*\[\]\s*\)?\s*,\s*\.\.\.(?P=r)\.themes\s*\]\s*\){SEP}"
        rf"{V}\s*=\s*(?P=r)\.referenceById{SEP}(?P<s>{V})\s*=\s*(?P=p)\.get\(\s*(?P<subject>{V})\s*\)", source, "subject maps")
    a = only(rf"(?P<a>{V})\.set\(\s*{V}\.id\s*,\s*(?P<rows>{V})\s*\)\s*;\s*"
        rf"for\s*\(\s*(?:const|let|var)\s+(?P<row>{V})\s+of\s+(?P=rows)\s*\)\s*\{{?\s*"
        rf"for\s*\(\s*(?:const|let|var)\s+(?P<q>{V})\s+of\s+(?P=row)\.questions\s*\)\s*\{{?\s*(?P<ids>{V})\.add\(\s*(?P=q)\.id\s*\)", source, "archive maps")
    # Locate navigation in the final initialization sequence, not an arbitrary
    # showStats or route call which could interrupt an active quiz.
    nav = only(rf"window\.addEventListener\(\s*{LIT('pagehide')}\s*,\s*{V}\s*\){SEP}"
        rf"(?:if\s*\(\s*!\s*(?P<is1>{V})\(location\.hash\)\s*\)\s*(?P<r1>{V})\(\s*(?:false|!1)\s*\)|"
        rf"(?P<is2>{V})\(location\.hash\)\s*\|\|\s*(?P<r2>{V})\(\s*(?:false|!1)\s*\)|!\s*(?P<is3>{V})\(location\.hash\)\s*&&\s*(?P<r3>{V})\(\s*(?:false|!1)\s*\))", source, "safe navigation")
    route = nav['r1'] or nav['r2'] or nav['r3']
    is_anki = nav['is1'] or nav['is2'] or nav['is3']
    callback = f"()=>{{{b['s']}={b['p']}.get({b['subject']})??[];if(location.hash!=='#quiz'&&!location.hash.startsWith('#round/')&&!{is_anki}(location.hash)){route}(false)}}"
    binding = f",globalThis.quizPeArchive.bind({b['p']},{b['t']},{a['a']},{a['ids']},{callback})"
    edits = [(b.end(),b.end(),binding)]

    # The verified received snapshot is assigned immediately before the last
    # pull timestamp; the success status is emitted only after the sync loop.
    remote = only(rf"(?P<remote>{V})\s*=\s*(?P<received>{V}){SEP}{V}\s*=\s*Date\.now\(\s*\){SEP}{V}\(\s*(?P=received)\s*\)", source, "verified snapshot")
    success = only(rf"(?P<status>{V})\(\s*{LIT('GitHubに同期しました。')}\s*\)", source, "success")
    failure = only(rf"{re.escape(success['status'])}\(\s*{V}\.message\s*\+\s*{LIT(' この端末の成績は保存済みです。')}\s*\)", source, "failure")
    edits.extend([(success.end(),success.end(),f",globalThis.quizPeArchive.sync({remote['remote']})"),
                  (failure.end(),failure.end(),",globalThis.quizPeArchive.sync(null)")])
    # Both manual disconnect and another tab revoking the connection emit this
    # message. A failed connect also runs the failure hook before clearing the token.
    disconnects = list(re.finditer(rf"{re.escape(success['status'])}\(\s*{LIT('このブラウザーのGitHub接続を解除しました。')}\s*\)",source))
    if len(disconnects) != 2:
        raise ValueError(f"Politics archive hook mismatch (disconnect): {len(disconnects)}")
    edits.extend((m.end(),m.end(),",globalThis.quizPeArchive.sync(null)") for m in disconnects)
    for start,end,text in sorted(edits,reverse=True):
        source=source[:start]+text+source[end:]
    return source
