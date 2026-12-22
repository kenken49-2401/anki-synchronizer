"""Apply narrow UI hooks to the authenticated quiz program at publication.
Never writes clear program/bank/keys. Reject an unknown program (keep the previous site).
"""
import gzip
import hashlib
import os
import re
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pages_crypto import PackageError

HOOK_VERSION = 'quiz-comments-1'
# Identifiers are intentionally matched rather than using question prose or positions.
RULES = (
    ('practice', r'questionHeader\.append\(context\)\s*;', r'\g<0>questionHeader.append(globalThis.quizQuestionComments.control(original.id,requestSync));'),
    ('diagram', r'rows\.append\(label\)\s*;', r'\g<0>rows.append(globalThis.quizQuestionComments.control(item.id,requestSync,item.number));'),
    ('archive', r'review\.append\(savedPrompt\)\s*;', r'\g<0>review.append(globalThis.quizQuestionComments.control(q.id,requestSync));'),
    ('sync', r'if\s*\(\s*JSON\.stringify\(snapshot\.devices\[id\]\s*\?\?\s*\{\}\)\s*===\s*JSON\.stringify\(mine\)\s*\)', r'if (!globalThis.quizQuestionComments.mergeSnapshot(snapshot) && JSON.stringify(snapshot.devices[id] ?? {}) === JSON.stringify(mine))'),
)
def patch_program(source):
    for label,pattern,replacement in RULES:
        source,n=re.subn(pattern,replacement,source)
        if n != 1:
            raise PackageError('Quiz comment hooks did not match: ' + ','.join(
                f'{key}={len(re.findall(rule, source))}' for key,rule,_ in RULES))
    return source

def encrypted_program(base,key):
    aad=b'quiz-code.bin'
    aes=AESGCM(key)
    source=gzip.decompress(aes.decrypt(base[:12],base[12:],aad)).decode()
    updated=patch_program(source)
    iv=os.urandom(12)
    packed=gzip.compress(updated.encode(),compresslevel=6,mtime=0)
    return iv+aes.encrypt(iv,packed,aad), hashlib.sha256(updated.encode()).hexdigest()
