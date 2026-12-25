"""Preserve existing chemistry difficulty and show original test-seminar source labels."""
import json
from pathlib import Path
import re
from pages_crypto import PackageError

ROOT=Path(__file__).resolve().parent
V=r"[$a-zA-Z_][$a-zA-Z_0-9]*"
STAR=r"[\"'](?:★|\\u2605)[\"']"
SOURCE_STARS={('12月③', 1, 'ア'): '★★', ('12月③', 1, 'イ'): '★★', ('12月③', 1, 'ウ'): '★', ('12月③', 1, 'エ'): '★★', ('12月③', 1, 'オ'): '★★', ('12月③', 1, 'カ'): '★', ('12月③', 1, 'キ'): '★★', ('12月③', 1, 'ク(1)'): '★☆', ('12月③', 1, 'ク(2)'): '★★', ('12月③', 1, 'ケ'): '★★', ('12月③', 2, 'ア'): '★☆', ('12月③', 2, 'イ(1)'): '★', ('12月③', 2, 'イ(2)'): '★★', ('12月③', 2, 'イ(3)'): '★★', ('12月③', 2, 'イ(4)'): '★☆', ('12月③', 2, 'イ(5)'): '★★☆', ('12月③', 2, 'ウ'): '★★', ('12月③', 2, 'エ'): '★', ('12月③', 2, 'オ'): '★', ('12月③', 2, 'カ'): '★★', ('12月③', 2, 'キ'): '★★☆', ('12月③', 3, 'ア'): '★☆', ('12月③', 3, 'イ'): '★', ('12月③', 3, 'ウ'): '★★', ('12月③', 3, 'エ'): '★★☆', ('12月③', 3, 'オ'): '★★', ('12月③', 3, 'カ'): '★★☆', ('12月③', 3, 'キ'): '★★☆', ('12月③', 3, 'ク'): '★★', ('12月③', 3, 'ケ'): '★', ('12月③', 3, 'コ'): '★★', ('12月③', 3, 'サ'): '★★', ('12月③', 3, 'シ'): '★★', ('冬期①', 1, 'ア'): '★★', ('冬期①', 1, 'イ'): '★★☆', ('冬期①', 1, 'ウ'): '★★', ('冬期①', 1, 'エ'): '★★', ('冬期①', 1, 'オ'): '★★', ('冬期①', 1, 'カ'): '★★', ('冬期①', 1, 'キ'): '★★☆', ('冬期①', 1, 'ク'): '★★', ('冬期①', 2, 'ア'): '★★', ('冬期①', 2, 'イ'): '★★', ('冬期①', 2, 'ウ'): '★★', ('冬期①', 2, 'エ'): '★', ('冬期①', 2, 'オ'): '★★', ('冬期①', 2, 'カ'): '★☆', ('冬期①', 2, 'キ'): '★☆', ('冬期①', 2, 'ク'): '★★', ('冬期①', 2, 'ケ'): '★★', ('冬期①', 3, 'ア'): '★★', ('冬期①', 3, 'イ'): '★★', ('冬期①', 3, 'ウ'): '★★', ('冬期①', 3, 'エ'): '★★☆', ('冬期①', 3, 'オ'): '★☆', ('冬期①', 3, 'カ'): '★★', ('冬期①', 3, 'キ'): '★★☆', ('冬期①', 3, 'ク'): '★★☆'}
SPACE=r"[\"'](?:　|\\u3000)[\"']"
# Apply only to source-grounded chemistry materials, never to personal records.
def apply_chemistry_metadata(bank, metadata):
    seen=set()
    for name,data in bank.get("banks",{}).items():
        if name not in ("chemistry.json","chem-tw26-review.json"):continue
        for section in data.get("sections",[]):
            for q in section["questions"]:
                ident=q["id"]
                if ident in metadata:
                    entry=metadata[ident]
                    if not isinstance(entry,dict):entry={"difficulty":entry}
                    if "difficulty" in entry and entry["difficulty"] not in (1,2,3):raise PackageError("Invalid chemistry difficulty")
                    for k in ("difficulty","sourceRound","sourceDifficulty","sourceRelation","sourceRef"):
                        if k in entry:q[k]=entry[k]
                    seen.add(ident)
                elif ident.startswith("s-chem-261223-") and not q.get("difficulty"):
                    # 12/23 recall statements: single conventional fact = 1,
                    # quantitative, mechanistic or multi-condition statement = 2.
                    # These are estimated practice levels, not official paper stars.
                    prompt=q.get("prompt","")
                    q["difficulty"]=2 if re.search(r"物質量|質量分率|平衡|電離定数|溶解度積|濃度.*mol|重合度|分子量|同一条件|に比べて|よりも.*(大き|小さ|高|低|多|少)|\d+\s*(?:mol|g|mL|L|%)",prompt) else 1
                if ident.startswith("s-chem-261223-") and not q.get("sourceRound"):
                    provenance=" ".join(str(v or "") for v in (section.get("title"),section["id"],q.get("sourcePages"),q.get("explanation")))
                    rounds=[]
                    if re.search(r"冬期[①1１]|winter[-]?1|(?:IMG_)?907[78]",provenance):rounds.append("冬期①")
                    if re.search(r"12月[③3３]|dec(?:ember)?[-]?3|(?:IMG_)?907[34]",provenance):rounds.append("12月③")
                    if rounds:
                        q["sourceRound"]="・".join(rounds)
                        q["sourceRelation"]="派生・個別原問なし"
                        explicit_refs=re.findall(r"第([123])問\s*(?:I{1,2}|Ⅰ|Ⅱ)?\s*([アイウエオカキクケコサシ](?:\([1-5]\))?)",provenance)
                        if len(rounds)==1 and len(set(explicit_refs))==1:
                            major,item=explicit_refs[0]
                            stars=SOURCE_STARS.get((rounds[0],int(major),item))
                            if stars:
                                q.update(sourceDifficulty=stars,sourceRef=f"第{major}問 {item}",sourceRelation="派生・関連原問",difficulty=min(3,max(len(x) for x in re.findall(r"★+☆?",stars))))
                    elif "テストゼミ" in section.get("collection",""):
                        q["sourceRound"]="収録回未特定"
                        q["sourceRelation"]="派生・個別原問なし"
                if q.get("sourceRound") and not q.get("difficulty"):
                    q["difficulty"]=2
    missing=set(metadata)-seen
    if missing:raise PackageError("Chemistry metadata IDs not found: "+str(len(missing)))
    print(f"Chemistry metadata: {len(seen)} explicit IDs matched.")


# Deck labels are display metadata only. IDs, question order and answers stay
# intact so saved exercise ranges and histories continue to address the same data.
def normalize_chemistry_deck_titles(bank):
    seminar_rounds = {
        "s-chem-tw26-nov1": "11月①",
        "s-chem-tw26-nov2": "11月②",
        "s-chem-tw26-nov3": "11月③",
        "s-chem-tw26-dec1": "12月①",
        "s-chem-tw26-dec2": "12月②",
        "s-chem-tw26-dec3": "12月③",
        "s-chem-tw26-dec-ex": "12月②補講",
        "s-chem-tw26-cross": "横断演習",
        "s-chem-tw26-advanced": "横断演習",
        "s-chem-tw26-transfer": "横断演習",
    }
    recall_collection = "暗記・想起マスターリスト"
    seminar_collection = "化学テストゼミ復習"
    round_re = re.compile(r"^(\d{1,2}月[①②③④⑤⑥⑦⑧⑨]補講?|\d{1,2}月[①②③④⑤⑥⑦⑧⑨]|冬期[①②③④⑤⑥⑦⑧⑨]|横断演習)(?:[\s｜・:：]+)(.*)$")
    # Fullmatch of a source prefix keeps the topic separate from the printed label.
    recall_re = re.compile(r"^((?:有機|無機|高分子)正誤[A-ZＡ-Ｚ]|\d{1,2}月[①②③④⑤⑥⑦⑧⑨]|(?:夏期)?[αβ][①②③④⑤⑥⑦⑧⑨]|高分子[①②③④⑤⑥⑦⑧⑨]|12/(?:23|24|25)追加|分類未記載)(?:[\s｜・:：]+)(.*)$")
    changed = 0
    for bank_name in ("chemistry.json", "chem-tw26-review.json"):
        for section in bank.get("banks", {}).get(bank_name, {}).get("sections", []):
            sid = section["id"]
            old = section.get("title", "")
            collection = section.get("collection")
            title = old.strip()
            if collection in (seminar_collection, "テストゼミ復習"):
                section["collection"] = seminar_collection
                marker = round_re.match(title)
                if marker:
                    label, topic = marker.groups()
                else:
                    label, topic = seminar_rounds.get(sid, ""), title
                    if not label:
                        rounds = {q.get("sourceRound") for q in section["questions"]
                                  if isinstance(q.get("sourceRound"), str)
                                  and q["sourceRound"] != "収録回未特定"}
                        label = next(iter(rounds)) if len(rounds) == 1 else ("横断演習" if rounds else "回未確認")
                topic = re.sub(r"^(?:化学)?テストゼミ復習(?:[\s｜・:：]+)", "", topic).strip()
                # A past fallback label is already normalized and must not be added twice.
                if topic.startswith((label + "｜", "回未確認｜", "横断演習｜")):
                    title = topic
                else:
                    title = f"{label}｜{topic}" if topic else label
            elif collection == recall_collection:
                title = re.sub(r"^想起リスト[\s｜・:：]*", "", title).strip()
                title = re.sub(r"[\s｜・:：]*想起リスト$", "", title).strip()
                marker = recall_re.match(title)
                if marker:
                    label, topic = marker.groups()
                else:
                    date = re.match(r"s-chem-2612(23|24|25)-", sid)
                    label = f"12/{date[1]}追加" if date else "分類未記載"
                    topic = title
                title = f"{label}｜{topic}" if topic else label
            else:
                continue
            if old != title:
                section["title"] = title
                changed += 1
    print(f"Chemistry deck titles: {changed} display titles normalized.")

def patch_chemistry_ui(source):
    # The base app's legacy static mapping overwrites values supplied by the
    # bank; give a source question's explicitly stored rating precedence.
    assign=rf"(?P<q>{V})\.difficulty\s*=\s*(?P<map>{V})\[\s*(?P=q)\.id\s*\]"
    source,n=re.subn(assign,lambda m:f"{m['q']}.difficulty={m['q']}.difficulty??{m['map']}[{m['q']}.id]",source)
    if n!=1:raise PackageError(f"Chemistry difficulty assignment hook mismatch ({n})")
    # Both the normal and minified app preserve the star string + rating.
    # Existing other subjects' importance labels and numeric filters remain.
    label=rf"{STAR}\s*\+\s*(?P<q>{V})\.difficulty\s*\+\s*{SPACE}"
    source,n=re.subn(label,lambda m:f"globalThis.quizChemDifficultyLabel({m['q']})+'　'",source)
    if n!=1:raise PackageError(f"Chemistry difficulty text hook mismatch ({n})")
    badge=rf"(?P<p>{V})\(\s*[\"']span[\"']\s*,\s*{STAR}\s*\+\s*(?P<q>{V})\.difficulty\s*,\s*[\"']difficulty[\"']\s*\)"
    source,n=re.subn(badge,lambda m:f"{m['p']}('span',globalThis.quizChemDifficultyLabel({m['q']}),'difficulty')",source)
    if n!=1:raise PackageError(f"Chemistry difficulty badge hook mismatch ({n})")
    helper="""
globalThis.quizChemDifficultyLabel=(q)=>{
  const round=Array.isArray(q.sourceRound)?q.sourceRound.join('・'):q.sourceRound;
  const official=Array.isArray(q.sourceDifficulty)?q.sourceDifficulty.join('・'):q.sourceDifficulty;
  const rating=official?'関連原問 '+official+(q.sourceRef?'（'+q.sourceRef+'）':''):(round?'推定':'')+'★'+q.difficulty;
  return (round?'テストゼミ '+round+' · ':'') + rating;
};
"""
    return helper+source
