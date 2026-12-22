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
