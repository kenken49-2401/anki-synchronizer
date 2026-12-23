"""Isolate attempts on corrected English originals without rewriting old records."""
import re
V = r"[$a-zA-Z_][$a-zA-Z_0-9]*"
def unique(pattern, source, name):
    found=list(re.finditer(pattern,source))
    if len(found)!=1:
        raise ValueError(f"English original history hook mismatch ({name}): {len(found)}")
    return found[0]

def patch_english_history(source):
    # Run after patch_exam_credit. The outer UI-only paper pass remains tied to
    # the unchanged source ID, while ordinary attempts read the revision key.
    count=unique(rf"globalThis\.quizExamCredit\.count\(\s*(?P<q>{V})\s*,\s*{V}\(\s*(?P<arg>(?P=q))\s*,\s*{V}\s*\)",source,"read")
    q=count['q']
    read=f"({q}.originalHistoryKey?{{...{q},id:{q}.originalHistoryKey,historyAliases:void 0,comboSourceIds:void 0,splitParentId:void 0}}:{q})"
    edits=[(count.start('arg'),count.end('arg'),read)]

    # Locate the baseline call via the following Date() and days record. The
    # writer must change BOTH the baseline and the destination to avoid mixing.
    record=unique(rf"(?P<prev>{V})\s*=\s*{V}\(\s*(?P<local>{V})\s*,\s*{V}\s*,\s*{V}\s*,\s*(?P<id>(?P<question>{V})\.id)\s*\)\s*[,;]\s*(?:(?:const|let|var)\s+)?{V}\s*=\s*new\s+Date(?:\(\s*\))?\s*[,;]",source,"record baseline")
    local=re.escape(record['local']);q=re.escape(record['question']);prev=re.escape(record['prev'])
    dest=unique(rf"{local}\[\s*(?P<id>{q}\.id)\s*\]\s*=\s*\{{\s*\.\.\.{prev}\s*,\s*(?:days\s*:\s*{V}|days)\s*,\s*attempts\s*:",source,"record destination")
    idexpr=f"({record['question']}.originalHistoryKey??{record['question']}.id)"
    edits.extend((m.start('id'),m.end('id'),idexpr) for m in (record,dest))

    review=unique(rf"(?P<local>{V})\[\s*(?P<q>{V})\.id\s*\]\?\.attempts\s*\?\s*(?P=q)\.id\s*:\s*\(?\s*(?P=q)\.historyAliases\s*\?\?\s*\[\]\s*\)?\.find\(\s*\(?(?P<alias>{V})\)?\s*=>\s*(?P=local)\[\s*(?P=alias)\s*\]\?\.attempts\s*\)\s*\?\?\s*(?P=q)\.id",source,"review")
    edits.append((review.start(),review.end(),f"({review['q']}.originalHistoryKey??({review[0]}))"))

    # Personal edits of the older prompt stay stored, but cannot override an
    # official corrected answer or be deleted by resetting the revised card.
    override=unique(rf"Object\.hasOwn\(\s*(?P<saved>{V})\s*,\s*(?P<id1>(?P<q>{V})\.id)\s*\)\s*\?\s*(?P=saved)\[\s*(?P<id2>(?P=q)\.id)\s*\]\s*:\s*null",source,"answer override read")
    override_key=f"({override['q']}.originalHistoryKey??{override['q']}.id)"
    edits.extend((override.start(g),override.end(g),override_key) for g in ('id1','id2'))
    save=unique(rf"Object\.defineProperty\(\s*(?P<saved>{V})\s*,\s*(?P<id>(?P<q>{V})\.id)\s*,\s*\{{\s*value(?:\s*:\s*{V})?\s*,\s*enumerable\s*:\s*(?:true|!0)\s*,\s*configurable\s*:\s*(?:true|!0)\s*\}}\s*\)",source,"answer override write")
    saved=re.escape(save['saved']);oq=re.escape(save['q'])
    reset=unique(rf"delete\s+{saved}\[\s*(?P<id>{oq}\.id)\s*\]",source,"answer override reset")
    save_key=f"({save['q']}.originalHistoryKey??{save['q']}.id)"
    edits.extend((m.start('id'),m.end('id'),save_key) for m in (save,reset))

    # Overall daily counts already include every stored key. Add the new
    # history keys to subject-specific daily queries, keeping old IDs as well.
    daily=unique(rf"\.flatMap\(\s*\(?(?P<q>{V})\)?\s*=>\s*\[\s*(?P<id>(?P=q)\.id)\s*,\s*\.\.\.\(?\s*(?P=q)\.historyAliases\s*\?\?\s*\[\]",source,"daily scope")
    edits.append((daily.end('id'),daily.end('id'),f",({daily['q']}.originalHistoryKey??{daily['q']}.id)"))
    for start,end,replacement in sorted(edits,reverse=True):
        source=source[:start]+replacement+source[end:]
    return source
