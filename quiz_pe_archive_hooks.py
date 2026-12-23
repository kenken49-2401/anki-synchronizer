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
    # Route through the app's public event, without depending on minifier-specific navigation syntax.
    callback = f"""()=>{{{b['s']}={b['p']}.get({b['subject']})??[];if(location.hash!=='#quiz'&&!location.hash.startsWith('#round/')&&!['#anki','#home-anki','#stats-anki'].includes(location.hash))window.dispatchEvent(new Event('hashchange'))}}"""
    binding = f",globalThis.quizPeArchive.bind({b['p']},{b['t']},{a['a']},{a['ids']},{callback})"
    edits = [(b.end(),b.end(),binding)]

    # The verified received snapshot is assigned immediately before the last
    # pull timestamp; the success status is emitted only after the sync loop.
    remote = re.findall(rf"({V})\s*=\s*({V}){SEP}{V}\s*=\s*Date\.now\(\s*\){SEP}{V}\(\s*\2\s*\)", source)
    # If cache assignment is inlined, the loader captures the same snapshot in
    # the existing mergeSnapshot callback. Do not use the cached disk copy.
    status = only(LIT('GitHubに同期しました。'),source,'verified completion')
    ref = remote[0][0] if len(remote)==1 else ''
    edits.append((status.start(),status.end(),f"(globalThis.quizPeArchive.sync({ref}),{status[0]})"))
    for message in [' この端末の成績は保存済みです。','このブラウザーのGitHub接続を解除しました。']:
        marks=list(re.finditer(LIT(message),source))
        if not marks:raise ValueError('Politics archive hook mismatch (connection state)')
        for m in marks:edits.append((m.start(),m.end(),f"(globalThis.quizPeArchive.sync(null),{m[0]})"))
    for start,end,text in sorted(edits,reverse=True):
        source=source[:start]+text+source[end:]
    return source
