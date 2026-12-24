// Practice targets, not grades. Never use answer history to decide how much
// time a learner gets; the same prompt should have the same target on every device.
const lengths = new WeakMap();
const text = value => typeof value === "string" ? value.replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim() : "";
function reading(value) {
  const s = text(value);
  return (s.match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length / 10 +
    (s.match(/[a-z0-9]+(?:['’-][a-z]+)*/gi) || []).length / 3.5;
}
export function limitSeconds(q = {}) {
  if (!q || typeof q !== "object") return 20;
  if (lengths.has(q)) return lengths.get(q);
  const prompt = text(q.prompt ?? q.front);
  const choices = q.choices ?? q.choiceSet?.options ?? q.choiceSet?.choices ?? [];
  const options = Array.isArray(choices) ? choices : [];
  const fields = Array.isArray(q.answerFields) ? q.answerFields.length : 0;
  const material = q.choicePractice?.context ?? q.context ?? q.premise;
  let read = reading(prompt) + options.reduce((a,c)=>a+reading(c),0) + reading(material)
    + (Array.isArray(q.conditions) ? q.conditions.reduce((a,c)=>a+reading(c),0) : 0);
  const instruction = text(q.instruction), kind = q.kind ?? "", id = String(q.id ?? "");
  const task = prompt + " " + instruction;
  const level = ({A:0,B:1,C:2,D:3})[q.englishOriginalLevel ?? q.difficulty] ?? Math.min(4, Math.max(0, Number(q.difficulty) - 1 || 0));
  let base;
  if (q.integral) base = 150 + Math.min(90, Number(q.integral?.[0]?.[0] || 0) / 8);
  else if (q.structure || kind === "structure") base = 120;
  else if (/math/i.test(q.booklet?.id ?? "")) base = 65 + fields * 14;
  else if (/physics|chem/i.test(q.booklet?.id ?? "")) base = 75 + fields * 10;
  else if (q.booklet || q.source?.page) base = 30 + fields * 8;
  else if (q.diagram) base = 12;
  else if (q.chunks || /order|reorder/.test(kind) || /語句を並べ|並べ替え|並べかえ|古い順/.test(task)) base = 25 + Math.min(24,(q.chunks?.length || 4)*2);
  else if (q.matching || q.choiceSet) base = 16 + fields * 5;
  else if (/英作文|英文にし|英語で表現|英訳|英語に直/.test(task)) base = 45 + reading(q.sampleAnswer)*2;
  else if (/誤り.*訂正|english-error|english-delete/.test(task + kind)) base = 28;
  else if (/計算|何倍|何mol|求めよ|求めなさい/.test(task)) base = 40;
  else if (/漢文.*(?:現代語訳|書き下)|現代語訳にし|書き下し文/.test(task)) base = 23;
  else if (fields) base = 12 + fields*7;
  else if (/^(true-false|boolean)$/.test(kind) || (options.length === 2 && q.choicePractice)) base = 9;
  else if (options.length) base = 8 + Math.min(10, options.length*1.5);
  else if (kind === "translation" || kind === "affix" || /vocab|idiom/.test(id) || q.front != null) base = 8;
  else base = 14;
  if (!q.diagram && (q.figure || q.originalFigurePng || q.choicePractice?.material || /グラフ|次の図表|表を見て/.test(task))) base += 15;
  const raw = Math.min(360, Math.max(8, base + Math.min(read,130) + level*(base > 35 ? 9 : 3)));
  const result = raw <= 12 ? Math.ceil(raw) : Math.ceil(raw / 5)*5;
  lengths.set(q,result); return result;
}
export const clockText = s => s >= 60 ? Math.floor(s/60) + ":" + String(s%60).padStart(2,"0") : s + "秒";
export function countdown(limit, ms) {
  const left = Math.max(0,limit - Math.floor(Math.max(0,ms || 0)/1000));
  return left ? "残り " + clockText(left) + " / " + clockText(limit) : "時間超過 / " + clockText(limit);
}
let cachedGroup;
function diagramGroup(s,q) {
  if (cachedGroup?.list === s.questions && s.position >= cachedGroup.start && s.position < cachedGroup.end) return cachedGroup;
  let start=s.position, end=s.position+1, limit=0;
  while(start && s.questions[start-1].diagram === q.diagram) start--;
  while(end<s.questions.length && s.questions[end].diagram === q.diagram) end++;
  for(let i=start;i<end;i++) limit+=limitSeconds(s.questions[i]);
  cachedGroup={list:s.questions,start,end,limit};return cachedGroup;
}
let currentSession;
function expireQuestion(session, position, group) {
  // Navigation and manual grading finish synchronously before this callback.
  if (session !== currentSession || session.position !== position || session.solving?.index !== position ||
      session.answers.has(position) || session.revealed.has(position) || session.reviewFromResults ||
      location.hash !== "#quiz" || document.hidden || !document.hasFocus()) return;
  const card = document.querySelector(".quiz-page .quiz-card");
  if (!group) {
    card?.querySelector("button.unknown:enabled")?.click();
    return;
  }
  const fields = Array.from(card?.querySelectorAll(".diagram-rows select:enabled") ?? []);
  if (fields.length !== group.end - group.start) return;
  for (const field of fields) {
    if (!field.value) field.value = "-1";
  }
  fields[0].form.requestSubmit();
}

export function tickLimit(s) {
  currentSession = s;
  const out=document.getElementById("quiz-limit");
  if(!out) return;
  const q=s.questions[s.position];
  if (!q || location.hash !== "#quiz") {out.hidden=true;return;}
  const group = q.diagram ? diagramGroup(s,q) : null;
  const limit = group ? group.limit : limitSeconds(q);
  let ms = 0;
  for (let i = group?.start ?? s.position; i < (group?.end ?? s.position + 1); i++) {
    ms += s.solveTime.get(i) ?? 0;
  }
  const label=(q.diagram?"図のセット：":"")+countdown(limit,ms);
  out.hidden=false;
  if(out.textContent!==label)out.textContent=label;
  out.classList.toggle("over-limit",ms>=1000*limit);
  out.classList.toggle("low-time", limit - ms / 1000 <= 5);
  if (ms >= limit * 1000 && s.answers && !s.answers.has(s.position)) {
    const position = s.position;
    queueMicrotask(() => expireQuestion(s, position, group));
  }
}
