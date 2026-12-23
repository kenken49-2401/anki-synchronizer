"""Regression fixtures for minified and readable protected program anchors."""
import re
import subprocess
import pytest
from quiz_pe_archive_hooks import patch_pe_archive

READABLE = """
function init() {
  for (const bank of banks) {
    const archivedSections = [];
    if (archivedSections.length) {
      archivedSectionsBySubject.set(bank.id, archivedSections);
      for (const section of archivedSections) for (const q of section.questions) archivedQuestionIds.add(q.id);
    }
  }
  sectionsBySubject.set('public-studies',reference.originals);
  themeSectionsBySubject.set('public-studies',[...(themeSectionsBySubject.get('public-studies')??[]),...reference.themes]);
  publicWorkbookRefIds=reference.referenceById;
  sections = sectionsBySubject.get(activeSubject);
  window.addEventListener('pagehide',saveSeikei);
  if (!isAnkiPage(location.hash)) route(false);
}
function sync() {
  try {
    remoteHistory = received;
    lastPulledAt = Date.now();
    cacheHistory(received);
    showSyncStatus('GitHubに同期しました。');
    return true;
  } catch (error) {
    showSyncStatus(error.message + ' この端末の成績は保存済みです。');
    return false;
  }
}
function disconnect() {showSyncStatus('このブラウザーのGitHub接続を解除しました。');}
function revoked() {showSyncStatus('このブラウザーのGitHub接続を解除しました。');}
"""
MINIFIED = '''
function i(){for(let e of b){let a=[];if(a.length){A.set(e.id,a);for(let s of a)for(let q of s.questions)I.add(q.id)}}P.set("public-studies",r.originals),T.set("public-studies",[...T.get("public-studies")??[],...r.themes]),W=r.referenceById,S=P.get(B);window.addEventListener("pagehide",M),N(location.hash)||R(!1)}
function sync(){try{H=v,U=Date.now(),K(v),G("GitHubに同期しました。");return!0}catch(e){return G(e.message+" この端末の成績は保存済みです。"),!1}}
function D(){G("このブラウザーのGitHub接続を解除しました。")}function V(){G("このブラウザーのGitHub接続を解除しました。")}
'''.replace('...T.get("public-studies")??[]','...(T.get("public-studies")??[])')

@pytest.mark.parametrize("source",[READABLE,MINIFIED,MINIFIED.replace('...(T.get("public-studies")??[])','...T.get("public-studies")??[]'),re.sub(r'[^\x00-\x7f]',lambda m:f"\\u{ord(m[0]):04X}",MINIFIED)])
def test_source_patch(source):
    result=patch_pe_archive(source)
    assert result.count('globalThis.quizPeArchive.bind(')==1
    assert result.count('globalThis.quizPeArchive.sync(null)')==3
    assert len(re.findall(r'globalThis\.quizPeArchive\.sync\((?!null)',result))==1
    assert "location.hash!=='#quiz'" in result
    assert "!location.hash.startsWith('#round/')" in result
    subprocess.run(['node','--check','--input-type=module'],input=result,text=True,check=True)

def test_missing_anchor_fails_closed():
    with pytest.raises(ValueError,match='verified snapshot'):
        patch_pe_archive(READABLE.replace('cacheHistory(received)','cacheHistory(other)'))
