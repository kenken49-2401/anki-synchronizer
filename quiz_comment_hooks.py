"""Apply narrow UI hooks to the authenticated quiz program at publication.
Never writes clear program/bank/keys. Reject an unknown program (keep the previous site).
"""
import gzip
import hashlib
import os
import re
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pages_crypto import PackageError
from quiz_english_restore import restore, archive_public, archive_english_translation
from quiz_exam_credit import patch_exam_credit
from quiz_english_history import patch_english_history
from quiz_pe_archive_hooks import patch_pe_archive

HOOK_VERSION = 'quiz-comments-1'
# Identifiers are intentionally matched rather than using question prose or positions.
RULES = (
    ('practice', r'questionHeader\.append\(context\)\s*;', r'\g<0>questionHeader.append(globalThis.quizQuestionComments.control(original.id,requestSync));'),
    ('diagram', r'rows\.append\(label\)\s*;', r'\g<0>rows.append(globalThis.quizQuestionComments.control(item.id,requestSync,item.number));'),
    ('archive', r'review\.append\(savedPrompt\)\s*;', r'\g<0>review.append(globalThis.quizQuestionComments.control(q.id,requestSync));'),
    ('sync', r'if\s*\(\s*JSON\.stringify\(snapshot\.devices\[id\]\s*\?\?\s*\{\}\)\s*===\s*JSON\.stringify\(mine\)\s*\)', r'if (!globalThis.quizQuestionComments.mergeSnapshot(snapshot) && JSON.stringify(snapshot.devices[id] ?? {}) === JSON.stringify(mine))'),
)
IDENT = r'[$a-zA-Z_][$a-zA-Z_0-9]*'

def patch_program(source):
    text=source
    for label,pattern,replacement in RULES:
        text,n=re.subn(pattern,replacement,text)
        if n!=1: break
    else: return text
    # Minified JS keeps property names and data attributes. Identify the
    # enclosing sync function and stable per-question ID from those anchors.
    marks=('practice','diagram','archive','sync')
    v=IDENT
    pats=(
        rf'(?P<q>{v})\.structure\s*&&\s*(?P<c>{v})\.classList\.add\(["\']structure-card["\']\)',
        rf'(?P<f>{v})\.setAttribute\(["\']aria-label["\'],\s*["\'](?:問題 |\\u554[fF]\\u984[cC] )["\']\s*\+\s*(?P<q>{v})\.number\s*\+\s*["\'](?: の解答| \\u306[eE]\\u89[eE]3\\u7[bB]54)["\']\)',
        rf'(?P<q>{v})\.kanbunNotation\s*&&\s*{v}\((?P<h>{v}),\s*(?P=q)\)\s*[,;]\s*(?P<c>{v})\.append\((?P=h)\)',
        rf'JSON\.stringify\(\s*(?P<s>{v})\.devices\[(?P<i>{v})\]\s*\?\?\s*\{{\}}\s*\)\s*===\s*JSON\.stringify\((?P<m>{v})\)',
    )
    matches=[list(re.finditer(p,source)) for p in pats]
    # Find the directly enclosing function declaration by its first body text.
    prefix=source.replace('\\u2026','…')
    status=re.search('GitHub(?:と同期中|\\\\u3068\\\\u540[cC]\\\\u671[fF]\\\\u4[eE]2[dD])',prefix)
    fn=None
    if status:
        decl=list(re.finditer(rf'function\s+({v})\s*\(\s*\)\s*\{{',prefix[max(0,status.start()-2200):status.start()]))
        if decl: fn=decl[-1][1]
    if fn and all(len(m)==1 for m in matches):
        def replacement(i,m):
            if i==0:return f'({m["c"]}.append(globalThis.quizQuestionComments.control({m["q"]}.id,{fn})),{m[0]})'
            if i==1:return f'({m[0]},queueMicrotask(()=>{{const l={m["f"]}.closest("label");if(l)l.after(globalThis.quizQuestionComments.control({m["q"]}.id,{fn},{m["q"]}.number))}}))'
            if i==2:return m[0]+f',{m["c"]}.append(globalThis.quizQuestionComments.control({m["q"]}.id,{fn}))'
            return f'(!globalThis.quizQuestionComments.mergeSnapshot({m["s"]})&&{m[0]})'
        text=source
        for i,m in sorted(enumerate([ms[0] for ms in matches]), key=lambda pair:-pair[1].start()):
            text=text[:m.start()]+replacement(i,m)+text[m.end():]
        return text
    # Print only feature-name counts and structural indicators, never program
    # text, learner materials, account configuration, or secrets.
    markers=['structure-card','diagram-rows','qa', 'quiz-card','savedPrompt','kanbunNotation','JSON.stringify','questionHeader','showQuiz','requestSync','GitHub','data:text','atob(','import(','createObjectURL','export ','\\u','const ','function ','base64','questionComments']
    diag=','.join(f'{m}:{source.count(m)}' for m in markers)
    # These are non-sensitive UI/build signatures, never arbitrary source snippets.
    diag+=',archive-q:'+str(bool(re.search(r'\.kanbunNotation\s*&&',source)))
    diag+=',ordinary-if:'+str(bool(re.search(r'if\s*\(\w+\.structure\)',source)))
    diag+=',topbase64:'+str(len(re.findall(r'[A-Za-z0-9+/=]{8192,}',source)))
    diag+=',first:'+('import' if source.lstrip().startswith('import') else 'function' if source.lstrip().startswith('function') else 'const' if source.lstrip().startswith('const') else 'other')
    raise PackageError('Quiz comment hooks unmatched ['+','.join(f'{k}={len(ms)}' for k,ms in zip(marks,matches))+f';sync-fn={bool(fn)};len={len(source)};lines={source.count(chr(10))};maxline={max(map(len,source.splitlines()))};'+diag+']')

def patch_question_clock(source):
    # Both source and minified builds retain these session properties. Read the
    # clock after it charged the previous position, before it arms the next.
    pat = rf'(?P<s>{IDENT})\.solving\s*=\s*(?={IDENT}\s*&&\s*!\s*(?P=s)\.answers\.has\(\s*(?P=s)\.position\s*\))'
    output, n = re.subn(pat, r'(globalThis.quizTickLimit?.(\g<s>),\g<s>).solving=', source)
    if n != 1:
        raise PackageError(f"Question countdown hook: expected one exercise clock, found {n}")
    return output


def patch_catalog(source):
    marker = re.search(r"""["']catalog-progress["']""", source)
    read = re.search(rf"function\s+({IDENT})\s*\([^()]*\)\s*\{{\s*return\s+globalThis\.quizExamCredit\.count", source)
    if not marker or not read:
        raise PackageError("Missing deck progress or question history reader")
    funcs = list(re.finditer(rf"function\s+{IDENT}\s*\(\s*({IDENT})\s*,\s*({IDENT})\s*\)\s*\{{", source[:marker.start()]))
    if not funcs or "new Map" not in source[funcs[-1].end():marker.start()] or marker.start()-funcs[-1].end()>650:
        raise PackageError("Unknown deck progress function")
    fn = funcs[-1]
    return source[:fn.end()] + f"return globalThis.quizQuestionCatalog({fn[1]},{fn[2]},{read[1]});" + source[fn.end():]


def encrypted_program(base,key):
    aad=b'quiz-code.bin'
    aes=AESGCM(key)
    source=gzip.decompress(aes.decrypt(base[:12],base[12:],aad)).decode()
    try:
        restored=patch_english_history(patch_exam_credit(archive_english_translation(archive_public(restore(source)))))
    except ValueError as exc:
        raise PackageError(str(exc)) from None
    from quiz_word_order import patch_order_ui
    updated=patch_catalog(patch_question_clock(patch_program(restored)))
    try:
        updated=patch_order_ui(updated)
        from quiz_chem_difficulty import patch_chemistry_ui
        updated=patch_chemistry_ui(updated)
    except ValueError as exc:
        raise PackageError(str(exc)) from None
    # A new archive anchor mismatch must never roll back existing quiz fixes.
    try:
        updated=patch_pe_archive(updated)
    except ValueError as exc:
        print("::warning::" + str(exc) + "; all politics questions retained.")
    # Refuse syntax-invalid rewritten JavaScript before encrypting or publishing.
    # The only subprocess receives program text on stdin, never keys or environment;
    # syntax error output may contain a line of source, so discard both streams.
    import shutil, subprocess
    node=shutil.which("node")
    if not node: raise PackageError("Node.js is required to validate the protected quiz")
    check=subprocess.run([node,"--check","--input-type=module"],input=updated.encode(),
                         stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env={},timeout=30)
    if check.returncode:
        raise PackageError("Question comment/English integration: JavaScript syntax check failed")
    print("Protected quiz: English class exercises active; other English archive entry retained.")
    iv=os.urandom(12)
    packed=gzip.compress(updated.encode(),compresslevel=6,mtime=0)
    return iv+aes.encrypt(iv,packed,aad), hashlib.sha256(updated.encode()).hexdigest()

