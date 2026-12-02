// 일본어 회화반 화면. 일반 script (운동 앱과 같은 방식).
(function () {
const $ = (s, r = document) => r.querySelector(s);
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "html") n.innerHTML = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) n.append(c.nodeType ? c : String(c));
  return n;
}

function svgEl(markup) {
  const t = document.createElement("template");
  t.innerHTML = markup;
  return t.content.firstChild;
}
// replaceChildren 에 null 이 섞이면 "null" 글자가 찍히므로 걸러 낸다
const put = (root, ...kids) => root.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

// 언어: 일본어(ja) / 영어(en). 기록은 서버에서 언어별로 따로 쌓인다.
let LANG = localStorage.getItem("lang") === "en" ? "en" : "ja";
const SPEECH = LANG === "en" ? "en-US" : "ja-JP";
const LNAME = LANG === "en" ? "영어" : "일본어";
const PAIR = LANG === "en" ? "한↔영" : "한↔일";
const langKey = (k) => (LANG === "en" ? `${k}_en` : k);
const getPref = (k, def = "") => localStorage.getItem(langKey(k)) ?? def;
const setPref = (k, v) => localStorage.setItem(langKey(k), String(v));
function setLang(l) { localStorage.setItem("lang", l); location.reload(); }

let COURSE_AWAY = false; // 회차를 하다가 코스 목록으로 나와 있음(진행은 그대로 남김)
function backBar(label, fn) {
  return el("div", { class: "back-bar" }, el("button", { class: "back-btn", onclick: fn }, "‹ 뒤로"), el("span", {}, label || ""));
}
// 지금 보는 화면에서 한 단계 뒤로. 더 갈 곳이 없으면 false
function goBack() {
  if (!$("#modal").hidden) { closeModal(); return true; }
  if (rec) { try { rec.abort(); } catch {} }
  const v = currentView;
  if (v === "read") {
    if (RM === "listen" && LS.phase !== "idle") { stopLines(); LS.phase = LS.result ? "idle" : LS.item ? "ready" : "idle"; if (LS.result) { LS.item = null; LS.result = null; } renderRead(); return true; }
    if (RM === "read" && R.phase !== "idle" && R.phase !== "ready") { clearInterval(R.timer); stopSpeak(); R.phase = R.result ? "idle" : R.reading ? "ready" : "idle"; if (R.result) { R.reading = null; R.result = null; } renderRead(); return true; }
  }
  if (v === "weak" && VS.phase !== "hub") {
    if (LANG === "en") rvLeave();
    if (VS.phase === "quiz" && Object.keys(VS.res || {}).length && !confirm("지금까지 푼 단어는 저장하지 않고 나갈까요?")) return true;
    clearVocabAutoTimer();
    stopSpeak(); VS = { phase: "hub" }; renderWeak(); return true;
  }
  if (v === "course") {
    if (CR?.study && !COURSE_AWAY) { closeStudy(); return true; }
    if (CR && !COURSE_AWAY) { stopLecture(); stopSpeak(); stopLines(); COURSE_AWAY = true; renderCourse(); return true; }
    if (CLIST) { CLIST = false; renderCourse(); return true; }
    if (PL) { PL = null; renderCourse(); return true; }
    if (PICK) { PICK = null; renderCourse(); return true; }
  }
  if (v === "lesson" && (CR?.inTalk || S?.current?.scenario?.id === "course")) {
    stopSpeak(); stopLines();
    if (!S?.current && CR?.inTalk) { CR.inTalk = false; saveCR(); }
    COURSE_AWAY = false;
    switchView("course");
    return true;
  }
  if (v !== "home") { stopLecture(); stopSpeak(); stopLines(); switchView("home"); return true; }
  return false;
}
history.replaceState({ app: 0 }, "");
history.pushState({ app: 1 }, "");
addEventListener("popstate", () => {
  if (goBack()) history.pushState({ app: 1 }, ""); // 앱 안에서 처리했으면 다시 한 칸 쌓아 둠
  else history.back(); // 홈에서 더 갈 곳이 없으면 진짜로 나감
});

function holdScroll(root, key) {
  const same = root.dataset.screen === key;
  const y = root.scrollTop;
  root.dataset.screen = key;
  requestAnimationFrame(() => { root.scrollTop = same ? y : 0; });
}

let S = null;          // 서버 상태
let M = null;          // 메타(상황, 단계 …)
let busy = false;
const REGISTERS = LANG === "en"
  ? [["std", "표준"], ["casual", "구어체·슬랭"], ["elder", "어르신 말투"]]
  : [["std", "표준"], ["casual", "구어체·반말"], ["kansai", "간사이벤"], ["elder", "어르신 말투"]];
const savedRegister = getPref("register", "std");
let pick = { mode: "talk", cat: "업무", level: null, register: REGISTERS.some(([k]) => k === savedRegister) ? savedRegister : "std" };
let showSub = getPref("showSub") === "1"; // 자막 기본 가림(언어별)
function setShowSub(on) {
  showSub = !!on;
  setPref("showSub", showSub ? "1" : "0");
}
let autoSend = getPref("autoSend") === "1"; // 음성 인식 후 바로 전송(언어별)
function setAutoSend(on) {
  autoSend = !!on;
  setPref("autoSend", autoSend ? "1" : "0");
}
let retryTarget = null; // 어색·틀림 판정 뒤 따라 말해야 할 모범 답안

// ---------- 서버 ----------
// 배포판(admin.cheesehistory.com/talk/)은 Cloud Function 을 부르고, 운동 코치와 같은 관리자 로그인 토큰을 쓴다.
const IS_REMOTE = !["localhost", "127.0.0.1"].includes(location.hostname);
const API_BASE = IS_REMOTE ? "https://asia-northeast3-cheese-history-platform.cloudfunctions.net/talkTutor" : "";
const TOKEN_KEY = "cheese_gym_token";
function goLogin() {
  localStorage.removeItem(TOKEN_KEY);
  location.href = "/?return=" + encodeURIComponent(location.pathname);
}
function tokenAlive() {
  try {
    const body = (localStorage.getItem(TOKEN_KEY) || "").split(".")[0];
    const p = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
    return p.exp > Date.now();
  } catch { return false; }
}
function headersFor() {
  const h = { "content-type": "application/json", "x-lang": LANG };
  if (IS_REMOTE) {
    const t = localStorage.getItem(TOKEN_KEY);
    if (t) h.authorization = "Bearer " + t;
  } else {
    const pc = localStorage.getItem("passcode");
    if (pc) h["x-passcode"] = pc;
  }
  return h;
}
async function api(path, opts = {}) {
  const res = await fetch(API_BASE + path, { ...opts, headers: headersFor() });
  if (res.status === 401) {
    if (IS_REMOTE) { goLogin(); throw new Error("로그인이 필요합니다."); }
    const v = prompt("앱 암호를 입력해 주세요");
    if (v) { localStorage.setItem("passcode", v); return api(path, opts); }
  }
  const data = await res.json().catch(() => ({ error: "서버 응답을 읽지 못했습니다." }));
  if (!res.ok) throw new Error(data.error || `오류 ${res.status}`);
  return data;
}

// 줄 단위로 흘러오는 응답: 상대 말이 먼저 오고(onReply), 첨삭이 뒤에 온다.
async function streamApi(path, body, onReply) {
  const res = await fetch(API_BASE + path, { method: "POST", headers: headersFor(), body: JSON.stringify(body) });
  if (res.status === 401 && IS_REMOTE) { goLogin(); throw new Error("로그인이 필요합니다."); }
  if (!res.ok) {
    const d = await res.json().catch(() => ({}));
    throw new Error(d.error || `오류 ${res.status}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let done = null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.type === "reply") onReply?.(msg.reply_ja);
      else if (msg.type === "error") throw new Error(msg.error);
      else if (msg.type === "done") done = msg;
    }
    if (end) break;
  }
  if (!done) throw new Error("응답이 끊겼습니다. 다시 해 주세요.");
  return done;
}

async function load() {
  S = await api("/api/state");
  M = S.meta;
  if (!pick.level) pick.level = S.profile.level;
  renderTop();
  renderHome();
  if (S.current) { renderLesson(); }
  api("/api/vocab/state", { method: "POST", body: "{}" }).then((x) => {
    VB = x;
    SAVED = new Set((x.saved || []).map((i) => i.w));
    SAVED_IDS = new Map((x.saved || []).map((i) => [i.w, i.id]));
  }).catch(() => {});
}
let VB = null;               // 단어장 상태
let SAVED = new Set();       // 저장한 말
let SAVED_IDS = new Map();   // 저장한 말 -> 서버 id 매핑
function syncStarButtons(key, isOn) {
  document.querySelectorAll("button.star").forEach((btn) => {
    if (btn.dataset.starKey !== key) return;
    btn.textContent = isOn ? "⭐" : "☆";
    btn.classList.toggle("on", isOn);
    btn.title = isOn ? "단어장 저장 해제" : "단어장에 저장";
  });
}
// ⭐ 저장 토글 단추: 누르면 단어장에 담고, 다시 누르면 저장 해제
function starBtn({ text, reading = "", meaning_ko = "", kind = "word", ex_ja = "", ex_ko = "" }) {
  const key = String(text || "").trim();
  const on = () => SAVED.has(key);
  const b = el("button", { class: "mini star" + (on() ? " on" : ""), title: on() ? "단어장 저장 해제" : "단어장에 저장" }, on() ? "⭐" : "☆");
  b.dataset.starKey = key;
  b.onclick = async (e) => {
    e.stopPropagation();
    if (!key || b.disabled) return;
    b.disabled = true;
    try {
      if (on()) {
        let id = SAVED_IDS.get(key) || VB?.saved?.find((i) => i.w === key)?.id || "";
        if (!id) {
          const st = await api("/api/vocab/state", { method: "POST", body: "{}" });
          VB = st;
          SAVED = new Set((st.saved || []).map((i) => i.w));
          SAVED_IDS = new Map((st.saved || []).map((i) => [i.w, i.id]));
          id = SAVED_IDS.get(key) || "";
        }
        const r = await api("/api/vocab/unsave", { method: "POST", body: JSON.stringify({ id, text: key }) });
        SAVED.delete(key);
        SAVED_IDS.delete(key);
        if (VB) {
          VB.vocab = r.vocab;
          if (Array.isArray(VB.saved)) VB.saved = VB.saved.filter((i) => i.w !== key && (!id || i.id !== id));
        }
        syncStarButtons(key, false);
        toast("단어장 저장을 해제했어요");
      } else {
        const r = await api("/api/vocab/save", { method: "POST", body: JSON.stringify({ text: key, reading, meaning_ko, kind, ex_ja, ex_ko }) });
        const savedW = r.item?.w || key;
        SAVED.add(savedW);
        if (r.item?.id) SAVED_IDS.set(savedW, r.item.id);
        if (VB) {
          VB.vocab = r.vocab;
          if (Array.isArray(VB.saved) && r.item?.id && !VB.saved.some((i) => i.w === savedW)) VB.saved.unshift(r.item);
        }
        syncStarButtons(key, true);
        toast("단어장에 저장했어요");
      }
    } catch (er) { toast(er.message); }
    finally { b.disabled = false; }
  };
  return b;
}

// ---------- 문장 속 낱말 골라 저장: 대본·말풍선·모범 문장에서 길게 눌러 고르면 「☆ 단어장에」 단추가 뜸 ----------
const PICK_SEL = '[lang="ja"], [lang="en"]';
let pickChip = null;
function hidePickChip() { pickChip?.remove(); pickChip = null; }
function showPickChip() {
  const sel = getSelection();
  const text = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, " ").trim() : "";
  if (!text || text.length > 30 || /[가-힣]/.test(text)) return hidePickChip();
  const node = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
  const host = node?.closest(PICK_SEL);
  if (!host || host.closest("input, textarea, #composer")) return hidePickChip();
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  const context = (host.closest(".ja-text, .model, .ls-text, .bubble, .card, p, div") || host).textContent.replace(/\s+/g, " ").trim().slice(0, 300);
  hidePickChip();
  pickChip = el("button", { class: "pick-chip", onmousedown: (e) => e.preventDefault(), onclick: async () => {
    const b = pickChip; if (!b) return;
    b.disabled = true; b.textContent = "뜻 찾는 중…";
    try {
      const r = await api("/api/vocab/save", { method: "POST", body: JSON.stringify({ text, kind: "word", context }) });
      const savedW = r.item?.w || text;
      SAVED.add(savedW);
      if (r.item?.id) SAVED_IDS.set(savedW, r.item.id);
      if (VB) {
        VB.vocab = r.vocab;
        if (Array.isArray(VB.saved) && r.item?.id && !VB.saved.some((i) => i.w === savedW)) VB.saved.unshift(r.item);
      }
      syncStarButtons(savedW, true);
      toast(`⭐ ${r.item?.w || text}${r.item?.r && r.item.r !== r.item.w ? ` (${r.item.r})` : ""} · ${r.item?.m || ""}`);
      getSelection()?.removeAllRanges();
    } catch (er) { toast(er.message); }
    hidePickChip();
  } }, `☆ 「${text.length > 12 ? text.slice(0, 12) + "…" : text}」 단어장에`);
  document.body.append(pickChip);
  const top = rect.top > 60 ? rect.top - 46 : rect.bottom + 8;
  pickChip.style.top = `${Math.max(8, top)}px`;
  pickChip.style.left = `${Math.min(innerWidth - pickChip.offsetWidth - 8, Math.max(8, rect.left + rect.width / 2 - pickChip.offsetWidth / 2))}px`;
}
let pickT = null;
document.addEventListener("selectionchange", () => { clearTimeout(pickT); pickT = setTimeout(showPickChip, 350); });
addEventListener("scroll", hidePickChip, true);

// ---------- 1탭 영어 즉석 단어 뜻·연음 팝업 (토익·Q&A·회화·읽기 어디서든 모르는 단어 톡 탭!) ----------
const EN_QUICK_DICT = {
  trip: ["트립", "여행 · 출장", "have a trip = 여행/출장 일정이 있다"],
  step: ["스텝", "단계 · 걸음", "first step = 첫 단계 · 제일 먼저 할 일"],
  regional: ["리저널", "지역의 · 지방의", "regional manager = 지역 매니저"],
  annual: ["애뉴얼", "연례의 · 매년의", "annual meeting = 연례 회의"],
  strategy: ["스트래티지", "전략", "strategy meeting = 전략 회의"],
  attend: ["어텐드", "참석하다", "attend a meeting = 회의에 참석하다"],
  attending: ["어텐딩", "참석하는 (attend의 -ing형)", ""],
  attended: ["어텐디드", "참석했다 (attend의 과거형)", ""],
  attendance: ["어텐던스", "출석 · 참석 (명사)", ""],
  manager: ["매니저", "관리자 · 팀장", ""],
  managers: ["매니저스", "관리자들 · 팀장들", ""],
  submit: ["서브밋", "제출하다", "submit a report = 보고서를 제출하다"],
  deadline: ["데드라인", "마감 기한", "by the deadline = 마감 기한까지"],
  budget: ["버짓", "예산", "within the budget = 예산 안에서"],
  confirm: ["컨펌", "확인하다 · 확정하다", ""],
  schedule: ["스케줄", "일정 · 일정을 잡다", ""],
  reschedule: ["리스케줄", "일정을 변경하다", ""],
  cancel: ["캔슬", "취소하다", ""],
  deliver: ["딜리버", "배달하다 · 전달하다", ""],
  notify: ["노티파이", "알리다 · 통지하다", ""],
  approve: ["어프루브", "승인하다", ""],
  regarding: ["리가딩", "~에 관하여", ""],
  policy: ["폴리시", "정책 · 규정", ""],
  available: ["어베일러블", "이용 가능한 · 시간이 되는", ""],
  candidate: ["캔디데잇", "지원자 · 후보자", ""],
  department: ["디파트먼트", "부서", ""],
  supervisor: ["수퍼바이저", "상사 · 관리자", ""],
  invoice: ["인보이스", "청구서 · 송장", ""],
  proposal: ["프로포절", "제안서", ""],
  equipment: ["이큅먼트", "장비 · 설비", ""],
  maintenance: ["메인트넌스", "유지 보수 · 점검", ""],
  register: ["레지스터", "등록하다", ""],
  participate: ["파티시페잇", "참가하다", ""],
  efficient: ["이피션트", "효율적인", ""],
  approximately: ["어프락시머틀리", "대략 · 약", ""],
  immediately: ["이미디엇리", "즉시 · 바로", ""],
  implement: ["임플리먼트", "시행하다 · 구현하다", ""],
  mandatory: ["맨더토리", "의무적인 · 필수의", ""],
  negotiate: ["니고시에잇", "협상하다", ""],
  reimburse: ["리임버스", "환급하다 · 비용을 정산하다", ""],
  relocate: ["릴로케잇", "이전하다", ""],
  substantial: ["섭스탠셜", "상당한 · 실질적인", ""],
  prefer: ["프리퍼", "더 선호하다", ""],
  suggest: ["서제스트", "제안하다", ""],
  delay: ["딜레이", "지연 · 연기하다", ""],
  postpone: ["포스트폰", "미루다 · 연기하다", ""],
  arrange: ["어레인지", "마련하다 · 일정을 잡다", ""],
  attach: ["어태치", "첨부하다", ""],
  remind: ["리마인드", "상기시키다 · 알려 주다", ""],
  provide: ["프로바이드", "제공하다", ""],
  require: ["리콰이어", "요구하다 · 필요로 하다", ""],
  complete: ["컴플릿", "완료하다 · 작성하다", ""],
  explain: ["익스플레인", "설명하다", ""],
  recommend: ["레커멘드", "추천하다", ""],
  prepare: ["프리페어", "준비하다", ""],
  review: ["리뷰", "검토하다 · 복습하다", ""],
  request: ["리퀘스트", "요청 · 요청하다", ""],
  client: ["클라이언트", "고객 · 거래처", ""],
  usually: ["유주얼리", "보통 · 대개", ""],
  actually: ["액추얼리", "사실은 · 실제로", ""],
  probably: ["프라버블리", "아마도", ""],
  definitely: ["데피니틀리", "확실히 · 무조건", ""],
  instead: ["인스테드", "대신에", ""],
  however: ["하웨버", "하지만 · 그러나", ""],
  although: ["올도우", "비록 ~이지만", ""],
  unless: ["언레스", "~하지 않는 한", ""],
  whether: ["웨더", "~인지 아닌지", ""],
  during: ["듀어링", "~하는 동안", ""],
  within: ["위딘", "~ 이내에", ""],
  figure: ["피겨", "알아내다 · 수치", "figure out = 알아내다 · 해결하다"],
  chance: ["챈스", "기회 · 시간", "get a chance = 시간/기회가 생기다"],
  sense: ["센스", "이치 · 감각", "make sense = 이해가 되다"],
  shower: ["샤워", "샤워", "take a shower = 샤워하다"],
  laundry: ["론드리", "빨래", "do the laundry = 빨래하다"],
  favor: ["페이버", "부탁 · 호의", "do me a favor = 부탁 하나 들어주다"],
  worries: ["워리즈", "걱정", "no worries = 괜찮아요 · 신경 쓰지 마세요"],
};
const EN_LOOKUP_MEM = new Map();
let wordPopEl = null;
function hideWordPop() { wordPopEl?.remove(); wordPopEl = null; }

function wordAtPoint(x, y) {
  let node = null, off = 0;
  if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (r) { node = r.startContainer; off = r.startOffset; }
  } else if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (p) { node = p.offsetNode; off = p.offset; }
  }
  if (!node || node.nodeType !== 3) return null;
  const txt = node.textContent || "";
  if (!txt || off > txt.length) return null;
  const isWordCh = (c) => /[A-Za-z'-]/.test(c || "");
  if (!isWordCh(txt[off]) && off > 0 && isWordCh(txt[off - 1])) off--;
  if (!isWordCh(txt[off])) return null;
  let l = off, r = off;
  while (l > 0 && isWordCh(txt[l - 1])) l--;
  while (r < txt.length && isWordCh(txt[r])) r++;
  const w = txt.slice(l, r).replace(/^['-]+|['-]+$/g, "");
  if (w.length < 2) return null;
  return { word: w, node };
}

function localQuickLookup(word) {
  const low = String(word || "").toLowerCase();
  if (EN_QUICK_DICT[low]) {
    const [rd, mn, ph] = EN_QUICK_DICT[low];
    return { word, reading_ko: rd, meaning_ko: mn, phrase_en: "", phrase_ko: ph };
  }
  // 현재 회차 단어·표현 및 내 단어장 우선 탐색
  const pools = [
    ...(CR?.pkg?.words || []).map((x) => ({ w: x.ja, r: x.reading, m: x.meaning_ko })),
    ...(CR?.pkg?.expressions || []).map((x) => ({ w: x.ja, r: x.reading, m: x.meaning_ko })),
    ...(VB?.saved || []), ...(VB?.courseItems || []), ...(VB?.bankItems || []),
  ];
  const exact = pools.find((x) => String(x?.w || "").toLowerCase() === low);
  if (exact) return { word: exact.w, reading_ko: exact.r || "", meaning_ko: exact.m || "", phrase_en: "", phrase_ko: "" };
  return null;
}

async function showWordPop(word, context, x, y) {
  hideWordPop();
  hidePickChip();
  const pop = el("div", { class: "word-pop" });
  wordPopEl = pop;
  const renderPop = (info, loading = false) => {
    if (wordPopEl !== pop) return;
    const sp = el("button", { type: "button", class: "mini", title: "발음 듣기", onclick: (e) => { e.stopPropagation(); speak(info.word || word, { slow: true, btn: sp }); } }, "🔊");
    const closeB = el("button", { type: "button", class: "mini", onclick: (e) => { e.stopPropagation(); hideWordPop(); } }, "✕");
    const star = !loading && info.meaning_ko
      ? starBtn({ text: info.word || word, reading: info.reading_ko || "", meaning_ko: info.meaning_ko || "", kind: "word", ex_ja: context.slice(0, 180) })
      : null;
    pop.replaceChildren(
      el("div", { class: "wp-head" },
        el("div", {},
          el("span", { class: "wp-word", lang: "en" }, info.word || word),
          info.reading_ko ? el("span", { class: "wp-rd" }, info.reading_ko) : null),
        el("div", { class: "wp-acts" }, sp, star, closeB)),
      el("div", { class: "wp-mean" }, loading ? "🔍 이 문장 속 뜻 찾는 중…" : (info.meaning_ko || "뜻을 찾지 못했어요")),
      !loading && (info.phrase_en || info.phrase_ko)
        ? el("div", { class: "wp-phrase" },
            info.phrase_en ? el("b", { lang: "en" }, info.phrase_en + " ") : null,
            info.phrase_ko || "")
        : null);
  };
  document.body.append(pop);
  const memKey = `${word.toLowerCase()}|${context.slice(0, 60).toLowerCase()}`;
  const instant = EN_LOOKUP_MEM.get(memKey) || localQuickLookup(word);
  renderPop(instant || { word }, !instant);
  // 화면 밖으로 삐져나가지 않도록 위치 보정
  const pw = pop.offsetWidth || 280;
  const ph = pop.offsetHeight || 92;
  const left = Math.min(innerWidth - pw - 10, Math.max(10, x - pw / 2));
  const top = y > ph + 28 ? y - ph - 14 : Math.min(innerHeight - ph - 16, y + 18);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  if (instant) return;
  try {
    const r = await api("/api/vocab/lookup", { method: "POST", body: JSON.stringify({ word, context }) });
    EN_LOOKUP_MEM.set(memKey, r);
    renderPop(r, false);
  } catch {
    renderPop({ word, meaning_ko: "뜻을 불러오지 못했어요. 다시 탭해 보세요." }, false);
  }
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.(".word-pop")) return;
  hideWordPop();
  if (LANG !== "en") return;
  if (getSelection() && !getSelection().isCollapsed) return;
  const t = e.target;
  if (!t || t.closest?.("input, textarea, select, a, .choice, .en-ord-chip, .en-chk-pill, .esr-chip, .star, .mini, .tool, .primary, .secondary, .ghost-btn, .vt-ico-btn, .pat-mic-btn, .spkc-mic, .vp-btn, .vl-sp, .vl-del, .qa-q-back, .back-btn, .tabs")) return;
  const host = t.closest?.('[lang="en"], .toeic-passage, .q-t, .cs-ja');
  if (!host) return;
  const hit = wordAtPoint(e.clientX, e.clientY);
  if (!hit) return;
  const ctx = (host.closest(".toeic-passage, .q-t, .cs-ja, .ja-text, .model, .spk-sent, .bubble, .card") || host).textContent.replace(/\s+/g, " ").trim().slice(0, 260);
  showWordPop(hit.word, ctx, e.clientX, e.clientY);
});
addEventListener("scroll", hideWordPop, true);

function toast(text, cls = "") {
  const t = $("#toast");
  t.textContent = text;
  t.className = "toast " + cls;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2600);
}

// ---------- 목소리 (브라우저 음성 합성) ----------
let voices = [];
function loadVoices() {
  voices = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith(LANG));
}
if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.onvoiceschanged = () => { loadVoices(); if (!S) return; if (currentView === "home") renderHome(); if (!$("#modal").hidden && $("#sheet").dataset.modal === "settings") openSettingsModal(); }; }
function bestVoice() {
  const saved = getPref("voice");
  const v = voices.find((x) => x.name === saved);
  if (v) return v;
  const pref = LANG === "en" ? [/Aria/i, /Jenny/i, /Guy/i, /Google US/i, /Samantha/i, /Google/i, /en-US/i] : [/Nanami/i, /Keita/i, /Google/i, /Kyoko/i, /O-?ren/i, /Haruka/i];
  for (const re of pref) { const f = voices.find((x) => re.test(x.name)); if (f) return f; }
  return voices[0] || null;
}
// ---------- 듣기 환경: 브라우저 음성은 바꿀 수 있는 게 높낮이·빠르기뿐이라, 배경 잡음을 같이 틀어 「잘 안 들리는 상황」을 흉내 낸다 ----------
const ENVS = {
  normal: { name: "보통", pitch: 1, rate: 1 },
  cafe: { name: "☕ 카페", pitch: 1, rate: 1, scene: "cafe" },
  station: { name: "🚉 역·거리", pitch: 1, rate: 1.05, scene: "station" },
  izakaya: { name: "🍺 시끄러운 술집", pitch: 1, rate: 1.05, scene: "izakaya" },
  elder: { name: "👴 낮고 느린 목소리", pitch: 0.55, rate: 0.85, scene: "room" },
};
const envOf = () => ENVS[getPref("listenEnv", "normal")] || ENVS.normal;
// 배경 소리는 녹음 파일 없이 만든다: 사람 목소리 대역만 통과시킨 잡음을 음절처럼 들썩이게 여러 겹 겹쳐 웅성거림을,
// 짧은 고음 울림으로 컵·그릇 소리를, 낮은 웅웅거림과 쓸려 가는 소리로 전철을 흉내 낸다.
let NOISE = null;
function audioCtx() {
  if (!NOISE) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const len = ctx.sampleRate * 4;
    const white = ctx.createBuffer(1, len, ctx.sampleRate), brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = white.getChannelData(0), b = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const r = Math.random() * 2 - 1; w[i] = r * 0.5; last = (last + 0.02 * r) / 1.02; b[i] = last * 3.5; }
    NOISE = { ctx, white, brown, nodes: [], timers: [], on: false };
  }
  return NOISE;
}
function loopNoise(N, buf, dest) {
  const s = N.ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.loopStart = Math.random(); s.connect(dest); s.start(0, Math.random() * 3); N.nodes.push(s); return s;
}
function addBabble(N, out, voices, level) {
  for (let v = 0; v < voices; v++) {
    const bp = N.ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 350 + Math.random() * 900; bp.Q.value = 2.5 + Math.random() * 2;
    const bp2 = N.ctx.createBiquadFilter(); bp2.type = "bandpass"; bp2.frequency.value = 1400 + Math.random() * 1200; bp2.Q.value = 4;
    const g = N.ctx.createGain(); g.gain.value = 0;
    loopNoise(N, N.white, bp); loopNoise(N, N.white, bp2);
    bp.connect(g); bp2.connect(g); g.connect(out); N.nodes.push(bp, bp2, g);
    // 음절처럼 들썩이는 크기, 말하다 쉬다 하는 사람처럼
    const tick = () => {
      if (!N.on) return;
      const t = N.ctx.currentTime;
      const talking = Math.random() < 0.75;
      g.gain.setTargetAtTime(talking ? level * (0.4 + Math.random() * 0.6) : 0, t, 0.03);
      bp.frequency.setTargetAtTime(300 + Math.random() * 1000, t, 0.05);
      N.timers.push(setTimeout(tick, talking ? 90 + Math.random() * 160 : 300 + Math.random() * 900));
    };
    tick();
  }
}
function addClinks(N, out, level, every) {
  const clink = () => {
    if (!N.on) return;
    const t = N.ctx.currentTime;
    for (const f of [2200 + Math.random() * 1800, 5200 + Math.random() * 1500]) {
      const o = N.ctx.createOscillator(); o.type = "sine"; o.frequency.value = f;
      const g = N.ctx.createGain(); g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35 + Math.random() * 0.3);
      o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.8);
    }
    N.timers.push(setTimeout(clink, every * (0.5 + Math.random())));
  };
  N.timers.push(setTimeout(clink, 600 + Math.random() * 1500));
}
function addRumble(N, out, level) {
  const lp = N.ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 180;
  const g = N.ctx.createGain(); g.gain.value = level;
  loopNoise(N, N.brown, lp); lp.connect(g); g.connect(out); N.nodes.push(lp, g);
  // 이따금 전철이 지나가는 소리
  const pass = () => {
    if (!N.on) return;
    const t = N.ctx.currentTime;
    const bp = N.ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(200, t); bp.frequency.linearRampToValueAtTime(900, t + 2.5); bp.frequency.linearRampToValueAtTime(250, t + 5);
    const pg = N.ctx.createGain(); pg.gain.setValueAtTime(0, t); pg.gain.linearRampToValueAtTime(level * 2.2, t + 2); pg.gain.linearRampToValueAtTime(0, t + 5);
    const s = loopNoise(N, N.white, bp); bp.connect(pg); pg.connect(out); s.stop(t + 5.2);
    N.timers.push(setTimeout(pass, 9000 + Math.random() * 9000));
  };
  N.timers.push(setTimeout(pass, 1500));
}
function noiseOn() {
  const env = envOf();
  if (!env.scene) return;
  try {
    const N = audioCtx();
    if (N.on) return;
    N.ctx.resume?.();
    N.on = true;
    const out = N.ctx.createGain(); out.connect(N.ctx.destination); N.nodes.push(out);
    if (env.scene === "cafe") { out.gain.value = 0.9; addBabble(N, out, 6, 0.09); addClinks(N, out, 0.05, 2500); addRumble(N, out, 0.05); }
    if (env.scene === "station") { out.gain.value = 1; addRumble(N, out, 0.16); addBabble(N, out, 5, 0.07); }
    if (env.scene === "izakaya") { out.gain.value = 1; addBabble(N, out, 10, 0.12); addClinks(N, out, 0.07, 1200); }
    if (env.scene === "room") { out.gain.value = 1; addRumble(N, out, 0.06); addBabble(N, out, 1, 0.03); }
  } catch {}
}
function noiseOff() {
  if (!NOISE || !NOISE.on) return;
  NOISE.on = false;
  NOISE.timers.forEach(clearTimeout); NOISE.timers = [];
  NOISE.nodes.forEach((n) => { try { n.stop?.(); } catch {} try { n.disconnect(); } catch {} });
  NOISE.nodes = [];
}

// ---------- Google Cloud TTS (Neural2) 통합 엔진 + Cache API 영구 캐시 + 브라우저 자동 폴백 ----------
let TTS_BROKEN = false; // 서버 인증 없음/월 한도 초과 시 세션 중 반복 지연 방지
let TTS_WARNED = false;
const TTS_VOICES = LANG === "en" ? [
  ["random", "🎲 랜덤 (미·영·호 섞기)"],
  ["f", "🇺🇸 미국 여성 1"],
  ["f2", "🇺🇸 미국 여성 2"],
  ["m", "🇺🇸 미국 남성 1"],
  ["m2", "🇺🇸 미국 남성 2"],
  ["uk_f", "🇬🇧 영국 여성"],
  ["uk_m", "🇬🇧 영국 남성"],
  ["au_f", "🇦🇺 호주 여성"],
  ["au_m", "🇦🇺 호주 남성"],
] : [
  ["random", "🎲 랜덤 (남·녀 6명)"],
  ["f", "여성 1 · 차분"],
  ["f2", "여성 2 · 밝음"],
  ["f3", "여성 3 · 또렷"],
  ["m", "남성 1 · 표준"],
  ["m2", "남성 2 · 중저음"],
  ["m3", "남성 3 · 비즈니스"],
];
const TTS_VOICE_POOL = TTS_VOICES.map(([k]) => k).filter((k) => k !== "random");
const ttsEngine = () => getPref("ttsEngine", "google");
const ttsVoice = () => getPref("ttsVoice", "f");
const useGoogleTts = () => ttsEngine() !== "browser" && !TTS_BROKEN;
const GTTS = { el: null, gen: 0, mem: new Map(), inflight: new Map() };

function ttsHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function resolveTtsVoice(clean, voice = ttsVoice()) {
  if (voice === "random") return TTS_VOICE_POOL[parseInt(ttsHash(clean), 36) % TTS_VOICE_POOL.length];
  return TTS_VOICE_POOL.includes(voice) ? voice : TTS_VOICE_POOL[0];
}
function gttsRate(slow = false) {
  const lv = M?.LEVELS?.[(S?.current?.level || pick.level || 1) - 1] || { rate: 1 };
  const base = LANG === "en" ? Math.max(0.9, lv.rate || 1) : (lv.rate || 1);
  return Math.max(0.65, Math.min(2.2, slow ? 0.8 : base * speedMul() * envOf().rate));
}
function gttsRemember(ck, url) {
  GTTS.mem.set(ck, url);
  if (GTTS.mem.size > 150) {
    const firstKey = GTTS.mem.keys().next().value;
    const oldUrl = GTTS.mem.get(firstKey);
    GTTS.mem.delete(firstKey);
    try { URL.revokeObjectURL(oldUrl); } catch {}
  }
  return url;
}
function fetchTtsUrl(text, voice = ttsVoice(), ttsLang = "") {
  const clean = String(text || "").trim().slice(0, 1200);
  if (!clean) return Promise.reject(new Error("empty"));
  const effLang = ttsLang || LANG;
  const vKey = effLang === "ko" ? (voice === "m" ? "m" : "f") : resolveTtsVoice(clean, voice);
  const h = ttsHash(clean);
  const ck = `${effLang}:${vKey}:${h}:${clean.length}`;
  if (GTTS.mem.has(ck)) return Promise.resolve(GTTS.mem.get(ck));
  if (GTTS.inflight.has(ck)) return GTTS.inflight.get(ck);
  const cachePath = `/talk-tts/${effLang}/${vKey}/${h}-${clean.length}`;
  const p = (async () => {
    try {
      const cache = "caches" in window ? await caches.open("talk-tts-v1").catch(() => null) : null;
      const hit = cache && (await cache.match(cachePath));
      if (hit) {
        const blob = await hit.blob();
        return gttsRemember(ck, URL.createObjectURL(blob));
      }
      const r = await api("/api/tts/speak", { method: "POST", body: JSON.stringify({ text: clean, voice: vKey, ...(ttsLang ? { ttsLang } : {}) }) });
      const blob = b64Blob(r.mp3);
      if (S?.tts && r.used != null) S.tts.used = r.used;
      cache?.put(cachePath, new Response(blob, { headers: { "content-type": "audio/mpeg" } })).catch(() => {});
      return gttsRemember(ck, URL.createObjectURL(blob));
    } catch (e) {
      const msg = String(e?.message || "");
      if (!IS_REMOTE || /한도|credential|auth|token|실패|Could not load|401|403|500/i.test(msg)) {
        TTS_BROKEN = true;
        if (!TTS_WARNED) {
          TTS_WARNED = true;
          toast(/한도/.test(msg) ? `${msg} (브라우저 음성으로 전환했어요)` : "Google 음성을 쓸 수 없어 브라우저 음성으로 전환했어요");
        }
      }
      throw e;
    } finally {
      GTTS.inflight.delete(ck);
    }
  })();
  GTTS.inflight.set(ck, p);
  return p;
}

let speakingBtn = null;
function gttsStop() {
  GTTS.gen++;
  if (GTTS.el) {
    GTTS.el.onended = GTTS.el.onerror = null;
    try { GTTS.el.pause(); } catch {}
  }
  speakingBtn?.classList.remove("speaking");
  speakingBtn = null;
  noiseOff();
}
function stopSpeak() {
  try { speechSynthesis.cancel(); } catch {}
  gttsStop();
}
const SILENT_WAV = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
function unlockAudio() {
  try { speechSynthesis.speak(new SpeechSynthesisUtterance("")); } catch {}
  if (GTTS.unlocked) return;
  try {
    const a = (GTTS.el ||= Object.assign(new Audio(), { preload: "auto" }));
    a.muted = true;
    a.src = SILENT_WAV;
    const pr = a.play();
    const done = () => { if (a.src === SILENT_WAV) { try { a.pause(); } catch {} } a.muted = false; GTTS.unlocked = true; };
    if (pr && pr.then) pr.then(done).catch(() => { a.muted = false; });
    else done();
  } catch {}
}
function gttsPlayUrl(url, { rate, slow = false, noNoise = false, onEnd, onErr, gen }) {
  if (gen !== GTTS.gen) return;
  const a = (GTTS.el ||= Object.assign(new Audio(), { preload: "auto" }));
  a.onended = a.onerror = null;
  try { a.pause(); } catch {}
  a.muted = false;
  a.src = url;
  a.playbackRate = rate;
  a.defaultPlaybackRate = rate;
  if (!slow && !noNoise) noiseOn();
  a.onended = () => { if (gen !== GTTS.gen) return; a.onended = a.onerror = null; onEnd?.(); };
  a.onerror = () => { if (gen !== GTTS.gen) return; a.onended = a.onerror = null; onErr?.(); };
  const pr = a.play();
  if (pr && pr.catch) pr.catch((e) => { if (gen !== GTTS.gen) return; a.onended = a.onerror = null; onErr?.(e); });
}

function speakBrowser(text, { slow = false, rate = 0, noNoise = false, btn = null, ttsLang = "", onEnd = null } = {}) {
  if (!("speechSynthesis" in window) || !text) { onEnd?.(); return; }
  try { speechSynthesis.cancel(); } catch {}
  const u = new SpeechSynthesisUtterance(text);
  const isKo = ttsLang === "ko";
  const forced = rate > 0 ? Math.max(0.65, Math.min(1.6, rate)) : 0;
  if (isKo) {
    const koV = (speechSynthesis.getVoices() || []).find((x) => /^ko/i.test(x.lang));
    if (koV) u.voice = koV;
    u.lang = "ko-KR";
    u.rate = forced || Math.max(0.85, Math.min(1.4, slow ? 0.85 : speedMul()));
  } else {
    const v = bestVoice();
    if (v) u.voice = v;
    u.lang = SPEECH;
    const lv = M.LEVELS[(S.current?.level || pick.level) - 1];
    u.rate = forced || Math.max(0.55, Math.min(2.6, slow ? 0.78 : lv.rate * speedMul() * envOf().rate));
    u.pitch = envOf().pitch;
    if (!slow && !noNoise) noiseOn();
  }
  speakingBtn?.classList.remove("speaking");
  speakingBtn = btn;
  btn?.classList.add("speaking");
  let done = false;
  const fin = () => { if (done) return; done = true; btn?.classList.remove("speaking"); if (speakingBtn === btn) speakingBtn = null; noiseOff(); onEnd?.(); };
  u.onend = u.onerror = fin;
  speechSynthesis.speak(u);
}

function speak(text, { slow = false, rate = 0, noNoise = false, btn = null, voice = undefined, ttsLang = "", onEnd = null } = {}) {
  if (!text) { onEnd?.(); return; }
  if (AP.playing) plPause();
  if (LA.el && !LA.el.paused) audioStop();
  stopSpeak();
  if (!useGoogleTts()) return speakBrowser(text, { slow, rate, noNoise, btn, ttsLang, onEnd });
  const gen = GTTS.gen;
  speakingBtn = btn;
  btn?.classList.add("speaking");
  const fallback = () => {
    if (gen !== GTTS.gen) return;
    btn?.classList.remove("speaking");
    if (speakingBtn === btn) speakingBtn = null;
    noiseOff();
    speakBrowser(text, { slow, rate, noNoise, btn, ttsLang, onEnd });
  };
  const effRate = rate > 0
    ? Math.max(0.65, Math.min(1.6, rate))
    : (ttsLang === "ko" ? Math.max(0.85, Math.min(1.4, slow ? 0.85 : speedMul())) : gttsRate(slow));
  fetchTtsUrl(text, voice, ttsLang).then((url) => {
    if (gen !== GTTS.gen) return;
    gttsPlayUrl(url, {
      rate: effRate,
      slow: slow || ttsLang === "ko",
      noNoise,
      gen,
      onEnd: () => { btn?.classList.remove("speaking"); if (speakingBtn === btn) speakingBtn = null; noiseOff(); onEnd?.(); },
      onErr: fallback,
    });
  }).catch(fallback);
}


// ---------- 상대 말 재생기: 문장 단위로 읽어서 멈춤·이어 듣기·한 문장 다시·처음부터·속도 ----------
// Google Neural2 MP3(기본, 다음 문장 미리받기 + 영구 캐시) 또는 브라우저 speechSynthesis 로 문장 단위 재생
const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.25];
const AP = { text: "", sents: [], i: 0, playing: false, gen: 0, views: new Set() };
function speedMul() { return Number(getPref("aiSpeed", "1")) || 1; }
const EN_TITLE_ABBR = /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|Fig|vs|e\.g|i\.e)\.$/i;
function splitSents(text) {
  const s = String(text || "").trim();
  if (!s) return [];
  if (LANG !== "en") {
    return (s.match(/[^。！？!?]+[。！？!?」』）)]*|[^。！？!?]+$/g) || [s]).map((x) => x.trim()).filter(Boolean);
  }
  const re = /[.!?]+["'”’)\]]*(?:\s+|$)/g;
  const raw = [];
  let start = 0, m;
  while ((m = re.exec(s))) {
    const end = m.index + m[0].length;
    raw.push(s.slice(start, end).trim());
    start = end;
  }
  if (start < s.length) raw.push(s.slice(start).trim());
  const out = [];
  for (const part of raw) {
    if (!part) continue;
    const prev = out[out.length - 1];
    // 약어(Mr., Dr. 등)나 마침표 뒤 소문자로 이어지는 경우(p.m. in, Wait... what)는 한 문장으로 유지
    if (prev && (EN_TITLE_ABBR.test(prev) || (/\.$/.test(prev) && /^[a-z]/.test(part)))) {
      out[out.length - 1] = prev + " " + part;
    } else {
      out.push(part);
    }
  }
  return out;
}
function plLoad(text) { if (AP.text === text) return; plStop(); AP.text = text; AP.sents = splitSents(text); AP.i = 0; }
function plStop() { AP.playing = false; AP.gen++; stopSpeak(); setLessonCoachMood("listen", ""); plNotify(); }
function plPlay(from) {
  if (from != null) AP.i = from;
  if (AP.i >= AP.sents.length) AP.i = 0;
  if (LA.el && !LA.el.paused) audioStop();
  stopSpeak();
  AP.playing = true; AP.gen++;
  setLessonCoachMood("ask", "speaking");
  const gen = AP.gen;
  const vKey = resolveTtsVoice(String(S.current?.id || AP.text));
  const playSentBrowser = (sent) => {
    if (!("speechSynthesis" in window)) { AP.playing = false; noiseOff(); setLessonCoachMood("listen", ""); plNotify(); return; }
    const u = new SpeechSynthesisUtterance(sent);
    const v = bestVoice(); if (v) u.voice = v;
    u.lang = SPEECH;
    const lv = M.LEVELS[(S.current?.level || pick.level) - 1];
    u.rate = Math.max(0.5, Math.min(2.6, (lv.rate + Number(localStorage.getItem("rateAdj") || 0)) * speedMul() * envOf().rate));
    u.pitch = envOf().pitch;
    noiseOn();
    u.onend = () => { if (gen !== AP.gen) return; AP.i++; if (AP.i >= AP.sents.length) noiseOff(); next(); };
    u.onerror = () => { noiseOff(); if (gen !== AP.gen) return; AP.playing = false; setLessonCoachMood("listen", ""); plNotify(); };
    speechSynthesis.speak(u);
  };
  const next = () => {
    if (gen !== AP.gen || !AP.playing) return;
    if (AP.i >= AP.sents.length) { AP.playing = false; AP.i = AP.sents.length; noiseOff(); setLessonCoachMood("listen", ""); plNotify(); return; }
    const sent = AP.sents[AP.i];
    plNotify();
    if (!useGoogleTts()) return playSentBrowser(sent);
    // 다음 문장 백그라운드 미리받기(문장 전환 끊김 최소화)
    if (AP.i + 1 < AP.sents.length) fetchTtsUrl(AP.sents[AP.i + 1], vKey).catch(() => {});
    const gGen = GTTS.gen;
    fetchTtsUrl(sent, vKey).then((url) => {
      if (gen !== AP.gen || !AP.playing) return;
      gttsPlayUrl(url, {
        rate: gttsRate(false),
        slow: false,
        gen: gGen,
        onEnd: () => { if (gen !== AP.gen) return; AP.i++; if (AP.i >= AP.sents.length) noiseOff(); next(); },
        onErr: () => { if (gen !== AP.gen || !AP.playing) return; playSentBrowser(sent); },
      });
    }).catch(() => {
      if (gen !== AP.gen || !AP.playing) return;
      playSentBrowser(sent);
    });
  };
  next();
}
function plPause() { if (!AP.playing) return; AP.playing = false; AP.gen++; stopSpeak(); setLessonCoachMood("listen", ""); plNotify(); }
function plNotify() { AP.views.forEach((f) => f()); }
function playReply(text) { plLoad(text); AP.text = text; plPlay(0); }

// 말풍선마다 붙는 조작 줄
function playerTools(text) {
  const mine = () => AP.text === text;
  const playB = el("button", { class: "tool" });
  const restartB = el("button", { class: "tool", title: "처음부터" }, "⏮");
  const againB = el("button", { class: "tool", title: "방금 문장 다시" }, "↺ 한 문장");
  const speedB = el("button", { class: "tool", title: "속도" });
  const pos = el("span", { class: "pl-pos" });
  const draw = () => {
    const on = mine() && AP.playing;
    playB.textContent = on ? "⏸ 멈춤" : mine() && AP.i > 0 && AP.i < AP.sents.length ? "▶ 이어" : "▶ 듣기";
    playB.classList.toggle("speaking", on);
    speedB.textContent = `${speedMul()}×`;
    pos.textContent = mine() && AP.sents.length > 1 ? `${Math.min(AP.i + 1, AP.sents.length)}/${AP.sents.length}` : "";
  };
  playB.onclick = () => { if (mine() && AP.playing) plPause(); else { plLoad(text); plPlay(); } };
  restartB.onclick = () => { plLoad(text); plPlay(0); };
  againB.onclick = () => { plLoad(text); const i = AP.playing || AP.i >= AP.sents.length ? Math.max(0, AP.i - (AP.playing ? 0 : 1)) : AP.i; plPlay(Math.min(i, AP.sents.length - 1)); };
  speedB.onclick = () => {
    const k = SPEEDS.indexOf(speedMul());
    setPref("aiSpeed", SPEEDS[(k + 1) % SPEEDS.length]);
    plNotify();
    if (GTTS.el && !GTTS.el.paused) {
      const r = gttsRate(false);
      GTTS.el.playbackRate = r;
      GTTS.el.defaultPlaybackRate = r;
      toast(`상대 말 속도 ${speedMul()}×`);
    } else {
      toast(`상대 말 속도 ${speedMul()}× (다음 문장부터)`);
    }
  };
  AP.views.add(draw);
  draw();
  return [playB, restartB, againB, speedB, pos];
}

// ---------- 타일 그림(이모지) ----------
const TILE_EMOJI = {
  random: "🎲", variety: "🎤", vlog: "📹", drama: "🎬", office: "💼", life: "🏘️", trend: "📰", travel: "✈️", daily: "☕", phone: "📞", toeic: "🏢",
  "w-standup": "🧑‍💻", "w-delay": "⏰", "w-client": "🤝", "w-1on1": "🗣️", "w-explain": "📋", "w-meeting": "🙋", "w-chat": "🍱",
  "l-hospital": "🏥", "l-ward": "🏛️", "l-realestate": "🔧", "l-neighbor": "🚪", "l-salon": "💇", "l-phone": "📞",
  "t-debate": "⚖️", "t-culture": "🇰🇷", "t-news": "📰", "t-interview": "👔", "t-hobby": "🎨",
  "e-cafe": "☕", "e-hotel": "🏨", "e-way": "🗺️", "e-shop": "👕", "e-intro": "👋", "e-meeting": "📅", "e-report": "📊", "e-smalltalk": "🌤️", "e-korea": "🇰🇷",
  beginner: "🌱", intermediate: "🌿", advanced: "🌳", master: "🏔️", intro: "🔤", basic: "🧱", preint: "🪜", toeic600: "🎯", toeic800: "🏆",
};
const tileEmoji = (k) => TILE_EMOJI[k] || "💬";

// ---------- 머리 ----------
function renderTop() {
  document.title = `${LNAME} 회화반`;
  document.body.dataset.lang = LANG;
  $("#input").placeholder = `${LNAME}로 말하거나 적기`;
  $("#input").lang = LANG;
  const brandText = [...$(".brand").childNodes].find((n) => n.nodeType === 3);
  if (brandText) brandText.textContent = `${LNAME} 회화반`;
  $(".logo").textContent = LANG === "en" ? "A" : "話";
  if (!$("#langSw")) $(".top-right").prepend(el("button", { id: "langSw", class: "lang-sw", title: "언어 바꾸기", onclick: () => setLang(LANG === "en" ? "ja" : "en") }, el("b", { class: LANG === "ja" ? "on" : "" }, "日"), el("b", { class: LANG === "en" ? "on" : "" }, "EN")));
  if (!$("#settingsBtn")) $(".top-right").append(el("button", { id: "settingsBtn", class: "icon-btn", title: "설정", "aria-label": "설정", onclick: () => openSettingsModal() }, svgEl(`<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/></svg>`)));
  const weakTab = document.querySelector('#tabs [data-view="weak"] span');
  if (weakTab) weakTab.textContent = "복습함";
  $("#rankBadge").textContent = S.rank.name;
  $("#topCost").textContent = `이번 달 $${S.cost.month.toFixed(2)}`;
}

// ---------- 설정 모달 (어느 탭에서든 바로 열기) ----------
function syncSubDOM() {
  document.querySelectorAll("#feed .turn-ai").forEach((n) => {
    n.querySelector(".ja-text")?.classList.toggle("hidden", !showSub);
    const h = n.querySelector(".hard"); if (h) h.hidden = !showSub;
    n.querySelector(".sub-toggle")?.classList.toggle("on", showSub);
  });
  document.querySelectorAll(".sub-default-btn").forEach((b) => {
    b.textContent = showSub ? "자막 항상: 켜짐" : "자막 항상: 꺼짐";
  });
}

async function setDailyGoal(n) {
  const v = Math.max(30, Math.min(2000, Math.round(Number(n) || 0)));
  if (!v) return;
  try {
    S = { ...S, ...(await api("/api/profile", { method: "POST", body: JSON.stringify({ dailyGoal: v }) })) };
    if (currentView === "home") renderHome();
    if (!$("#modal").hidden && $("#sheet").dataset.modal === "settings") openSettingsModal();
    toast(`하루 목표를 ${v}점으로 바꿨어요`);
  } catch (e) { toast(e.message); }
}

function openSettingsModal() {
  if (!S) return;
  localStorage.removeItem("rateAdj"); // 옛 「느리게·빠르게」(더하기 0.15)는 거의 티가 안 나서 없앰
  const sheet = $("#sheet");
  const wasSettings = !$("#modal").hidden && sheet.dataset.modal === "settings";
  const prevScroll = wasSettings ? sheet.scrollTop : 0;
  sheet.dataset.modal = "settings";
  const curEnv = getPref("listenEnv", "normal");
  const sel = el("select", { onchange: (e) => { setPref("voice", e.target.value); speak(LANG === "en" ? "Hello! Let's practice together today." : "こんにちは。今日も頑張りましょう。"); } },
    voices.length ? voices.map((v) => el("option", { value: v.name, selected: bestVoice()?.name === v.name }, v.name)) : el("option", {}, `${LNAME} 목소리 없음`));
  const goalIn = el("input", { type: "number", min: 30, max: 2000, step: 10, value: S.profile.dailyGoal, placeholder: "30~2000" });
  const goalSave = el("button", { type: "button", onclick: () => setDailyGoal(goalIn.value) }, "저장");
  goalIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); setDailyGoal(goalIn.value); } });

  put(sheet,
    el("div", { class: "sheet-head" },
      el("h2", {}, `${LNAME} 설정`),
      el("button", { class: "mini", onclick: closeModal }, "닫기")),
    el("div", { class: "h", style: "margin-top:4px" }, "상대 말 속도 (수업·듣기·코스 모두)"),
    el("div", { class: "chips" }, SPEEDS.map((v) => el("button", { class: "chip" + (speedMul() === v ? " on" : ""), onclick: () => {
      setPref("aiSpeed", v); plNotify();
      if (LA.el && !LA.el.paused) { LA.el.playbackRate = listenRate(); LA.el.defaultPlaybackRate = LA.el.playbackRate; }
      else if (GTTS.el && !GTTS.el.paused) { const r = gttsRate(false); GTTS.el.playbackRate = r; GTTS.el.defaultPlaybackRate = r; }
      else speak(LANG === "en" ? "I will speak at this speed." : "この速さで話します。");
      if (currentView === "home") renderHome();
      openSettingsModal();
    } }, `${v}×`))),
    el("div", { class: "h" }, "듣기 환경 (배경 소리)"),
    el("div", { class: "chips" }, Object.entries(ENVS).map(([k, e]) => el("button", { class: "chip" + (curEnv === k ? " on" : ""), onclick: () => {
      setPref("listenEnv", k);
      if (currentView === "home") renderHome();
      openSettingsModal();
      if (!LA.el || LA.el.paused) speak(LANG === "en" ? "Can you hear me okay?" : "ちゃんと聞こえますか。今日はよろしくお願いします。");
    } }, e.name))),
    el("div", { class: "level-desc" }, "상대가 말하는 동안 배경 소리가 깔려요. 진짜 어르신 목소리는 못 내서 「어르신 말투」와 함께 쓰세요."),
    el("div", { class: "h" }, "상대 말투 (새 수업에 적용)"),
    el("div", { class: "chips" }, REGISTERS.map(([k, t]) => el("button", { class: "chip" + (pick.register === k ? " on" : ""), onclick: () => {
      pick.register = k; setPref("register", k);
      if (currentView === "home") renderHome();
      openSettingsModal();
    } }, t))),
    el("div", { class: "h" }, "상대 말 자막 (수업 기본값)"),
    el("div", { class: "chips" }, [[false, "기본 가림 (눌러서 보기)"], [true, "항상 보이기"]].map(([v, t]) => el("button", { class: "chip" + (showSub === v ? " on" : ""), onclick: () => {
      setShowSub(v); syncSubDOM();
      if (currentView === "home") renderHome();
      openSettingsModal();
    } }, t))),
    el("div", { class: "h" }, "음성 인식 후 전송 (수업)"),
    el("div", { class: "chips" }, [[false, "확인 후 보내기"], [true, "⚡ 바로 자동 전송"]].map(([v, t]) => el("button", { class: "chip" + (autoSend === v ? " on" : ""), onclick: () => {
      setAutoSend(v);
      if (currentView === "home") renderHome();
      openSettingsModal();
    } }, t))),
    el("div", { class: "h" }, "통과할 때 띵동 소리"),
    el("div", { class: "chips" }, [["1", "켜기"], ["0", "끄기"]].map(([v, t]) => el("button", { class: "chip" + (getPref("passSound", "1") === v ? " on" : ""), onclick: () => {
      setPref("passSound", v); openSettingsModal(); if (v === "1") dingDong();
    } }, t))),
    el("div", { class: "h" }, "내 발음 녹음 (🎙 내 발음 듣기)"),
    el("div", { class: "chips" }, [[false, "끄기 (인식 우선)"], [true, "켜기"]].map(([v, t]) => el("button", { class: "chip" + (myRecOn() === v ? " on" : ""), onclick: () => {
      setPref("myRec", v ? "1" : "0"); openSettingsModal();
    } }, t))),
    el("div", { class: "level-desc" }, DUAL_MIC_OK ? "말하는 동안 내 목소리를 녹음해 원어민 발음과 비교해요." : "폰에서는 녹음과 음성 인식이 마이크를 같이 못 써서, 켜면 「잘 못 들었어요」가 자꾸 나올 수 있어요. 그래서 기본은 꺼 두었어요."),
    el("div", { class: "h" }, "음성 엔진 (전체 앱 적용)"),
    el("div", { class: "chips" }, [["google", "✨ Google 원어민 (Neural2)"], ["browser", "브라우저 기본 음성"]].map(([k, t]) => el("button", { class: "chip" + (ttsEngine() === k ? " on" : ""), onclick: () => {
      setPref("ttsEngine", k);
      if (k === "google") { TTS_BROKEN = false; TTS_WARNED = false; LA.failed = null; }
      openSettingsModal();
      speak(LANG === "en" ? "Hello! Let's practice together today." : "こんにちは。今日も頑張りましょう。");
    } }, t))),
    ...(ttsEngine() !== "browser" ? [
      el("div", { class: "h" }, "원어민 목소리"),
      el("div", { class: "chips" }, TTS_VOICES.map(([k, t]) => el("button", { class: "chip" + (ttsVoice() === k ? " on" : ""), onclick: () => {
        setPref("ttsVoice", k); TTS_BROKEN = false; TTS_WARNED = false; LA.failed = null;
        openSettingsModal();
        const sampleVoice = k === "random" ? TTS_VOICE_POOL[Math.floor(Math.random() * TTS_VOICE_POOL.length)] : k;
        speak(LANG === "en" ? "Hello! Let's practice together today." : "こんにちは。今日も頑張りましょう。", { voice: sampleVoice });
      } }, t))),
      el("div", { class: "level-desc" }, TTS_BROKEN
        ? "현재 서버에서 Google 음성을 불러올 수 없어 브라우저 음성으로 자동 전환된 상태예요. 위 버튼을 다시 눌러 재시도할 수 있어요."
        : "🎲 랜덤을 고르면 문장·수업마다 여러 원어민 목소리" + (LANG === "en" ? "(미국·영국·호주)" : "(남·녀 6명)") + "가 번갈아 나오며, 한 번 들은 문장은 기기에 캐시되어 즉시 재생돼요."),
    ] : [
      el("div", { class: "h" }, "브라우저 목소리"),
      el("div", { class: "voice-row", style: "margin-top:0" }, sel),
    ]),
    el("div", { class: "h" }, `하루 목표 점수 (현재 ${S.profile.dailyGoal}점)`),
    el("div", { class: "chips" }, [100, 200, 300, 500, 800].map((v) => el("button", { class: "chip" + (S.profile.dailyGoal === v ? " on" : ""), onclick: () => setDailyGoal(v) }, `${v}점`))),
    el("div", { class: "goal-row" }, goalIn, goalSave),
    el("div", { class: "voice-row", style: "margin-top:14px" }, `모델 ${S.model} · 오늘 $${S.cost.today.toFixed(3)} · 이번 달 $${S.cost.month.toFixed(2)}` + (S.tts ? ` · Google 음성 ${Math.round(S.tts.used / 1000)}천 / ${S.tts.cap / 10000}만 자` : "")),
    el("button", { class: "primary", style: "margin-top:14px", onclick: closeModal }, "완료")
  );
  $("#modal").hidden = false;
  if (wasSettings) sheet.scrollTop = prevScroll;
}

// ---------- 홈 ----------
function ring(val, max, dark = false) {
  const r = 27, c = 2 * Math.PI * r, p = Math.min(1, val / max);
  return svgEl(`<svg class="ring" viewBox="0 0 64 64">` +
    `<circle cx="32" cy="32" r="${r}" fill="none" stroke="${dark ? "rgba(255,255,255,0.18)" : "#e5e8f0"}" stroke-width="6.5"/>` +
    `<circle cx="32" cy="32" r="${r}" fill="none" stroke="${p >= 1 ? "#34d399" : dark ? (LANG === "en" ? "#fb923c" : "#60a5fa") : (LANG === "en" ? "#ea580c" : "#1e5bff")}" stroke-width="6.5" stroke-linecap="round" stroke-dasharray="${c * p} ${c}" transform="rotate(-90 32 32)"/>` +
    `<text x="32" y="37" text-anchor="middle" font-size="14" font-weight="800" fill="${dark ? "#ffffff" : "#111827"}">${Math.round(p * 100)}%</text></svg>`);
}

// 영상 자막으로 수업 시작하는 칸(회화 탭의 접힌 칸에서 씀)
function videoStartArea() {
    const ta = el("textarea", { class: "paste", rows: 7, lang: LANG, placeholder: "유튜브에서 「…더보기 → 스크립트 표시」를 열고 자막을 통째로 복사해 붙여 넣으세요. 예능·드라마 자막도 됩니다." });
    const ti = el("input", { class: "paste-title", placeholder: "영상 제목 (없어도 됨)" });
    const yt = (q) => "https://www.youtube.com/results?search_query=" + encodeURIComponent(q);
    const FIND = LANG === "en" ? [
      ["일상 브이로그", "day in my life vlog english subtitles"],
      ["시트콤·드라마 클립", "sitcom funny scenes english subtitles"],
      ["토크쇼·인터뷰", "late night talk show interview clip"],
      ["TED 강연 (짧은 영상)", "TED talk short english"],
      ["IT·테크 리뷰", "tech review english"],
      ["직장인 공감·스킷", "office comedy skit english"],
    ] : [
      ["브이로그 (사회인 일상)", "社会人 vlog 一人暮らし 休日"],
      ["예능 토크 클립", "トーク バラエティ 公式 切り抜き"],
      ["유튜버 그룹 (東海オンエア)", "東海オンエア"],
      ["잡학 토크 (ゆる言語学ラジオ)", "ゆる言語学ラジオ"],
      ["경제 뉴스 (テレ東BIZ)", "テレ東BIZ"],
      ["회사원 공감 콩트", "サラリーマン あるある コント"],
    ];
    return el("div", {},
      el("div", { class: "sub-h" }, "① 영상 없이: AI가 대본을 지어 들려줘요"),
      el("div", { class: "gen-grid" }, [{ key: "random", name: "아무거나" }, ...M.STYLES].map((st) =>
        el("button", { class: "gen tile", onclick: () => start("video", null, { scriptStyle: st.key }) }, el("b", {}, st.name), el("span", {}, "새 대본 듣고 대화"), el("i", { class: "tile-emoji" }, tileEmoji(st.key))))),
      el("div", { class: "sub-h" }, "② 진짜 영상으로: 찾아서 자막 붙여 넣기"),
      el("div", { class: "find" }, FIND.map(([t, q]) => el("a", { href: yt(q), target: "_blank", rel: "noopener" }, t, " ↗"))),
      el("div", { class: "level-desc", style: "margin-bottom:8px" }, "영상 아래 「…더보기 → 스크립트 표시」를 열고 자막을 길게 눌러 전부 복사해 오세요. PC 가 편해요."),
      ti, ta,
      el("button", { class: "primary", onclick: () => start("video", null, { transcript: ta.value, videoTitle: ti.value }) }, "이 자막으로 수업 시작"),
      el("div", { class: "level-desc" }, "자막에서 쓸 만한 표현 10개와 따라 말할 대사 5개를 뽑은 뒤, 그 영상 이야기로 대화해요."));
}
function renderHome() {
  const root = $("#view-home");
  holdScroll(root, "home");
  const rk = S.rank;
  const toNext = rk.next ? rk.next - S.xp : 0;
  const pct = rk.next ? ((S.xp - rk.from) / (rk.next - rk.from)) * 100 : 100;
  const goal = S.profile.dailyGoal;
  const maxDay = Math.max(goal, ...S.last14.map((d) => d.xp));
  const spSt = getSpokenStats();

  // 통합 학원 패스 카드 (등급 + 연속 출석 + 오늘 목표 링 + 말한 문장 수 + 2주 출석 막대 1장 통합)
  const idcard = el("div", { class: "card idcard idcard-pass" },
    el("div", { class: "id-pass-row" },
      el("div", { class: "id-pass-main" },
        el("div", { class: "id-sub" }, `🔥 ${S.streak}일 연속 출석 · ${rk.name}`),
        el("div", { class: "id-rank" }, S.todayXp >= goal ? "오늘 목표 달성! 🎉" : `오늘 ${S.todayXp} / ${goal}점`),
        el("div", { class: "id-sub", style: "margin-top:3px" }, `🗣️ 오늘 ${spSt.today}문장 발화 · 누적 ${S.xp.toLocaleString()}점`)),
      ring(S.todayXp, goal, true)),
    el("div", { class: "xpbar", style: "margin:12px 0 6px" }, el("i", { style: `width:${pct}%` })),
    el("div", { class: "id-foot" },
      el("span", {}, rk.next ? `${rk.nextName}까지 ${toNext.toLocaleString()}점` : "최고 반 달성"),
      el("span", {}, `누적 ${spSt.total}문장`)),
    el("div", { class: "days days-dark" }, S.last14.map((d) => el("i", { class: (d.xp > 0 ? "on" : "") + (d.date === S.today ? " today" : ""), style: `height:${Math.max(4, (d.xp / maxDay) * 28)}px`, title: `${d.date} ${d.xp}점` })))
  );

  const cont = S.current ? el("button", { class: "challenge", onclick: openTalkLive },
    el("span", { class: "ico" }, "▶"), el("div", {}, el("b", {}, "하던 수업 이어 하기"), el("span", {}, S.current.scenario?.title || M.MODES[S.current.mode].name))) : null;

  const nd = S.course?.v === 2 ? S.course.plan.find((d) => !S.course.done[d.n]) : null;
  const wsH = S.course?.v === 2 ? weekStats(S.course) : null;
  const courseCard = el("button", { class: "challenge course-cta", onclick: () => switchView("course") },
    el("span", { class: "ico" }, "📅"),
    el("div", {}, el("b", {}, !S.course ? `${LNAME} 코스 시작하기` : S.course.v !== 2 ? "코스 방식이 바뀌었어요 · 주 횟수 정하기" : nd ? `${S.course.name} ${nd.n}회차${nd.test ? " 주간 시험" : ""} · 이번 주 ${wsH.now}/${S.course.perWeek}` : `${S.course.name} 4주 끝 · 진단 보기`),
      el("span", {}, !S.course ? "진단 시험으로 반을 정하고 주 몇 회 목표로" : nd ? `${nd.theme_ko} · ${nd.pattern}` : "처음 점수와 견줘 보세요")));
  const challenge = el("button", { class: "challenge", onclick: () => start("talk", "random") },
    el("span", { class: "ico" }, "🎲"),
    el("div", {}, el("b", {}, "오늘의 랜덤 도전"), el("span", {}, "상황과 반전을 무작위로 뽑아요. 무엇이 나올지 몰라요.")));

  const modes = el("div", { class: "modes" }, Object.entries(M.MODES).map(([k, m]) =>
    el("button", { class: "mode" + (pick.mode === k ? " on" : ""), onclick: () => { pick.mode = k; renderHome(); } }, el("b", {}, m.name), el("span", {}, m.desc))));

  const levels = el("div", {},
    el("div", { class: "levels" }, M.LEVELS.map((l) => el("button", { class: pick.level === l.n ? "on" : "", onclick: () => setLevel(l.n) }, l.n))),
    el("div", { class: "level-desc" }, M.LEVELS[pick.level - 1].name + " · 답 " + M.LEVELS[pick.level - 1].minLen + "자 이상 목표"));

  let startArea;
  if (pick.mode === "talk") {
    const cats = [...new Set(M.SCENARIOS.map((s) => s.cat))];
    if (!cats.includes(pick.cat)) pick.cat = cats[0];
    startArea = el("div", {},
      el("div", { class: "gen-grid" }, [{ key: "random", name: "아무거나" }, ...M.STYLES].map((st) =>
        el("button", { class: "gen tile", onclick: () => start("talk", "gen:" + st.key) }, el("b", {}, st.name), el("span", {}, st.key === "random" ? "분위기까지 무작위" : "매번 새 장면"), el("i", { class: "tile-emoji" }, tileEmoji(st.key))))),
      el("details", { class: "fixed-scenes" }, el("summary", {}, `기본 상황 ${M.SCENARIOS.length}가지에서 고르기`),
      el("div", { class: "chips" }, cats.map((c) => el("button", { class: "chip" + (pick.cat === c ? " on" : ""), onclick: () => { pick.cat = c; renderHome(); } }, c))),
      el("div", { class: "scenes" }, M.SCENARIOS.filter((s) => s.cat === pick.cat).map((s) =>
        el("button", { class: "scene tile", onclick: () => start("talk", s.id) }, el("small", {}, s.cat), el("b", {}, s.title), el("span", {}, "목표: " + s.goal), el("i", { class: "tile-emoji" }, tileEmoji(s.id)))))));
  } else if (pick.mode === "video") {
    startArea = videoStartArea();
  } else {
    startArea = el("button", { class: "primary", onclick: () => start(pick.mode) }, `${M.MODES[pick.mode].name} 시작`);
  }

  // 개인 기록
  const best = (mode) => { const a = S.sessions.filter((s) => s.mode === mode); return a.length ? Math.max(...a.map((s) => s.avg)) : null; };
  const grads = S.weak.filter((w) => w.mastered).length;
  const open = S.weak.length - grads;
  const stats = el("div", { class: "stats" },
    el("div", { class: "stat" }, el("b", {}, best("talk") ?? "-"), el("span", {}, "회화 최고 평균")),
    el("div", { class: "stat" }, el("b", {}, S.sessions.length ? Math.max(...S.sessions.map((s) => s.bestCombo || 0)) : "-"), el("span", {}, "최장 콤보")),
    el("div", { class: "stat" }, el("b", {}, `${grads}/${S.weak.length}`), el("span", {}, `약점 졸업 (남은 ${open})`)));

  const regName = (REGISTERS.find(([k]) => k === pick.register) || REGISTERS[0])[1];
  const setBar = el("button", { class: "set-bar", onclick: openSettingsModal },
    el("div", { class: "sb-main" },
      el("b", {}, "⚙️ 소리·말투·목표 설정"),
      el("span", {}, `${regName} · ${speedMul()}× · ${envOf().name} · 자막 ${showSub ? "항상" : "가림"}${autoSend ? " · 자동전송" : ""} · 목표 ${goal}점`)),
    el("em", {}, "바꾸기 ›"));

  // 종합 어학원 4대 핵심 허브 (홈 전면 2×2 배치: 듣기·읽기 / 단어장·시험 / 1:1 회화 / 코스·집중 스피킹)
  const listenCnt = (S.listenings || []).length;
  const readCnt = (S.readings || []).length;
  const academyGrid = el("div", { class: "acad-grid" },
    el("button", { class: "acad-card", onclick: () => switchView("read") },
      el("div", { class: "ac-top" }, el("span", { class: "ac-ico" }, "🎧"), el("span", { class: "ac-tag" }, `듣${listenCnt}·읽${readCnt}`)),
      el("b", {}, "듣기 · 읽기"),
      el("span", {}, "AI 상황 맞춤 청해 · 소리 낭독")),
    el("button", { class: "acad-card", onclick: () => switchView("weak") },
      el("div", { class: "ac-top" }, el("span", { class: "ac-ico" }, "📒"), el("span", { class: "ac-tag" }, "하루 20개")),
      el("b", {}, "복습함"),
      el("span", {}, "배운 말을 잊을 만할 때 다시 · 단추 하나")),
    el("button", { class: "acad-card", onclick: openTalkHome },
      el("div", { class: "ac-top" }, el("span", { class: "ac-ico" }, "💬"), el("span", { class: "ac-tag" }, `${S.sessions.length}회`)),
      el("b", {}, "1:1 자유 회화"),
      el("span", {}, "장면을 골라 AI와 대화")),
    el("button", { class: "acad-card", onclick: () => switchView("course") },
      el("div", { class: "ac-top" }, el("span", { class: "ac-ico" }, LANG === "en" ? "📝" : "⚡"), el("span", { class: "ac-tag" }, nd ? `${nd.n}회차` : "정규반")),
      el("b", {}, LANG === "en" ? "집중 스피킹 · 토익" : "집중 스피킹 · 코스"),
      el("span", {}, LANG === "en" ? "직강·스피킹·Part 2~7·Q&A" : "문형 수업·바꿔 말하기·Q&A")));

  const lastSess = S.sessions.length ? S.sessions[S.sessions.length - 1] : null;
  const recentLogBar = lastSess ? el("button", { class: "recent-log-bar", onclick: () => openLog(lastSess) },
    el("div", {},
      el("b", {}, `📝 직전 AI 수업 다시 보기 · ${lastSess.title}`),
      el("span", {}, `${lastSess.date} · 평균 ${lastSess.avg}점 · 교정·모범 문장 복습`)),
    el("span", { class: "mini" }, "기록 ›")) : null;

  put(root, 
    idcard,
    !S.hasKey ? el("div", { class: "err-msg", style: "margin-left:0" }, ".env 에 ANTHROPIC_API_KEY 가 없어서 수업을 할 수 없어요.") : null,
    courseCard, cont,
    el("div", { class: "h" }, "🎓 어학원 4대 영역 균형 학습"),
    // 홈은 오늘 할 것과 네 갈래 들머리만. 자유 회화를 고르는 것(장면·단계·영상 수업·직전 수업 다시 보기)은 회화 탭 한 곳으로 모음(사용자 평 12/2: 겹치면 과감하게 없애도 됨)
    academyGrid, setBar
  );
}

async function setLevel(n) {
  pick.level = n;
  renderHome();
  try { S = { ...S, ...(await api("/api/profile", { method: "POST", body: JSON.stringify({ level: n }) })) }; } catch {}
}

// ---------- 수업 ----------
async function start(mode, scenarioId, extra = {}) {
  if (mode === "video" && !extra.scriptStyle && (extra.transcript || "").trim().length < 80) { toast("자막을 붙여 넣어 주세요."); return; }
  if (busy) return;
  if (S.current && !confirm("하던 수업이 있어요. 끝내고 새로 시작할까요?")) return;
  if (S.current) await endLesson(true);
  busy = true;
  stopSpeak();
  PG = { fb: false, stage: "fix", tried: false };
  retryTarget = null;
  PG_SPOKEN = "";
  showReview(false);
  // 소리 재생은 사용자가 누른 직후여야 막히지 않는다(모바일). 빈 소리로 길을 열어 둔다.
  unlockAudio();
  TALK_HUB = false;
  S.current = { mode, level: pick.level, scenario: scenarioId && scenarioId !== "random" ? M.SCENARIOS.find((s) => s.id === scenarioId) || null : null, missions: [], combo: 0, score: 0, display: [] };
  switchView("lesson");
  renderLessonHead();
  const feed = $("#feed");
  feed.replaceChildren(thinkingEl(mode === "video" ? (extra.scriptStyle ? "대본을 쓰는 중 (20~30초)" : "영상 자막을 정리하는 중 (10~20초)") : String(scenarioId).startsWith("gen:") ? "새 상황을 만드는 중" : "수업 준비 중"));
  try {
    const r = await streamApi("/api/session/start", { mode, scenarioId, level: pick.level, register: pick.register, ...extra }, (reply) => playReply(reply));
    S.current = r.session;
    renderLesson();
  } catch (err) {
    const fromCourse = String(scenarioId || "").startsWith("course:") || !!CR?.inTalk;
    if (CR?.inTalk) { CR.inTalk = false; saveCR(); }
    S.current = null;
    renderLesson();
    feed.replaceChildren(
      el("div", { class: "err-msg", style: "margin-left:0" }, err.message),
      el("div", { class: "row-btns", style: "margin-top:10px" },
        el("button", { class: "secondary", onclick: () => { if (fromCourse) { COURSE_AWAY = false; switchView("course"); } else switchView("home"); } }, fromCourse ? "← 코스로 돌아가기" : "← 홈으로"),
        el("button", { class: "primary", style: "margin-top:0", onclick: () => { if (fromCourse && CR) { CR.inTalk = true; saveCR(); } start(mode, scenarioId, extra); } }, "🔄 다시 시도")));
  } finally { busy = false; }
}

function thinkingEl(text = "") {
  return el("div", { class: "thinking" }, el("i"), el("i"), el("i"), " ", text);
}

const lessonFaceOn = () => getPref("lessonFace", "1") === "1";
// 회화 탭은 늘 「회화 홈」(무엇을 하는 곳인지 + 장면 고르기)부터 보여 줌. 하던 대화가 있으면 그 화면 맨 위의 「이어하기」 카드로 들어감.
// 예전에는 하던 대화가 남아 있으면 탭을 누르자마자 그 대화로 들어가서 고르는 화면이 아예 안 보였음(사용자 지적 12/2: 「회화의 홈 같은 건 없나, 선택권 없이 아무거나 하는 건가」)
let TALK_HUB = true;
function openTalkHome() { TALK_HUB = true; switchView("lesson"); }
function openTalkLive() { TALK_HUB = false; switchView("lesson"); }
function renderLessonHead() {
  const c = TALK_HUB ? null : S.current;
  const head = $("#lessonHead");
  LESSON_COACH_CTRL = null;
  const oldDockSt = $("#enDockStarters");
  if (!c) { head.replaceChildren(); oldDockSt?.remove(); return; }
  // 영어 입문·기초(Lv 1~2) 미니 회화/자유 회화: AI 마지막 질문에 맞는 '🛟 답변 시작 뼈대 칩' 자동 제공
  const dock = $("#dock");
  if (dock && LANG === "en" && (c.level || 1) <= 2) {
    const lastAi = [...(c.display || [])].reverse().find((x) => x.role === "ai");
    if (lastAi?.reply_ja) {
      const chips = enStarterChips(lastAi.reply_ja, lastAi.next?.model || "");
      const bar = el("div", { id: "enDockStarters", class: "en-dock-starters" },
        el("span", { class: "esr-lb" }, "🛟 답변 시작"),
        ...chips.map((st) => el("button", {
          type: "button",
          class: "esr-chip",
          lang: "en",
          title: "눌러서 입력창에 시작 뼈대 넣기",
          onclick: () => {
            const clean = st.replace(/\.+$/, "").replace(/\[[^\]]+\]/g, "").trim();
            const inp = $("#input");
            if (inp) { inp.value = clean + " "; inp.focus(); autoGrow(); }
            speak(clean, { slow: true });
          },
        }, st)));
      if (oldDockSt) oldDockSt.replaceWith(bar);
      else dock.prepend(bar);
    } else {
      oldDockSt?.remove();
    }
  } else {
    oldDockSt?.remove();
  }
  const lv = M.LEVELS[c.level - 1];
  const faceOn = false; // 상대 얼굴 띠는 화면만 차지해서 뺌(상대 이름은 차례 줄에 나옴)
  // 머리를 줄임(사용자 평 12/2: 「들어가면 뭐가 뭔지 너무 복잡하고 나가는 방법도 복잡하다」).
  // 나가는 길은 「나가기」 하나(누르면 끝내고 결과 보기 / 나중에 이어서 하기). 할 일은 지금 것 한 줄만 보이고 누르면 전부 펼쳐짐
  const goals = c.goals || [];
  const curGoal = goals.find((g) => !g.done);
  const doneN = goals.filter((g) => g.done).length;
  const goalBox = goals.length || (c.missions || []).length
    ? el("details", { class: "lh-goalbox", open: LH_GOAL_OPEN, ontoggle: (ev) => { LH_GOAL_OPEN = ev.target.open; } },
        el("summary", {},
          el("span", { class: "lh-goal-tag" }, goals.length ? `🎯 할 일 ${Math.min(doneN + 1, goals.length)}/${goals.length}` : "🎯 도전"),
          el("b", {}, curGoal ? curGoal.text_ko : goals.length ? "다 했어요. 끝내기를 누르면 결과가 나와요" : "눌러서 보기"),
          el("i", {}, "▾")),
        goals.length ? el("div", { class: "goals" }, goals.map((g, i) => el("span", { class: "goal" + (g.done ? " done" : "") }, `${g.done ? "✓" : i + 1} ${g.text_ko}`))) : null,
        (c.missions || []).length ? el("div", { class: "missions" }, c.missions.map((m) =>
          el("span", { class: "mission" + (m.n >= m.goal ? " done" : "") }, (m.n >= m.goal ? "✓ " : "") + m.text, m.goal > 1 ? el("em", {}, `${Math.min(m.n, m.goal)}/${m.goal}`) : null))) : null)
    : null;
  let coachNode = null;
  if (faceOn) {
    const lastMe = [...(c.display || [])].reverse().find((x) => x.role === "me");
    const initMood = AP.playing ? "ask" : lastMe?.feedback?.verdict === "natural" ? "smile" : "listen";
    LESSON_COACH_CTRL = coachVideoFrame({
      coach: activeCoach(),
      mood: initMood,
      compact: true,
      onSwitchCoach: () => {},
    });
    coachNode = LESSON_COACH_CTRL.el;
  }
  head.replaceChildren(
    el("div", { class: "lh-row" },
      el("div", { class: "lh-title" },
        el("b", {}, c.scenario ? c.scenario.title : M.MODES[c.mode].name),
        el("span", {}, (c.scenario ? "목표: " + c.scenario.goal + " · " : "") + lv.name + (c.twist ? " · 반전: " + c.twist : "") + (c.cost ? ` · 이번 수업 $${c.cost.toFixed(3)}` : ""))),
      el("button", { class: "lh-end", title: "대화를 끝내고 결과 보기", onclick: () => $("#endBtn").click() }, "끝내기")),
    ...[coachNode, goalBox].filter(Boolean));
  // 다른 화면들과 같은 자리(맨 왼쪽 위)에 「뒤로」: 대화는 그대로 두고 회화 홈(코스에서 왔으면 코스)으로
  head.querySelector(".lh-row")?.prepend(el("button", { class: "back-btn lh-back", onclick: () => { if (CR?.inTalk) { COURSE_AWAY = false; switchView("course"); } else openTalkHome(); } }, CR?.inTalk ? "‹ 코스" : "‹ 회화 홈"));
}
let LH_GOAL_OPEN = false, LH_EXIT_OPEN = false;

// ---------- 한 장씩 보기: ① 상대 말 → (내 답) → ② 바로 교정 → ③ 고쳐 말하기·발음 확인 → 다음 장 ----------
let LV = localStorage.getItem("lessonView") || "page"; // page | chat
let PG = { fb: false, stage: "fix", tried: false };     // fb: 방금 내 답의 교정 장을 보여 줄 차례
function setLessonView(v) {
  LV = v;
  localStorage.setItem("lessonView", v);
  if (v === "page" && !PG.fb) retryTarget = null;
  renderLesson();
}

// ---------- 발음 정규화 & 비교 엔진 (가타카나↔히라가나, 한자↔가나 혼합, 영어 축약형·숫자 보정) ----------
const toHira = (s) => String(s || "")
  .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
  .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

const JA_KANA_MAP = [
  ["下さい", "ください"], ["出来る", "できる"], ["出来", "でき"], ["有難う", "ありがとう"],
  ["宜しく", "よろしく"], ["是非", "ぜひ"], ["丁度", "ちょうど"], ["沢山", "たくさん"],
  ["暫く", "しばらく"], ["漸く", "ようやく"], ["殆ど", "ほとんど"], ["既に", "すでに"],
  ["直ぐ", "すぐ"], ["兎に角", "とにかく"], ["其れ", "それ"], ["此れ", "これ"], ["何時も", "いつも"],
  ["綺麗", "きれい"], ["美味しい", "おいしい"], ["可愛い", "かわいい"], ["一緒", "いっしょ"],
  ["大丈夫", "だいじょうぶ"], ["色々", "いろいろ"], ["時々", "ときどき"], ["勿論", "もちろん"],
  ["挨拶", "あいさつ"], ["本当", "ほんとう"], ["全然", "ぜんぜん"], ["絶対", "ぜったい"],
];
const KANJI_RE = /[\u4e00-\u9fff々〆ヵヶ]/;
const KANJI_RUN_RE = /[\u4e00-\u9fff々〆ヵヶ]+|[^\u4e00-\u9fff々〆ヵヶ]+/g;
const KANJI_NUM_RE = /[\u4e00-\u9fff々〆ヵヶ0-9]/;
const KANJI_NUM_RUN_RE = /[\u4e00-\u9fff々〆ヵヶ0-9]+|[^\u4e00-\u9fff々〆ヵヶ0-9]+/g;

// 일본어 한자 숫자(十二, 二万五千, 二〇二六 등) 및 시각 표기(12:00, 12:30) -> 아라비아 숫자 통일
const JA_DIGIT_VAL = { "〇": 0, "零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
const JA_SMALL_UNIT = { "十": 10, "百": 100, "千": 1000 };
const JA_BIG_UNIT = { "万": 10000, "億": 100000000 };
const JA_NUM_RUN_RE = /[0-9〇零一二三四五六七八九十百千万億]+/g;

function parseJaNumRun(run) {
  if (/^[0-9]+$/.test(run)) return run;
  if (!/[十百千万億]/.test(run)) {
    return run.replace(/[〇零一二三四五六七八九]/g, (c) => String(JA_DIGIT_VAL[c]));
  }
  let total = 0, sec = 0, num = 0, hasNum = false;
  for (let i = 0; i < run.length; i++) {
    const ch = run[i];
    if (ch >= "0" && ch <= "9") {
      let j = i;
      while (j < run.length && run[j] >= "0" && run[j] <= "9") j++;
      num = Number(run.slice(i, j));
      hasNum = true;
      i = j - 1;
    } else if (ch in JA_DIGIT_VAL) {
      num = hasNum ? num * 10 + JA_DIGIT_VAL[ch] : JA_DIGIT_VAL[ch];
      hasNum = true;
    } else if (ch in JA_SMALL_UNIT) {
      sec += (hasNum ? num : 1) * JA_SMALL_UNIT[ch];
      num = 0;
      hasNum = false;
    } else if (ch in JA_BIG_UNIT) {
      const part = sec + (hasNum ? num : 0);
      total += (part || 1) * JA_BIG_UNIT[ch];
      sec = 0;
      num = 0;
      hasNum = false;
    }
  }
  return String(total + sec + (hasNum ? num : 0));
}

function applyJaKanaMap(s) {
  let x = toHira(s).toLowerCase();
  for (const [k, v] of JA_KANA_MAP) x = x.split(k).join(v);
  return x;
}

function normJaRaw(s) {
  return applyJaKanaMap(s).replace(/[\s、。，．・「」『』（）()！？!?…ー〜\-—'’",./:：]/g, "");
}

function normJaStr(s) {
  return applyJaKanaMap(s)
    .replace(/(\d{1,2})[:：]00(?![0-9])/g, "$1時")
    .replace(/(\d{1,2})[:：]([0-5]\d)(?![0-9])/g, "$1時$2分")
    .replace(JA_NUM_RUN_RE, parseJaNumRun)
    .replace(/[\s、。，．・「」『』（）()！？!?…ー〜\-—'’",./:：]/g, "");
}

const EN_CONTRACT = [
  [/\bi'm\b/g, "i am"], [/\byou're\b/g, "you are"], [/\bwe're\b/g, "we are"], [/\bthey're\b/g, "they are"],
  [/\bhe's\b/g, "he is"], [/\bshe's\b/g, "she is"], [/\bit's\b/g, "it is"], [/\bthat's\b/g, "that is"],
  [/\bthere's\b/g, "there is"], [/\bwhat's\b/g, "what is"], [/\blet's\b/g, "let us"],
  [/\bcan't\b/g, "cannot"], [/\bwon't\b/g, "will not"], [/\bdon't\b/g, "do not"], [/\bdoesn't\b/g, "does not"],
  [/\bdidn't\b/g, "did not"], [/\bisn't\b/g, "is not"], [/\baren't\b/g, "are not"], [/\bwasn't\b/g, "was not"],
  [/\bweren't\b/g, "were not"], [/\bhaven't\b/g, "have not"], [/\bhasn't\b/g, "has not"], [/\bhadn't\b/g, "had not"],
  [/\bwouldn't\b/g, "would not"], [/\bcouldn't\b/g, "could not"], [/\bshouldn't\b/g, "should not"],
  [/\bi've\b/g, "i have"], [/\byou've\b/g, "you have"], [/\bwe've\b/g, "we have"], [/\bthey've\b/g, "they have"],
  [/\bi'll\b/g, "i will"], [/\byou'll\b/g, "you will"], [/\bwe'll\b/g, "we will"], [/\bthey'll\b/g, "they will"],
  [/\bi'd\b/g, "i would"], [/\byou'd\b/g, "you would"], [/\bgonna\b/g, "going to"], [/\bwanna\b/g, "want to"],
];
const EN_NUMS = { 0: "zero", 1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten", 11: "eleven", 12: "twelve", 13: "thirteen", 14: "fourteen", 15: "fifteen", 16: "sixteen", 17: "seventeen", 18: "eighteen", 19: "nineteen", 20: "twenty" };

function normEnTokens(s) {
  let x = String(s || "").toLowerCase().replace(/[’‘]/g, "'");
  for (const [re, rep] of EN_CONTRACT) x = x.replace(re, rep);
  return x.replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).map((w) => EN_NUMS[w] || w);
}

// target(한자·숫자 포함)과 reading(히라가나)을 대조해 한자/숫자 덩어리 -> 히라가나 매핑 추출 (한자 숫자↔아라비아 숫자 별칭 포함)
function extractKanjiReadings(target, reading) {
  const t = normJaRaw(target), r = normJaRaw(reading);
  if (!t || !r || t === r) return [];
  const parts = t.match(KANJI_NUM_RUN_RE) || [];
  const map = [];
  const seen = new Set();
  const add = (k, v) => { if (k && v && !seen.has(k)) { seen.add(k); map.push([k, v]); } };
  let ri = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!KANJI_NUM_RE.test(p)) {
      const idx = r.indexOf(p, ri);
      if (idx >= 0) ri = idx + p.length;
      continue;
    }
    const nextAnchor = parts[i + 1];
    let end = r.length;
    if (nextAnchor && !KANJI_NUM_RE.test(nextAnchor)) {
      const idx = r.indexOf(nextAnchor, ri + 1);
      if (idx > ri) end = idx;
    }
    const rd = r.slice(ri, end);
    if (rd) {
      add(p, rd);
      const pn = normJaStr(p);
      if (pn && pn !== p) add(pn, rd);
    }
    ri = end;
  }
  return map.sort((a, b) => b[0].length - a[0].length);
}
function applyReadings(s, map) {
  let x = normJaStr(s);
  for (const [k, v] of map) x = x.split(k).join(v);
  return x;
}
function lcsSeq(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const hit = new Array(a.length).fill(false);
  for (let i = 0, j = 0; i < a.length && j < b.length;) { if (a[i] === b[j]) { hit[i] = true; i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++; }
  return hit;
}
function similarity(a, b, aReading = "") {
  if (LANG === "en") {
    const ta = normEnTokens(a), tb = normEnTokens(b);
    if (!ta.length) return 0;
    const hit = lcsSeq(ta, tb).filter(Boolean).length;
    return Math.round((2 * hit / (ta.length + tb.length)) * 100);
  }
  const map = aReading ? extractKanjiReadings(a, aReading) : [];
  const a1 = [...normJaStr(a)], b1 = [...normJaStr(b)];
  const p1 = a1.length ? Math.round((2 * lcsSeq(a1, b1).filter(Boolean).length / (a1.length + b1.length)) * 100) : 0;
  if (!aReading) return p1;
  const a2 = [...normJaStr(aReading)], b2 = [...applyReadings(b, map)];
  const p2 = a2.length ? Math.round((2 * lcsSeq(a2, b2).filter(Boolean).length / (a2.length + b2.length)) * 100) : 0;
  return Math.max(p1, p2);
}

// ---------- 말하기 통과 판정 ----------
// 일치율(%)만 보면 「行きません」 자리에 「出ません」을 말해도 글자가 대부분 같아 86%로 통과했다.
// 그래서 비율과 함께 「빠진 자리」를 본다: 모범에서 두 글자(영어는 내용어 한 낱말) 이상 이어서 빠지면 다른 말을 한 것.
const EN_FUNC = new Set("a an the to of in on at for and or but is am are was were be do does did i you he she it we they my your his her its our their this that".split(" "));
const JA_PARTICLES = new Set([..."がをにでともの"]); // は·へ 는 인식이 わ·え 로 적기도 해서 뺌
function runsOf(bools) { let max = 0, cur = 0, n = 0; for (const b of bools) { if (!b) { cur++; n++; if (cur > max) max = cur; } else cur = 0; } return { max, n }; }
const EN_CAP_COMMON = new Set("i monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december english korean korea japanese japan american america mr mrs ms dr ok tv".split(" "));
function enNameTokens(target) {
  const out = new Set();
  const raw = String(target || "").replace(/[’‘]/g, "'");
  const re = /[A-Za-z][A-Za-z'-]*/g;
  let m, first = true;
  while ((m = re.exec(raw))) {
    const w = m[0];
    const startOfSentence = first || /[.!?]["')\]]*\s*$/.test(raw.slice(0, m.index));
    first = false;
    if (startOfSentence || !/^[A-Z][a-z]/.test(w)) continue;
    const low = w.toLowerCase().replace(/'s$/, "");
    if (EN_CAP_COMMON.has(low)) continue;
    for (const tk of normEnTokens(low)) out.add(tk);
  }
  return out;
}
function judgeSpeech(target, said, reading = "", base = 75) {
  said = String(said || "");
  if (!said.trim()) return { ok: false, pct: 0, why: "" };
  if (LANG === "en") {
    const t = normEnTokens(target), h = normEnTokens(said);
    if (!t.length) return { ok: false, pct: 0, why: "" };
    const hitT = lcsSeq(t, h), hitH = lcsSeq(h, t);
    // 사람 이름·고유명사(문장 중간의 대문자 낱말: Min, Jisoo, Seoul)는 음성 인식이 다른 낱말로 적기 쉬움(Min → mean).
    // 그 자리는 무엇으로 들렸든 맞은 것으로 봄(사용자 지적 12/2). 요일·달 이름은 평범한 낱말이라 그대로 견줌
    const names = enNameTokens(target);
    if (names.size) {
      let matched = 0;
      for (let i = 0; i < t.length; i++) {
        if (hitT[i]) { matched++; continue; }
        if (!names.has(t[i])) continue;
        hitT[i] = true;
        // 들은 쪽에서 같은 자리(앞에서 맞은 낱말 수가 같은 곳)의 안 맞은 낱말을 두 개까지 그 이름으로 침
        let seen = 0, j = 0;
        while (j < h.length && seen < matched) { if (hitH[j]) seen++; j++; }
        for (let k = 0; k < 2 && j < h.length && !hitH[j]; k++, j++) hitH[j] = true;
      }
    }
    const pct = Math.round((2 * hitT.filter(Boolean).length / (t.length + h.length)) * 100);
    const missed = t.filter((_, i) => !hitT[i]);
    const content = missed.filter((w) => !EN_FUNC.has(w));
    const slack = Math.floor(t.length / 8);
    const ok = pct >= base && content.length === 0 && missed.length <= slack && runsOf(hitH).n <= 1 + slack;
    return { ok, pct, why: ok ? "" : content.length ? `「${content.slice(0, 3).join(", ")}」가 다르게 들렸어요` : "" };
  }
  const strip = (x) => normJaStr(x);
  const map = reading ? extractKanjiReadings(target, reading) : [];
  // 읽기(히라가나)끼리 견준 것과 글자 그대로 견준 것 가운데 나은 쪽(말한 쪽에 모범에 없는 한자가 섞여도 억울하지 않게)
  const tries = [];
  if (reading) tries.push([[...strip(reading)], [...applyReadings(said, map)]]);
  tries.push([[...strip(target)], [...strip(said)]]);
  let best = null;
  const isKanji = (c) => /[一-鿿㐀-䶿々]/.test(c);
  for (const [ti, [t, h]] of tries.entries()) {
    if (!t.length) continue;
    const hitT = lcsSeq(t, h), hitH = lcsSeq(h, t);
    // 틈마다 살펴봄: 조사가 다른 조사로 바뀐 자리(に→が)는 한 글자라도 틀림.
    // 글자 그대로 견줄 때(마지막 시도)는 모범이 가나인데 인식이 한자로 적은 자리(いただ↔頂, こぼ↔零)를 같은 말로 봐 줌
    let particle = "";
    {
      let i = 0, j = 0;
      while (i < t.length || j < h.length) {
        if (i < t.length && j < h.length && hitT[i] && hitH[j] && t[i] === h[j]) { i++; j++; continue; }
        const i0 = i, j0 = j;
        while (i < t.length && !hitT[i]) i++;
        while (j < h.length && !hitH[j]) j++;
        const tg = t.slice(i0, i), hg = h.slice(j0, j);
        if (tg.length === 1 && hg.length === 1 && JA_PARTICLES.has(tg[0]) && JA_PARTICLES.has(hg[0])) particle ||= `조사 「${tg[0]}」가 「${hg[0]}」로 들렸어요`;
        else if (ti === tries.length - 1 && tg.length && hg.length && hg.every(isKanji) && !tg.some(isKanji) && tg.length <= hg.length * 3) {
          for (let k = i0; k < i; k++) hitT[k] = true;
          for (let k = j0; k < j; k++) hitH[k] = true;
        }
        if (i === i0 && j === j0) { i++; j++; }
      }
    }
    const pct = Math.round(((hitT.filter(Boolean).length + hitH.filter(Boolean).length) / (t.length + h.length)) * 100);
    const m = runsOf(hitT), x = runsOf(hitH);
    const allow = t.length <= 12 ? 1 : t.length <= 30 ? 2 : 3;
    const ok = !particle && pct >= base && m.max < 2 && x.max < 3 && m.n <= allow && x.n <= allow + 1;
    // 빠진 덩어리를 보여 줄 글
    let gap = "", cur = "";
    t.forEach((c, i) => { if (!hitT[i]) cur += c; else { if (cur.length > gap.length) gap = cur; cur = ""; } });
    if (cur.length > gap.length) gap = cur;
    const r = { ok, pct, why: ok ? "" : particle ? particle : gap.length >= 2 ? `「${gap}」 부분이 다르게 들렸어요` : m.n + x.n > allow ? "글자가 여러 군데 달라요" : "" };
    if (!best || (r.ok && !best.ok) || (r.ok === best.ok && r.pct > best.pct)) best = r;
  }
  return best || { ok: false, pct: 0, why: "" };
}

// 발음 확인: 모범 문장과 내가 말한 것(음성 인식)을 맞춰 들린 곳은 초록, 안 들린 곳은 빨강
// 일본어는 가타카나↔히라가나·한자↔가나 표기 차이를 자동 보정해 발음이 같으면 초록으로 표시한다.
function pronDiff(target, said, reading = "") {
  if (LANG === "en") {
    const raw = String(target || "").replace(/[^a-zA-Z0-9'’ ]/g, " ").split(/\s+/).filter(Boolean);
    const h = normEnTokens(said);
    // raw 각 낱말을 축약형 풀어 비교
    const units = raw.map((w) => ({ label: w, toks: normEnTokens(w) }));
    const flatT = units.flatMap((u) => u.toks);
    const flatHit = lcsSeq(flatT, h);
    let idx = 0;
    const hit = units.map((u) => {
      const slice = flatHit.slice(idx, idx + u.toks.length);
      idx += u.toks.length;
      return slice.length ? slice.every(Boolean) : true;
    });
    const pct = flatT.length ? Math.round((flatHit.filter(Boolean).length / flatT.length) * 100) : 0;
    const node = el("div", { class: "pron", lang: "en" }, raw.map((w, i) => el("span", { class: hit[i] ? "ok" : "miss" }, w + " ")));
    return { pct, node, missed: raw.filter((_, i) => !hit[i]) };
  }
  const cleanTarget = String(target || "").replace(/[\s、。，．・「」『』（）()！？!?…ー〜\-—'’",./]/g, "");
  const map = reading ? extractKanjiReadings(target, reading) : [];
  // 한자 숫자 덩어리(十二, 二万五千 등)를 한 단위로 묶어 아라비아 숫자(12, 25000)와 정확히 대조
  const rawUnits = cleanTarget.match(/[0-9０-９〇零一二三四五六七八九十百千万億]+|./g) || [];
  const rawNormArrs = rawUnits.map((u) => [...normJaStr(u)]);
  const flatRaw = rawNormArrs.flat();
  const hRaw = [...normJaStr(said)];
  const flatHitRaw = lcsSeq(flatRaw, hRaw);
  const pctRaw = flatRaw.length ? Math.round((flatHitRaw.filter(Boolean).length / flatRaw.length) * 100) : 0;
  let offRaw = 0;
  const hitRaw = rawNormArrs.map((arr) => {
    const sl = flatHitRaw.slice(offRaw, offRaw + arr.length);
    offRaw += arr.length;
    return arr.length ? sl.filter(Boolean).length / arr.length >= 0.7 : true;
  });

  if (reading && map.length) {
    // target 을 한자·숫자 덩어리 / 비한자 글자 조각으로 나누고 각각을 히라가나로 펼친 뒤, 히라가나 기준으로 대조
    const chunks = (cleanTarget.match(KANJI_NUM_RUN_RE) || []).flatMap((p) => (KANJI_NUM_RE.test(p) ? [p] : [...p]));
    const mapObj = new Map(map);
    const unitKana = chunks.map((ch) => {
      const k = KANJI_NUM_RE.test(ch) ? (mapObj.get(normJaStr(ch)) || mapObj.get(normJaRaw(ch)) || normJaStr(ch)) : normJaStr(ch);
      return [...k];
    });
    const flatK = unitKana.flat();
    const hK = [...applyReadings(said, map)];
    const flatHit = lcsSeq(flatK, hK);
    const pctK = flatK.length ? Math.round((flatHit.filter(Boolean).length / flatK.length) * 100) : 0;
    if (pctK >= pctRaw) {
      let off = 0;
      const chunkHit = unitKana.map((arr) => {
        const sl = flatHit.slice(off, off + arr.length);
        off += arr.length;
        return arr.length ? sl.filter(Boolean).length / arr.length >= 0.7 : true;
      });
      const node = el("div", { class: "pron", lang: "ja" }, chunks.map((c, i) => el("span", { class: chunkHit[i] ? "ok" : "miss" }, c)));
      return { pct: pctK, node, missed: chunks.filter((_, i) => !chunkHit[i]) };
    }
  }
  const node = el("div", { class: "pron", lang: "ja" }, rawUnits.map((c, i) => el("span", { class: hitRaw[i] ? "ok" : "miss" }, c)));
  return { pct: pctRaw, node, missed: rawUnits.filter((_, i) => !hitRaw[i]) };
}

// ---------- 내 발음 녹음 재생 ----------
const MY_AUDIO_URLS = [];
const MY_TURN_AUDIO = new Map(); // 수업 중 내가 말한 문장 -> 녹음 URL
let MY_AUDIO_EL = null;
let MY_AUDIO_BTN = null;
function keepAudioUrl(url) {
  if (!url) return null;
  MY_AUDIO_URLS.push(url);
  if (MY_AUDIO_URLS.length > 30) {
    const old = MY_AUDIO_URLS.shift();
    try { URL.revokeObjectURL(old); } catch {}
  }
  return url;
}
let SELF_REC = null; // 단독 발음 녹음기(음성 인식과 분리 실행 -> 모바일 마이크 충돌 0%)
function stopSelfRec() {
  if (!SELF_REC) return;
  const r = SELF_REC;
  SELF_REC = null;
  try { r.abort(); } catch {}
}
function stopMyAudio() {
  stopSelfRec();
  if (MY_AUDIO_EL) { MY_AUDIO_EL.pause(); MY_AUDIO_EL.currentTime = 0; }
  MY_AUDIO_BTN?.classList.remove("speaking");
  MY_AUDIO_BTN = null;
}
function playMyAudioUrl(url, btn = null) {
  if (!url) return;
  if (AP.playing) plPause();
  stopSpeak();
  stopLines();
  stopMyAudio();
  MY_AUDIO_EL ||= new Audio();
  MY_AUDIO_EL.src = url;
  MY_AUDIO_BTN = btn;
  btn?.classList.add("speaking");
  MY_AUDIO_EL.onended = MY_AUDIO_EL.onerror = () => { btn?.classList.remove("speaking"); if (MY_AUDIO_BTN === btn) MY_AUDIO_BTN = null; };
  MY_AUDIO_EL.play().catch(() => { btn?.classList.remove("speaking"); toast("녹음을 재생하지 못했어요"); });
}
function myAudioBtn(url, label = "🎙 내 발음") {
  if (!url) return null;
  const b = el("button", { type: "button", class: "tool my-audio-btn", title: "방금 내가 말한 발음 들어 보기" }, label);
  b.onclick = (e) => {
    e.stopPropagation();
    if (MY_AUDIO_BTN === b && MY_AUDIO_EL && !MY_AUDIO_EL.paused) { stopMyAudio(); return; }
    playMyAudioUrl(url, b);
  };
  return b;
}

// 단독 발음 녹음 · 원어민↔내 발음 비교 바 (모바일 Android/iOS 포함 전 기기 지원)
function pronSelfCheckBar(targetText, existingUrl = null) {
  const canRec = !!(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined");
  if (!canRec && !existingUrl) return null;
  let recUrl = existingUrl || null;
  let recording = false;
  let timer = null;
  let t0 = 0;
  let cmpSeq = 0;
  const wrap = el("div", { class: "pron-self-bar" });

  function startOwnRec() {
    if (rec) { try { rec.abort(); } catch {} }
    stopSelfRec();
    if (AP.playing) plPause();
    stopSpeak();
    stopLines();
    stopMyAudio();
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      const chunks = [];
      let aborted = false;
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported?.(m));
      const mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const stopTracks = () => { try { stream.getTracks().forEach((tr) => tr.stop()); } catch {} };
      recording = true;
      t0 = Date.now();
      const ctl = {
        stop() { if (mr.state === "recording") try { mr.stop(); } catch {} },
        abort() { aborted = true; clearInterval(timer); recording = false; if (mr.state === "recording") try { mr.stop(); } catch {} stopTracks(); },
      };
      SELF_REC = ctl;
      mr.ondataavailable = (ev) => { if (ev.data?.size) chunks.push(ev.data); };
      mr.onstop = () => {
        clearInterval(timer);
        stopTracks();
        if (SELF_REC === ctl) SELF_REC = null;
        recording = false;
        if (!aborted && chunks.length) {
          recUrl = keepAudioUrl(URL.createObjectURL(new Blob(chunks, { type: mr.mimeType || "audio/webm" })));
          draw();
          playMyAudioUrl(recUrl, wrap.querySelector(".my-audio-btn"));
        } else {
          draw();
        }
      };
      mr.onerror = () => { clearInterval(timer); stopTracks(); if (SELF_REC === ctl) SELF_REC = null; recording = false; draw(); toast("녹음에 실패했어요"); };
      mr.start();
      draw();
      timer = setInterval(() => {
        const sec = (Date.now() - t0) / 1000;
        const lbl = wrap.querySelector(".psb-sec");
        if (lbl) lbl.textContent = `${sec.toFixed(1)}초`;
        if (sec >= 15) ctl.stop();
      }, 100);
    }).catch(() => toast("마이크 권한을 허용해 주세요"));
  }

  function playCompare(btn) {
    if (!recUrl || !targetText) return;
    const seq = ++cmpSeq;
    stopSelfRec();
    stopMyAudio();
    btn.classList.add("speaking");
    speak(targetText, {
      onEnd: () => {
        if (seq !== cmpSeq || !wrap.isConnected) { btn.classList.remove("speaking"); return; }
        setTimeout(() => {
          if (seq !== cmpSeq || !wrap.isConnected) { btn.classList.remove("speaking"); return; }
          playMyAudioUrl(recUrl, btn);
        }, 350);
      },
    });
  }

  function draw() {
    if (recording) {
      wrap.replaceChildren(
        el("button", {
          type: "button",
          class: "tool psb-rec-btn on",
          onclick: (e) => { e.stopPropagation(); SELF_REC?.stop(); },
        }, "⏹ 녹음 끝 · ", el("span", { class: "psb-sec" }, "0.0초")));
      return;
    }
    if (recUrl) {
      const playBtn = el("button", {
        type: "button",
        class: "tool my-audio-btn",
        title: "방금 녹음한 내 발음 다시 듣기",
        onclick: (e) => {
          e.stopPropagation();
          if (MY_AUDIO_BTN === playBtn && MY_AUDIO_EL && !MY_AUDIO_EL.paused) { stopMyAudio(); return; }
          playMyAudioUrl(recUrl, playBtn);
        },
      }, "▶ 내 발음");
      const cmpBtn = targetText ? el("button", {
        type: "button",
        class: "tool psb-cmp-btn",
        title: "원어민 발음 직후에 내 발음을 연달아 재생해 비교해요",
        onclick: (e) => { e.stopPropagation(); playCompare(cmpBtn); },
      }, "🔁 원어민→내 발음") : null;
      const reBtn = canRec ? el("button", {
        type: "button",
        class: "tool psb-re-btn",
        title: "발음 다시 녹음하기",
        onclick: (e) => { e.stopPropagation(); startOwnRec(); },
      }, "🔴 다시 녹음") : null;
      wrap.replaceChildren(playBtn, cmpBtn, reBtn);
      return;
    }
    wrap.replaceChildren(
      el("button", {
        type: "button",
        class: "tool psb-rec-btn",
        title: "음성 인식과 별도로 내 목소리만 단독 녹음해 원어민 발음과 귀로 비교해요",
        onclick: (e) => { e.stopPropagation(); startOwnRec(); },
      }, "🔴 내 발음 녹음해 비교"));
  }

  draw();
  return wrap;
}

let PG_SPOKEN = ""; // 이미 읽어 준 상대 말(같은 장을 다시 그릴 때 또 읽지 않게)
function subDefaultBtn() {
  const b = el("button", { class: "mini sub-default-btn", title: "앞으로 나오는 상대 말 자막을 기본으로 보이거나 가려요" });
  b.onclick = () => {
    setShowSub(!showSub);
    syncSubDOM();
    toast(showSub ? `${LNAME} 수업 자막을 기본으로 켜 둬요` : `${LNAME} 수업 자막을 기본으로 가려요`);
  };
  b.textContent = showSub ? "자막 항상: 켜짐" : "자막 항상: 꺼짐";
  return b;
}
function renderPage(feed) {
  const d = S.current?.display || [];
  if (!d.length) return;
  const lastAi = d[d.length - 1];
  const me = d.length >= 2 && d[d.length - 2].role === "user" ? d[d.length - 2] : null;
  const turnNo = d.filter((x) => x.role === "user").length;
  const pageBar = el("div", { class: "page-bar" }, el("span", {}, PG.fb && me ? (PG.stage === "fix" ? `${turnNo}번째 답 · 교정` : `${turnNo}번째 답 · 고쳐 말하기`) : `${turnNo + 1}번째 차례 · 상대 말`),
    el("div", { style: "display:flex;gap:6px;align-items:center" }, !PG.fb ? subDefaultBtn() : null, el("button", { class: "mini", onclick: () => setLessonView("chat") }, "💬 대화 전체 보기")));
  // ② 교정 장
  if (PG.fb && me && PG.stage === "fix") {
    const f = me.feedback || {};
    const ok = f.verdict === "natural";
    const card = meEl(me, true);
    put(feed, pageBar, el("div", { class: "page-lab" }, "내가 한 말"), card,
      el("button", { class: "primary", onclick: () => { PG.stage = ok ? "done" : "say"; if (ok) { PG.fb = false; retryTarget = null; } renderLesson(); } }, ok ? "다음 ▶ 상대 말 듣기" : "✏️ 고친 문장 말해 보기 ▶"));
    return;
  }
  // ③ 고쳐 말하기 + 발음 확인
  if (PG.fb && me && PG.stage === "say") {
    const f = me.feedback || {};
    // 먼저 내 문장을 바르게 고친 것(corrected)으로 말해 보고, 더 자연스러운 말(natural)은 아래에 한 단계 더로
    const model = f.corrected || f.natural;
    const modelReading = f.model_reading || "";
    const result = el("div");
    const sp = el("button", { class: "tool" }, "🔊 모범 듣기"); sp.onclick = () => speak(model, { btn: sp });
    const slow = el("button", { class: "tool" }, "🐢 천천히"); slow.onclick = () => speak(model, { slow: true, btn: slow });
    const nextB = el("button", { class: "primary", disabled: !PG.tried, onclick: () => { PG.fb = false; retryTarget = null; renderLesson(); } }, "다음 ▶ 상대 말 듣기");
    const skipB = el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { PG.fb = false; retryTarget = null; renderLesson(); } }, "이번만 건너뛰기");
    put(feed, pageBar,
      el("div", { class: "card ans" }, el("span", { class: "speak-pill" }, "이 문장을 말해 보세요"), el("div", { class: "ans-q big", lang: LANG }, model),
        f.meant_ko ? el("div", { class: "note", style: "text-align:center" }, f.meant_ko) : null,
        f.corrected && f.natural && f.corrected !== f.natural ? el("div", { class: "next-level" }, el("span", { class: "hl" }, "한 단계 더"), el("span", { lang: LANG }, f.natural)) : null,
        el("div", { class: "model-tools", style: "justify-content:center" }, sp, slow, starBtn({ text: model, meaning_ko: f.meant_ko || "", kind: "sentence" }))),
      answerCard({ prompt: "🎤 따라 말하기", sub: "다 말하면 들린 곳은 초록, 안 들린 곳은 빨강으로 보여 줘요", expect: model, expectReading: modelReading, onDone: (said, sec, audioUrl) => {
        const r = pronDiff(model, said, modelReading);
        PG.tried = true;
        const jg = judgeSpeech(model, said, modelReading, 80);
        const pass = jg.ok;
        if (pass) { retryTarget = null; passFx(); }
        nextB.disabled = false;
        const spR = el("button", { class: "tool" }, "🔊 모범 듣기"); spR.onclick = () => speak(model, { btn: spR });
        put(result, el("div", { class: "card" }, el("div", { class: "verdict " + (pass ? "v-ok" : r.pct >= 60 ? "v-mid" : "v-bad") }, `${pass ? "⭕ 통과" : "다시 해 보세요"} · 일치 ${r.pct}%`),
          r.node, el("div", { class: "note" }, "내 말(인식): " + (said || "(무응답)")),
          el("div", { class: "model-tools" }, spR, myAudioBtn(audioUrl, "🎙 내 발음 듣기")),
          r.missed.length ? el("div", { class: "note tip", style: "margin-top:6px" }, `빨간 곳이 다르게 들렸어요. 내 발음과 모범 발음을 번갈아 듣고 다시 해 보세요.`) : null,
          el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { PG.tried = true; renderLesson(); } }, "🎤 다시 말하기")));
        result.scrollIntoView({ behavior: "smooth", block: "start" });
      } }), result, nextB, skipB);
    speak(model);
    return;
  }
  // ① 상대 말 장
  const video = d.find((x) => x.role === "video");
  put(feed, pageBar, turnNo === 0 && video ? videoEl(video.video) : null, aiEl(lastAi, true),
    el("div", { class: "page-hint" }, "아래 🎤를 눌러 대답하세요. 막히면 💡 힌트"));
  if (PG_SPOKEN !== lastAi.reply_ja && turnNo > 0) { PG_SPOKEN = lastAi.reply_ja; playReply(lastAi.reply_ja); }
  else PG_SPOKEN = lastAi.reply_ja;
}

function renderLesson() {
  AP.views.clear();
  renderLessonHead();
  const feed = $("#feed");
  feed.replaceChildren();
  feed.classList.toggle("paged", LV === "page");
  // 한 장씩 보기에서 교정·고쳐 말하기 단계이거나 진행 중인 1:1 대화가 없으면 하단 입력줄(중복 마이크)을 숨김
  const live = !!S.current && !TALK_HUB;
  document.body.classList.toggle("in-lesson", currentView === "lesson" && live);
  $("#dock").hidden = !live || (LV === "page" && PG.fb);
  if (LV === "page" && live) { renderPage(feed); feed.scrollTop = 0; return; }
  const d = live ? S.current.display || [] : [];
  d.forEach((t, i) => feed.append(t.role === "ai" ? aiEl(t, i === d.length - 1) : t.role === "video" ? videoEl(t.video) : meEl(t)));
  if (!live) {
    // 회화 홈: 빈 화면 대신 [방금 하던 학습 이어하기 + 1:1 회화 바로 시작] 허브 제공!
    const cards = [];
    if (CR && S.course && CR.key === S.course.key && S.course.v === 2) {
      const steps = stepsOf();
      const st = steps[Math.max(0, Math.min(steps.length - 1, CR.step || 0))];
      const stLabel = st ? `${(CR.step || 0) + 1}/${steps.length} · ${st[1]}` : "진행 중";
      cards.push(el("button", {
        class: "challenge smart-rev-btn",
        style: "width:100%",
        onclick: () => { COURSE_AWAY = false; switchView("course"); },
      },
        el("span", { class: "ico" }, "▶"),
        el("div", {},
          el("b", {}, `방금 하던 코스 이어하기 (${CR.day}회차)`),
          el("span", {}, `${CR.pkg?.theme_ko || ""} · ${stLabel}`))));
    }
    if (VS && VS.phase && VS.phase !== "hub" && VS.phase !== "loading") {
      const vsTitle = VS.phase === "rv" ? "오늘 복습" : VS.phase === "triage" ? "아는 말 빼기" : VS.phase === "test" ? "단어 실전 시험" : VS.phase === "study" ? "단어 공부 모드" : VS.phase === "smart" ? "스마트 스피킹 복습" : VS.phase === "combo" ? "문형 × 단어" : "오늘의 단어";
      cards.push(el("button", {
        class: "challenge",
        style: "width:100%",
        onclick: () => switchView("weak"),
      },
        el("span", { class: "ico" }, "📒"),
        el("div", {},
          el("b", {}, `하던 단어장 이어하기 (${vsTitle})`),
          el("span", {}, "중간에 나왔던 지점부터 바로 이어서 진행해요"))));
    }
    if (!cards.length) {
      const nd = S.course?.v === 2 ? S.course.plan.find((x) => !S.course.done[x.n]) : null;
      cards.push(el("button", {
        class: "challenge course-cta",
        style: "width:100%",
        onclick: () => { COURSE_AWAY = false; switchView("course"); },
      },
        el("span", { class: "ico" }, "📅"),
        el("div", {},
          el("b", {}, nd ? `오늘의 코스 ${nd.n}회차 시작하기` : `${LNAME} 코스 보러 가기`),
          el("span", {}, nd ? `${nd.theme_ko} · ${nd.pattern}` : "체계적인 정규 코스를 시작해 보세요"))));
    }
    const lastSess = S.sessions?.length ? S.sessions[S.sessions.length - 1] : null;
    const quickStyles = el("div", { class: "gen-grid", style: "width:100%" },
      [{ key: "random", name: "🎲 랜덤 회화" }, ...(M?.STYLES || [])].map((st) =>
        el("button", { class: "gen tile", onclick: () => start("talk", st.key === "random" ? "random" : "gen:" + st.key) },
          el("b", {}, st.name),
          el("span", { class: "talk-tile-hint" }, st.key === "random" ? "장면을 알아서 골라 줘요" : (st.hint || "")),
          el("i", { class: "tile-emoji" }, tileEmoji(st.key)))));
    feed.append(
      el("div", { style: "display:flex;flex-direction:column;gap:10px;width:100%" },
        // 이 탭이 무엇을 하는 곳인지 한 장으로(코스·단어장 이어하기 단추는 홈과 각 탭에 있어 여기서는 뺌)
        el("div", { class: "card talk-intro" },
          el("b", {}, "💬 AI와 자유 회화"),
          el("p", {}, "배운 말을 실제 대화로 써 보는 곳이에요. 장면을 고르면 AI가 상대역을 맡고, 한 마디 할 때마다 바로 고쳐 줘요."),
          el("p", { class: "note" }, "대화 화면 왼쪽 위 「‹ 회화 홈」으로 언제든 돌아오고, 오른쪽 위 「끝내기」를 누르면 결과가 나와요.")),
        // 하던 대화가 있으면 맨 위에
        S.current ? el("div", { class: "talk-resume" },
          el("button", { class: "challenge", style: "width:100%", onclick: openTalkLive },
            el("span", { class: "ico" }, "▶"),
            el("div", {}, el("b", {}, "하던 대화 이어하기"), el("span", {}, `${S.current.scenario?.title || M.MODES[S.current.mode]?.name || "대화"} · ${S.current.turns || 0}마디 함`))),
          el("button", { type: "button", class: "spkc-foot-link", onclick: () => $("#endBtn").click() }, "이 대화 끝내고 결과 보기")) : null,
        el("div", { class: "h", style: "margin-top:2px" }, S.current ? "새 장면으로 시작하기" : "장면 고르기"),
        quickStyles,
        el("div", { class: "h", style: "margin-top:6px" }, "단계"),
        el("div", { class: "levels" }, M.LEVELS.map((l) => el("button", { class: pick.level === l.n ? "on" : "", onclick: () => { setLevel(l.n); renderLesson(); } }, l.n))),
        el("div", { class: "level-desc" }, M.LEVELS[pick.level - 1].name),
        el("details", { class: "home-more-det" }, el("summary", {}, "🎬 영상 자막으로 대화하기"), videoStartArea()),
        lastSess ? el("button", { class: "recent-log-bar", style: "width:100%", onclick: () => openLog(lastSess) },
          el("div", {},
            el("b", {}, `📝 직전 1:1 수업 다시 보기 · ${lastSess.title}`),
            el("span", {}, `${lastSess.date} · 평균 ${lastSess.avg}점 · 교정·모범 문장 복습`)),
          el("span", { class: "mini" }, "기록 ›")) : null));
    feed.scrollTop = 0;
    return;
  }
  feed.prepend(el("div", { class: "page-bar" }, el("span", {}, "대화 전체"), el("div", { style: "display:flex;gap:6px;align-items:center" }, subDefaultBtn(), el("button", { class: "mini", onclick: () => setLessonView("page") }, "📄 한 장씩 보기"))));
  feed.scrollTop = feed.scrollHeight;
}

// 영상 수업 자료: 요약, 표현, 따라 말할 대사
function videoEl(v) {
  const exps = v.expressions.map((e, i) => {
    const sp = el("button", { class: "mini" }, "🔊");
    sp.onclick = () => speak(e.ja, { btn: sp });
    return el("div", { class: "vx" }, el("span", { class: "vx-n" }, "v" + i), el("div", { class: "vx-body" },
      el("div", {}, el("b", { lang: LANG }, e.ja), " ", el("span", { class: "rd" }, e.reading), " ", sp),
      el("div", { class: "mn" }, e.meaning_ko), el("div", { class: "vx-line", lang: LANG }, "「" + e.line + "」")));
  });
  const lines = v.lines.map((l) => {
    const sp = el("button", { class: "tool" }, "🔊");
    sp.onclick = () => speak(l.ja, { btn: sp });
    const match = el("span", { class: "match" });
    const ja = el("div", { class: "vl-ja hidden", lang: LANG, onclick: () => ja.classList.remove("hidden") }, l.ja);
    const sh = el("button", { class: "tool", onclick: () => { ja.classList.remove("hidden"); shadowing(l.ja, sh, match, null, "", ja); } }, "🎙 따라 말하기");
    return el("div", { class: "vl" }, ja, el("div", { class: "vl-ko" }, l.ko), el("div", { class: "model-tools" }, sp, sh, match));
  });
  let script = null;
  if (v.script?.length) {
    const names = [...new Set(v.script.map((l) => l.speaker))];
    const scriptLines = v.script.map((l) => ({ speaker: l.speaker, gender: names.indexOf(l.speaker) % 2 ? "m" : "f", text: l.ja }));
    const cacheId = "vscript-" + ttsHash(scriptLines.map((l) => `${l.speaker}:${l.text}`).join("|"));
    const rows = v.script.map((l) => el("div", { class: "sc-line" }, el("span", { class: "sc-who" }, l.speaker), el("span", { class: "sc-ja hidden", lang: LANG, onclick: (e) => e.target.classList.remove("hidden") }, l.ja)));
    let playing = false;
    const playBtn = el("button", { class: "tool" }, "▶ 대본 전체 듣기");
    const subBtn = el("button", { class: "tool", onclick: () => { const on = !subBtn.classList.contains("on"); subBtn.classList.toggle("on", on); rows.forEach((r) => r.lastChild.classList.toggle("hidden", !on)); } }, "자막");
    playBtn.onclick = () => {
      if (playing) { playing = false; stopLines(); rows.forEach((r) => r.classList.remove("now")); playBtn.textContent = "▶ 대본 전체 듣기"; return; }
      playing = true; playBtn.textContent = "⏹ 멈추기";
      playMultiLines(scriptLines, cacheId, (i) => {
        rows.forEach((r) => r.classList.remove("now"));
        if (i >= 0 && rows[i]) { rows[i].classList.add("now"); rows[i].scrollIntoView({ block: "nearest", behavior: "smooth" }); }
        else { playing = false; playBtn.textContent = "▶ 다시 듣기"; }
      }, playBtn);
    };
    script = el("details", { open: true }, el("summary", {}, `대본 듣기 ${v.script.length}줄 (먼저 자막 없이 들어 보세요)`),
      el("div", { class: "model-tools", style: "margin-bottom:6px" }, playBtn, subBtn), rows);
  }
  return el("div", { class: "video-card" },
    el("div", { class: "lab" }, v.script ? "AI 대본 수업 자료" : "영상 수업 자료"), el("h3", {}, v.title), el("p", { class: "vsum" }, v.summary_ko),
    script,
    el("details", { open: !v.script }, el("summary", {}, `이 영상의 표현 ${v.expressions.length}개 (대화에서 쓰면 점수)`), exps),
    el("details", {}, el("summary", {}, `실제 대사 따라 말하기 ${v.lines.length}개 (먼저 듣고, 대사는 눌러야 보임)`), lines));
}

// 상대 말 칸
function aiEl(t, latest = false) {
  const wrap = el("div");
  const text = el("div", { class: "ja-text" + (showSub ? "" : " hidden"), lang: LANG });
  const hard = el("div", { class: "hard", hidden: !showSub });
  function fill() {
    text.replaceChildren(...markHard(t.reply_ja || "", t.hard_words || []));
    hard.replaceChildren(...(t.hard_words || []).map(hardEl));
  }
  fill();
  const ptools = playerTools(t.reply_ja || "");
  const koLine = t.reply_ko ? el("div", { class: "reply-ko", hidden: true }, t.reply_ko) : null;
  const koBtn = t.reply_ko ? el("button", { class: "tool", onclick: () => { koLine.hidden = !koLine.hidden; koBtn.classList.toggle("on", !koLine.hidden); } }, "뜻") : null;
  const subBtn = el("button", { class: "tool sub-toggle" + (showSub ? " on" : ""), onclick: () => toggleSub() }, "자막");
  function toggleSub(force) {
    const on = force ?? text.classList.contains("hidden");
    text.classList.toggle("hidden", !on);
    hard.hidden = !on;
    subBtn.classList.toggle("on", on);
  }
  text.addEventListener("click", () => { if (text.classList.contains("hidden")) toggleSub(true); });
  const n = (t.hard_words || []).length;
  wrap.append(el("div", { class: "turn-ai" }, el("div", { class: "avatar", lang: LANG }, LANG === "en" ? "T" : "相"),
    el("div", { class: "bubble" },
      el("div", { class: "ai-tools" }, ptools, subBtn, koBtn, starBtn({ text: t.reply_ja || "", meaning_ko: t.reply_ko || "", kind: "sentence" }), n ? el("span", { class: "tool", style: "border:0;color:var(--gold)" }, `어려운 말 ${n}개`) : null),
      text, koLine, hard)));
  if (t.task_ko) wrap.append(el("div", { class: "task" }, t.task_ko));
  if (latest && t.wrap_up) wrap.append(el("div", { class: "wrap-card" }, el("b", {}, "🏁 대화 끝"), el("div", { class: "note" }, "성적표를 보고, 이번 대화에서 틀린 문장을 다시 말하는 연습으로 마무리해요."),
    el("button", { class: "primary", onclick: () => endLesson() }, "끝내고 성적표 · 고쳐 말하기 연습")));
  else if (latest && t.next?.mission_ko) wrap.append(missionCard(t.next));
  return wrap;
}

// 지금 할 일과 힌트: 💡 를 누를 때마다 ① 한국어로 무슨 말을 할지 ② 첫 낱말 ③ 모범 문장(소리·따라 말하기)
function missionCard(nx) {
  HINT = 0;
  const box = el("div", { class: "hint-box" });
  const btn = el("button", { class: "tool hint-btn" }, "💡 힌트");
  const draw = () => {
    const parts = [];
    if (HINT >= 1) parts.push(el("div", { class: "hint-l" }, el("span", { class: "hl" }, "할 말"), nx.say_ko));
    if (HINT >= 2) parts.push(el("div", { class: "hint-l" }, el("span", { class: "hl" }, "첫마디"), el("b", { lang: LANG }, nx.starter + " …")));
    if (HINT >= 3) {
      const sp = el("button", { class: "tool" }, "🔊"); sp.onclick = () => speak(nx.model, { btn: sp });
      const out = el("span", { class: "match" });
      const modEl = el("b", { lang: LANG }, nx.model);
      const sh = el("button", { class: "tool", onclick: () => shadowing(nx.model, sh, out, null, "", modEl) }, "🎙 따라 말하기");
      parts.push(el("div", { class: "hint-l" }, el("span", { class: "hl" }, "모범"), modEl), el("div", { class: "model-tools" }, sp, sh, out));
    }
    box.replaceChildren(...parts);
    btn.textContent = HINT >= 3 ? "💡 힌트 다 봄 (점수 절반)" : `💡 힌트 ${HINT + 1}/3`;
    btn.disabled = HINT >= 3;
  };
  btn.onclick = () => { HINT = Math.min(3, HINT + 1); draw(); };
  draw();
  return el("div", { class: "mission-card" }, el("div", { class: "mc-top" }, el("span", { class: "mc-lab" }, "🎯 지금 할 일"), btn), el("div", { class: "mc-text" }, nx.mission_ko), box);
}

function markHard(text, words) {
  if (!words.length) return [text];
  const sorted = [...words].sort((a, b) => b.word.length - a.word.length);
  const out = [];
  let rest = text;
  while (rest) {
    let best = null;
    for (const w of sorted) {
      const i = rest.indexOf(w.word);
      if (i >= 0 && (!best || i < best.i)) best = { i, w };
    }
    if (!best) { out.push(rest); break; }
    if (best.i) out.push(rest.slice(0, best.i));
    out.push(el("mark", { title: `${best.w.reading} · ${best.w.meaning_ko}`, onclick: (e) => { e.stopPropagation(); toast(`${best.w.word}（${best.w.reading}） ${best.w.meaning_ko}`); } }, best.w.word));
    rest = rest.slice(best.i + best.w.word.length);
  }
  return out;
}

function hardEl(w) {
  const saved = S.weak?.some((x) => x.text === w.word);
  const b = el("button", { disabled: saved, onclick: async () => {
    try { const r = await api("/api/weak/add", { method: "POST", body: JSON.stringify({ text: w.word, reading: w.reading, meaning_ko: w.meaning_ko, kind: "listening" }) }); S.weak = r.weak; b.textContent = "담음 ✓"; b.disabled = true; } catch (e) { toast(e.message); }
  } }, saved ? "노트에 있음" : "+ 노트");
  return el("div", { class: "hard-item" }, el("b", { lang: LANG }, w.word), el("span", { class: "rd" }, w.reading), el("span", { class: "mn" }, w.meaning_ko), starBtn({ text: w.word, reading: w.reading, meaning_ko: w.meaning_ko }), b);
}

// 내 말 + 빨간 펜
function meEl(t, animate = false) {
  const f = t.feedback || {};
  const parts = [];
  if (t.comprehension >= 0) {
    parts.push(el("div", { class: "lab blue" }, "이해도"),
      el("div", { class: "comp" }, el("div", { class: "bar" }, el("i", { style: `width:${t.comprehension}%` })), el("b", {}, `${t.comprehension}점`)));
    if (t.listen_answer_ko) parts.push(el("div", { class: "note tip", style: "margin-top:6px" }, t.listen_answer_ko));
  }
  if (f.verdict) {
    const V = { natural: ["✓ 자연스러워요", "v-ok"], awkward: ["△ 뜻은 통하지만 어색해요", "v-mid"], wrong: ["✗ 틀렸거나 다르게 들려요", "v-bad"] }[f.verdict];
    parts.push(el("div", { class: "verdict " + V[1] }, V[0]));
    if (f.heard_as_ko) parts.push(el("div", { class: "heard" }, "원어민에게는: ", f.heard_as_ko));
  }
  if (f.errors?.length) {
    parts.push(el("div", { class: "lab" }, `고칠 곳 ${f.errors.length}`));
    for (const e of f.errors) parts.push(el("div", { class: "err" }, e.kind ? el("span", { class: "ek ek-" + e.kind }, e.kind) : null, el("span", { class: "w" }, e.wrong), " → ", el("span", { class: "r" }, e.right), el("span", { class: "why" }, e.why_ko)));
  }
  if (f.natural) {
    const btn = el("button", { class: "tool" }, "🔊");
    btn.onclick = () => speak(f.natural, { btn });
    const match = el("span", { class: "match" });
    const modEl = el("div", { class: "model", lang: LANG }, f.natural);
    const shadow = el("button", { class: "tool", onclick: () => shadowing(f.natural, shadow, match, null, f.model_reading || "", modEl) }, "🎙 따라 말하기");
    const needFix = f.verdict && f.verdict !== "natural" && animate && LV !== "page";
    parts.push(el("div", { class: "lab blue" }, needFix ? "✏️ 고쳐 말하기: 이 문장을 말해서 맞혀야 다음 차례로 넘어가요" : "모범 답안"), modEl, el("div", { class: "model-tools" }, btn, shadow, starBtn({ text: f.natural, reading: f.model_reading || "", kind: "sentence" }), match));
    if (needFix) {
      const skip = el("button", { class: "mini", onclick: () => { retryTarget = null; skip.remove(); toast("이번만 넘어가요. 끝나고 다시 연습해요"); } }, "이번만 건너뛰기");
      parts.push(el("div", { class: "fix-row" }, el("span", {}, "모범 답안을 보고 🎙 따라 말하기를 누르세요. 70% 넘으면 통과."), skip));
    }
  }
  if (f.upgrades?.length || f.circumlocution?.length) {
    parts.push(el("div", { class: "lab gold" }, "한 단계 위 표현"));
    for (const u of f.upgrades || []) parts.push(el("div", { class: "up" }, el("span", { class: "p" }, u.plain), "→", el("span", { class: "b" }, u.better), el("span", { class: "rd" }, u.reading), el("span", { class: "mn" }, u.meaning_ko)));
    for (const c of f.circumlocution || []) parts.push(el("div", { class: "up" }, el("span", { class: "p" }, c.said), "→", el("span", { class: "b" }, c.word), el("span", { class: "rd" }, c.reading), el("span", { class: "mn" }, c.meaning_ko + " (돌려 말한 곳)")));
  }
  if (f.good_ko) parts.push(el("div", { class: "lab green" }, "잘한 점"), el("div", { class: "note good" }, f.good_ko));
  if (f.tip_ko) parts.push(el("div", { class: "lab" }, "다음엔"), el("div", { class: "note tip" }, f.tip_ko));
  if (t.advanced_used?.length) parts.push(el("div", { class: "note good" }, "👏 좋은 표현: ", t.advanced_used.join(", ")));
  if (t.newWeak?.length || t.graduated?.length) {
    parts.push(el("div", { class: "added" },
      t.newWeak?.length ? `약점 노트에 ${t.newWeak.length}개 담았어요. ` : "",
      t.graduated?.length ? el("span", { class: "grad" }, `🎓 졸업: ${t.graduated.join(", ")}`) : ""));
  }
  const p = t.points || {};
  const myPlay = myAudioBtn(MY_TURN_AUDIO.get(t.user), "🎙 내 발음");
  return el("div", { class: "turn-me" },
    el("div", { class: "me-text", lang: LANG }, t.user),
    myPlay ? el("div", { class: "model-tools", style: "margin:4px 0 6px" }, myPlay) : null,
    el("div", { class: "pts" + (animate ? " pop" : "") }, `+${p.pts || 0}점`, p.mult > 1 ? el("span", { class: "combo" }, `×${p.mult.toFixed(1)} 콤보`) : null,
      p.bonus ? el("span", { class: "combo" }, ` 미션 +${p.bonus}`) : null),
    el("div", { class: "redpen" }, parts));
}

let HINT = 0; // 이번 차례에 본 힌트 단계(0~3)
async function say(text, audioUrl = null) {
  if (busy || !S.current) return;
  if (audioUrl) MY_TURN_AUDIO.set(text, audioUrl);
  const hint = HINT;
  busy = true;
  stopSpeak();
  stopMyAudio();
  unlockAudio();
  const feed = $("#feed");
  const pending = el("div", { class: "turn-me" }, el("div", { class: "me-text", lang: LANG }, text));
  const think = thinkingEl("듣는 중");
  if (LV === "page") feed.replaceChildren(el("div", { class: "page-lab" }, "내가 한 말"));
  feed.append(pending, think);
  feed.scrollTop = feed.scrollHeight;
  $("#input").value = "";
  autoGrow();
  try {
    const r = await streamApi("/api/session/say", { text, hint }, (reply) => { if (LV !== "page") playReply(reply); think.lastChild.textContent = " 첨삭 중"; });
    S.current = r.session;
    S.xp = r.xp; S.todayXp = r.todayXp;
    if (LV === "page") {
      // 교정 장부터 보여 주고, 상대의 다음 말은 「다음」을 누르면 읽는다
      retryTarget = r.turn.feedback?.verdict && r.turn.feedback.verdict !== "natural" && r.turn.feedback.natural ? r.turn.feedback.natural : null; if (r.turn.feedback?.verdict === "natural") passFx();
      PG = { fb: true, stage: "fix", tried: false };
      HINT = 0;
      renderLesson();
      for (const g of r.turn.points.goalsDone || []) toast(`✓ ${g}`, "gold");
      for (const m of r.turn.points.done || []) toast(`미션 완료! ${m} +30`, "gold");
      return;
    }
    pending.replaceWith(meEl(r.turn, true));
    retryTarget = r.turn.feedback?.verdict && r.turn.feedback.verdict !== "natural" && r.turn.feedback.natural ? r.turn.feedback.natural : null; if (r.turn.feedback?.verdict === "natural") passFx();
    document.querySelectorAll("#feed .mission-card").forEach((x) => x.remove()); // 지난 차례의 할 일은 치움
    think.replaceWith(aiEl(S.current.display[S.current.display.length - 1], true));
    HINT = 0;
    renderLessonHead();
    for (const g of r.turn.points.goalsDone || []) toast(`✓ ${g}`, "gold");
    for (const m of r.turn.points.done || []) toast(`미션 완료! ${m} +30`, "gold");
    if (r.turn.graduated?.length) setTimeout(() => toast(`🎓 약점 졸업: ${r.turn.graduated.join(", ")}`, "gold"), 1500);
    feed.scrollTop = feed.scrollHeight;
  } catch (err) {
    think.replaceWith(el("div", { class: "err-msg" }, err.message));
    $("#input").value = text;
  } finally { busy = false; }
}

async function endLesson(silent = false) {
  if (!S.current) return;
  stopSpeak();
  stopLines();
  stopMyAudio();
  PG = { fb: false, stage: "fix", tried: false };
  retryTarget = null;
  PG_SPOKEN = "";
  showReview(false);
  try {
    const r = await api("/api/session/end", { method: "POST", body: "{}" });
    S = { ...S, ...r.state };
    renderTop();
    if (!silent && r.report) showReport(r.report);
    if (!silent && CR?.inTalk) { CR.inTalk = false; if (stepsOf()[CR.step]?.[0] === "talk") { CR.score += Math.min(100, r.report?.total || 0); CR.step++; } saveCR(); switchView("course"); }
    else if (!silent) openTalkHome(); // 끝내면 회화 홈으로(다음 장면을 바로 고를 수 있게)
  } catch (e) { toast(e.message); }
}

// ---------- 성적표 ----------
function showReport(r, readonly = false) {
  const diff = (now, before, unit = "", better = "up") => {
    if (before == null) return null;
    const d = now - before;
    if (!d) return el("em", {}, "그대로");
    const good = better === "up" ? d > 0 : d < 0;
    return el("em", { class: good ? "up-c" : "down-c" }, `${d > 0 ? "+" : ""}${Math.round(d * 10) / 10}${unit}`);
  };
  const sheet = $("#sheet");
  delete sheet.dataset.modal;
  put(sheet, 
    el("h2", {}, readonly ? r.title : "수업 성적표"),
    el("div", { class: "report-top" },
      el("div", { class: `stamp g-${r.grade}` }, r.grade),
      el("div", {},
        el("div", { class: "big" }, `${r.total}점`),
        el("div", { class: "sub" }, `${r.title} · ${M.LEVELS[r.level - 1].name} · ${r.turns}번 말함` + (r.cost != null ? ` · $${r.cost.toFixed(3)}` : "")),
        r.newBest && !readonly ? el("span", { class: "newbest" }, "개인 신기록") : null)),
    el("div", { class: "rgrid" },
      el("div", {}, el("b", {}, r.avg), el("span", {}, "한 마디 평균 "), diff(r.avg, r.bestBefore)),
      el("div", {}, el("b", {}, r.mode === "listen" ? `${r.comp}점` : `${r.avgLen}자`), el("span", {}, r.mode === "listen" ? "평균 이해도" : "평균 길이 "), r.mode === "listen" ? null : diff(r.avgLen, r.lenBefore, "자")),
      el("div", {}, el("b", {}, r.bestCombo), el("span", {}, "최장 콤보"))),
    el("div", { class: "h" }, "미션"),
    el("ul", { class: "mlist" }, r.missions.map((m) => el("li", { class: m.done ? "ok" : "" }, m.text))),
    r.suggestLevelUp ? el("div", { class: "levelup" }, el("b", {}, "승급 시험 통과! "), `이 단계에서 3번 연속 A 이상이에요. ${r.level + 1}단계로 올려 볼까요?`,
      el("button", { class: "primary", style: "margin-top:10px", onclick: () => { setLevel(r.level + 1); closeModal(); toast(`${r.level + 1}단계로 올렸어요`, "gold"); } }, `${r.level + 1}단계로 올리기`)) : null,
    (r.fixes?.length || r.ups?.length) && !readonly ? el("button", { class: "primary", style: "margin:6px 0 4px", onclick: () => fixDrill(r) }, `✏️ 이번 대화 다시 말하기 연습 (${(r.fixes?.length || 0) + (r.ups?.length || 0)}문제)`) : null,
    r.graduated?.length ? [el("div", { class: "h" }, "🎓 졸업한 약점"), el("div", { class: "taglist" }, r.graduated.map((x) => el("span", { class: "tag" }, x)))] : null,
    r.advanced?.length ? [el("div", { class: "h" }, "잘 쓴 표현"), el("div", { class: "taglist" }, r.advanced.map((x) => el("span", { class: "tag" }, x)))] : null,
    r.newWeak?.length ? [el("div", { class: "h" }, `약점 노트에 새로 담김 ${r.newWeak.length}개 (다음 수업에 다시 나와요)`), el("div", { class: "taglist" }, r.newWeak.map((x) => el("span", { class: "tag" }, x)))] : null,
    el("div", { class: "row-btns" },
      readonly ? el("button", { class: "secondary", onclick: () => openLog(r) }, "대화 다시 보기") : null,
      el("button", { class: "primary", onclick: closeModal }, "닫기"))
  );
  $("#modal").hidden = false;
}
// 끝난 뒤 정리 연습: 「하려던 말」(한국어)만 보고 다시 말하기 → 한 단계 위 표현으로 바꿔 말하기. 맞힐 때까지(3번까지)
function fixDrill(r) {
  const items = [
    ...(r.fixes || []).map((x) => ({ prompt: x.meant_ko || `이 말을 바르게: ${x.said}`, sub: `내가 한 말: ${x.said}`, model: x.natural, reading: x.reading || "", why: x.why })),
    ...(r.ups || []).map((x) => ({ prompt: `「${x.plain}」 대신 더 나은 말로 (${x.meaning_ko})`, sub: "한 단계 위 표현으로 바꿔 말하기", model: x.better, reading: x.reading || "", why: "" })),
  ];
  const D = { q: items.map((_, i) => i), i: 0, tries: {}, ok: 0 };
  const sheet = $("#sheet");
  delete sheet.dataset.modal;
  const step = () => {
    if (D.i >= D.q.length) {
      put(sheet, el("h2", {}, "다시 말하기 연습 끝"), el("div", { class: "report-top" }, el("div", { class: "stamp txt g-A" }, `${D.ok}/${items.length}`), el("div", {}, el("div", { class: "sub" }, "한 번에 맞힌 문장 수예요. 틀렸던 문장은 단어장 ⭐에 담아 두면 다시 나와요."))),
        items.map((it) => el("div", { class: "hard-item" }, el("b", { lang: LANG }, it.model), starBtn({ text: it.model, meaning_ko: it.prompt, kind: "sentence" }))),
        el("button", { class: "primary", style: "margin-top:12px", onclick: closeModal }, "닫기"));
      return;
    }
    const k = D.q[D.i], it = items[k], tries = D.tries[k] || 0;
    const sp = el("button", { class: "tool" }, "🔊 모범 듣기"); sp.onclick = () => speak(it.model, { btn: sp });
    put(sheet, el("div", { class: "step-name" }, `다시 말하기 ${D.i + 1} / ${D.q.length}${tries ? " · 🔁 모범을 보고 다시" : ""}`),
      tries ? el("div", { class: "card" }, el("div", { class: "note" }, "모범 문장을 듣고 따라 말하세요"), el("div", { class: "model", lang: LANG }, it.model), el("div", { class: "model-tools" }, sp)) : null,
      answerCard({ prompt: it.prompt, sub: it.sub, big: true, expect: it.model, expectReading: it.reading, onDone: (said, _sec, audioUrl) => {
        const jg = judgeSpeech(it.model, said, it.reading), pct = jg.pct;
        const ok = jg.ok;
        if (ok) passFx();
        D.tries[k] = tries + 1;
        if (ok && !tries) D.ok++;
        if (!ok && tries + 1 < 3) D.q.push(k);
        D.i++;
        const sp2 = el("button", { class: "tool" }, "🔊"); sp2.onclick = () => speak(it.model, { btn: sp2 });
        put(sheet, el("div", { class: "card ans" }, el("div", { class: "ans-emoji" }, ok ? "⭕" : "❌"), el("div", { class: "note" }, `내 말: ${said || "(무응답)"} · 일치 ${pct}%`),
          el("div", { class: "model", lang: LANG }, it.model), it.why ? el("div", { class: "note tip" }, it.why) : null, el("div", { class: "model-tools", style: "justify-content:center" }, sp2, myAudioBtn(audioUrl, "🎙 내 발음"), starBtn({ text: it.model, meaning_ko: it.prompt, kind: "sentence" })),
          !ok && tries + 1 < 3 ? el("div", { class: "note tip" }, "끝에서 모범 문장을 보며 한 번 더 해요.") : null,
          el("button", { class: "primary", onclick: () => { stopSpeak(); stopMyAudio(); step(); } }, "다음")));
        if (!ok) speak(it.model);
      } }));
  };
  step();
  $("#modal").hidden = false;
}

function closeModal() {
  if (rec) { try { rec.abort(); } catch {} }
  stopSpeak();
  stopMyAudio();
  delete $("#sheet").dataset.modal;
  $("#modal").hidden = true;
}
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

async function openLog(r) {
  const { display } = await api("/api/log?id=" + encodeURIComponent(r.id));
  const sheet = $("#sheet");
  delete sheet.dataset.modal;
  put(sheet, el("h2", {}, r.title + " · " + r.date),
    ...display.map((t) => (t.role === "ai" ? aiEl(t) : t.role === "video" ? videoEl(t.video) : meEl(t))),
    el("button", { class: "primary", onclick: closeModal }, "닫기"));
}

let REC_FILTER = "all";
function renderRecord() {
  const root = $("#view-record");
  const spSt = getSpokenStats();
  const sess = [...(S.sessions || [])].reverse();
  const listens = [...(S.listenings || [])].reverse();
  const reads = [...(S.readings || [])].reverse();
  const places = [...(S.placements || [])].reverse();
  const co = S.course?.v === 2 ? S.course : null;
  const coDoneCnt = co ? Object.keys(co.done || {}).length : 0;
  const coTotal = co?.plan?.length || 24;
  const listenOk = listens.length ? Math.round((listens.reduce((n, x) => n + (x.correct || 0), 0) / Math.max(1, listens.reduce((n, x) => n + (x.total || 0), 0))) * 100) : 0;
  const readBest = reads.filter((x) => x.acc >= 0.8).reduce((m, x) => Math.max(m, x.cpm || 0), 0);
  const weakDone = (S.weak || []).filter((w) => w.mastered).length;
  const weakTotal = (S.weak || []).length;

  // 4대 영역 밸런스 지표 (0~100)
  const spPct = Math.min(100, Math.round((Math.min(spSt.total, 120) / 120) * 60 + (sess.length ? Math.min(40, sess.length * 8) : 0)));
  const coPct = co ? Math.min(100, Math.round((coDoneCnt / Math.max(1, coTotal)) * 100)) : 0;
  const lsPct = listens.length ? Math.min(100, listenOk) : 0;
  const rdPct = Math.min(100, Math.round((Math.min(reads.length, 10) / 10) * 60 + (weakTotal ? (weakDone / weakTotal) * 40 : 0)));

  const balanceCard = el("div", { class: "card" },
    el("div", { class: "cd-head", style: "margin-bottom:10px" },
      el("span", { class: "lab blue" }, "🎓 종합 어학원 4대 영역 밸런스"),
      el("span", { class: "mini", style: "pointer-events:none" }, `연속 ${S.streak}일 · ${S.xp.toLocaleString()}점`)),
    el("div", { class: "bal-list" }, [
      ["🗣️ 스피킹·회화", spPct, `누적 ${spSt.total}문장 · 수업 ${sess.length}회`],
      ["📅 코스·문법", coPct, co ? `${co.name} ${coDoneCnt}/${coTotal}회차` : "코스 시작 전"],
      ["🎧 듣기·시험", lsPct, listens.length ? `정답률 ${listenOk}% · ${listens.length}편` : "듣기 기록 없음"],
      ["📖 읽기·어휘", rdPct, reads.length ? `${reads.length}편 · 최고 ${readBest || "-"}${UNIT}/분` : `약점 졸업 ${weakDone}/${weakTotal}`],
    ].map(([k, p, sub]) => el("div", { class: "bal-row" },
      el("div", { class: "bal-top" }, el("b", {}, k), el("span", {}, sub)),
      el("div", { class: "limit", style: "margin:4px 0 0" }, el("i", { style: `width:${Math.max(4, p)}%;background:var(--brand)` }))))));

  // 1:1 수업 점수 추이 (수업 기록이 있을 때만 표시)
  let sparkCard = null;
  if (sess.length) {
    const pts = S.sessions.slice(-30).map((s) => s.avg);
    const w = 600, h = 80, max = Math.max(35, ...pts);
    const xy = pts.map((v, i) => [pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * (w - 20) + 10, h - 8 - (v / max) * (h - 16)]);
    const spark = svgEl(`<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">` +
      [[30, "#d97706"], [22, "#1e5bff"]].map(([g, c]) => `<line x1="0" x2="${w}" y1="${h - 8 - (g / max) * (h - 16)}" y2="${h - 8 - (g / max) * (h - 16)}" stroke="${c}" stroke-dasharray="4 4" stroke-width="1" opacity=".45"/>`).join("") +
      `<polyline points="${xy.map((p) => p.join(",")).join(" ")}" fill="none" stroke="#1e5bff" stroke-width="2.5" vector-effect="non-scaling-stroke"/>` +
      xy.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="#1e5bff"/>`).join("") + "</svg>");
    const counts = { S: 0, A: 0, B: 0, C: 0 };
    S.sessions.forEach((s) => counts[s.grade]++);
    sparkCard = el("div", { class: "card" },
      el("div", { class: "h", style: "margin-top:0" }, "1:1 회화 평균 점수 (최근 30회 · 금=S 파랑=A)"), spark,
      el("div", { class: "stats", style: "margin-top:10px" },
        el("div", { class: "stat" }, el("b", {}, S.sessions.length), el("span", {}, "수업 수")),
        el("div", { class: "stat" }, el("b", {}, `${counts.S} / ${counts.A}`), el("span", {}, "S / A")),
        el("div", { class: "stat" }, el("b", {}, S.sessions.reduce((n, s) => n + s.turns, 0)), el("span", {}, "말한 횟수"))));
  }

  // 통합 학습 이력 (영역별 필터)
  const timeline = [];
  sess.forEach((r) => timeline.push({ kind: "talk", date: r.date || "", node: el("button", { class: "rec", onclick: () => showReport(r, true) },
    el("div", { class: `stamp sm g-${r.grade}` }, r.grade),
    el("div", { class: "mid" }, el("b", {}, `🎧 ${r.title}`), el("span", {}, `${r.date} · 1:1 수업 · ${r.turns}번 · 콤보 ${r.bestCombo}`)),
    el("div", { class: "sc" }, `${r.total}점`)) }));
  listens.forEach((l) => {
    const acc = l.total ? l.correct / l.total : 0;
    const g = acc >= 1 ? "S" : acc >= 0.8 ? "A" : acc >= 0.6 ? "B" : "C";
    timeline.push({ kind: "read", date: l.date || "", node: el("div", { class: "rec" },
      el("div", { class: `stamp sm g-${g}` }, g),
      el("div", { class: "mid" }, el("b", {}, `🎧 ${l.title}`), el("span", {}, `${l.date} · 듣기 · ${l.correct}/${l.total} 정답`)),
      el("div", { class: "sc" }, `${Math.round(acc * 100)}%`)) });
  });
  reads.forEach((r) => {
    const g = r.acc >= 1 ? "S" : r.acc >= 0.8 ? "A" : r.acc >= 0.6 ? "B" : "C";
    timeline.push({ kind: "read", date: r.date || "", node: el("div", { class: "rec" },
      el("div", { class: `stamp sm g-${g}` }, g),
      el("div", { class: "mid" }, el("b", { lang: LANG }, `📖 ${r.title}`), el("span", {}, `${r.date} · 읽기 · ${r.chars}${UNIT} · ${fmtTime(r.seconds)}`)),
      el("div", { class: "sc" }, `${r.cpm}${UNIT}/분`)) });
  });
  if (co) {
    Object.entries(co.done || {}).forEach(([n, info]) => {
      const pl = co.plan?.find((x) => String(x.n) === String(n));
      timeline.push({ kind: "course", date: info.date || "", node: el("div", { class: "rec" },
        el("div", { class: "stamp sm g-A" }, `${n}`),
        el("div", { class: "mid" }, el("b", {}, `📅 ${co.name} ${n}회차 · ${pl?.theme_ko || ""}`), el("span", {}, `${info.date || ""} · 코스 완료`)),
        el("div", { class: "sc" }, `+${info.score || 0}점`)) });
    });
  }
  places.forEach((pl) => timeline.push({ kind: "course", date: pl.date || "", node: el("div", { class: "rec" },
    el("div", { class: "stamp sm g-S" }, "진단"),
    el("div", { class: "mid" }, el("b", {}, `🎯 레벨 진단 시험 (${pl.course})`), el("span", {}, `${pl.date}`)),
    el("div", { class: "sc" }, `${pl.total}/60`)) }));

  timeline.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const filtered = REC_FILTER === "all" ? timeline : timeline.filter((x) => x.kind === REC_FILTER);
  const filters = el("div", { class: "chips", style: "margin:4px 0 10px" }, [
    ["all", `전체 (${timeline.length})`],
    ["talk", `1:1 수업 (${sess.length})`],
    ["course", `코스·진단 (${timeline.filter((x) => x.kind === "course").length})`],
    ["read", `듣기·읽기 (${listens.length + reads.length})`],
  ].map(([k, t]) => el("button", { class: "chip" + (REC_FILTER === k ? " on" : ""), onclick: () => { REC_FILTER = k; renderRecord(); } }, t)));

  put(root,
    balanceCard,
    sparkCard,
    el("div", { class: "h" }, "통합 학습 기록"),
    filters,
    filtered.length
      ? el("div", { class: "rec-list" }, filtered.slice(0, 60).map((x) => x.node))
      : el("div", { class: "empty" }, "아직 이 영역의 학습 기록이 없어요. 오늘 첫 수업을 시작해 보세요!"));
}

// ---------- 코스(주 단위 목표) ----------
// 진행 상태는 폰을 껐다 켜도 이어지게 localStorage 에 둔다(언어별).
const CR_KEY = LANG === "en" ? "course_run_en" : "course_run";
let CR = JSON.parse(localStorage.getItem(CR_KEY) || "null"); // { key, day(=회차), step, score, pkg, review, plan, answers, graded, i, blitz }
const saveCR = () => localStorage.setItem(CR_KEY, JSON.stringify(CR));
// 문형 목록에서 연 「문형만 보기」(CR.study). 그동안 하던 회차는 CR_HOLD_KEY 에 치워 두었다가 나올 때 되돌림.
// 앱을 닫았다 열거나 다른 탭으로 가면 문형만 보기는 버리고 하던 회차로 돌아감
const CR_HOLD_KEY = CR_KEY + "_hold";
function dropStudy() {
  if (!CR?.study) return;
  let hold = null;
  try { hold = JSON.parse(localStorage.getItem(CR_HOLD_KEY) || "null"); } catch {}
  localStorage.removeItem(CR_HOLD_KEY);
  CR = hold;
  saveCR();
}
dropStudy();
let CLIST = false; // 코스 화면에서 「회차별 문형」 목록을 보고 있음
let TOEIC_TIMER = null;
const stopToeicTimer = () => { if (TOEIC_TIMER) { clearInterval(TOEIC_TIMER); TOEIC_TIMER = null; } };
const stepsOf = () => {
  if (CR?.study) return [["lecture", "🎯 문형 수업"]];
  if (CR?.pkg?.test) {
    return CR?.pkg?.toeic?.length
      ? [["test", "주간 말하기 시험"], ["toeic", "⏱ 토익 미니 테스트"], ["talk", "미니 회화"], ["done", "완료"]]
      : [["test", "주간 시험"], ["talk", "미니 회화"], ["done", "완료"]];
  }
  // 일본어도 영어와 같은 차례(12/2): 낱말을 말하면서 익힌 다음 문형 수업. 예전 일본어 「원어민 직강」(듣는 강의)은 쓰지 않음
  // 패턴 연습 단계는 영어 입문·기초반에만 있음(12/2). 일본어와 영어 초중급 이상은 문형 수업의 「바꿔 말하기 · 길게 말하기」와
  // 집중 스피킹이 같은 일을 해서 겹쳤음. 입문·기초반은 「조각을 영어 순서로 놓아 보기」가 다른 단계에 없어서 남김
  const s2 = [["prep", "📚 표현·단어"], ["lecture", "🎯 문형 수업"]];
  if (isEnFoundation()) s2.push(["pattern", "🗣️ 패턴 연습"]);
  s2.push(["drills", "⚡ 집중 스피킹"]);
  if (CR?.pkg?.toeic?.length) s2.push(["toeic", "📝 토익"]);
  return [...s2, ["qa", "🎥 원어민 Q&A"], ["talk", "미니 회화"], ["review", "복습"], ["done", "완료"]];
};
const hasPatternStep = () => stepsOf().some(([k]) => k === "pattern");
let CR_BLITZ_NET = { fetching: false, err: "", waiting: false };
let CR_QA_LOADING = false;
let CR_QA_ERR = "";
let CR_LEC_LOADING = false;
let CR_LEC_ERR = "";
const DUMMY_QA_RE = /実際にこう聞かれたらどう答えますか|この場面ならどう言いますか|Let's practice this in a real conversation|How would you say this naturally/;
const isValidQaList = (qa) => Array.isArray(qa) && qa.length > 0 && !qa.some((x) => DUMMY_QA_RE.test(String(x?.q_ja || "")));
const LEC = { gen: 0, timer: null, playing: false };
function stopLecture() {
  LEC.gen++;
  LEC.playing = false;
  if (LEC.timer) { clearTimeout(LEC.timer); LEC.timer = null; }
}
function prefetchCourseQa() {
  if (!CR || CR.pkg?.test || CR_QA_LOADING) return;
  if (isValidQaList(CR.pkg?.qa)) return;
  const runDay = CR.day;
  CR_QA_LOADING = true;
  CR_QA_ERR = "";
  api("/api/course/qa", { method: "POST", body: JSON.stringify({ n: runDay }) })
    .then((r) => {
      if (!CR || CR.day !== runDay) return;
      const items = (r.qa || []).filter((x) => x?.q_ja && x?.model_ja);
      if (isValidQaList(items)) { CR.pkg.qa = items; saveCR(); }
    })
    .catch(() => {})
    .finally(() => { CR_QA_LOADING = false; });
}
let PL = null;   // 진단 진행 { i, answers, result, check }
let PICK = null; // 반을 고른 뒤 주 횟수 고르기 { key }

// 반별 고정 마스터 커리큘럼 달성률 + 졸업 후 가능한 대화(Can-do) 6가지 체크리스트 카드
function canDoCard(courseKey, co = null) {
  const syl = S.courseMeta?.SYLLABUS?.[courseKey];
  if (!syl) return null;
  let doneUnits = 0;
  const doneUnitSet = new Set();
  if (co) {
    let fallbackDone = 0;
    for (const d of co.plan || []) {
      if (!co.done?.[d.n]) continue;
      if (d.unitNo) doneUnitSet.add(d.unitNo);
      else if (!d.test) fallbackDone++;
    }
    doneUnits = Math.min(syl.totalUnits, doneUnitSet.size + fallbackDone);
  }
  const pct = Math.round((doneUnits / Math.max(1, syl.totalUnits)) * 100);
  const items = (syl.canDo || []).map((txt, idx) => {
    const startU = idx * 4 + 1, endU = Math.min(syl.totalUnits, (idx + 1) * 4);
    const unlocked = co && doneUnits >= endU;
    const active = co && doneUnits >= startU - 1 && doneUnits < endU && idx === Math.min(5, Math.floor(doneUnits / 4));
    return el("li", { class: unlocked ? "ok" : active ? "now" : "" },
      el("span", { class: "cd-ico" }, unlocked ? "✅" : active ? "🔵" : "○"),
      el("div", { class: "cd-txt" }, el("span", {}, txt), el("em", {}, `유닛 ${startU}~${endU}`)));
  });
  const roadmapList = el("div", { class: "roadmap-list" }, (syl.units || []).map((u) => {
    const isDone = doneUnitSet.has(u.unitNo) || (co && !doneUnitSet.size && u.unitNo <= doneUnits);
    return el("div", { class: "rm-item" + (isDone ? " done" : "") },
      el("span", { class: "rm-no" }, isDone ? "✓" : String(u.unitNo)),
      el("div", { class: "rm-body" },
        el("b", { lang: LANG }, u.pattern),
        el("span", {}, `${u.pattern_ko} · ${u.theme_ko}`)),
      u.grammar_tag ? el("span", { class: "rm-tag" }, u.grammar_tag) : null);
  }));

  // 진행 중인 코스 화면에서는 컴팩트하게 요약(현재 목표 1줄 + 펼치기)해 4주 표가 첫 화면에 보이도록 최적화
  if (co) {
    const unlockedN = Math.min(6, Math.floor(doneUnits / 4));
    const curIdx = Math.min(5, Math.floor(doneUnits / 4));
    const curTxt = syl.canDo?.[curIdx] || "";
    return el("div", { class: "card cando-card" },
      el("div", { class: "cd-head" },
        el("span", { class: "lab blue" }, "🎓 졸업 목표 · 고정 커리큘럼"),
        el("b", { class: "cd-pct" }, `${doneUnits}/${syl.totalUnits}유닛 · ${pct}%`)),
      el("div", { class: "cd-badge" }, syl.badge),
      el("div", { class: "limit", style: "margin:8px 0 10px" }, el("i", { style: `width:${pct}%;background:var(--brand)` })),
      el("div", { class: "cando-now" + (unlockedN >= 6 ? " ok" : "") },
        el("span", { class: "cd-ico" }, unlockedN >= 6 ? "🎉" : "🔵"),
        el("div", { class: "cd-txt" },
          el("em", {}, unlockedN >= 6 ? "6가지 졸업 목표 모두 달성!" : `지금 단계 목표 (${unlockedN}/6 달성 · 유닛 ${curIdx * 4 + 1}~${Math.min(syl.totalUnits, (curIdx + 1) * 4)})`),
          el("span", {}, curTxt))),
      el("details", { class: "roadmap-det" },
        el("summary", {}, "졸업 후 가능한 대화 6가지"),
        el("ul", { class: "cando-list", style: "margin-top:8px" }, items)));
  }

  // 반 고르기(PICK) 미리보기 화면에서는 6가지 Can-do를 바로 펼쳐 확신을 줌
  return el("div", { class: "card cando-card" },
    el("div", { class: "cd-head" },
      el("span", { class: "lab blue" }, "🎓 졸업 목표 · 검증된 고정 커리큘럼"),
      el("span", { class: "mini", style: "pointer-events:none" }, syl.duration)),
    el("div", { class: "cd-badge" }, syl.badge),
    el("div", { class: "note", style: "margin:4px 0 8px" }, "이 반을 완수하면 아래 6가지 실전 대화가 가능해져요:"),
    el("ul", { class: "cando-list" }, items),
    el("details", { class: "roadmap-det" },
      el("summary", {}, `📚 고정 마스터 커리큘럼 ${syl.totalUnits}유닛 전체 보기`),
      roadmapList));
}

// 이번 주(월~일, 일본 시간) 몇 번 했는지와 연속 달성 주
function weekKey(dateStr) {
  const d = new Date(dateStr + "T12:00:00+09:00");
  const dow = (d.getUTCDay() + 6) % 7; // 월=0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
function weekStats(co) {
  const count = {};
  Object.values(co.done || {}).forEach((x) => { const k = weekKey(x.date); count[k] = (count[k] || 0) + 1; });
  const thisWeek = weekKey(S.today);
  const now = count[thisWeek] || 0;
  let streak = 0;
  const d = new Date(thisWeek + "T12:00:00+09:00");
  if (now < co.perWeek) d.setUTCDate(d.getUTCDate() - 7); // 이번 주는 아직 진행 중이면 지난주부터 셈
  for (;;) { const k = d.toISOString().slice(0, 10); if ((count[k] || 0) >= co.perWeek) { streak++; d.setUTCDate(d.getUTCDate() - 7); } else break; }
  const last8 = [];
  const e = new Date(thisWeek + "T12:00:00+09:00");
  for (let i = 0; i < 8; i++) { const k = e.toISOString().slice(0, 10); last8.unshift({ k, n: count[k] || 0 }); e.setUTCDate(e.getUTCDate() - 7); }
  return { now, streak, last8 };
}

function perWeekPicker(onPick, current) {
  const rec = S.courseMeta.PER_WEEK;
  return el("div", { class: "card" },
    el("b", {}, "주에 몇 번 하실래요?"),
    el("div", { class: "note" }, LANG === "en"
      ? `완전 처음 배울 때는 짧게 자주가 잘 남아요. 추천: 주 ${rec}회 × 15~20분. 토익반부터는 주 4회 × 30분.`
      : `추천: 주 ${rec}회 × 25분. 4주(${rec * 4}회차)마다 진단을 다시 봐서 처음과 견줘요.`),
    el("div", { class: "levels", style: "margin-top:10px" }, [2, 3, 4, 5, 6].map((n) =>
      el("button", { class: (current || rec) === n ? "on" : "", onclick: () => onPick(n) }, `${n}${n === rec ? "★" : ""}`))),
    el("div", { class: "level-desc" }, "★ 추천. 매주 마지막 회차는 주간 시험이에요. 나중에 바꿀 수 있어요."));
}

function syncCourseChrome() {
  const active = currentView === "course" && !!CR && !!S?.course && CR.key === S.course.key && S.course.v === 2 && !COURSE_AWAY;
  document.body.classList.toggle("in-course-day", active);
}

function renderCourse() {
  stopToeicTimer();
  syncCourseChrome();
  const root = $("#view-course");
  holdScroll(root, CR && S.course && CR.key === S.course.key ? `day-${CR.step}-${CR.i}-${CR.blitz?.i ?? ""}-${CR.blitz?.done ? "d" : ""}-${CR.graded ? "g" : ""}` : PL ? `pl-${PL.i}` : PICK ? "pick" : CLIST ? "course-list" : "course-main");
  if (CR && S.course && CR.key === S.course.key && S.course.v === 2 && !COURSE_AWAY) return renderDay(root);
  if (PL) { renderPlacement(root); root.prepend(backBar(PL.check ? "4주 진단" : "진단 시험", goBack)); return; }
  const C = S.courseMeta;
  if (PICK) {
    const c = C.COURSES.find((x) => x.key === PICK.key);
    put(root, el("div", { class: "card" }, el("div", { class: "id-sub" }, "고른 반"), el("b", {}, c.name), el("div", { class: "note" }, c.desc)),
      canDoCard(PICK.key),
      perWeekPicker((n) => beginCourse(PICK.key, n)),
      el("button", { class: "secondary", style: "width:100%", onclick: () => { PICK = null; renderCourse(); } }, "← 반 다시 고르기"));
    return;
  }
  if (!S.course) {
    put(root,
      el("div", { class: "card idcard" },
        el("div", { class: "id-sub" }, `${LNAME} 코스`), el("div", { class: "id-rank" }, "검증된 24유닛 고정 커리큘럼"),
        el("div", { class: "id-sub", style: "margin-top:6px" }, `표현·단어 → 문형 수업 → ⚡ 집중 스피킹(한 군데씩 바꿔 말하기)${LANG === "en" ? " → (토익반은 Part 2~7 + 타이머 시험)" : ""} → 원어민 Q&A → 미니 회화 → 복습. 빠짐없이 밟고 4주마다 진단으로 실력을 검증해요.`)),
      el("button", { class: "challenge", onclick: () => { PL = { i: 0, answers: [] }; renderCourse(); } },
        el("span", { class: "ico" }, "📝"), el("div", {}, el("b", {}, "5분 진단 시험 보고 반 정하기"), el("span", {}, `한국어 문장 6개를 ${LNAME}로 말해요.${LANG === "en" ? " 하나도 못 해도 괜찮아요. 입문반부터 시작해요." : ""}`))),
      S.placement ? el("div", { class: "card" }, el("b", {}, "지난 진단 결과: " + (C.COURSES.find((c) => c.key === S.placement.course)?.name || "")), el("div", { class: "note" }, S.placement.comment_ko)) : null,
      el("div", { class: "h" }, "반 바로 고르기 (눌러서 24유닛 로드맵 확인)"),
      el("div", { class: "scenes" }, C.COURSES.map((c) => {
        const syl = C.SYLLABUS?.[c.key];
        return el("button", { class: "scene tile", onclick: () => { PICK = { key: c.key }; renderCourse(); } },
          S.placement?.course === c.key ? el("small", {}, "추천") : null,
          el("b", {}, c.name),
          el("span", {}, c.desc),
          syl ? el("em", { class: "tile-goal" }, `${syl.totalUnits}유닛 · 목표 보기`) : null,
          el("i", { class: "tile-emoji" }, tileEmoji(c.key)));
      })));
    return;
  }
  const co = S.course;
  if (co.v !== 2) {
    // 옛 30일 코스: 주 횟수만 정하면 끝낸 회차는 그대로 두고 이어서 짬
    put(root, el("div", { class: "card" }, el("b", {}, "코스가 「주 몇 회 목표」 방식으로 바뀌었어요"),
      el("div", { class: "note" }, `${co.name}에서 끝낸 ${Object.keys(co.done).length}회차는 그대로 남고, 남은 회차를 주 횟수에 맞춰 다시 짜요.`)),
      perWeekPicker(async (n) => { put(root, el("div", { class: "card" }, thinkingEl("남은 회차를 짜는 중"))); try { const r = await api("/api/course/per-week", { method: "POST", body: JSON.stringify({ perWeek: n }) }); S.course = r.course; } catch (e) { toast(e.message); } renderCourse(); }));
    return;
  }
  if (CLIST) return renderPatternList(root);
  const doneN = Object.keys(co.done).length;
  const next = co.plan.find((d) => !co.done[d.n]);
  const ws = weekStats(co);
  const block = (co.blocks || [])[(co.blocks || []).length - 1] || { from: 1, to: co.plan.length };
  const needCheck = !next; // 이번 4주를 다 끝냄 → 진단
  const weeks = [];
  for (let i = block.from; i <= block.to; i += co.perWeek) weeks.push(co.plan.slice(i - 1, Math.min(i - 1 + co.perWeek, block.to)));
  const lastCheck = co.checks?.[co.checks.length - 1];
  put(root,
    el("div", { class: "card idcard" },
      el("div", { class: "id-top" }, el("div", {}, el("div", { class: "id-sub" }, "지금 코스"), el("div", { class: "id-rank" }, co.name)),
        el("div", { class: "id-streak" }, el("div", { class: "id-sub" }, "이번 주"), el("b", {}, `${ws.now}/${co.perWeek}회`))),
      el("div", { class: "xpbar" }, el("i", { style: `width:${Math.min(100, (ws.now / co.perWeek) * 100)}%` })),
      el("div", { class: "id-foot" }, el("span", {}, ws.streak ? `🔥 ${ws.streak}주 연속 목표 달성` : "이번 주 목표를 채워 연속 기록을 시작해요"), el("span", {}, `누적 ${doneN}회차`))),
    el("div", { class: "weekbars" }, ws.last8.map((w) => el("div", { class: "wb" + (w.n >= co.perWeek ? " ok" : "") + (w.k === weekKey(S.today) ? " cur" : "") }, el("i", { style: `height:${Math.min(1, w.n / co.perWeek) * 100}%` }), el("span", {}, w.k.slice(5).replace("-", "/"))))),
    needCheck
      ? el("button", { class: "challenge", onclick: () => { PL = { i: 0, answers: [], check: true }; renderCourse(); } },
          el("span", { class: "ico" }, "🏁"), el("div", {}, el("b", {}, "4주 끝! 진단 다시 보기"), el("span", {}, "처음 점수와 견주고, 통과하면 다음 반으로 올라가요.")))
      : CR && CR.key === co.key && COURSE_AWAY ? el("button", { class: "challenge", onclick: () => openDay(CR.day) },
          el("span", { class: "ico" }, "▶"), el("div", {}, el("b", {}, `${CR.day}회차 이어 하기`), el("span", {}, `하던 단계부터 · ${(stepsOf()[CR.step] || [])[1] || ""}`)))
      : el("button", { class: "challenge", onclick: () => openDay(next.n) },
          el("span", { class: "ico" }, next.test ? "📝" : "▶"),
          el("div", {}, el("b", {}, `${next.n}회차 ${next.test ? "주간 시험" : "시작"}`), el("span", {}, `${next.theme_ko} · ${next.pattern}`))),
    el("button", { class: "secondary", style: "width:100%;margin-bottom:10px", onclick: () => { CLIST = true; renderCourse(); root.scrollTop = 0; } }, "📋 회차별 문형 목록 · 복습과 미리 공부"),
    canDoCard(co.key, co),
    lastCheck ? el("div", { class: "card" }, el("div", { class: "note" }, `지난 진단 ${lastCheck.total}/60점${co.baseline != null ? ` · 처음 ${co.baseline}점에서 ${lastCheck.total - co.baseline >= 0 ? "+" : ""}${lastCheck.total - co.baseline}` : ""}`)) : null,
    el("div", { class: "h" }, `이번 4주 · ${block.from}~${block.to}회차`),
    weeks.map((wk, wi) => el("div", { class: "weekrow" }, el("span", { class: "wk-lab" }, `${wi + 1}주`),
      el("div", { class: "daygrid wk" }, wk.map((d) => {
        const done = co.done[d.n];
        const open = done || d.n === next?.n;
        return el("button", { class: "dayc" + (done ? " done" : "") + (d.n === next?.n ? " now" : "") + (d.test ? " test" : ""), disabled: !open, title: `${d.theme_ko} · ${d.pattern}`, onclick: () => openDay(d.n) },
          el("b", {}, d.n), el("span", {}, d.test ? "시험" : done ? `${done.score}점` : ""));
      })))),
    next ? [el("div", { class: "h" }, "다음 회차 미리 보기"), el("div", { class: "card" }, el("b", { lang: LANG }, next.pattern), el("div", { class: "note" }, next.pattern_ko + " · " + next.focus_ko))] : null,
    el("div", { class: "row-btns" },
      el("button", { class: "secondary", onclick: () => { const box = perWeekPicker(async (n) => { try { const r = await api("/api/course/per-week", { method: "POST", body: JSON.stringify({ perWeek: n }) }); S.course = r.course; toast(`주 ${n}회로 바꿨어요`); } catch (e) { toast(e.message); } renderCourse(); }, co.perWeek); root.append(box); box.scrollIntoView({ behavior: "smooth" }); } }, `주 ${co.perWeek}회 · 바꾸기`),
      el("button", { class: "secondary", onclick: async () => { if (!confirm(`${co.name}을 1회차부터 최신 업데이트 커리큘럼·자료로 새로 시작할까요?\n(기존 XP·단어장·성적표 기록은 그대로 유지돼요)`)) return; await beginCourse(co.key, co.perWeek); } }, "🔄 1회차부터 새로"),
      el("button", { class: "secondary", onclick: async () => { if (!confirm("코스를 그만두고 반을 다시 고를까요? (지난 기록은 남아요)")) return; await api("/api/course/quit", { method: "POST", body: "{}" }); S.course = null; CR = null; saveCR(); renderCourse(); } }, "반 바꾸기")));
}

// 회차별 문형 목록: 이 반에서 배우는 문형을 회차 차례로 한눈에. 줄을 누르면 그 회차의 문형 수업만 따로 엶
// (끝낸 회차는 복습, 아직 안 한 회차는 미리 공부). 주간 시험 줄과, 아직 회차가 안 정해진 뒤쪽 문형은 보기만 함
function renderPatternList(root) {
  const co = S.course;
  const C = S.courseMeta;
  const SY = C?.SYLLABUS || {};
  const next = co.plan.find((d) => !co.done[d.n]);
  const lessons = co.plan.filter((d) => !d.test);
  const doneCnt = lessons.filter((d) => co.done[d.n]).length;
  const planned = new Set(co.plan.filter((d) => d.unitNo).map((d) => d.unitNo));
  const later = (SY[co.key]?.units || []).filter((u) => !planned.has(u.unitNo));
  const goalOf = (key) => String(SY[key]?.badge || "").replace(/^도달 목표:\s*/, "");
  // 줄: 문형 · 뜻 · 쓰는 곳(그 문형으로 무엇을 말하게 되는지). 사용자 말(12/2): 「저 문형까지 배우면 이런 것까지 할 수 있겠구나 하는 마음으로 본다」
  const body = (d) => el("div", { class: "rm-body" },
    el("b", { lang: LANG }, d.pattern),
    el("span", {}, d.pattern_ko),
    d.theme_ko ? el("span", { class: "pl-use" }, el("i", {}, "쓰는 곳"), d.theme_ko) : null);
  const row = (d) => {
    const done = !!co.done[d.n];
    const no = el("span", { class: "rm-no" }, done ? "✓" : String(d.n));
    if (d.test) return el("div", { class: "pl-row test" + (done ? " done" : "") }, no, el("div", { class: "rm-body" }, el("span", {}, d.theme_ko)));
    return el("button", { type: "button", class: "pl-row" + (done ? " done" : "") + (d.n === next?.n ? " now" : ""), onclick: () => openStudy(d.n) },
      no, body(d), el("span", { class: "pl-act" }, done ? "복습" : "미리 공부"));
  };
  // 다른 반: 이름 · 도달 목표 한 줄만 보이고, 누르면 그 반의 문형이 펼쳐짐(보기만)
  const ladder = C?.COURSES || [];
  const at = ladder.findIndex((c) => c.key === co.key);
  const otherClass = (c, when) => {
    const units = SY[c.key]?.units || [];
    if (!units.length) return null;
    return el("details", { class: "card pl-card pl-other" },
      el("summary", {},
        el("div", { class: "pl-sum" }, el("span", { class: "pl-when" }, when), el("b", {}, c.name), el("span", { class: "pl-cnt" }, `문형 ${units.length}개`)),
        el("div", { class: "pl-goal" }, goalOf(c.key) || c.desc)),
      el("div", { class: "pl-list" }, units.map((u) => el("div", { class: "pl-row later" }, el("span", { class: "rm-no" }, String(u.unitNo)), body(u)))));
  };
  const after = at >= 0 ? ladder.slice(at + 1) : [];
  const before = at > 0 ? ladder.slice(0, at) : [];
  const total = ladder.reduce((n, c) => n + (SY[c.key]?.units || []).length, 0);
  put(root,
    backBar("회차별 문형", () => { CLIST = false; renderCourse(); }),
    // 전체 길: 반을 차례로, 지금 반만 진하게
    ladder.length > 1 ? el("div", { class: "pl-ladder" }, ladder.map((c, k) => [k ? el("i", {}, "›") : null, el("span", { class: k === at ? "on" : "" }, c.name)])) : null,
    ladder.length > 1 ? el("div", { class: "pl-total" }, `전체 ${ladder.length}개 반 · 문형 ${total}개. 지금은 ${at + 1}번째 반이에요.`) : null,
    el("div", { class: "card pl-card" },
      el("div", { class: "pl-head" }, el("b", {}, co.name), el("span", {}, `${doneCnt}/${lessons.length}회차 끝냄`)),
      goalOf(co.key) ? el("div", { class: "pl-goal" }, goalOf(co.key)) : null,
      el("div", { class: "note" }, "줄을 누르면 그 회차의 문형 수업만 따로 열려요. 끝낸 회차는 복습, 아직 안 한 회차는 미리 공부예요."),
      el("div", { class: "pl-list" }, co.plan.map(row))),
    later.length ? [
      el("div", { class: "h" }, `${co.name}에서 그다음에 배울 문형 ${later.length}개`),
      el("div", { class: "card pl-card" },
        el("div", { class: "note" }, "지금 4주를 끝내고 진단을 보면 회차가 정해져요."),
        el("div", { class: "pl-list" }, later.map((u) => el("div", { class: "pl-row later" }, el("span", { class: "rm-no" }, "·"), body(u))))),
    ] : null,
    after.length ? [el("div", { class: "h" }, "이 반 다음에 가는 반"), after.map((c, k) => otherClass(c, k ? "그 뒤" : "다음 반"))] : null,
    before.length ? [el("div", { class: "h" }, "앞에 있는 반"), before.map((c) => otherClass(c, "앞 반"))] : null);
}
// 그 회차의 문형 수업만 따로 열기. 하던 회차가 있으면 치워 두었다가 나올 때 되돌림. 코스 진행·점수·완료 기록은 건드리지 않음
async function openStudy(n) {
  const root = $("#view-course");
  const fresh = !S.course.done[n];
  put(root, el("div", { class: "card" }, thinkingEl(fresh ? `${n}회차 문형을 준비하는 중 (처음 열 때 20초쯤)` : `${n}회차 문형을 불러오는 중`)));
  try {
    const r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n, peek: true }) });
    if (currentView !== "course") return;
    if (CR && !CR.study) localStorage.setItem(CR_HOLD_KEY, JSON.stringify(CR));
    CR = { key: S.course.key, day: n, step: 0, score: 0, pkg: r.pkg, review: [], plan: r.plan, i: 0, answers: [], graded: null, sv: 2, study: true };
    saveCR();
    COURSE_AWAY = false;
    CR_LEC_ERR = ""; CR_LES_ERR = "";
    renderCourse();
  } catch (e) { toast(e.message); renderCourse(); }
}
function closeStudy() {
  clearTimeout(CR_LES_TIMER); stopLecture(); stopSpeak(); stopMyAudio(); stopLines();
  if (rec) { try { rec.abort(); } catch {} }
  dropStudy();
  COURSE_AWAY = true; // 치워 둔 회차가 있어도 곧바로 그 회차로 들어가지 않고 목록으로
  CLIST = true;
  renderCourse();
  $("#view-course").scrollTop = 0;
}

async function beginCourse(key, perWeek) {
  const root = $("#view-course");
  put(root, el("div", { class: "card" }, thinkingEl("고정 마스터 커리큘럼을 준비하는 중")));
  try {
    const r = await api("/api/course/start", { method: "POST", body: JSON.stringify({ key, perWeek }) });
    S.course = r.course; PL = null; PICK = null; CR = null; saveCR();
    const c = S.courseMeta.COURSES.find((x) => x.key === key);
    if (c) setLevel(c.level);
    if (r.seededVocab > 0) {
      toast(`📦 레벨 맞춤 필수 덩어리 ${r.seededVocab}개가 코스와 단어장에 자동 세팅됐어요!`, "gold");
      api("/api/vocab/state", { method: "POST", body: "{}" }).then((x) => {
        VB = x;
        SAVED = new Set((x.saved || []).map((i) => i.w));
        SAVED_IDS = new Map((x.saved || []).map((i) => [i.w, i.id]));
      }).catch(() => {});
    }
    renderCourse();
  } catch (e) { toast(e.message); renderCourse(); }
}

// 진단 시험(처음, 그리고 4주마다)
function renderPlacement(root) {
  const P = S.courseMeta.PLACEMENT;
  if (PL.result) {
    const r = PL.result;
    const c = S.courseMeta.COURSES.find((x) => x.key === r.course);
    const ck = PL.checkInfo;
    put(root,
      el("div", { class: "card" }, el("div", { class: "report-top" }, el("div", { class: "stamp txt" }, `${r.total}`),
        el("div", {}, el("div", { class: "big" }, ck ? "4주 진단" : c.name + " 추천"),
          el("div", { class: "sub" }, ck ? (ck.prev != null ? `지난번 ${ck.prev}점 → 이번 ${ck.total}점 (${ck.total - ck.prev >= 0 ? "+" : ""}${ck.total - ck.prev})` : `이번 ${ck.total}점`) + (ck.baseline != null ? ` · 처음 ${ck.baseline}점` : "") : "60점 만점")))),
      el("div", { class: "card" }, el("div", { class: "note" }, r.comment_ko)),
      r.items.map((x, i) => el("div", { class: "card q" }, el("div", { class: "q-t" }, `${i + 1}. ${P[i]}  ·  ${x.score}/10`),
        el("div", { class: "note", lang: LANG }, "내 답: " + (PL.answers[i] || "(무응답)")), el("div", { class: "model", lang: LANG }, x.natural), el("div", { class: "note tip" }, x.why_ko))),
      ck
        ? [ck.up ? el("button", { class: "primary", onclick: () => { PL = null; PICK = { key: ck.up }; renderCourse(); } }, `통과! ${ck.upName}으로 올라가기`) : el("div", { class: "note tip", style: "margin-bottom:8px" }, "아직 이 반에서 다지는 게 좋아요. 약한 부분을 앞에 두고 다음 4주를 짜요."),
           el("button", { class: ck.up ? "secondary" : "primary", style: "width:100%;margin-top:8px", onclick: async () => { put(root, el("div", { class: "card" }, thinkingEl("다음 4주를 짜는 중 (20~30초)"))); try { const x = await api("/api/course/next-block", { method: "POST", body: "{}" }); S.course = x.course; } catch (e) { toast(e.message); } PL = null; renderCourse(); } }, "이 반으로 다음 4주")]
        : [el("button", { class: "primary", onclick: () => { PL = null; PICK = { key: r.course }; renderCourse(); } }, `${c.name}으로 시작`),
           el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { PL = null; renderCourse(); } }, "다른 반 고르기")]);
    return;
  }
  if (PL.i >= P.length) {
    put(root, el("div", { class: "card" }, thinkingEl("채점하는 중")));
    api("/api/course/placement", { method: "POST", body: JSON.stringify({ answers: PL.answers, check: !!PL.check }) })
      .then((r) => { PL.result = r.placement; PL.checkInfo = r.check; S.placement = r.placement; if (r.course) S.course = r.course; renderCourse(); })
      .catch((e) => { toast(e.message); PL = null; renderCourse(); });
    return;
  }
  put(root, el("div", { class: "h" }, `${PL.check ? "4주 진단" : "진단"} ${PL.i + 1} / ${P.length}`),
    answerCard({ prompt: P[PL.i], hint: `${LNAME}로 말해 보세요. 모르면 「모르겠어요」.`, onDone: (said) => { PL.answers[PL.i] = said; PL.i++; renderCourse(); } }));
}

// ---------- 실사 원어민 코치 엔진 (표정 3종: ask / listen / smile + 영상통화 프레임 + MP4 확장 슬롯) ----------
const COACHES = {
  ja: [
    { id: "ja-yui", name: "유이", role: "도쿄 친구", voice: "f" },
    { id: "ja-kenji", name: "켄지", role: "비즈니스 선배", voice: "m" },
  ],
  en: [
    { id: "en-jake", name: "Jake", role: "미국인 친구", voice: "m" },
    { id: "en-sarah", name: "Sarah", role: "비즈니스 매니저", voice: "f" },
  ],
};
const PRELOADED_COACHES = new Set();
function coachList() { return COACHES[LANG] || COACHES.ja; }
function activeCoach() {
  const list = coachList();
  const saved = getPref("coachId", "");
  return list.find((c) => c.id === saved) || list[0];
}
function coachImg(coach, mood = "ask") {
  return `./coaches/${coach.id}-${mood}.jpg`;
}
function preloadCoach(coach = activeCoach()) {
  if (!coach || PRELOADED_COACHES.has(coach.id)) return;
  PRELOADED_COACHES.add(coach.id);
  for (const m of ["ask", "listen", "smile"]) {
    const img = new Image();
    img.src = coachImg(coach, m);
  }
}
function toggleCoach(onChange) {
  const list = coachList();
  const cur = activeCoach();
  const next = list[(list.findIndex((c) => c.id === cur.id) + 1) % list.length];
  setPref("coachId", next.id);
  setPref("ttsVoice", next.voice);
  preloadCoach(next);
  toast(`원어민 코치: ${next.name} (${next.role})`);
  onChange?.(next);
  return next;
}
function coachAvatarBtn({ mood = "listen", onSwitch = null, showName = false } = {}) {
  const c = activeCoach();
  preloadCoach(c);
  const img = el("img", { src: coachImg(c, mood), alt: c.name });
  const wrap = el("span", { class: "spk-avatar" + (mood === "ask" ? " speaking" : mood === "smile" ? " smile" : "") }, img);
  const btn = el("button", { type: "button", class: "spk-avatar-btn", title: `${c.name} (${c.role}) · 누르면 코치 바꾸기`, onclick: () => { toggleCoach(); onSwitch?.(); } },
    wrap, showName ? el("span", {}, c.name) : null);
  btn.setMood = (m) => {
    img.src = coachImg(activeCoach(), m);
    wrap.className = "spk-avatar" + (m === "ask" ? " speaking" : m === "smile" ? " smile" : "");
  };
  return btn;
}

// 보이스 튜터 패널 (흔들림 ZERO: 고정 원형 포트레이트 + 실시간 음파 오라 링 + 5단 이퀄라이저 + 자막)
// variant: "call"(다크 보이스 콜, Q&A) | "studio"(개념 강의 상단 바) | "strip"(1:1 수업 슬림 파트너 바)
function coachVideoFrame({ coach = activeCoach(), mood = "ask", subJa = "", subKo = "", maskedSub = false, compact = false, variant = "", onSwitchCoach = null, onReplay = null, extraBtn = null, videoSrc = "" } = {}) {
  preloadCoach(coach);
  const modeVar = variant || (compact ? "strip" : "call");
  let curCoach = coach;
  const img = el("img", { src: coachImg(coach, mood), alt: coach.name });
  const avRing = el("div", { class: "vp-avatar-wrap" },
    el("span", { class: "vp-aura", "aria-hidden": "true" }),
    el("span", { class: "vp-avatar" }, img),
    el("span", { class: "vp-dot", "aria-hidden": "true" }));

  const nameEl = el("b", { class: "vp-name" }, `${coach.name} · ${coach.role}`);
  const moodText = (m, anim) => {
    if (anim === "speaking" || (anim === "" && m === "ask")) return `${curCoach.name} 말하는 중`;
    if (m === "smile") return "자연스러워요! 완벽 통과";
    return "Listening… 듣는 중";
  };
  const statusTxt = el("span", { class: "vp-status" }, moodText(mood, ""));
  const eq = el("span", { class: "vp-eq", "aria-hidden": "true" }, el("i"), el("i"), el("i"), el("i"), el("i"));

  // 자막 줄바꿈 정리: 여러 문장은 문장 끝(。！？ / .!?)에서 깔끔하게 줄을 나누고, 긴 일본어 한 문장은 중간 쉼표(、)에서 균형 있게 나눔
  const formatSubLines = (raw, isTarget) => {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (isTarget && LANG !== "en") {
      const parts = s.split(/(?<=[。！？!?])(?=\s*[^\s」』）)])/).map((x) => x.trim()).filter(Boolean);
      if (parts.length >= 2) return parts.join("\n");
      if (s.length >= 20) {
        let best = -1, bestDist = Infinity;
        for (let i = 0; i < s.length; i++) {
          if (s[i] === "、" && i >= 6 && s.length - i >= 6) {
            const dist = Math.abs(i - s.length * 0.52);
            if (dist < bestDist) { bestDist = dist; best = i; }
          }
        }
        if (best > 0) return s.slice(0, best + 1) + "\n" + s.slice(best + 1).trim();
      }
      return s;
    }
    const parts = s.split(/(?<=[.!?])\s+(?=\S)/).map((x) => x.trim()).filter(Boolean);
    return parts.length >= 2 ? parts.join("\n") : s;
  };

  let subHidden = !!maskedSub;
  const initJaKo = /[가-힣]/.test(subJa || "");
  const subJaEl = el("div", { class: "cs-ja" + (initJaKo ? " is-ko" : ""), lang: initJaKo ? "ko" : LANG }, formatSubLines(subJa, !initJaKo));
  const subKoEl = el("div", { class: "cs-ko" }, formatSubLines(subKo, false));
  const subInner = el("div", { class: "vp-sub-inner" }, subJaEl, subKoEl);
  const subDotsEl = el("div", { class: "vp-sub-dots", hidden: true });
  const subBar = el("div", { class: "vp-sub" + (subHidden ? " masked" : ""), hidden: (!subJa && !subKo) || modeVar === "strip", onclick: () => {
    if (subHidden) { subHidden = false; subBar.classList.remove("masked"); if (subToggle) subToggle.textContent = "자막 숨김"; }
  } }, subInner, subDotsEl);

  const subToggle = (subJa || subKo) && modeVar === "call"
    ? el("button", { type: "button", class: "vp-btn", onclick: (e) => {
        e.stopPropagation();
        subHidden = !subHidden;
        subBar.classList.toggle("masked", subHidden);
        subToggle.textContent = subHidden ? "자막 보기" : "자막 숨김";
      } }, subHidden ? "자막 보기" : "자막 숨김")
    : null;
  const replayBtn = onReplay
    ? el("button", { type: "button", class: "vp-btn", onclick: (e) => { e.stopPropagation(); onReplay(); } }, "🔊 듣기")
    : null;
  const switchBtn = el("button", { type: "button", class: "vp-btn", title: "코치 바꾸기", onclick: (e) => {
    e.stopPropagation();
    const next = toggleCoach();
    curCoach = next;
    img.src = coachImg(next, curMood);
    nameEl.textContent = `${next.name} · ${next.role}`;
    statusTxt.textContent = moodText(curMood, curAnim);
    onSwitchCoach?.(next);
  } }, "🔄");

  let curMood = mood, curAnim = "";
  const stateCls = (m, anim) => {
    if (anim === "speaking" || (anim === "" && m === "ask")) return "speaking";
    if (m === "smile") return "smile";
    return "listening";
  };

  const vid = videoSrc ? el("video", { src: videoSrc, playsinline: true, controls: true, class: "vp-video" }) : null;
  const headerContent = modeVar === "call"
    ? [
        el("div", { class: "vp-call-bar" },
          el("span", { class: "vp-live-pill" }, el("i", { class: "vp-live-dot", "aria-hidden": "true" }), statusTxt),
          el("div", { class: "vp-btns" }, replayBtn, subToggle, extraBtn, switchBtn)),
        el("div", { class: "vp-call-hero" },
          avRing,
          el("div", { class: "vp-call-meta" }, nameEl, eq)),
      ]
    : [
        el("div", { class: "vp-top" },
          avRing,
          el("div", { class: "vp-info" },
            el("div", { class: "vp-line1" }, nameEl, eq),
            statusTxt),
          el("div", { class: "vp-btns-side" }, replayBtn, switchBtn)),
      ];

  const frame = el("div", { class: `voice-panel vp-${modeVar} ${stateCls(mood, "")}` },
    vid,
    ...headerContent,
    subBar);

  function setMood(m, anim = "") {
    curMood = m;
    curAnim = anim;
    img.src = coachImg(curCoach, m);
    const sc = stateCls(m, anim);
    frame.classList.remove("speaking", "listening", "smile");
    frame.classList.add(sc);
    statusTxt.textContent = moodText(m, anim);
  }
  let lastSubKey = `${subJa}|${subKo}`;
  function setSubtitle(ja, ko = "") {
    const nextKey = `${ja || ""}|${ko || ""}`;
    const isKoJa = /[가-힣]/.test(ja || "");
    subJaEl.lang = isKoJa ? "ko" : LANG;
    subJaEl.classList.toggle("is-ko", isKoJa);
    subJaEl.textContent = formatSubLines(ja, !isKoJa);
    subKoEl.textContent = formatSubLines(ko, false);
    if (modeVar !== "strip") subBar.hidden = !ja && !ko;
    if (modeVar === "call" && nextKey !== lastSubKey) {
      lastSubKey = nextKey;
      subInner.classList.remove("sub-anim");
      void subInner.offsetWidth;
      subInner.classList.add("sub-anim");
    }
  }
  function setProgress(idx, total, onPick = null) {
    if (!total || total <= 1) {
      subDotsEl.hidden = true;
      subDotsEl.replaceChildren();
      return;
    }
    subDotsEl.hidden = false;
    subDotsEl.replaceChildren(...Array.from({ length: total }, (_, i) => el("button", {
      type: "button",
      class: i === idx ? "on" : "",
      "aria-label": `${i + 1}번째 호흡`,
      onclick: (e) => { e.stopPropagation(); onPick?.(i); },
    })));
  }
  return { el: frame, setMood, setSubtitle, setProgress, video: vid };
}

let LESSON_COACH_CTRL = null;
function setLessonCoachMood(mood, anim = "") {
  try { LESSON_COACH_CTRL?.setMood(mood, anim); } catch {}
}

// ---------- 한 페이지 요약 노트 모달 (브런치 Pain Point 해결: 학원 프린트물처럼 한눈에 복습) ----------
function openDaySummaryModal(pkg, dayNum) {
  if (!pkg) return;
  const sheet = $("#sheet");
  sheet.dataset.modal = "summary";
  const row = (main, sub, reading = "", kind = "word") => {
    const sp = el("button", { class: "mini" }, "🔊");
    sp.onclick = () => speak(main, { btn: sp });
    return el("div", { class: "sum-row" },
      el("div", { class: "sr-txt" },
        el("b", { lang: LANG }, main),
        reading ? el("span", { style: "color:var(--brand);font-size:11.5px" }, reading) : null,
        sub ? el("span", {}, sub) : null),
      el("div", { class: "sr-btns" }, sp, starBtn({ text: main, reading, meaning_ko: sub || "", kind })));
  };
  const pat = pkg.pattern || {};
  put(sheet,
    el("div", { class: "sheet-head" },
      el("h2", {}, `📄 ${dayNum}회차 한 페이지 요약 노트`),
      el("button", { class: "mini", onclick: closeModal }, "닫기")),
    el("div", { class: "note", style: "margin-bottom:8px" }, `${pkg.theme_ko || ""} · 복습할 때 이 한 장만 훑어보세요.`),
    pat.form ? el("div", { class: "sum-sec" },
      el("h4", {}, "1. 오늘의 핵심 문형 & 설명"),
      el("div", { style: "font-family:var(--jp);font-size:18px;font-weight:800;color:var(--ink)" }, pat.form),
      pat.meaning_ko ? el("div", { style: "font-size:13.5px;font-weight:700;color:var(--brand);margin:2px 0 6px" }, pat.meaning_ko) : null,
      pat.explain_ko ? el("div", { class: "note", style: "margin-bottom:8px" }, pat.explain_ko) : null,
      ...(pat.examples || []).map((x) => row(x.ja, x.ko, x.reading || "", "sentence"))) : null,
    (pkg.expressions || []).length ? el("div", { class: "sum-sec" },
      el("h4", {}, `2. 핵심 표현 (${pkg.expressions.length})`),
      ...pkg.expressions.map((e) => row(e.ja, `${e.meaning_ko}${e.example_ja ? ` · 예) ${e.example_ja}` : ""}`, e.reading || "", "word"))) : null,
    (pkg.words || []).length ? el("div", { class: "sum-sec" },
      el("h4", {}, `3. 필수 단어 (${pkg.words.length})`),
      ...pkg.words.map((w) => row(w.ja, w.meaning_ko, w.reading || "", "word"))) : null,
    (pkg.qa || []).length ? el("div", { class: "sum-sec" },
      el("h4", {}, `4. 원어민 1:1 Q&A 핵심 문답 (${pkg.qa.length})`),
      ...pkg.qa.map((q) => row(q.model_ja, `Q: ${q.q_ja} (${q.q_ko})`, q.model_reading || "", "sentence"))) : null,
    (pkg.toeic || []).length ? el("div", { class: "sum-sec" },
      el("h4", {}, `5. 토익 핵심 포인트 (${pkg.toeic.length}세트)`),
      ...pkg.toeic.filter((t) => t.tag).map((t) => el("div", { class: "note", style: "margin:3px 0" }, `• Part ${t.part} · ${t.tag}`))) : null,
    el("button", { class: "primary", style: "margin-top:12px", onclick: closeModal }, "닫기"));
  $("#modal").hidden = false;
}

// ---------- 스픽(Speak) 스타일: 말한 문장 카운터 · 실시간 카라오케 · 3단계 빈칸 가림 스피킹 카드 ----------
function todayKeyLocal() { return S?.today || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
function getSpokenStats() {
  const today = todayKeyLocal();
  try {
    const raw = JSON.parse(getPref("spokenStats", "") || "{}");
    return { date: today, today: raw.date === today ? Number(raw.today) || 0 : 0, total: Number(raw.total) || 0 };
  } catch { return { date: today, today: 0, total: 0 }; }
}
function addSpokenCount(n = 1) {
  const st = getSpokenStats();
  st.today += n;
  st.total += n;
  setPref("spokenStats", JSON.stringify(st));
  return st;
}
function spokenStatsEl() {
  const st = getSpokenStats();
  return el("div", { class: "spk-stats" },
    el("div", {}, el("b", {}, `${st.today}`), el("span", {}, "오늘 말한 문장")),
    el("div", {}, el("b", {}, `${st.total}`), el("span", {}, "누적 말한 문장")));
}

function extractPatternKeys(form = "", extras = []) {
  const out = [];
  const push = (s) => {
    const t = String(s || "").replace(/[〜~_＿…・\(\)\[\]（）「」『』]/g, " ").replace(/\b(?:V|N|A|adj|adv|noun|verb|-ing|ing|동사|명사|형용사|문장)\b/gi, " ").replace(/\s+/g, " ").trim();
    if ((LANG === "en" ? t.length >= 3 : t.length >= 2) && !out.includes(t)) out.push(t);
  };
  String(form || "").split(/[/·,、]/).forEach(push);
  (extras || []).forEach((x) => push(x));
  return out.sort((a, b) => b.length - a.length);
}

const EN_CLOZE_STOP = new Set(["i", "you", "he", "she", "it", "we", "they", "me", "him", "her", "us", "them", "a", "an", "the", "is", "am", "are", "was", "were", "be", "to", "of", "in", "on", "at", "for", "with", "by", "from", "and", "or", "but", "so", "if", "as", "my", "your", "his", "our", "their", "this", "that", "these", "those", "do", "does", "did", "not", "no", "yes", "i'm", "it's", "that's", "don't", "can't", "won't"]);
const JA_CLOZE_SKIP = /^(?:は|が|を|に|で|と|も|の|へ|や|か|よ|ね|な|わ|さ|から|まで|より|けど|けれど|ので|のに|です|ます|でした|ました|だ|た|て|で|し|い|う|ん|いる|ある|する|なる)$/;

// 실시간 카라오케 + 패턴 강조 + 스마트 빈칸 마운트(영어/일본어 공용)
function mountKaraoke(hostEl, text, { reading = "", keys = [], maskMode = "open", forceBlank = "" } = {}) {
  const src = String(text || "").trim();
  let curMode = maskMode;
  let pieces = [];
  let enTargetWords = [];
  let jaStr = "", kanaStr = "", wordMap = [];
  let blankGroups = []; // [{ pieces, node, raw, normWords, kana, ja, peeked, revealed }]

  function buildPieces() {
    pieces = [];
    blankGroups = [];
    if (LANG === "en") {
      const rawToks = src.match(/[A-Za-z0-9'’-]+|[^A-Za-z0-9'’-]+/g) || [src];
      pieces = rawToks.map((raw) => {
        const isWord = /[A-Za-z0-9]/.test(raw);
        return { raw, isWord, norm: isWord ? (normEnTokens(raw)[0] || raw.toLowerCase()) : "", isKey: false, isBlank: false };
      });
      const wIdx = pieces.map((p, i) => (p.isWord ? i : -1)).filter((i) => i >= 0);
      enTargetWords = wIdx.map((i) => pieces[i].norm);

      const markPhrase = (phrase, asBlank) => {
        // 문장 쪽과 같은 방식으로 낱말을 나눠 견줌(예전에는 I'm 이 들어간 말이 안 맞아 엉뚱한 낱말이 빈칸이 됐음)
        const pw = (String(phrase || "").match(/[A-Za-z0-9'’-]+/g) || []).filter((raw) => /[A-Za-z0-9]/.test(raw)).map((raw) => normEnTokens(raw)[0] || raw.toLowerCase());
        if (!pw.length || pw.length > wIdx.length) return false;
        for (let a = 0; a <= wIdx.length - pw.length; a++) {
          let ok = true;
          for (let b = 0; b < pw.length; b++) if (!enTokLooseEq(pieces[wIdx[a + b]].norm, pw[b])) { ok = false; break; }
          if (ok) {
            for (let b = 0; b < pw.length; b++) {
              pieces[wIdx[a + b]].isKey = true;
              if (asBlank) pieces[wIdx[a + b]].isBlank = true;
            }
            return true;
          }
        }
        return false;
      };
      // 1) 핵심 패턴 강조
      for (const k of keys) markPhrase(k, false);
      // 가림 모드: 낱말을 전부 하나씩 가림(말한 낱말만 나타남)
      if (curMode === "cover") for (const i of wIdx) pieces[i].isBlank = true;
      // 2) 빈칸 모드일 때 빈칸 선정
      if (curMode === "cloze") {
        let blanked = false;
        if (forceBlank) blanked = markPhrase(forceBlank, true);
        if (!blanked) {
          for (const k of keys) {
            const kw = normEnTokens(k);
            if (kw.length && kw.length < wIdx.length && markPhrase(k, true)) { blanked = true; break; }
          }
        }
        if (!blanked && wIdx.length >= 2) {
          const cands = wIdx.filter((i) => !EN_CLOZE_STOP.has(pieces[i].raw.toLowerCase()) && pieces[i].norm.length >= 2);
          const pickFrom = cands.length ? cands : wIdx.slice(Math.floor(wIdx.length / 2));
          const want = Math.max(1, Math.min(3, Math.round(wIdx.length * 0.4)));
          // 문장 앞뒤 골고루 핵심 내용어 선택(전체를 다 가리지 않도록 최대 wIdx.length - 1)
          const cap = Math.min(want, wIdx.length - 1);
          const step = Math.max(1, Math.floor(pickFrom.length / cap));
          for (let j = 0, got = 0; j < pickFrom.length && got < cap; j += step, got++) {
            pieces[pickFrom[j]].isBlank = true;
          }
        }
      }
      return;
    }

    // 일본어: forceBlank / keys 경계를 먼저 살려 자른 뒤, 자연스러운 한자·가타카나·히라가나 어절로 분할
    wordMap = extractKanjiReadings(src, reading);
    const jaChunkRe = /[一-龥々ヶ]+[ぁ-ん]*|[ァ-ヶー]+|[A-Za-z0-9]+|[ぁ-ん]+|[^一-龥々ヶァ-ヶーA-Za-z0-9ぁ-ん]+/g;
    const splitWith = (str, needle, flag) => {
      if (!needle || !str.includes(needle)) return null;
      const idx = str.indexOf(needle);
      const out = [];
      if (idx > 0) (str.slice(0, idx).match(jaChunkRe) || []).forEach((t) => out.push({ raw: t, isKey: false, isBlank: false }));
      out.push({ raw: needle, isKey: true, isBlank: flag === "blank" });
      if (idx + needle.length < str.length) (str.slice(idx + needle.length).match(jaChunkRe) || []).forEach((t) => out.push({ raw: t, isKey: false, isBlank: false }));
      return out;
    };

    let arr = null;
    if (curMode === "cloze" && forceBlank) arr = splitWith(src, jaPhraseAnchor(src, forceBlank) || forceBlank, "blank");
    if (!arr) {
      for (const k of keys) {
        const hit = jaPhraseAnchor(src, k) || k;
        if (hit.length < src.length && src.includes(hit)) {
          arr = splitWith(src, hit, curMode === "cloze" ? "blank" : "key");
          if (arr) break;
        }
      }
    }
    if (!arr) arr = (src.match(jaChunkRe) || [src]).map((t) => ({ raw: t, isKey: false, isBlank: false }));
    pieces = arr.map((p) => {
      const ja = normJa(p.raw);
      const kana = normJa(applyReadings(p.raw, wordMap));
      return { ...p, isWord: ja.length > 0, ja, kana };
    });
    jaStr = pieces.map((p) => p.ja).join("");
    kanaStr = pieces.map((p) => p.kana).join("");
    if (curMode === "cover") pieces.forEach((p) => { if (p.isWord) p.isBlank = true; });

    if (curMode === "cloze" && !pieces.some((p) => p.isBlank)) {
      const cands = pieces.map((p, i) => (p.isWord && !JA_CLOZE_SKIP.test(p.raw) && (/[一-龥ァ-ヶA-Za-z]/.test(p.raw) || p.raw.length >= 3) ? i : -1)).filter((i) => i >= 0);
      const wordIndices = pieces.map((p, i) => (p.isWord ? i : -1)).filter((i) => i >= 0);
      const pickFrom = cands.length ? cands : wordIndices.slice(Math.floor(wordIndices.length / 2));
      const cap = Math.max(1, Math.min(2, pickFrom.length, Math.max(1, wordIndices.length - 1)));
      const step = Math.max(1, Math.floor(pickFrom.length / cap));
      for (let j = 0, got = 0; j < pickFrom.length && got < cap; j += step, got++) {
        pieces[pickFrom[j]].isBlank = true;
      }
    }
  }

  function render() {
    buildPieces();
    hostEl.classList.add("spk-sent");
    hostEl.classList.toggle("open", curMode === "open");
    hostEl.classList.remove("done");
    hostEl.setAttribute("lang", LANG);
    if (curMode === "blind") {
      const box = el("button", { type: "button", class: "spk-blind-box", onclick: () => { curMode = "cloze"; render(); } }, "한국어 힌트를 보고 말해 보세요 · 누르면 빈칸 힌트");
      hostEl.replaceChildren(box);
      return;
    }
    const nodes = [];
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (!p.isBlank) {
        if (!p.isWord) { nodes.push(document.createTextNode(p.raw)); continue; }
        const sp = el("span", { class: "spk-tok" + (p.isKey ? " key" : "") }, p.raw);
        p.node = sp;
        nodes.push(sp);
        continue;
      }
      // 연속된 빈칸 단어(사이 공백 포함)를 하나의 깔끔한 빈칸 박스로 묶음
      const grp = [p];
      while (curMode !== "cover" && i + 2 < pieces.length && !pieces[i + 1].isWord && /^\s+$/.test(pieces[i + 1].raw) && pieces[i + 2].isBlank) {
        grp.push(pieces[i + 1], pieces[i + 2]);
        i += 2;
      }
      const rawText = grp.map((x) => x.raw).join("");
      const blankW = Math.min(12, Math.max(2.8, rawText.length * 0.65));
      const bNode = el("span", { class: "spk-blank", style: `min-width:${blankW.toFixed(1)}em`, title: "누르면 첫 글자 힌트" }, rawText);
      const gObj = {
        pieces: grp,
        node: bNode,
        raw: rawText,
        normWords: LANG === "en" ? normEnTokens(rawText) : [],
        ja: LANG === "ja" ? normJa(rawText) : "",
        kana: LANG === "ja" ? normJa(applyReadings(rawText, wordMap)) : "",
        peeked: false,
        revealed: false,
      };
      bNode.onclick = () => {
        if (gObj.revealed) return;
        gObj.peeked = true;
        bNode.classList.add("peek");
        const first = LANG === "en" ? rawText.slice(0, Math.min(2, rawText.length)) + "…" : (gObj.kana || rawText).slice(0, 1) + "…";
        bNode.textContent = first;
      };
      grp.forEach((x) => { x.group = gObj; x.node = bNode; });
      blankGroups.push(gObj);
      nodes.push(bNode);
    }
    hostEl.replaceChildren(...nodes);
  }

  function openBlank(g) {
    if (!g || g.revealed) return;
    g.revealed = true;
    g.node.textContent = g.raw;
    g.node.classList.remove("peek");
    g.node.classList.add("revealed", "hit");
  }

  function update(heard) {
    if (!heard) return { cov: 0, done: false };
    if (LANG === "en") {
      const hw = normEnTokens(heard);
      const m = prefixMatch(enTargetWords, hw, 2);
      const cov = enTargetWords.length ? m.hit / enTargetWords.length : 0;
      const done = cov >= 0.85 && m.pos >= Math.max(1, enTargetWords.length - 1);
      if (curMode !== "blind") {
        let wi = 0;
        for (const p of pieces) {
          if (!p.isWord) continue;
          const isHit = wi < m.pos;
          if (p.group) {
            if (isHit || (p.group.normWords.length && p.group.normWords.every((w) => hw.includes(w)))) openBlank(p.group);
          } else if (p.node) {
            p.node.classList.toggle("hit", isHit);
          }
          wi++;
        }
      }
      return { cov, done };
    }
    const h = normJa(heard);
    const hKana = applyReadings(heard, wordMap);
    const a = prefixMatch(jaStr, h, 3), b = prefixMatch(kanaStr, hKana, 3);
    const jaAsKana = Math.round((a.pos / Math.max(1, jaStr.length)) * kanaStr.length);
    const posKana = Math.max(b.pos, jaAsKana);
    const cov = Math.min(1, Math.max(a.hit / Math.max(1, jaStr.length), b.hit / Math.max(1, kanaStr.length)));
    const reqCov = kanaStr.length <= 4 ? 0.75 : 0.85;
    const done = cov >= reqCov && posKana >= Math.max(1, kanaStr.length - 2);
    if (curMode !== "blind") {
      let acc = 0;
      for (const p of pieces) {
        const len = p.kana.length;
        const isHit = len > 0 && acc + len <= posKana + (posKana >= kanaStr.length - 1 ? 1 : 0);
        if (p.group) {
          if (isHit || (p.group.kana.length >= 2 && hKana.includes(p.group.kana)) || (p.group.ja.length >= 1 && h.includes(p.group.ja))) openBlank(p.group);
        } else if (p.node && len > 0) {
          p.node.classList.toggle("hit", isHit);
        }
        acc += len;
      }
    }
    return { cov, done };
  }

  let hintStep = 0;
  let flashTimer = null;

  function flashFull(ms = 950) {
    clearTimeout(flashTimer);
    const prevMode = curMode;
    const savedRevealed = blankGroups.map((g) => g.revealed);
    curMode = "open";
    render();
    hostEl.classList.remove("open");
    hostEl.classList.add("spk-flash");
    flashTimer = setTimeout(() => {
      flashTimer = null;
      hostEl.classList.remove("spk-flash");
      curMode = prevMode;
      render();
      if (curMode === "cloze" || curMode === "cover") {
        blankGroups.forEach((g, idx) => { if (savedRevealed[idx]) openBlank(g); });
      }
    }, ms);
  }

  function peekHint() {
    hintStep++;
    // 1단계: 전체 문장을 1초 이내(950ms) 번쩍 보여주고 사라지는 플래시 힌트 (작업기억 인출!)
    if (hintStep === 1) {
      flashFull(950);
      return "flash";
    }
    // 2단계: 뼈대 힌트 (백지→빈칸 뼈대 전환 / 빈칸→첫 글자 대신 빈칸 어절 통째 공개!)
    if (curMode === "blind") {
      curMode = "cloze";
      render();
      return "cloze";
    }
    const g = blankGroups.find((x) => !x.revealed);
    if (g && hintStep === 2) {
      openBlank(g);
      return "word";
    }
    // 3단계: 그래도 막히면 전체 문장 고정 공개
    revealAll(false);
    return "all";
  }

  function revealAll(isPass = false) {
    clearTimeout(flashTimer);
    hostEl.classList.remove("spk-flash");
    if (curMode === "blind") { curMode = "open"; render(); }
    blankGroups.forEach(openBlank);
    pieces.forEach((p) => { if (p.node && p.isWord) p.node.classList.add("hit"); });
    hostEl.classList.remove("open");
    if (isPass) hostEl.classList.add("done");
  }

  function reset() {
    clearTimeout(flashTimer);
    hintStep = 0;
    hostEl.classList.remove("spk-flash");
    curMode = maskMode;
    render();
  }

  function setMode(m) {
    clearTimeout(flashTimer);
    hostEl.classList.remove("spk-flash");
    curMode = m;
    render();
  }

  render();
  return { update, peekHint, flashFull, setMode, revealAll, reset, getMode: () => curMode };
}

// 스픽 스타일 실시간 스피킹 드릴 카드 (3단계 가림 + 실시간 파란 카라오케 + 시안 일치 클린 레이아웃 + 녹음 취소/재시도)
function speakDrillCard({ target, reading = "", ko = "", stageLabel = "", maskMode = "open", keys = [], forceBlank = "", limit = 5, onDone, autoPlayAudio = false, showAvatar = true, onMicStart = null, onPeekHint = null, cleanStage = false, onPrev = null, onSkip = null, canPrev = false, passCheck = null, autoMic = false, koOrder = "", coverOnSpeak = false }) {
  const sentHost = el("div");
  const kar = mountKaraoke(sentHost, target, { reading, keys, maskMode, forceBlank });
  const pill = el("span", { class: "spk-pill" }, "🎤 눌러서 말하기");
  const avatarB = showAvatar ? coachAvatarBtn({ mood: "listen" }) : null;
  const bar = el("i");
  const heardEl = el("div", { class: "spk-heard", lang: LANG }, "");
  const retryRecB = el("button", { type: "button", class: "spk-rec-btn retry" }, "↺ 지우고 다시 말하기");
  const cancelRecB = el("button", { type: "button", class: "spk-rec-btn cancel" }, "✕ 취소");
  const recBar = el("div", { class: "spk-rec-bar", hidden: true }, retryRecB, cancelRecB);
  const micB = el("button", { type: "button", class: "mic", title: "말하기" }, "🎤");
  const listenB = el("button", { type: "button", class: "spk-sub-btn", title: "원어민 듣기" }, "🔊");
  const slowB = el("button", { type: "button", class: "spk-sub-btn", title: "천천히 듣기" }, "🐢");
  const hintB = maskMode !== "open" ? el("button", { type: "button", class: "spk-sub-btn", title: "힌트 보기" }, "💡") : null;
  const typeToggle = el("button", { type: "button", class: "spk-sub-btn", title: "직접 입력(지하철 모드)" }, "⌨️");
  const typed = el("input", { class: "paste-title", placeholder: `${LNAME}로 직접 입력 후 Enter`, lang: LANG });
  const typeSend = el("button", { type: "button", class: "primary", style: "width:auto;padding:10px 14px" }, "확인");
  const typeRow = el("div", { class: "spk-type-row", hidden: true }, typed, typeSend);
  const skipB = el("button", { type: "button", class: "ghost-btn", style: "margin-top:8px;font-size:12.5px" }, "모르겠어요 · 정답 보기");

  let t0 = 0, sec = 99, timer = null, doneFired = false, recording = false;
  // 보고 → 가리고 → 말하기: 문장이 보이는 화면에서도 마이크를 누르면 문장이 가려지고, 말한 낱말만 하나씩 나타남.
  // 사용자 평(12/2): 「할수록 생각해서 말하는 게 아니라 그냥 글을 읽는 기분이다. 이러면 스스로 입에서 안 나올 것 같다」
  const canCover = coverOnSpeak && maskMode === "open";
  let covered = false;
  const cover = (on) => {
    if (!canCover || covered === on) return;
    covered = on;
    if (on) kar.setMode("cover"); else kar.reset();
    sentHost.parentElement?.classList.toggle("is-covered", on);
  };

  function cancelRec(msg = "") {
    cover(false);
    if (rec) { try { rec.abort(); } catch {} }
    recording = false;
    t0 = 0;
    sec = 99;
    clearInterval(timer);
    bar.style.width = "0%";
    bar.classList.remove("over");
    micB.classList.remove("on");
    recBar.hidden = true;
    kar.update("");
    pill.textContent = "🎤 눌러서 말하기";
    pill.className = "spk-pill";
    heardEl.textContent = msg;
  }

  function retryRec() {
    if (!recording || !rec) return;
    t0 = Date.now();
    sec = 99;
    bar.style.width = "0%";
    bar.classList.remove("over");
    kar.update("");
    if (covered) kar.setMode("cover"); // 나타났던 낱말을 다시 가림
    heardEl.textContent = "처음부터 다시 말해 보세요…";
    if (rec.resetText) rec.resetText(target, reading);
    else { cancelRec(); startMic(); }
  }

  retryRecB.onclick = retryRec;
  cancelRecB.onclick = () => cancelRec("취소했어요. 준비되면 🎤를 다시 눌러 주세요.");
  listenB.onclick = () => { if (recording) cancelRec(); avatarB?.setMood("ask"); speak(target, { btn: listenB }); };
  slowB.onclick = () => { if (recording) cancelRec(); avatarB?.setMood("ask"); speak(target, { slow: true, btn: slowB }); };
  if (hintB) hintB.onclick = () => { kar.peekHint(); onPeekHint?.(); };
  typeToggle.onclick = () => { if (recording) cancelRec(); typeRow.hidden = !typeRow.hidden; if (!typeRow.hidden) typed.focus(); };

  function finish(said, audioUrl, spoken) {
    if (doneFired) return;
    doneFired = true;
    clearInterval(timer);
    recBar.hidden = true;
    if (sec === 99) sec = t0 ? (Date.now() - t0) / 1000 : 99;
    onDone(String(said || "").trim(), sec, audioUrl || null, { spoken });
  }

  function startMic() {
    if (!SR) { typeRow.hidden = false; typed.focus(); toast("음성 인식이 안 되는 브라우저예요. 직접 입력해 주세요."); return; }
    stopSpeak();
    t0 = Date.now();
    sec = 99;
    recording = true;
    micB.classList.add("on");
    recBar.hidden = false;
    avatarB?.setMood("listen");
    onMicStart?.();
    pill.textContent = "이제 스피킹 하세요…";
    pill.className = "spk-pill live";
    cover(true);
    heardEl.textContent = canCover ? "가렸어요. 떠올려서 말해 보세요 (막히면 💡)" : "듣고 있어요… (말이 꼬이면 아래 '다시 말하기'를 누르세요)";
    if (limit) {
      clearInterval(timer);
      timer = setInterval(() => {
        const p = Math.min(1, (Date.now() - t0) / 1000 / limit);
        bar.style.width = `${p * 100}%`;
        bar.classList.toggle("over", p >= 1);
      }, 100);
    }
    startRec({
      lang: SPEECH,
      expect: target,
      expectReading: reading,
      onLive: (t) => {
        heardEl.textContent = t || "듣고 있어요…";
        const st = kar.update(t);
        // 보고 말하기 / 빈칸 모드에서 문장 끝까지 정확히 발음하면 마이크를 다시 누르지 않아도 자동 통과!
        if (rec && ((st.done && (kar.getMode() !== "blind" || st.cov >= 0.9)) || (passCheck && t && passCheck(t)))) {
          sec = (Date.now() - t0) / 1000;
          rec.stop();
        }
      },
      onError: () => cancelRec("마이크를 켜지 못했어요. 🎤를 눌러 주세요."),
      onFinal: (t, audioUrl) => {
        recording = false;
        micB.classList.remove("on");
        recBar.hidden = true;
        clearInterval(timer);
        if (sec === 99) sec = (Date.now() - t0) / 1000;
        if (!t.trim()) {
          pill.textContent = "🎤 다시 눌러서 말하기";
          pill.className = "spk-pill";
          cover(false);
          heardEl.textContent = canCover ? "잘 못 들었어요. 문장을 다시 보고 🎤를 눌러 주세요." : "잘 못 들었어요. 다시 말해 보세요.";
          return;
        }
        kar.update(t);
        finish(t, audioUrl, true);
      },
    });
  }

  micB.onclick = () => { if (rec) rec.stop(); else startMic(); };
  typeSend.onclick = () => { if (rec) rec.abort(); finish(typed.value, null, false); };
  typed.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); typeSend.click(); } });
  skipB.onclick = () => { if (rec) rec.abort(); finish("", null, false); };

  if (autoMic) setTimeout(() => { if (!doneFired && !recording && !rec && SR) startMic(); }, 80); // 「다시 말하기」를 누른 직후: 마이크를 다시 누르지 않아도 바로 들음
  else if (autoPlayAudio) setTimeout(() => { if (!doneFired && !recording) { avatarB?.setMood("ask"); speak(target, { btn: listenB }); } }, 220);

  if (cleanStage) {
    const isBlind = maskMode === "blind";
    const stageCls = maskMode === "open" ? "st-open" : maskMode === "cloze" ? "st-cloze" : "st-blind";
    let peeked = false;
    const blindNote = el("div", { class: "spkc-blind-note" }, "힌트가 필요하면 오른쪽 💡를 눌러 보세요");
    const blindSub = el("div", { class: "spkc-blind-sub" }, "⚡ 뜻만 보고 통으로 말해 보세요!");
    const blindKo = el("div", { class: "spkc-blind-ko" }, ko || "");
    const blindStage = el("div", { class: "spkc-blind-box" }, blindSub, blindKo, ordLineEl(koOrder), blindNote);
    const openStage = el("div", { class: "spkc-open-box" },
      sentHost,
      maskMode === "open" && reading && reading !== target ? el("div", { class: "spk-reading" }, LANG === "en" ? `👂 ${reading}` : reading) : null,
      ko ? el("div", { class: "spk-hint-row", style: "margin-top:8px" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, ko)) : null,
      ordLineEl(koOrder));
    if (isBlind) openStage.hidden = true;
    let blindHintStep = 0;
    let blindFlashTimer = null;
    const cleanHintB = el("button", {
      type: "button",
      class: "spk-sub-btn",
      title: "스마트 힌트 (1번: 1초 전체 플래시 · 2번: 빈칸 뼈대 · 3번: 전체 보기)",
      onclick: () => {
        if (maskMode === "open") {
          // 가려 놓고 말하는 중이면 힌트: 한 번 누르면 1초 보여 주기, 또 누르면 다음 낱말, 또 누르면 전부
          if (covered) {
            onPeekHint?.();
            const kind = kar.peekHint();
            toast(kind === "flash" ? "⚡ 1초만 보여 드려요" : kind === "word" ? "🧩 다음 낱말을 보여 드려요" : "👀 문장을 보고 말해 보세요");
            return;
          }
          speak(target, { slow: true, btn: slowB });
          return;
        }
        onPeekHint?.();
        if (isBlind) {
          blindHintStep++;
          clearTimeout(blindFlashTimer);
          if (blindHintStep === 1) {
            // 1회 탭: 전체 문장 0.95초 플래시 후 자동 복귀!
            blindStage.hidden = true;
            openStage.hidden = false;
            kar.revealAll(false);
            sentHost.classList.add("spk-flash");
            toast("⚡ 1초 플래시! 잔상으로 바로 말해 보세요");
            blindFlashTimer = setTimeout(() => {
              sentHost.classList.remove("spk-flash");
              kar.reset();
              openStage.hidden = true;
              blindStage.hidden = false;
            }, 950);
          } else if (blindHintStep === 2) {
            // 2회 탭: 빈칸 뼈대(cloze) 고정 제공
            blindStage.hidden = true;
            openStage.hidden = false;
            sentHost.classList.remove("spk-flash");
            kar.setMode("cloze");
            toast("🧩 빈칸 뼈대 힌트! 한 번 더 누르면 전체 공개");
          } else {
            // 3회 탭: 전체 고정 공개
            blindStage.hidden = true;
            openStage.hidden = false;
            sentHost.classList.remove("spk-flash");
            kar.revealAll(false);
            toast("👀 전체 문장을 보고 따라 말해 보세요");
          }
        } else {
          const kind = kar.peekHint();
          if (kind === "flash") toast("⚡ 1초 플래시! 잔상으로 바로 말해 보세요");
          else if (kind === "word") toast("🧩 핵심 어절 공개! 한 번 더 누르면 전체 공개");
          else if (kind === "all") toast("👀 전체 문장을 보고 따라 말해 보세요");
        }
      },
    }, "💡");
    const cleanTypeBtn = el("button", {
      type: "button",
      class: "spkc-foot-link",
      onclick: () => { if (recording) cancelRec(); typeRow.hidden = !typeRow.hidden; if (!typeRow.hidden) typed.focus(); },
    }, "⌨️ 직접 입력");

    const liveSlot = el("div", { class: "spkc-live-slot" }, heardEl, recBar);
    const cleanCard = el("div", { class: "card spk-card spkc-card" },
      el("div", { class: "spkc-star" }, starBtn({ text: target, reading, meaning_ko: ko, kind: "sentence" })),
      el("div", { class: "spkc-prompt-zone" },
        stageLabel ? el("span", { class: `spkc-badge ${stageCls}` }, stageLabel) : null,
        isBlind ? blindStage : null,
        openStage),
      el("div", { class: "spkc-controls" },
        liveSlot,
        el("div", { class: "spk-dock spkc-dock" }, listenB, slowB, micB, cleanHintB),
        typeRow,
        el("div", { class: "spkc-sub-links" },
          cleanTypeBtn,
          el("button", { type: "button", class: "spkc-foot-link", onclick: () => skipB.click() }, "모르겠어요 · 정답 보기"))),
      (onPrev || onSkip) ? el("div", { class: "vt-card-nav" },
        el("button", { type: "button", disabled: !canPrev, onclick: () => { if (recording) cancelRec(); onPrev?.(); } }, "‹ 이전"),
        el("button", { type: "button", onclick: () => { if (recording) cancelRec(); onSkip?.(); } }, "건너뛰기 ›")) : null);
    fitPromptZone(cleanCard);
    return cleanCard;
  }

  return el("div", { class: "card spk-card" },
    el("div", { class: "spk-top" },
      el("div", { style: "display:flex;align-items:center;gap:6px;min-width:0" }, avatarB, stageLabel ? el("span", { class: "spk-stage-tag" }, stageLabel) : null),
      pill,
      starBtn({ text: target, reading, meaning_ko: ko, kind: "sentence" })),
    el("div", { class: "spk-stage" },
      sentHost,
      maskMode === "open" && LANG === "ja" && reading ? el("div", { class: "spk-reading" }, reading) : null),
    ko ? el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, ko)) : null,
    limit ? el("div", { class: "limit" }, bar) : null,
    heardEl,
    recBar,
    el("div", { class: "spk-dock" }, listenB, slowB, micB, hintB, typeToggle),
    typeRow,
    skipB);
}

// 말로 답하는 카드: 문제를 보여 주고, 마이크를 켜고, 다 말하면 onDone(말한 것, 초, 녹음URL)
function answerCard({ prompt, sub, hint, lang = SPEECH, limit = 0, onDone, big = false, emoji = "", expect = "", expectReading = "", instant = false, autoStop = 0 }) {
  const isTarget = !lang.startsWith("ko");
  const live = el("div", { class: "ans-live", lang: isTarget ? LANG : "ko" }, "🎤 마이크를 누르고 말하세요");
  const typed = el("input", { class: "paste-title", placeholder: "말 대신 적어도 돼요", lang: isTarget ? LANG : "ko" });
  const bar = el("i");
  const micB = el("button", { class: "mic" }, "🎤");
  const cancelB = el("button", { class: "ghost-btn" }, "취소");
  const retryB = el("button", { class: "ghost-btn" }, "🎤 다시 말하기");
  const submitB = el("button", { class: "primary ans-submit" }, "이대로 제출");
  const skipB = el("button", { class: "ghost-btn" }, "모르겠어요");
  const reviewTools = el("div", { class: "model-tools", style: "justify-content:center;margin:4px 0" });
  let t0 = 0, sec = 99, timer = null, said = "", state = "idle", lastAudio = null, micSaid = "";
  const row = el("div", { class: "ans-row" });
  const pill = el("span", { class: "speak-pill" });
  function draw() {
    pill.textContent = state === "recording" ? "말하는 중…" : state === "review" ? "이렇게 들었어요" : "말해 보세요";
    pill.className = "speak-pill" + (state === "recording" ? " rec" : state === "review" ? " rv" : "");
    // idle: [입력칸][모르겠어요][마이크]  recording: [취소][마이크(멈춤)]  review: [다시 말하기][입력칸(고쳐 적기)] + 제출
    if (state === "recording") row.replaceChildren(cancelB, el("span", { style: "flex:1;font-size:13px;color:var(--muted)" }, "다 말하면 마이크를 다시 누르세요"), micB);
    else if (state === "review") row.replaceChildren(retryB, typed);
    else row.replaceChildren(typed, skipB, micB);
    if (state === "review" && lastAudio) { put(reviewTools, myAudioBtn(lastAudio, "🎙 내 발음 듣기")); reviewTools.hidden = false; }
    else { reviewTools.replaceChildren(); reviewTools.hidden = true; }
    submitB.hidden = state !== "review";
    micB.classList.toggle("on", state === "recording");
  }
  function startMic() {
    if (!SR) { toast("음성 인식이 안 되는 브라우저예요. 적어서 답해 주세요."); return; }
    said = ""; lastAudio = null; live.textContent = "듣고 있어요…";
    if (!t0) t0 = Date.now();
    state = "recording"; draw();
    if (limit) { clearInterval(timer); timer = setInterval(() => { const p = Math.min(1, (Date.now() - t0) / 1000 / limit); bar.style.width = `${p * 100}%`; bar.classList.toggle("over", p >= 1); }, 100); }
    startRec({
      lang,
      expect: lang.startsWith("ko") ? "" : expect,
      expectReading: lang.startsWith("ko") ? "" : expectReading,
      onLive: (t) => {
        said = t; live.textContent = t || "듣고 있어요…";
        // 맞게 들리면 마이크를 다시 누르지 않아도 바로 채점
        if (autoStop && expect && t && rec && similarity(expect, t, expectReading) >= autoStop) rec.stop();
      },
      onFinal: (t, audioUrl) => {
        clearInterval(timer);
        said = t; micSaid = t;
        lastAudio = audioUrl || null;
        if (sec === 99) sec = (Date.now() - t0) / 1000;
        if (instant && said.trim()) { onDone(said.trim(), sec, lastAudio, { spoken: true }); return; }
        typed.value = said;
        live.textContent = said ? "내 답: " + said : "잘 못 들었어요. 다시 말하거나 적어 주세요.";
        state = "review";
        draw();
      },
    });
  }
  const submit = () => { if (rec) return; clearInterval(timer); const ans = (typed.value || said).trim(); onDone(ans, sec, lastAudio, { spoken: !!ans && ans === micSaid.trim() }); };
  micB.onclick = () => (rec ? rec.stop() : startMic());
  cancelB.onclick = () => { if (rec) rec.abort(); clearInterval(timer); said = ""; lastAudio = null; live.textContent = "취소했어요. 다시 마이크를 누르세요"; state = "idle"; setTimeout(draw, 250); };
  retryB.onclick = () => { typed.value = ""; lastAudio = null; startMic(); };
  submitB.onclick = submit;
  skipB.onclick = () => { if (typed.value.trim()) { said = typed.value; sec = t0 ? (Date.now() - t0) / 1000 : 99; } submit(); };
  typed.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (state !== "review" && typed.value.trim()) { said = typed.value; sec = t0 ? (Date.now() - t0) / 1000 : 99; } submit(); } });
  typed.addEventListener("input", () => { if (state === "idle") skipB.textContent = typed.value.trim() ? "보내기" : "모르겠어요"; });
  draw();
  const promptLang = !/[가-힣]/.test(prompt) && (/[ぁ-んァ-ン一-龥]/.test(prompt) || /[A-Za-z]/.test(prompt)) ? LANG : "ko";
  return el("div", { class: "card ans" },
    pill,
    emoji ? el("div", { class: "ans-emoji" }, emoji) : null,
    el("div", { class: "ans-q" + (big ? " big" : ""), lang: promptLang }, prompt),
    sub ? el("div", { class: "note tip", style: "text-align:center" }, sub) : null,
    limit ? el("div", { class: "limit" }, bar) : null,
    live, reviewTools, row, submitB,
    hint ? el("div", { class: "level-desc", style: "text-align:center" }, hint) : null);
}

async function openDay(day) {
  const root = $("#view-course");
  COURSE_AWAY = false;
  CR_LEC_ERR = "";
  CR_QA_ERR = "";
  if (CR && CR.day === day && CR.key === S.course.key) return renderCourse();
  put(root, el("div", { class: "card" }, thinkingEl(`${day}회차 수업을 준비하는 중 (처음 열 때 20초쯤)`)));
  try {
    const r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day }) });
    CR = { key: S.course.key, day, step: 0, score: 0, pkg: r.pkg, review: r.review, plan: r.plan, i: 0, answers: [], graded: null, sv: 2 };
    saveCR();
    renderCourse();
  } catch (e) { toast(e.message); CR = null; renderCourse(); }
}

function addScore(n) { CR.score += n; saveCR(); }
function goToStep(idx, { markCurDone = false } = {}) {
  const steps = stepsOf();
  if (!steps.length) return;
  if (markCurDone && steps[CR.step]) {
    (CR.stepDone ||= {})[steps[CR.step][0]] = true;
  }
  stopLecture(); stopToeicTimer(); stopLines(); stopSpeak(); stopMyAudio();
  if (rec) { try { rec.abort(); } catch {} }
  const target = Math.max(0, Math.min(steps.length - 1, idx));
  CR.step = target;
  CR.i = 0; CR.answers = []; CR.graded = null; CR.queue = null; CR.tries = null; CR.redo = null; CR.blitz = null; CR.toeicTimer = null; CR.qaPhase = "ask";
  CR.subPhase = null;
  CR.patRetry = false;
  CR_BLITZ_NET = { fetching: false, err: "", waiting: false };
  saveCR(); renderCourse(); $("#view-course").scrollTop = 0;
}
function nextStep() { goToStep(CR.step + 1, { markCurDone: true }); }
function prevStep() { if (CR.step > 0) goToStep(CR.step - 1); }

// 카드 내부 공용 문항 이동 바 (← 이전 문항 · 진행 표시 · 건너뛰기 →)
function itemNavBar({ index, total, onPrev, onSkip, midText = "", skipLabel = "건너뛰기 →" }) {
  return el("div", { class: "item-nav" },
    el("button", { type: "button", class: "mini", disabled: !onPrev || index <= 0, onclick: () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } onPrev?.(); } }, "← 이전"),
    el("span", { class: "in-mid" }, midText || `${Math.min(index + 1, total)} / ${total}`),
    el("button", { type: "button", class: "mini", disabled: !onSkip, onclick: () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } onSkip?.(); } }, skipLabel));
}

function renderDay(root) {
  stopLecture();
  const steps = stepsOf();
  // 12/2 이전에 열어 둔 회차는 「패턴 연습」이 셋째 단계로 들어 있던 번호라, 그 단계가 없어진 반은 한 칸 당겨 줌(한 번만)
  if (CR.sv !== 2) {
    if (!CR.pkg?.test) {
      if (CR.step === 2) { CR.i = 0; CR.patDone = {}; CR.subPhase = null; }
      else if (CR.step > 2 && !steps.some(([k]) => k === "pattern")) CR.step -= 1;
    }
    CR.sv = 2;
    saveCR();
  }
  if (CR.step >= steps.length) CR.step = steps.length - 1;
  if (CR.step < 0) CR.step = 0;
  if (CR.study) {
    const body = el("div");
    put(root,
      el("div", { class: "day-head slim" },
        el("button", { class: "back-btn", onclick: closeStudy }, "‹ 목록"),
        el("b", { class: "study-title" }, `${CR.day}회차 · ${S.course?.done?.[CR.day] ? "문형 복습" : "문형 미리 공부"}`)),
      body);
    stepLecture(body);
    return;
  }
  const [key, stepTitle] = steps[CR.step] || ["done", "완료"];
  const p = CR.pkg;
  const doneMap = CR.stepDone || {};
  const stepSel = el("select", { class: "step-select slim", "aria-label": "학습 단계 선택", onchange: (e) => goToStep(Number(e.target.value)) },
    steps.map(([k, t], i) => el("option", { value: String(i), selected: i === CR.step }, `${i + 1}/${steps.length} · ${t}${doneMap[k] ? " ✓" : ""}`)));
  const head = el("div", { class: "day-head slim" },
    el("button", { class: "back-btn", title: `${CR.day}회차 · ${p.theme_ko} (코스 목록)`, onclick: goBack }, "‹ 코스"),
    stepSel,
    el("button", { class: "mini day-note-ico", title: `${CR.day}회차 · ${p.theme_ko} 요약 노트`, onclick: () => openDaySummaryModal(p, CR.day) }, "📄"),
    el("div", { class: "score", title: "이번 회차 점수" }, el("b", {}, CR.score)));
  const dots = el("div", { class: "stepdots slim" }, steps.map(([k, t], i) =>
    el("button", {
      type: "button",
      class: (i === CR.step ? "now" : (i < CR.step || doneMap[k]) ? "ok" : ""),
      title: `${i + 1}. ${t} (눌러서 이동)`,
      "aria-label": `${i + 1}단계 ${t}`,
      onclick: () => { if (i !== CR.step) goToStep(i); },
    })));
  const body = el("div");
  put(root, head, dots, body);
  // 앞 단계 학습 중 원어민 Q&A를 백그라운드 미리 생성해 Q&A 진입 대기 0초
  if (!p.test && ["prep", "pattern", "drills", "trans", "toeic"].includes(key)) prefetchCourseQa();
  ({ lecture: stepLecture, prep: stepPrep, pattern: stepPattern, drills: stepDrills, test: stepDrills, expr: stepCards, words: stepCards, trans: stepTrans, toeic: stepToeic, qa: stepQa, talk: stepTalk, review: stepCards, done: stepDone })[key](body, key);
}

// ---------- 1단계: 영어 스픽(Speak) 스타일 인터랙티브 핵심 레슨 (5초 1장 치트시트 + 바로 입으로 붙이기 4스텝) ----------
// 수동 TTS 슬라이드 낭독·한영 속도 불일치·자동 스크롤을 완전히 폐지하고,
// "눈으로 5초 핵심 이해 → 원어민 정속 듣기 → 즉시 내가 따라 말하기 4스텝(대표→교정→응용→블라인드 즉답)"으로 실전 체화!
let CR_EN_LEC_FETCHED_KEY = "";
// 일본어일 때만 읽기(히라가나)를 넘김. 영어의 reading 칸은 한글 발음 도움말이라 채점에 쓰지 않음
const jaRd = (r) => (LANG === "ja" ? String(r || "") : "");
function prefetchEnCheatSheet() {
  if (!CR?.pkg || CR.pkg.test || CR_LEC_LOADING) return;
  if (Number(CR.pkg.lecture?.v || 0) >= 8 && CR.pkg.lecture?.lesson) return;
  const fetchKey = `${CR.key}:${CR.day}`;
  if (CR_EN_LEC_FETCHED_KEY === fetchKey) return;
  CR_EN_LEC_FETCHED_KEY = fetchKey;
  fetchEnLesson(false);
}

// ---------- 영어 2단계: 3분 문형 수업 ----------
// 사용자 평(2026-12-01): 예전 요약표는 「뭘 해야 하는지 안 와닿고 쓸모없는 내용이 많다」. 그래서
// 한 화면에 한 가지만, 맨 위 한 줄이 「지금 할 일」, 그리고 곧바로 말하기. 차례: 문형 → 바꿔 말하기 3 → 길게 말하기 3단 → 자주 틀리는 곳 → 확인 2
// 한국어 음성 설명은 없음(글 한 줄). 영어만 원어민 음성.
// 카드 안쪽(문장 구역)이 넘쳐서 잘려 보이면 글씨와 여백을 줄여 다 보이게 함(사용자 지적 12/2: 「카드 내부가 길어지면 잘린다」).
// 두 단계: 조금 촘촘하게(spkc-tight) → 그래도 넘치면 더 촘촘하게(spkc-tighter). 카드가 화면에 붙은 뒤에 재야 해서 조금 늦춰 부름
function fitPromptZone(card) {
  const run = () => {
    const z = card.isConnected ? card.querySelector(".spkc-prompt-zone") : null;
    if (!z) return;
    const over = () => z.scrollHeight - z.clientHeight > 2;
    if (over()) card.classList.add("spkc-tight");
    if (over()) card.classList.add("spkc-tighter");
  };
  setTimeout(run, 0);
  setTimeout(run, 150);
}
// 말한 뒤의 결과 카드. speakDrillCard(cleanStage) 와 뼈대가 같다(위: 문장 / 아래: 한 줄 + 단추 줄 + 작은 글 줄).
// 마이크 화면과 결과 화면을 오갈 때 카드 크기와 단추 자리가 움직이지 않게 하려는 것(사용자 평: 「커졌다 작아졌다 해서 어지럽다」).
// 가운데 큰 단추는 마이크가 있던 바로 그 자리: 맞으면 ▶(다음), 틀리면 🎤(다시 말하기). 🔊 🐢 도 같은 자리.
function speakResultCard({ ok, label, target, main, notes = null, top = null, keepBadge = false, heard = "", onNext, onRetry, misLink = null, onTouch = null, nav = null, nextTitle = "다음" }) {
  const sp = el("button", { type: "button", class: "spk-sub-btn", title: "원어민 듣기" }, "🔊");
  sp.onclick = () => { onTouch?.(); speak(target, { btn: sp }); };
  const slow = el("button", { type: "button", class: "spk-sub-btn", title: "천천히 듣기" }, "🐢");
  slow.onclick = () => { onTouch?.(); speak(target, { slow: true, btn: slow }); };
  const big = ok
    ? el("button", { type: "button", class: "mic go", title: nextTitle, onclick: onNext }, "▶")
    : el("button", { type: "button", class: "mic", title: "다시 말하기", onclick: onRetry }, "🎤");
  const small = ok
    ? el("button", { type: "button", class: "spk-sub-btn", title: "한 번 더 말하기", onclick: onRetry }, "🎤")
    : el("button", { type: "button", class: "spk-sub-btn", title: nextTitle, onclick: onNext }, "▶");
  const resCard = el("div", { class: "card spk-card spkc-card spkc-result " + (ok ? "is-ok" : "is-bad"), onclick: onTouch },
    el("div", { class: "spkc-prompt-zone" },
      top,
      // 말하기 카드에 단계 이름표가 있었으면 그 자리만 비워 둠(문장이 위로 당겨지지 않게)
      keepBadge ? el("span", { class: "spkc-badge", style: "visibility:hidden" }, "·") : null,
      el("div", { class: "spkc-open-box" }, main, notes)),
    el("div", { class: "spkc-controls" },
      // 판정 표시는 단추 바로 위 한 줄 자리에(마이크 화면에서 「듣고 있어요…」가 뜨던 자리) → 문장이 밀리지 않음
      el("div", { class: "spkc-live-slot" }, el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, label), heard ? el("div", { class: "spk-heard", lang: LANG }, heard) : null),
      el("div", { class: "spk-dock spkc-dock" }, sp, slow, big, small),
      el("div", { class: "spkc-sub-links" }, misLink || el("span", { class: "spkc-foot-link", style: "visibility:hidden" }, "·"))),
    nav);
  fitPromptZone(resCard);
  return resCard;
}

let CR_LES_ERR = "", CR_LES_TIMER = null;
function fetchEnLesson(force = false) {
  if (CR_LEC_LOADING || !CR) return;
  const runDay = CR.day;
  CR_LEC_LOADING = true;
  CR_LES_ERR = "";
  api("/api/course/lecture", { method: "POST", body: JSON.stringify({ n: runDay, force }) })
    .then((r) => {
      if (!CR || CR.day !== runDay) return;
      if (r.lecture?.lesson) { CR.pkg.lecture = r.lecture; saveCR(); }
      else CR_LES_ERR = "문형 수업을 만들지 못했어요.";
    })
    .catch((e) => { CR_LES_ERR = e?.message || "문형 수업을 불러오지 못했어요."; })
    .finally(() => {
      CR_LEC_LOADING = false;
      if (CR && CR.day === runDay && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "lecture") renderCourse();
    });
}
function stepEnLesson(body) {
  clearTimeout(CR_LES_TIMER);
  body.className = "";
  // 폰에 남아 있는 예전 판(v5 미만: 그날 익힌 말 밖의 낱말도 씀, 낱말 도움 없음)은 쓰지 않고 새로 받음
  const L = Number(CR.pkg.lecture?.v || 0) >= 8 ? CR.pkg.lecture?.lesson : null;
  if (!CR.study) fetchEnChains(false); // 4단계에서 쓸 문장을 미리 받아 둠
  // 수업 화면은 화면 높이를 꽉 채워 고정: 머리(문형) · 할 일 한 줄 · 카드(남는 높이 전부) · 이전/건너뛰기. 어느 화면에서도 단추 자리가 같음
  if (L) body.className = "step-fill-body les-fill";
  if (!L) {
    if (CR_LES_ERR) {
      put(body, el("div", { class: "card" },
        el("div", { class: "big" }, "문형 수업을 못 불러왔어요"),
        el("p", { class: "note", style: "margin-top:6px" }, CR_LES_ERR),
        el("div", { class: "row-btns", style: "margin-top:14px" },
          el("button", { class: "primary", style: "margin-top:0", onclick: () => { fetchEnLesson(false); renderCourse(); } }, "다시 불러오기"),
          el("button", { class: "secondary", onclick: CR.study ? closeStudy : nextStep }, CR.study ? "목록으로" : "건너뛰기 →"))));
      return;
    }
    put(body, el("div", { class: "card" }, thinkingEl("문형 수업을 준비하는 중 (처음 한 번 · 5초쯤)")),
      el("div", { class: "row-btns", style: "margin-top:8px" }, el("button", { class: "secondary", onclick: CR.study ? closeStudy : nextStep }, CR.study ? "목록으로" : "건너뛰기 →")));
    fetchEnLesson(false);
    return;
  }

  // 낱말 도움: 문장에 든 말과 뜻. 수업이 준 help → 오늘 단어 → 오늘 표현 차례로 찾음(모르는 말 때문에 문장을 못 만드는 일이 없게)
  const dict = [...(L.help || []), ...(CR.pkg.words || []).map((w) => ({ en: w.ja, ko: w.meaning_ko })), ...(CR.pkg.expressions || []).map((e) => ({ en: e.ja, ko: e.meaning_ko }))]
    .filter((x) => x.en && x.ko);
  const koOf = (en) => dict.find((x) => x.en.toLowerCase() === String(en || "").trim().toLowerCase())?.ko || "";
  // 말하기 화면은 전부 「떠올려서」 말하게 함: 보이는 문장은 🎤를 누르면 가려지고, 넣을 말·붙일 말은 한국어로만 줌(영어는 1단계에서 익힌 것을 떠올림)
  const askOf = (en) => (koOf(en) ? `「${koOf(en)}」` : `「${en}」`);
  // 화면 차례: 원리(말의 순서 → 빈자리에 들어가는 말) 다음에 말하기
  const ruleN = ((L.blocks || []).length >= 2 ? 1 : 0) + ((L.slots || []).length ? 1 : 0);
  const pre = [];
  // 일본어는 한국어와 말 순서가 같아서 「말의 순서」 대신 「앞말에 붙이는 꼴」을 원리로 봄
  const JA = LANG === "ja";
  if ((L.blocks || []).length >= 2) pre.push({ kind: "rule", part: "order", tag: `원리 ${pre.length + 1}/${ruleN}`, guide: JA ? "먼저 붙이는 꼴부터 봐요. 앞말을 어떤 꼴로 바꿔 붙이는지가 핵심이에요." : "먼저 말의 순서부터 봐요. 영어는 자리가 정해져 있어요." });
  if ((L.slots || []).length) pre.push({ kind: "rule", part: "slots", tag: `원리 ${pre.length + 1}/${ruleN}`, guide: JA ? "앞자리에는 이런 말이 이런 꼴로 들어가요. 눌러서 들어 보세요." : "빈자리에는 이런 말이 들어가요. 눌러서 들어 보세요." });
  const screens = [...pre, { kind: "say", tag: "오늘의 문형", guide: "잘 듣고 눈에 담으세요. 🎤를 누르면 문장이 가려져요. 떠올려서 말해 보세요.", en: L.core.en, reading: L.core.reading, ko: L.core.ko, mode: "open", first: true }];
  (L.swaps || []).forEach((x, k) => screens.push({ kind: "say", tag: `바꿔 말하기 ${k + 1}/${L.swaps.length}`,
    guide: x.slot ? `빈칸에 ${askOf(x.slot)}에 해당하는 ${LNAME}를 넣어 말해 보세요.` : "같은 틀로 말해 보세요.", en: x.en, reading: x.reading, ko: x.ko, mode: x.slot ? "cloze" : "open", blank: x.slot || "" }));
  (L.ladder || []).forEach((x, k) => screens.push({ kind: "say", tag: `길게 말하기 ${k + 1}/${L.ladder.length}`,
    guide: k === 0 ? "짧은 문장부터. 듣고 나서 🎤를 누르면 가려져요." : x.add ? (JA ? `${askOf(x.add)}에 해당하는 일본어를 빈칸에 넣어 길게 말해 보세요.` : `${askOf(x.add)}에 해당하는 영어를 앞 문장 뒤에 붙여 말해 보세요.`) : "더 길게 말해 보세요.",
    en: x.en, reading: x.reading, ko: x.ko, mode: k > 0 && x.add ? "cloze" : "open", blank: k > 0 ? x.add || "" : "", keys: x.add ? [x.add] : [], rung: k, why: x.why_ko || "" }));
  if (L.mistake) screens.push({ kind: "say", tag: "자주 틀리는 곳", guide: "바른 문장을 눈에 담으세요. 🎤를 누르면 가려져요.", en: L.mistake.right, reading: L.mistake.reading, ko: "", mode: "open", wrong: L.mistake });
  if (L.check) screens.push({ kind: "say", tag: "확인", guide: `이번엔 ${LNAME} 없이, 한국어만 보고 말해 보세요.`, en: L.check.en, reading: L.check.reading, ko: L.check.ko, mode: "blind" });
  if (L.quiz) screens.push({ kind: "quiz", tag: "시험 문제", guide: "빈칸에 들어갈 말을 고르세요. 시험에는 이런 꼴로 나와요.", q: L.quiz });
  if (L.listen) screens.push({ kind: "quiz", tag: "듣기 시험", guide: "질문을 듣고 알맞은 대답을 고르세요.", q: L.listen, listen: true });
  screens.push({ kind: "done" });

  const i = Math.max(0, Math.min(screens.length - 1, CR.lesI || 0));
  const sc = screens[i];
  const onLesson = () => CR && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "lecture" && (CR.lesI || 0) === i;
  const go = (n) => {
    clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio();
    if (rec) { try { rec.abort(); } catch {} }
    CR.lesI = Math.max(0, Math.min(screens.length - 1, n)); CR.lesRetry = false; saveCR(); renderCourse();
  };
  const head = el("div", { class: "les-head" },
    el("div", { class: "les-formula" }, el("b", {}, L.formula), el("span", {}, L.formula_ko)),
    el("div", { class: "les-dots" }, screens.slice(0, -1).map((_, k) => el("i", { class: k < i ? "ok" : k === i ? "now" : "" }))));
  const guide = sc.kind !== "done" ? el("div", { class: "les-guide" }, el("span", { class: "les-tag" }, sc.tag), el("p", {}, sc.guide)) : null;
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", disabled: i === 0, onclick: () => go(i - 1) }, "‹ 이전"),
    el("button", { type: "button", onclick: () => (i + 1 >= screens.length ? nextStep() : go(i + 1)) }, "건너뛰기 ›"));

  if (sc.kind === "done") {
    const last = (L.ladder || [])[L.ladder.length - 1];
    const sp = last ? el("button", { type: "button", class: "tool" }, "🔊 듣기") : null;
    if (sp) sp.onclick = () => speak(last.en, { btn: sp });
    put(body, head,
      el("div", { class: "card les-done" },
        el("div", { class: "big" }, "문형 수업 끝"),
        last ? [el("div", { class: "note", style: "margin-top:6px" }, "오늘은 이만큼 길게 말했어요."),
          el("div", { class: "les-final" }, last.en), el("div", { class: "note" }, last.ko), el("div", { class: "spk-compare" }, sp)] : null,
        // 여기서 끝이 아니라는 것을 알려 줌(사용자 평: 「익숙해지기 전에 끝나는 것 같다」). 반복은 다음 두 단계가 맡음
        CR.study ? null : el("div", { class: "les-next-note" }, hasPatternStep()
          ? "틀은 여기까지예요. 이제 패턴 연습과 집중 스피킹에서 이 문형을 스무 번 넘게 더 말하면서 입에 붙여요."
          : "틀은 여기까지예요. 이제 집중 스피킹에서 이 문형을 스무 번쯤 더 말하면서 입에 붙여요.")),
      CR.study
        ? el("button", { class: "primary", onclick: closeStudy }, "목록으로 ▶")
        : el("button", { class: "primary", onclick: nextStep }, `다음: ${stepsOf()[CR.step + 1]?.[1] || "다음 단계"} ▶`),
      el("div", { class: "row-btns", style: "margin-top:8px" },
        el("button", { class: "secondary", onclick: () => go(0) }, "처음부터 다시"),
        // 더 하고 싶을 때: 같은 문형, 새 문장으로 수업을 다시 만듦(5초쯤)
        el("button", { class: "secondary", onclick: () => { clearTimeout(CR_LES_TIMER); stopSpeak(); CR.lesI = 0; CR.lesOk = {}; CR.lesRetry = false; CR.pkg.lecture = null; saveCR(); fetchEnLesson(true); renderCourse(); } }, "🔄 새 문장으로 한 번 더")));
    return;
  }

  // 원리 화면: 읽고 넘기는 화면 둘. 카드와 「다음」 단추 자리는 다른 화면과 같음
  if (sc.kind === "rule") {
    const sentence = (L.blocks || []).map((b) => b.en).join(LANG === "ja" ? "" : " ");
    let inner;
    if (sc.part === "order") {
      const sp = el("button", { type: "button", class: "tool" }, "🔊 들어 보기"); sp.onclick = () => speak(sentence, { btn: sp });
      inner = [
        el("div", { class: "rule-blocks" }, L.blocks.map((b, k) => [k ? el("i", { class: "rule-arrow" }, LANG === "ja" ? "+" : "→") : null,
          el("div", { class: "rule-block c" + (k % 4) }, el("b", { lang: LANG }, b.en), el("span", {}, b.role_ko))])),
        el("div", { class: "spk-compare", style: "margin-top:10px" }, sp),
        L.blocks_ko ? el("div", { class: "rule-ko" }, el("span", {}, "한국어"), el("b", {}, L.blocks_ko)) : null,
        L.order_ko ? el("div", { class: "rule-text" }, L.order_ko) : null,
      ];
      setTimeout(() => { if (onLesson()) speak(sentence, { btn: sp }); }, 350);
    } else {
      inner = [
        el("div", { class: "rule-formula" }, L.formula),
        el("div", { class: "rule-groups" }, L.slots.map((g, k) => el("div", { class: "rule-group" },
          el("div", { class: "rule-group-head" }, el("b", { class: "c" + (k % 4) }, g.name_ko), el("span", {}, g.hint_ko || "")),
          el("div", { class: "les-bank", style: "justify-content:flex-start" }, g.items.map((x) => {
            const b = el("button", { type: "button", class: "les-bank-chip" }, el("b", {}, x.en), el("span", {}, x.ko));
            b.onclick = () => speak(x.en, { btn: b });
            return b;
          }))))),
      ];
    }
    put(body, head, guide,
      el("div", { class: "card les-quiz les-rule" },
        el("div", { class: "les-quiz-scroll" }, el("div", { class: "rule-body" }, inner)),
        el("button", { type: "button", class: "primary", onclick: () => go(i + 1) }, screens[i + 1]?.kind === "rule" ? "다음 ▶" : "알겠어요, 말해 볼게요 ▶")),
      nav);
    return;
  }

  if (sc.kind === "quiz") {
    const q = sc.q;
    let picked = false;
    const why = el("div", { class: "les-why", hidden: true }, sc.listen ? [el("b", {}, q.q), el("div", {}, q.q_ko || ""), el("div", { style: "margin-top:6px" }, q.why_ko || "")] : (q.why_ko || ""));
    const again = sc.listen ? el("button", { type: "button", class: "rv-listen-btn" }, "🔊 질문 다시 듣기") : null;
    if (again) again.onclick = () => speak(q.q, { btn: again });
    // 「다음」 단추는 처음부터 맨 아래 같은 자리에 있고(고르기 전에는 흐림), 해설은 미리 비워 둔 자리에 나타남 → 고른 뒤에도 보기가 안 밀림
    const nextB = el("button", { type: "button", class: "primary", disabled: true, onclick: () => go(i + 1) }, "다음 ▶");
    const grid = el("div", { class: "rv-choices" }, q.choices.map((c, k) => {
      const b = el("button", { type: "button", class: "choice" }, c);
      b.onclick = () => {
        if (picked) return;
        picked = true;
        const ok = k === q.answer;
        grid.querySelectorAll("button").forEach((bb, kk) => { bb.disabled = true; if (kk === q.answer) bb.classList.add("ok"); });
        if (!ok) b.classList.add("bad");
        why.hidden = false;
        nextB.disabled = false;
        why.scrollIntoView({ block: "nearest" });
        speak(sc.listen ? q.choices[q.answer] : q.q.replace(/_{2,}/, q.choices[q.answer]));
        if (ok) { passFx(); if (!(CR.lesOk ||= {})[i]) { CR.lesOk[i] = true; addScore(2); } CR_LES_TIMER = setTimeout(() => { if (onLesson()) go(i + 1); }, 1800); }
      };
      return b;
    }));
    put(body, head, guide, el("div", { class: "card les-quiz" + (sc.listen ? " rv-listen" : ""), onclick: () => { if (picked) clearTimeout(CR_LES_TIMER); } },
      el("div", { class: "les-quiz-scroll" },
        el("div", { class: "les-quiz-top" }, sc.listen ? [el("div", { class: "rv-listen-ico" }, "🎧"), again] : el("div", { class: "les-q" }, q.q)),
        grid, el("div", { class: "les-why-slot" }, why)),
      nextB), nav);
    if (sc.listen) setTimeout(() => { if (onLesson() && !picked) speak(q.q, { btn: again }); }, 300);
    return;
  }

  // 수업이 준 help 를 먼저 씀(오늘 표현은 「I'm at work」처럼 문장째라 그대로 보여 주면 답이 다 보임). help 에 없을 때만 오늘 단어·표현에서 찾음
  const wordsIn = (sent, src = (L.help || []).filter((x) => x.en && x.ko)) => {
    const low = String(sent || "").toLowerCase(), taken = [], hit = [];
    for (const d of [...src].sort((a, b) => b.en.length - a.en.length)) {
      const w = d.en.toLowerCase().replace(/[.?!,、。]+$/, "");
      // 일본어는 낱말 사이에 띄어쓰기가 없어 들어 있는지만 봄
      const m = LANG === "ja" ? (low.indexOf(w) >= 0 && w ? { index: low.indexOf(w), 1: "" } : null)
        : new RegExp("(^|[^a-z'])(" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")(?![a-z'])").exec(low);
      if (!m) continue;
      const a = m.index + m[1].length, b = a + w.length;
      if (taken.some(([s, e]) => a < e && b > s)) continue; // 더 긴 덩어리에 이미 들어간 말
      taken.push([a, b]); hit.push({ at: a, en: d.en.replace(/[.?!,、。]+$/, ""), ko: d.ko });
    }
    if (!hit.length && src !== dict) return wordsIn(sent, dict);
    return hit.sort((p, q) => p.at - q.at).slice(0, 4);
  };
  // 말하기 화면: 곁들이는 것(언제 쓰는지 · 넣을 말 · 앞 단 문장 · 붙일 말 · 틀린 문장 · 쓸 말)은 카드 안 맨 위에. 마이크 화면과 결과 화면에 똑같이 나옴
  const topSlot = (reveal = !!CR.lesRetry) => {
    const xs = [];
    // 말하기 전에는 한국어만(영어는 떠올려야 함). 답이 나온 뒤나 「다시 말하기」에서는 영어도 같이
    const chip = (tag, en) => el("div", { class: "vb-word-chip" }, el("span", { class: "vbw-tag" }, tag),
      reveal || !koOf(en) ? el("b", {}, en) : null, koOf(en) ? el(reveal ? "span" : "b", reveal ? { class: "vbw-m" } : {}, koOf(en)) : null);
    // 넣을 말이 어느 갈래(상태·기분·장소…)인지도 같이 알려 줌
    const groupOf = (en) => (L.slots || []).find((g) => g.items.some((x) => x.en.toLowerCase() === String(en || "").trim().toLowerCase()))?.name_ko || "";
    if (sc.first && L.when_ko) xs.push(el("div", { class: "les-when" }, L.when_ko));
    if (sc.blank && !(sc.rung > 0)) xs.push(chip(groupOf(sc.blank) ? `넣을 말 · ${groupOf(sc.blank)}` : "넣을 말", sc.blank));
    // 앞 단 문장은 따로 적지 않음: 아래 문장에 앞 단이 그대로 보이고 새로 붙는 꼬리만 빈칸이라 겹침(자리만 차지해 카드 안이 넘쳤음)
    if (sc.rung > 0 && sc.keys?.[0]) xs.push(chip("붙일 말", sc.keys[0]));
    if (sc.rung > 0 && sc.why) xs.push(el("div", { class: "les-why-line" }, "💡 " + sc.why));
    // 「쓸 말」 칩은 「영어 순서」 줄이 없는 반(초중급 이상)에서만. 입문·기초반은 그 줄이 발판이라 영어 낱말까지 주면 읽기가 됨
    if (sc.mode === "blind" && !enOrdOf(sc.en)) {
      const ws = wordsIn(sc.en);
      if (ws.length) xs.push(el("div", { class: "les-bank" }, el("span", { class: "les-bank-tag" }, "쓸 말"), ws.map((w) => el("span", { class: "les-bank-chip" }, el("b", {}, w.en), el("span", {}, w.ko)))));
    }
    if (sc.wrong) xs.push(el("div", { class: "les-wrong" }, el("s", {}, sc.wrong.wrong), el("span", {}, sc.wrong.why_ko || "")));
    return xs.length ? el("div", { class: "spkc-top-slot" }, xs) : null;
  };
  const mode = CR.lesRetry ? "open" : sc.mode;
  const scRd = jaRd(sc.reading);
  const micCard = speakDrillCard({
    target: sc.en,
    reading: scRd,
    ko: sc.ko,
    koOrder: enOrdOf(sc.en),
    coverOnSpeak: !CR.lesRetry,
    maskMode: mode,
    keys: sc.keys || (sc.blank ? [sc.blank] : []),
    forceBlank: sc.blank || "",
    limit: 0,
    cleanStage: true,
    autoPlayAudio: mode === "open" && !CR.lesRetry,
    autoMic: !!CR.lesRetry,
    passCheck: (t) => judgeSpeech(sc.en, t, scRd, 72).ok,
    onDone: (said) => {
      const ok = judgeSpeech(sc.en, said, scRd, 72).ok;
      const sent = el("div");
      mountKaraoke(sent, sc.en, { reading: scRd, keys: sc.keys || (sc.blank ? [sc.blank] : []), maskMode: "open" }).revealAll(ok);
      if (ok) {
        addSpokenCount(1);
        if (!(CR.lesOk ||= {})[i]) { CR.lesOk[i] = true; addScore(2); }
        passFx();
        CR_LES_TIMER = setTimeout(() => { if (onLesson()) go(i + 1); }, 1200);
      } else {
        speak(sc.en);
      }
      put(body, head, guide,
        speakResultCard({
          ok,
          label: ok ? "✓ 좋아요!" : said ? "다시 확인" : "정답",
          target: sc.en,
          top: topSlot(true),
          main: ok || !said ? sent : pronDiff(sc.en, said, scRd).node,
          notes: sc.ko ? el("div", { class: "spkc-res-ko" }, sc.ko) : null,
          heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
          onNext: () => go(i + 1),
          onRetry: () => { clearTimeout(CR_LES_TIMER); stopSpeak(); CR.lesRetry = true; renderCourse(); },
          misLink: !ok && said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => go(i + 1) }, "맞게 말했는데 잘못 들었어요") : null,
          onTouch: () => clearTimeout(CR_LES_TIMER),
        }),
        nav);
    },
  });
  const ts = topSlot();
  if (ts) micCard.querySelector(".spkc-prompt-zone")?.prepend(ts);
  put(body, head, guide, micCard, nav);
  fitPromptZone(micCard);
}

function stepEnSpeakLesson(body) {
  const p = CR.pkg;
  const pat = p.pattern || { form: "", meaning_ko: "", explain_ko: "", examples: [] };
  const exprs = (p.expressions || []).slice(0, 5);
  const drills = p.drills || [];
  const patKeys = extractPatternKeys(pat.form);
  const coach = activeCoach();
  const curCourseMeta = (S?.courseMeta?.COURSES || []).find((x) => x.key === (CR?.key || S?.course?.key));
  const isToeicCourse = !!curCourseMeta?.toeic;
  const LEC_SPEEDS = [0.85, 1, 1.15, 1.3];
  const curSpd = () => Number(getPref("aiSpeed", "1")) || 1;
  const enBaseRate = isEnFoundation() ? 0.94 : 0.98;
  const speakEnClean = (txt, { slow = false, btn = null, onEnd = null } = {}) => {
    const rate = slow ? 0.80 : Math.max(0.75, Math.min(1.5, enBaseRate * curSpd()));
    speak(txt, { voice: activeCoach().voice === "m" ? "m" : "f", slow: false, noNoise: true, rate, btn, onEnd });
  };

  // 백그라운드에서 치트시트 보강 자료 조용히 로드 (1단계에서 이미 끝났으면 즉시 스킵!)
  prefetchEnCheatSheet();

  // 기존 pkg + lecture(있으면)에서 알맹이만 깔끔하게 추출
  const lecSlides = Array.isArray(p.lecture?.slides) ? p.lecture.slides : [];
  const slBlocksRaw = lecSlides.find((s) => Array.isArray(s?.blocks) && s.blocks.length)?.blocks || [];
  const slCmp = lecSlides.find((s) => s?.wrong_ex && s?.right_ex) || null;
  const slSounds = lecSlides.find((s) => Array.isArray(s?.sounds) && s.sounds.length)?.sounds || [];
  const slForms = lecSlides.flatMap((s) => (Array.isArray(s?.forms) ? s.forms : [])).filter((f) => f && (f.casual || f.base));
  const findReading = (enSent) => {
    const low = String(enSent || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim();
    if (!low) return "";
    const hitD = drills.find((d) => String(d.ja || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim() === low && d.reading);
    if (hitD) return hitD.reading;
    const hitE = exprs.find((e) => low.includes(String(e.ja || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").trim()) && e.reading);
    return hitE ? `${hitE.ja} → ${hitE.reading}` : "";
  };

  // 스픽 스타일 4스텝 인터랙티브 말하기 미션 조립 (중복 제거)
  const normKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const usedTargets = new Set();
  const pickUnique = (candidates) => {
    for (const c of candidates) {
      const ja = String(c?.ja || "").trim();
      if (!ja || ja.split(/\s+/).length < 2) continue;
      const k = normKey(ja);
      if (!k || usedTargets.has(k)) continue;
      usedTargets.add(k);
      return { ja, ko: String(c.ko || "").trim(), reading: String(c.reading || findReading(ja) || "").trim(), extra: c.extra || null };
    }
    return null;
  };

  const m1 = pickUnique([
    ...(pat.examples || []).map((x) => ({ ja: x.ja, ko: x.ko })),
    ...drills.map((d) => ({ ja: d.ja, ko: d.ko, reading: d.reading })),
  ]) || { ja: pat.form || "Could you say that again?", ko: pat.meaning_ko || "다시 말해 줄래요?", reading: "" };

  const m2 = pickUnique([
    slCmp?.right_ex ? {
      ja: slCmp.right_ex,
      ko: slCmp.diff_ko || pat.examples?.[1]?.ko || pat.meaning_ko,
      extra: { wrong: slCmp.wrong_ex, diff: slCmp.diff_ko },
    } : null,
    ...(pat.examples || []).slice(1).map((x) => ({ ja: x.ja, ko: x.ko })),
    ...drills.map((d) => ({ ja: d.ja, ko: d.ko, reading: d.reading })),
  ].filter(Boolean));

  const m3 = pickUnique([
    ...slForms.filter((f) => String(f.casual || "").trim().split(/\s+/).length >= 3).map((f) => ({
      ja: f.casual,
      ko: f.ko,
      extra: { swap: f.base },
    })),
    ...exprs.filter((e) => e.example_ja).map((e) => ({
      ja: e.example_ja,
      ko: e.example_ko || e.meaning_ko,
      reading: e.reading ? `${e.ja} → ${e.reading}` : "",
      extra: { swap: e.ja },
    })),
    ...drills.slice(1).map((d) => ({ ja: d.ja, ko: d.ko, reading: d.reading })),
  ]);

  const missions = [
    {
      badge: "1/4 · 🎯 대표 문장 입에 붙이기",
      tip: pat.explain_ko
        ? String(pat.explain_ko).split(/(?<=[.!?])\s+/)[0]
        : "먼저 오늘 핵심 대표 문장부터 원어민 리듬 그대로 따라 말해 보세요!",
      maskMode: "open",
      ...m1,
    },
    ...(m2 ? [{
      badge: m2.extra?.wrong ? "2/4 · ⚖️ 콩글리시 탈출 교정" : "2/4 · 🗣️ 핵심 예문 리듬 익히기",
      tip: m2.extra?.wrong
        ? `❌ "${m2.extra.wrong}" 대신 자연스러운 원어민 표현으로 바꿔 말해 보세요!`
        : "이번엔 같은 공식으로 두 번째 실전 문장을 바로 입에 붙여 보세요!",
      maskMode: "open",
      ...m2,
    }] : []),
    ...(m3 ? [{
      badge: "3/4 · 🔄 표현 갈아 끼워 1초 응용",
      tip: m3.extra?.swap
        ? `핵심 공식에 "${m3.extra.swap}" 표현을 갈아 끼워 바로 응용해 보세요!`
        : "단어만 바꿔 끼우면 새 문장이 됩니다. 원어민 듣고 바로 따라 말해 보세요!",
      maskMode: "open",
      ...m3,
    }] : []),
    {
      badge: "4/4 · ⚡ 3초 실전 즉답 체크",
      tip: "마지막 점검! 방금 익힌 대표 문장을 영어 안 보고 한국어만 보고 바로 꺼내 보세요!",
      maskMode: "blind",
      ja: m1.ja,
      ko: m1.ko,
      reading: m1.reading,
      extra: { isTest: true },
    },
  ];
  missions.forEach((m, idx) => {
    m.badge = m.badge.replace(/^\d+\/\d+/, `${idx + 1}/${missions.length}`);
  });

  // 어순 블록: 백엔드 blocks 우선, 없으면 대표 문장을 자동 덩어리 분절
  const displayBlocks = slBlocksRaw.length
    ? slBlocksRaw.slice(0, 5)
    : splitEnChunks(m1.ja).map((chunk, i, arr) => ({
        en: chunk,
        ko: i === 0 ? "핵심 뼈대 (먼저 꺼내기)" : i === arr.length - 1 ? "마무리 꼬리" : "이어 붙이는 덩어리",
      }));

  // 연음/토익 포인트: 백엔드 sounds 우선, 없으면 drills의 연음 힌트 자동 추출
  const displaySounds = slSounds.length
    ? slSounds.slice(0, 3)
    : drills.filter((d) => d.reading && /[가-힣]/.test(d.reading)).slice(0, 2).map((d) => ({
        en: d.ja,
        sound: d.reading,
        note_ko: d.ko,
      }));

  const speedToggleBtn = () => {
    const b = el("button", {
      type: "button",
      class: "mini spk-lec-spd",
      title: "원어민 음성 속도 조절",
      onclick: () => {
        const cur = curSpd();
        const idxS = LEC_SPEEDS.indexOf(cur);
        const next = LEC_SPEEDS[(idxS + 1) % LEC_SPEEDS.length];
        setPref("aiSpeed", next);
        b.textContent = `⚡ ${next}×`;
        toast(`원어민 음성 속도 ${next}×`);
      },
    }, `⚡ ${curSpd()}×`);
    return b;
  };

  // 치트시트 카드 빌더 (초기 브리핑 화면 + 드릴 중 팝업 공용)
  const buildCheatSheet = (compact = false) => el("div", { class: "lec-sheet" + (compact ? " compact" : "") },
    // 1) 오늘의 핵심 공식
    el("div", { class: "lec-hero-pat" },
      el("div", { class: "lec-hero-top" },
        el("span", { class: "lab blue", style: "margin:0" }, "🎯 오늘 입에 붙일 핵심 공식"),
        el("button", {
          type: "button",
          class: "mini",
          onclick: (e) => { e.stopPropagation(); speakEnClean(m1.ja, { btn: e.currentTarget }); },
        }, "🔊 대표 문장 듣기")),
      el("div", { class: "lec-hero-form", lang: "en" }, pat.form || m1.ja),
      el("div", { class: "lec-hero-mean" }, pat.meaning_ko || m1.ko),
      pat.explain_ko ? el("div", { class: "lec-hero-exp" }, pat.explain_ko) : null),

    // 2) 어순 뼈대 블록 (1초 시각화)
    displayBlocks.length ? el("div", { class: "lec-sec" },
      el("div", { class: "lec-sec-head" },
        el("div", { class: "lab blue" }, "🧱 영어 어순 뼈대 (이 순서 그대로 말하기)"),
        el("button", {
          type: "button",
          class: "mini",
          onclick: (e) => speakEnClean(displayBlocks.map((b) => b.en).join(" "), { btn: e.currentTarget }),
        }, "🔊 전체")),
      el("div", { class: "lec-blocks" }, displayBlocks.map((b, bi) =>
        el("button", {
          type: "button",
          class: "lec-block-chip",
          onclick: (e) => speakEnClean(b.en, { btn: e.currentTarget }),
        },
          el("span", { class: "lb-idx" }, String(bi + 1)),
          el("span", { class: "lb-en", lang: "en" }, b.en),
          el("span", { class: "lb-ko" }, b.ko))))) : null,

    // 3) ❌ 콩글리시 vs ⭕ 원어민 표현 (있을 때)
    slCmp ? el("div", { class: "lec-sec" },
      el("div", { class: "lab blue" }, "⚖️ 이렇게 말하면 콩글리시!"),
      el("div", { class: "lec-cmp", style: "margin-top:6px;margin-bottom:0" },
        el("div", { class: "lec-cmp-row bad" },
          el("span", { class: "lec-cmp-tag" }, "❌ 콩글리시"),
          el("span", { class: "lec-cmp-txt", lang: "en" }, slCmp.wrong_ex)),
        el("div", { class: "lec-cmp-row ok", onclick: (e) => speakEnClean(slCmp.right_ex, { btn: e.currentTarget }) },
          el("span", { class: "lec-cmp-tag" }, "⭕ 원어민"),
          el("span", { class: "lec-cmp-txt", lang: "en" }, slCmp.right_ex),
          el("span", { class: "lec-cmp-sp" }, "🔊")),
        slCmp.diff_ko ? el("div", { class: "lec-cmp-diff" }, slCmp.diff_ko) : null)) : null,

    // 4) 👂 귀 뚫기 연음 / 🎯 토익 5초 공식
    displaySounds.length ? el("div", { class: "lec-sec" },
      el("div", { class: "lab blue" }, isToeicCourse ? "🎯 토익 5초 공식 · 핵심 포인트" : "👂 원어민이 이렇게 뭉개서 말해요 (탭해서 듣기)"),
      el("div", { class: "lec-sounds" }, displaySounds.map((sd) =>
        el("button", {
          type: "button",
          class: "lec-sound-row",
          onclick: (e) => speakEnClean(sd.en, { btn: e.currentTarget }),
        },
          el("div", { class: "lsd-top" },
            el("span", { class: "lsd-en", lang: "en" }, sd.en),
            el("span", { class: "lsd-arr" }, "→"),
            el("span", { class: "lsd-sound" }, sd.sound),
            el("span", { class: "lsd-sp" }, "🔊")),
          sd.note_ko ? el("div", { class: "lsd-note" }, sd.note_ko) : null)))) : null);

  const phase = CR.subPhase || "brief";

  // ---------- 상태 1: 5초 핵심 1장 치트시트 ----------
  if (phase === "brief") {
    put(body,
      el("div", { class: "lec-head-row" },
        el("div", { class: "lec-badge" }, `STEP 2 · 5초 핵심 정리 (${p.theme_ko || `${CR.day}회차`})`),
        speedToggleBtn()),
      buildCheatSheet(false),
      el("div", { class: "lec-cta-box" },
        el("button", {
          type: "button",
          class: "primary",
          style: "margin-top:0",
          onclick: () => {
            unlockAudio();
            stopSpeak();
            CR.subPhase = "drill";
            CR.i = 0;
            saveCR();
            renderCourse();
          },
        }, `🎤 지금 바로 입으로 붙이기 (${missions.length}문장 · 약 1분) ▶`),
        el("div", { class: "row-btns", style: "margin-top:6px" },
          el("button", { type: "button", class: "ghost-btn", style: "font-size:12.5px", onclick: prevStep }, "← 표현·단어"),
          el("button", { type: "button", class: "ghost-btn", style: "font-size:12.5px", onclick: nextStep }, "다음 단계로 →"))));
    return;
  }

  // ---------- 상태 3: 4문장 장착 완료 ----------
  if (phase === "done") {
    put(body,
      el("div", { class: "card", style: "text-align:center;padding:22px 18px" },
        el("div", { style: "font-size:34px;line-height:1" }, "🔥"),
        el("div", { class: "big", style: "margin-top:8px" }, "오늘 핵심 패턴 입에 장착 완료!"),
        el("p", { class: "note", style: "margin-top:5px" },
          "방금 직접 소리 내어 말한 4문장이 오늘 수업 내내 무기처럼 쓰여요. 탭해서 다시 들을 수 있어요."),
        el("div", { class: "lec-done-list" }, missions.slice(0, Math.max(1, missions.length - 1)).map((m) =>
          el("button", {
            type: "button",
            class: "lec-done-row",
            onclick: (e) => speakEnClean(m.ja, { btn: e.currentTarget }),
          },
            el("span", { class: "ldr-chk" }, "✓"),
            el("span", { class: "ldr-body" },
              el("b", { lang: "en" }, m.ja),
              el("span", {}, m.ko)),
            el("span", { class: "ls-ico" }, "🔊")))),
        el("div", { class: "row-btns", style: "margin-top:14px" },
          el("button", {
            type: "button",
            class: "secondary",
            onclick: () => { CR.subPhase = "brief"; CR.i = 0; saveCR(); renderCourse(); },
          }, "📋 공식 다시 보기"),
          el("button", {
            type: "button",
            class: "primary",
            style: "margin-top:0",
            onclick: nextStep,
          }, `다음: ${stepsOf()[CR.step + 1]?.[1] || "다음 단계"} ▶`))));
    return;
  }

  // ---------- 상태 2: 스픽식 4스텝 바로 말하기 코칭 (1화면 고정 · 스크롤 ZERO!) ----------
  const idx = Math.max(0, Math.min(missions.length - 1, CR.i || 0));
  const cur = missions[idx];
  const openBriefModal = () => {
    stopSpeak();
    if (rec) { try { rec.abort(); } catch {} }
    openModal(
      el("div", { class: "row", style: "justify-content:space-between;align-items:center;margin-bottom:8px" },
        el("b", { style: "font-size:15px" }, "📋 오늘 핵심 공식 치트시트"),
        el("button", { type: "button", class: "mini", onclick: closeModal }, "닫기")),
      buildCheatSheet(true));
  };

  const progDots = el("div", { class: "lec-dots" }, missions.map((_, mi) =>
    el("button", {
      type: "button",
      class: mi === idx ? "on" : mi < idx ? "ok" : "",
      onclick: () => { stopSpeak(); if (rec) { try { rec.abort(); } catch {} } CR.i = mi; saveCR(); renderCourse(); },
    }, `${mi + 1}`)));

  const tipBanner = el("div", { class: "en-lec-tip" },
    el("img", { class: "elt-av", src: coachImg(coach, "ask"), alt: coach.name }),
    el("div", { class: "elt-body" },
      el("div", { class: "elt-txt" }, cur.tip),
      cur.extra?.wrong
        ? el("div", { class: "elt-wrong" }, `❌ ${cur.extra.wrong}  →  ⭕ 아래 원어민 표현으로!`)
        : null));

  const advance = (passed) => {
    if (passed) addScore(5);
    if (idx + 1 < missions.length) {
      CR.i = idx + 1;
      saveCR();
      setTimeout(() => {
        if (currentView === "course" && stepsOf()[CR.step]?.[0] === "lecture" && CR.subPhase === "drill") renderCourse();
      }, passed ? 850 : 200);
    } else {
      CR.subPhase = "done";
      saveCR();
      setTimeout(() => {
        if (currentView === "course" && stepsOf()[CR.step]?.[0] === "lecture") renderCourse();
      }, passed ? 850 : 200);
    }
  };

  const cardHost = el("div");
  const showRetryBox = (said, audioUrl) => {
    const isSkip = !said;
    const diffEl = said ? pronDiff(cur.ja, said, cur.reading) : null;
    speakEnClean(cur.ja);
    put(cardHost,
      el("div", { class: "card spk-card spkc-card" },
        el("span", { class: "spkc-badge" }, cur.badge),
        el("div", { class: "en-lec-fb-head" }, isSkip ? "👀 정답을 듣고 한 번만 따라 말해 보세요!" : "🎯 거의 다 왔어요! 원어민 발음 듣고 한 번 더!"),
        el("div", { class: "en-lec-fb-target", lang: "en" }, cur.ja),
        cur.reading ? el("div", { class: "spk-reading" }, `👂 ${cur.reading}`) : null,
        el("div", { class: "spk-hint-row", style: "justify-content:center;margin-top:6px" },
          el("span", { class: "spk-hint-tag" }, "뜻"), el("span", {}, cur.ko)),
        diffEl ? el("div", { class: "en-lec-fb-diff" }, diffEl) : null,
        el("div", { class: "row-btns", style: "margin-top:12px" },
          el("button", { type: "button", class: "secondary", onclick: (e) => speakEnClean(cur.ja, { btn: e.currentTarget }) }, "🔊 다시 듣기"),
          el("button", { type: "button", class: "primary", style: "margin-top:0", onclick: () => mountCard() }, "🎤 다시 말하기")),
        el("button", {
          type: "button",
          class: "ghost-btn",
          style: "width:100%;margin-top:8px;font-size:12.5px",
          onclick: () => advance(false),
        }, idx + 1 < missions.length ? "이해했어요 · 다음 문장으로 →" : "완료하고 다음 단계로 →")));
  };

  const mountCard = () => {
    const c = speakDrillCard({
      target: cur.ja,
      reading: cur.reading,
      ko: cur.ko,
      stageLabel: cur.badge,
      maskMode: cur.maskMode,
      keys: patKeys,
      limit: 8,
      cleanStage: true,
      autoPlayAudio: cur.maskMode !== "blind",
      canPrev: idx > 0,
      onPrev: () => {
        CR.i = Math.max(0, idx - 1);
        saveCR();
        renderCourse();
      },
      onSkip: () => advance(false),
      onDone: (said, sec, audioUrl, meta) => {
        if (!said) { showRetryBox("", null); return; }
        const sim = similarity(cur.ja, said, cur.reading);
        if (sim >= 0.72) {
          if (meta?.spoken) addSpokenCount(1);
          passFx(true);
          toast("⭕ 깔끔하게 통과! (+5점)", "ok");
          advance(true);
        } else {
          showRetryBox(said, audioUrl);
        }
      },
    });
    put(cardHost, c);
  };
  mountCard();

  put(body,
    el("div", { class: "lec-head-row" },
      el("button", { type: "button", class: "mini", onclick: openBriefModal }, "📋 공식 보기"),
      progDots,
      speedToggleBtn()),
    tipBanner,
    cardHost);
}

// ---------- 1단계: 🎬 1타 직강 개념 강의 (영어: 스픽식 인터랙티브 레슨 / 일본어: 원어민 직강 + 칠판) ----------
function stepLecture(body) {
  return stepEnLesson(body); // 일본어도 같은 문형 수업(12/2). 아래 예전 일본어 직강 코드는 쓰지 않음
  const p = CR.pkg;
  const pat = p.pattern || { form: "", meaning_ko: "", explain_ko: "", examples: [] };
  const exprs = (p.expressions || []).slice(0, 5);
  const coach = activeCoach();
  const curCourseMeta = (S?.courseMeta?.COURSES || []).find((x) => x.key === (CR?.key || S?.course?.key));
  const isToeicCourse = LANG === "en" && !!curCourseMeta?.toeic;

  const fetchLecture = (force = false) => {
    const runDay = CR.day;
    CR_LEC_LOADING = true;
    CR_LEC_ERR = "";
    renderCourse();
    api("/api/course/lecture", { method: "POST", body: JSON.stringify({ n: runDay, force }) })
      .then((r) => {
        if (!CR || CR.day !== runDay) return;
        const sl = (r.lecture?.slides || []).filter((s) => Array.isArray(s?.lines) && s.lines.length);
        if (sl.length >= 3) {
          CR.pkg.lecture = { v: Number(r.lecture?.v || 1), slides: sl, generatedAt: r.lecture?.generatedAt || "" };
          saveCR();
        } else {
          CR_LEC_ERR = "강의 스크립트를 만들지 못했습니다. 다시 시도해 주세요.";
        }
      })
      .catch((e) => {
        CR_LEC_ERR = e?.message || "1타 직강을 불러오지 못했습니다.";
      })
      .finally(() => {
        CR_LEC_LOADING = false;
        if (CR && CR.day === runDay && currentView === "course") renderCourse();
      });
  };

  // 영어는 v2 미만 구버전 캐시 강의를 자동으로 새 1타 직강(v2)으로 업그레이드
  const needEnLecUpgrade = LANG === "en" && Number(p.lecture?.v || 0) < 2;
  const validSlides = (!needEnLecUpgrade && Array.isArray(p.lecture?.slides))
    ? p.lecture.slides.filter((s) => Array.isArray(s?.lines) && s.lines.length)
    : [];

  if (validSlides.length < 3) {
    if (CR_LEC_LOADING) {
      put(body,
        el("div", { class: "card" },
          thinkingEl(LANG === "en" ? "1타 원리·연음 직강을 준비하는 중 (최초 1회 · 약 8~12초)" : "원어민 1타 직강을 준비하는 중 (최초 1회 · 약 8~12초)"),
          el("p", { class: "note", style: "margin-top:8px" },
            LANG === "en"
              ? "명쾌한 한국어 원리 해설 + 원어민 정속 시범 + 어순 블록·콩글리시 교정·연음/토익 칠판을 만들고 있어요."
              : `100% ${LNAME} 직강 음성 + 한국어 자막 + ❌/⭕ 뉘앙스 비교와 구어체 변형 칠판을 만들고 있어요.`)),
        el("div", { class: "row-btns", style: "margin-top:8px" },
          el("button", { class: "secondary", onclick: nextStep }, "직강 건너뛰고 표현·단어 →")));
      return;
    }
    if (!CR_LEC_ERR) {
      fetchLecture(false);
      return;
    }
    put(body,
      el("div", { class: "card" },
        el("div", { class: "big" }, "🎬 1타 직강을 아직 못 불러왔어요"),
        el("p", { class: "note", style: "margin-top:6px" }, CR_LEC_ERR),
        el("div", { class: "row-btns", style: "margin-top:14px" },
          el("button", { class: "primary", onclick: () => fetchLecture(false) }, "🔄 직강 다시 불러오기"),
          el("button", { class: "secondary", onclick: nextStep }, "표현·단어로 이동 →"))));
    return;
  }

  // 강의 1호흡 단위 정리: 한국어 해설 줄은 의미·공식 짝을 깨지 않도록 절대 쪼개지 않고, 아주 긴 원어민 문단만 문장 단위로 분리
  function splitLectureBites(lines) {
    const out = [];
    for (const ln of lines || []) {
      const ja = String(ln?.ja || "").trim();
      const ko = String(ln?.ko || "").trim();
      if (!ja) continue;
      if (/[가-힣]/.test(ja) || ja.length <= 85) {
        out.push({ ja, ko });
        continue;
      }
      const jaSents = (LANG !== "en"
        ? ja.split(/(?<=[。！？!?])(?=\s*[^\s」』）)])/)
        : ja.split(/(?<=[.!?])\s+(?=\S)/)).map((x) => x.trim()).filter(Boolean);
      const koSents = ko.split(/(?<=[.!?。！？])\s+(?=\S)|(?<=[。！？])(?=\S)/).map((x) => x.trim()).filter(Boolean);
      if (jaSents.length >= 2 && jaSents.length === koSents.length) {
        for (let i = 0; i < jaSents.length; i++) out.push({ ja: jaSents[i], ko: koSents[i] });
      } else {
        out.push({ ja, ko });
      }
    }
    return out;
  }

  const slides = validSlides.map((s) => ({ ...s, bites: splitLectureBites(s.lines) }));
  let slideIdx = Math.max(0, Math.min(slides.length - 1, CR.i || 0));
  let scriptOpen = LANG === "en"; // 영어는 해설/원어민 시범 흐름이 바로 보이도록 기본 펼침 (토글 가능)
  const LEC_SPEEDS = [0.85, 1, 1.15, 1.3];
  const lecSpeed = () => Number(getPref("lecSpeed", "1")) || 1;
  // 코치 성별과 한·영 음성을 일치시켜(Sarah=여/여, Jake=남/남) 줄 바뀔 때 이질감 제거
  const curVoiceOpt = () => (activeCoach().voice === "m" ? "m" : "f");
  let activeLineIsKo = false;
  const firstLine = slides[slideIdx]?.bites?.[0] || { ja: pat.form, ko: pat.meaning_ko };

  const lineTtsOpts = (txt) => {
    const isKo = /[가-힣]/.test(txt || "");
    const sp = lecSpeed();
    // 한국어(ko-KR-Neural2)와 영어(en-US-Neural2) 체감 속도 완벽 매칭 (기존 slow:true 0.72× 강제 제거!)
    const base = isKo ? 0.96 : (LANG === "en" ? (isEnFoundation() ? 0.94 : 0.98) : 0.96);
    return { voice: curVoiceOpt(), ttsLang: isKo ? "ko" : "", slow: false, noNoise: true, rate: base * sp };
  };

  const speedBtn = el("button", {
    type: "button",
    class: "vp-btn",
    title: "강의 재생 속도 (한·영 동시 적용)",
    onclick: (e) => {
      e.stopPropagation();
      const cur = lecSpeed();
      const idx = LEC_SPEEDS.indexOf(cur);
      const next = LEC_SPEEDS[(idx + 1) % LEC_SPEEDS.length];
      setPref("lecSpeed", next);
      speedBtn.textContent = `⚡ ${next}×`;
      if (GTTS.el && !GTTS.el.paused) {
        const base = activeLineIsKo ? 0.96 : (LANG === "en" ? (isEnFoundation() ? 0.94 : 0.98) : 0.96);
        const r = Math.max(0.65, Math.min(1.6, base * next));
        GTTS.el.playbackRate = r;
        GTTS.el.defaultPlaybackRate = r;
      }
      toast(LANG === "en" ? `강의 속도 ${next}× (한·영 동일 적용)` : `강의 속도 ${next}×`);
    },
  }, `⚡ ${lecSpeed()}×`);

  const scriptHost = el("div", { class: "lec-script-drawer", hidden: !scriptOpen });
  const scriptBtn = el("button", {
    type: "button",
    class: "vp-btn" + (scriptOpen ? " on" : ""),
    title: "전체 대본 열기/닫기",
    onclick: (e) => {
      e.stopPropagation();
      scriptOpen = !scriptOpen;
      scriptHost.hidden = !scriptOpen;
      scriptBtn.classList.toggle("on", scriptOpen);
      scriptBtn.textContent = scriptOpen ? "📄 대본 ▴" : "📄 대본 ▾";
    },
  }, scriptOpen ? "📄 대본 ▴" : "📄 대본 ▾");

  const cf = coachVideoFrame({
    coach,
    mood: "listen",
    variant: "call",
    subJa: firstLine.ja,
    subKo: firstLine.ko,
    maskedSub: false,
    extraBtn: [speedBtn, scriptBtn],
    onReplay: () => { unlockAudio(); playCurrentSlide(0); },
    onSwitchCoach: () => { stopLecture(); syncPlayBtn(); },
  });

  const boardHost = el("div");
  const badgeEl = el("div", { class: "lec-badge" });
  const slideDotsEl = el("div", { class: "lec-dots" });
  const playBtn = el("button", { type: "button", class: "primary lec-play-btn" });
  const prevSlideB = el("button", { type: "button", class: "ghost-btn" }, "◀ 이전");
  const nextSlideB = el("button", { type: "button", class: "ghost-btn" }, "다음 ▶");

  function syncPlayBtn() {
    playBtn.textContent = LEC.playing ? "⏸ 직강 일시정지" : LANG === "en" ? "▶ 1타 직강 듣기" : `▶ ${LNAME} 직강 듣기`;
  }

  function highlightLine(idx) {
    const rows = scriptHost.querySelectorAll(".lec-script-row");
    const box = scriptHost.querySelector(".lec-script");
    rows.forEach((n, i) => {
      const on = i === idx;
      n.classList.toggle("lec-active", on);
      // 페이지 전체 스크롤을 절대 건드리지 않고, 펼쳐진 대본 박스 내부만 조용히 스크롤
      if (on && box && !scriptHost.hidden) {
        const targetTop = Math.max(0, n.offsetTop - box.offsetTop - 36);
        try { box.scrollTo({ top: targetTop, behavior: "smooth" }); } catch { box.scrollTop = targetTop; }
      }
    });
  }

  function syncProgressDots(activeIdx) {
    const bites = slides[slideIdx]?.bites || [];
    cf.setProgress(activeIdx, bites.length, (picked) => {
      unlockAudio();
      if (LEC.playing) playCurrentSlide(picked);
      else speakSingleLine(bites[picked], picked);
    });
  }

  function speakSingleLine(line, rowIdx = -1) {
    stopLecture();
    syncPlayBtn();
    unlockAudio();
    highlightLine(rowIdx);
    if (rowIdx >= 0) syncProgressDots(rowIdx);
    cf.setMood("ask", "speaking");
    cf.setSubtitle(line.ja, line.ko);
    activeLineIsKo = /[가-힣]/.test(line.ja || "");
    speak(line.ja, {
      ...lineTtsOpts(line.ja),
      onEnd: () => {
        cf.setMood("listen", "");
        highlightLine(-1);
      },
    });
  }

  function renderBoardFor(sl, idx) {
    const blocks = [];
    const bites = sl.bites || [];

    // 1) 슬라이드 핵심 한 줄 요약
    if (sl.point_ko) {
      blocks.push(el("div", { class: "lec-point" }, `💡 ${sl.point_ko}`));
    }

    // 2) 슬라이드 1: 오늘의 문형 공식 카드
    if (idx === 0 && pat.form) {
      blocks.push(el("div", { class: "lec-formula" },
        el("div", { class: "lab blue" }, "🎯 오늘의 핵심 문형"),
        el("div", { class: "pt-form", lang: LANG, style: "margin-top:4px;font-size:21px" }, pat.form),
        el("div", { class: "pt-mean" }, pat.meaning_ko)));
    }

    // 2-b) 🧱 어순/문형 뼈대 블록 분해 카드 (슬라이드 1 핵심 시각 자료)
    if (Array.isArray(sl.blocks) && sl.blocks.length) {
      const fullSent = sl.blocks.map((b) => String(b?.en || "").trim()).filter(Boolean).join(LANG === "en" ? " " : "");
      blocks.push(el("div", { class: "lec-sec" },
        el("div", { class: "lec-sec-head" },
          el("div", { class: "lab blue" }, LANG === "en" ? "🧱 어순 뼈대 해부 (덩어리 순서 그대로!)" : "🧱 핵심 접속·구조 블록"),
          fullSent ? el("button", {
            type: "button",
            class: "mini",
            onclick: () => speakSingleLine({ ja: fullSent, ko: sl.blocks.map((b) => b.ko).filter(Boolean).join(" · ") }),
          }, "🔊 전체 듣기") : null),
        el("div", { class: "lec-blocks" }, sl.blocks.slice(0, 5).map((b, bi) =>
          el("button", {
            type: "button",
            class: "lec-block-chip",
            onclick: () => speakSingleLine({ ja: b.en, ko: b.ko }),
          },
            el("span", { class: "lb-idx" }, String(bi + 1)),
            el("span", { class: "lb-en", lang: LANG }, b.en),
            el("span", { class: "lb-ko" }, b.ko))))));
    }

    // 3) ❌ 흔한 실수 vs ⭕ 원어민 진짜 표현 비교 카드 (슬라이드 2)
    if (sl.wrong_ex && sl.right_ex) {
      blocks.push(el("div", { class: "lec-cmp" },
        el("div", { class: "lec-cmp-row bad" },
          el("span", { class: "lec-cmp-tag" }, LANG === "en" ? "❌ 콩글리시" : "❌ 흔한 실수"),
          el("span", { class: "lec-cmp-txt", lang: LANG }, sl.wrong_ex)),
        el("div", { class: "lec-cmp-row ok", onclick: () => speakSingleLine({ ja: sl.right_ex, ko: sl.diff_ko || "원어민 자연스러운 표현" }) },
          el("span", { class: "lec-cmp-tag" }, "⭕ 원어민 표현"),
          el("span", { class: "lec-cmp-txt", lang: LANG }, sl.right_ex),
          el("span", { class: "lec-cmp-sp" }, "🔊")),
        sl.diff_ko ? el("div", { class: "lec-cmp-diff" }, sl.diff_ko) : null));
    }

    // 3-b) 👂 연음·귀 뚫기 해부 / 🎯 토익 5초 공식 카드 (슬라이드 3 핵심 시각 자료)
    if (Array.isArray(sl.sounds) && sl.sounds.length) {
      const soundTitle = LANG === "en"
        ? (isToeicCourse ? "🎯 토익 5초 공식 & 함정 해부 (눌러서 듣기)" : "👂 안 들리는 이유 · 연음 해부 (눌러서 듣기)")
        : "🎙 실전 말투 · 억양 포인트 (눌러서 듣기)";
      blocks.push(el("div", { class: "lec-sec" },
        el("div", { class: "lab blue" }, soundTitle),
        el("div", { class: "lec-sounds" }, sl.sounds.slice(0, 4).map((sd) =>
          el("button", {
            type: "button",
            class: "lec-sound-row",
            onclick: () => speakSingleLine({ ja: sd.en, ko: `${sd.sound}${sd.note_ko ? ` · ${sd.note_ko}` : ""}` }),
          },
            el("div", { class: "lsd-top" },
              el("span", { class: "lsd-en", lang: LANG }, sd.en),
              el("span", { class: "lsd-arr" }, "→"),
              el("span", { class: "lsd-sound" }, sd.sound),
              el("span", { class: "lsd-sp" }, "🔊")),
            sd.note_ko ? el("div", { class: "lsd-note" }, sd.note_ko) : null)))));
    }

    // 4) 💬 실제 회화 변형 / 🧩 3초 응용 문장 칩 (슬라이드 2 & 4)
    if (Array.isArray(sl.forms) && sl.forms.length) {
      const formTitle = idx === slides.length - 1
        ? "🧩 오늘 표현·단어 3초 응용 (눌러서 듣기)"
        : "💬 실제 회화 · 실전 변형 (눌러서 듣기)";
      blocks.push(el("div", { class: "lec-sec" },
        el("div", { class: "lab blue" }, formTitle),
        el("div", { class: "lec-forms" }, sl.forms.slice(0, 4).map((f) =>
          el("button", {
            type: "button",
            class: "lec-form-chip",
            onclick: () => speakSingleLine({ ja: f.casual || f.base, ko: `${f.ko}${f.base && f.casual && f.base !== f.casual ? ` (${f.base})` : ""}` }),
          },
            el("span", { class: "lf-pair", lang: LANG },
              el("span", { class: "lf-base" }, f.base),
              el("span", { class: "lf-arr" }, "→"),
              el("b", { class: "lf-cas" }, f.casual)),
            el("span", { class: "lf-ko" }, `${f.ko} 🔊`))))));
    }

    // 5) 슬라이드 4: 다음 단계(표현·단어) 핵심 칩 미리보기
    if (idx === slides.length - 1 && exprs.length) {
      blocks.push(el("div", { class: "lec-sec" },
        el("div", { class: "lab green" }, `📚 바로 이어서 익힐 핵심 표현 (${exprs.length}개 · 탭해서 발음)`),
        el("div", { class: "taglist", style: "margin-top:6px" }, exprs.map((e) =>
          el("button", {
            type: "button",
            class: "tag",
            style: "border:0;cursor:pointer",
            onclick: () => speakSingleLine({ ja: e.ja, ko: `${e.meaning_ko}${e.example_ja ? ` · ${e.example_ja}` : ""}` }),
          }, `${e.emoji ? e.emoji + " " : ""}${e.ja} · ${e.meaning_ko}`)))));
    }

    // 6) 클릭 가능한 강의 흐름 대본 (영어는 🎙 해설 / 🇺🇸 시범 시각 구분으로 한눈에 파악 + 탭하면 즉시 재생)
    if (bites.length) {
      scriptBtn.hidden = false;
      scriptHost.replaceChildren(
        el("div", { class: "lec-script" }, bites.map((ln, li) => {
          const isKoLine = /[가-힣]/.test(ln.ja || "");
          const rowCls = "lec-script-row" + (LANG === "en" ? (isKoLine ? " is-ko" : " is-en") : "");
          return el("button", {
            type: "button",
            class: rowCls,
            onclick: () => speakSingleLine(ln, li),
          },
            LANG === "en"
              ? el("span", { class: "ls-role " + (isKoLine ? "ko" : "en") }, isKoLine ? "해설" : "EN")
              : el("span", { class: "ls-num" }, String(li + 1)),
            el("span", { class: "ls-body" },
              el("span", { class: "ls-ja", lang: isKoLine ? "ko" : LANG }, ln.ja),
              ln.ko ? el("span", { class: "ls-ko" }, ln.ko) : null),
            el("span", { class: "ls-ico" }, "🔊"));
        })));
      scriptHost.hidden = !scriptOpen;
    } else {
      scriptBtn.hidden = true;
      scriptHost.replaceChildren();
      scriptHost.hidden = true;
    }

    return el("div", { class: "lec-board" }, ...blocks);
  }

  function renderSlide(autoPlay = false) {
    CR.i = slideIdx;
    saveCR();
    const sl = slides[slideIdx];
    const headLine = sl.bites?.[0] || { ja: pat.form, ko: pat.meaning_ko };
    badgeEl.textContent = `SLIDE ${slideIdx + 1} / ${slides.length} · ${sl.title_ko || p.theme_ko}`;
    cf.setSubtitle(headLine.ja, headLine.ko);
    cf.setMood(autoPlay ? "ask" : "listen", autoPlay ? "speaking" : "");
    syncProgressDots(0);
    boardHost.replaceChildren(renderBoardFor(sl, slideIdx));
    slideDotsEl.replaceChildren(...slides.map((_, i) => el("button", {
      type: "button",
      class: i === slideIdx ? "on" : i < slideIdx ? "ok" : "",
      onclick: () => { stopLecture(); stopSpeak(); slideIdx = i; renderSlide(false); },
    }, `${i + 1}`)));
    prevSlideB.disabled = slideIdx <= 0;
    nextSlideB.textContent = slideIdx >= slides.length - 1 ? "표현·단어 →" : "다음 ▶";
    syncPlayBtn();
    // 첫 2호흡 미리받기 (버튼 눌렀을 때 지연 0초 + 한→영 전환 틈 최소화)
    if (useGoogleTts()) {
      for (let k = 0; k < Math.min(2, (sl.bites || []).length); k++) {
        const b = sl.bites[k];
        if (b?.ja) { const o = lineTtsOpts(b.ja); fetchTtsUrl(b.ja, o.voice, o.ttsLang).catch(() => {}); }
      }
    }
    if (autoPlay) playCurrentSlide(0);
  }

  function playCurrentSlide(startIdx = 0) {
    stopLecture();
    const myGen = ++LEC.gen;
    LEC.playing = true;
    syncPlayBtn();
    const sl = slides[slideIdx];
    const bites = sl.bites || [];
    let ci = Math.max(0, Math.min(bites.length - 1, startIdx));
    const runLine = () => {
      if (myGen !== LEC.gen || !LEC.playing || currentView !== "course" || COURSE_AWAY) return;
      if (ci >= bites.length) {
        highlightLine(-1);
        if (slideIdx < slides.length - 1) {
          LEC.timer = setTimeout(() => {
            if (myGen !== LEC.gen || !LEC.playing) return;
            slideIdx++;
            renderSlide(true);
          }, 680);
        } else {
          LEC.playing = false;
          cf.setMood("smile", "");
          cf.setProgress(0, 0);
          cf.setSubtitle(
            LANG === "en" ? "Great job! Let's check today's key expressions." : "バッチリ！じゃあ今日のキー表現を見ていきましょう！",
            "1타 직강 끝! 이제 오늘 함께 쓸 핵심 표현과 단어를 가볍게 익혀요.");
          syncPlayBtn();
        }
        return;
      }
      const curIdx = ci;
      const line = bites[ci++];
      const isCurKo = /[가-힣]/.test(line.ja || "");
      activeLineIsKo = isCurKo;
      // 다음 호흡(또는 다음 슬라이드 첫 호흡) 백그라운드 미리받기
      if (useGoogleTts()) {
        const nextLine = bites[ci] || slides[slideIdx + 1]?.bites?.[0];
        if (nextLine?.ja) { const no = lineTtsOpts(nextLine.ja); fetchTtsUrl(nextLine.ja, no.voice, no.ttsLang).catch(() => {}); }
      }
      cf.setMood("ask", "speaking");
      cf.setSubtitle(line.ja, line.ko);
      syncProgressDots(curIdx);
      highlightLine(curIdx);
      speak(line.ja, {
        ...lineTtsOpts(line.ja),
        onEnd: () => {
          if (myGen !== LEC.gen || !LEC.playing) return;
          // 해설→영어 시범은 240ms로 매끄럽게, 영어 시범 뒤에는 480ms 숨 고르기로 귀에 각인
          LEC.timer = setTimeout(runLine, isCurKo ? 240 : 480);
        },
      });
    };
    runLine();
  }

  playBtn.onclick = () => {
    if (LEC.playing) {
      stopLecture(); stopSpeak(); highlightLine(-1); cf.setMood("listen", ""); syncPlayBtn();
    } else {
      unlockAudio();
      playCurrentSlide();
    }
  };
  prevSlideB.onclick = () => {
    if (slideIdx <= 0) return;
    const wasPlaying = LEC.playing;
    stopLecture(); stopSpeak();
    slideIdx--;
    renderSlide(wasPlaying);
  };
  nextSlideB.onclick = () => {
    if (slideIdx >= slides.length - 1) { nextStep(); return; }
    const wasPlaying = LEC.playing;
    stopLecture(); stopSpeak();
    slideIdx++;
    renderSlide(wasPlaying);
  };

  put(body,
    el("div", { class: "lec-head-row" },
      badgeEl,
      slideDotsEl),
    cf.el,
    boardHost,
    scriptHost,
    el("div", { class: "lec-ctrl sticky-bar" }, prevSlideB, playBtn, nextSlideB),
    el("div", { class: "row-btns", style: "margin-top:8px" },
      el("button", { class: "secondary", onclick: () => { stopLecture(); stopSpeak(); fetchLecture(true); } }, "🔄 새로 만들기"),
      el("button", { class: "secondary", onclick: nextStep }, "표현·단어로 →")));

  renderSlide(false);
}

// ---------- 2단계: 🧱 문형 재료 훑기 (문형에 바로 끼워 넣을 핵심 표현·단어를 1분 안에 빠르게 익히고 조립으로 직행) ----------
function stepPrep(body) {
  if (!CR.prepList && prepItems().length >= 3) return stepEnPrepDrill(body);
  body.className = "";
  const p = CR.pkg;
  const pat = p.pattern || { form: "", meaning_ko: "" };
  const exprs = (p.expressions || []).slice(0, 5);
  const words = (p.words || []).slice(0, 10);
  let playingAll = false;
  let playGen = 0;

  const playAllBtn = el("button", { type: "button", class: "mini", style: "font-weight:700" }, "▶ 표현 5개 연속 듣기");
  const exprRows = [];

  function stopPrepPlay() {
    playGen++;
    playingAll = false;
    playAllBtn.textContent = "▶ 표현 5개 연속 듣기";
    exprRows.forEach((r) => r.classList.remove("lec-active"));
  }

  playAllBtn.onclick = () => {
    if (playingAll) { stopPrepPlay(); stopSpeak(); return; }
    if (!exprs.length) return;
    unlockAudio();
    const myGen = ++playGen;
    playingAll = true;
    playAllBtn.textContent = "⏹ 멈춤";
    let idx = 0;
    const run = () => {
      if (myGen !== playGen || !playingAll || currentView !== "course" || COURSE_AWAY) return;
      if (idx >= exprs.length) { stopPrepPlay(); return; }
      const cur = idx++;
      exprRows.forEach((r, i) => r.classList.toggle("lec-active", i === cur));
      if (useGoogleTts() && exprs[idx]?.ja) fetchTtsUrl(exprs[idx].ja).catch(() => {});
      speak(exprs[cur].ja, {
        onEnd: () => {
          if (myGen !== playGen || !playingAll) return;
          setTimeout(run, 420);
        },
      });
    };
    run();
  };

  const exprListEl = el("div", { class: "prep-list" }, exprs.map((e, i) => {
    const sp = el("button", { type: "button", class: "mini", onclick: (ev) => { ev.stopPropagation(); stopPrepPlay(); speak(e.ja, { btn: sp }); } }, "🔊");
    const row = el("div", {
      class: "prep-row",
      onclick: () => { stopPrepPlay(); speak(e.ja, { btn: sp }); },
    },
      el("span", { class: "prep-emo" }, e.emoji || `${i + 1}`),
      el("div", { class: "prep-txt" },
        el("div", { class: "prep-top" },
          el("b", { lang: LANG }, e.ja),
          e.reading && e.reading !== e.ja ? el("span", { class: "rd" }, e.reading) : null),
        el("div", { class: "prep-mn" }, e.meaning_ko),
        e.example_ja ? el("div", { class: "prep-ex", lang: LANG }, `→ ${e.example_ja}`) : null),
      el("div", { class: "prep-acts", onclick: (ev) => ev.stopPropagation() },
        sp,
        starBtn({ text: e.ja, reading: e.reading || "", meaning_ko: e.meaning_ko, kind: "word" })));
    exprRows.push(row);
    return row;
  }));

  const wordGridEl = words.length
    ? el("div", { class: "prep-word-grid" }, words.map((w) => {
        const chip = el("button", {
          type: "button",
          class: "prep-word",
          onclick: () => { stopPrepPlay(); speak(w.ja, { btn: chip }); },
        },
          el("div", { class: "pw-top" },
            el("span", { class: "pw-ja", lang: LANG }, `${w.emoji ? w.emoji + " " : ""}${w.ja}`),
            el("span", { class: "pw-sp" }, "🔊")),
          w.reading && w.reading !== w.ja ? el("div", { class: "pw-rd" }, w.reading) : null,
          el("div", { class: "pw-mn" }, w.meaning_ko));
        return chip;
      }))
    : null;

  // 선택형 30초 빠른 뜻 확인(강제 테스트 X, 원하는 사람만 펼쳐서 탭 확인)
  const quickCheck = exprs.length
    ? el("details", { class: "prep-quiz-det" },
        el("summary", {}, "⚡ 30초 빠른 암기 확인 (선택 · 건너뛰어도 OK)"),
        el("div", { class: "prep-quiz-list" }, exprs.map((e) => {
          let shown = false;
          const ans = el("span", { class: "pq-ans" }, "탭해서 확인");
          return el("button", {
            type: "button",
            class: "prep-quiz-row",
            onclick: () => {
              shown = !shown;
              ans.textContent = shown ? `${e.ja}${e.reading && e.reading !== e.ja ? ` (${e.reading})` : ""}` : "탭해서 확인";
              ans.classList.toggle("on", shown);
              if (shown) speak(e.ja);
            },
          },
            el("span", { class: "pq-ko" }, `${e.emoji ? e.emoji + " " : ""}${e.meaning_ko}`),
            ans);
        })))
    : null;

  // 영어 1단계(표현·단어)에서 2단계 핵심 레슨 치트시트를 백그라운드로 미리 로드 → 다음 단계 진입 대기 0초!
  prefetchEnCheatSheet();

  put(body,
    el("div", { class: "card prep-banner" },
      el("div", { class: "lab blue" }, "📚 1단계 · 오늘 쓸 표현 & 단어 먼저 입 열기"),
      el("div", { class: "prep-pat", lang: LANG }, pat.form),
      el("div", { class: "note" }, `${pat.meaning_ko} · 문장을 말하기 전에 오늘 쓸 표현과 단어부터 익히고, 바로 다음 단계에서 이 말들로 문장을 만들어요.`)),
    exprs.length ? el("div", { class: "card" },
      el("div", { class: "prep-head" },
        el("div", { class: "lab blue" }, `오늘 패턴과 함께 쓸 핵심 표현 (${exprs.length})`),
        playAllBtn),
      exprListEl) : null,
    wordGridEl ? el("div", { class: "card" },
      el("div", { class: "lab green", style: "margin-bottom:8px" }, `오늘 수업 필수 단어 (${words.length} · 이어지는 연습·스피킹·회화에 등장)`),
      wordGridEl) : null,
    isEnFoundation() ? (enPrepEarWarmup(exprs, words) || quickCheck) : quickCheck,
    el("div", { class: "row-btns", style: "margin-top:12px" },
      CR.step > 0 ? el("button", { class: "secondary", onclick: () => { stopPrepPlay(); prevStep(); } }, "← 원어민 직강") : null,
      prepItems().length >= 3 ? el("button", { class: "secondary", onclick: () => { stopPrepPlay(); stopSpeak(); CR.prepList = false; saveCR(); renderCourse(); } }, "🎤 말하면서 익히기") : null,
      el("button", { class: "primary", style: "margin-top:0", onclick: () => { stopPrepPlay(); nextStep(); } }, "다음: 🎯 문형 수업 (3분) ▶")));
}

// ---------- 영어 1단계: 오늘 쓸 말을 말하면서 익히기 ----------
// 사용자 평(12/2): 「단어 공부를 너무 안 시키고 바로 문형에 넣어 보라고 하면, 수준이 올라갔을 때 문장을 못 만들고 포기한다」
// → 듣기만 하던 목록 대신 ① 듣고 따라 말하기 ② 뜻만 보고 말하기(막힌 말은 끝에 한 번 더). 예전 목록은 「목록으로 보기」로 남김.
// 문형 수업(2단계)은 여기서 익힌 말로만 문장을 만든다(서버 makeEnLesson 의 낱말 규칙).
function prepItems() {
  const p = CR?.pkg || {};
  const seen = new Set(), xs = [];
  for (const w of [...(p.words || []).slice(0, 10), ...(p.expressions || []).slice(0, 5)]) {
    const en = String(w.ja || "").trim(), k = en.toLowerCase();
    if (!en || !w.meaning_ko || seen.has(k)) continue;
    seen.add(k);
    xs.push({ en, ko: w.meaning_ko, rd: w.reading && w.reading !== w.ja ? w.reading : "" });
  }
  return xs;
}
function stepEnPrepDrill(body) {
  clearTimeout(CR_LES_TIMER);
  prefetchEnCheatSheet(); // 2단계 문형 수업을 미리 받아 둠
  const items = prepItems();
  const all = items.map((_, k) => k);
  let P = CR.prep;
  if (!P || P.n !== items.length) { P = CR.prep = { n: items.length, phase: "listen", order: all, i: 0, miss: [], again: false, first: 0 }; saveCR(); }
  const onPrep = (ph, i) => CR && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "prep" && !CR.prepList && CR.prep === P && P.phase === ph && P.i === i;
  const halt = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } };
  const render = () => { CR.prepRetry = false; saveCR(); renderCourse(); };
  // 다음으로: 한 바퀴가 끝나면 다음 단계(듣고 따라 말하기 → 뜻 보고 말하기 → 막힌 말 한 번 더 → 끝)
  const advance = () => {
    halt();
    P.i++;
    if (P.i >= P.order.length) {
      if (P.phase === "listen") { P.phase = "recall"; P.order = shuffleItems(all); P.i = 0; P.miss = []; P.again = false; P.first = 0; }
      else if (P.miss.length && !P.again) { P.order = P.miss; P.miss = []; P.again = true; P.i = 0; }
      else P.phase = "done";
    }
    render();
  };
  const back = () => { halt(); if (P.i > 0) P.i--; else if (P.phase === "recall" && !P.again) { P.phase = "listen"; P.order = all; P.i = all.length - 1; } render(); };
  const toList = el("button", { type: "button", onclick: () => { halt(); CR.prepList = true; saveCR(); renderCourse(); } }, "목록으로 보기");
  body.className = "step-fill-body les-fill";

  if (P.phase === "done") {
    const left = (P.miss || []).map((k) => items[k]).filter(Boolean);
    put(body,
      el("div", { class: "les-head" }, el("div", { class: "les-formula" }, el("b", {}, "오늘 쓸 말"), el("span", {}, `${items.length}개 준비 끝`))),
      el("div", { class: "card les-done" },
        el("div", { class: "big" }, "재료 준비 끝"),
        el("div", { class: "note", style: "margin-top:6px" }, `뜻만 보고 바로 말한 말 ${P.first} / ${items.length}개. 다음 단계에서는 이 말들로만 문장을 만들어요.`),
        left.length ? [el("div", { class: "note", style: "margin-top:12px" }, "아직 헷갈리는 말 (눌러서 듣기)"),
          el("div", { class: "les-bank" }, left.map((x) => { const b = el("button", { type: "button", class: "les-bank-chip" }, el("b", {}, x.en), el("span", {}, x.ko)); b.onclick = () => speak(x.en, { btn: b }); return b; }))] : null),
      el("button", { class: "primary", onclick: () => { halt(); nextStep(); } }, "다음: 🎯 문형 수업 (3분) ▶"),
      el("div", { class: "les-nav" },
        el("button", { type: "button", onclick: () => { halt(); CR.prep = null; render(); } }, "처음부터 다시"), toList));
    return;
  }

  const i = P.i, k = P.order[i], x = items[k];
  const recall = P.phase === "recall";
  const mode = CR.prepRetry ? "open" : recall ? "blind" : "open";
  const head = el("div", { class: "les-head" },
    el("div", { class: "les-formula" }, el("b", {}, "오늘 쓸 말"), el("span", {}, `${i + 1} / ${P.order.length}`)),
    el("div", { class: "les-dots" }, P.order.map((_, j) => el("i", { class: j < i ? "ok" : j === i ? "now" : "" }))));
  const guide = el("div", { class: "les-guide" },
    el("span", { class: "les-tag" }, recall ? (P.again ? "막힌 말 한 번 더" : "② 뜻 보고 말하기") : "① 듣고 따라 말하기"),
    el("p", {}, recall ? `이번엔 뜻만 보고 ${LNAME}로 말해 보세요.` : "소리를 듣고 눈에 담으세요. 🎤를 누르면 글자가 가려져요."));
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", disabled: i === 0 && !(recall && !P.again), onclick: back }, "‹ 이전"),
    toList,
    el("button", { type: "button", onclick: advance }, "건너뛰기 ›"));
  const micCard = speakDrillCard({
    target: x.en,
    reading: x.rd,
    ko: x.ko,
    maskMode: mode,
    limit: 0,
    cleanStage: true,
    autoPlayAudio: mode === "open" && !CR.prepRetry,
    coverOnSpeak: !CR.prepRetry,
    autoMic: !!CR.prepRetry,
    passCheck: (t) => judgeSpeech(x.en, t, jaRd(x.rd), 72).ok,
    onDone: (said) => {
      const ok = judgeSpeech(x.en, said, jaRd(x.rd), 72).ok;
      const firstTry = !CR.prepRetry;
      // 뜻 보고 말하기에서 처음에 막힌 말은 끝에 한 번 더 나옴
      if (recall && firstTry) { if (ok) { if (!P.again) P.first++; } else if (!P.miss.includes(k)) P.miss.push(k); saveCR(); }
      const sent = el("div");
      mountKaraoke(sent, x.en, { reading: jaRd(x.rd), maskMode: "open" }).revealAll(ok);
      if (ok) { addSpokenCount(1); passFx(); CR_LES_TIMER = setTimeout(() => { if (onPrep(P.phase, i)) advance(); }, 1000); }
      else speak(x.en);
      put(body, head, guide,
        speakResultCard({
          ok,
          label: ok ? "✓ 좋아요!" : said ? "다시 확인" : "정답",
          target: x.en,
          main: ok || !said ? sent : pronDiff(x.en, said, jaRd(x.rd)).node,
          notes: el("div", { class: "spkc-res-ko" }, x.rd ? `${x.ko} · ${x.rd}` : x.ko),
          heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
          onNext: advance,
          onRetry: () => { halt(); CR.prepRetry = true; saveCR(); renderCourse(); },
          misLink: !ok && said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { if (recall && firstTry) { P.miss = P.miss.filter((m) => m !== k); if (!P.again) P.first++; } advance(); } }, "맞게 말했는데 잘못 들었어요") : null,
          onTouch: () => clearTimeout(CR_LES_TIMER),
        }),
        nav);
    },
  });
  put(body, head, guide, micCard, nav);
}

// ---------- 영어 입문·기초 전용: 영어 순서 줄 · 뜻 덩어리 조각 · 질문 첫 2단어 신호 · 답변 뼈대 ----------
function isEnFoundation() {
  return LANG === "en" && ["intro", "basic"].includes(CR?.key || S?.course?.key || "");
}
// 영어 순서로 끊은 한국어(입문·기초반): 「나는 / 피곤해요 / 오늘」. 자연스러운 한국어(오늘 피곤해요)와 영어 사이의 계단.
// 문장에 딸려 온 것(own)이 있으면 그것, 없으면 문형 수업이 만들어 둔 목록(lesson.ords)에서 찾음
const normOrd = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
function enOrdOf(sentence, own = "") {
  if (!isEnFoundation()) return "";
  if (own && own.includes("/")) return own;
  const key = normOrd(sentence);
  if (!key) return "";
  return (CR?.pkg?.lecture?.lesson?.ords || []).find((x) => normOrd(x.en) === key)?.ord || "";
}
// 문장을 뜻 덩어리로 나눈 것: [{ en: "at home", ko: "집에 있어요" }, …]. 문형 수업이 만들어 둔 것(lesson.ords 의 parts·ord)을 쓰되,
// 덩어리를 이었을 때 원문과 같을 때만 믿음. 패턴 연습의 조각과 자리 이름표에 씀(기계로 자르면 I'm at | home 처럼 잘못 잘림)
function enPartsOf(sentence) {
  if (LANG !== "en") return null;
  const key = normOrd(sentence);
  const hit = key ? (CR?.pkg?.lecture?.lesson?.ords || []).find((x) => normOrd(x.en) === key) : null;
  if (!hit?.parts) return null;
  const en = hit.parts.split("/").map((x) => x.trim()).filter(Boolean);
  const ko = String(hit.ord || "").split("/").map((x) => x.trim()).filter(Boolean);
  if (en.length < 2 || en.length > 6 || normOrd(en.join(" ")) !== key) return null;
  return en.map((e, k) => ({ en: e, ko: ko.length === en.length ? ko[k] : "" }));
}
function ordLineEl(ord) {
  const parts = String(ord || "").split("/").map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  return el("div", { class: "spkc-ord" }, el("span", { class: "spkc-ord-tag" }, "영어 순서"), parts.map((x, k) => [k ? el("i", {}, "→") : null, el("b", {}, x)]));
}

function splitEnChunks(sent) {
  const clean = String(sent || "").trim().replace(/\s+/g, " ");
  if (!clean) return [];
  const words = clean.split(" ");
  if (words.length <= 3) return [clean];
  // 1) 꼬리 경계(접속사·전치사·시간 부사구·쉼표)에서 먼저 분절
  const TAIL_BREAK = /^(because|so|when|before|after|if|while|until|with|without|at|in|on|for|from|about|around|during|tonight|today|yesterday|tomorrow|right)$/i;
  const raw = [];
  let buf = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const bare = w.replace(/[^A-Za-z']/g, "");
    const prevEndsComma = buf.length > 0 && /,$/.test(buf[buf.length - 1]);
    // 2단어 이상 모였고, 전치사/접속사/시간 꼬리 시작이면 분절 (단, "need to / want to / going to / have to / like to"의 to는 붙임)
    const isToTail = /^to$/i.test(bare) && buf.length >= 3 && !/^(need|want|have|has|had|going|like|used|try|trying|forgot|mean|meant|able|ready)$/i.test(buf[buf.length - 1].replace(/[^A-Za-z']/g, ""));
    const isTailStart = buf.length >= 2 && (prevEndsComma || TAIL_BREAK.test(bare) || isToTail);
    if (isTailStart) {
      raw.push(buf.join(" "));
      buf = [w];
    } else {
      buf.push(w);
    }
  }
  if (buf.length) raw.push(buf.join(" "));

  // 전치사·관사·소유격·꾸미는 말 바로 뒤에서 끊으면 「I'm at | home」처럼 뜻이 깨짐 → 끊는 자리를 그 앞으로 당김
  const GLUE = /^(at|in|on|to|a|an|the|for|with|of|from|about|into|by|my|your|his|her|our|their|this|that|not|really|so|very|too|kind|little)$/i;
  const safeCut = (ws, cut) => { while (cut > 1 && GLUE.test(String(ws[cut - 1] || "").replace(/[^A-Za-z']/g, ""))) cut--; return cut; };
  // 2) 첫 덩어리가 5단어 이상으로 길면 [주어+조동사/뼈대(2~3단어)] + [나머지 동작/대상]으로 깔끔히 분리
  const expanded = [];
  for (let ci = 0; ci < raw.length; ci++) {
    const ws = raw[ci].split(" ");
    if (ci === 0 && ws.length >= 5) {
      let cut = 2;
      if (/^(to|a|an|the|not)$/i.test(ws[2]?.replace(/[^A-Za-z']/g, ""))) cut = 3;
      else if (/^(can|could|would|do|does|did|are|is|how|what|where|when)$/i.test(ws[0]?.replace(/[^A-Za-z']/g, "")) && ws.length >= 5) cut = 2;
      cut = safeCut(ws, cut);
      expanded.push(ws.slice(0, cut).join(" "), ws.slice(cut).join(" "));
    } else if (ws.length >= 6) {
      const mid = safeCut(ws, Math.ceil(ws.length / 2));
      expanded.push(ws.slice(0, mid).join(" "), ws.slice(mid).join(" "));
    } else {
      expanded.push(raw[ci]);
    }
  }

  // 3) 1단어 조각이 남으면 인접 덩어리에 병합, 최대 4덩어리 유지
  const merged = [];
  for (const ch of expanded) {
    const wc = ch.split(" ").length;
    if (wc === 1 && merged.length) merged[merged.length - 1] += " " + ch;
    else merged.push(ch);
  }
  while (merged.length > 4) {
    const last = merged.pop();
    merged[merged.length - 1] += " " + last;
  }
  if (merged.length === 1 && words.length >= 4) {
    const mid = safeCut(words, Math.ceil(words.length / 2));
    return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
  }
  return merged;
}

const EN_Q_CUES = [
  [/^(did you)\b/i, "과거 질문 (~했어?)", "Yes, I did. / No, I didn't."],
  [/^(do you)\b/i, "현재 습관·확인 질문 (~해?)", "Yes, I do. / No, I don't."],
  [/^(does (?:he|she|it))\b/i, "3인칭 현재 질문", "Yes, it does. / No, it doesn't."],
  [/^(can i|could i)\b/i, "허락·주문 요청 (~해도 될까요?)", "Sure, go ahead. / Of course!"],
  [/^(can you|could you|would you)\b/i, "상대에게 부탁 (~해 줄래요?)", "Sure, I can. / No problem!"],
  [/^(what time)\b/i, "시각 질문 (몇 시?)", "At [시각] / Around [시각]."],
  [/^(how long)\b/i, "소요 시간 질문 (얼마나 걸려요?)", "It takes about [시간]."],
  [/^(how much)\b/i, "가격·양 질문 (얼마예요?)", "It's about [가격]."],
  [/^(how do i|how can i)\b/i, "방법·길 찾기 질문", "You can ... / Just ..."],
  [/^(how'?s it going|how are you|how was)\b/i, "안부·소감 질문", "Pretty good! / It was great."],
  [/^(where (?:is|are|can i))\b/i, "장소·위치 질문 (어디?)", "It's near ... / Over there."],
  [/^(are you|is it|is there)\b/i, "상태·존재 확인 질문", "Yes, I am. / Yes, it is."],
  [/^(have you)\b/i, "경험·완료 질문 (~해 봤어?)", "Yes, I have. / Not yet."],
  [/^(why)\b/i, "이유 질문 (왜?)", "Because ..."],
  [/^(when)\b/i, "언제 질문", "On [요일] / At [시각] / After ..."],
  [/^(what)\b/i, "무엇 질문", "I usually ... / It's ..."],
];

function enQuestionCue(qText) {
  const s = String(qText || "").trim();
  if (!s) return null;
  // 여러 문장이면 질문 문장(?가 있는 마지막 문장) 우선 탐색
  const qPart = s.split(/(?<=[.!?])\s+/).reverse().find((x) => x.includes("?")) || s;
  for (const [re, tip, pair] of EN_Q_CUES) {
    const m = qPart.match(re);
    if (m) return { head: m[1], rest: qPart.slice(m[0].length).trim(), tip, pair };
  }
  return null;
}

function enStarterChips(qText, modelText = "") {
  const chips = [];
  const add = (t) => { const s = String(t || "").trim(); if (s && !chips.includes(s)) chips.push(s); };
  if (modelText) {
    const ch = splitEnChunks(modelText);
    if (ch[0]) add(ch[0] + " ...");
  }
  const cue = enQuestionCue(qText);
  if (cue?.pair) {
    for (const part of cue.pair.split("/")) add(part.trim());
  }
  if (!chips.length) {
    add("I need to ...");
    add("I think ...");
    add("Actually, ...");
  }
  return chips.slice(0, 3);
}

// ---------- 영어 입문·기초 2단계 내장: 선택 장애 없는 '1분 귀 뚫기 워밍업' (오늘 수업 표현·단어 자동 출제) ----------
function enPrepEarWarmup(exprs, words) {
  const pool = [
    ...(exprs || []).map((e) => ({ w: e.ja, r: e.reading || "", m: e.meaning_ko || "", emoji: e.emoji || "✨" })),
    ...(words || []).map((w) => ({ w: w.ja, r: w.reading || "", m: w.meaning_ko || "", emoji: w.emoji || "🏷" })),
  ].filter((x) => x.w && x.m);
  if (pool.length < 4) return null;
  const picks = shuffleItems(pool).slice(0, Math.min(5, pool.length));
  let idx = 0;
  let open = false;
  const host = el("div", { class: "card en-boost-card" });

  function draw() {
    if (!open) {
      host.replaceChildren(
        el("div", { class: "ebc-top" },
          el("span", { class: "ebc-title" }, "👂 1분 귀 뚫기 워밍업 (오늘 표현·단어)"),
          el("span", { class: "vt-stat-pill ok" }, `${picks.length}문항`)),
        el("div", { class: "ebc-desc", style: "margin-bottom:8px" }, "말하기 전에 0.8배속 원어민 연음을 듣고 4지선다로 가볍게 귀부터 뚫어 보세요."),
        el("button", { type: "button", class: "primary", style: "margin:0", onclick: () => { open = true; idx = 0; draw(); } }, "⚡ 오늘 표현 귀 뚫기 시작"));
      return;
    }
    if (idx >= picks.length) {
      passFx({ vol: 0.12 });
      host.replaceChildren(
        el("div", { class: "en-bst-stage" },
          el("div", { style: "font-size:28px" }, "🎉"),
          el("div", { class: "ebc-title" }, `오늘 ${picks.length}개 표현 귀 뚫기 완료!`),
          el("div", { class: "note" }, "이제 문형 수업에서 이 말들을 문장에 넣어 말해 봐요."),
          el("button", { type: "button", class: "secondary", style: "width:100%", onclick: () => { idx = 0; draw(); } }, "↺ 한 번 더 듣기")));
      return;
    }
    const it = picks[idx];
    const wrongs = shuffleItems(pool.filter((x) => x.w !== it.w)).slice(0, 3).map((x) => x.m);
    const opts = shuffleItems([it.m, ...wrongs]);
    const msg = el("div", { class: "en-ord-msg" }, `(${idx + 1}/${picks.length}) 소리를 듣고 알맞은 뜻을 골라 보세요`);
    const btns = opts.map((m) => el("button", {
      type: "button",
      class: "en-bst-choice",
      onclick: (e) => {
        if (m === it.m) {
          e.currentTarget.classList.add("ok");
          passFx({ vol: 0.08 });
          msg.textContent = `⭕ 정답! ${it.w} = ${it.m}`;
          btns.forEach((b) => (b.disabled = true));
          setTimeout(() => { idx++; draw(); }, 650);
        } else {
          e.currentTarget.classList.add("bad");
          msg.textContent = `힌트: ${it.emoji}${it.r ? ` [${it.r}]` : ""} 다시 들어 보세요!`;
          speak(it.w, { slow: true });
        }
      },
    }, m));
    host.replaceChildren(
      el("div", { class: "en-bst-stage" },
        el("div", { class: "en-bst-word", lang: "en", style: "font-size:21px" }, `${it.emoji} ${it.w}`),
        it.r ? el("div", { class: "en-sound-tip" }, `👂 연음·소리: ${it.r}`) : null,
        el("div", { class: "row-btns", style: "width:auto" },
          el("button", { type: "button", class: "tool", onclick: () => speak(it.w, { slow: true }) }, "🐢 천천히"),
          el("button", { type: "button", class: "tool", onclick: () => speak(it.w) }, "🔊 원속도")),
        msg,
        el("div", { class: "en-bst-choices" }, btns)));
    setTimeout(() => speak(it.w, { slow: true }), 150);
  }

  draw();
  return host;
}

// ---------- 🗣️ 패턴 연습 (영어 입문·기초반): 조각으로 문장 만들기 → 가리고 말하기 ----------
function findMatchedWord(sent, words) {
  const s = String(sent || "");
  if (!s) return null;
  for (const w of (words || [])) {
    const k = String(w?.ja || "").trim();
    if (!k) continue;
    if (s.includes(k)) return w;
    // 일본어 동사/형용사 활용 시 어간(앞 2글자 이상) 매칭
    if (LANG === "ja" && k.length >= 2 && /[\u4e00-\u9fff]/.test(k[0]) && s.includes(k.slice(0, k.length - 1))) return w;
  }
  return null;
}

// 패턴 연습(영어 입문·기초반에만 있음). 12/2 정리: 고르는 단추 없이 한 가지 흐름. 문장마다 ① 조각을 영어 순서대로 눌러 문장 만들기 → ② 가리고 말하기.
// 예전의 세 방식(어순 조립 · 꼬리 잇기 · 통문장)을 고르게 하던 단추는 없앰. 꼬리 잇기는 문형 수업의 「길게 말하기」와 같은 일이었고,
// 통문장은 보고 읽기라 집중 스피킹보다 얻는 것이 적었음. 문장 수도 12개쯤에서 6개로 줄임(집중 스피킹이 뒤에서 스무 번을 더 시킴).
// 화면 틀은 문형 수업과 같음: 머리(문형) · 할 일 한 줄 · 카드 · 이전/건너뛰기
function patternDeck() {
  const p = CR.pkg.pattern || {};
  const pkgWords = CR.pkg.words || [];
  const seen = new Set();
  const uniq = (arr) => arr.filter((x) => {
    const k = String(x?.ja || "").trim();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const A = uniq((p.examples || []).map((x) => ({ ja: x.ja, ko: x.ko, reading: x.reading || "" })));
  const B = uniq((CR.pkg.expressions || []).filter((e) => e?.example_ja).map((e) => ({ ja: e.example_ja, ko: e.example_ko || e.meaning_ko, reading: "" })));
  const usedW = new Set();
  const C = uniq((CR.pkg.drills || []).filter((d) => {
    const mw = findMatchedWord(d.ja, pkgWords);
    if (!mw || usedW.has(mw.ja)) return false;
    usedW.add(mw.ja);
    return true;
  }).map((d) => ({ ja: d.ja, ko: d.ko, reading: d.reading || "" })));
  // 여섯 문장: 대표 예문 3 · 표현 예문 2 · 오늘 단어가 든 문장 1. 모자라면 남은 것으로 채움
  const deck = [...A.slice(0, 3), ...B.slice(0, 2), ...C.slice(0, 1)];
  for (const x of [...A.slice(3), ...B.slice(2), ...C.slice(1)]) {
    if (deck.length >= 6) break;
    deck.push(x);
  }
  return deck.slice(0, 6);
}
function stepPattern(body) {
  clearTimeout(CR_LES_TIMER);
  const deck = patternDeck();
  if (!deck.length) {
    body.className = "";
    put(body,
      el("div", { class: "card" }, "오늘은 연습할 예문이 없어요. 바로 집중 스피킹으로 넘어갈게요."),
      el("button", { class: "primary", onclick: nextStep }, "다음: ⚡ 집중 스피킹 ▶"));
    return;
  }
  const p = CR.pkg.pattern || { form: "", meaning_ko: "" };
  const L = CR.pkg.lecture?.lesson;
  // 화면 차례: 문장마다 만들기 → 말하기. 조각으로 나눌 수 없는 짧은 문장은 말하기만
  const screens = [];
  deck.forEach((d, k) => {
    const parts = enPartsOf(d.ja);
    const chunks = parts ? parts.map((x) => x.en) : splitEnChunks(d.ja);
    const canBuild = chunks.length >= 2;
    if (canBuild) screens.push({ kind: "build", k, d, parts, chunks });
    screens.push({ kind: "say", k, d, built: canBuild });
  });
  const i = Math.max(0, Math.min(screens.length - 1, CR.i || 0));
  const sc = screens[i];
  const cur = sc.d;
  CR.patDone ||= {};
  const onHere = () => CR && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "pattern" && (CR.i || 0) === i;
  const go = (n) => {
    clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio();
    if (rec) { try { rec.abort(); } catch {} }
    if (n >= screens.length) return nextStep();
    CR.i = Math.max(0, n); CR.patRetry = false; saveCR(); renderCourse();
  };
  const retry = sc.kind === "say" && !!CR.patRetry;
  const cnt = `${sc.k + 1}/${deck.length}`;
  const headEl = () => el("div", { class: "les-head" },
    el("div", { class: "les-formula" }, el("b", {}, L?.formula || p.form), el("span", {}, L?.formula_ko || p.meaning_ko || "")),
    el("div", { class: "les-dots" }, deck.map((_, k) => el("i", { class: k === sc.k ? "now" : CR.patDone[k] ? "ok" : "" }))));
  const guide = el("div", { class: "les-guide" },
    el("span", { class: "les-tag" }, sc.kind === "build" ? `문장 만들기 ${cnt}` : `말하기 ${cnt}`),
    el("p", {}, sc.kind === "build" ? "아래 조각을 영어 순서대로 눌러 문장을 만들어 보세요."
      : retry ? "문장을 보면서 다시 말해 보세요."
      : sc.built ? "방금 만든 문장이에요. 🎤를 누르면 가려지니 떠올려서 말해 보세요."
      : "잘 듣고 🎤를 누르세요. 문장이 가려지면 떠올려서 말해 보세요."));
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", disabled: i === 0, onclick: () => go(i - 1) }, "‹ 이전"),
    el("button", { type: "button", onclick: () => go(i + 1) }, "건너뛰기 ›"));
  body.className = "step-fill-body les-fill";

  if (sc.kind === "build") {
    const { chunks, parts } = sc;
    // 자리 이름표 = 그 자리에 올 조각의 한국어 뜻(나는 / 집에 있어요 / 지금). 뜻을 모르면 번호만
    const hasKo = !!parts?.every((x) => x.ko);
    const slotKo = (si) => (hasKo ? parts[si].ko : `${si + 1}`);
    const same = (x, y) => String(x).toLowerCase() === String(y).toLowerCase();
    let picked = 0;
    const used = new Set();
    const order = shuffleItems(chunks.map((_, k) => k));
    if (order.every((v, k) => v === k)) [order[0], order[1]] = [order[1], order[0]];
    const tray = el("div", { class: "en-ord-tray" });
    const bank = el("div", { class: "en-ord-bank" });
    const msg = el("div", { class: "en-ord-msg" }, "");
    const nextB = el("button", { type: "button", class: "primary", disabled: true, onclick: () => go(i + 1) }, "말해 보기 ▶");
    const draw = () => {
      tray.replaceChildren(...chunks.map((c, si) => el("span", {
        class: `en-ord-slot r${si % 4}` + (si < picked ? " filled" : si === picked ? " next" : ""),
        lang: si < picked ? "en" : "ko",
      }, si < picked ? c : slotKo(si))));
      bank.replaceChildren(...order.map((ci) => {
        const b = el("button", { type: "button", class: "en-ord-chip" + (used.has(ci) ? " used" : ""), disabled: used.has(ci), lang: "en" }, chunks[ci]);
        b.onclick = () => {
          if (picked >= chunks.length) return;
          if (same(chunks[ci], chunks[picked])) {
            used.add(ci);
            picked++;
            if (picked === chunks.length) {
              // 다 맞추면 곧바로 말하기 화면으로(거기서 문장을 통째로 들려줌)
              passFx({ vol: 0.08 });
              msg.textContent = "맞았어요!";
              nextB.disabled = false;
              CR_LES_TIMER = setTimeout(() => { if (onHere()) go(i + 1); }, 900);
            } else {
              speak(chunks[ci], { slow: true });
              msg.textContent = "";
            }
            draw();
          } else {
            b.classList.add("shake");
            msg.textContent = hasKo ? `지금은 「${slotKo(picked)}」 자리예요.` : `지금은 ${picked + 1}번째 자리예요.`;
            setTimeout(() => b.classList.remove("shake"), 380);
          }
        };
        return b;
      }));
    };
    draw();
    put(body, headEl(), guide,
      el("div", { class: "card les-quiz pat-build" },
        el("div", { class: "les-quiz-scroll" },
          el("div", { class: "pat-build-body" },
            el("div", { class: "pat-build-ko" }, cur.ko),
            tray, msg, bank)),
        nextB),
      nav);
    return;
  }

  // 말하기: 문형 수업의 말하기 화면과 같은 카드. 문장을 보고 듣다가 🎤를 누르면 가려짐. 틀려서 다시 말할 때만 보면서 말함
  const last = i + 1 >= screens.length;
  const micCard = speakDrillCard({
    target: cur.ja,
    ko: cur.ko,
    koOrder: enOrdOf(cur.ja),
    coverOnSpeak: !retry,
    maskMode: "open",
    limit: 0,
    cleanStage: true,
    autoPlayAudio: !retry,
    autoMic: retry,
    passCheck: (t) => judgeSpeech(cur.ja, t, "", 72).ok,
    onDone: (said) => {
      const ok = judgeSpeech(cur.ja, said, "", 72).ok;
      const sent = el("div");
      mountKaraoke(sent, cur.ja, { maskMode: "open" }).revealAll(ok);
      if (ok) {
        addSpokenCount(1);
        if (!CR.patDone[sc.k]) { CR.patDone[sc.k] = true; addScore(5); }
        passFx();
        if (!last) CR_LES_TIMER = setTimeout(() => { if (onHere()) go(i + 1); }, 1200);
      } else {
        speak(cur.ja);
      }
      put(body, headEl(), guide,
        speakResultCard({
          ok,
          label: ok ? "✓ 좋아요!" : said ? "다시 확인" : "정답",
          target: cur.ja,
          main: ok || !said ? sent : pronDiff(cur.ja, said, "").node,
          notes: cur.ko ? el("div", { class: "spkc-res-ko" }, cur.ko) : null,
          heard: ok ? (last ? "여기까지예요. ▶를 누르면 집중 스피킹으로 넘어가요." : "") : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
          onNext: () => go(i + 1),
          onRetry: () => { clearTimeout(CR_LES_TIMER); stopSpeak(); CR.patRetry = true; renderCourse(); },
          misLink: !ok && said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => go(i + 1) }, "맞게 말했는데 잘못 들었어요") : null,
          onTouch: () => clearTimeout(CR_LES_TIMER),
          nextTitle: last ? "집중 스피킹으로" : "다음",
        }),
        nav);
    },
  });
  put(body, headEl(), guide, micCard, nav);
  fitPromptZone(micCard);
}

// 일반 회차는 방금 배운 문형+표현+단어를 50문장까지 바로 쏟아내는 코스 내장 폭격 드릴, 주간 시험은 AI 엄격 채점
function stepDrills(body, key) {
  if (key !== "test") return stepCourseBlitz(body);
  const list = CR.pkg.drills;
  if (CR.graded) return showGraded(body, list.map((d) => ({ kind: "ko2ja", prompt: d.ko, expected: d.ja, reading: d.reading || "" })), true);
  if (CR.i < list.length) {
    const d = list[CR.i];
    put(body, el("div", { class: "h" }, `주간 시험 ${CR.i + 1} / ${list.length} · 5초 안에 말하면 +3`),
      answerCard({ prompt: d.ko, limit: 5, big: true, expect: d.ja, expectReading: d.reading || "", onDone: (said, sec, audioUrl) => {
        CR.answers[CR.i] = { said, sec };
        CR.i++; saveCR();
        const sp = el("button", { class: "tool" }, "🔊 모범 듣기"); sp.onclick = () => speak(d.ja, { btn: sp });
        // 바로 판정(모범과 같은지). 뜻이 통하는 다른 표현은 끝에 AI 채점이 따로 인정해 줌
        const jg = judgeSpeech(d.ja, said, d.reading || "");
        const diff = said ? pronDiff(d.ja, said, d.reading || "") : null;
        if (jg.ok) passFx();
        put(body, el("div", { class: "card ans" },
          el("div", { class: "verdict " + (jg.ok ? "v-ok" : jg.pct >= 55 ? "v-mid" : "v-bad") }, jg.ok ? `⭕ 정답 · 일치 ${jg.pct}%` : said ? `❌ 모범과 달라요 · 일치 ${jg.pct}%` : "❌ 무응답"),
          jg.why ? el("div", { class: "note", style: "text-align:center;color:#b91c1c;font-weight:700" }, jg.why) : null,
          !jg.ok && said ? el("div", { class: "note", style: "text-align:center" }, "뜻이 통하는 다른 표현이면 끝의 채점에서 △나 ⭕로 인정돼요") : null,
          el("div", { class: "note" }, "모범 답"), el("div", { class: "model", lang: LANG }, d.ja),
          diff ? diff.node : null,
          el("div", { class: "note", lang: LANG }, "내 답: " + (said || "(무응답)")),
          el("div", { class: "model-tools", style: "justify-content:center" }, sp),
          pronSelfCheckBar(d.ja, audioUrl),
          el("button", { class: "primary", onclick: () => { stopSpeak(); stopMyAudio(); renderCourse(); } }, CR.i < list.length ? "다음 문제" : "채점하기")));
        speak(d.ja);
      } }));
    return;
  }
  gradeNow(body, list.map((d, i) => ({ kind: "ko2ja", prompt: d.ko, expected: d.ja, said: CR.answers[i]?.said || "" })));
}

// ---------- 코스 내장 집중 스피킹: 같은 핵심 문장을 [1단계 보고 → 2단계 빈칸 → 3단계 ⚡ 백지 통역] 3회전 나선형(Spiral) 반복 ----------
function makeSpiralBlock(sentences, setNo = 1) {
  const clean = (sentences || []).filter((x) => x && x.ko && x.ja);
  if (!clean.length) return [];
  const rot = (arr, k) => arr.map((_, i) => arr[(i + k) % arr.length]);
  const r1 = clean.map((s) => ({ ...s, stage: "open", setNo }));
  const r2 = rot(clean, Math.min(2, clean.length - 1)).map((s) => ({ ...s, stage: "cloze", setNo }));
  const r3 = rot(clean, Math.min(4, clean.length - 1)).map((s) => ({ ...s, stage: "blind", setNo }));
  return [...r1, ...r2, ...r3];
}

function seedCourseBlitzSpiral(pkg, target) {
  const seen = new Set();
  const drillPool = [];
  const exprPool = [];
  const pushTo = (arr, ja, ko, reading = "", tag = "핵심 패턴") => {
    const j = String(ja || "").trim();
    const k = String(ko || "").trim();
    if (!j || !k || seen.has(j)) return;
    seen.add(j);
    arr.push({ ja: j, ko: k, reading: reading || "", tag });
  };
  const pkgWords = pkg.words || [];
  for (const d of (pkg.drills || [])) {
    const mw = findMatchedWord(d.ja, pkgWords);
    pushTo(drillPool, d.ja, d.ko, d.reading || "", mw ? `🏷 ${mw.ja}` : "핵심 패턴");
  }
  for (const e of (pkg.expressions || [])) {
    if (e?.example_ja) pushTo(exprPool, e.example_ja, e.example_ko || e.meaning_ko, "", `✨ ${e.ja}`);
  }
  for (const x of (pkg.pattern?.examples || [])) {
    pushTo(exprPool, x.ja, x.ko, x.reading || "", "대표 예문");
  }

  // 필수 단어 문장(drillPool)과 핵심 표현·예문(exprPool)을 2:1로 교차 배치해 세트 1부터 어휘 다양성 극대화
  const uniq = [];
  let di = 0, ei = 0;
  while (di < drillPool.length || ei < exprPool.length) {
    if (di < drillPool.length) uniq.push(drillPool[di++]);
    if (di < drillPool.length) uniq.push(drillPool[di++]);
    if (ei < exprPool.length) uniq.push(exprPool[ei++]);
  }

  // 15→5문장×3, 18→6문장×3, 30→5문장×3×2세트, 45→5문장×3×3세트
  // 1세트(오늘 필수 단어·표현)는 즉시 0초 시작, 2세트 이상 확장 시 단어장 연동(mid) · 신규 급수 어휘 대확장(late) 자동 투입!
  const chunkSize = target === 18 ? 6 : 5;
  const maxLocalSets = target >= 30 ? 1 : 2;
  const items = [];
  let setNo = 1;
  for (let i = 0; i < uniq.length && setNo <= maxLocalSets; i += chunkSize) {
    const chunk = uniq.slice(i, i + chunkSize);
    if (chunk.length >= 3 || !items.length) {
      items.push(...makeSpiralBlock(chunk, setNo++));
    }
  }
  return { items, seenList: [...seen], nextSetNo: setNo, chunkSize };
}

async function prefetchCourseBlitz(force = false) {
  const B = CR?.blitz;
  if (!B || CR_BLITZ_NET.fetching || B.done || B.mode !== "main") return;
  const remain = B.target - B.items.length;
  if (remain <= 0) return;
  if (!force && B.items.length - B.i > 12) return;
  CR_BLITZ_NET.fetching = true;
  CR_BLITZ_NET.err = "";
  const runDay = CR.day;
  // 새 문장 5개씩 받아 3단계 나선 세트로 추가: 2세트=mid(단어장 연동), 3세트+=late(급수별 신규 어휘 대확장)
  const batchUnique = 5;
  const stage = B.items.length < 28 ? "mid" : "late";
  try {
    const r = await api("/api/drill/blitz", {
      method: "POST",
      body: JSON.stringify({
        source: "course",
        pattern: CR.pkg.pattern?.form || "",
        pattern_ko: CR.pkg.pattern?.meaning_ko || "",
        theme_ko: CR.pkg.theme_ko || "",
        expressions: (CR.pkg.expressions || []).map((e) => ({ ja: e.ja, meaning_ko: e.meaning_ko })),
        words: (CR.pkg.words || []).map((w) => ({ ja: w.ja, meaning_ko: w.meaning_ko })),
        stage,
        count: batchUnique,
        exclude: [...new Set(B.items.map((x) => x.ja))],
      }),
    });
    if (!CR || CR.day !== runDay || !CR.blitz) return;
    const exist = new Set(CR.blitz.items.map((x) => x.ja));
    const added = (r.items || []).filter((x) => x && x.ko && x.ja && !exist.has(x.ja));
    if (added.length) {
      const sz = CR.blitz.chunkSize || 5;
      for (let i = 0; i < added.length; i += sz) {
        const setNo = (CR.blitz.nextSetNo || 2);
        CR.blitz.nextSetNo = setNo + 1;
        CR.blitz.items.push(...makeSpiralBlock(added.slice(i, i + sz), setNo));
      }
      saveCR();
    } else {
      CR_BLITZ_NET.err = "문장을 더 가져오지 못했어요.";
    }
  } catch (e) {
    CR_BLITZ_NET.err = e.message || "불러오기 오류";
  } finally {
    CR_BLITZ_NET.fetching = false;
    if (CR_BLITZ_NET.waiting) {
      CR_BLITZ_NET.waiting = false;
      if (currentView === "course") renderCourse();
    }
  }
}

// 영어: 바꿔 가며 말하기 사슬(앞 문장에서 한 군데만 바꿔 이어 말함). 회차마다 한 번 만들어 둠(/api/course/chains)
let CR_CHAIN_NET = { fetching: false, err: "", day: 0 };
function fetchEnChains(force = false) {
  if (!CR?.pkg || CR.pkg.test || CR_CHAIN_NET.fetching) return;
  if (!force && CR.pkg.chains?.chains?.length) return;
  const runDay = CR.day;
  CR_CHAIN_NET = { fetching: true, err: "", day: runDay };
  api("/api/course/chains", { method: "POST", body: JSON.stringify({ n: runDay, force }) })
    .then((r) => { if (CR && CR.day === runDay && r.chains?.chains?.length) { CR.pkg.chains = r.chains; saveCR(); } else if (CR && CR.day === runDay) CR_CHAIN_NET.err = "연습 문장을 만들지 못했어요."; })
    .catch((e) => { CR_CHAIN_NET.err = e?.message || "연습 문장을 불러오지 못했어요."; })
    .finally(() => {
      CR_CHAIN_NET.fetching = false;
      if (CR && CR.day === runDay && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "drills") renderCourse();
    });
}
function chainItems(chains) {
  const items = [];
  chains.forEach((ch, ci) => ch.steps.forEach((x, si) => items.push({
    ja: x.en, ko: x.ko, reading: jaRd(x.reading), tag: ch.scene_ko || "", ord: x.ord || "",
    stage: si === 0 ? "open" : "blind", // 바탕 문장은 보고(가리고) 말하고, 그다음부터는 앞 문장만 보고 바꿔 말함
    chain: ci + 1, chainN: chains.length, stepNo: si + 1, stepN: ch.steps.length,
    prev: si > 0 ? ch.steps[si - 1].en : "", change: x.change_ko || "", kind: x.kind || "",
  })));
  return items;
}
function stepCourseBlitz(body) {
  const p = CR.pkg;
  // 영어: 아직 시작 전이면 사슬로 채움. 사슬이 없으면 받아 오고, 못 받으면 예전 방식(같은 문장 세 번)으로
  const fresh = !CR.blitz || (CR.blitz.i === 0 && !(CR.blitz.scored || []).length && !CR.blitz.chainMode && CR.blitz.mode !== "retry");
  if (!p.test && fresh && !CR.blitzOld) {
    if (p.chains?.chains?.length) {
      const items = chainItems(p.chains.chains);
      CR.blitz = { spiral: true, chainMode: true, target: items.length, chunkSize: 5, nextSetNo: 2, items, i: 0, passed: 0, streak: 0, bestStreak: 0, wrong: [], missedMap: {}, scored: [], mode: "main", done: false, reported: false, started: Date.now() };
      saveCR();
    } else {
      body.className = "";
      if (CR_CHAIN_NET.err) {
        put(body, el("div", { class: "card" },
          el("div", { class: "big" }, "연습 문장을 못 불러왔어요"),
          el("p", { class: "note", style: "margin-top:6px" }, CR_CHAIN_NET.err),
          el("div", { class: "row-btns", style: "margin-top:14px" },
            el("button", { class: "primary", style: "margin-top:0", onclick: () => { fetchEnChains(false); renderCourse(); } }, "다시 불러오기"),
            el("button", { class: "secondary", onclick: () => { CR.blitzOld = true; saveCR(); renderCourse(); } }, "예전 방식으로 하기"))));
        return;
      }
      put(body, el("div", { class: "card" }, thinkingEl("한 군데씩 바꿔 가며 말할 문장을 준비하는 중 (처음 한 번 · 10초쯤)")));
      fetchEnChains(false);
      return;
    }
  }
  if (!CR.blitz || (!CR.blitz.spiral && CR.blitz.i === 0)) {
    const defTarget = Number(getPref("courseBlitzCount", "18")) || 18;
    const target = [15, 18, 30, 45].includes(defTarget) ? defTarget : 18;
    const seeded = seedCourseBlitzSpiral(p, target);
    CR.blitz = {
      spiral: true,
      target,
      chunkSize: seeded.chunkSize,
      nextSetNo: seeded.nextSetNo,
      items: seeded.items,
      i: 0,
      passed: 0,
      streak: 0,
      bestStreak: 0,
      wrong: [],
      missedMap: {},
      scored: [],
      mode: "main",
      done: false,
      reported: false,
      started: Date.now(),
    };
    saveCR();
  }
  const B = CR.blitz;
  const total = B.mode === "retry" ? B.items.length : B.target;
  const nextLabel = CR?.pkg?.toeic?.length ? "다음: 📝 토익 ▶" : "다음: 🎥 원어민 Q&A ▶";

  // 완료 화면
  if (B.i >= total || B.done) {
    B.done = true;
    const doneTotal = B.mode === "retry" ? B.items.length : Math.max(1, B.scored.length || total);
    const elapsed = fmtTime((Date.now() - (B.started || Date.now())) / 1000);
    const acc = Math.round((B.passed / doneTotal) * 100);
    const wrongUnique = [...new Set(B.wrong)];
    const wrongItems = wrongUnique.map((idx) => B.items[idx]).filter(Boolean);
    const xpLine = el("div", { class: "sub" }, `${doneTotal}문장 완료 · 소요 ${elapsed} · 최장 ${B.bestStreak}연속`);
    if (B.mode === "main" && !B.reported) {
      B.reported = true;
      saveCR();
      const missed = wrongItems.map((it, idx) => ({ ja: it.ja, reading: it.reading || "", ko: it.ko, said: B.missedMap?.[wrongUnique[idx]] || "" }));
      api("/api/drill/blitz-done", { method: "POST", body: JSON.stringify({ passed: B.passed, total: doneTotal, missed, day: CR.day }) })
        .then((r) => {
          S.xp = r.xp; S.todayXp = r.todayXp; if (r.weak) S.weak = r.weak; renderTop();
          xpLine.textContent = `${doneTotal}문장 완료 · +${r.earned} XP · 소요 ${elapsed} · 최장 ${B.bestStreak}연속`;
          toast(`⚡ 집중 스피킹 완료! +${r.earned} XP`, "gold");
        }).catch(() => {});
    }
    put(body,
      el("div", { class: "card" },
        el("div", { class: "report-top" },
          el("div", { class: `stamp txt ${acc >= 85 ? "g-S" : acc >= 65 ? "g-A" : "g-B"}` }, `${B.passed}/${doneTotal}`),
          el("div", {}, el("div", { class: "big" }, B.mode === "retry" ? "🔁 헷갈린 문장 재도전 완료" : `⚡ 집중 스피킹 정답률 ${acc}%`), xpLine)),
        spokenStatsEl(),
        wrongItems.length ? el("div", { class: "note tip", style: "margin-top:4px" }, "틀렸거나 힌트를 본 문장은 약점 노트에 자동으로 담았어요.") : null),
      wrongItems.length
        ? el("button", { class: "primary", style: "margin-bottom:8px", onclick: () => {
            CR.blitz = {
              target: wrongItems.length,
              items: wrongItems,
              i: 0,
              passed: 0,
              streak: 0,
              bestStreak: 0,
              wrong: [],
              missedMap: {},
              scored: [],
              mode: "retry",
              done: false,
              reported: true,
              started: Date.now(),
            };
            saveCR();
            renderCourse();
          } }, `🔁 헷갈린 ${wrongItems.length}문장만 바로 다시 말하기`)
        : el("div", { class: "note good", style: "margin-bottom:10px" }, "전 문장을 돌파했어요! 보고 말하기 → 빈칸 → 백지 통역까지 완벽하게 입에 붙었어요 👏"),
      wrongItems.length ? [
        el("div", { class: "h" }, `헷갈렸던 문장 (${wrongItems.length})`),
        el("div", { class: "hard" }, wrongItems.map((it) => {
          const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => speak(it.ja, { btn: sp });
          return el("div", { class: "hard-item" }, el("b", { lang: LANG }, it.ja), el("span", { class: "mn" }, it.ko), sp, starBtn({ text: it.ja, reading: it.reading || "", meaning_ko: it.ko, kind: "sentence" }));
        })),
      ] : null,
      el("button", { class: wrongItems.length ? "secondary" : "primary", style: "width:100%;margin-top:10px", onclick: nextStep }, nextLabel));
    return;
  }

  // 배치 로딩 대기 중
  if (B.i >= B.items.length) {
    CR_BLITZ_NET.waiting = true;
    put(body,
      el("div", { class: "h" }, `⚡ 집중 스피킹 (${B.i + 1} / ${total})`),
      CR_BLITZ_NET.err
        ? [el("div", { class: "err-msg" }, CR_BLITZ_NET.err), el("button", { class: "primary", onclick: () => { CR_BLITZ_NET.waiting = true; prefetchCourseBlitz(true); renderCourse(); } }, "다시 불러오기")]
        : el("div", { class: "card" }, thinkingEl("오늘 문형·표현·단어를 조합한 다음 문장을 준비하는 중… (10~15초)")),
      B.i >= 8 ? el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { B.done = true; saveCR(); renderCourse(); } }, `여기까지(${B.i}문장) 마치고 결과 보기`) : null);
    if (!CR_BLITZ_NET.fetching && !CR_BLITZ_NET.err) prefetchCourseBlitz(true);
    return;
  }

  // 백그라운드 프리페치 (1번 문장 풀 때부터 다음 18문장을 미리 준비해 끊김 0초)
  prefetchCourseBlitz(false);

  const it = B.items[B.i];
  const pctBar = Math.round((B.i / total) * 100);
  // 3단계 나선형 자동 레벨업: 반드시 '보고 말하기'를 거친 같은 문장만 '빈칸 채우기' → '⚡ 백지 통역'으로 승격!
  const maskPref = getPref("blitzMaskMode", "auto");
  const ratio = B.i / Math.max(1, total);
  const autoStage = B.mode === "retry" ? "blind" : (it.stage || (ratio < 0.34 ? "open" : ratio < 0.67 ? "cloze" : "blind"));
  const resolvedMask = B.chainMode && B.mode === "main" ? (it.stage || "blind") : maskPref !== "auto" ? maskPref : autoStage;
  const setTag = it.setNo ? `세트 ${it.setNo}` : (it.tag || "");
  const tagPill = it.tag && /^(단어장|확장|🏷|✨)/.test(it.tag) ? ` · ${it.tag}` : "";
  const inChain = !!B.chainMode && B.mode === "main" && !!it.chain;
  const stageLabel = inChain
    ? `${it.tag ? it.tag + " · " : ""}${it.stepNo}/${it.stepN} · ${it.stepNo === 1 ? "바탕 문장" : "바꿔 말하기"}`
    : ({
        open: "1단계 · 보고, 가리고 말하기",
        cloze: "2단계 · 빈칸 채우기",
        blind: "3단계 · ⚡ 백지 통역",
      }[resolvedMask]) + tagPill;
  const patKeys = extractPatternKeys(p.pattern?.form || "", [
    ...(p.expressions || []).map((e) => e.ja),
    ...(p.words || []).map((w) => w.ja),
  ]);

  const cycleTarget = () => {
    const opts = [15, 18, 30, 45];
    const nextN = opts[(opts.indexOf(B.target) + 1) % opts.length];
    if (nextN < B.i + 1) { toast(`이미 ${B.i + 1}번째 문장 진행 중이에요`); return; }
    B.target = nextN;
    setPref("courseBlitzCount", nextN);
    saveCR();
    prefetchCourseBlitz(false);
    toast(nextN >= 30 ? `목표 ${nextN}턴 (2세트부터 단어장·신규 확장 어휘 자동 투입!)` : `목표 ${nextN}턴 (${Math.round(nextN / 3)}문장 × 3단계)`);
    renderCourse();
  };

  // 초슬림 1줄 진행 메타 + 4등분 모드 세그먼트 (중복 진행 바·잘린 문형 텍스트 제거로 1화면 확보!)
  const head = el("div", { class: "blitz-head clean" },
    el("div", { class: "blitz-top" },
      el("div", { class: "blitz-meta" },
        el("b", {}, `⚡ ${B.i + 1} / ${total}`),
        el("span", { class: "blitz-sub-cnt" }, `통과 ${B.passed}${B.wrong.length ? ` · 약점 ${new Set(B.wrong).size}` : ""}`),
        B.streak >= 2 ? el("span", { class: "combo" }, `🔥 ${B.streak}`) : null),
      el("div", { class: "blitz-right" },
        B.mode === "main" && B.i >= 8 ? el("button", { type: "button", class: "blitz-cnt-pill", onclick: () => { if (confirm(`${B.i}문장까지 한 결과로 집중 스피킹을 마칠까요?`)) { B.done = true; saveCR(); renderCourse(); } } }, "결과 보기") : null,
        B.mode === "main" && !B.chainMode ? el("button", { type: "button", class: "blitz-cnt-pill", title: "목표 턴 수 변경 (15/18/30/45)", onclick: cycleTarget }, `${B.target}턴 ▾`) : null,
        inChain ? el("span", { class: "blitz-sub-cnt" }, `사슬 ${it.chain}/${it.chainN}`) : null)));

  const modeBar = B.chainMode ? null : el("div", { class: "spk-mode-bar clean", title: "스피킹 가림 방식" }, [
    ["auto", "✨ 자동"],
    ["open", "🗣 보고"],
    ["cloze", "🧩 빈칸"],
    ["blind", "⚡ 백지"],
  ].map(([k, t]) => el("button", { type: "button", class: maskPref === k ? "on" : "", onclick: () => {
    setPref("blitzMaskMode", k);
    renderCourse();
  } }, t)));

  const bottomNav = el("div", { class: "row-btns step-bottom-bar" },
    el("button", { class: "secondary", onclick: prevStep }, hasPatternStep() ? "← 패턴 연습" : "← 문형 수업"),
    el("button", { class: "primary", style: "margin-top:0", onclick: nextStep }, nextLabel.replace(/^다음:\s*/, "")));

  body.className = "step-fill-body";
  put(body, head, modeBar,
    speakDrillCard({
      target: it.ja,
      reading: it.reading || "",
      ko: it.ko,
      koOrder: enOrdOf(it.ja, it.ord),
      coverOnSpeak: true,
      stageLabel,
      maskMode: resolvedMask,
      keys: patKeys,
      limit: 5,
      cleanStage: true,
      canPrev: B.i > 0,
      onPrev: () => { B.i = Math.max(0, B.i - 1); saveCR(); renderCourse(); },
      onSkip: () => { B.i++; saveCR(); renderCourse(); },
      onPeekHint: () => {
        if (!B.wrong.includes(B.i)) {
          B.wrong.push(B.i);
          saveCR();
          toast("👀 힌트 확인! 끝난 뒤 헷갈린 문장에 모아 둘게요");
        }
      },
      onDone: (said, sec, audioUrl) => {
        const diff = pronDiff(it.ja, said, it.reading || "");
        const jg = judgeSpeech(it.ja, said, it.reading || "");
        const pct = jg.pct;
        const ok = jg.ok;
        if (ok) addSpokenCount(1);
        if (!B.scored.includes(B.i)) {
          B.scored.push(B.i);
          if (ok) {
            B.passed++; B.streak++; if (B.streak > B.bestStreak) B.bestStreak = B.streak;
            addScore(2 + (sec <= 5 ? 1 : 0));
          } else {
            B.streak = 0;
            if (!B.wrong.includes(B.i)) B.wrong.push(B.i);
            (B.missedMap ||= {})[B.i] = said || "";
          }
          saveCR();
        }
        const doneSent = el("div");
        if (ok) {
          const dk = mountKaraoke(doneSent, it.ja, { reading: it.reading || "", keys: patKeys, maskMode: "open" });
          dk.revealAll(true);
        }
        const sp = el("button", { class: "tool" }, "🔊 원어민"); sp.onclick = () => speak(it.ja, { btn: sp });
        const slow = el("button", { class: "tool" }, "🐢 천천히"); slow.onclick = () => speak(it.ja, { slow: true, btn: slow });
        const goNext = () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } B.i++; saveCR(); renderCourse(); };
        const nextBtn = el("button", { class: ok ? "primary" : "secondary", onclick: goNext }, B.i + 1 < total ? "다음 문장 ▶" : "결과 보기");
        const retryBtn = el("button", { class: "secondary", onclick: () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } renderCourse(); } }, "↺ 다시 말하기");

        // 틀렸을 때 카드 내부에서 바로 2회 입에 붙이는 즉시 교정 위젯 (기존 한↔일 단계의 교정 장점 흡수!)
        let fixBox = null;
        if (!ok) {
          let fixReps = 0;
          const fixBadge = el("div", { class: "bf-head" }, "❌ 틀린 부분 즉시 교정 (0 / 2회)");
          const fixHeard = el("div", { class: "bf-heard", lang: LANG }, "원어민 음성을 듣고 아래 초록 마이크로 2번 따라 말해 보세요!");
          const fixMic = el("button", { type: "button", class: "bf-mic" }, "🎙 따라 말하기 (0/2)");
          const startFixRec = () => {
            if (!SR) { toast("음성 인식이 안 되는 브라우저예요. '다시 말하기'로 입력해 주세요."); return; }
            if (rec) { rec.stop(); return; }
            stopSpeak();
            fixMic.classList.add("on");
            fixHeard.textContent = "듣고 있어요… 정확히 따라 말해 보세요";
            startRec({
              lang: SPEECH,
              expect: it.ja,
              expectReading: it.reading || "",
              onLive: (t) => { fixHeard.textContent = t || "듣고 있어요…"; if (t && rec && judgeSpeech(it.ja, t, it.reading || "", 72).ok) rec.stop(); },
              onFinal: (t) => {
                fixMic.classList.remove("on");
                if (!t.trim()) { fixHeard.textContent = "잘 못 들었어요. 다시 눌러 말해 보세요."; return; }
                const fj = judgeSpeech(it.ja, t, it.reading || "", 72);
                if (fj.ok) {
                  fixReps++;
                  addSpokenCount(1);
                  passFx({ vol: 0.14 });
                  fixBadge.textContent = fixReps >= 2 ? "✅ 즉시 교정 완료! (2 / 2회)" : `🟢 좋아요! 한 번 더 (${fixReps} / 2회)`;
                  fixMic.textContent = fixReps >= 2 ? "✅ 교정 완료 · 다음으로 이동 중…" : `🎙 한 번 더 말하기 (${fixReps}/2)`;
                  fixHeard.textContent = `인식: ${t}`;
                  if (fixReps >= 2) {
                    fixMic.disabled = true;
                    setTimeout(() => { if (CR?.blitz === B) goNext(); }, 700);
                  }
                } else {
                  fixHeard.textContent = `조금 달라요(${fj.pct}%): "${t}" — 한 번 더 정확히!`;
                  speak(it.ja);
                }
              },
            });
          };
          fixMic.onclick = startFixRec;
          fixBox = el("div", { class: "blitz-fix-box" }, fixBadge, fixHeard, fixMic);
        }

        // 결과도 말하기 카드와 같은 틀(화면을 채우는 같은 크기의 카드 · 아래 단추 줄 같은 자리 · 맨 아래 단계 이동 줄 그대로).
        // 내용이 많은 「즉시 교정」은 카드 안에서만 스크롤 → 카드가 커졌다 작아졌다 하지 않음
        body.className = "step-fill-body";
        put(body, head, modeBar,
          el("div", { class: "card spk-card spkc-card blitz-res" },
            el("div", { class: "spkc-star" }, starBtn({ text: it.ja, reading: it.reading || "", meaning_ko: it.ko, kind: "sentence" })),
            el("div", { class: "blitz-res-scroll" + (ok ? " is-ok" : "") },
            jg.why ? el("div", { class: "note", style: "text-align:center;color:#b91c1c;font-weight:700;margin-bottom:6px" }, jg.why) : null,
            ok ? el("div", { class: "spk-stage", style: "min-height:0;padding:0" }, doneSent) : diff.node,
            LANG === "ja" && it.reading ? el("div", { class: "spk-reading" }, it.reading) : null,
            el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, it.ko)),
            !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): " + (said || "(무응답)")) : null,
            fixBox, // 틀렸을 때 바로 할 일(따라 말하기 2번)을 스크롤 없이 보이는 자리에
            el("div", { class: "spk-compare" }, sp, slow),
            pronSelfCheckBar(it.ja, audioUrl),
            !ok && said ? altCard(it.ja, said, it.ko, (v) => {
              if (v !== "ok_alt" || !B.wrong.includes(B.i)) return;
              B.wrong = B.wrong.filter((x) => x !== B.i); B.passed++; B.streak++; if (B.streak > B.bestStreak) B.bestStreak = B.streak;
              if (B.missedMap) delete B.missedMap[B.i];
              addSpokenCount(1);
              addScore(1); saveCR(); passFx({ vol: 0.12 });
            }) : null,
            !ok && said ? (() => { const slot = el("div"); const cb = el("button", { class: "tool", onclick: () => { cb.remove(); slot.replaceChildren(pronTipCard(it.ja, said, it.reading || "") || ""); } }, "🗣 발음 코치"); return el("div", { style: "text-align:center;margin-top:6px" }, cb, slot); })() : null,
            ok ? (() => { const slot = el("div"); const cb = el("button", { class: "tool", onclick: () => { cb.remove(); slot.replaceChildren(altCard(it.ja, "", it.ko)); } }, "💬 비슷한 표현"); return el("div", { style: "text-align:center;margin-top:4px" }, cb, slot); })() : null),
            el("div", { class: "spkc-controls" },
              el("div", { class: "spkc-live-slot" },
                el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, `${ok ? "✓ 완벽" : "즉시 교정"} · ${pct}%${ok && sec <= 5 ? ` · ⚡${sec.toFixed(1)}초` : ""}`)),
              el("div", { class: "row-btns blitz-res-btns" }, retryBtn, nextBtn),
              el("div", { class: "spkc-sub-links" }, el("span", { class: "spkc-foot-link", style: "visibility:hidden" }, "·"))),
            el("div", { class: "vt-card-nav" },
              el("button", { type: "button", disabled: B.i <= 0, onclick: () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } B.i = Math.max(0, B.i - 1); saveCR(); renderCourse(); } }, "‹ 이전"),
              el("button", { type: "button", onclick: goNext }, "건너뛰기 ›"))),
          bottomNav);
        if (!ok) speak(it.ja); else passFx();
      },
    }),
    bottomNav);
  // 사슬의 2번째 문장부터: 카드 맨 위에 앞 문장과 「무엇을 바꿀지」를 보여 줌(영어 답은 가려져 있음)
  if (inChain && it.stepNo > 1) {
    body.querySelector(".spkc-card .spkc-prompt-zone")?.prepend(el("div", { class: "spkc-top-slot" },
      el("div", { class: "les-rungs" }, el("div", {}, "앞 문장: " + it.prev)),
      it.change ? el("div", { class: "chain-change" }, el("span", {}, "바꿀 것"), el("b", {}, it.change)) : null));
  }
}

async function gradeNow(body, items) {
  put(body, el("div", { class: "card" }, thinkingEl("엄격하게 채점하는 중")));
  try {
    const r = await api("/api/course/grade", { method: "POST", body: JSON.stringify({ items, day: CR.day }) });
    CR.graded = r.results;
    if (r.results.some((x) => x.verdict === "ok")) passFx();
    r.results.forEach((x, i) => addScore(x.verdict === "ok" ? 10 : x.verdict === "awkward" ? 5 : 0) || ((CR.answers[i]?.sec ?? 99) <= 5 && x.verdict !== "wrong" ? addScore(3) : 0));
    saveCR();
    renderCourse();
  } catch (e) { put(body, el("div", { class: "err-msg" }, e.message), el("button", { class: "primary", onclick: () => gradeNow(body, items) }, "다시 채점")); }
}

function showGraded(body, items, isTest) {
  const g = CR.graded;
  if (CR.redo && CR.redo.i < CR.redo.q.length) return redoCard(body, items);
  const pts = g.reduce((n, x) => n + (x.verdict === "ok" ? 1 : x.verdict === "awkward" ? 0.5 : 0), 0);
  const pct = Math.round((pts / g.length) * 100);
  const pass = pct >= 70;
  const V = { ok: ["⭕", "v-ok"], awkward: ["△", "v-mid"], wrong: ["❌", "v-bad"] };
  const wrongIdx = items.map((it, i) => (g[i]?.verdict !== "ok" && it.kind !== "ja2ko" ? i : -1)).filter((i) => i >= 0);
  const redone = CR.redo?.done || {};
  const left = wrongIdx.filter((i) => !redone[i]);
  put(body,
    el("div", { class: "card" }, el("div", { class: "report-top" }, el("div", { class: `stamp txt ${pct >= 90 ? "g-S" : pct >= 70 ? "g-A" : "g-C"}` }, `${pct}`),
      el("div", {}, el("div", { class: "big" }, `${pct}점`), el("div", { class: "sub" }, isTest ? (pass ? "통과! 다음 주가 열려요." : "70점이 안 돼서 통과 못 했어요. 틀린 문장을 다시 말해 보고 재도전!") : "틀린 문장은 약점 노트에 담았어요.")))),
    left.length ? el("button", { class: "primary", onclick: () => { CR.redo = { q: [...left], i: 0, tries: {}, done: redone }; saveCR(); renderCourse(); } }, `🔁 틀린 문장 ${left.length}개 다시 말하기`) : wrongIdx.length ? el("div", { class: "note good", style: "margin-bottom:10px" }, "틀린 문장을 모두 다시 말해 맞혔어요 👏") : null,
    items.map((it, i) => {
      const x = g[i] || {};
      const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => speak(x.fix || it.expected, { btn: sp });
      return el("div", { class: "card q" }, el("div", { class: "q-t" }, `${(V[x.verdict] || ["?"])[0]}${redone[i] ? " → 🔁⭕" : ""} ${it.prompt}`),
        el("div", { class: "note", lang: LANG }, "내 답: " + (CR.answers[i]?.said || "(무응답)")),
        el("div", { class: "model", lang: LANG }, x.fix || it.expected, " ", sp), x.why_ko ? el("div", { class: "note tip" }, x.why_ko) : null);
    }),
    isTest && !pass
      ? el("button", { class: left.length ? "secondary" : "primary", style: "width:100%;margin-top:8px", onclick: () => { CR.i = 0; CR.answers = []; CR.graded = null; CR.redo = null; saveCR(); renderCourse(); } }, "시험 다시 보기")
      : el("button", { class: left.length ? "secondary" : "primary", style: "width:100%;margin-top:8px", onclick: nextStep }, left.length ? "다시 말하기 건너뛰고 다음" : "다음"));
}

// 틀린 문장 다시 말하기: 한국어를 보고 다시 말함. 두 번째부터는 모범 답을 먼저 보여 주고 따라 말하게 함
function redoCard(body, items) {
  const R2 = CR.redo;
  const i = R2.q[R2.i];
  const it = items[i];
  const model = CR.graded[i]?.fix || it.expected;
  const modelReading = CR.graded[i]?.fix_reading || it.reading || "";
  const tries = R2.tries[i] || 0;
  const sp = el("button", { class: "tool" }, "🔊 모범 답 듣기"); sp.onclick = () => speak(model, { btn: sp });
  put(body, el("div", { class: "h" }, `🔁 다시 말하기 · 남은 ${R2.q.length - R2.i}개${tries ? ` · ${tries + 1}번째` : ""}`),
    tries ? el("div", { class: "card" }, el("div", { class: "note" }, "모범 답을 듣고 그대로 말해 보세요"), el("div", { class: "model", lang: LANG }, model), el("div", { class: "model-tools" }, sp)) : null,
    answerCard({ prompt: it.prompt, big: true, expect: model, expectReading: modelReading, hint: tries ? "" : "이번엔 고친 문장을 떠올리며 말해 보세요", onDone: (said, _sec, audioUrl) => {
      const jg = judgeSpeech(model, said, modelReading), pct = jg.pct;
      const ok = jg.ok;
      if (ok) passFx();
      R2.tries[i] = tries + 1;
      if (ok) { R2.done[i] = true; addScore(3); }
      else if (tries + 1 < 3) R2.q.push(i);
      R2.i++; saveCR();
      const sp2 = el("button", { class: "tool" }, "🔊"); sp2.onclick = () => speak(model, { btn: sp2 });
      put(body, el("div", { class: "card ans" }, el("div", { class: "ans-emoji" }, ok ? "⭕" : "❌"),
        el("div", { class: "note", lang: LANG }, "내 말: " + (said || "(무응답)") + ` · 일치 ${pct}%`),
        el("div", { class: "model", lang: LANG }, model), el("div", { class: "model-tools", style: "justify-content:center" }, sp2, myAudioBtn(audioUrl, "🎙 내 발음")),
        !ok && tries + 1 < 3 ? el("div", { class: "note tip" }, "이 문장은 끝에서 모범 답을 보며 한 번 더 해요.") : null,
        el("button", { class: "primary", onclick: () => { stopSpeak(); stopMyAudio(); renderCourse(); } }, R2.i < R2.q.length ? "다음" : "결과로")));
      if (!ok) speak(model);
    } }));
}

const EN_IRREG_MAP = {
  made: "make", making: "make", took: "take", taken: "take", taking: "take",
  got: "get", gotten: "get", getting: "get", had: "have", has: "have", having: "have",
  went: "go", gone: "go", going: "go", did: "do", does: "do", done: "do",
  ran: "run", running: "run", gave: "give", given: "give", came: "come", coming: "come",
  said: "say", kept: "keep", left: "leave", sent: "send", found: "find",
  met: "meet", saw: "see", seen: "see", told: "tell", thought: "think",
  bought: "buy", brought: "bring", paid: "pay", spent: "spend",
};
function enTokStem(t) {
  const s = String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!s) return "";
  if (EN_IRREG_MAP[s]) return EN_IRREG_MAP[s];
  if (s.length > 4 && s.endsWith("ies")) return s.slice(0, -3) + "y";
  if (s.length > 4 && s.endsWith("ied")) return s.slice(0, -3) + "y";
  if (s.length > 5 && s.endsWith("ing")) return s.slice(0, -3);
  if (s.length > 4 && s.endsWith("ed")) return s.slice(0, -2);
  if (s.length > 4 && s.endsWith("es")) return s.slice(0, -2);
  if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) return s.slice(0, -1);
  return s;
}
function enTokLooseEq(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const sa = enTokStem(a), sb = enTokStem(b);
  if (sa === sb) return true;
  if (sa.length >= 4 && sb.length >= 4 && (sa.startsWith(sb) || sb.startsWith(sa)) && Math.abs(sa.length - sb.length) <= 2) return true;
  return false;
}
function jaPhraseAnchor(ex, word) {
  if (!ex || !word) return "";
  if (word.length < ex.length && ex.includes(word)) return word;
  if (word.endsWith("する") && word.length >= 4) {
    const stem = word.slice(0, -2);
    if (stem.length < ex.length && ex.includes(stem)) return stem;
  }
  return "";
}

function hasWordInExample(ex, word) {
  if (!ex || !word) return false;
  if (LANG === "en") {
    const ew = normEnTokens(ex), ww = normEnTokens(word);
    if (!ww.length || ww.length >= ew.length) return false;
    for (let i = 0; i <= ew.length - ww.length; i++) {
      if (ww.every((t, j) => enTokLooseEq(ew[i + j], t))) return true;
    }
    return false;
  }
  return !!jaPhraseAnchor(ex, word);
}

// 표현·단어·복습: 표현·단어는 먼저 익히기(Learn) → 빈칸·스피킹 테스트(Quiz) 2단계 (원하면 바로 테스트 전환)
// 코스 7단계 「복습」(영어): 말하면 스스로 멈추고 바로 채점. 다른 말하기 화면과 같은 틀(카드·단추 자리 고정).
// 예전에는 🎤 → 「이렇게 들었어요」 → 제출을 눌러야 채점됐음(사용자 지적 12/2)
function stepEnDayReview(body, list) {
  clearTimeout(CR_LES_TIMER);
  CR.queue ||= list.map((_, i) => i);
  CR.tries ||= {};
  CR.answers ||= [];
  const halt = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } };
  if (CR.i >= CR.queue.length) {
    body.className = "";
    const first = list.filter((_, i) => CR.answers[i]?.ok).length;
    const fixed = list.filter((_, i) => CR.answers[i]?.fixed).length;
    put(body,
      el("div", { class: "card" }, el("div", { class: "big", style: "font-size:26px;font-weight:800" }, `한 번에 ${first} / ${list.length}`),
        el("div", { class: "note" }, `다시 해서 맞힌 것 ${fixed}개`)),
      list.map((w, i) => { const a = CR.answers[i] || {}; return el("div", { class: "hard-item" }, el("span", {}, a.ok ? "⭕" : a.fixed ? "🔁" : "❌"), el("b", { lang: LANG }, w.ja), el("span", { class: "mn" }, w.meaning_ko)); }),
      el("button", { class: "primary", style: "margin-top:12px", onclick: nextStep }, "다음 단계 ▶"));
    return;
  }
  const at = CR.i, idx = CR.queue[at], w = list[idx];
  const tries = CR.tries[idx] || 0;
  const useCloze = hasWordInExample(w.example_ja, w.ja);
  const target = useCloze ? w.example_ja : w.ja;
  const retry = !!CR.revRetry;
  const mode = retry ? "open" : useCloze ? "cloze" : "blind";
  const again = at >= list.length;
  const onRev = () => CR && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "review" && CR.i === at + 1;
  const go = (n) => { halt(); CR.i = Math.max(0, n); CR.revRetry = false; saveCR(); renderCourse(); };
  const head = el("div", { class: "les-head" },
    el("div", { class: "les-formula" }, el("b", {}, again ? "틀린 것 다시" : "복습"), el("span", {}, `${Math.min(at + 1, CR.queue.length)} / ${CR.queue.length}${w.from ? " · " + w.from : ""}`)),
    el("div", { class: "les-dots" }, CR.queue.map((_, j) => el("i", { class: j < at ? "ok" : j === at ? "now" : "" }))));
  const guide = el("div", { class: "les-guide" },
    el("span", { class: "les-tag" }, retry ? "보고 다시 말하기" : useCloze ? "빈칸 채워 말하기" : "뜻 보고 말하기"),
    el("p", {}, retry ? "문장을 보고 따라 말해 보세요." : useCloze ? "빈칸의 말을 떠올려서 문장으로 말해 보세요. 그 말만 해도 돼요." : `뜻을 보고 ${LNAME}로 말해 보세요.`));
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", disabled: at === 0, onclick: () => go(at - 1) }, "‹ 이전"),
    el("button", { type: "button", onclick: () => go(at + 1) }, "건너뛰기 ›"));
  const okOf = (t) => judgeSpeech(w.ja, t, jaRd(w.reading), 70).ok || (useCloze && judgeSpeech(w.example_ja, t, "", 72).ok);
  body.className = "step-fill-body les-fill";
  const micCard = speakDrillCard({
    target,
    reading: useCloze ? "" : jaRd(w.reading),
    ko: useCloze ? (w.example_ko || w.meaning_ko) : w.meaning_ko,
    koOrder: useCloze ? enOrdOf(w.example_ja) : "",
    maskMode: mode,
    forceBlank: useCloze ? w.ja : "",
    keys: useCloze ? [w.ja] : [],
    limit: 0,
    cleanStage: true,
    autoPlayAudio: false,
    autoMic: retry,
    passCheck: okOf,
    onDone: (said, sec) => {
      const ok = okOf(said);
      if (ok) { passFx(); addSpokenCount(1); }
      CR.tries[idx] = tries + 1;
      if (!tries) { CR.answers[idx] = { said, sec, ok }; if (ok) addScore(5 + (sec <= 3 ? 3 : 0)); }
      else if (ok) { (CR.answers[idx] ||= { said, sec, ok: false }).fixed = true; addScore(3); }
      const willRetry = !ok && tries + 1 < 3;
      if (willRetry) CR.queue.push(idx); // 틀리면 끝에 한 번 더
      CR.i = at + 1; CR.revRetry = false; saveCR();
      const sent = el("div");
      mountKaraoke(sent, target, { keys: useCloze ? [w.ja] : [], maskMode: "open" }).revealAll(ok);
      if (ok) CR_LES_TIMER = setTimeout(() => { if (onRev()) renderCourse(); }, 1200);
      else speak(target);
      const unqueue = () => { if (willRetry && CR.queue[CR.queue.length - 1] === idx) CR.queue.pop(); };
      put(body, head, guide,
        speakResultCard({
          ok,
          label: ok ? "✓ 좋아요!" : said ? "다시 확인" : "정답",
          target,
          top: el("div", { class: "spkc-top-slot" }, el("div", { class: "vb-word-chip" }, el("span", { class: "vbw-tag" }, "오늘의 말"), el("b", {}, w.ja), el("span", { class: "vbw-m" }, w.meaning_ko))),
          main: ok || !said ? sent : pronDiff(target, said, "").node,
          notes: useCloze && w.example_ko ? el("div", { class: "spkc-res-ko" }, w.example_ko) : null,
          heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
          onNext: () => { halt(); renderCourse(); },
          // 바로 다시 말하기: 끝에 다시 나오게 해 둔 것은 빼고 이 자리에서 보고 말함
          onRetry: () => { halt(); unqueue(); CR.i = at; CR.revRetry = true; saveCR(); renderCourse(); },
          misLink: !ok && said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => {
            halt(); unqueue();
            if (!tries) { CR.answers[idx] = { said, sec, ok: true }; addScore(5); } else { (CR.answers[idx] ||= { said, sec, ok: false }).fixed = true; addScore(3); }
            passFx({ vol: 0.1 }); addSpokenCount(1); saveCR(); renderCourse();
          } }, "맞게 말했는데 잘못 들었어요") : null,
          onTouch: () => clearTimeout(CR_LES_TIMER),
        }),
        nav);
    },
  });
  if (useCloze && !retry) micCard.querySelector(".spkc-prompt-zone")?.prepend(el("div", { class: "spkc-top-slot" }, el("div", { class: "vb-word-chip" }, el("span", { class: "vbw-tag" }, "빈칸의 뜻"), el("b", {}, w.meaning_ko))));
  put(body, head, guide, micCard, nav);
}

function stepCards(body, key) {
  const list = key === "expr" ? CR.pkg.expressions : key === "words" ? CR.pkg.words : CR.review;
  body.className = "";
  if (key === "review" && list.length) return stepEnDayReview(body, list);
  const title = { expr: "표현", words: "단어", review: "복습" }[key];
  if (!list.length) { put(body, el("div", { class: "empty" }, "복습할 것이 아직 없어요."), el("button", { class: "primary", onclick: nextStep }, "다음")); return; }

  const canLearn = key === "expr" || key === "words";
  if (canLearn && !CR.subPhase) CR.subPhase = "learn";
  const isLearn = canLearn && CR.subPhase === "learn";

  const phaseBar = canLearn ? el("div", { class: "seg-sw", style: "margin-bottom:10px" }, [
    ["learn", `📖 1. 먼저 익히기 (${list.length})`],
    ["quiz", `🧩 2. 빈칸·스피킹 테스트`],
  ].map(([ph, t]) => el("button", {
    type: "button",
    class: CR.subPhase === ph ? "on" : "",
    onclick: () => {
      if (CR.subPhase === ph) return;
      stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} }
      CR.subPhase = ph;
      CR.i = 0;
      if (ph === "quiz") { CR.queue = list.map((_, i) => i); CR.tries = {}; CR.answers = []; }
      saveCR();
      renderCourse();
    },
  }, t))) : null;

  // Phase 1: 📖 먼저 익히기 (정답·읽기·뜻·예문 전체 공개 + 원어민 발음 + 선택 따라 말하기)
  if (isLearn) {
    if (CR.i >= list.length) CR.i = list.length - 1;
    if (CR.i < 0) CR.i = 0;
    const w = list[CR.i];
    const spWord = el("button", { class: "tool" }, "🔊 발음 듣기"); spWord.onclick = () => speak(w.ja, { btn: spWord });
    const spSlow = el("button", { class: "tool" }, "🐢 천천히"); spSlow.onclick = () => speak(w.ja, { slow: true, btn: spSlow });
    const spEx = w.example_ja ? el("button", { class: "tool" }, "🔊 예문 듣기") : null;
    if (spEx) spEx.onclick = () => speak(w.example_ja, { btn: spEx });
    const out = el("span", { class: "match" });
    const sentBox = el("div", { class: "model", lang: LANG });
    const practiceTxt = w.example_ja || w.ja;
    mountKaraoke(sentBox, practiceTxt, { reading: w.example_ja ? "" : (w.reading || ""), keys: [w.ja], maskMode: "open" });
    sentBox.classList.remove("open");
    const sh = el("button", { class: "tool", onclick: () => shadowing(practiceTxt, sh, out, (pct) => { if (pct >= 80) passFx({ vol: 0.08 }); }, w.example_ja ? "" : (w.reading || ""), sentBox, [w.ja]) }, "🎙 따라 말하기");

    const isLast = CR.i >= list.length - 1;
    put(body,
      phaseBar,
      itemNavBar({
        index: CR.i,
        total: list.length,
        midText: `📖 ${title} 익히기 ${CR.i + 1} / ${list.length}`,
        skipLabel: isLast ? "테스트 시작 →" : "다음 →",
        onPrev: () => { CR.i = Math.max(0, CR.i - 1); saveCR(); renderCourse(); },
        onSkip: () => {
          if (isLast) { CR.subPhase = "quiz"; CR.i = 0; CR.queue = list.map((_, i) => i); CR.tries = {}; CR.answers = []; }
          else CR.i++;
          saveCR(); renderCourse();
        },
      }),
      el("div", { class: "card learn-card" },
        el("div", { class: "spk-top" },
          el("span", { class: "spk-stage-tag" }, `📖 익히기 ${CR.i + 1}/${list.length}`),
          starBtn({ text: w.ja, reading: w.reading, meaning_ko: w.meaning_ko, ex_ja: w.example_ja || "", ex_ko: w.example_ko || "" })),
        w.emoji ? el("div", { class: "ans-emoji", style: "margin:0 0 6px" }, w.emoji) : null,
        el("div", { class: "ans-q big", lang: LANG, style: "margin:2px 0 4px" }, w.ja),
        w.reading ? el("div", { class: "spk-reading" }, w.reading) : null,
        el("div", { class: "spk-hint-row", style: "margin:8px auto 12px" }, el("span", { class: "spk-hint-tag" }, "뜻"), el("span", {}, w.meaning_ko)),
        w.example_ja ? el("div", { class: "card-cloze-ex", style: "text-align:left" },
          el("div", { class: "lab blue", style: "margin-bottom:4px" }, "예문 (따라 말하면 파란색으로 칠해져요)"),
          sentBox,
          w.example_ko ? el("div", { class: "cc-ko" }, w.example_ko) : null) : null,
        el("div", { class: "model-tools", style: "justify-content:center;margin-top:10px" }, spWord, spSlow, spEx, sh),
        el("div", { style: "text-align:center;margin-top:6px" }, out),
        el("div", { class: "row-btns", style: "margin-top:14px" },
          CR.i > 0 ? el("button", { class: "secondary", onclick: () => { stopSpeak(); CR.i--; saveCR(); renderCourse(); } }, "← 이전") : null,
          el("button", { class: "primary", onclick: () => {
            stopSpeak();
            if (isLast) { CR.subPhase = "quiz"; CR.i = 0; CR.queue = list.map((_, i) => i); CR.tries = {}; CR.answers = []; }
            else CR.i++;
            saveCR(); renderCourse();
          } }, isLast ? "🧩 이제 빈칸·스피킹 테스트 시작 ▶" : `다음 ${title} ▶`))));
    const curIdx = CR.i;
    setTimeout(() => { if (currentView === "course" && !COURSE_AWAY && CR?.subPhase === "learn" && CR?.i === curIdx) speak(w.ja); }, 200);
    return;
  }

  // Phase 2: 🧩 빈칸·스피킹 테스트 (및 복습)
  CR.queue ||= list.map((_, i) => i);
  CR.tries ||= {};
  if (CR.i >= CR.queue.length) {
    const first = list.filter((_, i) => CR.answers[i]?.ok).length;
    const fixed = list.filter((_, i) => CR.answers[i]?.fixed).length;
    put(body,
      phaseBar,
      el("div", { class: "card" }, el("div", { class: "big", style: "font-size:26px;font-weight:800" }, `한 번에 ${first} / ${list.length}`),
        el("div", { class: "note" }, `다시 해서 맞힌 것 ${fixed}개 · 3초 안에 맞힌 것 ${list.filter((_, i) => CR.answers[i]?.ok && CR.answers[i].sec <= 3).length}개`)),
      list.map((w, i) => { const a = CR.answers[i] || {}; return el("div", { class: "hard-item" }, el("span", {}, a.ok ? "⭕" : a.fixed ? "🔁" : "❌"), el("b", { lang: LANG }, w.ja), el("span", { class: "rd" }, w.reading), el("span", { class: "mn" }, w.meaning_ko)); }),
      el("button", { class: "primary", style: "margin-top:12px", onclick: nextStep }, "다음 단계 ▶"));
    return;
  }
  const idx = CR.queue[CR.i];
  const w = list[idx];
  const tries = CR.tries[idx] || 0;
  const label = CR.i < list.length ? `${title} ${CR.i + 1} / ${list.length} · 3초 안에 말하면 +3` : `🔁 틀린 것 다시 · 남은 ${CR.queue.length - CR.i}개`;
  const useCloze = hasWordInExample(w.example_ja, w.ja);
  const nav = itemNavBar({
    index: CR.i,
    total: CR.queue.length,
    midText: label + (w.from ? " · " + w.from : ""),
    onPrev: () => { CR.i = Math.max(0, CR.i - 1); saveCR(); renderCourse(); },
    onSkip: () => { CR.i++; saveCR(); renderCourse(); },
  });

  const handleDone = (said, sec, audioUrl) => {
    const jgWord = judgeSpeech(w.ja, said, w.reading || "", 70);
    const jgEx = useCloze ? judgeSpeech(w.example_ja, said, "", 75) : { ok: false, pct: 0 };
    const ok = jgWord.ok || jgEx.ok;
    const pct = Math.max(jgWord.pct, jgEx.pct);
    if (ok) { passFx(); addSpokenCount(1); }
    CR.tries[idx] = tries + 1;
    if (!tries) { CR.answers[idx] = { said, sec, ok }; if (ok) addScore(5 + (sec <= 3 ? 3 : 0)); }
    else if (ok) { CR.answers[idx].fixed = true; addScore(3); }
    const willRetry = !ok && tries + 1 < 3;
    if (willRetry) CR.queue.push(idx); // 틀리면 끝에 다시 (최대 2회 재출제)
    CR.i++; saveCR();
    const sp = el("button", { class: "tool" }, "🔊 원어민"); sp.onclick = () => speak(w.example_ja || w.ja, { btn: sp });
    const doneSent = el("div");
    if (useCloze) {
      const dk = mountKaraoke(doneSent, w.example_ja, { keys: [w.ja], maskMode: "open" });
      dk.revealAll(ok);
    }
    const passOverrideBtn = !ok ? el("button", {
      type: "button",
      class: "secondary",
      onclick: () => {
        stopSpeak(); stopMyAudio();
        if (willRetry && CR.queue[CR.queue.length - 1] === idx) CR.queue.pop();
        if (!tries) { CR.answers[idx] = { said, sec, ok: true }; addScore(5); }
        else { (CR.answers[idx] ||= { said, sec, ok: false }).fixed = true; addScore(3); }
        passFx(); addSpokenCount(1);
        saveCR(); renderCourse();
      },
    }, "✓ 맞게 말했어요 (통과)") : null;
    put(body, phaseBar, el("div", { class: "card spk-card" },
      el("div", { class: "spk-top" },
        el("span", { class: "spk-stage-tag" }, `일치 ${pct}%`),
        el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, ok ? "✓" : "다시 확인"),
        starBtn({ text: w.ja, reading: w.reading, meaning_ko: w.meaning_ko, ex_ja: w.example_ja || "", ex_ko: w.example_ko || "" })),
      el("div", { class: "ans-q big", lang: LANG, style: "margin:4px 0" }, w.ja),
      w.reading ? el("div", { class: "spk-reading" }, w.reading) : null,
      useCloze ? el("div", { class: "card-cloze-ex" }, doneSent, w.example_ko ? el("div", { class: "cc-ko" }, w.example_ko) : null)
        : w.example_ja ? el("div", { class: "model", lang: LANG, style: "margin-top:8px" }, w.example_ja, el("div", { class: "note" }, w.example_ko)) : null,
      el("div", { class: "spk-compare" }, sp),
      pronSelfCheckBar(w.example_ja || w.ja, audioUrl),
      el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "뜻"), el("span", {}, w.meaning_ko)),
      !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말: " + (said || "(무응답)")) : null,
      willRetry ? el("div", { class: "note tip", style: "text-align:center" }, `끝에서 한 번 더 나와요 (${tries + 1}/2회 재도전). 음성 인식 오류면 아래 '맞게 말했어요'로 바로 통과할 수 있어요.`) : null,
      el("div", { class: "row-btns", style: "margin-top:10px" },
        passOverrideBtn,
        el("button", { class: "primary", style: "margin-top:0", onclick: () => { stopSpeak(); stopMyAudio(); renderCourse(); } }, "다음"))));
    speak(w.ja);
  };

  if (useCloze) {
    put(body, phaseBar, nav,
      speakDrillCard({
        target: w.example_ja,
        ko: `${w.emoji ? w.emoji + " " : ""}${w.meaning_ko}${w.example_ko ? ` — ${w.example_ko}` : ""}`,
        stageLabel: "🧩 빈칸 채워 말하기 (단어만·문장 전체 둘 다 OK)",
        maskMode: "cloze",
        forceBlank: w.ja,
        keys: [w.ja],
        limit: 5,
        onDone: handleDone,
      }));
    return;
  }

  put(body, phaseBar, nav,
    answerCard({ prompt: w.meaning_ko, emoji: w.emoji, limit: 3, big: true, expect: w.ja, expectReading: w.reading || "", hint: tries ? `힌트: ${w.reading || w.ja}`.slice(0, 4 + Math.ceil((w.reading || w.ja).length / 2)) + "…" : "", onDone: handleDone }));
}

// 한↔일 / 한↔영: 문항마다 즉시 정답 확인 + 틀리면 그 자리에서 바로 2회 반복 따라 말하기(카라오케 교정)
function stepTrans(body) {
  const items = [
    ...(CR.pkg.ko2ja || []).map((x) => ({ kind: "ko2ja", prompt: x.ko, expected: x.ja, reading: x.reading || "" })),
    ...(CR.pkg.ja2ko || []).map((x) => ({ kind: "ja2ko", prompt: x.ja, expected: x.ko })),
  ];
  if (!items.length) { put(body, el("div", { class: "empty" }, "문제가 없어요."), el("button", { class: "primary", onclick: nextStep }, "다음 단계 ▶")); return; }

  // 6문제 완료 요약 (일괄 AI 대기 없이 0초 즉시 결과)
  if (CR.i >= items.length) {
    const okCnt = items.filter((_, i) => CR.answers[i]?.ok).length;
    const wrongIdx = items.map((_, i) => (!CR.answers[i]?.ok ? i : -1)).filter((i) => i >= 0);
    put(body,
      el("div", { class: "card" },
        el("div", { class: "report-top" },
          el("div", { class: `stamp txt ${okCnt === items.length ? "g-S" : okCnt >= items.length - 1 ? "g-A" : "g-B"}` }, `${okCnt}/${items.length}`),
          el("div", {},
            el("div", { class: "big" }, `${PAIR} 통역 완료`),
            el("div", { class: "sub" }, wrongIdx.length ? `틀린 ${wrongIdx.length}문장은 바로 다시 입에 붙여 보세요` : "전부 통과했어요! 완벽합니다")))),
      items.map((it, i) => {
        const a = CR.answers[i] || {};
        const jaTxt = it.kind === "ko2ja" ? it.expected : it.prompt;
        const koTxt = it.kind === "ko2ja" ? it.prompt : it.expected;
        const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => speak(jaTxt, { btn: sp });
        return el("div", { class: "hard-item" },
          el("span", {}, a.ok ? "⭕" : "❌"),
          el("b", { lang: LANG }, jaTxt),
          it.reading ? el("span", { class: "rd" }, it.reading) : null,
          el("span", { class: "mn" }, koTxt),
          sp,
          starBtn({ text: jaTxt, reading: it.reading || "", meaning_ko: koTxt, kind: "sentence" }));
      }),
      wrongIdx.length ? el("button", { class: "secondary", style: "width:100%;margin-top:10px", onclick: () => { CR.i = wrongIdx[0]; saveCR(); renderCourse(); } }, `🔁 틀린 문항부터 다시 연습`) : null,
      el("button", { class: "primary", style: "margin-top:8px", onclick: nextStep }, "다음 단계 ▶"));
    return;
  }

  const it = items[CR.i];
  const patKeys = extractPatternKeys(CR.pkg.pattern?.form || "");
  const nav = itemNavBar({
    index: CR.i,
    total: items.length,
    midText: it.kind === "ko2ja" ? `한국어 → ${LNAME} ${CR.i + 1} / ${items.length}` : `${LNAME} 듣고 → 한국어 ${CR.i + 1} / ${items.length}`,
    onPrev: () => { CR.i = Math.max(0, CR.i - 1); saveCR(); renderCourse(); },
    onSkip: () => { CR.answers[CR.i] = CR.answers[CR.i] || { said: "", ok: false }; CR.i++; saveCR(); renderCourse(); },
  });

  // 1) 한국어 → 목표 언어 (즉시 채점 + 틀리면 바로 2회 반복 카라오케 교정)
  if (it.kind === "ko2ja") {
    put(body, nav,
      speakDrillCard({
        target: it.expected,
        reading: it.reading || "",
        ko: it.prompt,
        stageLabel: `한국어 → ${LNAME} (즉시 채점)`,
        maskMode: "blind",
        keys: patKeys,
        limit: 8,
        onDone: (said, sec, audioUrl) => {
          const jg = judgeSpeech(it.expected, said, it.reading || "", 70);
          const ok = jg.ok;
          CR.answers[CR.i] = { said, sec, ok };
          if (ok) { addScore(6); addSpokenCount(1); passFx(); }
          saveCR();

          // 즉시 2회 반복 교정(카라오케) 위젯
          let repCnt = 0;
          const repTarget = 2;
          const repSent = el("div", { class: "model", lang: LANG, style: "margin:8px 0 4px" });
          mountKaraoke(repSent, it.expected, { reading: it.reading || "", keys: patKeys, maskMode: "open" });
          if (ok) {
            const dk = mountKaraoke(repSent, it.expected, { reading: it.reading || "", keys: patKeys, maskMode: "open" });
            dk.revealAll(true);
          } else {
            repSent.classList.remove("open");
          }
          const repStatus = el("span", { class: "match" }, ok ? "" : `🔁 입에 붙이기 반복 0 / ${repTarget}`);
          const repBtn = el("button", { class: ok ? "tool" : "primary", style: ok ? "" : "margin-top:8px", onclick: () => {
            shadowing(it.expected, repBtn, repStatus, (pct) => {
              if (pct >= 72) {
                repCnt++;
                addSpokenCount(1);
                if (repCnt >= repTarget) {
                  repStatus.textContent = `✅ ${repTarget}회 반복 완료! 입에 딱 붙었어요`;
                  repBtn.textContent = "🎙 한 번 더 말하기";
                  if (!CR.answers[CR.i]?.ok) { CR.answers[CR.i].fixed = true; addScore(3); saveCR(); }
                  passFx({ vol: 0.1 });
                } else {
                  repStatus.textContent = `👍 ${repCnt} / ${repTarget}회 통과! 한 번 더 말해 보세요`;
                  repBtn.textContent = `🎙 ${repCnt + 1}번째 따라 말하기`;
                  passFx({ vol: 0.06 });
                }
              }
            }, it.reading || "", repSent, patKeys);
          } }, ok ? "🎙 한 번 더 따라 말하기" : `🎙 정답 보고 바로 따라 말하기 (0/${repTarget})`);

          const sp = el("button", { class: "tool" }, "🔊 원어민"); sp.onclick = () => speak(it.expected, { btn: sp });
          const slow = el("button", { class: "tool" }, "🐢 천천히"); slow.onclick = () => speak(it.expected, { slow: true, btn: slow });
          const retryBtn = el("button", { class: "secondary", onclick: () => { stopSpeak(); stopMyAudio(); renderCourse(); } }, "↺ 백지 재도전");
          const nextBtn = el("button", { class: ok ? "primary" : "secondary", onclick: () => { stopSpeak(); stopMyAudio(); CR.i++; saveCR(); renderCourse(); } }, CR.i + 1 < items.length ? "다음 문제 ▶" : "결과 보기 ▶");

          put(body, nav,
            el("div", { class: "card spk-card" },
              el("div", { class: "spk-top" },
                el("span", { class: "spk-stage-tag" }, `일치 ${jg.pct}%`),
                el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, ok ? "✓ 정답!" : "바로 교정 · 2회 반복"),
                starBtn({ text: it.expected, reading: it.reading || "", meaning_ko: it.prompt, kind: "sentence" })),
              el("div", { class: "spk-hint-row", style: "margin:2px auto 8px" }, el("span", { class: "spk-hint-tag" }, "문제"), el("span", {}, it.prompt)),
              !ok ? pronDiff(it.expected, said, it.reading || "").node : null,
              repSent,
              LANG === "ja" && it.reading ? el("div", { class: "spk-reading" }, it.reading) : null,
              el("div", { class: "spk-compare" }, sp, slow),
              pronSelfCheckBar(it.expected, audioUrl),
              !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): " + (said || "(무응답)")) : null,
              !ok ? el("div", { style: "margin:6px 0 2px;text-align:center" }, repStatus) : null,
              !ok ? repBtn : el("div", { style: "text-align:center;margin-top:4px" }, repBtn),
              !ok && said ? altCard(it.expected, said, it.prompt, (v) => {
                if (v !== "ok_alt") return;
                CR.answers[CR.i] = { said, sec, ok: true };
                addScore(6); addSpokenCount(1); saveCR(); passFx({ vol: 0.12 });
              }) : null,
              el("div", { class: "row-btns", style: "margin-top:12px" }, retryBtn, nextBtn)));
          speak(it.expected);
        },
      }));
    return;
  }

  // 2) 목표 언어 듣고 → 한국어 뜻 (즉시 원문·뜻 공개 + 듣기/따라 말하기)
  const again = el("button", { class: "tool" }, "🔊 다시 듣기"); again.onclick = () => speak(it.prompt, { btn: again });
  const slow = el("button", { class: "tool" }, "🐢 천천히"); slow.onclick = () => speak(it.prompt, { slow: true, btn: slow });
  const card = answerCard({
    prompt: "🔊 듣고 한국어로 뜻을 말해 보세요",
    lang: "ko-KR",
    sub: "말하면 바로 원문과 정답 뜻이 열려요",
    onDone: (said, sec) => {
      const simKo = similarity(it.expected, said);
      const autoOk = simKo >= 55;
      CR.answers[CR.i] = { said, sec, ok: autoOk };
      if (autoOk) { addScore(5); passFx(); }
      saveCR();

      const sentBox = el("div", { class: "model", lang: LANG, style: "margin:8px 0" });
      mountKaraoke(sentBox, it.prompt, { keys: patKeys, maskMode: "open" });
      sentBox.classList.remove("open");
      const out = el("span", { class: "match" });
      const sh = el("button", { class: "tool", onclick: () => shadowing(it.prompt, sh, out, (pct) => { if (pct >= 75) { addSpokenCount(1); passFx({ vol: 0.08 }); } }, "", sentBox, patKeys) }, "🎙 원문 따라 말하기");
      const sp = el("button", { class: "tool" }, "🔊 원문 듣기"); sp.onclick = () => speak(it.prompt, { btn: sp });

      const nextGo = (markOk) => {
        stopSpeak();
        if (markOk != null && CR.answers[CR.i]?.ok !== markOk) {
          CR.answers[CR.i].ok = markOk;
          if (markOk) addScore(5);
        }
        CR.i++; saveCR(); renderCourse();
      };

      put(body, nav,
        el("div", { class: "card spk-card" },
          el("div", { class: "spk-top" },
            el("span", { class: "spk-stage-tag" }, "듣기 → 뜻 즉시 확인"),
            el("span", { class: "spk-pill " + (autoOk ? "ok" : "bad") }, autoOk ? "✓ 잘 들었어요!" : "뜻 확인하기"),
            starBtn({ text: it.prompt, reading: "", meaning_ko: it.expected, kind: "sentence" })),
          sentBox,
          el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "정답 뜻"), el("span", {}, it.expected)),
          el("div", { class: "note", style: "text-align:center" }, "내 대답: " + (said || "(무응답)")),
          el("div", { class: "spk-compare" }, sp, sh),
          el("div", { style: "text-align:center" }, out),
          autoOk
            ? el("button", { class: "primary", style: "margin-top:12px", onclick: () => nextGo(true) }, CR.i + 1 < items.length ? "다음 문제 ▶" : "결과 보기 ▶")
            : el("div", { class: "row-btns", style: "margin-top:12px" },
                el("button", { class: "secondary", onclick: () => nextGo(false) }, "틀렸어요 · 다음"),
                el("button", { class: "primary", style: "margin-top:0", onclick: () => nextGo(true) }, "⭕ 뜻이 맞아요 · 다음"))));
      speak(it.prompt);
    },
  });
  put(body, nav, el("div", { class: "model-tools", style: "justify-content:center;margin-bottom:8px" }, again, slow), card);
  speak(it.prompt);
}

// 토익 문제: Part 2(질의응답) · Part 3(대화) · Part 4(담화) · Part 5(문법·어휘) · Part 6(장문 빈칸·문장삽입) · Part 7(독해)
// 주간 시험(CR.pkg.test)에서는 제한 시간 카운트다운 실전 미니 테스트로 동작
function stepToeic(body) {
  stopToeicTimer();
  const list = CR.pkg.toeic || [];
  const isTest = !!CR.pkg.test;
  const subListOf = (item) => (item.subqs?.length ? item.subqs : [{ q: item.q, choices: item.choices, answer: item.answer, explain_ko: item.explain_ko }]);
  const totalQ = list.reduce((n, item) => n + subListOf(item).length, 0);
  if (!CR.toeicTimer) {
    CR.toeicTimer = { started: Date.now(), limitSec: isTest ? Math.max(300, totalQ * 45) : 0, timedOut: false };
    saveCR();
  }
  const T = CR.toeicTimer;
  const doneNow = CR.i >= list.length || T.timedOut;

  if (doneNow) {
    stopLines();
    const flat = [];
    const byPart = {};
    list.forEach((item, idx) => {
      const subs = subListOf(item);
      const ans = CR.answers[idx];
      subs.forEach((_, si) => {
        const ok = Array.isArray(ans) ? !!ans[si]?.ok : !!ans?.ok;
        flat.push({ part: item.part, ok });
        const bp = (byPart[item.part] ||= { ok: 0, total: 0 });
        bp.total++;
        if (ok) bp.ok++;
      });
    });
    const okN = flat.filter((x) => x.ok).length;
    const pct = Math.round((okN / Math.max(1, flat.length)) * 100);
    const elapsed = fmtTime(Math.min(T.limitSec || 99999, (Date.now() - T.started) / 1000));
    const baseEst = S.course?.key === "toeic800" ? 650 : S.course?.key === "toeic600" ? 500 : 380;
    const estScore = Math.min(990, Math.round((baseEst + pct * 2.6) / 10) * 10);
    put(body,
      el("div", { class: "card" },
        el("div", { class: "report-top" },
          el("div", { class: `stamp txt ${pct >= 80 ? "g-S" : pct >= 60 ? "g-A" : "g-C"}` }, `${okN}/${flat.length}`),
          el("div", {},
            el("div", { class: "big" }, isTest ? `토익 미니 테스트 ${pct}%` : `토익 연습 ${okN}/${flat.length}`),
            el("div", { class: "sub" }, `${T.timedOut ? "⏱ 시간 종료 · " : ""}소요 ${elapsed}${isTest ? ` · 현재 감각 약 ${estScore}점대` : ""}`))),
        el("div", { class: "chips", style: "margin-top:10px" }, Object.entries(byPart).sort((a, b) => Number(a[0]) - Number(b[0])).map(([pt, v]) =>
          el("span", { class: "chip" + (v.ok === v.total ? " on" : ""), style: "pointer-events:none" }, `Part ${pt}: ${v.ok}/${v.total}`))),
        el("div", { class: "note tip", style: "margin-top:10px" }, "틀린 문제는 약점 노트에 자동으로 담아 두었어요.")),
      el("button", { class: "primary", onclick: nextStep }, "다음"));
    return;
  }

  const q = list[CR.i];
  const subs = subListOf(q);
  const L = "ABCD";
  const isPart2 = q.part === "2";
  const isPart34 = q.part === "3" || q.part === "4";
  const isListen = isPart2 || isPart34;
  const partLabel = { 2: "Part 2 · 질의응답", 3: "Part 3 · 짧은 대화", 4: "Part 4 · 안내·담화", 5: "Part 5 · 문법·어휘", 6: "Part 6 · 장문 빈칸·문장삽입", 7: "Part 7 · 독해" }[q.part] || `Part ${q.part}`;

  // 타이머 표시 바
  const timerEl = el("b", { class: "toeic-timer" }, "");
  const tickTimer = () => {
    const sec = Math.floor((Date.now() - T.started) / 1000);
    if (T.limitSec > 0) {
      const left = Math.max(0, T.limitSec - sec);
      timerEl.textContent = `⏱ ${fmtTime(left)}`;
      timerEl.classList.toggle("warn", left <= 60);
      if (left <= 0) {
        stopToeicTimer();
        T.timedOut = true;
        saveCR();
        toast("⏱ 제한 시간이 끝났어요! 지금까지 푼 결과로 채점할게요.");
        renderCourse();
      }
    } else {
      timerEl.textContent = `⏱ ${fmtTime(sec)}`;
    }
  };
  tickTimer();
  TOEIC_TIMER = setInterval(tickTimer, 1000);

  // 세트 내 진행 상태 초기화
  if (!Array.isArray(CR.answers[CR.i])) CR.answers[CR.i] = new Array(subs.length).fill(null);
  const setAns = CR.answers[CR.i];
  const allDone = () => setAns.every((a) => a != null);

  // 듣기 재생 컨트롤
  let listenBox = null;
  let scriptBox = null;
  if (isPart2) {
    const playAll = (btn) => { plStop(); stopLines(); const txt = [q.q, ...subs[0].choices.map((c, i) => `${L[i]}. ${c}`)].join("  "); speak(txt, { btn }); };
    const listenB = el("button", { class: "tool" }, "🔊 질문과 응답 듣기"); listenB.onclick = () => playAll(listenB);
    listenBox = [el("div", { class: "note" }, "질문 하나와 응답 셋을 들려줘요. 가장 알맞은 응답을 고르세요."), el("div", { class: "model-tools" }, listenB)];
    setTimeout(() => playAll(listenB), 300);
  } else if (isPart34) {
    const lines = q.script?.length ? q.script : [{ speaker: "Speaker", gender: "f", text: q.passage || q.q || "" }];
    const cacheId = `toeic-${CR.day || 0}-${CR.i}-${ttsHash(lines.map((l) => `${l.speaker}:${l.text}`).join("|"))}`;
    const qIdx = CR.i;
    const playB = el("button", { class: "tool" }, q.part === "3" ? "▶ 대화 듣기" : "▶ 안내 방송 듣기");
    playB.onclick = () => { plStop(); playMultiLines(lines, cacheId, null, playB); };
    const stopB = el("button", { class: "tool" }, "⏹ 멈춤");
    stopB.onclick = () => stopLines();
    listenBox = [
      el("div", { class: "note" }, `${q.part === "3" ? "두 사람의 대화를" : "안내 방송·담화를"} 듣고 아래 ${subs.length}문항에 답하세요. 다 풀면 대본이 열려요.`),
      el("div", { class: "model-tools" }, playB, stopB),
    ];
    scriptBox = el("div", { class: "toeic-script", hidden: !allDone(), lang: "en" },
      el("div", { class: "lab blue", style: "margin-bottom:6px" }, "📜 듣기 대본"),
      lines.map((l) => el("div", { class: "ts-line" }, el("b", {}, l.speaker + ": "), el("span", {}, l.text))));
    setTimeout(() => { if (!allDone() && currentView === "course" && !COURSE_AWAY && CR?.i === qIdx) playMultiLines(lines, cacheId, null, playB); }, 350);
  }

  const nextWrap = el("div", { hidden: !allDone() },
    el("button", { class: "primary", style: "margin-top:10px", onclick: () => { stopSpeak(); stopLines(); CR.i++; saveCR(); renderCourse(); } }, CR.i + 1 < list.length ? "다음 파트 ▶" : "결과 보기"));

  const subCards = subs.map((sq, si) => {
    const fb = el("div");
    const btns = sq.choices.map((c, ci) => el("button", { class: "choice", lang: "en" }, isPart2 ? `(${L[ci]})` : `(${L[ci]}) ${c}`));
    const showFb = (picked, ok) => {
      btns.forEach((x, j) => {
        x.classList.toggle("on", j === sq.answer);
        if (j === picked && !ok) x.classList.add("bad");
        if (isPart2) x.textContent = `(${L[j]}) ${sq.choices[j]}`;
      });
      put(fb,
        el("div", { class: "verdict " + (ok ? "v-ok" : "v-bad"), style: "margin-top:8px" }, ok ? "⭕ 정답" : `❌ 정답은 (${L[sq.answer]})`),
        isPart2 ? el("div", { class: "model", lang: "en", style: "margin-top:6px" }, q.q) : null,
        el("div", { class: "note tip", style: "margin-top:6px" }, sq.explain_ko));
    };
    if (setAns[si]) showFb(setAns[si].picked, setAns[si].ok);
    btns.forEach((b, ci) => {
      b.onclick = () => {
        if (setAns[si]) return;
        const ok = ci === sq.answer;
        setAns[si] = { ok, picked: ci };
        if (ok) { addScore(isTest ? 5 : 4); passFx(); }
        else {
          const weakTxt = isPart2 ? sq.choices[sq.answer] : q.part === "5" ? (sq.q || "").replace(/_{2,}/, sq.choices[sq.answer]) : (sq.q || q.tag || `Part ${q.part}`);
          api("/api/weak/add", { method: "POST", body: JSON.stringify({ text: weakTxt.slice(0, 80), meaning_ko: `[Part ${q.part}${q.tag ? "·" + q.tag : ""}] ${(sq.explain_ko || "").slice(0, 75)}`, kind: isListen ? "listening" : "grammar" }) }).then((x) => (S.weak = x.weak)).catch(() => {});
        }
        saveCR();
        showFb(ci, ok);
        if (allDone()) {
          if (scriptBox) scriptBox.hidden = false;
          nextWrap.hidden = false;
        }
      };
    });
    return el("div", { class: "toeic-subq" },
      !isPart2 ? el("div", { class: "q-t", lang: "en" }, subs.length > 1 ? `Q${si + 1}. ${sq.q}` : sq.q) : null,
      btns, fb);
  });

  const fmtBlanks = (txt) => String(txt || "").split(/(\[\d+\]\s*_{2,}|_{3,})/g).map((seg) =>
    /^(\[\d+\]\s*_{2,}|_{3,})$/.test(seg) ? el("span", { class: "toeic-blank" }, seg.replace(/_{2,}/, "____")) : seg
  );
  const subCards2 = subs.map((sq, si) => subCards[si]);
  // Part 5 단일 문항 빈칸도 시각적으로 강조
  if (q.part === "5") {
    const qt = subCards2[0]?.querySelector?.(".q-t");
    if (qt) qt.replaceChildren(...fmtBlanks(subs[0].q));
  }

  const tNav = itemNavBar({
    index: CR.i,
    total: list.length,
    midText: `세트 ${CR.i + 1} / ${list.length}`,
    onPrev: () => { stopLines(); CR.i = Math.max(0, CR.i - 1); saveCR(); renderCourse(); },
    onSkip: () => { stopLines(); CR.i++; saveCR(); renderCourse(); },
  });

  put(body,
    el("div", { class: "toeic-bar" },
      el("div", { class: "toeic-meta" },
        el("b", {}, `${isTest ? "⏱ 미니 테스트 · " : ""}${partLabel}`),
        q.tag ? el("span", { class: "mini", style: "pointer-events:none" }, q.tag) : null,
        el("span", { class: "note", style: "margin:0" }, `${CR.i + 1}/${list.length}`)),
      timerEl),
    tNav,
    el("div", { class: "card q" },
      !isListen ? el("div", { class: "tap-word-tip" }, "💡 지문·문장에서 모르는 단어를 톡 누르면 바로 뜻·발음이 떠요") : null,
      listenBox,
      q.passage && !isPart34 ? el("div", { class: "toeic-passage" + (subs.length > 1 ? " scroll" : ""), lang: "en" }, fmtBlanks(q.passage)) : null,
      scriptBox,
      subCards2),
    nextWrap);
}

// ---------- 🎥 1:1 원어민 Q&A (실제 상황 질문-응답 · 더미 폴백 캐시 영구 저장 금지) ----------
function stepQa(body) {
  const p = CR.pkg;
  // 이전에 오류 폴백으로 잘못 캐시된 더미 문장이 있으면 자동 삭제하고 진짜 실전 질문을 다시 받음
  if (Array.isArray(p.qa) && p.qa.length && !isValidQaList(p.qa)) {
    delete p.qa;
    CR.i = 0;
    CR.qaPhase = "ask";
    CR.answers = [];
    saveCR();
  }
  if (!isValidQaList(p.qa)) {
    const fetchQaNow = () => {
      if (CR_QA_LOADING) return;
      CR_QA_LOADING = true;
      CR_QA_ERR = "";
      const runDay = CR.day;
      renderCourse();
      api("/api/course/qa", { method: "POST", body: JSON.stringify({ n: runDay }) })
        .then((r) => {
          if (!CR || CR.day !== runDay) return;
          const items = (r.qa || []).filter((x) => x?.q_ja && x?.model_ja);
          if (isValidQaList(items)) {
            CR.pkg.qa = items;
            CR.i = 0;
            CR.qaPhase = "ask";
            CR.answers = [];
            saveCR();
          } else {
            CR_QA_ERR = "실전 질문을 만들지 못했어요. 다시 시도해 주세요.";
          }
        })
        .catch((e) => {
          if (!CR || CR.day !== runDay) return;
          CR_QA_ERR = e?.message || "원어민 질문을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
        })
        .finally(() => {
          CR_QA_LOADING = false;
          if (currentView === "course") renderCourse();
        });
    };
    if (CR_QA_ERR) {
      put(body,
        el("div", { class: "err-msg", style: "margin-left:0" }, CR_QA_ERR),
        el("div", { class: "row-btns" },
          el("button", { class: "primary", style: "margin-top:0", onclick: fetchQaNow }, "🔄 다시 불러오기"),
          el("button", { class: "secondary", onclick: nextStep }, "미니 회화로 →")));
      return;
    }
    put(body, el("div", { class: "card" }, thinkingEl("원어민 코치가 오늘 상황에 맞는 1:1 실전 질문을 준비하는 중… (5~8초)")));
    if (!CR_QA_LOADING) fetchQaNow();
    return;
  }

  const list = p.qa;
  // Q&A 완료 시: 오늘 공부한 내용 핵심 정리 요약 카드 바로 표시!
  if (CR.i >= list.length) {
    const okCount = CR.answers.filter((a) => a?.ok).length;
    const pat = p.pattern || {};
    const exprs = (p.expressions || []).slice(0, 5);
    const summaryCard = el("div", { class: "card qa-sum-card" },
      el("div", { class: "qa-sum-head" },
        el("span", { class: "lab blue" }, `📋 ${CR.day}회차 오늘 공부한 핵심 정리`),
        el("span", { class: "vt-stat-pill ok" }, `Q&A ${okCount}/${list.length} 통과`)),
      pat.form ? el("div", { class: "qa-sum-pat" },
        el("b", { lang: LANG }, pat.form),
        el("span", {}, pat.meaning_ko || "")) : null,
      exprs.length ? el("div", { class: "qa-sum-sec" },
        el("div", { class: "qa-sum-lb" }, `✨ 오늘 익힌 핵심 표현 (${exprs.length})`),
        el("div", { class: "qa-sum-list" }, exprs.map((e) => {
          const sp = el("button", { type: "button", class: "mini", onclick: () => speak(e.ja, { btn: sp }) }, "🔊");
          return el("div", { class: "qa-sum-row" },
            el("div", { class: "qsr-txt" }, el("b", { lang: LANG }, e.ja), el("span", {}, e.meaning_ko || "")),
            sp,
            starBtn({ text: e.ja, reading: e.reading || "", meaning_ko: e.meaning_ko || "", kind: "vocab" }));
        }))) : null,
      el("div", { class: "qa-sum-sec" },
        el("div", { class: "qa-sum-lb" }, `🎥 방금 연습한 원어민 Q&A (${list.length})`),
        el("div", { class: "qa-sum-list" }, list.map((it, idx) => {
          const sp = el("button", { type: "button", class: "mini", onclick: () => speak(it.model_ja, { btn: sp }) }, "🔊");
          const ok = !!CR.answers[idx]?.ok;
          return el("div", { class: "qa-sum-row" },
            el("div", { class: "qsr-txt" },
              el("b", { lang: LANG }, `${ok ? "⭕" : "🔁"} ${it.model_ja}`),
              el("span", {}, it.hint_ko || it.q_ko || "")),
            sp,
            starBtn({ text: it.model_ja, reading: it.model_reading || "", meaning_ko: it.hint_ko || "", kind: "sentence" }));
        }))),
      spokenStatsEl());

    put(body,
      summaryCard,
      el("div", { class: "row-btns", style: "margin-top:10px" },
        el("button", { class: "secondary", onclick: () => { CR.i = 0; CR.qaPhase = "ask"; saveCR(); renderCourse(); } }, "↺ Q&A 다시 하기"),
        el("button", { class: "primary", style: "margin-top:0", onclick: nextStep }, "다음: 💬 미니 회화 ▶")));
    return;
  }

  const q = list[CR.i];
  const patKeys = extractPatternKeys(p.pattern?.form || "", (p.expressions || []).map((e) => e.ja));
  const phase = CR.qaPhase === "answer" ? "answer" : "ask";
  const coach = activeCoach();

  const goQaIdx = (nextIdx) => {
    stopSpeak();
    if (rec) { try { rec.abort(); } catch {} }
    CR.i = Math.max(0, Math.min(list.length, nextIdx));
    CR.qaPhase = "ask";
    saveCR();
    renderCourse();
  };

  const enFnd = isEnFoundation();

  // ---------- 화면 1: 원어민 질문 듣기 (모바일 1화면 최적화 — 군더더기 제거 & 글자 잘림 ZERO!) ----------
  if (phase === "ask") {
    const askAgain = (slowMode = false) => {
      cf.setMood("ask", "speaking");
      speak(q.q_ja, { slow: slowMode, onEnd: () => cf.setMood("listen", "") });
    };
    const cf = coachVideoFrame({
      coach,
      mood: "ask",
      variant: "call",
      subJa: q.q_ja,
      subKo: q.q_ko,
      maskedSub: false,
      onReplay: () => askAgain(false),
      onSwitchCoach: () => askAgain(false),
    });
    const qIdx = CR.i;
    setTimeout(() => {
      if (currentView === "course" && !COURSE_AWAY && CR?.i === qIdx && (CR?.qaPhase || "ask") === "ask") {
        askAgain(false);
      }
    }, 240);

    const qaTop = el("div", { class: "qa-phase-top" },
      el("span", { class: "qa-phase-lb" }, `🎥 원어민 질문 ${CR.i + 1} / ${list.length}`),
      el("div", { class: "pat-mini-dots" }, list.map((_, qi) => el("i", {
        class: qi === CR.i ? "now" : CR.answers[qi]?.ok ? "ok" : "",
        onclick: () => goQaIdx(qi),
      }))));

    // 영어 입문·기초 전용: 핵심 첫 2단어 신호만 1줄 슬림 배지로 표시 (중복 청크 알약 제거!)
    const qCue = enFnd ? enQuestionCue(q.q_ja) : null;
    const enCueBox = qCue
      ? el("div", { class: "en-qa-cue" },
          el("div", { class: "eqc-top" },
            el("span", { class: "eqc-head", lang: "en" }, `🎯 ${qCue.head} ~?`),
            el("span", { class: "eqc-tip" }, `${qCue.tip} (${qCue.pair})`)))
      : null;

    body.className = "step-fill-body";
    put(body,
      qaTop,
      el("div", { class: "qa-ask-stage" },
        cf.el,
        enCueBox,
        el("div", { class: "qa-ask-hint" },
          el("span", { class: "spk-hint-tag" }, "답변 힌트"),
          el("span", {}, q.hint_ko || "질문을 잘 듣고 대답해 보세요"))),
      el("div", { class: "row-btns step-bottom-bar qa-ask-bar" },
        el("button", { class: "secondary qa-sm-btn", onclick: () => askAgain(true) }, "🐢 느리게"),
        el("button", { class: "secondary qa-sm-btn", onclick: () => askAgain(false) }, "🔊 다시"),
        el("button", { class: "primary qa-go-btn", style: "margin-top:0", onclick: () => { stopSpeak(); CR.qaPhase = "answer"; saveCR(); renderCourse(); } }, "🎙 대답하기 ▶")));
    return;
  }

  // ---------- 화면 2: 내 대답 화면 (질문 전체 표시 + 군더더기 제거 + 1화면 집중 스피킹!) ----------
  const maskPref = getPref("qaMaskMode", "cloze");
  const qStrip = el("div", { class: "qa-q-strip" },
    el("button", { type: "button", class: "qa-q-back", onclick: () => { stopSpeak(); if (rec) { try { rec.abort(); } catch {} } CR.qaPhase = "ask"; saveCR(); renderCourse(); } }, "‹ 질문"),
    el("button", { type: "button", class: "qa-q-txt", onclick: () => speak(q.q_ja, { slow: false }) },
      el("b", { lang: LANG }, q.q_ja),
      q.q_ko ? el("span", {}, q.q_ko) : null),
    el("button", { type: "button", class: "vl-sp", title: "질문 다시 듣기", onclick: () => speak(q.q_ja, { slow: false }) }, "🔊"));

  const modeBar = el("div", { class: "spk-mode-bar clean qa-mode-3", title: "답변 유도 방식" }, [
    ["open", "🗣 보고 말하기"],
    ["cloze", "🧩 빈칸 채우기"],
    ["blind", "⚡ 백지 대답"],
  ].map(([k, t]) => el("button", { type: "button", class: maskPref === k ? "on" : "", onclick: () => { setPref("qaMaskMode", k); renderCourse(); } }, t)));

  // 영어 입문·기초 전용: 백지 공포 방지 답변 시작 뼈대 칩 (1줄 가로 스크롤로 세로 절약)
  const starterRow = enFnd
    ? el("div", { class: "en-starter-row" },
        el("span", { class: "esr-lb" }, "🛟 뼈대"),
        ...enStarterChips(q.q_ja, q.model_ja).map((st) => el("button", {
          type: "button",
          class: "esr-chip",
          lang: "en",
          title: "눌러서 발음 들어 보기",
          onclick: () => speak(st.replace(/\.+$/, "").trim(), { slow: false }),
        }, st)))
    : null;

  body.className = "step-fill-body";
  put(body,
    qStrip,
    modeBar,
    starterRow,
    speakDrillCard({
      target: q.model_ja,
      reading: q.model_reading || "",
      ko: q.hint_ko || "",
      stageLabel: `내 대답 ${CR.i + 1} / ${list.length}`,
      maskMode: maskPref,
      keys: patKeys,
      limit: 8,
      cleanStage: true,
      canPrev: CR.i > 0,
      onPrev: () => goQaIdx(CR.i - 1),
      onSkip: () => goQaIdx(CR.i + 1),
      onDone: (said, sec, audioUrl) => {
        const jg = judgeSpeech(q.model_ja, said, q.model_reading || "", 68);
        const ok = jg.ok;
        if (ok) { addSpokenCount(1); addScore(8); passFx(); }
        CR.answers[CR.i] = { said, ok };
        saveCR();

        // ---------- 화면 3: 원어민 맞장구 & 피드백 ----------
        const cfReact = coachVideoFrame({
          coach,
          mood: ok ? "smile" : "listen",
          variant: "call",
          subJa: ok && q.reaction_ja ? q.reaction_ja : q.model_ja,
          subKo: ok && q.reaction_ja ? (q.reaction_ko || "") : (q.hint_ko || ""),
          onReplay: () => speak(ok && q.reaction_ja ? q.reaction_ja : q.model_ja),
        });
        if (ok && q.reaction_ja) {
          cfReact.setMood("smile", "speaking");
          speak(q.reaction_ja, { onEnd: () => cfReact.setMood("smile", "") });
        } else {
          speak(q.model_ja);
        }

        const doneSent = el("div");
        if (ok) {
          const dk = mountKaraoke(doneSent, q.model_ja, { reading: q.model_reading || "", keys: patKeys, maskMode: "open" });
          dk.revealAll(true);
        }
        const sp = el("button", { class: "tool" }, "🔊 모범 답변"); sp.onclick = () => speak(q.model_ja, { btn: sp });
        const retryBtn = el("button", { class: "secondary", onclick: () => { stopSpeak(); stopMyAudio(); CR.qaPhase = "answer"; saveCR(); renderCourse(); } }, "↺ 다시 대답");
        const nextBtn = el("button", { class: "primary", style: "margin-top:0", onclick: () => { stopSpeak(); stopMyAudio(); CR.i++; CR.qaPhase = "ask"; saveCR(); renderCourse(); } }, CR.i + 1 < list.length ? "다음 질문 ▶" : "오늘 정리 ▶");

        body.className = "";
        put(body,
          cfReact.el,
          el("div", { class: "card spk-card qa-react-card" },
            el("div", { class: "spk-top" },
              el("span", { class: "spk-stage-tag" }, `일치 ${jg.pct}%`),
              el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, ok ? "✓ 자연스러워요" : "다시 확인"),
              starBtn({ text: q.model_ja, reading: q.model_reading || "", meaning_ko: q.hint_ko || "", kind: "sentence" })),
            ok ? el("div", { class: "spk-stage", style: "min-height:48px;padding:8px 0" }, doneSent) : pronDiff(q.model_ja, said, q.model_reading || "").node,
            LANG === "ja" && q.model_reading ? el("div", { class: "spk-reading" }, q.model_reading) : null,
            el("div", { class: "spk-compare" }, sp),
            pronSelfCheckBar(q.model_ja, audioUrl),
            !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 대답: " + (said || "(무응답)")) : null,
            !ok && said ? altCard(q.model_ja, said, q.hint_ko || q.q_ko, (v) => {
              if (v !== "ok_alt") return;
              CR.answers[CR.i] = { said, ok: true };
              addSpokenCount(1); addScore(5); saveCR();
              cfReact.setMood("smile", "speaking");
              if (q.reaction_ja) { cfReact.setSubtitle(q.reaction_ja, q.reaction_ko || ""); speak(q.reaction_ja); }
              passFx({ vol: 0.12 });
            }) : null),
          el("div", { class: "row-btns step-bottom-bar" }, retryBtn, nextBtn));
      },
    }));
}

function stepTalk(body) {
  const t = CR.pkg.talk;
  put(body, el("div", { class: "card" }, el("div", { class: "lab blue" }, "미니 회화 (3분)"), el("h3", {}, t.title), el("div", { class: "note" }, "목표: " + t.goal),
    el("div", { class: "note tip" }, "오늘 문형과 표현을 3번 쓰면 미션 완료. 끝내기를 누르면 이 화면으로 돌아와요.")),
    el("button", { class: "primary", onclick: () => {
      CR.inTalk = true; saveCR();
      start("talk", "course:" + CR.day, { coursePkg: { talk: CR.pkg.talk, pattern: CR.pkg.pattern, expressions: (CR.pkg.expressions || []).slice(0, 6), words: (CR.pkg.words || []).slice(0, 10) } });
    } }, "회화 시작"),
    el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: nextStep }, "건너뛰기"));
}

async function stepDone(body) {
  put(body, el("div", { class: "card" }, thinkingEl("기록하는 중")));
  try {
    const r = await api("/api/course/complete", { method: "POST", body: JSON.stringify({ n: CR.day, score: CR.score, pass: true }) });
    S.course = r.course; if (r.xp) S.xp = r.xp;
    if (r.vocabAdded > 0) {
      api("/api/vocab/state", { method: "POST", body: "{}" }).then((x) => {
        VB = x;
        SAVED = new Set((x.saved || []).map((i) => i.w));
        SAVED_IDS = new Map((x.saved || []).map((i) => [i.w, i.id]));
      }).catch(() => {});
    }
    renderTop();
    const day = CR.day, score = CR.score, donePkg = CR.pkg;
    const pat = donePkg?.pattern || {};
    const exprs = (donePkg?.expressions || []).slice(0, 5);
    put(body,
      el("div", { class: "card" },
        el("div", { class: "report-top" }, el("div", { class: "stamp g-S" }, "✓"),
          el("div", {}, el("div", { class: "big" }, `${day}회차 완료 🎉`), el("div", { class: "sub" }, `+${score}점 · 이번 주 ${weekStats(S.course).now}/${S.course.perWeek}회${r.blockEnd ? " · 4주 끝! 코스 화면에서 진단을 봐 주세요" : ""}`))),
        r.vocabAdded > 0 ? el("div", { class: "note good", style: "margin-top:8px" }, `📚 오늘 핵심 표현·필수 단어 +${r.vocabAdded}개가 단어장 복습(SRS)에 자동 등록됐어요! 내일부터 단어장 시험·복습에서 다시 만나요.`) : null,
        spokenStatsEl()),
      el("div", { class: "card qa-sum-card" },
        el("div", { class: "lab blue" }, `📋 ${day}회차 오늘 공부한 핵심 정리`),
        pat.form ? el("div", { class: "qa-sum-pat" }, el("b", { lang: LANG }, pat.form), el("span", {}, pat.meaning_ko || "")) : null,
        exprs.length ? el("div", { class: "qa-sum-list" }, exprs.map((e) => {
          const sp = el("button", { type: "button", class: "mini", onclick: () => speak(e.ja, { btn: sp }) }, "🔊");
          return el("div", { class: "qa-sum-row" },
            el("div", { class: "qsr-txt" }, el("b", { lang: LANG }, e.ja), el("span", {}, e.meaning_ko || "")),
            sp,
            starBtn({ text: e.ja, reading: e.reading || "", meaning_ko: e.meaning_ko || "", kind: "vocab" }));
        })) : null),
      el("button", { class: "secondary", style: "width:100%;margin-bottom:8px", onclick: () => openDaySummaryModal(donePkg, day) }, "📄 전체 요약 노트 펼쳐 보기"),
      el("button", { class: "primary", onclick: () => { CR = null; saveCR(); renderCourse(); } }, "코스로 돌아가기"));
    toast(`${day}회차 완료! +${score}`, "gold");
    // 다음 회차 묶음을 미리 만들어 둔다(다음에 바로 시작)
    if (day < S.course.plan.length) api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day + 1 }) }).catch(() => {});
  } catch (e) { put(body, el("div", { class: "err-msg" }, e.message)); }
}

// ---------- 긴 글 읽기 ----------
const UNIT = LANG === "en" ? "단어" : "자";
let R = { genre: "random", topic: "", pace: 0, phase: "idle", reading: null, t0: 0, elapsed: 0, timer: null, answers: [], result: null, loading: false };
function fmtTime(sec) { return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`; }
// ---------- 듣기·읽기 탭: 🎧 듣기 / 📖 읽기 ----------
let RM = localStorage.getItem("readMode") || "listen";
function rmSwitch() {
  return el("div", { class: "seg-sw" }, [["listen", "🎧 듣기"], ["read", "📖 읽기"]].map(([k, t]) =>
    el("button", { class: RM === k ? "on" : "", onclick: () => { RM = k; localStorage.setItem("readMode", k); renderRead(); } }, t)));
}

// 두 목소리: 이름으로 남녀 목소리를 고르고, 하나뿐이면 높낮이로 가른다
function voiceFor(gender) {
  const male = /Keita|Ichiro|Takumi|Daichi|Naoki|Guy|David|Mark|Christopher|Eric|Davis|Tony|Andrew|Brian|Male|男/i;
  const female = /Nanami|Haruka|Ayumi|Mayu|Sayaka|Kyoko|Aria|Jenny|Zira|Samantha|Michelle|Emma|Ava|Female|女/i;
  const re = gender === "m" ? male : female;
  const v = voices.find((x) => re.test(x.name));
  return v || bestVoice();
}
const LS = { phase: "idle", item: null, plays: 0, answers: [], result: null, genre: "random", sub: "random", more: {}, custom: "", moreLoading: false, gen: 0, loading: false, length: getPref("listenLen", "short") };
// 듣기는 진짜 음성 파일(MP3)로 튼다: 폰 화면이 꺼져도 계속 나옴. 못 받으면 브라우저 음성으로
const LA = { id: null, url: null, marks: null, loading: null, failed: null, el: null, timer: null, stopAt: null, onLine: null };
const audioEl = () => (LA.el ||= Object.assign(new Audio(), { preload: "auto" }));
function b64Blob(b64) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: "audio/mpeg" }); }
async function loadListenAudio(item) {
  if (LA.id === item.id && LA.url) return true;
  if (LA.failed === item.id) return false;
  if (LA.loading?.id === item.id) return LA.loading.p;
  const key = `/talk-audio/${LANG}/${item.id}`;
  const p = (async () => {
    try {
      let blob, marks;
      const cache = "caches" in window ? await caches.open("talk-audio").catch(() => null) : null;
      const hit = cache && (await cache.match(key));
      if (hit) { blob = await hit.blob(); marks = JSON.parse(decodeURIComponent(hit.headers.get("x-marks") || "[]")); }
      else {
        const r = await api("/api/listen/audio", { method: "POST", body: JSON.stringify({ lines: item.lines.map((l) => ({ speaker: l.speaker, gender: l.gender, text: l.text })) }) });
        blob = b64Blob(r.mp3); marks = r.marks; if (S.tts) S.tts.used = r.used;
        cache?.put(key, new Response(blob, { headers: { "content-type": "audio/mpeg", "x-marks": encodeURIComponent(JSON.stringify(marks)) } })).catch(() => {});
      }
      if (LA.url) URL.revokeObjectURL(LA.url);
      LA.id = item.id; LA.url = URL.createObjectURL(blob); LA.marks = marks;
      audioEl().src = LA.url;
      return true;
    } catch (e) {
      LA.failed = item.id; console.warn(e);
      if (!IS_REMOTE || /한도|credential|auth|token|실패|Could not load|401|403|500/i.test(String(e?.message || ""))) TTS_BROKEN = true;
      toast("음성 파일을 못 만들어서 브라우저 음성으로 들려줘요 (화면이 꺼지면 멈춰요)");
      return false;
    } finally { LA.loading = null; }
  })();
  LA.loading = { id: item.id, p };
  return p;
}
function listenRate() { const lv = M.LEVELS[pick.level - 1]; return Math.max(0.5, Math.min(2.5, lv.rate * speedMul() * envOf().rate)); }
function audioLineAt(t) { const m = LA.marks || []; let k = -1; for (let i = 0; i < m.length; i++) if (t >= m[i].start - 0.05) k = i; return k; }
function audioStop() { const a = LA.el; if (a) a.pause(); clearInterval(LA.timer); LA.timer = null; }
// 대본 전체(item.lines) 중 from 줄부터. only 면 그 줄만
function audioPlay(item, from, onLine, only) {
  const a = audioEl();
  LS.gen++;
  stopSpeak();
  if (AP.playing) plPause();
  audioStop();
  noiseOn();
  a.currentTime = LA.marks[from]?.start || 0;
  a.playbackRate = listenRate();
  a.defaultPlaybackRate = a.playbackRate;
  LA.stopAt = only ? LA.marks[from].end + 0.05 : null;
  LA.onLine = onLine;
  let last = -2;
  const tick = () => {
    if (LA.stopAt != null && a.currentTime >= LA.stopAt) { audioStop(); noiseOff(); onLine?.(-1); return; }
    const k = audioLineAt(a.currentTime);
    if (k !== last) { last = k; onLine?.(k); }
  };
  a.onended = () => { clearInterval(LA.timer); noiseOff(); onLine?.(-1); };
  a.play().catch((e) => { toast("재생을 시작하지 못했어요. 한 번 더 눌러 주세요"); console.warn(e); });
  LA.timer = setInterval(tick, 200);
  tick();
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: item.title_ko || "듣기", artist: LANG === "en" ? "영어 듣기" : "일본어 듣기", album: item.genreName || "" });
    const jump = (d) => { const k = Math.max(0, Math.min(LA.marks.length - 1, audioLineAt(a.currentTime) + d)); a.currentTime = LA.marks[k].start; };
    for (const [act, fn] of [["play", () => a.play()], ["pause", () => a.pause()], ["previoustrack", () => jump(-1)], ["nexttrack", () => jump(1)],
      ["seekbackward", () => (a.currentTime = Math.max(0, a.currentTime - 5))], ["seekforward", () => (a.currentTime = a.currentTime + 5)]])
      try { navigator.mediaSession.setActionHandler(act, fn); } catch {}
  }
}
// 듣기 화면의 재생: Google 음성 파일(기본)이 있으면 그걸로, 없으면 받아 오고, 못 받거나 브라우저 설정이면 브라우저 음성
async function playItem(item, from, onLine, only, btn) {
  if (!useGoogleTts()) return playLines(only ? [item.lines[from]] : item.lines, only ? 0 : from, only ? null : onLine);
  if (LA.id === item.id && LA.url) return audioPlay(item, from, onLine, only);
  if (LA.failed !== item.id) {
    const t = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = "음성 준비 중…"; }
    const ok = await loadListenAudio(item);
    if (btn) { btn.disabled = false; btn.textContent = t; }
    if (ok) return audioPlay(item, from, onLine, only);
  }
  playLines(only ? [item.lines[from]] : item.lines, only ? 0 : from, only ? null : onLine);
}

// 다화자 대본 재생(토익 Part 3/4 · AI 영상 대본): Google Neural2 다화자 MP3 + Cache API + 브라우저 자동 폴백
async function playMultiLines(lines, cacheId, onLine, btn) {
  if (!lines?.length) return;
  if (!useGoogleTts()) return playLines(lines, 0, onLine);
  const item = { id: cacheId, lines, title_ko: "대화 듣기", genreName: "" };
  if (LA.id === item.id && LA.url) return audioPlay(item, 0, onLine, false);
  const reqGen = ++LS.gen;
  if (LA.failed !== item.id) {
    const t = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = "음성 준비 중…"; }
    const ok = await loadListenAudio(item);
    if (btn) { btn.disabled = false; btn.textContent = t; }
    if (reqGen !== LS.gen) return;
    if (ok) return audioPlay(item, 0, onLine, false);
  }
  if (reqGen !== LS.gen) return;
  playLines(lines, 0, onLine);
}

function playLines(lines, from = 0, onLine) {
  LS.gen++;
  audioStop();
  const gen = LS.gen;
  stopSpeak();
  if (AP.playing) plPause();
  const vm = voiceFor("m"), vf = voiceFor("f");
  const same = vm === vf;
  noiseOn();
  const lv = M.LEVELS[pick.level - 1];
  let i = from;
  const next = () => {
    if (gen !== LS.gen) return;
    if (i >= lines.length) { noiseOff(); onLine?.(-1); return; }
    const l = lines[i];
    const u = new SpeechSynthesisUtterance(l.text);
    const v = l.gender === "m" ? vm : vf; if (v) u.voice = v;
    u.lang = SPEECH;
    u.rate = Math.max(0.5, Math.min(2.6, (lv.rate + Number(localStorage.getItem("rateAdj") || 0)) * speedMul() * envOf().rate));
    u.pitch = envOf().pitch * (same ? (l.gender === "m" ? 0.78 : 1.22) : 1);
    const k = i;
    u.onstart = () => onLine?.(k);
    u.onend = () => { if (gen !== LS.gen) return; i++; setTimeout(next, 250); };
    u.onerror = () => { if (gen !== LS.gen) return; i++; next(); };
    speechSynthesis.speak(u);
  };
  next();
}
function stopLines() { LS.gen++; stopSpeak(); audioStop(); noiseOff(); }

function renderListen(root) {
  if (LS.phase === "idle" && S.listening && !LS.item) { LS.item = S.listening; LS.phase = "ready"; }
  const hist = S.listenings || [];
  if (LS.phase === "play" || LS.phase === "quiz") return listenPlay(root);
  if (LS.phase === "result") return listenResult(root);
  const okRate = hist.length ? Math.round((hist.reduce((n, x) => n + x.correct, 0) / hist.reduce((n, x) => n + x.total, 0)) * 100) : null;
  put(root, rmSwitch(),
    el("div", { class: "card" }, el("div", { class: "read-best" },
      el("div", {}, el("span", {}, "들은 것"), el("b", {}, `${hist.length}편`)),
      el("div", {}, el("span", {}, "정답률"), el("b", {}, okRate == null ? "-" : `${okRate}%`))),
      el("div", { class: "level-desc" }, "자막 없이 듣고 문제를 푼 뒤 대본을 봐요. 적게 듣고 맞힐수록 점수가 높아요. 속도·배경 소리는 상단 ⚙️ 설정에서 언제든 바꿀 수 있어요.")),
    el("div", { class: "h" }, "들을 거리"),
    el("div", { class: "gen-grid pick-grid" }, [{ key: "random", name: "아무거나" }, ...(S.listenGenres || [])].map((g) =>
      el("button", { class: "gen tile" + (LS.genre === g.key ? " picked" : ""), onclick: () => { LS.genre = g.key; LS.sub = "random"; renderRead(); } }, el("b", {}, g.name), el("span", {}, LS.genre === g.key ? "✓ 골랐어요" : ""), el("i", { class: "tile-emoji" }, { random: "🎲", talk2: "🗣️", phone: "📞", announce: "📢", news: "📺", interview: "🎙️", chat: "☕" }[g.key] || "🎧")))),
    (() => {
      const g = (S.listenGenres || []).find((x) => x.key === LS.genre);
      if (!g?.subs) return null;
      // 예시 목록 + AI 가 새로 만든 상황(🔄로 계속 더) + 직접 적기
      const extra = (LS.more[g.key] ||= []);
      const all = [...extra, ...g.subs];
      const picked = all.find((x) => x.key === LS.sub);
      const moreB = el("button", { class: "chip more", disabled: LS.moreLoading, onclick: async () => {
        LS.moreLoading = true; renderRead();
        try { const r = await api("/api/listen/more", { method: "POST", body: JSON.stringify({ genre: g.key, shown: all.map((x) => x.name) }) }); LS.more[g.key] = [...r.items, ...extra]; } catch (e) { toast(e.message); }
        LS.moreLoading = false; renderRead();
      } }, LS.moreLoading ? "만드는 중…" : "🔄 다른 상황 더");
      const own = el("input", { class: "paste-title", placeholder: "직접 적기: 예) 동물병원 접수 창구, 성우 ○○ 인터뷰", value: LS.custom || "" });
      own.addEventListener("input", () => { LS.custom = own.value; LS.sub = own.value.trim() ? "custom" : "random"; document.querySelectorAll("#view-read .sub-chips .chip").forEach((c) => c.classList.toggle("on", c.dataset.k === LS.sub)); });
      return [el("div", { class: "h" }, `${g.name}: 장소·상황 (AI가 얼마든지 더 만들어요)`),
        el("div", { class: "chips sub-chips" }, [{ key: "random", name: "아무거나(AI가 새로)" }, ...all].map((sb) => el("button", { class: "chip" + (LS.sub === sb.key ? " on" : ""), "data-k": sb.key, title: sb.hint || "", onclick: () => { LS.sub = sb.key; LS.custom = ""; renderRead(); } }, sb.name)), moreB),
        own,
        el("div", { class: "level-desc" }, "실제 사람·작품·사건을 적으면 웹에서 사실을 찾아보고 만들어요. 뉴스도 실제 최근 소식으로 만들어요."),
        picked ? el("div", { class: "level-desc" }, picked.hint || "") : null];
    })(),
    el("div", { class: "h" }, "길이"),
    el("div", { class: "chips" }, Object.entries(S.listenLengths || {}).map(([k, v]) => el("button", { class: "chip" + (LS.length === k ? " on" : ""), onclick: () => { LS.length = k; setPref("listenLen", k); renderRead(); } }, v.name))),
    ["long", "xl"].includes(LS.length) ? el("div", { class: "level-desc" }, "긴 것은 만드는 데 1분쯤 걸려요. 들을 때 인물 이름을 누르면 그 줄부터 다시 들을 수 있어요.") : null,
    el("div", { class: "h" }, "단계 (홈과 같음)"),
    el("div", { class: "levels" }, M.LEVELS.map((l) => el("button", { class: pick.level === l.n ? "on" : "", onclick: () => { setLevel(l.n); renderRead(); } }, l.n))),
    el("div", { class: "level-desc" }, M.LEVELS[pick.level - 1].name),
    LS.phase === "ready" && LS.item
      ? el("div", { class: "ready-pair" },
          el("button", { class: "primary", onclick: () => { LS.phase = "play"; LS.plays = 0; LS.answers = []; LS.revealed = new Set(); renderRead(); } }, `이어서 듣기: ${LS.item.title_ko}`),
          el("button", { class: "ghost", disabled: LS.loading, onclick: fetchListening }, LS.loading ? "새로 만드는 중…" : "위에서 고른 대로 새로 만들기"),
          el("div", { class: "hint-line" }, `지난번에 만들어 두고 아직 안 푼 듣기예요 (${LS.item.genreName || ""}). 새로 만들어도 아래 「만들어 둔 듣기」에 남아요.`))
      : el("button", { class: "primary", disabled: LS.loading, onclick: fetchListening }, LS.loading ? (listenNeedsFacts() ? "사실을 찾아보고 만드는 중… (1분쯤)" : `들을 거리를 만드는 중… (${{ short: "15초", mid: "30초", long: "1분", xl: "1~2분" }[LS.length] || "15초"}쯤)`) : "새 듣기 받기"),
    libList());
}
// 직접 적은 주제와 뉴스·화제는 서버가 먼저 웹에서 사실을 찾아봄(시간이 더 걸림)
function listenNeedsFacts() {
  return (LS.sub === "custom" && !!LS.custom.trim()) || LS.genre === "news" || LS.sub === "요즘 화제";
}
// 실제 자료로 만든 글·대본에 붙는 표시와 출처
function factNote(x) {
  return x?.grounded ? el("div", { class: "fact-note" }, "🔎 실제 자료를 찾아보고 만들었어요. 문장은 공부용으로 새로 쓴 것이라 실제 발언 그대로는 아니에요.") : null;
}
function factSources(x) {
  if (!x?.grounded || !x.sources?.length) return null;
  return [el("div", { class: "h" }, "확인한 자료"),
    el("div", { class: "card fact-src" }, x.sources.map((s) => el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, s.title || s.url)))];
}
// 만들어 둔 듣기: 눌러서 다시 듣고 다시 풀기
const LEN_NAME = { short: "1분", mid: "3분", long: "5분", xl: "10분" };
function libList() {
  const lib = S.listenLib || [];
  if (!lib.length) return null;
  const shown = LS.libAll ? lib : lib.slice(0, 8);
  return [el("div", { class: "h" }, `만들어 둔 듣기 ${lib.length}편 · 눌러서 다시 듣기`),
    el("div", { class: "rec-list" }, shown.map((e) => {
      const g = e.best == null ? "N" : e.best === e.total ? "S" : e.best >= e.total - 1 ? "A" : "C";
      const del = el("button", { class: "mini lib-del", title: "보관함에서 지우기", onclick: async (ev) => {
        ev.stopPropagation();
        if (!confirm(`「${e.title_ko}」를 보관함에서 지울까요?`)) return;
        try { const r = await api("/api/listen/delete", { method: "POST", body: JSON.stringify({ id: e.id }) }); S.listenLib = r.listenLib; if (LS.item?.id === e.id) { LS.item = null; LS.phase = "idle"; S.listening = null; } renderRead(); } catch (err) { toast(err.message); }
      } }, "🗑");
      return el("div", { class: "rec lib-item", role: "button", tabindex: "0", onclick: () => openLib(e.id) },
        el("div", { class: `stamp sm g-${g}` }, e.best == null ? "새" : `${e.best}`),
        el("div", { class: "mid" }, el("b", {}, e.title_ko),
          el("span", {}, `${e.genreName} · ${LEN_NAME[e.length] || ""} · ${e.level}단계 · ${e.date.slice(5).replace("-", "/")}${e.tries ? ` · ${e.tries}번 풂` : " · 아직 안 풂"}`)),
        del);
    })),
    lib.length > 8 ? el("button", { class: "chip more", style: "margin-top:8px", onclick: () => { LS.libAll = !LS.libAll; renderRead(); } }, LS.libAll ? "접기" : `${lib.length - 8}편 더 보기`) : null];
}
async function openLib(id) {
  if (LS.opening) return;
  LS.opening = true;
  try {
    const r = await api("/api/listen/open", { method: "POST", body: JSON.stringify({ id }) });
    LS.item = r.listening; S.listening = r.listening; LS.phase = "play"; LS.plays = 0; LS.answers = []; LS.revealed = new Set(); if (r.listenLib) S.listenLib = r.listenLib; LS.result = null;
  } catch (e) { toast(e.message); }
  LS.opening = false;
  if (currentView === "read") renderRead();
}
async function fetchListening() {
  LS.loading = true; renderRead();
  try {
    const r = await api("/api/listen/new", { method: "POST", body: JSON.stringify({ level: pick.level, genre: LS.genre, length: LS.length, sub: LS.sub,
      custom: LS.sub === "custom" && LS.custom.trim() ? { name: LS.custom.trim(), hint: "", typed: true } : (LS.more[LS.genre] || []).find((x) => x.key === LS.sub) || null }) });
    LS.item = r.listening; S.listening = r.listening; LS.phase = "play"; LS.plays = 0; LS.answers = []; LS.revealed = new Set(); if (r.listenLib) S.listenLib = r.listenLib;
  } catch (e) { toast(e.message); }
  LS.loading = false;
  if (currentView === "read") renderRead();
}
function listenPlay(root) {
  const x = LS.item;
  LS.revealed ||= new Set();
  const rows = x.lines.map((l, i) => el("div", { class: "ls-line " + (l.gender === "m" ? "m" : "f") },
    el("span", { class: "ls-who", title: "여기부터 듣기", onclick: () => { if (!LS.plays) LS.plays = 1; playItem(x, i, mark); } }, "▸ " + l.speaker),
    el("span", { class: "ls-text" + (LS.revealed.has(i) ? "" : " hidden"), lang: LANG, onclick: (e) => { LS.revealed.add(i); e.target.classList.remove("hidden"); } }, l.text)));
  const prog = el("div", { class: "note" }, `${x.lines.length}줄`);
  const mark = (k) => { rows.forEach((r, i) => r.classList.toggle("now", i === k)); if (k >= 0) { prog.textContent = `${k + 1} / ${x.lines.length}줄`; if (x.lines.length > 12) rows[k].scrollIntoView({ block: "center", behavior: "smooth" }); } };
  const playB = el("button", { class: "primary big-play" }, LS.plays ? `▶ 다시 듣기 (${LS.plays + 1}번째)` : "▶ 듣기 시작");
  playB.onclick = () => { LS.plays++; const t = `▶ 다시 듣기 (${LS.plays + 1}번째)`; playItem(x, 0, mark, false, playB).then(() => { playB.textContent = t; }); };
  loadListenAudio(x); // 미리 받아 둠
  const stopB = el("button", { class: "secondary" }, "⏹ 멈춤"); stopB.onclick = () => { stopLines(); mark(-1); };
  const quiz = LS.phase === "quiz";
  let quizNodes = null;
  if (quiz) {
    const submitB = el("button", { class: "primary", disabled: LS.answers.filter((a) => a != null).length < x.questions.length }, "채점하기");
    submitB.onclick = () => submitListenUI(submitB);
    const qCards = x.questions.map((q, qi) => {
      const btns = q.choices.map((c, ci) => el("button", { class: "choice" + (LS.answers[qi] === ci ? " on" : "") }, `${"①②③④"[ci]} ${c}`));
      btns.forEach((b, ci) => {
        b.onclick = () => {
          LS.answers[qi] = ci;
          btns.forEach((x2, j) => x2.classList.toggle("on", j === ci));
          submitB.disabled = LS.answers.filter((a) => a != null).length < x.questions.length;
        };
      });
      return el("div", { class: "card q" }, el("div", { class: "q-t" }, `${qi + 1}. ${q.q_ko}`), btns);
    });
    quizNodes = [qCards, submitB];
  }
  put(root, rmSwitch(),
    el("div", { class: "read-head" }, el("div", {}, el("span", { class: "rd-genre" }, `${x.genreName} · ${x.level}단계`), el("h2", {}, x.title_ko))),
    el("div", { class: "task", style: "margin-left:0" }, "상황: " + x.situation_ko),
    factNote(x),
    el("div", { class: "row-btns" }, playB, stopB), prog,
    el("div", { class: "card ls-box" }, el("div", { class: "note", style: "margin-bottom:6px" }, "자막은 가려져 있어요. 정 모르겠으면 줄을 눌러 보세요."), rows),
    !quiz ? el("button", { class: "primary", disabled: false, onclick: () => { if (!LS.plays) { toast("먼저 한 번 들어 보세요"); return; } stopLines(); LS.phase = "quiz"; renderRead(); } }, "다 들었어요 → 문제 풀기") : null,
    quizNodes);
}
async function submitListenUI(btn) {
  if (LS.submitting) return;
  LS.submitting = true;
  if (btn) btn.disabled = true;
  stopLines();
  try {
    const r = await api("/api/listen/submit", { method: "POST", body: JSON.stringify({ id: LS.item.id, answers: LS.answers, plays: LS.plays }) });
    LS.result = r; LS.phase = "result"; S.listening = null;
    if (r.listenLib) S.listenLib = r.listenLib;
    S.listenings = [...(S.listenings || []), r.result]; S.xp = r.xp; S.todayXp = r.todayXp; renderTop();
    renderRead();
  } catch (e) {
    toast(e.message);
    if (btn) btn.disabled = false;
  } finally {
    LS.submitting = false;
  }
}
function listenResult(root) {
  const x = LS.item, R2 = LS.result, res = R2.result;
  const rows = x.lines.map((l, i) => {
    const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => playItem(x, i, null, true);
    const out = el("span", { class: "match" });
    const sh = el("button", { class: "mini", onclick: () => shadowing(l.text, sh, out) }, "🎙");
    return el("div", { class: "ls-line open " + (l.gender === "m" ? "m" : "f") }, el("span", { class: "ls-who" }, l.speaker),
      el("div", { class: "ls-body" }, el("span", { class: "ls-text", lang: LANG }, l.text), el("div", { class: "model-tools" }, sp, sh, starBtn({ text: l.text, kind: "sentence" }), out)));
  });
  const allB = el("button", { class: "secondary" }, "▶ 대본 보며 전체 듣기"); allB.onclick = () => playItem(x, 0, (k) => rows.forEach((r, i) => r.classList.toggle("now", i === k)), false, allB);
  put(root, rmSwitch(),
    el("div", { class: "card" }, el("div", { class: "report-top" }, el("div", { class: `stamp txt ${res.correct === res.total ? "g-S" : res.correct >= res.total - 1 ? "g-A" : "g-C"}` }, `${res.correct}/${res.total}`),
      el("div", {}, el("div", { class: "big" }, `+${res.score}점`), el("div", { class: "sub" }, `${res.plays}번 듣고 풀었어요 · ${x.title_ko}`)))),
    el("div", { class: "h" }, "해설"),
    R2.answers.map((a, i) => el("div", { class: "card q" }, el("div", { class: "q-t" }, `${a.ok ? "⭕" : "❌"} ${i + 1}. ${x.questions[i].q_ko}`),
      el("div", { class: "note" }, `정답 ${"①②③④"[a.answer]} ${x.questions[i].choices[a.answer]}` + (a.ok ? "" : ` · 내 답 ${"①②③④"[a.mine] || "-"}`)), el("div", { class: "note tip" }, a.explain_ko))),
    el("div", { class: "h" }, "대본 (줄마다 🔊 다시 듣기 · 🎙 따라 말하기 · ☆ 저장)"),
    allB, el("div", { class: "card ls-box" }, rows),
    el("div", { class: "h" }, "들을 때 막힐 만한 말"), el("div", { class: "hard" }, (R2.vocab || []).map(hardEl)),
    factSources(x),
    el("button", { class: "primary", style: "margin-top:12px", onclick: () => { stopLines(); LS.phase = "idle"; LS.item = null; LS.result = null; renderRead(); } }, "다음 듣기"));
}

function renderRead() {
  const root = $("#view-read");
  holdScroll(root, RM === "listen" ? `listen-${LS.phase}` : `read-${R.phase}`);
  if (RM === "listen") { renderListen(root); if (LS.phase !== "idle" && LS.phase !== "ready") root.prepend(backBar(LS.item?.title_ko || "듣기", goBack)); return; }
  if (!R.reading && S.reading && R.phase === "idle") { R.reading = S.reading; R.phase = "ready"; }
  clearInterval(R.timer);
  if (R.phase !== "idle" && R.phase !== "ready") setTimeout(() => { if (!root.querySelector(".back-bar")) root.prepend(backBar(R.reading?.title_ja || "읽기", goBack)); }, 0);
  if (R.phase === "reading") return renderReading(root);
  if (R.phase === "quiz") return renderQuiz(root);
  if (R.phase === "result") return renderReadResult(root);

  const hist = S.readings || [];
  const good = hist.filter((x) => x.acc >= 0.8);
  const best = good.length ? Math.max(...good.map((x) => x.cpm)) : null;
  const last = hist.slice(-8).reverse();
  put(root, rmSwitch(),
    el("div", { class: "card" },
      el("div", { class: "read-best" },
        el("div", {}, el("span", {}, "내 최고 속도 (정답 80% 이상)"), el("b", {}, best ? `${best}${UNIT}/분` : "-")),
        el("div", {}, el("span", {}, "읽은 글"), el("b", {}, `${hist.length}편`))),
      el("div", { class: "level-desc" }, LANG === "en" ? "원어민 평균 묵독은 분당 200~250단어예요. 처음엔 60~100단어도 충분해요. 정답률이 낮으면 점수가 크게 깎여요." : "일본인 평균 묵독은 대략 500~600자/분이에요. 정답률이 낮으면 점수가 크게 깎여요.")),
    el("div", { class: "h" }, "장르"),
    el("div", { class: "chips" }, [{ key: "random", name: "아무거나" }, ...M.READ_GENRES].map((g) =>
      el("button", { class: "chip" + (R.genre === g.key ? " on" : ""), onclick: () => { R.genre = g.key; renderRead(); } }, g.name))),
    (() => {
      const own = el("input", { class: "paste-title", placeholder: LANG === "en" ? "주제 직접 적기: 예) Taylor Swift" : "주제 직접 적기: 예) 오타니 쇼헤이", value: R.topic || "" });
      own.addEventListener("input", () => { R.topic = own.value; });
      return [own, el("div", { class: "level-desc" }, "안 적어도 돼요. 실제 사람·작품·사건을 적으면 웹에서 사실을 찾아보고 써요. " + (LANG === "en" ? "기사는 안 적어도 실제 소식으로 만들어요." : "뉴스 기사와 제도 설명은 안 적어도 실제 내용으로 만들어요."))];
    })(),
    el("div", { class: "h" }, "단계 (홈과 같음)"),
    el("div", { class: "levels" }, M.LEVELS.map((l) => el("button", { class: pick.level === l.n ? "on" : "", onclick: () => { setLevel(l.n); renderRead(); } }, l.n))),
    el("div", { class: "level-desc" }, `본문 약 ${M.READ_LEN[pick.level - 1]}${UNIT}`),
    el("div", { class: "h" }, "읽는 방식"),
    el("div", { class: "chips" }, (LANG === "en" ? [[0, "내 속도로"], ["aloud", "🎤 소리 내어 읽기"], [80, "페이스 80단어/분"], [120, "페이스 120단어/분"], [160, "페이스 160단어/분"], [220, "페이스 220단어/분"]] : [[0, "내 속도로"], ["aloud", "🎤 소리 내어 읽기"], [400, "페이스 400자/분"], [550, "페이스 550자/분"], [700, "페이스 700자/분"], [900, "페이스 900자/분"]]).map(([v, t]) =>
      el("button", { class: "chip" + (R.pace === v ? " on" : ""), onclick: () => { R.pace = v; renderRead(); } }, t))),
    el("div", { class: "level-desc" }, R.pace === "aloud"
      ? "소리 내어 읽기: 노래방처럼 읽은 곳이 칠해지고, 지금 문장 아래에 내가 읽은 말이 떠요. 4초 넘게 막힌 낱말은 빨갛게 표시돼서 끝나고 읽는 법과 뜻을 알려 주고 약점 노트에 담아요."
      : "페이스: 정해진 속도로 문장이 하나씩 밝아져요. 눈이 따라가며 집중을 붙잡는 연습이에요."),
    R.phase === "ready" && R.reading
      ? el("div", { class: "ready-pair" },
          el("button", { class: "primary", onclick: beginReading }, `이어서 읽기: ${R.reading.title_ja || ""} (${R.reading.chars}${UNIT})`),
          el("button", { class: "ghost", disabled: R.loading, onclick: fetchReading }, R.loading ? "새로 만드는 중…" : "위에서 고른 대로 새 글 만들기"),
          el("div", { class: "hint-line" }, "지난번에 만들어 두고 아직 안 읽은 글이에요. 새로 만들면 이건 사라져요."))
      : el("button", { class: "primary", disabled: R.loading, onclick: fetchReading }, R.loading ? (readNeedsFacts() ? "사실을 찾아보고 쓰는 중… (1분쯤)" : "글을 만드는 중… (20초쯤)") : "새 글 받기"),
    last.length ? [el("div", { class: "h" }, "최근 기록"), el("div", { class: "rec-list" }, last.map((r) =>
      el("div", { class: "rec" }, el("div", { class: `stamp sm g-${r.acc >= 1 ? "S" : r.acc >= 0.8 ? "A" : r.acc >= 0.6 ? "B" : "C"}` }, `${r.correct}`),
        el("div", { class: "mid" }, el("b", { lang: LANG }, r.title), el("span", {}, `${r.date} · ${r.genreName} · ${r.chars}${UNIT} · ${fmtTime(r.seconds)}${r.pace === "aloud" ? " · 소리 내어" : r.pace ? " · 페이스" : ""}`)),
        el("div", { class: "sc" }, `${r.cpm}${UNIT}/분`))))] : null);
}
function readNeedsFacts() {
  return !!(R.topic || "").trim() || ["news", "article", "explain"].includes(R.genre);
}
async function fetchReading() {
  R.loading = true; renderRead();
  try {
    const r = await api("/api/read/new", { method: "POST", body: JSON.stringify({ level: pick.level, genre: R.genre, topic: (R.topic || "").trim() }) });
    R.reading = r.reading; S.reading = r.reading; R.phase = "ready";
  } catch (e) { toast(e.message); }
  R.loading = false;
  if (currentView === "read") renderRead();
}
function beginReading() {
  R.phase = "reading"; R.answers = []; R.t0 = Date.now();
  renderRead();
}
function splitSentences(text) {
  return text.split(/\n{2,}/).map((para) => para.match(/[^。！？!?.]+[。！？!?.」』）)"']*\s*|[^。！？!?.]+$/g) || [para]);
}
function renderReading(root) {
  if (R.pace === "aloud") return renderAloud(root);
  const r = R.reading;
  const paras = splitSentences(r.text_ja);
  const spans = [];
  const body = el("div", { class: "read-text" + (R.pace ? " paced" : ""), lang: LANG }, paras.map((ss) =>
    el("p", {}, ss.map((t) => { const sp = el("span", {}, t); spans.push({ sp, len: t.replace(/\s/g, "").length }); return sp; }))));
  const clock = el("b", { class: "clock" }, "0:00");
  put(root,
    el("div", { class: "read-head" }, el("div", {}, el("span", { class: "rd-genre" }, r.genreName), el("h2", { lang: LANG }, r.title_ja)), clock),
    body,
    el("button", { class: "primary sticky-done", onclick: () => { R.elapsed = (Date.now() - R.t0) / 1000; R.phase = "quiz"; renderRead(); window.scrollTo(0, 0); root.scrollTop = 0; } }, "다 읽었어요 → 문제 풀기"));
  // 페이스: 누적 글자 수가 경과 시간 × 속도에 닿은 문장까지 밝힘
  let acc = 0;
  const ends = spans.map((s) => (acc += s.len));
  R.timer = setInterval(() => {
    const sec = (Date.now() - R.t0) / 1000;
    clock.textContent = fmtTime(sec);
    if (!R.pace) return;
    const reach = (sec * R.pace * (LANG === "en" ? 5.5 : 1)) / 60;
    spans.forEach((s, i) => {
      const start = i ? ends[i - 1] : 0;
      s.sp.className = ends[i] <= reach ? "past" : start <= reach ? "now" : "";
    });
    const now = body.querySelector(".now");
    if (now && now !== R.lastNow) { R.lastNow = now; now.scrollIntoView({ block: "center", behavior: "smooth" }); }
  }, 250);
}
// ---------- 소리 내어 읽기: 한 문장씩 ----------
// 서버가 글을 문장으로 나누고 낱말마다 읽는 법(후리가나)과 뜻을 붙여 준다(/api/read/ruby).
// 내가 읽은 말을 그 문장의 한자 표기와 가나 읽기 둘 다와 견줘서, 더 많이 맞는 쪽으로 진행 위치를 잡는다.
const normJa = (s) => normJaStr(s);
// 앞에서부터 맞춘 글자/단어 수(순서를 지키며 최대 maxSkip개 건너뛰기 허용)
function prefixMatch(target, heard, maxSkip = 3) {
  let p = 0, hit = 0;
  for (const c of heard) {
    const end = Math.min(target.length, p + maxSkip + 1);
    for (let j = p; j < end; j++) if (target[j] === c) { p = j + 1; hit++; break; }
  }
  return { pos: p, hit };
}

// 일본어 소리 내어 읽기용 발음 통일(같은 소리의 조사·가나 표기 흔들림 보정)
const jaPhoneticNorm = (s) => normJaStr(s)
  .replace(/づ/g, "ず").replace(/ぢ/g, "じ").replace(/を/g, "お")
  .replace(/は/g, "わ").replace(/へ/g, "え").replace(/ゐ/g, "い").replace(/ゑ/g, "え");

// 일본어 소리 내어 읽기 전용 매처:
// 기본 5글자 앞 탐색 + 한자/숫자/외래어 1단어가 통째로 다르게 인식돼도 다음 '연속 2글자' 앵커로 복구해 중간에서 멈추지 않음
function aloudMatchJa(target, heard) {
  let p = 0, hit = 0;
  for (let i = 0; i < heard.length && p < target.length; i++) {
    const c = heard[i];
    const end = Math.min(target.length, p + 6);
    let found = -1;
    for (let j = p; j < end; j++) if (target[j] === c) { found = j; break; }
    if (found >= 0) { p = found + 1; hit++; continue; }
    // 4~12글자짜리 한자·숫자·가타카나 오인식 구간을 건너뛰는 2글자 연속 앵커 복구
    if (i + 1 < heard.length) {
      const pair = heard.slice(i, i + 2);
      const jumpLim = Math.min(target.length, p + 14);
      const idx = target.indexOf(pair, p);
      if (idx >= 0 && idx + 2 <= jumpLim) {
        p = idx + 2;
        hit += 2;
        i++;
      }
    }
  }
  return { pos: p, hit };
}

function renderAloud(root) {
  const r = R.reading;
  if (R.rubyId !== r.id) { R.ruby = null; R.al = null; R.lastAloudAudio = null; }
  if (!R.ruby) {
    put(root, el("div", { class: "card" }, thinkingEl("문장마다 읽는 법(후리가나)을 붙이는 중 (10~20초)")));
    if (R.rubyLoading === r.id) return;
    R.rubyLoading = r.id;
    api("/api/read/ruby", { method: "POST", body: JSON.stringify({ id: r.id }) })
      .then((x) => { R.ruby = x.sentences; R.rubyId = r.id; R.al = { i: 0, results: [], queue: null, started: 0, furi: false }; if (R.phase === "reading") renderRead(); })
      .catch((e) => { toast(e.message); R.pace = 0; renderRead(); }).finally(() => { R.rubyLoading = null; });
    return;
  }
  const A = R.al;
  const order = A.queue || R.ruby.map((_, i) => i); // 막힌 문장만 다시 읽을 때는 queue
  if (A.i >= order.length) return renderAloudSummary(root);
  const si = order[A.i];
  const s = R.ruby[si];
  // 문장을 낱말 조각으로: 후리가나가 있는 낱말은 ruby, 나머지는 글자
  const pieces = [];
  let rest = s.ja;
  const words = [...s.words].filter((w) => w.w && s.ja.includes(w.w));
  while (rest) {
    let best = null;
    for (const w of words) { const k = rest.indexOf(w.w); if (k >= 0 && (!best || k < best.k || (k === best.k && w.w.length > best.w.w.length))) best = { k, w }; }
    if (!best) { [...rest].forEach((c) => pieces.push({ t: c })); break; }
    [...rest.slice(0, best.k)].forEach((c) => pieces.push({ t: c }));
    pieces.push({ t: best.w.w, r: best.w.r, m: best.w.m });
    rest = rest.slice(best.k + best.w.w.length);
  }
  // 진행 위치 계산용: 조각마다 한자 표기 길이와 가나 길이
  const spans = pieces.map((p) => {
    const node = p.r ? el("ruby", { title: p.m || "" }, p.t, el("rt", {}, p.r)) : el("span", {}, p.t);
    if (p.r) node.onclick = () => { node.classList.add("show"); toast(`${p.t}（${p.r}） ${p.m || ""}`); markWord(p); };
    return { p, node, jaLen: normJa(p.t).length, kanaLen: normJa(LANG === "en" ? p.t : p.r || p.t).length };
  });
  const jaStr = normJa(s.ja), kanaStr = LANG === "en" ? jaStr : normJa(spans.map((x) => x.p.r || x.p.t).join(""));
  const jaPhon = LANG === "ja" ? jaPhoneticNorm(s.ja) : "";
  const kanaPhon = LANG === "ja" ? jaPhoneticNorm(spans.map((x) => x.p.r || x.p.t).join("")) : "";
  // 일본어: 문장 속 한자 낱말 -> 히라가나 맵(음성 인식이 한자·가나 섞어 돌려줘도 정확히 비교)
  const wordMap = LANG === "ja"
    ? words.filter((w) => w.w && w.r && normJa(w.w) !== normJa(w.r))
        .map((w) => [normJa(w.w), normJa(w.r)])
        .sort((a, b) => b[0].length - a[0].length)
    : [];
  const enTarget = LANG === "en" ? normEnTokens(s.ja) : [];
  const sentEl = el("div", { class: "al-sent" + (A.furi ? " furi" : ""), lang: LANG }, spans.map((x) => x.node));
  const heardEl = el("div", { class: "al-heard", lang: LANG }, "🎤 마이크를 누르고 이 문장을 읽어 주세요");
  const bar = el("i");
  const prevS = A.i > 0 ? R.ruby[order[A.i - 1]].ja : "";
  const nextS = A.i + 1 < order.length ? R.ruby[order[A.i + 1]].ja : "";
  const micB = el("button", { class: "mic" }, "🎤");
  const furiB = el("button", { class: "tool" + (A.furi ? " on" : "") , onclick: () => { A.furi = !A.furi; sentEl.classList.toggle("furi", A.furi); furiB.classList.toggle("on", A.furi); } }, "후리가나");
  const listenB = el("button", { class: "tool" }, "🔊 들어 보기"); listenB.onclick = () => { if (rec) rec.stop(); speak(s.ja, { btn: listenB }); };
  const myPlaySlot = el("span", { style: "display:inline-flex" });
  const renderMyPlay = () => { myPlaySlot.replaceChildren(...(R.lastAloudAudio ? [myAudioBtn(R.lastAloudAudio, "🎙 방금 내 발음")] : [])); };
  renderMyPlay();
  const clock = el("b", { class: "clock" }, fmtTime(A.started ? (Date.now() - A.started) / 1000 : 0));
  let heard = "", lastMove = Date.now(), best = 0, bestCov = 0, stuckShown = new Set();
  const res = (A.results[si] ||= { ok: false, stuck: [], tries: 0 });
  const doneNextB = el("button", { class: "ghost-btn", onclick: () => {
    if (bestCov >= 0.45) {
      res.ok = !res.stuck.length;
      finishSentence("manual");
    } else {
      finishSentence("skip");
    }
  } }, "건너뛰기");
  const syncDoneBtn = () => {
    if (bestCov >= 0.45) {
      doneNextB.textContent = "✓ 다 읽음";
      doneNextB.style.color = "var(--brand)";
      doneNextB.style.fontWeight = "700";
    }
  };
  put(root,
    el("div", { class: "read-head" }, el("div", {}, el("span", { class: "rd-genre" }, `${r.genreName} · 소리 내어 읽기${A.queue ? " · 막힌 문장 다시" : ""}`), el("h2", { lang: LANG }, r.title_ja)), clock),
    el("div", { class: "al-progress" }, el("span", {}, `${A.i + 1} / ${order.length} 문장`), el("div", { class: "limit" }, el("i", { style: `width:${(A.i / order.length) * 100}%;background:var(--navy)` }))),
    prevS ? el("div", { class: "al-side", lang: LANG }, prevS) : null,
    el("div", { class: "card al-card" }, sentEl, el("div", { class: "limit" }, bar), heardEl,
      el("div", { class: "model-tools", style: "justify-content:center" }, listenB, furiB, myPlaySlot)),
    nextS ? el("div", { class: "al-side", lang: LANG }, nextS) : null,
    el("div", { class: "aloud-dock" },
      el("button", { class: "ghost-btn", disabled: A.i === 0, onclick: () => { if (rec) rec.stop(); A.i--; renderRead(); } }, "← 이전"),
      el("button", { class: "ghost-btn", onclick: () => { finishSentence("stuck"); } }, "막힘"),
      doneNextB,
      el("span", { style: "flex:1" }), micB),
    el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { if (rec) rec.stop(); A.i = order.length; renderRead(); } }, "여기서 그만 읽고 결과 보기"));

  function paint(cov, posKana) {
    // 가나 기준 위치를 조각 경계로 바꿔 그 앞까지 칠함
    let acc = 0;
    spans.forEach((x) => { x.node.classList.toggle("done", acc + x.kanaLen <= posKana); acc += x.kanaLen; });
    bar.style.width = `${Math.round(cov * 100)}%`;
  }
  function currentPiece(posKana) {
    let acc = 0;
    for (const x of spans) { if (acc + x.kanaLen > posKana) return x; acc += x.kanaLen; }
    return null;
  }
  function markWord(p) {
    if (!p.r || res.stuck.some((w) => w.w === p.t)) return;
    res.stuck.push({ w: p.t, r: p.r, m: p.m || "" });
    saveAl();
  }
  function onHeard(t) {
    heard = String(t || "").trim();
    heardEl.textContent = "🎤 " + (heard || "듣고 있어요…");
    if (!heard) return;
    if (LANG === "en") {
      const enHeard = normEnTokens(heard);
      const m = prefixMatch(enTarget, enHeard, 3);
      const cov = enTarget.length ? m.hit / enTarget.length : 0;
      const posKana = Math.round((m.pos / Math.max(1, enTarget.length)) * kanaStr.length);
      if (posKana > best) { best = posKana; lastMove = Date.now(); }
      if (cov > bestCov) { bestCov = cov; syncDoneBtn(); }
      paint(cov, best);
      if (cov >= 0.78 && m.pos >= Math.max(1, enTarget.length - 1)) { res.ok = !res.stuck.length; finishSentence("auto"); }
      return;
    }
    const hJa = jaPhoneticNorm(heard);
    const hKana = jaPhoneticNorm(applyReadings(heard, wordMap));
    const a = aloudMatchJa(jaPhon, hJa);
    const b = aloudMatchJa(kanaPhon, hKana);
    // 한자 표기로 맞춘 위치를 가나 길이로 환산해서 둘 중 앞선 쪽을 씀
    const jaAsKana = Math.round((a.pos / Math.max(1, jaPhon.length)) * kanaStr.length);
    const kanaPos = Math.round((b.pos / Math.max(1, kanaPhon.length)) * kanaStr.length);
    const posKana = Math.max(kanaPos, jaAsKana);
    const ordCov = Math.min(1, Math.max(a.hit / Math.max(1, jaPhon.length), b.hit / Math.max(1, kanaPhon.length)));
    const simCov = similarity(s.ja, heard, kanaStr) / 100;
    const cov = Math.min(1, Math.max(ordCov, simCov));
    if (posKana > best) { best = posKana; lastMove = Date.now(); }
    if (cov > bestCov) { bestCov = cov; syncDoneBtn(); }
    paint(Math.max(cov, best / Math.max(1, kanaStr.length)), best);
    const endSlack = kanaStr.length >= 14 ? 3 : 2;
    const endReached = best >= Math.max(1, kanaStr.length - endSlack);
    const tail = kanaPhon.slice(-Math.min(3, kanaPhon.length));
    const tailHeard = tail.length >= 2 && (hKana.slice(-8).includes(tail) || hJa.slice(-8).includes(jaPhon.slice(-Math.min(2, jaPhon.length))));
    const reqCov = kanaStr.length <= 6 ? 0.68 : 0.70;
    // 충분한 발음 일치율(cov) + 문장 끝 도달(또는 문장 끝소리 확인) 시 자연스럽게 다음 문장으로 이동
    if (cov >= reqCov && (endReached || (tailHeard && best >= Math.floor(kanaStr.length * 0.65)))) {
      res.ok = !res.stuck.length;
      finishSentence("auto");
    }
  }
  function finishSentence(mode) {
    if (finishSentence.done) return;
    finishSentence.done = true;
    clearInterval(R.timer);
    if (mode === "stuck") {
      const x = currentPiece(best); if (x?.p.r) markWord(x.p);
      res.ok = false; res.skipped = true; res.tries++;
    } else if (mode === "skip") {
      res.ok = false; res.skipped = true;
    } else if (mode === "manual") {
      res.tries++;
      addSpokenCount(1);
    } else {
      // auto: 마이크로 실제 발음 인식 통과했을 때만 초록 체크와 띵동 소리 재생
      if (res.ok) passFx({ vol: 0.07 });
      res.tries++;
      addSpokenCount(1);
    }
    A.i++;
    saveAl();
    // 마이크는 켠 채로 다음 문장으로(버퍼는 다음 렌더에서 rec.resetText()로 깨끗하게 비움)
    if (rec) { A.carry = true; }
    renderRead();
  }
  function saveAl() { R.al = A; }
  function startMic() {
    if (!SR) { toast("이 브라우저는 음성 인식이 안 돼요."); return; }
    if (!A.started) A.started = Date.now();
    lastMove = Date.now();
    micB.classList.add("on");
    startRec({
      expect: s.ja,
      expectReading: kanaStr,
      onLive: (t) => { R.alText = t; R.alHook?.(t); },
      onFinal: (_t, audioUrl) => {
        micB.classList.remove("on");
        A.carry = false;
        if (audioUrl) { R.lastAloudAudio = audioUrl; renderMyPlay(); }
      },
    });
    R.alHook = (t) => onHeard(t);
  }
  micB.onclick = () => { if (rec) { A.carry = false; rec.stop(); } else { startMic(); } };
  // 앞 문장에서 마이크가 켜진 채로 넘어왔으면, 이전 문장 버퍼를 깨끗이 비우고 새 기대 문장으로 이어 듣기
  if (rec && A.carry) {
    A.carry = false;
    micB.classList.add("on");
    R.alHook = (t) => onHeard(t);
    rec.resetText?.(s.ja, kanaStr);
  }
  R.timer = setInterval(() => {
    if (A.started) clock.textContent = fmtTime((Date.now() - A.started) / 1000);
    if (!rec) return;
    // 3초 넘게 못 나아가면 다음 낱말의 읽는 법을 바로 띄움
    if (Date.now() - lastMove > 3000) {
      const x = currentPiece(best);
      if (x && x.p.r && !stuckShown.has(x.p.t)) {
        stuckShown.add(x.p.t);
        x.node.classList.add("show", "stuck");
        markWord(x.p);
        heardEl.textContent = `💡 ${x.p.t} → ${x.p.r}  ${x.p.m || ""}`;
      }
    }
  }, 300);
}

function renderAloudSummary(root) {
  if (rec) rec.stop();
  const A = R.al;
  const res = R.ruby.map((s, i) => ({ s, r: A.results[i] || { ok: false, stuck: [], tries: 0 } }));
  const tried = res.filter((x) => x.r.tries > 0);
  const stuckIdx = res.map((x, i) => (x.r.tries > 0 && !x.r.ok ? i : -1)).filter((i) => i >= 0);
  const words = [];
  res.forEach((x) => x.r.stuck.forEach((w) => { if (!words.some((y) => y.w === w.w)) words.push(w); }));
  const smooth = res.filter((x) => x.r.ok).length;
  const total = Math.max(1, tried.length);
  R.aloudReport = { coverage: Math.round((smooth / total) * 100), stuck: words.map((w) => ({ text: w.w })), words: words.map((w) => ({ word: w.w, reading: w.r, meaning_ko: w.m })) };
  if (!A.saved && words.length) {
    A.saved = true;
    Promise.all(words.slice(0, 20).map((w) => api("/api/weak/add", { method: "POST", body: JSON.stringify({ text: w.w, reading: w.r, meaning_ko: w.m, kind: "vocab" }) }).then((x) => (S.weak = x.weak)).catch(() => {})));
  }
  put(root,
    el("div", { class: "card" }, el("div", { class: "report-top" }, el("div", { class: `stamp txt ${smooth === total ? "g-S" : smooth / total >= 0.8 ? "g-A" : "g-C"}` }, `${smooth}/${total}`),
      el("div", {}, el("div", { class: "big" }, "막힘 없이 읽은 문장"), el("div", { class: "sub" }, `읽은 문장 ${tried.length}/${res.length} · ${fmtTime(A.started ? (Date.now() - A.started) / 1000 : 0)} · 막힌 낱말 ${words.length}개는 약점 노트에 담았어요`)))),
    words.length ? [el("div", { class: "h" }, "막힌 낱말 읽는 법"), el("div", { class: "hard" }, words.map((w) => {
      const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => speak(w.w, { btn: sp });
      return el("div", { class: "hard-item" }, el("b", { lang: LANG }, w.w), el("span", { class: "rd" }, w.r), el("span", { class: "mn" }, w.m), sp);
    }))] : null,
    el("div", { class: "h" }, "문장별"),
    res.map((x, i) => el("div", { class: "al-row" + (x.r.tries && !x.r.ok ? " bad" : "") + (!x.r.tries ? " skip" : "") }, el("span", {}, !x.r.tries ? "·" : x.r.ok ? "⭕" : "△"), el("span", { lang: LANG }, x.s.ja))),
    stuckIdx.length ? el("button", { class: "primary", onclick: () => { A.queue = stuckIdx; A.i = 0; stuckIdx.forEach((i) => { A.results[i] = { ok: false, stuck: A.results[i]?.stuck || [], tries: A.results[i]?.tries || 0 }; }); renderRead(); } }, `막힌 문장 ${stuckIdx.length}개만 다시 읽기`) : null,
    el("button", { class: stuckIdx.length ? "secondary" : "primary", style: "width:100%;margin-top:8px", onclick: () => { R.elapsed = A.started ? (Date.now() - A.started) / 1000 : 1; R.phase = "quiz"; renderRead(); root.scrollTop = 0; } }, "문제 풀기"));
}

function aloudReportEl() {
  const a = R.aloudReport;
  if (!a || R.pace !== "aloud") return null;
  return el("div", { class: "card" },
    el("div", { class: "lab blue", style: "font-size:12px;font-weight:800;color:var(--blue)" }, "소리 내어 읽기 결과"),
    el("div", { class: "note" }, `막힘 없이 읽은 문장 ${a.coverage}% · 막힌 낱말 ${a.words.length}개`));
}

function renderQuiz(root) {
  const r = R.reading;
  const submitB = el("button", { class: "primary", disabled: R.answers.filter((x) => x != null).length < r.questions.length }, "채점하기");
  submitB.onclick = () => submitReadingUI(submitB);
  const qCards = r.questions.map((q, qi) => {
    const btns = q.choices.map((c, ci) => el("button", { class: "choice" + (R.answers[qi] === ci ? " on" : ""), lang: LANG }, `${"①②③④"[ci]} ${c}`));
    btns.forEach((b, ci) => {
      b.onclick = () => {
        R.answers[qi] = ci;
        btns.forEach((x2, j) => x2.classList.toggle("on", j === ci));
        submitB.disabled = R.answers.filter((x) => x != null).length < r.questions.length;
      };
    });
    return el("div", { class: "card q" }, el("div", { class: "q-t", lang: LANG }, `${qi + 1}. ${q.q_ja}`), btns);
  });
  put(root,
    el("div", { class: "read-head" }, el("div", {}, el("span", { class: "rd-genre" }, `읽은 시간 ${fmtTime(R.elapsed)} · 본문은 가렸어요`), el("h2", { lang: LANG }, r.title_ja))),
    aloudReportEl(),
    qCards,
    submitB);
}
async function submitReadingUI(btn) {
  if (R.submitting) return;
  R.submitting = true;
  if (btn) btn.disabled = true;
  try {
    const res = await api("/api/read/submit", { method: "POST", body: JSON.stringify({ id: R.reading.id, seconds: R.elapsed, answers: R.answers, pace: R.pace }) });
    R.result = res; R.phase = "result";
    S.xp = res.xp; S.todayXp = res.todayXp; S.reading = null;
    S.readings = [...(S.readings || []), res.result];
    renderTop(); renderRead();
    if (res.result.newBest) toast(`독서 속도 신기록! ${res.result.cpm}${UNIT}/분`, "gold");
  } catch (e) {
    toast(e.message);
    if (btn) btn.disabled = false;
  } finally {
    R.submitting = false;
  }
}
function renderReadResult(root) {
  const { result: x, answers, vocab } = R.result;
  const r = R.reading;
  put(root,
    el("div", { class: "card" },
      el("div", { class: "report-top" },
        el("div", { class: `stamp txt g-${x.acc >= 1 ? "S" : x.acc >= 0.8 ? "A" : x.acc >= 0.6 ? "B" : "C"}` }, `${x.correct}/${x.total}`),
        el("div", {}, el("div", { class: "big" }, `${x.cpm}${UNIT}/분`), el("div", { class: "sub" }, `${x.chars}${UNIT}를 ${fmtTime(x.seconds)}에 · +${x.score}점`),
          x.newBest ? el("span", { class: "newbest" }, "독서 속도 신기록") : x.bestCpm ? el("div", { class: "sub" }, `내 최고 ${x.bestCpm}${UNIT}/분`) : null))),
    el("div", { class: "h" }, "해설"),
    answers.map((a, i) => el("div", { class: "card q" },
      el("div", { class: "q-t", lang: LANG }, `${a.ok ? "⭕" : "❌"} ${i + 1}. ${r.questions[i].q_ja}`),
      el("div", { class: "note", lang: LANG }, `정답 ${"①②③④"[a.answer]} ${r.questions[i].choices[a.answer]}` + (a.ok ? "" : ` · 내 답 ${"①②③④"[a.mine] || "-"}`)),
      el("div", { class: "note tip" }, a.explain_ko))),
    el("div", { class: "h" }, "본문의 어려운 말"),
    el("div", { class: "hard" }, vocab.map(hardEl)),
    el("details", { class: "card" }, el("summary", {}, "본문 다시 보기"), el("div", { class: "read-text", lang: LANG }, r.text_ja.split(/\n{2,}/).map((p) => el("p", {}, p)))),
    factNote(r), factSources(r),
    el("button", { class: "primary", onclick: () => { R.phase = "idle"; R.reading = null; R.result = null; renderRead(); } }, "다음 글"));
}

// ---------- 단어장: 2탭(🏠 단어장 홈 / 📋 내 단어·시험) + 공부 모드 + 실전 시험 모드(말하기·타이핑·오답 추적·재출제) ----------
let VS = { phase: "hub" }; // 단어 공부/시험 진행
let VS_AUTO_TIMER = null;
function clearVocabAutoTimer() { if (VS_AUTO_TIMER) { clearTimeout(VS_AUTO_TIMER); VS_AUTO_TIMER = null; } }

const VW = {
  tab: "hub",        // hub(🏠 단어장 홈) | list(📋 내 단어·시험)
  filter: "all",     // all | hot | saved | weak
  order: "wrong",    // wrong(오답 많은 순) | random(랜덤) | list(목록 순)
  limit: 0,          // 0(전체/선택 전부) | 5 | 10 | 20 | 30
  selected: {},      // { [key]: true }
  studyMask: "meaning", // meaning | card | open
  testType: "mix",   // mix | speak | meaning
};

function loadVocabStats() {
  try { return JSON.parse(localStorage.getItem(langKey("vocabStats_v1")) || "{}") || {}; } catch { return {}; }
}
function saveVocabStats(map) {
  try { localStorage.setItem(langKey("vocabStats_v1"), JSON.stringify(map)); } catch {}
}
function bumpWordStat(it, isOk) {
  if (!it?.key) return;
  const st = loadVocabStats();
  const cur = st[it.key] || { ok: it.ok || 0, wrong: it.wrong || 0, last: 0 };
  if (isOk) cur.ok = (cur.ok || 0) + 1;
  else cur.wrong = (cur.wrong || 0) + 1;
  cur.last = Date.now();
  st[it.key] = cur;
  saveVocabStats(st);
  it.ok = cur.ok;
  it.wrong = cur.wrong;
}

function buildMyVocabItems() {
  const stats = loadVocabStats();
  const seen = new Set();
  const out = [];
  for (const x of (VB?.saved || [])) {
    const w = String(x.w || "").trim();
    if (!w || seen.has(w)) continue;
    seen.add(w);
    const s = stats[w] || {};
    out.push({
      key: w,
      w,
      r: x.r || "",
      m: x.m || "",
      ex: x.ex_ja || "",
      exKo: x.ex_ko || "",
      src: "saved",
      kind: x.kind || "vocab",
      due: x.due || "",
      savedId: x.id,
      weakId: null,
      ok: Number(s.ok || 0),
      wrong: Number(s.wrong || 0),
    });
  }
  for (const x of (VB?.courseItems || [])) {
    const w = String(x.w || "").trim();
    if (!w || seen.has(w)) continue;
    seen.add(w);
    const s = stats[w] || {};
    out.push({
      key: w,
      w,
      r: x.r || "",
      m: x.m || "",
      ex: x.ex_ja || "",
      exKo: x.ex_ko || "",
      src: "course",
      level: x.level || "코스",
      kind: x.kind || "vocab",
      due: x.due || "",
      savedId: x.id,
      weakId: null,
      ok: Math.max(Number(s.ok || 0), Number(x.right || 0)),
      wrong: Math.max(Number(s.wrong || 0), Number(x.wrong || 0)),
    });
  }
  for (const x of (VB?.bankItems || [])) {
    const w = String(x.w || "").trim();
    if (!w || seen.has(w)) continue;
    seen.add(w);
    const s = stats[w] || {};
    out.push({
      key: w,
      w,
      r: x.r || "",
      m: x.m || "",
      ex: x.ex_ja || "",
      exKo: x.ex_ko || "",
      src: "bank",
      level: x.level || "단어장",
      kind: x.kind || "vocab",
      due: x.due || "",
      savedId: x.id,
      weakId: null,
      ok: Math.max(Number(s.ok || 0), Number(x.right || 0)),
      wrong: Math.max(Number(s.wrong || 0), Number(x.wrong || 0)),
    });
  }
  for (const x of (S?.weak || [])) {
    if (x.mastered) continue;
    const w = String(x.text || "").trim();
    if (!w || seen.has(w)) continue;
    seen.add(w);
    const s = stats[w] || {};
    out.push({
      key: w,
      w,
      r: x.reading || "",
      m: x.meaning_ko || "",
      ex: x.note_ko || "",
      exKo: "",
      src: "weak",
      kind: x.kind || "vocab",
      due: x.last || "",
      savedId: null,
      weakId: x.id,
      ok: Math.max(Number(s.ok || 0), Number(x.used || 0)),
      wrong: Math.max(Number(s.wrong || 0), Number(x.seen || 1)),
    });
  }
  return out;
}

function filteredMyVocab(all) {
  const list = all.filter((c) => {
    if (VW.filter === "hot") return c.wrong >= 2;
    if (VW.filter === "saved") return c.src === "saved";
    if (VW.filter === "course") return c.src === "course";
    if (VW.filter === "weak") return c.src === "weak";
    return true;
  });
  if (VW.order === "wrong") return [...list].sort((a, b) => (b.wrong - a.wrong) || (a.ok - b.ok));
  return list;
}

function shuffleItems(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickVocabQuestionType(idx, it) {
  if (!it?.m) return "speak";
  if (VW.testType === "speak") return "speak";
  if (VW.testType === "meaning") return "meaning";
  return idx % 2 === 0 ? "meaning" : "speak";
}

function matchKoreanMeaning(rawAns, meaningKo) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[\s.,!?~()\[\]'"·\-~]/g, "").replace(/(하다|되다|이다|에요|예요|어요|아요|다)$/g, "");
  const a = norm(rawAns);
  if (!a) return false;
  const parts = String(meaningKo || "").split(/[,/·;()]+/).map((x) => norm(x)).filter(Boolean);
  if (!parts.length) return false;
  return parts.some((p) => {
    if (a === p) return true;
    if (a.length >= 2 && (p.includes(a) || a.includes(p))) return true;
    return false;
  });
}

function matchTargetWord(rawAns, it) {
  const ans = String(rawAns || "").trim();
  if (!ans) return false;
  const norm = (s) => LANG === "ja" ? normJaStr(s) : String(s || "").toLowerCase().replace(/[\s.,!?~()\[\]'"·\-。、！？]/g, "");
  const na = norm(ans);
  if (na && (na === norm(it.w) || (it.r && na === norm(it.r)))) return true;
  const jg = judgeSpeech(it.w, ans, it.r || "", 72);
  return !!jg.ok;
}

function startVocabFocusSession(phase, customPool = null) {
  clearVocabAutoTimer();
  const all = buildMyVocabItems();
  let base = customPool
    ? [...customPool]
    : (() => {
        const picked = all.filter((c) => VW.selected[c.key]);
        return picked.length ? picked : filteredMyVocab(all);
      })();
  if (!base.length) base = [...all];
  if (!base.length) {
    toast("저장함이나 약점 노트에 단어를 먼저 담아 보세요! (☆ 누르기 또는 '오늘의 단어 시작')");
    return;
  }
  if (VW.order === "random") base = shuffleItems(base);
  else if (VW.order === "wrong") base = [...base].sort((a, b) => (b.wrong - a.wrong) || (a.ok - b.ok));
  if (!customPool && VW.limit > 0 && base.length > VW.limit) {
    base = base.slice(0, VW.limit);
  }
  // 공부 모드는 보고→빈칸→백지 자동(auto), 시험 모드는 문장 속 단어 빈칸(cloze) 기본 진입!
  const defaultMask = phase === "study" ? "auto" : "cloze";
  VS = {
    phase, // "study" | "test"
    pool: base,
    i: 0,
    round: 1,
    maskMode: defaultMask,
    listOpen: false,
    results: {}, // idx -> { ok, said, pct, blankWordOk }
    scoredKeys: new Set(),
    missed: [],
    right: 0,
    streak: 0,
    origTotal: base.length,
    isSrs: false,
    srsRes: {},
  };
  toast(phase === "test"
    ? `⚡ ${base.length}단어 집중 스피킹 시험 시작! (문장 빈칸·즉시 피드백)`
    : `📖 ${base.length}단어 집중 스피킹 공부 시작!`);
  renderWeak();
}

// 단어장 통합 집중 스피킹 엔진 (O/X 완전 제거 · 2단계 제출 제거 · 문장 속 단어 빈칸 · 즉시 피드백 · 이전 단어 복귀/재도전)
function vocabBlitzRun(root) {
  clearVocabAutoTimer();
  const pool = VS.pool || [];
  if (!pool.length || VS.i >= pool.length) {
    if (VS.isSrs) {
      VS.res = VS.srsRes || {};
      VS.phase = "done";
      return vocabDone(root);
    }
    VS.phase = "testDone";
    return vocabTestDoneRun(root);
  }
  const idx = VS.i;
  const vc = pool[idx];
  const maskPref = VS.maskMode || getPref("vocabMaskMode", "cloze") || "cloze";
  const resolvedMask = maskPref !== "auto"
    ? maskPref
    : VS.round === 1 ? "open" : VS.round === 2 ? "cloze" : "blind";

  // 예문에 단어가 들어 있으면 문장 속에 단어를 빈칸 배치(스크린샷 2 그대로!), 없으면 단어 자체로 진행
  const useEx = hasWordInExample(vc.ex, vc.w);
  const target = useEx ? vc.ex : vc.w;
  const reading = useEx ? "" : (vc.r || "");
  const forceBlank = useEx ? vc.w : "";
  const keys = useEx ? [vc.w] : [];
  const koHint = useEx
    ? (vc.exKo || vc.m || "")
    : (vc.m || "(뜻 없음)");
  const stageMap = {
    open: useEx ? "1단계 · 예문 보고 말하기" : "1단계 · 보고 말하기",
    cloze: useEx ? "2단계 · 문장 빈칸 채우기" : "2단계 · 빈칸 채우기",
    blind: useEx ? "3단계 · 백지 통문장 말하기" : "3단계 · 백지 말하기",
  };
  const prevRec = VS.results?.[idx];
  const stageLabel = `${stageMap[resolvedMask]}${prevRec ? (prevRec.ok ? " · ✓ 통과함" : " · 🔁 재도전") : ""}`;

  const pct = Math.round(((idx + 1) / Math.max(1, pool.length)) * 100);
  const goIdx = (nextI) => {
    clearVocabAutoTimer();
    stopSpeak();
    stopMyAudio();
    if (rec) { try { rec.abort(); } catch {} }
    VS.i = Math.max(0, Math.min(pool.length, nextI));
    VS.listOpen = false;
    renderWeak();
  };

  const head = el("div", { class: "blitz-head clean" },
    el("div", { class: "blitz-top" },
      el("div", { class: "blitz-meta" },
        el("button", {
          type: "button",
          class: "vt-back",
          onclick: () => {
            clearVocabAutoTimer(); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} }
            const backTab = VS.isSrs ? "hub" : "list";
            VS = { phase: "hub" };
            VW.tab = backTab;
            renderWeak();
          },
        }, "‹ 목록"),
        el("b", {}, `⚡ ${idx + 1} / ${pool.length}`),
        el("span", { class: "blitz-sub-cnt" }, `통과 ${VS.right || 0}`),
        (VS.streak || 0) >= 2 ? el("span", { class: "combo" }, `🔥 ${VS.streak}`) : null),
      el("div", { class: "blitz-right" },
        el("button", {
          type: "button",
          class: "blitz-cnt-pill" + (VS.listOpen ? " on" : ""),
          onclick: () => { VS.listOpen = !VS.listOpen; renderWeak(); },
        }, VS.listOpen ? "닫기" : "☰ 단어"),
        !VS.isSrs ? el("button", {
          type: "button",
          class: "blitz-cnt-pill",
          onclick: () => {
            VW.order = VW.order === "random" ? "wrong" : "random";
            startVocabFocusSession(VS.phase, pool);
          },
        }, VW.order === "random" ? "🎲 랜덤" : "🔥 취약순") : null)),
    el("div", { class: "vt-bar", style: "margin-top:6px" }, el("i", { style: `width:${Math.max(5, pct)}%` })));

  // 언제든 이전·다음 단어로 점프할 수 있는 접힘 단어 목록
  const listDrawer = VS.listOpen
    ? el("div", { class: "vlist", style: "margin-bottom:8px;max-height:200px;overflow-y:auto" }, pool.map((it, pi) => {
        const r = VS.results?.[pi];
        const mk = r ? (r.ok ? "⭕" : "❌") : "·";
        return el("button", {
          type: "button",
          class: "vl-item" + (pi === idx ? " now" : ""),
          onclick: () => goIdx(pi),
        },
          el("span", { class: "vl-m" }, mk),
          el("b", { lang: LANG }, it.w),
          el("span", {}, it.m || ""));
      }))
    : null;

  // 집중 스피킹과 동일한 4단 모드 선택 바 (✨ 자동 / 🗣 보고 / 🧩 빈칸 / ⚡ 백지)
  const modeBar = el("div", { class: "spk-mode-bar clean", title: "단어 학습·시험 단계 선택" }, [
    ["auto", "✨ 자동"],
    ["open", "🗣 보고"],
    ["cloze", "🧩 빈칸"],
    ["blind", "⚡ 백지"],
  ].map(([k, t]) => el("button", {
    type: "button",
    class: maskPref === k ? "on" : "",
    onclick: () => {
      clearVocabAutoTimer();
      stopSpeak();
      if (rec) { try { rec.abort(); } catch {} }
      VS.maskMode = k;
      setPref("vocabMaskMode", k);
      renderWeak();
    },
  }, t)));

  // 문장 빈칸/백지 모드에서 핵심 단어의 한국어 뜻 보조 칩 (정답 스펠링은 숨김!)
  const wordMetaChip = useEx && vc.m
    ? el("div", { class: "vb-word-chip" },
        resolvedMask === "open"
          ? [el("span", { class: "vbw-tag" }, "핵심 단어"), el("b", { lang: LANG }, vc.w), vc.r ? el("span", { class: "vbw-rd" }, vc.r) : null, el("span", { class: "vbw-m" }, vc.m)]
          : [el("span", { class: "vbw-tag" }, "빈칸 단어 뜻"), el("span", { class: "vbw-m" }, vc.m)])
    : null;

  const recordOutcome = (ok, said, pctVal, blankWordOk) => {
    const prev = VS.results?.[idx];
    VS.results ||= {};
    VS.results[idx] = { ok, said, pct: pctVal, blankWordOk };
    if (ok) addSpokenCount(1);
    if (VS.isSrs) {
      VS.srsRes ||= {};
      if (!(vc.id in VS.srsRes)) VS.srsRes[vc.id] = ok;
      else if (ok) VS.srsRes[vc.id] = true; // 이전 단어로 돌아가 다시 맞히면 통과 반영!
    }
    if (!prev) {
      bumpWordStat(vc, ok);
      if (ok) { VS.right = (VS.right || 0) + 1; VS.streak = (VS.streak || 0) + 1; }
      else {
        VS.streak = 0;
        if (!VS.missed.find((x) => x.key === vc.key)) VS.missed.push(vc);
        if (pool.length < (VS.origTotal || pool.length) + 5) pool.push(vc);
      }
    } else if (!prev.ok && ok) {
      // 이전 단어로 돌아가 다시 말해서 맞힌 경우 즉시 통과 수 보정!
      bumpWordStat(vc, true);
      VS.right = (VS.right || 0) + 1;
      VS.streak = (VS.streak || 0) + 1;
      VS.missed = (VS.missed || []).filter((x) => x.key !== vc.key);
    }
  };

  put(root, head, listDrawer, modeBar, wordMetaChip,
    speakDrillCard({
      target,
      reading,
      ko: koHint,
      stageLabel,
      maskMode: resolvedMask,
      keys,
      forceBlank,
      limit: useEx ? 7 : 5,
      cleanStage: true,
      autoPlayAudio: resolvedMask === "open",
      canPrev: idx > 0,
      onPrev: () => goIdx(idx - 1),
      onSkip: () => goIdx(idx + 1),
      onDone: (said, sec, audioUrl) => {
        const jgFull = judgeSpeech(target, said, reading, 72);
        const jgWord = useEx && resolvedMask === "cloze" ? judgeSpeech(vc.w, said, vc.r || "", 78) : { ok: false, pct: 0 };
        const ok = jgFull.ok || jgWord.ok;
        const pctVal = Math.max(jgFull.pct, jgWord.pct);
        const blankWordOk = !jgFull.ok && jgWord.ok;
        recordOutcome(ok, said, pctVal, blankWordOk);

        const cancelAuto = () => {
          clearVocabAutoTimer();
          autoBarWrap?.remove();
        };
        const doneSent = el("div");
        if (ok) {
          const dk = mountKaraoke(doneSent, target, { reading, keys, maskMode: "open" });
          dk.revealAll(true);
        }
        const diff = !ok ? pronDiff(target, said, reading) : null;
        const sp = el("button", { type: "button", class: "tool", onclick: () => { cancelAuto(); speak(target, { btn: sp }); } }, "🔊 원어민");
        const slow = el("button", { type: "button", class: "tool", onclick: () => { cancelAuto(); speak(target, { slow: true, btn: slow }); } }, "🐢 천천히");
        const prevBtn = idx > 0 ? el("button", { type: "button", class: "secondary", onclick: () => goIdx(idx - 1) }, "‹ 이전") : null;
        const retryBtn = el("button", { type: "button", class: "secondary", onclick: () => { cancelAuto(); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } renderWeak(); } }, "↺ 다시 말하기");
        const nextBtn = el("button", { type: "button", class: ok ? "primary" : "secondary", style: "margin-top:0", onclick: () => goIdx(idx + 1) }, idx + 1 < pool.length ? "다음 ▶" : "결과 보기 ▶");

        // 틀렸을 때 그 자리에서 바로 입에 붙이는 즉시 교정 마이크
        let fixBox = null;
        if (!ok) {
          const fixBadge = el("div", { class: "bf-head" }, "🔥 원어민 듣고 바로 한 번 따라 말하기");
          const fixHeard = el("div", { class: "bf-heard", lang: LANG }, "아래 버튼을 눌러 정확히 말해 보세요!");
          const fixMic = el("button", { type: "button", class: "bf-mic" }, "🎙 바로 다시 말하기");
          fixMic.onclick = () => {
            if (!SR) { toast("음성 인식이 안 되는 브라우저예요. '↺ 다시 말하기'에서 직접 입력해 주세요."); return; }
            if (rec) { rec.stop(); return; }
            stopSpeak();
            fixMic.classList.add("on");
            fixHeard.textContent = "듣고 있어요…";
            startRec({
              lang: SPEECH,
              expect: target,
              expectReading: reading,
              onLive: (t) => { fixHeard.textContent = t || "듣고 있어요…"; if (t && rec && judgeSpeech(target, t, reading, 72).ok) rec.stop(); },
              onFinal: (t) => {
                fixMic.classList.remove("on");
                if (!t.trim()) { fixHeard.textContent = "잘 못 들었어요. 다시 눌러 말해 보세요."; return; }
                const fj = judgeSpeech(target, t, reading, 72);
                const fw = useEx ? judgeSpeech(vc.w, t, vc.r || "", 78) : { ok: false, pct: 0 };
                if (fj.ok || fw.ok) {
                  recordOutcome(true, t, Math.max(fj.pct, fw.pct), !fj.ok && fw.ok);
                  passFx({ vol: 0.14 });
                  fixBadge.textContent = "✅ 즉시 교정 완료! 통과로 반영됐어요";
                  fixMic.textContent = "✅ 통과! 다음으로 이동 중…";
                  fixMic.disabled = true;
                  fixHeard.textContent = `인식: ${t}`;
                  VS_AUTO_TIMER = setTimeout(() => goIdx(idx + 1), 750);
                } else {
                  fixHeard.textContent = `조금 달라요(${Math.max(fj.pct, fw.pct)}%): "${t}" — 한 번 더!`;
                  speak(target);
                }
              },
            });
          };
          fixBox = el("div", { class: "blitz-fix-box" }, fixBadge, fixHeard, fixMic);
        }

        const autoBarWrap = ok ? el("div", { class: "vt-auto-wrap" }, el("i", { class: "vt-auto-bar" })) : null;
        if (ok) {
          passFx();
          VS_AUTO_TIMER = setTimeout(() => {
            VS_AUTO_TIMER = null;
            if (["study", "test", "quiz"].includes(VS.phase) && VS.i === idx) goIdx(idx + 1);
          }, 1650);
        } else {
          speak(target);
        }

        put(root, head, listDrawer, modeBar,
          el("div", { class: "card spk-card", onclick: cancelAuto },
            autoBarWrap,
            el("div", { class: "spk-top" },
              el("span", { class: "spk-stage-tag" }, `${pctVal}%${ok && sec <= 5 ? ` · ⚡${sec.toFixed(1)}초` : ""}`),
              el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, ok ? (blankWordOk ? "✓ 단어 통과" : "✓ 통과!") : "즉시 교정"),
              starBtn({ text: vc.w, reading: vc.r || "", meaning_ko: vc.m || "", ex_ja: vc.ex || "", ex_ko: vc.exKo || "", kind: "word" })),
            ok ? el("div", { class: "spk-stage", style: "min-height:56px" }, doneSent) : diff.node,
            vc.r ? el("div", { class: "spk-reading" }, `${vc.w} · ${vc.r}`) : null,
            el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "뜻"), el("span", {}, useEx && vc.exKo ? `${vc.exKo} (${vc.w} = ${vc.m})` : (vc.m || ""))),
            el("div", { class: "spk-compare" }, sp, slow),
            pronSelfCheckBar(target, audioUrl),
            !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): " + (said || "(무응답)")) : null,
            fixBox,
            el("div", { class: "row-btns", style: "margin-top:12px" }, prevBtn, retryBtn, nextBtn)));
      },
    }));
}

function vocabStudyRun(root) { return vocabBlitzRun(root); }
function vocabTestRun(root) { return vocabBlitzRun(root); }

function vocabTestDoneRun(root) {
  clearVocabAutoTimer();
  const pool = VS.pool || [];
  const total = Math.max(1, pool.length);
  const acc = Math.round(((VS.right || 0) / total) * 100);
  const missed = VS.missed || [];
  const nextRoundMode = VS.maskMode === "open" ? "cloze" : VS.maskMode === "cloze" ? "blind" : "auto";
  const nextRoundLabel = nextRoundMode === "cloze"
    ? "🧩 다음 단계: 문장 빈칸 채우기 도전 ▶"
    : nextRoundMode === "blind"
      ? "⚡ 다음 단계: 백지 말하기 도전 ▶"
      : `⚡ ${(VS.round || 1) + 1}라운드 계속 말하기 ▶`;
  put(root,
    el("div", { class: "card vt-done-card" },
      el("div", { class: "vt-done-emo" }, missed.length === 0 ? "🏆" : "📊"),
      el("div", { class: "big", style: "text-align:center" }, missed.length === 0 ? "선택한 단어를 전부 통과했어요!" : `단어 집중 스피킹 완료 · 통과율 ${acc}%`),
      el("div", { class: "vt-done-grid" },
        el("div", { class: "vd-cell ok" }, el("span", {}, "통과"), el("b", {}, String(VS.right || 0))),
        el("div", { class: "vd-cell bad" }, el("span", {}, "오답"), el("b", {}, String(missed.length))),
        el("div", { class: "vd-cell tot" }, el("span", {}, "총 풀이"), el("b", {}, String(pool.length)))),
      spokenStatsEl()),
    missed.length
      ? el("div", { class: "card" },
          el("div", { class: "h", style: "margin-top:0;color:#dc2626" }, `🔥 틀렸던 단어 (${missed.length}개 · 오답 누적됨)`),
          el("div", { class: "hard" }, missed.map((m) => {
            const sp = el("button", { class: "mini", onclick: () => speak(m.ex || m.w, { btn: sp }) }, "🔊");
            return el("div", { class: "hard-item" },
              el("b", { lang: LANG }, m.w),
              el("span", { class: "mn" }, m.m || ""),
              el("span", { class: "vt-stat-pill hot" }, `❌ ${m.wrong}회`),
              sp);
          })))
      : el("div", { class: "note good" }, "틀린 단어가 0개예요! 오답 통계가 자동 반영되었습니다 👏"),
    missed.length
      ? el("button", { class: "primary", style: "margin-top:10px", onclick: () => startVocabFocusSession("test", missed) }, `🔁 틀린 ${missed.length}개만 바로 재도전`)
      : el("button", { class: "primary", style: "margin-top:10px", onclick: () => {
          VS.round = (VS.round || 1) + 1;
          VS.i = 0;
          VS.right = 0;
          VS.streak = 0;
          VS.missed = [];
          VS.results = {};
          VS.maskMode = nextRoundMode;
          VS.phase = "test";
          VS.pool = shuffleItems(pool.slice(0, VS.origTotal || pool.length));
          renderWeak();
        } }, nextRoundLabel),
    el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { VS = { phase: "hub" }; VW.tab = "list"; renderWeak(); } }, "📋 단어 목록으로 돌아가기"));
}

// ---------- 복습함(영어부터): 단추 하나 · 말하면 바로 채점 · 아는 말 빼기 · 하루 상한 ----------
// 무엇을 몇 개 낼지는 서버(/api/review/*)가 정한다. 화면은 고르게 하지 않는다.
let RV = null, RV_AT = 0, RV_LOADING = false, RV_CHAIN = Promise.resolve();
const RVUI = { tab: "today", open: "" };
function rvSet(r) { RV = { ...(RV || {}), ...r }; RV_AT = Date.now(); }
async function rvLoad(force = false) {
  if (RV_LOADING) return;
  if (!force && RV && Date.now() - RV_AT < 20000) return;
  RV_LOADING = true;
  try { rvSet(await api("/api/review/state", { method: "POST", body: "{}" })); } catch (e) { if (!RV) toast(e.message); }
  RV_LOADING = false;
  if (currentView === "weak" && VS.phase === "hub") renderWeak();
}
// 답은 그 장을 떠날 때 한 번만 보냄(「잘못 들었어요」로 고칠 틈을 둠). 차례대로 보내 서로 덮어쓰지 않게 함
function rvCommit(x) {
  if (x.gram) return; // 문형 문제는 낱말 복습 간격과 상관없음
  const o = VS.out?.[x.id];
  if (!o || VS.sent?.[x.id]) return;
  VS.sent[x.id] = true;
  const body = JSON.stringify({ id: x.id, ok: !!o.ok });
  RV_CHAIN = RV_CHAIN.then(() => api("/api/review/answer", { method: "POST", body })).then((r) => {
    if (r?.xp != null) { S.xp = r.xp; S.todayXp = r.todayXp; renderTop(); }
  }).catch(() => {});
}
function rvLeave() {
  clearVocabAutoTimer();
  clearTimeout(VS._late);
  if (VS.phase === "rv" || VS.phase === "rvDone") { (VS.queue || []).forEach(rvCommit); RV_CHAIN.then(() => rvLoad(true)); }
}
function rvPlan(queue) {
  const pool = (RV?.items || []).filter((y) => y.m);
  let k = 0;
  return queue.map((x) => {
    const useEx = x.kind !== "sentence" && !!x.ex && hasWordInExample(x.ex, x.w);
    // 처음 보는 말은 보고 말하기, 익숙해지면 빈칸, 오래 기억한 말은 한국어만 보고 말하기
    let mode = !x.seen || !x.m ? "open" : x.box <= 1 ? "cloze" : "blind";
    if (mode === "cloze" && !useEx && String(x.w).trim().split(/\s+/).length < 2) mode = "blind"; // 낱말 하나는 빈칸을 만들 수 없음
    // 세 번에 한 번은 듣고 뜻 고르기(시험에서 쓰는 힘)
    const type = x.seen > 0 && x.m && pool.length >= 6 && ++k % 3 === 0 ? "listen" : "speak";
    return { ...x, useEx, mode, type };
  });
}
async function startReview(more = 0, silent = false) {
  VS = { phase: "loading", msg: "오늘 복습을 준비하는 중" }; renderWeak();
  try {
    const r = await api("/api/review/today", { method: "POST", body: JSON.stringify({ more }) });
    if (VS.phase !== "loading") return; // 기다리다 뒤로 나감
    rvSet(r);
    // 조용히 복습: 끝낸 회차의 문형(문법) 문제도 뒤에 몇 개 붙임(최근 회차 것부터 4개까지)
    let gram = [];
    if (silent) {
      const g = await api("/api/review/grammar", { method: "POST", body: "{}" }).catch(() => null);
      if (VS.phase !== "loading") return;
      gram = (g?.items || []).slice(0, 12);
      gram = shuffleItems(gram).slice(0, 4).map((x) => ({ ...x, gram: true, type: "gram", w: x.choices[x.answer], m: x.formula }));
    }
    if (!r.queue.length && !gram.length) { VS = { phase: "hub" }; toast("오늘 복습할 것이 없어요!"); return renderWeak(); }
    VS = { phase: "rv", queue: [...rvPlan(r.queue), ...gram], i: 0, out: {}, sent: {}, passed: 0, n: 0, retry: false, silent };
  } catch (e) { toast(e.message); VS = { phase: "hub" }; }
  renderWeak();
}
async function rvKnown(ids, known, after, triaged = false) {
  try { rvSet(await api("/api/review/known", { method: "POST", body: JSON.stringify({ ids, known, triaged }) })); } catch (e) { toast(e.message); }
  after?.();
}

function renderReviewBox(root) {
  if (VS.phase === "rv") return reviewRun(root);
  if (VS.phase === "rvDone") return reviewDone(root);
  if (VS.phase === "triage") return reviewTriage(root);
  if (VS.phase === "weaklist") { renderWeakList(root); root.prepend(backBar("틀린 문장 노트", goBack)); return; }
  if (VS.phase === "loading") return put(root, el("div", { class: "card" }, thinkingEl(VS.msg || "준비 중")));
  if (VS.phase !== "hub") VS = { phase: "hub" };
  if (!RV) { put(root, el("div", { class: "card" }, thinkingEl("복습함 불러오는 중"))); rvLoad(true); return; }
  rvLoad(); // 오래됐으면 뒤에서 새로 고침

  const t = RV.today, c = RV.counts, items = RV.items || [];
  const byId = new Map(items.map((x) => [x.id, x]));
  const mins = Math.max(1, Math.round((t.count * 15) / 60));
  const hero = el("div", { class: "card idcard vhub-hero" },
    el("div", { class: "id-top" },
      el("div", {}, el("div", { class: "id-sub" }, "오늘 복습"), el("div", { class: "id-rank" }, t.count ? `${t.count}개 · 약 ${mins}분` : "오늘 복습 끝!")),
      el("div", { class: "id-streak" }, el("div", { class: "id-sub" }, "오늘 한 것"), el("b", {}, `${t.done}`))),
    el("div", { class: "id-foot", style: "margin-top:8px" },
      el("span", {}, `기다리는 말 ${c.waiting} · 헷갈리는 말 ${c.confusing} · 외운 말 ${c.mastered}`),
      el("span", {}, `하루 ${RV.cap}개까지`)));
  const startB = t.count
    ? el("button", { class: "primary rv-start", onclick: () => startReview(0) }, "오늘 복습 시작 ▶")
    : c.waiting ? el("button", { class: "secondary rv-start", onclick: () => startReview(10) }, "10개 더 하기") : null;
  // 말할 수도 들을 수도 없는 곳에서: 같은 복습을 눌러서만 하는 판
  const silentB = el("button", { type: "button", class: "rv-silent-btn", onclick: () => startReview(t.count ? 0 : c.waiting ? 10 : 0, true) }, "🔇 조용히 복습 (눌러서만 · 배운 문형 문제 포함)");
  const triageB = RV.needTriage
    ? el("button", { class: "challenge rv-triage", onclick: () => { VS = { phase: "triage", pick: {} }; renderWeak(); } },
        el("span", { class: "ico" }, "🧹"),
        el("div", {}, el("b", {}, `쌓인 ${c.unseen}개에서 아는 말 빼기`), el("span", {}, "한 번만 하면 돼요. 아는 말은 복습에 안 나와요")))
    : null;

  const groups = {
    today: (RV.queueIds || []).map((id) => byId.get(id)).filter(Boolean),
    hard: items.filter((x) => !x.known && x.seen > 0 && x.wrong > 0 && x.box <= 1),
    all: items.filter((x) => !x.known && x.box < 4).reverse(),
    done: items.filter((x) => x.known || x.box >= 4).reverse(),
  };
  if (!groups[RVUI.tab]) RVUI.tab = "today";
  const seg = el("div", { class: "rv-seg" }, [["today", "오늘 할 것"], ["hard", "헷갈리는 말"], ["all", "전체"], ["done", "외운 말"]].map(([k, name]) =>
    el("button", { type: "button", class: RVUI.tab === k ? "on" : "", onclick: () => { RVUI.tab = k; RVUI.open = ""; renderWeak(); } }, `${name} ${groups[k].length}`)));
  const list = groups[RVUI.tab];
  const empty = { today: "오늘 할 복습을 다 했어요.", hard: "헷갈리는 말이 없어요.", all: "아직 담긴 말이 없어요. 코스를 한 회차 마치면 그날 배운 말이 들어와요.", done: "아직 외운 말이 없어요." }[RVUI.tab];
  const rows = list.length ? el("div", { class: "rv-list" }, list.slice(0, 150).map(rvRow)) : el("div", { class: "empty" }, empty);
  const moreB = LANG === "ja" ? el("button", { type: "button", class: "spkc-foot-link", onclick: async () => {
    moreB.disabled = true; moreB.textContent = "새 낱말을 고르는 중…";
    try {
      const r = await api("/api/vocab/today", { method: "POST", body: "{}" });
      toast(r.fresh?.length ? `새 낱말 ${r.fresh.length}개를 넣었어요` : "오늘 받을 새 낱말은 다 받았어요");
      RV_LOADING = false; await rvLoad(true);
    } catch (e) { toast(e.message); }
    renderWeak();
  } }, "급수별 새 낱말 받기") : null;
  const foot = el("div", { class: "rv-foot" },
    moreB,
    !RV.needTriage && c.unseen >= 5 ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { VS = { phase: "triage", pick: {} }; renderWeak(); } }, "아는 말 한꺼번에 빼기") : null,
    RV.weakCount ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { VS = { phase: "weaklist" }; renderWeak(); } }, `틀린 문장 노트 ${RV.weakCount}`) : null);
  put(root, hero, startB, silentB, triageB, seg, rows, foot);
}

function rvRow(x) {
  const open = RVUI.open === x.id;
  const sp = el("button", { type: "button", class: "vl-sp", onclick: (e) => { e.stopPropagation(); speak(x.w, { btn: sp }); } }, "🔊");
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const st = x.known ? "아는 말" : x.box >= 4 ? "외움" : !x.seen ? "새 말" : x.wrong && x.box <= 1 ? "헷갈림"
    : (RV.queueIds || []).includes(x.id) ? "오늘" : x.due && x.due > today ? `${x.due.slice(5).replace("-", "/")} 복습` : "기다리는 중";
  const acts = open ? el("div", { class: "rv-acts" },
    x.known
      ? el("button", { type: "button", class: "mini", onclick: (e) => { e.stopPropagation(); rvKnown([x.id], false, renderWeak); } }, "다시 복습에 넣기")
      : el("button", { type: "button", class: "mini", onclick: (e) => { e.stopPropagation(); rvKnown([x.id], true, renderWeak); } }, "이미 아는 말 (빼기)"),
    el("button", { type: "button", class: "mini", onclick: async (e) => {
      e.stopPropagation();
      if (!confirm(`「${x.w}」를 복습함에서 지울까요?`)) return;
      try { rvSet(await api("/api/review/delete", { method: "POST", body: JSON.stringify({ id: x.id }) })); SAVED.delete(x.w); SAVED_IDS.delete(x.w); } catch (er) { toast(er.message); }
      renderWeak();
    } }, "지우기")) : null;
  return el("div", { class: "rv-row" + (open ? " open" : ""), onclick: () => { RVUI.open = open ? "" : x.id; renderWeak(); } },
    el("div", { class: "rv-row-top" }, el("b", { lang: LANG }, x.w), el("span", { class: "rv-st" + (st === "헷갈림" ? " hot" : "") }, st), sp),
    x.m ? el("div", { class: "rv-m" }, LANG === "ja" && x.r && x.r !== x.w ? `${x.r} · ${x.m}` : x.m) : null,
    open && x.ex ? el("div", { class: "rv-ex" }, el("div", {}, x.ex), x.exKo ? el("span", {}, x.exKo) : null) : null,
    acts);
}

function reviewRun(root) {
  clearVocabAutoTimer();
  const q = VS.queue || [];
  if (VS.i >= q.length) { VS.phase = "rvDone"; return reviewDone(root); }
  const idx = VS.i, x = q[idx];
  const leave = () => { clearVocabAutoTimer(); clearTimeout(VS._late); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } rvCommit(x); };
  const go = (n) => { leave(); VS.i = Math.max(0, n); VS.retry = false; renderWeak(); };
  const head = el("div", { class: "rv-head" },
    el("button", { type: "button", class: "vt-back", onclick: () => { leave(); rvLeave(); VS = { phase: "hub" }; renderWeak(); } }, "‹ 나가기"),
    el("b", {}, `${idx + 1} / ${q.length}`),
    el("div", { class: "vt-bar" }, el("i", { style: `width:${Math.max(4, Math.round((idx / q.length) * 100))}%` })),
    el("button", { type: "button", class: "rv-known", title: "복습에서 빼요", onclick: () => { delete VS.out[x.id]; rvKnown([x.id], true, () => go(idx + 1)); } }, "이미 아는 말"));

  if (VS.silent) return rvSilentCard(root, head, x, idx, go);
  if (x.type === "listen") return rvListenCard(root, head, x, idx, go);

  const mode = VS.retry ? "open" : x.mode;
  const target = x.useEx ? x.ex : x.w;
  const koHint = x.useEx ? (x.exKo || x.m || "") : (x.m || "");
  const wRd = jaRd(x.r), tRd = x.useEx ? "" : wRd;
  const wordOk = (t) => x.useEx && mode !== "open" && judgeSpeech(x.w, t, wRd, 78).ok; // 빈칸·가림에서는 그 말만 말해도 통과
  const stage = VS.retry ? "보고 다시 말하기" : { open: x.seen ? "보고 말하기" : "새로 들어온 말 · 보고 말하기", cloze: "빈칸 채워 말하기", blind: "한국어만 보고 말하기" }[mode];
  // 카드 위 한 줄(말·뜻)은 자리를 늘 잡아 둠 → 있는 카드와 없는 카드, 마이크 화면과 결과 화면에서 카드가 같은 자리
  const chip = el("div", { class: "rv-chip-slot" }, x.useEx && x.m
    ? el("div", { class: "vb-word-chip" }, mode === "open"
        ? [el("span", { class: "vbw-tag" }, "오늘의 말"), el("b", {}, x.w), el("span", { class: "vbw-m" }, x.m)]
        : [el("span", { class: "vbw-tag" }, "빈칸의 뜻"), el("span", { class: "vbw-m" }, x.m)])
    : null);
  const micCard = speakDrillCard({
    target,
    reading: x.useEx ? "" : (x.r || ""),
    ko: koHint,
    stageLabel: stage,
    maskMode: mode,
    keys: x.useEx ? [x.w] : [],
    forceBlank: x.useEx ? x.w : "",
    limit: 0,
    cleanStage: true,
    autoPlayAudio: mode === "open" && !VS.retry,
    coverOnSpeak: !VS.retry,
    autoMic: !!VS.retry,
    canPrev: idx > 0,
    onPrev: () => go(idx - 1),
    onSkip: () => go(idx + 1),
    // 문장을 다 말하면 바로, 그 말만 말했으면 잠깐(1.3초) 기다렸다가 스스로 멈추고 채점
    passCheck: (t) => {
      clearTimeout(VS._late);
      if (judgeSpeech(target, t, tRd, 72).ok) return true;
      if (wordOk(t)) VS._late = setTimeout(() => { if (rec && VS.phase === "rv" && VS.i === idx) rec.stop(); }, 1300);
      return false;
    },
    onDone: (said) => {
      clearTimeout(VS._late);
      const jf = judgeSpeech(target, said, tRd, 72);
      const jw = wordOk(said);
      const ok = jf.ok || jw;
      if (!(x.id in VS.out)) { VS.out[x.id] = { ok }; VS.n++; if (ok) VS.passed++; }
      if (ok) addSpokenCount(1);
      rvResult(root, head, x, { idx, target, said, ok, wordOnly: !jf.ok && jw, go });
    },
  });
  micCard.classList.add("spkc-fixed");
  put(root, head, chip, micCard);
}

function rvResult(root, head, x, r) {
  const firstOk = !!VS.out[x.id]?.ok;
  const sent = el("div");
  const rRd = x.useEx ? "" : jaRd(x.r);
  mountKaraoke(sent, r.target, { reading: rRd, keys: x.useEx ? [x.w] : [], maskMode: "open" }).revealAll(r.ok);
  const last = r.idx + 1 >= VS.queue.length;
  // 맞게 말했는데 음성 인식이 잘못 들은 경우: 통과로 고쳐 줌(틀린 말로 쌓이지 않게)
  const misB = !firstOk && r.said
    ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { VS.out[x.id].ok = true; VS.passed++; passFx({ vol: 0.1 }); r.go(r.idx + 1); } }, "맞게 말했는데 잘못 들었어요")
    : null;
  const label = r.ok ? (firstOk ? (r.wordOnly ? "✓ 통과" : "✓ 문장까지 통과!") : "좋아요! 내일 한 번 더 나와요") : r.said ? "다시 확인" : "정답";
  if (r.ok) {
    passFx(firstOk ? {} : { vol: 0.1 });
    VS_AUTO_TIMER = setTimeout(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === r.idx) r.go(r.idx + 1); }, 1300);
  } else {
    speak(r.target);
  }
  // 마이크 화면과 같은 뼈대(카드 위 한 줄 + 같은 높이의 카드 + 카드 안 이전/건너뛰기)
  const chip = el("div", { class: "rv-chip-slot" }, x.useEx && x.m
    ? el("div", { class: "vb-word-chip" }, el("span", { class: "vbw-tag" }, "오늘의 말"), el("b", {}, x.w), el("span", { class: "vbw-m" }, x.m))
    : null);
  const card = speakResultCard({
    ok: r.ok, label, target: r.target, keepBadge: true,
    main: r.ok || !r.said ? sent : pronDiff(r.target, r.said, rRd).node,
    notes: x.useEx ? (x.exKo ? el("div", { class: "spkc-res-ko" }, x.exKo) : null) : (x.m ? el("div", { class: "spkc-res-ko" }, x.m) : null),
    heard: r.ok ? "" : r.said ? "내 말: " + r.said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
    onNext: () => r.go(r.idx + 1),
    onRetry: () => { clearVocabAutoTimer(); stopSpeak(); VS.retry = true; renderWeak(); },
    misLink: misB,
    onTouch: clearVocabAutoTimer,
    nextTitle: last ? "끝내기" : "다음",
    nav: el("div", { class: "vt-card-nav" },
      el("button", { type: "button", disabled: r.idx === 0, onclick: () => r.go(r.idx - 1) }, "‹ 이전"),
      el("button", { type: "button", onclick: () => r.go(r.idx + 1) }, last ? "끝내기 ›" : "다음 ›")),
  });
  card.classList.add("spkc-fixed");
  put(root, head, chip, card);
}

// 듣고 뜻 고르기: 소리만 듣고 뜻을 바로 아는 힘(시험에서 쓰는 쪽)
// 조용히 복습: 말할 수도 들을 수도 없는 곳(지하철, 사무실)에서 눌러서만 하는 판. 소리를 내지 않음.
// 「듣고 뜻 고르기」 차례의 말은 영어를 보고 뜻을 고르고, 나머지는 뜻(과 빈칸 문장)을 보고 영어를 고름. 결과는 말하기 판과 똑같이 기록
// 고르는 카드를 화면 높이에 딱 맞춤: 페이지에 스크롤이 생기지 않고(넘치면 카드 안에서만 움직임) 「다음」 단추가 늘 같은 자리
function fitCardToScreen(card) {
  card.classList.add("rv-fit");
  const fit = () => {
    if (!card.isConnected) return;
    const se = document.scrollingElement; if (se) se.scrollTop = 0;
    const tabs = $("#tabs");
    const bottom = tabs && getComputedStyle(tabs).display !== "none" ? tabs.getBoundingClientRect().top : innerHeight;
    card.style.height = Math.max(300, Math.floor(bottom - card.getBoundingClientRect().top - 12)) + "px";
    // 아주 낮은 화면: 보기가 다 안 들어오면 문제 쪽(이름표·작은 글)을 줄여서 보기를 다 보이게
    const sc = card.querySelector(".les-quiz-scroll");
    if (sc && sc.scrollHeight - sc.clientHeight > 2) card.classList.add("rv-tight");
  };
  fit(); // 넣자마자 한 번(화면이 가려져 있으면 rAF 가 안 돌아서), 그리고 그린 뒤 한 번 더
  requestAnimationFrame(fit);
  setTimeout(fit, 120);
}
// 답한 뒤 정답·해설이 카드 밖으로 밀려 가려지지 않게 함(화면이 낮은 폰에서 잘린다는 사용자 지적 12/2).
// 자리가 모자랄 때만: ① 고르지 않은 오답 보기를 접어 자리를 만들고 ② 그래도 모자라면 해설이 보이게 카드 안을 맨 아래로 내림
function rvRevealFit(card, grid) {
  const sc = card.querySelector(".les-quiz-scroll");
  if (!sc) return;
  const over = () => sc.scrollHeight - sc.clientHeight > 2;
  const run = () => {
    if (!card.isConnected || !over()) return;
    grid.querySelectorAll("button").forEach((b) => { if (!b.classList.contains("ok") && !b.classList.contains("bad")) b.style.display = "none"; });
    if (!over()) return;
    card.classList.add("rv-tight"); // 문제 글씨와 위쪽 여백을 줄임
    if (over()) sc.scrollTop = sc.scrollHeight;
  };
  run();
  setTimeout(run, 60);
}
// 조용히 복습의 문형(문법) 문제: 빈칸에 들어갈 꼴 고르기 / 바른 문장 고르기
function rvGramCard(root, head, x, idx, go) {
  if (!x._sil) x._sil = shuffleItems(x.choices.slice());
  const answer = x.choices[x.answer];
  let picked = false, wrong = false;
  const reveal = el("div", { class: "rv-ans", hidden: true }, x.kind === "blank" ? el("b", { lang: LANG }, x.q.replace(/_{2,}/, answer)) : el("b", { lang: LANG }, answer), el("span", {}, x.why_ko || ""));
  const nextB = el("button", { type: "button", class: "primary", disabled: true, onclick: () => go(idx + 1) }, idx + 1 >= VS.queue.length ? "끝내기 ▶" : "다음 ▶");
  const grid = el("div", { class: "rv-choices" }, x._sil.map((c) => {
    const b = el("button", { type: "button", class: "choice", lang: LANG }, c);
    b.onclick = (ev) => {
      ev.stopPropagation();
      if (picked) return;
      picked = true;
      const ok = c === answer;
      wrong = !ok;
      if (!(x.id in VS.out)) { VS.out[x.id] = { ok }; VS.n++; if (ok) VS.passed++; }
      grid.querySelectorAll("button").forEach((bb) => { bb.disabled = true; if (bb.textContent === answer) bb.classList.add("ok"); });
      if (!ok) b.classList.add("bad");
      reveal.hidden = false;
      nextB.disabled = false;
      rvRevealFit(card, grid);
      if (ok) VS_AUTO_TIMER = setTimeout(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, 1400);
    };
    return b;
  }));
  const card = el("div", { class: "card spk-card rv-listen rv-quiz", onclick: () => { if (wrong) go(idx + 1); else if (picked) clearVocabAutoTimer(); } },
    el("div", { class: "les-quiz-scroll" },
      el("div", { class: "les-quiz-top" },
        el("span", { class: "spkc-badge st-blind" }, `🔇 문형 문제 · ${x.n}회차`),
        el("div", { class: "note" }, `${x.formula}${x.formula_ko ? " · " + x.formula_ko : ""}`),
        el("div", { class: "rv-sil-q", lang: x.kind === "blank" ? LANG : "ko" }, x.kind === "blank" ? x.q : "어느 쪽이 바른 문장일까요?")),
      grid, el("div", { class: "les-why-slot" }, reveal)),
    nextB);
  put(root, head, card);
  fitCardToScreen(card);
}
function rvSilentCard(root, head, x, idx, go) {
  if (x.gram) return rvGramCard(root, head, x, idx, go);
  const toKo = x.type === "listen"; // 영어 → 뜻
  const answer = toKo ? x.m : x.w;
  if (!x._sil) {
    const pool = [...new Set((RV?.items || []).map((y) => (toKo ? y.m : y.w)).filter((v) => v && v !== answer))];
    // 영어를 고를 때는 길이가 비슷한 말을 보기로(낱말엔 낱말, 표현엔 표현)
    const near = toKo ? pool : pool.sort((a, b) => Math.abs(a.split(" ").length - answer.split(" ").length) - Math.abs(b.split(" ").length - answer.split(" ").length)).slice(0, 8);
    x._sil = shuffleItems([answer, ...shuffleItems(near).slice(0, 3)]);
  }
  let picked = false, wrong = false;
  const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blanked = !toKo && x.useEx && x.ex ? x.ex.replace(new RegExp(esc(x.w), "i"), "_____") : "";
  const hasBlank = blanked.includes("_____");
  // 정답은 보기에서 초록으로 표시되므로 아래에는 「말 · 뜻」 한 줄과 예문만(카드 안에서도 스크롤이 안 생기게 짧게)
  const reveal = el("div", { class: "rv-ans", hidden: true }, el("b", {}, `${x.w} · ${x.m}`), x.ex ? el("div", { class: "note", lang: LANG }, x.ex) : null);
  const nextB = el("button", { type: "button", class: "primary", disabled: true, onclick: () => go(idx + 1) }, idx + 1 >= VS.queue.length ? "끝내기 ▶" : "다음 ▶");
  const grid = el("div", { class: "rv-choices" }, x._sil.map((c) => {
    const b = el("button", { type: "button", class: "choice", lang: toKo ? "ko" : LANG }, c);
    b.onclick = (ev) => {
      ev.stopPropagation();
      if (picked) return;
      picked = true;
      const ok = c === answer;
      wrong = !ok;
      if (!(x.id in VS.out)) { VS.out[x.id] = { ok }; VS.n++; if (ok) VS.passed++; }
      grid.querySelectorAll("button").forEach((bb) => { bb.disabled = true; if (bb.textContent === answer) bb.classList.add("ok"); });
      if (!ok) b.classList.add("bad");
      reveal.hidden = false;
      nextB.disabled = false;
      rvRevealFit(card, grid);
      // 맞으면 1초 뒤 스스로 다음(누를 것 없음). 틀리면 정답을 읽고 카드 아무 데나 누르면 다음
      if (ok) VS_AUTO_TIMER = setTimeout(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, 1000);
    };
    return b;
  }));
  const card =
    el("div", { class: "card spk-card rv-listen rv-quiz", onclick: () => { if (wrong) go(idx + 1); else if (picked) clearVocabAutoTimer(); } },
      el("div", { class: "les-quiz-scroll" },
        el("div", { class: "les-quiz-top" },
          el("span", { class: "spkc-badge st-cloze" }, toKo ? `🔇 ${LNAME} 보고 뜻 고르기` : hasBlank ? "🔇 빈칸에 들어갈 말 고르기" : `🔇 뜻 보고 ${LNAME} 고르기`),
          toKo ? el("div", { class: "rv-sil-q", lang: LANG }, x.w)
            : hasBlank ? [el("div", { class: "rv-sil-q", lang: LANG }, blanked), el("div", { class: "note" }, x.exKo || x.m)]
            : el("div", { class: "rv-sil-q" }, x.m)),
        grid, el("div", { class: "les-why-slot" }, reveal)),
      nextB);
  put(root, head, card);
  fitCardToScreen(card);
}

function rvListenCard(root, head, x, idx, go) {
  if (!x._choices) {
    const others = shuffleItems([...new Set((RV?.items || []).map((y) => y.m).filter((m) => m && m !== x.m))]).slice(0, 3);
    x._choices = shuffleItems([x.m, ...others]);
  }
  let picked = false;
  const sp = el("button", { type: "button", class: "rv-listen-btn" }, "🔊 다시 듣기"); sp.onclick = () => speak(x.w, { btn: sp });
  const reveal = el("div", { class: "rv-ans", hidden: true }, el("b", {}, x.w), el("span", {}, x.m), x.ex ? el("div", { class: "note" }, x.ex) : null);
  // 「다음」 단추와 정답 자리는 처음부터 잡아 둠(고른 뒤에 카드가 늘어나지 않게)
  const nextB = el("button", { type: "button", class: "primary", disabled: true, onclick: () => go(idx + 1) }, idx + 1 >= VS.queue.length ? "끝내기 ▶" : "다음 ▶");
  const grid = el("div", { class: "rv-choices" }, x._choices.map((m) => {
    const b = el("button", { type: "button", class: "choice" }, m);
    b.onclick = () => {
      if (picked) return;
      picked = true;
      const ok = m === x.m;
      if (!(x.id in VS.out)) { VS.out[x.id] = { ok }; VS.n++; if (ok) VS.passed++; }
      grid.querySelectorAll("button").forEach((bb) => { bb.disabled = true; if (bb.textContent === x.m) bb.classList.add("ok"); });
      if (!ok) b.classList.add("bad");
      reveal.hidden = false;
      nextB.disabled = false;
      if (ok) { passFx(); VS_AUTO_TIMER = setTimeout(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, 1100); }
      else speak(x.w);
    };
    return b;
  }));
  put(root, head, el("div", { class: "rv-chip-slot" }),
    el("div", { class: "card spk-card rv-listen rv-quiz" },
      el("div", { class: "les-quiz-scroll" },
        el("div", { class: "les-quiz-top" }, el("span", { class: "spkc-badge st-cloze" }, "듣고 뜻 고르기"), el("div", { class: "rv-listen-ico" }, "🎧"), sp),
        grid, el("div", { class: "les-why-slot" }, reveal)),
      nextB));
  setTimeout(() => { if (VS.phase === "rv" && VS.i === idx && !picked) speak(x.w, { btn: sp }); }, 250);
}

function reviewDone(root) {
  const q = VS.queue || [];
  q.forEach(rvCommit);
  RV_CHAIN.then(() => rvLoad(true));
  const missed = q.filter((x) => VS.out[x.id] && !VS.out[x.id].ok);
  put(root,
    el("div", { class: "card vt-done-card" },
      el("div", { class: "vt-done-emo" }, missed.length ? "👏" : "🏆"),
      el("div", { class: "big", style: "text-align:center" }, "오늘 복습 끝"),
      el("div", { class: "note", style: "text-align:center" }, `${VS.n}개 가운데 ${VS.passed}개 통과. 맞힌 말은 간격을 늘려 다시 나오고, 틀린 말은 내일 다시 나와요.`),
      spokenStatsEl()),
    missed.length
      ? el("div", { class: "card" },
          el("div", { class: "h", style: "margin-top:0" }, `내일 다시 볼 말 ${missed.length}개`),
          el("div", { class: "rv-list" }, missed.map((m) => {
            const sp = el("button", { type: "button", class: "vl-sp", onclick: () => speak(m.w, { btn: sp }) }, "🔊");
            return el("div", { class: "rv-row" }, el("div", { class: "rv-row-top" }, el("b", {}, m.w), sp), m.m ? el("div", { class: "rv-m" }, m.m) : null);
          })))
      : null,
    el("button", { class: "primary", style: "margin-top:10px", onclick: () => { VS = { phase: "hub" }; renderWeak(); } }, "복습함으로"),
    (RV?.counts?.waiting || 0) > 0 ? el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => startReview(10) }, "10개 더 하기") : null);
}

// 처음 한 번: 쌓인 말 가운데 아는 말을 눌러 표시하면 복습에서 빠짐
function reviewTriage(root) {
  const list = (RV?.items || []).filter((x) => !x.known && x.box < 2); // 아직 굳지 않은 말 전부(한두 번 본 쉬운 말도 뺄 수 있게)
  VS.pick ||= {};
  const count = () => Object.keys(VS.pick).length;
  const doneB = el("button", { type: "button", class: "primary", style: "margin-top:0" }, "");
  const label = () => { doneB.textContent = count() ? `아는 말 ${count()}개 빼고 끝내기` : "뺄 말 없이 끝내기"; };
  doneB.onclick = () => {
    const ids = Object.keys(VS.pick);
    doneB.disabled = true;
    rvKnown(ids, true, () => { VS = { phase: "hub" }; toast(ids.length ? `${ids.length}개를 뺐어요. 이제 모르는 말만 나와요` : "정리를 마쳤어요"); renderWeak(); }, true);
  };
  label();
  put(root,
    backBar("아는 말 빼기", goBack),
    el("div", { class: "card rv-tri-guide" }, el("b", {}, "이미 아는 말을 눌러 표시하세요"), el("span", {}, `표시한 말은 복습에 나오지 않아요. 나중에 「외운 말」에서 되돌릴 수 있어요. (${list.length}개)`)),
    el("div", { class: "rv-tri-list" }, list.map((x) => {
      const b = el("button", { type: "button", class: "rv-tri" + (VS.pick[x.id] ? " on" : "") }, el("b", {}, x.w), el("span", {}, x.m || ""), el("i", {}, "알아요"));
      b.onclick = () => { if (VS.pick[x.id]) delete VS.pick[x.id]; else VS.pick[x.id] = true; b.classList.toggle("on", !!VS.pick[x.id]); label(); };
      return b;
    })),
    el("div", { class: "rv-tri-dock" }, el("button", { type: "button", class: "secondary", onclick: () => { VS = { phase: "hub" }; renderWeak(); } }, "나중에"), doneB));
}

function renderWeak() {
  const root = $("#view-weak");
  // 일본어도 복습함으로(12/2). 예전 일본어 단어장(홈·내 단어 시험·스마트 복습) 코드는 아래에 남아 있지만 들어가는 길이 없음
  if (LANG === "en" || LANG === "ja") { holdScroll(root, `rv-${VS.phase}-${VS.i ?? ""}-${VS.retry ? "r" : ""}-${RVUI.tab}`); return renderReviewBox(root); }
  holdScroll(root, VS.phase === "hub" ? `weak-${VW.tab}` : `weak-${VS.phase}-${VS.i ?? ""}-${VS.li ?? ""}`);
  if (VS.phase === "study") return vocabStudyRun(root);
  if (VS.phase === "test") return vocabTestRun(root);
  if (VS.phase === "testDone") return vocabTestDoneRun(root);
  if (VS.phase === "quiz") return vocabQuiz(root);
  if (VS.phase === "combo") return comboRun(root);
  if (VS.phase !== "hub") setTimeout(() => { if (!root.querySelector(".back-bar")) root.prepend(backBar(VS.phase === "smart" ? "⚡ 스마트 스피킹 복습" : "오늘의 단어", goBack)); }, 0);
  if (VS.phase === "learn") return vocabLearn(root);
  if (VS.phase === "done") return vocabDone(root);
  if (VS.phase === "smart") return smartReviewRun(root);
  if (VS.phase === "loading") return put(root, el("div", { class: "card" }, thinkingEl(VS.msg || "준비 중")));
  if (!VB) { put(root, el("div", { class: "card" }, thinkingEl("단어장 불러오는 중"))); api("/api/vocab/state", { method: "POST", body: "{}" }).then((x) => { VB = x; SAVED = new Set(x.saved.map((i) => i.w)); renderWeak(); }).catch((e) => toast(e.message)); return; }

  const v = VB.vocab;
  const myItems = buildMyVocabItems();
  const hotCount = myItems.filter((c) => c.wrong >= 2).length;
  const masterCount = myItems.filter((c) => c.wrong === 0 && c.ok >= 3).length;

  const tabBar = el("div", { class: "vt-top-tabs" },
    el("button", { type: "button", class: VW.tab === "hub" ? "on" : "", onclick: () => { VW.tab = "hub"; renderWeak(); } }, "🏠 단어장 홈"),
    el("button", { type: "button", class: VW.tab === "list" ? "on" : "", onclick: () => { VW.tab = "list"; renderWeak(); } }, `📋 내 단어·시험 (${myItems.length})`));

  if (VW.tab === "hub") {
    const hub = el("div", { class: "vhub-wrap" },
      el("div", { class: "card idcard vhub-hero" },
        el("div", { class: "id-top" },
          el("div", {}, el("div", { class: "id-sub" }, "오늘 할 단어"), el("div", { class: "id-rank" }, `복습 ${v.due} · 새 단어 ${v.newLeft}`)),
          el("div", { class: "id-streak" }, el("div", { class: "id-sub" }, "단어장"), el("b", {}, `${v.total}`))),
        el("div", { class: "id-foot", style: "margin-top:8px" },
          el("span", {}, `저장 ${v.saved} · 🔥 취약 ${hotCount} · ✅ 마스터 ${masterCount}`),
          el("span", {}, "1·3·7·14·30일 복습"))),
      el("button", { class: "challenge smart-rev-btn vhub-card", onclick: startSmartReview },
        el("span", { class: "ico" }, "⚡"),
        el("div", {}, el("b", {}, `스마트 스피킹 복습 (${myItems.length}개)`), el("span", {}, "저장·약점 표현을 보고→빈칸→가림 3단계 반복 발화"))),
      el("button", { class: "challenge vhub-card vhub-test-card", onclick: () => { VW.tab = "list"; startVocabFocusSession("test"); } },
        el("span", { class: "ico" }, "⚡"),
        el("div", {},
          el("b", {}, "단어 집중 스피킹 시험 ", el("em", { class: "vhub-hot-tag" }, "문장 빈칸")),
          el("span", {}, "보고·문장 빈칸·백지 단계 선택 · 말하자마자 즉시 피드백"))),
      el("div", { class: "vhub-grid2" },
        el("button", { class: "vhub-mini-card", onclick: startVocabToday },
          el("div", { class: "vm-top" }, el("span", { class: "vm-ico" }, "📚"), el("b", {}, "오늘의 단어")),
          el("span", { class: "vm-sub" }, `새 단어 ${v.newPerDay}개 · 코스 스피킹·회화 자동 연동`)),
        el("button", { class: "vhub-mini-card", onclick: () => startCombo(10) },
          el("div", { class: "vm-top" }, el("span", { class: "vm-ico" }, "🧩"), el("b", {}, "문형 × 단어")),
          el("span", { class: "vm-sub" }, "배운 문형에 단어 끼워 10문장"))),
      el("div", { class: "card vhub-set-card" },
        el("div", { class: "vhub-set-row" },
          el("span", { class: "vhub-set-lb" }, "하루 새 단어"),
          el("div", { class: "chips", style: "margin:0" }, [10, 20, 30, 40].map((n) => el("button", { class: "chip" + (v.newPerDay === n ? " on" : ""), onclick: () => vocabSet({ newPerDay: n }) }, `${n}개`)))),
        el("div", { class: "vhub-set-col" },
          el("span", { class: "vhub-set-lb" }, "급수 (여러 개 고르면 섞어서)"),
          el("div", { class: "chips", style: "margin:0" }, VB.levelsAll.map((l) => el("button", { class: "chip" + (v.levels.includes(l) ? " on" : ""), onclick: () => { const set = new Set(v.levels); set.has(l) ? set.delete(l) : set.add(l); if (set.size) vocabSet({ levels: [...set] }); } }, l))))));
    put(root, tabBar, hub);
    return;
  }

  // 탭 2: 📋 내 단어·시험 (필터 + 정렬/출제 개수 + 체크박스 + 공부/시험 진입)
  // 사라진 항목의 체크 정리
  const validKeys = new Set(myItems.map((c) => c.key));
  Object.keys(VW.selected).forEach((k) => { if (!validKeys.has(k)) delete VW.selected[k]; });

  const filtered = filteredMyVocab(myItems);
  const pickedCount = Object.keys(VW.selected).length;
  const poolCount = pickedCount > 0 ? pickedCount : filtered.length;
  const targetCount = VW.limit > 0 ? Math.min(VW.limit, poolCount) : poolCount;
  const allFilteredPicked = filtered.length > 0 && filtered.every((c) => VW.selected[c.key]);
  const modeHint = pickedCount > 0
    ? (VW.limit > 0 && VW.limit < pickedCount ? `직접 선택 ${pickedCount}개 중 ${targetCount}개` : `직접 선택한 ${targetCount}개`)
    : `${VW.order === "random" ? "🎲 랜덤" : VW.order === "wrong" ? "🔥 오답 우선" : "목록순"} ${targetCount}개`;

  const row1 = el("div", { class: "vl-row1" },
    el("div", { class: "vl-filters" }, [
      ["all", `전체 ${myItems.length}`],
      ["hot", `🔥 취약 ${hotCount}`],
      ["course", `🎓 코스 ${myItems.filter((c) => c.src === "course").length}`],
      ["saved", `⭐ 저장 ${myItems.filter((c) => c.src === "saved").length}`],
      ["weak", `📝 약점 ${myItems.filter((c) => c.src === "weak").length}`],
    ].map(([k, t]) => el("button", {
      type: "button",
      class: "vl-fchip" + (VW.filter === k ? " on" : ""),
      onclick: () => { VW.filter = k; renderWeak(); },
    }, t))),
    el("button", {
      type: "button",
      class: "vl-selall",
      onclick: () => {
        if (allFilteredPicked) filtered.forEach((c) => delete VW.selected[c.key]);
        else filtered.forEach((c) => { VW.selected[c.key] = true; });
        renderWeak();
      },
    }, allFilteredPicked ? "해제" : "전체✓"));

  const row2 = el("div", { class: "vl-row2" },
    el("button", {
      type: "button",
      class: "vl-order-btn",
      onclick: () => {
        const ord = ["wrong", "random", "list"];
        VW.order = ord[(ord.indexOf(VW.order) + 1) % ord.length];
        renderWeak();
      },
    }, VW.order === "wrong" ? "🔥 오답순 ▾" : VW.order === "random" ? "🎲 랜덤 ▾" : "📋 목록순 ▾"),
    el("div", { class: "vl-counts" },
      el("span", { class: "vl-cnt-lb" }, "개수"),
      [[0, "전체"], [5, "5"], [10, "10"], [20, "20"], [30, "30"]].map(([n, lb]) => el("button", {
        type: "button",
        class: "vl-cnt-btn" + (VW.limit === n ? " on" : ""),
        onclick: () => {
          VW.limit = n;
          if (n > 0 && pickedCount > 0 && pickedCount < n) VW.selected = {};
          renderWeak();
        },
      }, lb))));

  const listNodes = filtered.length
    ? el("div", { class: "vl-list" }, filtered.slice(0, 120).map((c) => {
        const on = !!VW.selected[c.key];
        const statEl = c.wrong >= 2
          ? el("span", { class: "vt-stat-pill hot" }, `❌ ${c.wrong}회 오답`)
          : c.wrong === 1
            ? el("span", { class: "vt-stat-pill warn" }, "😅 1회 오답")
            : c.ok >= 3
              ? el("span", { class: "vt-stat-pill ok" }, `✅ ${c.ok}회 마스터`)
              : el("span", { class: "vt-stat-pill" }, c.src === "saved" ? "⭐ 저장" : c.src === "course" ? `🎓 ${c.level || "코스"}` : c.src === "bank" ? `📚 ${c.level || "단어장"}` : "📝 약점");
        const sp = el("button", { type: "button", class: "vl-sp", onclick: (e) => { e.stopPropagation(); speak(c.w, { btn: sp }); } }, "🔊");
        const del = el("button", {
          type: "button",
          class: "vl-del",
          title: "목록에서 삭제",
          onclick: async (e) => {
            e.stopPropagation();
            if (c.savedId) {
              const r = await api("/api/vocab/unsave", { method: "POST", body: JSON.stringify({ id: c.savedId, text: c.w }) });
              VB.vocab = r.vocab;
              VB.saved = (VB.saved || []).filter((y) => y.id !== c.savedId);
              VB.courseItems = (VB.courseItems || []).filter((y) => y.id !== c.savedId);
              VB.bankItems = (VB.bankItems || []).filter((y) => y.id !== c.savedId);
              SAVED.delete(c.w); SAVED_IDS.delete(c.w); syncStarButtons(c.w, false);
              delete VW.selected[c.key];
              renderWeak();
            } else if (c.weakId && confirm("이 약점 표현을 지울까요?")) {
              delete VW.selected[c.key];
              await weakAct(c.weakId, "delete");
            }
          },
        }, "✕");
        return el("div", {
          class: "vl-item" + (on ? " on" : ""),
          onclick: () => {
            if (VW.selected[c.key]) delete VW.selected[c.key];
            else VW.selected[c.key] = true;
            renderWeak();
          },
        },
          el("span", { class: "vl-chk" + (on ? " on" : "") }, "✓"),
          el("div", { class: "vl-body" },
            el("div", { class: "vl-top" },
              el("b", { lang: LANG }, c.w),
              c.r ? el("span", { class: "vl-rd", lang: LANG }, c.r) : null,
              statEl),
            c.m ? el("div", { class: "vl-ko" }, c.m) : null),
          sp, del);
      }))
    : el("div", { class: "empty" }, "조건에 맞는 단어가 없어요. 수업·코스·읽기에서 ☆를 누르거나 틀린 표현이 생기면 자동으로 모여요.");

  const masteredWeak = (S?.weak || []).filter((w) => w.mastered);
  const gradDetails = masteredWeak.length
    ? el("details", { class: "home-more-det", style: "margin-top:8px" },
        el("summary", {}, `🎓 졸업한 약점 표현 보기 (${masteredWeak.length})`),
        el("div", { class: "weak-list", style: "margin-top:8px" }, masteredWeak.map((w) =>
          el("div", { class: "wk mastered" },
            el("div", { class: "wk-top" }, el("span", { class: "wk-text", lang: LANG }, w.text), w.reading ? el("span", { class: "wk-rd" }, w.reading) : null),
            w.meaning_ko ? el("div", { class: "wk-mn" }, w.meaning_ko) : null,
            el("div", { class: "wk-foot" },
              el("span", {}, `${w.seen}번 걸림`), el("span", { class: "sp" }),
              el("button", { class: "mini", onclick: () => weakAct(w.id, "master") }, "되돌리기"))))))
    : null;

  const stickyDock = el("div", { class: "vl-sticky-dock" },
    el("div", { class: "vl-dock-meta" },
      el("span", {}, "대상: ", el("b", {}, modeHint)),
      pickedCount > 0
        ? el("button", { type: "button", class: "vl-clear", onclick: () => { VW.selected = {}; renderWeak(); } }, "체크 초기화")
        : el("span", { class: "vl-hint" }, "단어를 탭해 직접 고를 수도 있어요")),
    el("div", { class: "vl-dock-btns" },
      el("button", { type: "button", class: "vl-btn-study", disabled: !targetCount, onclick: () => startVocabFocusSession("study") }, `🗣 보고 익히기 (${targetCount})`),
      el("button", { type: "button", class: "vl-btn-test", disabled: !targetCount, onclick: () => startVocabFocusSession("test") }, `🧩 빈칸·백지 시험 (${targetCount}) ▶`)));

  put(root, tabBar, row1, row2, listNodes, gradDetails, stickyDock);
}

// ---------- 스픽 스타일 스마트 스피킹 복습 (Saved Lines + 약점 노트 무한 3단계 스피킹) ----------
function startSmartReview() {
  const seen = new Set();
  const pool = [];
  for (const x of (VB?.saved || [])) {
    if (!x.w || seen.has(x.w)) continue;
    seen.add(x.w);
    const useEx = hasWordInExample(x.ex_ja, x.w);
    pool.push({
      text: useEx ? x.ex_ja : x.w,
      word: x.w,
      reading: useEx ? "" : (x.r || ""),
      ko: useEx ? `${x.m || ""}${x.ex_ko ? ` — ${x.ex_ko}` : ""}` : (x.m || ""),
      forceBlank: useEx ? x.w : "",
      source: "⭐ 저장함",
    });
  }
  for (const w of (S.weak || [])) {
    if (w.mastered || !w.text || seen.has(w.text)) continue;
    seen.add(w.text);
    pool.push({ text: w.text, word: w.text, reading: w.reading || "", ko: w.meaning_ko || "", forceBlank: "", source: "📝 약점 노트" });
  }
  if (!pool.length) { toast("저장함이나 약점 노트에 표현을 먼저 담아 보세요! (☆ 누르기)"); return; }
  const shuffled = pool.sort(() => Math.random() - 0.5).slice(0, 20);
  VS = { phase: "smart", items: shuffled, i: 0, round: 1, passed: 0, totalDone: 0 };
  renderWeak();
}

function smartReviewRun(root) {
  const list = VS.items || [];
  if (VS.i >= list.length) {
    put(root,
      el("div", { class: "card spk-card" },
        el("div", { class: "ans-emoji" }, "😎"),
        el("div", { class: "ans-q big", style: "margin:4px 0" }, `스마트 복습 ${VS.round}라운드 완료!`),
        el("div", { class: "note", style: "text-align:center" }, `이번 세션 통과 ${VS.passed} / ${VS.totalDone}`),
        spokenStatsEl(),
        el("button", { class: "primary", style: "margin-top:8px", onclick: () => {
          VS.round++;
          VS.i = 0;
          VS.items = [...list].sort(() => Math.random() - 0.5);
          renderWeak();
        } }, `⚡ ${VS.round + 1}라운드 계속 말하기 (${VS.round === 1 ? "빈칸 가림" : "전체 가림"})`),
        el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { VS = { phase: "hub" }; renderWeak(); } }, "단어장으로 돌아가기")));
    return;
  }
  const it = list[VS.i];
  const maskPref = getPref("smartMaskMode", "auto");
  const resolvedMask = maskPref !== "auto"
    ? maskPref
    : VS.round === 1 ? "open" : VS.round === 2 ? "cloze" : "blind";
  const stageLabel = `${it.source} · R${VS.round} (${VS.i + 1}/${list.length})`;

  const modeBar = el("div", { class: "spk-mode-bar clean" }, [
    ["auto", "✨ 자동"],
    ["open", "🗣 보고"],
    ["cloze", "🧩 빈칸"],
    ["blind", "⚡ 백지"],
  ].map(([k, t]) => el("button", { type: "button", class: maskPref === k ? "on" : "", onclick: () => { setPref("smartMaskMode", k); renderWeak(); } }, t)));

  put(root,
    el("div", { class: "stepdots" }, list.map((_, idx) => el("span", { class: idx < VS.i ? "ok" : idx === VS.i ? "now" : "" }))),
    modeBar,
    speakDrillCard({
      target: it.text,
      reading: it.reading,
      ko: it.ko,
      stageLabel,
      maskMode: resolvedMask,
      keys: it.word && it.word !== it.text ? [it.word] : [],
      forceBlank: it.forceBlank,
      limit: 6,
      cleanStage: true,
      canPrev: VS.i > 0,
      onPrev: () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } VS.i = Math.max(0, VS.i - 1); renderWeak(); },
      onSkip: () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } VS.i++; renderWeak(); },
      onDone: (said, sec, audioUrl) => {
        const jgFull = judgeSpeech(it.text, said, it.reading, 75);
        const jgWord = it.word && it.word !== it.text ? judgeSpeech(it.word, said, "", 75) : { ok: false, pct: 0 };
        const ok = jgFull.ok || jgWord.ok;
        const pct = Math.max(jgFull.pct, jgWord.pct);
        VS.totalDone++;
        if (ok) { VS.passed++; addSpokenCount(1); passFx(); }
        const doneSent = el("div");
        const dk = mountKaraoke(doneSent, it.text, { reading: it.reading, keys: it.word && it.word !== it.text ? [it.word] : [], maskMode: "open" });
        dk.revealAll(ok);
        const sp = el("button", { class: "tool" }, "🔊 원어민"); sp.onclick = () => speak(it.text, { btn: sp });
        const slow = el("button", { class: "tool" }, "🐢 천천히"); slow.onclick = () => speak(it.text, { slow: true, btn: slow });
        const prevBtn = VS.i > 0 ? el("button", { class: "secondary", onclick: () => { stopSpeak(); stopMyAudio(); VS.i = Math.max(0, VS.i - 1); renderWeak(); } }, "‹ 이전") : null;
        const retryBtn = el("button", { class: "secondary", onclick: () => { stopSpeak(); stopMyAudio(); renderWeak(); } }, "↺ 다시 말하기");
        const nextBtn = el("button", { class: "primary", style: "margin-top:0", onclick: () => { stopSpeak(); stopMyAudio(); VS.i++; renderWeak(); } }, VS.i + 1 < list.length ? "다음 ▶" : "라운드 완료");
        put(root,
          el("div", { class: "stepdots" }, list.map((_, idx) => el("span", { class: idx <= VS.i ? "ok" : "" }))),
          modeBar,
          el("div", { class: "card spk-card" },
            el("div", { class: "spk-top" },
              el("span", { class: "spk-stage-tag" }, `일치 ${pct}%`),
              el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, ok ? "✓ 통과" : "다시 확인"),
              starBtn({ text: it.word || it.text, reading: it.reading, meaning_ko: it.ko, kind: "sentence" })),
            ok ? el("div", { class: "spk-stage", style: "min-height:64px" }, doneSent) : pronDiff(it.text, said, it.reading).node,
            LANG === "ja" && it.reading ? el("div", { class: "spk-reading" }, it.reading) : null,
            el("div", { class: "spk-compare" }, sp, slow),
            pronSelfCheckBar(it.text, audioUrl),
            it.ko ? el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, it.ko)) : null,
            !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말: " + (said || "(무응답)")) : null,
            el("div", { class: "row-btns", style: "margin-top:12px" }, prevBtn, retryBtn, nextBtn)));
        if (!ok) speak(it.text);
      },
    }));
}
async function vocabSet(body) {
  try { const r = await api("/api/vocab/settings", { method: "POST", body: JSON.stringify(body) }); VB.vocab = r.vocab; renderWeak(); } catch (e) { toast(e.message); }
}
async function startVocabToday() {
  VS = { phase: "loading", msg: "오늘의 단어를 고르는 중 (새 단어를 처음 만들 땐 20초쯤)" }; renderWeak();
  try {
    const r = await api("/api/vocab/today", { method: "POST", body: "{}" });
    VB.vocab = r.vocab;
    if (VS.phase !== "loading") return; // 기다리다 뒤로 나감
    const quiz = [...r.fresh, ...r.due].sort(() => Math.random() - 0.5);
    if (!quiz.length) { VS = { phase: "hub" }; toast("오늘 할 단어를 다 했어요!"); renderWeak(); return; }
    const pool = quiz.map((x) => ({
      key: x.w,
      id: x.id,
      w: x.w,
      r: x.r || "",
      m: x.m || "",
      ex: x.ex_ja || "",
      exKo: x.ex_ko || "",
      emoji: x.emoji || "",
      level: x.level || "",
      ok: 0,
      wrong: 0,
    }));
    VS = {
      phase: r.fresh.length ? "learn" : "quiz",
      fresh: r.fresh,
      pool,
      items: Object.fromEntries(quiz.map((x) => [x.id, x])),
      i: 0,
      li: 0,
      round: 1,
      maskMode: "cloze",
      listOpen: false,
      results: {},
      missed: [],
      right: 0,
      streak: 0,
      origTotal: pool.length,
      isSrs: true,
      srsRes: {},
      res: {},
    };
  } catch (e) { toast(e.message); VS = { phase: "hub" }; }
  renderWeak();
}
// 새 단어 먼저 익히기
function vocabLearn(root) {
  const w = VS.fresh[VS.li];
  if (!w) { VS.phase = "quiz"; return renderWeak(); }
  const sp = el("button", { class: "tool" }, "🔊 낱말"); sp.onclick = () => speak(w.w, { btn: sp });
  const sp2 = el("button", { class: "tool" }, "🔊 예문"); sp2.onclick = () => speak(w.ex_ja, { btn: sp2 });
  put(root, el("div", { class: "step-name" }, `새 단어 익히기 ${VS.li + 1} / ${VS.fresh.length} · ${w.level}`),
    el("div", { class: "stepdots" }, VS.fresh.map((_, i) => el("span", { class: i < VS.li ? "ok" : i === VS.li ? "now" : "" }))),
    el("div", { class: "card ans" }, el("div", { class: "ans-emoji" }, w.emoji), el("div", { class: "ans-q big", lang: LANG }, w.w), el("div", { class: "note", style: "text-align:center" }, w.r),
      el("div", { class: "pt-mean", style: "text-align:center;margin:6px 0 10px" }, w.m),
      el("div", { class: "model", lang: LANG, style: "text-align:left" }, w.ex_ja, el("div", { class: "note" }, w.ex_ko)),
      el("div", { class: "model-tools", style: "justify-content:center" }, sp, sp2, starBtn({ text: w.w, reading: w.r, meaning_ko: w.m, ex_ja: w.ex_ja, ex_ko: w.ex_ko }))),
    el("div", { class: "row-btns" },
      VS.li > 0 ? el("button", { class: "secondary", onclick: () => { VS.li--; stopSpeak(); renderWeak(); } }, "‹ 이전") : null,
      el("button", { class: "primary", style: "margin-top:0", onclick: () => { VS.li++; stopSpeak(); renderWeak(); } }, VS.li + 1 < VS.fresh.length ? "다음 단어 ▶" : "집중 스피킹 시험 ▶")),
    el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { stopSpeak(); VS.phase = "quiz"; renderWeak(); } }, "익히기 건너뛰고 바로 시험"));
  speak(w.w);
}
// 시험: 상자가 낮으면 그림·뜻 보고 말하기, 높으면 낱말 보고 뜻 떠올리기(스스로 채점)
// 다른 말로 인식됐을 때: 무엇이 달랐는지 발음 코치(같은 짝은 서버에 저장돼 다시 안 물어봄)
function pronTipCard(target, heard, reading = "") {
  if (!heard || !target || heard.trim().toLowerCase() === target.trim().toLowerCase()) return null;
  const box = el("div", { class: "pron-tip" }, el("div", { class: "pt-h" }, "🗣 왜 다르게 들렸을까"), thinkingEl("발음 비교하는 중"));
  api("/api/pron/tip", { method: "POST", body: JSON.stringify({ target, heard, reading }) }).then(({ tip }) => {
    const pr = (tip.practice || []).map((x) => { const b = el("button", { class: "chip" }, "🔊 " + x); b.onclick = () => speak(x, { btn: b }); return b; });
    box.replaceChildren(el("div", { class: "pt-h" }, "🗣 왜 다르게 들렸을까"),
      el("div", { class: "pt-row" }, el("span", { class: "pt-ok" }, "말하려던 소리"), el("b", { lang: LANG }, target), el("span", {}, tip.target_sound)),
      el("div", { class: "pt-row" }, el("span", { class: "pt-bad" }, "들린 소리"), el("b", { lang: LANG }, heard), el("span", {}, tip.heard_sound)),
      el("ul", {}, (tip.diff_ko || []).map((d) => el("li", {}, d))),
      el("div", { class: "pt-fix" }, tip.fix_ko),
      pr.length ? el("div", { class: "chips", style: "margin:6px 0 0" }, pr) : null);
  }).catch(() => box.remove());
  return box;
}
// 비슷한 표현: 다르게 말했으면 통하는 표현인지 가르고(onVerdict), 같은 뜻의 다른 표현을 뉘앙스와 함께
function altCard(target, said, ko = "", onVerdict = null) {
  const box = el("div", { class: "alt-card" }, el("div", { class: "pt-h" }, said ? "💬 내 표현은 통할까" : "💬 비슷한 표현"), thinkingEl("표현 살펴보는 중"));
  api("/api/speak/alt", { method: "POST", body: JSON.stringify({ target, said, ko }) }).then((r) => {
    const V = { same: ["✓ 모범과 같은 말이에요", "ok"], ok_alt: ["△ 통하는 다른 표현이에요", "mid"], different: ["✗ 뜻이 달라져요", "bad"] }[r.verdict] || ["", ""];
    box.replaceChildren(el("div", { class: "pt-h" }, said ? "💬 내 표현은 통할까" : "💬 비슷한 표현"),
      said && r.verdict !== "same" ? el("div", { class: "alt-v " + V[1] }, V[0]) : null,
      said && r.note_ko ? el("div", { class: "note" }, r.note_ko) : null,
      el("div", { class: "alt-list" }, (r.alts || []).map((a) => {
        const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => speak(a.text, { btn: sp });
        return el("div", { class: "alt-item" }, el("div", {}, el("b", { lang: LANG }, a.text), a.reading && a.reading !== a.text ? el("span", { class: "rd" }, a.reading) : null, el("div", { class: "note" }, a.nuance_ko)),
          el("div", { class: "alt-tools" }, sp, starBtn({ text: a.text, reading: a.reading, meaning_ko: ko || a.nuance_ko, kind: "sentence" })));
      })));
    onVerdict?.(r.verdict);
  }).catch(() => box.remove());
  return box;
}
// 오늘의 단어 시험: O/X·2단계 제출 완전 폐지 → 집중 스피킹 통합 엔진(문장 빈칸·즉시 피드백·이전 복귀)으로 통일
function vocabQuiz(root) {
  return vocabBlitzRun(root);
}
async function vocabDone(root) {
  const ids = Object.keys(VS.res);
  const ok = ids.filter((k) => VS.res[k]).length;
  put(root, el("div", { class: "card" }, thinkingEl("기록하는 중")));
  try {
    const r = await api("/api/vocab/answer", { method: "POST", body: JSON.stringify({ results: ids.map((id) => ({ id, ok: VS.res[id] })) }) });
    VB.vocab = r.vocab; S.xp = r.xp; S.todayXp = r.todayXp; renderTop();
  } catch (e) { toast(e.message); }
  const wrong = ids.filter((k) => !VS.res[k]).map((k) => VS.items[k]).filter(Boolean);
  put(root, el("div", { class: "card" }, el("div", { class: "report-top" }, el("div", { class: `stamp txt ${ok === ids.length ? "g-S" : "g-A"}` }, `${ok}/${ids.length}`),
      el("div", {}, el("div", { class: "big" }, "오늘의 단어 끝"), el("div", { class: "sub" }, "맞힌 건 다음 간격으로, 틀린 건 내일 다시 나와요")))),
    wrong.length ? [el("div", { class: "h" }, "내일 다시 볼 단어"), el("div", { class: "hard" }, wrong.map((w) => el("div", { class: "hard-item" }, el("span", {}, w.emoji), el("b", { lang: LANG }, w.w), el("span", { class: "rd" }, w.r), el("span", { class: "mn" }, w.m))))] : null,
    el("button", { class: "primary", style: "margin-top:12px", onclick: () => startCombo(10) }, "🧩 이 단어들로 문형 × 단어 10문장"),
    el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { VS = { phase: "hub" }; renderWeak(); } }, "단어장으로"));
}
// 문형 × 단어 조합 문장 (집중 스피킹 방식: 즉시 피드백 · 문장 빈칸 선택 · 이전 문장 복귀 · 일괄 채점 폐지!)
async function startCombo(n) {
  VS = { phase: "loading", msg: "배운 문형에 단어를 끼워 문장을 만드는 중 (15초쯤)" }; renderWeak();
  try {
    const r = await api("/api/vocab/combo", { method: "POST", body: JSON.stringify({ n }) });
    if (VS.phase !== "loading") return; // 기다리다 뒤로 나감
    VS = {
      phase: "combo",
      items: r.items,
      i: 0,
      maskMode: getPref("comboMaskMode", "cloze") || "cloze",
      listOpen: false,
      results: {}, // i -> { ok, said, pct }
      streak: 0,
    };
  } catch (e) { toast(e.message); VS = { phase: "hub" }; }
  renderWeak();
}
function comboRun(root) {
  clearVocabAutoTimer();
  const list = VS.items || [];
  if (!list.length) { VS = { phase: "hub" }; return renderWeak(); }

  // 완료 결과 화면 (이미 매 문장 즉시 피드백 완료 → 기다림 0초!)
  if (VS.i >= list.length) {
    const okN = list.filter((_, i) => VS.results?.[i]?.ok).length;
    const missedIdx = list.map((_, i) => i).filter((i) => !VS.results?.[i]?.ok);
    put(root,
      el("div", { class: "card" },
        el("div", { class: "report-top" },
          el("div", { class: `stamp txt ${okN === list.length ? "g-S" : "g-A"}` }, `${okN}/${list.length}`),
          el("div", {},
            el("div", { class: "big" }, "문형 × 단어 완료!"),
            el("div", { class: "sub" }, missedIdx.length ? "틀렸던 문장을 바로 다시 도전하거나 🎙 눌러 연습해 보세요." : "10문장 모두 완벽하게 통과했어요!"))),
        spokenStatsEl()),
      list.map((it, i) => {
        const r = VS.results?.[i];
        const sp = el("button", { class: "tool" }, "🔊"); sp.onclick = () => speak(it.ja, { btn: sp });
        const out = el("span", { class: "match" });
        const sh = el("button", { class: "tool", onclick: () => shadowing(it.ja, sh, out, null, it.reading || "") }, "🎙 다시 말하기");
        return el("div", { class: "card q" },
          el("div", { class: "note" }, `${it.situation_ko || ""} · ${it.pattern || ""}`),
          el("div", { class: "q-t" }, `${r?.ok ? "⭕" : "❌"} ${it.ko}`),
          r?.said ? el("div", { class: "note", lang: LANG }, `내 말: ${r.said} (${r.pct}%)`) : null,
          el("div", { class: "model", lang: LANG }, it.ja),
          el("div", { class: "model-tools" }, sp, sh, starBtn({ text: it.ja, meaning_ko: it.ko, kind: "sentence" }), out));
      }),
      missedIdx.length
        ? el("button", { class: "primary", onclick: () => {
            VS.items = missedIdx.map((i) => list[i]);
            VS.i = 0; VS.results = {}; VS.streak = 0; renderWeak();
          } }, `🔁 틀린 ${missedIdx.length}문장만 바로 재도전`)
        : null,
      el("button", { class: missedIdx.length ? "secondary" : "primary", style: "width:100%;margin-top:8px", onclick: () => startCombo(10) }, "10문장 더 연습하기"),
      el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { VS = { phase: "hub" }; renderWeak(); } }, "단어장으로"));
    return;
  }

  const idx = VS.i;
  const it = list[idx];
  const maskPref = VS.maskMode || "cloze";
  const resolvedMask = maskPref !== "auto" ? maskPref : (idx % 3 === 0 ? "open" : idx % 3 === 1 ? "cloze" : "blind");
  const keys = extractPatternKeys(it.pattern || "");
  const prevRec = VS.results?.[idx];
  const okCount = Object.values(VS.results || {}).filter((x) => x?.ok).length;
  const pctBar = Math.round(((idx + 1) / Math.max(1, list.length)) * 100);

  const goIdx = (nextI) => {
    clearVocabAutoTimer();
    stopSpeak(); stopMyAudio();
    if (rec) { try { rec.abort(); } catch {} }
    VS.i = Math.max(0, Math.min(list.length, nextI));
    VS.listOpen = false;
    renderWeak();
  };

  const head = el("div", { class: "blitz-head clean" },
    el("div", { class: "blitz-top" },
      el("div", { class: "blitz-meta" },
        el("button", { type: "button", class: "vt-back", onclick: () => { clearVocabAutoTimer(); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } VS = { phase: "hub" }; renderWeak(); } }, "‹ 단어장"),
        el("b", {}, `🧩 ${idx + 1} / ${list.length}`),
        el("span", { class: "blitz-sub-cnt" }, `통과 ${okCount}`),
        (VS.streak || 0) >= 2 ? el("span", { class: "combo" }, `🔥 ${VS.streak}`) : null),
      el("div", { class: "blitz-right" },
        el("button", { type: "button", class: "blitz-cnt-pill" + (VS.listOpen ? " on" : ""), onclick: () => { VS.listOpen = !VS.listOpen; renderWeak(); } }, VS.listOpen ? "닫기" : "☰ 문장"),
        el("button", { type: "button", class: "blitz-cnt-pill", onclick: () => goIdx(list.length) }, "결과 보기"))),
    el("div", { class: "vt-bar", style: "margin-top:6px" }, el("i", { style: `width:${Math.max(8, pctBar)}%` })));

  const listDrawer = VS.listOpen
    ? el("div", { class: "vlist", style: "margin-bottom:8px;max-height:190px;overflow-y:auto" }, list.map((x, pi) => {
        const r = VS.results?.[pi];
        return el("button", { type: "button", class: "vl-item" + (pi === idx ? " now" : ""), onclick: () => goIdx(pi) },
          el("span", { class: "vl-m" }, r ? (r.ok ? "⭕" : "❌") : "·"),
          el("b", {}, x.ko),
          el("span", {}, x.pattern || ""));
      }))
    : null;

  const modeBar = el("div", { class: "spk-mode-bar clean", title: "스피킹 단계 선택" }, [
    ["auto", "✨ 자동"],
    ["open", "🗣 보고"],
    ["cloze", "🧩 빈칸"],
    ["blind", "⚡ 백지"],
  ].map(([k, t]) => el("button", {
    type: "button",
    class: maskPref === k ? "on" : "",
    onclick: () => {
      clearVocabAutoTimer(); stopSpeak(); if (rec) { try { rec.abort(); } catch {} }
      VS.maskMode = k; setPref("comboMaskMode", k); renderWeak();
    },
  }, t)));

  const ctxChip = it.situation_ko || it.pattern
    ? el("div", { class: "vb-word-chip" },
        it.pattern ? el("span", { class: "vbw-tag" }, it.pattern) : null,
        it.situation_ko ? el("span", { class: "vbw-m" }, it.situation_ko) : null)
    : null;

  const stageLabel = `${resolvedMask === "open" ? "1단계 · 보고 말하기" : resolvedMask === "cloze" ? "2단계 · 빈칸 채우기" : "3단계 · 백지 말하기"}${prevRec ? (prevRec.ok ? " · ✓ 통과함" : " · 🔁 재도전") : ""}`;

  put(root, head, listDrawer, modeBar, ctxChip,
    speakDrillCard({
      target: it.ja,
      reading: it.reading || "",
      ko: it.ko,
      koOrder: enOrdOf(it.ja, it.ord),
      coverOnSpeak: true,
      stageLabel,
      maskMode: resolvedMask,
      keys,
      limit: 7,
      cleanStage: true,
      autoPlayAudio: resolvedMask === "open",
      canPrev: idx > 0,
      onPrev: () => goIdx(idx - 1),
      onSkip: () => goIdx(idx + 1),
      onDone: (said, sec, audioUrl) => {
        const jg = judgeSpeech(it.ja, said, it.reading || "", 72);
        const ok = jg.ok;
        VS.results[idx] = { ok, said, pct: jg.pct };
        if (ok) { addSpokenCount(1); VS.streak = (VS.streak || 0) + 1; } else { VS.streak = 0; }

        const cancelAuto = () => { clearVocabAutoTimer(); autoBarWrap?.remove(); };
        const doneSent = el("div");
        if (ok) {
          const dk = mountKaraoke(doneSent, it.ja, { reading: it.reading || "", keys, maskMode: "open" });
          dk.revealAll(true);
        }
        const diff = !ok ? pronDiff(it.ja, said, it.reading || "") : null;
        const sp = el("button", { type: "button", class: "tool", onclick: () => { cancelAuto(); speak(it.ja, { btn: sp }); } }, "🔊 원어민");
        const slow = el("button", { type: "button", class: "tool", onclick: () => { cancelAuto(); speak(it.ja, { slow: true, btn: slow }); } }, "🐢 천천히");
        const prevBtn = idx > 0 ? el("button", { type: "button", class: "secondary", onclick: () => goIdx(idx - 1) }, "‹ 이전") : null;
        const retryBtn = el("button", { type: "button", class: "secondary", onclick: () => { cancelAuto(); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } renderWeak(); } }, "↺ 다시 말하기");
        const nextBtn = el("button", { type: "button", class: ok ? "primary" : "secondary", style: "margin-top:0", onclick: () => goIdx(idx + 1) }, idx + 1 < list.length ? "다음 ▶" : "결과 보기 ▶");

        let fixBox = null;
        if (!ok) {
          const fixBadge = el("div", { class: "bf-head" }, "🔥 원어민 듣고 바로 한 번 따라 말하기");
          const fixHeard = el("div", { class: "bf-heard", lang: LANG }, "아래 버튼을 눌러 정확히 말해 보세요!");
          const fixMic = el("button", { type: "button", class: "bf-mic" }, "🎙 바로 다시 말하기");
          fixMic.onclick = () => {
            if (!SR) { toast("음성 인식이 안 되는 브라우저예요."); return; }
            if (rec) { rec.stop(); return; }
            stopSpeak();
            fixMic.classList.add("on");
            fixHeard.textContent = "듣고 있어요…";
            startRec({
              lang: SPEECH, expect: it.ja, expectReading: it.reading || "",
              onLive: (t) => { fixHeard.textContent = t || "듣고 있어요…"; if (t && rec && judgeSpeech(it.ja, t, it.reading || "", 72).ok) rec.stop(); },
              onFinal: (t) => {
                fixMic.classList.remove("on");
                if (!t.trim()) { fixHeard.textContent = "잘 못 들었어요. 다시 말해 보세요."; return; }
                const fj = judgeSpeech(it.ja, t, it.reading || "", 72);
                if (fj.ok) {
                  VS.results[idx] = { ok: true, said: t, pct: fj.pct };
                  addSpokenCount(1); passFx({ vol: 0.14 });
                  fixBadge.textContent = "✅ 즉시 교정 완료!";
                  fixMic.textContent = "✅ 통과! 다음으로 이동 중…";
                  fixMic.disabled = true;
                  fixHeard.textContent = `인식: ${t}`;
                  VS_AUTO_TIMER = setTimeout(() => goIdx(idx + 1), 750);
                } else {
                  fixHeard.textContent = `조금 달라요(${fj.pct}%): "${t}" — 한 번 더!`;
                  speak(it.ja);
                }
              },
            });
          };
          fixBox = el("div", { class: "blitz-fix-box" }, fixBadge, fixHeard, fixMic);
        }

        const autoBarWrap = ok ? el("div", { class: "vt-auto-wrap" }, el("i", { class: "vt-auto-bar" })) : null;
        if (ok) {
          passFx();
          VS_AUTO_TIMER = setTimeout(() => { VS_AUTO_TIMER = null; if (VS.phase === "combo" && VS.i === idx) goIdx(idx + 1); }, 1650);
        } else {
          speak(it.ja);
        }

        put(root, head, listDrawer, modeBar, ctxChip,
          el("div", { class: "card spk-card", onclick: cancelAuto },
            autoBarWrap,
            el("div", { class: "spk-top" },
              el("span", { class: "spk-stage-tag" }, `${jg.pct}%${ok && sec <= 5 ? ` · ⚡${sec.toFixed(1)}초` : ""}`),
              el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, ok ? "✓ 통과!" : "즉시 교정"),
              starBtn({ text: it.ja, reading: it.reading || "", meaning_ko: it.ko, kind: "sentence" })),
            ok ? el("div", { class: "spk-stage", style: "min-height:56px" }, doneSent) : diff.node,
            LANG === "ja" && it.reading ? el("div", { class: "spk-reading" }, it.reading) : null,
            el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, it.ko)),
            el("div", { class: "spk-compare" }, sp, slow),
            pronSelfCheckBar(it.ja, audioUrl),
            !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): " + (said || "(무응답)")) : null,
            fixBox,
            !ok && said ? altCard(it.ja, said, it.ko, (v) => {
              if (v !== "ok_alt") return;
              VS.results[idx] = { ok: true, said, pct: 90 };
              addSpokenCount(1); passFx({ vol: 0.12 });
            }) : null,
            el("div", { class: "row-btns", style: "margin-top:12px" }, prevBtn, retryBtn, nextBtn)));
      },
    }));
}

let weakFilter = "all";
function renderWeakList(root) {
  const K = { grammar: "문법", vocab: "어휘", listening: "듣기" };
  const f = { all: (w) => !w.mastered, grammar: (w) => !w.mastered && w.kind === "grammar", vocab: (w) => !w.mastered && w.kind === "vocab", listening: (w) => !w.mastered && w.kind === "listening", done: (w) => w.mastered };
  const list = S.weak.filter(f[weakFilter]).sort((a, b) => (a.last < b.last ? 1 : -1));
  const cnt = (k) => S.weak.filter(f[k]).length;
  put(root, 
    el("div", { class: "card", style: "font-size:14px;color:var(--muted)" },
      `틀린 말, 돌려 말한 말, 못 알아들은 말이 쌓여요. 수업마다 상대가 이 말들을 섞어 쓰고, 내가 바르게 ${M.MASTER_AT}번 쓰면 졸업해요.`),
    el("div", { class: "chips" }, [["all", "전체"], ["grammar", "문법"], ["vocab", "어휘"], ["listening", "듣기"], ["done", "졸업"]].map(([k, t]) =>
      el("button", { class: "chip" + (weakFilter === k ? " on" : ""), onclick: () => { weakFilter = k; renderWeak(); } }, `${t} ${cnt(k)}`))),
    list.length ? el("div", { class: "weak-list" }, list.map((w) => {
      const sp = el("button", { class: "mini", onclick: () => speak(w.text, { btn: sp }) }, "🔊");
      return el("div", { class: "wk" + (w.mastered ? " mastered" : "") },
        el("div", { class: "wk-top" }, el("span", { class: `wk-kind k-${w.kind}` }, K[w.kind]), el("span", { class: "wk-text", lang: LANG }, w.text), w.reading ? el("span", { class: "wk-rd" }, w.reading) : null),
        w.meaning_ko ? el("div", { class: "wk-mn" }, w.meaning_ko) : null,
        w.wrong || w.note_ko ? el("div", { class: "wk-wrong" }, w.wrong ? [el("s", {}, w.wrong), " 대신 · "] : null, w.note_ko) : null,
        el("div", { class: "wk-foot" },
          el("span", { class: "dots", title: "바르게 쓴 횟수" }, Array.from({ length: M.MASTER_AT }, (_, i) => el("i", { class: i < w.used ? "on" : "" }))),
          el("span", {}, `${w.seen}번 걸림 · ${w.last.slice(5)}`), el("span", { class: "sp" }), sp,
          el("button", { class: "mini", onclick: () => weakAct(w.id, "master") }, w.mastered ? "되돌리기" : "졸업"),
          el("button", { class: "mini", onclick: () => { if (confirm("지울까요?")) weakAct(w.id, "delete"); } }, "지우기")));
    })) : el("div", { class: "empty" }, weakFilter === "done" ? "아직 졸업한 표현이 없어요." : "비어 있어요. 수업을 하면 쌓여요."));
}
async function weakAct(id, action) {
  try { const r = await api("/api/weak/update", { method: "POST", body: JSON.stringify({ id, action }) }); S.weak = r.weak; renderWeak(); } catch (e) { toast(e.message); }
}

// ---------- 마이크 ----------
// 말하는 중 취소, 확인 단계 단추
let lastLessonAudio = null;
function blockIfRetry() {
  if (!retryTarget) return false;
  toast("먼저 위의 ✏️ 고쳐 말하기를 통과하거나 「이번만 건너뛰기」를 눌러 주세요.");
  document.querySelector("#feed .fix-row")?.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}
$("#liveCancel").addEventListener("click", (e) => { e.stopPropagation(); if (rec) rec.abort(); $("#input").value = ""; lastLessonAudio = null; toast("취소했어요. 다시 마이크를 누르세요"); });
$("#rvRetry").addEventListener("click", () => { $("#input").value = ""; showReview(false); $("#micBtn").click(); });
$("#rvCancel").addEventListener("click", () => { $("#input").value = ""; autoGrow(); showReview(false); });
$("#rvSend").addEventListener("click", () => { if (blockIfRetry()) return; const t = $("#input").value.trim(); const aud = lastLessonAudio; showReview(false); if (t) say(t, aud); });
let koOnce = false; // 다음 한 번은 한국어로 듣기(영어 수업)
if (LANG === "en") {
  const kb = el("button", { type: "button", id: "koBtn", class: "ghost-btn", title: "막히면 한국어로 말하기", onclick: () => { koOnce = !koOnce; kb.classList.toggle("on", koOnce); toast(koOnce ? "다음 한 번은 한국어로 들어요" : "다시 영어로 들어요"); } }, "한국어로");
  $("#composer").insertBefore(kb, $("#micBtn"));
}
// ---------- 통과 효과: 초록 체크 + 띵동 ----------
let FX_AC = null;
function dingDong(vol = 0.18) {
  if (getPref("passSound", "1") !== "1") return;
  try {
    FX_AC ||= new (window.AudioContext || window.webkitAudioContext)();
    if (FX_AC.state === "suspended") FX_AC.resume();
    const t = FX_AC.currentTime;
    // 두 음(미 → 도 한 옥타브 위)을 종소리처럼: 사인파 + 배음 조금, 빠르게 울리고 천천히 사라짐
    [[1318.5, 0], [2093, 0.11]].forEach(([f, d]) => {
      [[1, 1], [2.01, 0.25]].forEach(([mul, g]) => {
        const o = FX_AC.createOscillator(), a = FX_AC.createGain();
        o.type = "sine"; o.frequency.value = f * mul;
        a.gain.setValueAtTime(0.0001, t + d);
        a.gain.exponentialRampToValueAtTime(vol * g, t + d + 0.012);
        a.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.55);
        o.connect(a).connect(FX_AC.destination);
        o.start(t + d); o.stop(t + d + 0.6);
      });
    });
  } catch {}
}
function passFx({ sound = true, vol } = {}) {
  if (sound) dingDong(vol);
  navigator.vibrate?.(30);
  document.querySelector(".pass-fx")?.remove();
  const n = el("div", { class: "pass-fx", "aria-hidden": "true" },
    svgEl(`<svg viewBox="0 0 52 52" width="88" height="88"><circle cx="26" cy="26" r="24" fill="#16a34a"/><path d="M15 27l7 7 15-16" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`));
  document.body.append(n);
  setTimeout(() => n.remove(), 900);
}

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
let recTarget = null; // 따라 말하기일 때 { text, btn, out }
// 브라우저는 말이 잠깐 멈추면 인식을 스스로 끝낸다. 사용자가 다시 누르기 전까지는 끝난 토막을 모아 두고 곧바로 다시 듣는다.
// 동시에 MediaRecorder로 내 발음 오디오도 안전하게 녹음한다(브라우저가 동시 마이크를 막으면 조용히 생략하고 STT만 동작).
const REC_MAX_MS = 5 * 60 * 1000;
// 안드로이드 크롬은 녹음이 마이크를 잡으면 음성 인식이 소리를 못 받아 「잘 못 들었어요」만 나옴 → 폰에서는 기본으로 끔
const DUAL_MIC_OK = !/Android|iPhone|iPad/i.test(navigator.userAgent);
const myRecOn = () => getPref("myRec", DUAL_MIC_OK ? "1" : "0") === "1";
function startRec({ onFinal, onLive, lang = SPEECH, expect = "", expectReading = "", onError = null }) {
  if (AP.playing) plPause();
  stopSpeak();
  stopMyAudio();
  setLessonCoachMood("listen", "listening");
  let acc = "";   // 끝난 토막들
  let part = "";  // 지금 토막
  let stopped = false;
  let cancelled = false;
  let fails = 0;
  let r = null;
  const t0 = Date.now();
  const text = () => [acc, part.trim()].filter(Boolean).join(" ");
  let finished = false;

  // 병렬 오디오 녹음(내 발음 다시 듣기용)
  let mediaStream = null, mediaRec = null, mediaChunks = [];
  let audioDone = Promise.resolve(null);
  let resolveAudio = null;
  const stopStream = () => { try { mediaStream?.getTracks().forEach((tr) => tr.stop()); } catch {} mediaStream = null; };
  if (myRecOn() && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined") {
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      if (finished || cancelled || stopped) { try { stream.getTracks().forEach((tr) => tr.stop()); } catch {} return; }
      mediaStream = stream;
      try {
        const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported?.(m));
        mediaRec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        audioDone = new Promise((res) => { resolveAudio = res; });
        mediaRec.ondataavailable = (ev) => { if (ev.data?.size) mediaChunks.push(ev.data); };
        mediaRec.onstop = () => {
          stopStream();
          const url = !cancelled && mediaChunks.length
            ? keepAudioUrl(URL.createObjectURL(new Blob(mediaChunks, { type: mediaRec.mimeType || "audio/webm" })))
            : null;
          resolveAudio?.(url);
        };
        mediaRec.onerror = () => { stopStream(); resolveAudio?.(null); };
        mediaRec.start();
      } catch {
        stopStream();
        resolveAudio?.(null);
      }
    }).catch(() => {});
  }

  let resetting = false;
  const ctl = {
    // onend 가 안 오는 브라우저가 있어도 마이크가 켜진 채로 굳지 않게 1.5초 뒤 강제로 끝낸다
    stop() { stopped = true; try { r?.stop(); } catch {} setTimeout(() => finish(), 1500); },
    abort() { cancelled = stopped = true; try { r?.abort(); } catch {} setTimeout(() => finish(), 200); },
    // 소리 내어 읽기 등 연속 모드에서 다음 문장으로 넘어갈 때 이전 문장 인식 버퍼를 깨끗이 비우고 새 기대 문장으로 재시작
    resetText(nextExpect = "", nextReading = "") {
      resetting = true;
      acc = "";
      part = "";
      expect = nextExpect;
      expectReading = nextReading;
      fails = 0;
      try { r?.abort(); } catch { resetting = false; }
    },
  };
  rec = ctl;
  function finish() {
    if (finished) return;
    finished = true;
    if (rec === ctl) rec = null;
    setMicUI(false);
    if (mediaRec && mediaRec.state !== "inactive") {
      try { mediaRec.stop(); } catch { stopStream(); resolveAudio?.(null); }
    } else {
      stopStream();
      resolveAudio?.(null);
    }
    if (cancelled) return;
    const finalText = text();
    Promise.race([audioDone, new Promise((res) => setTimeout(() => res(null), 350))])
      .then((audioUrl) => onFinal(finalText, audioUrl || null));
  }
  function run() {
    resetting = false;
    r = new SR();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false; // 안드로이드 크롬은 continuous 에서 앞 결과를 겹쳐 돌려줘 말이 되풀이됨. 토막마다 끝내고 다시 듣는다.
    r.maxAlternatives = expect ? 5 : 1;
    r.onresult = (e) => {
      if (resetting) return;
      const last = e.results[e.results.length - 1];
      part = last[0].transcript;
      // 기대하는 답(힌트 문장)이 있으면 인식 후보 가운데 발음이 가장 가까운 것을 고른다(가타카나·한자 표기 차이 보정)
      if (expect && last.length > 1) {
        let best = -1;
        for (let k = 0; k < last.length; k++) { const sc = similarity(expect, acc + last[k].transcript, expectReading); if (sc > best) { best = sc; part = last[k].transcript; } }
      }
      fails = 0;
      onLive(text());
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted" || e.error === "network") return; // 다시 듣기로 넘어감
      cancelled = stopped = true;
      toast(e.error === "not-allowed" || e.error === "service-not-allowed" ? "마이크 권한을 허용해 주세요." : `음성 인식 오류: ${e.error}`);
      try { onError?.(e.error); } catch {}
    };
    r.onend = () => {
      if (resetting) {
        resetting = false;
        acc = "";
        part = "";
      } else {
        acc = text();
        part = "";
      }
      if (!stopped && Date.now() - t0 < REC_MAX_MS && fails < 20) {
        fails++;
        try { run(); return; } catch {}
      }
      finish();
    };
    r.start();
  }
  run();
}
function showReview(on, audioUrl = null) {
  const bar = $("#reviewBar");
  bar.hidden = !on;
  $("#rvPlay")?.remove();
  if (on) {
    if (audioUrl !== null) lastLessonAudio = audioUrl;
    $("#reviewBar .rv-hint").textContent = "인식된 말을 확인하세요. 틀렸으면 고쳐 적거나 다시 말하기";
    if (lastLessonAudio) {
      const pb = myAudioBtn(lastLessonAudio, "🎙 내 발음");
      if (pb) { pb.id = "rvPlay"; bar.insertBefore(pb, $("#rvCancel")); }
    }
  } else {
    lastLessonAudio = null;
  }
}
function lastNext() {
  const d = S.current?.display || [];
  for (let i = d.length - 1; i >= 0; i--) if (d[i].role === "ai") return d[i].next || null;
  return null;
}
function setMicUI(on) {
  $("#micBtn").classList.toggle("on", on);
  $("#micBtn").setAttribute("aria-pressed", on ? "true" : "false");
  $("#live").hidden = !on;
}
$("#micBtn").addEventListener("click", () => {
  if (rec) { rec.stop(); return; }
  if (!SR) { toast("이 브라우저는 음성 인식이 안 돼요. 크롬이나 엣지를 써 주세요."); return; }
  if (busy || !S.current) return;
  if (blockIfRetry()) return;
  const koNow = koOnce; koOnce = false; $("#koBtn")?.classList.remove("on");
  $("#liveText").textContent = koNow
    ? "한국어로 말하세요. 영어로 바꿔 알려 줄게요"
    : autoSend
      ? "듣고 있어요. 다 말하고 다시 누르면 바로 보내요 (자동 전송)"
      : "듣고 있어요. 멈춰 생각해도 안 끊겨요. 다 말하면 다시 누르세요";
  $("#liveText").dataset.text = "";
  setMicUI(true);
  const expect = koNow ? "" : lastNext()?.model || "";
  startRec({
    lang: koNow ? "ko-KR" : SPEECH,
    expect,
    onLive: (t) => { $("#liveText").textContent = t || "듣고 있어요…"; $("#liveText").dataset.text = t; },
    onFinal: (t, audioUrl) => {
      if (!t) { toast("잘 못 들었어요. 다시 말해 주세요."); return; }
      const txt = koNow ? `(한국어로 말함) ${t}` : t;
      if (autoSend) { showReview(false); say(txt, audioUrl); return; }
      // 바로 보내지 않고 확인: 입력칸에 넣어 두고 내 발음 듣기 / 다시 말하기 / 고쳐 적기 / 보내기
      $("#input").value = txt;
      autoGrow();
      showReview(true, audioUrl);
    },
  });
});

// 따라 말하기: 모범 답안을 말해 보고 실시간 파란색 카라오케로 칠하며 발음 일치율을 보여 준다. API 안 씀.
// 녹음 중 [↺ 지우고 다시 말하기] / [✕ 취소] 버튼도 함께 제공!
function shadowing(target, btn, out, onScore, reading = "", hostEl = null, keys = [], { recBarSlot = null } = {}) {
  if (rec) { rec.stop(); return; }
  if (!SR) { toast("이 브라우저는 음성 인식이 안 돼요."); return; }
  let kar = hostEl ? mountKaraoke(hostEl, target, { reading, keys, maskMode: "open" }) : null;
  if (hostEl) { hostEl.classList.remove("spk-done", "done"); hostEl.classList.add("spk-live"); }
  const origLabel = btn.dataset.origLabel || btn.textContent;
  btn.dataset.origLabel = origLabel;
  btn.classList.add("on");
  btn.textContent = "⏹ 다 했으면 누르기";
  $("#liveText").dataset.text = "";
  setMicUI(true);

  let aborted = false;
  const clearRecBar = () => {
    if (recBarSlot) recBarSlot.replaceChildren();
    else recBar.remove();
  };
  const recBar = el("div", { class: "spk-rec-bar", style: "margin-top:2px" },
    el("button", {
      type: "button",
      class: "spk-rec-btn retry",
      onclick: (e) => {
        e.stopPropagation();
        if (!rec) return;
        rec.resetText?.(target, reading);
        if (hostEl) {
          kar = mountKaraoke(hostEl, target, { reading, keys, maskMode: "open" });
          hostEl.classList.remove("spk-done", "done");
          hostEl.classList.add("spk-live");
        }
        $("#liveText").textContent = "처음부터 다시 말해 보세요";
        $("#liveText").dataset.text = "";
        out.textContent = "🎤 처음부터 다시 말해 보세요…";
      },
    }, "↺ 지우고 다시 말하기"),
    el("button", {
      type: "button",
      class: "spk-rec-btn cancel",
      onclick: (e) => {
        e.stopPropagation();
        aborted = true;
        clearRecBar();
        if (rec) try { rec.abort(); } catch {}
      },
    }, "✕ 취소"));
  if (recBarSlot) recBarSlot.replaceChildren(recBar);
  else if (out?.parentNode) out.insertAdjacentElement("afterend", recBar);

  startRec({
    expect: target,
    expectReading: reading,
    onLive: (t) => {
      $("#liveText").textContent = t || "모범 답안을 따라 말해 보세요";
      $("#liveText").dataset.text = t;
      out.textContent = "🎤 " + (t || "…");
      if (kar && t) {
        const st = kar.update(t);
        if (st.done && rec) rec.stop();
      }
    },
    onFinal: (t, audioUrl) => {
      clearRecBar();
      btn.classList.remove("on");
      btn.textContent = aborted ? origLabel : "🎙 다시 따라 말하기";
      if (hostEl) hostEl.classList.remove("spk-live", "open");
      if (aborted) {
        if (hostEl) {
          mountKaraoke(hostEl, target, { reading, keys, maskMode: "open" });
          hostEl.classList.remove("open", "spk-live", "spk-done");
        }
        out.textContent = "";
        return;
      }
      if (!t) { out.textContent = ""; return; }
      const pct = similarity(target, t, reading);
      out.textContent = `일치 ${pct}%` + (pct >= 90 ? " 완벽!" : pct >= 70 ? " 좋아요" : "");
      if (pct >= 70) {
        passFx();
        addSpokenCount(1);
        if (kar) kar.revealAll(true);
        if (hostEl) hostEl.classList.add("spk-done");
      } else if (kar) {
        kar.update(t);
      }
      if (audioUrl && out.parentNode && !recBarSlot) {
        const prev = out.nextElementSibling;
        if (prev?.dataset?.shadowAudio) prev.remove();
        const pb = myAudioBtn(audioUrl, "🎙 내 발음");
        if (pb) { pb.dataset.shadowAudio = "1"; out.insertAdjacentElement("afterend", pb); }
      }
      onScore?.(pct);
      if (pct >= 70 && retryTarget === target) { retryTarget = null; document.querySelectorAll("#feed .fix-row").forEach((x) => x.replaceWith(el("div", { class: "note good" }, "✓ 고쳐 말하기 통과"))); toast("통과! 이제 다음 말로 넘어가요", "gold"); }
      else if (retryTarget === target) toast(`일치 ${pct}%. 한 번 더 해 보세요`);
    },
  });
}

// 글로 보내기
function autoGrow() { const t = $("#input"); t.style.height = "auto"; t.style.height = Math.min(120, t.scrollHeight) + "px"; }
$("#input").addEventListener("input", autoGrow);
$("#input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); } });
$("#composer").addEventListener("submit", (e) => { e.preventDefault(); if (blockIfRetry()) return; const t = $("#input").value.trim(); const aud = lastLessonAudio; showReview(false); if (t) say(t, aud); });
$("#endBtn").addEventListener("click", () => {
  if (!S.current) return;
  if (!S.current.turns) { if (confirm("아직 한 마디도 안 했어요. 그냥 끝낼까요?")) endLesson(); return; }
  if (confirm("수업을 끝내고 성적표를 볼까요?")) endLesson();
});

// ---------- 탭 ----------
let currentView = "home";
function switchView(v) {
  if (v !== "course") { stopLecture(); stopToeicTimer(); dropStudy(); }
  currentView = v;
  document.body.classList.toggle("in-lesson", v === "lesson" && !!S?.current && !TALK_HUB);
  syncCourseChrome();
  document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x.dataset.view === v));
  for (const k of ["home", "course", "lesson", "read", "record", "weak"]) $(`#view-${k}`).hidden = k !== v;
  if (v === "course") renderCourse();
  if (v === "read") renderRead();
  if (v === "home") renderHome();
  if (v === "lesson") renderLesson();
  if (v === "record") renderRecord();
  if (v === "weak") renderWeak();
}
$("#tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || !S) return; if (b.dataset.view === "lesson") openTalkHome(); else switchView(b.dataset.view); });

// 배포판에서는 머리의 이름을 누르면 관리자 대시보드로 돌아간다
if (IS_REMOTE) {
  const brand = $(".brand");
  brand.replaceWith(el("a", { class: "brand", href: "/admin/dashboard/new_dashboard.html", title: "관리자 대시보드로", style: "color:inherit;text-decoration:none" }, ...brand.childNodes));
}
if (IS_REMOTE && !tokenAlive()) goLogin();
else load().catch((err) => { $("#view-home").replaceChildren(el("div", { class: "err-msg", style: "margin-left:0" }, `불러오지 못했습니다: ${err.message}`)); });
})();
