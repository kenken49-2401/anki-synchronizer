"""Restore the English class collection in the authenticated quiz's archive filter only."""
import re

def _literal(value):
    # esbuild may spell Japanese as UTF-16 escapes. Preserve every original
    # source byte except the comma and target string.
    return ''.join('(?:'+re.escape(c)+'|'+re.escape('\\u')+''.join(('['+x+x.upper()+']' if x in 'abcdef' else x) for x in f'{ord(c):04x}')+')' if ord(c)>127 else re.escape(c) for c in value)

def _string(value):
    return '(?:'+ '|'.join(re.escape(q)+_literal(value)+re.escape(q) for q in ('"', "'"))+')'

_OLD=_string('鉄壁 確認テスト')
_TARGET=_string('英語授業演習')
_KEY=r'''(?:english|'english'|"english")\s*:\s*new\s+Set\s*\(\s*\[\s*'''
_CLOSE=r'''\s*\]\s*\)'''
_PRE=re.compile('('+_KEY+_OLD+r')\s*,\s*'+_TARGET+'(?='+_CLOSE+')')
_POST=re.compile(_KEY+_OLD+_CLOSE)

def restore(source: str)->str:
    pre,post=len(_PRE.findall(source)),len(_POST.findall(source))
    if pre==0 and post==1:
        return source
    if (pre,post)!=(1,0):
        raise ValueError(f'English archive allowlist mismatch: archived={pre}, active={post}')
    result=_PRE.sub(r'\1',source,count=1)
    if len(_POST.findall(result))!=1:
        raise ValueError('English archive verification failed')
    return result


_PUBLIC_ARCHIVE = _string("センター現代社会（年度別・保管）")
_PUBLIC_POST = re.compile(r"""(?:'public-studies'|"public-studies")\s*:\s*new\s+Set\s*\(\s*\[\s*"""+_PUBLIC_ARCHIVE+_CLOSE)

def archive_public(source: str) -> str:
    """Keep legacy annual Center sets out of normal practice without removing IDs."""
    if len(_PUBLIC_POST.findall(source)) == 1:
        return source
    if len(_POST.findall(source)) != 1 or len(_PUBLIC_POST.findall(source)) != 0:
        raise ValueError("Public archive allowlist mismatch")
    result = _POST.sub(lambda m: m[0]+', "public-studies":new Set(["センター現代社会（年度別・保管）"])', source, count=1)
    if len(_PUBLIC_POST.findall(result)) != 1:
        raise ValueError("Public archive validation failed")
    return result


_TRANSLATION_ARCHIVE = _string("テストゼミ・総合演習（アーカイブ）")
_TRANSLATION_POST = re.compile(_KEY+_OLD+r"\s*,\s*"+_TRANSLATION_ARCHIVE+_CLOSE)

def archive_english_translation(source: str) -> str:
    """Add the translation-only collection to the English archive filter."""
    if len(_TRANSLATION_POST.findall(source)) == 1:
        return source
    if len(_POST.findall(source)) != 1:
        raise ValueError("English translation archive allowlist mismatch")
    target = re.compile("("+_KEY+_OLD+r")(?="+_CLOSE+")")
    result = target.sub(r'\1, "テストゼミ・総合演習（アーカイブ）"', source, count=1)
    if len(_TRANSLATION_POST.findall(result)) != 1:
        raise ValueError("English translation archive validation failed")
    return result
