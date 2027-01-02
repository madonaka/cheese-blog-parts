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
const APP_VER = (() => {
  const m = /[?&]v=([^&]+)/.exec(document.currentScript?.src || "");
  return m ? `v${m[1]}` : "v171";
})();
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
  if (QF) { qfClose(); return true; }
  if (!$("#modal").hidden) { closeModal(); return true; }
  if (LU) { lumenClose(); return true; }
  if (rec) { try { rec.abort(); } catch {} }
  const v = currentView;
  if (v === "read") {
    if (RM === "listen" && LS.phase !== "idle") { stopLines(); LS.phase = LS.result ? "idle" : LS.item ? "ready" : "idle"; if (LS.result) { LS.item = null; LS.result = null; } renderRead(); return true; }
    if (RM === "read" && R.phase !== "idle" && R.phase !== "ready") { clearInterval(R.timer); stopSpeak(); R.phase = R.result ? "idle" : R.reading ? "ready" : "idle"; if (R.result) { R.reading = null; R.result = null; } renderRead(); return true; }
  }
  if (v === "weak" && VS.phase === "bq" && BQ) { bqClose(); return true; }
  if (v === "weak" && VS.phase !== "hub") {
    rvLeave();
    if (VS.phase === "quiz" && Object.keys(VS.res || {}).length && !confirm("지금까지 푼 단어는 저장하지 않고 나갈까요?")) return true;
    clearVocabAutoTimer();
    clearFlashTimer();
    stopSpeak(); VS = { phase: "hub" }; renderWeak(); return true;
  }
  if (v === "course") {
    if (BQ?.where === "course") { bqBack(); return true; }
    if (CT) { closeContrast(); return true; }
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
let autoSend = getPref("autoSend") !== "0"; // 말이 끝나면 바로 보냄(기본). 설정에서 「확인 후 보내기」를 고른 사람만 확인 단계를 거침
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
// 일본어 읽는 법 장부: 서버가 보낸 자료에 글과 읽기가 짝으로 있으면 적어 두었다가, 소리를 만들 때 함께 보냄(白髪 → しらが)
const JA_READS = new Map();
const JA_READ_PAIRS = [["ja", "reading"], ["en", "reading"], ["w", "r"], ["word", "reading"], ["text", "reading"], ["better", "reading"], ["model_ja", "model_reading"], ["model", "model_reading"], ["ex_ja", "ex_reading"], ["right", "right_reading"], ["fix", "fix_reading"]];
function noteReads(o, depth = 0) {
  if (LANG !== "ja" || !o || typeof o !== "object" || depth > 12) return;
  if (Array.isArray(o)) { for (const x of o) noteReads(x, depth + 1); return; }
  for (const [a, b] of JA_READ_PAIRS) {
    const t = typeof o[a] === "string" ? o[a].trim() : "", r = typeof o[b] === "string" ? o[b].trim() : "";
    if (!t || !r || !/[一-龥々]/.test(t) || !/^[ぁ-んァ-ヶー\s。、．，.,！？!?「」『』（）()・…~〜～]+$/.test(r)) continue;
    JA_READS.delete(t); JA_READS.set(t, r);
    if (JA_READS.size > 6000) JA_READS.delete(JA_READS.keys().next().value);
  }
  for (const k in o) if (o[k] && typeof o[k] === "object") noteReads(o[k], depth + 1);
}
// 회화: 상대 말과 함께 온 읽는 법을 문장마다 나눠 둠(소리는 문장 단위로 만듦)
const JA_HINTS = new Map();
function noteReplyYomi(text, yomi) {
  if (LANG !== "ja" || !Array.isArray(yomi)) return;
  for (const s of splitSents(text)) JA_HINTS.set(s, yomi.filter((x) => x?.w && s.includes(x.w)));
  while (JA_HINTS.size > 300) JA_HINTS.delete(JA_HINTS.keys().next().value);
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
  noteReads(data);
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
      if (msg.type === "reply") { noteReplyYomi(msg.reply_ja, msg.yomi); onReply?.(msg.reply_ja); }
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
  qfButton();
  renderHome();
  if (LANG === "ja") loadJaPitch();
  if (S.current) { renderLesson(); }
  api("/api/vocab/state", { method: "POST", body: "{}" }).then((x) => {
    VB = x;
    SAVED = new Set((x.saved || []).map((i) => i.w));
    SAVED_IDS = new Map((x.saved || []).map((i) => [i.w, i.id]));
  }).catch(() => {});
}
// ---------- 일본어 요미카타 높낮이(도쿄 표준 고저 악센트, Kanjium 124k 사전) ----------
const JA_PITCH = { ready: false, loading: false, wr: new Map(), w: new Map(), r: new Map(), w2r: new Map() };
const JA_SMALL_KANA = new Set(["ゃ","ゅ","ょ","ぁ","ぃ","ぅ","ぇ","ぉ","ゎ","ャ","ュ","ョ","ァ","ィ","ゥ","ェ","ォ","ヮ"]);
const jaPitchStyle = () => localStorage.getItem("jaPitchStyle") || "step"; // step(추천: 윗선+↓) | arrow(글자 아래 대각선 화살표) | off
function kataToHira(t) { return String(t || "").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)); }
function splitJaMoras(yomi) {
  const out = [];
  for (const ch of String(yomi || "")) {
    if (JA_SMALL_KANA.has(ch) && out.length) out[out.length - 1] += ch;
    else out.push(ch);
  }
  return out;
}
function parseJaPitchTsv(text) {
  const { wr, w, r, w2r } = JA_PITCH;
  wr.clear(); w.clear(); r.clear(); w2r.clear();
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const t1 = line.indexOf("\t");
    const t2 = t1 >= 0 ? line.indexOf("\t", t1 + 1) : -1;
    if (t1 < 0 || t2 < 0) continue;
    const word = line.slice(0, t1);
    const rd = line.slice(t1 + 1, t2) || word;
    const p = Number(line.slice(t2 + 1));
    if (!Number.isInteger(p) || p < 0) continue;
    const rh = kataToHira(rd);
    const k = word + "\t" + rh;
    if (!wr.has(k)) wr.set(k, p);
    if (!w.has(word)) w.set(word, p);
    if (!r.has(rh)) r.set(rh, p);
    else if (r.get(rh) !== p) r.set(rh, -1);
    if (/[一-龥々]/.test(word)) {
      let arr = w2r.get(word);
      if (!arr) w2r.set(word, arr = []);
      if (!arr.includes(rh)) arr.push(rh);
    }
  }
  JA_PITCH.ready = true;
  hydrateJaPitch();
}
async function loadJaPitch() {
  if (LANG !== "ja" || JA_PITCH.ready || JA_PITCH.loading) return;
  JA_PITCH.loading = true;
  const url = "./ja-pitch.tsv?v=1";
  try {
    let txt = "";
    const cache = "caches" in window ? await caches.open("talk-pitch-v1").catch(() => null) : null;
    const hit = cache && (await cache.match(url));
    if (hit) { txt = await hit.text(); }
    else {
      const res = await fetch(url);
      if (res.ok) {
        txt = await res.text();
        cache?.put(url, new Response(txt, { headers: { "content-type": "text/tab-separated-values; charset=utf-8" } })).catch(() => {});
      }
    }
    if (txt) parseJaPitchTsv(txt);
  } catch (e) { console.warn("ja-pitch", e); }
  JA_PITCH.loading = false;
}
function jaPitchOf(word, reading) {
  if (!JA_PITCH.ready) return -1;
  const w = String(word || "").trim().replace(/[。！？!?、.,「」『』（）()\s]/g, "");
  const r = kataToHira(String(reading || "").trim().replace(/[。！？!?、.,「」『』（）()\s]/g, ""));
  if (!r || /[。！？、\s]/.test(reading || "")) return -1;
  const moras = splitJaMoras(r);
  if (moras.length < 2 || moras.length > 12) return -1;
  const { wr, w: wm, r: rm } = JA_PITCH;
  if (w && wr.has(w + "\t" + r)) return wr.get(w + "\t" + r);
  if (w.endsWith("する") && r.endsWith("する") && moras.length >= 4) {
    const bw = w.slice(0, -2), br = r.slice(0, -2);
    if (wr.has(bw + "\t" + br)) return wr.get(bw + "\t" + br);
  }
  if (w && !/[一-龥々]/.test(w) && wm.has(w)) return wm.get(w);
  const rp = rm.get(r);
  if (rp != null && rp >= 0) return rp;
  return -1;
}
function buildJaPitchSpan(word, reading, pitch, compact) {
  const style = jaPitchStyle();
  const moras = splitJaMoras(String(reading || "").trim());
  if (pitch < 0 || moras.length < 2) return document.createTextNode(String(reading || ""));
  const lv = moras.map((_, i) => (pitch === 0 ? (i === 0 ? 0 : 1) : pitch === 1 ? (i === 0 ? 1 : 0) : (i === 0 ? 0 : i < pitch ? 1 : 0)));
  if (style === "arrow") {
    const cw = compact ? 15 : 22, pad = compact ? 4 : 6, h = compact ? 14 : 18;
    const yHi = compact ? 3.5 : 4.5, yLo = h - (compact ? 3 : 4);
    const W = moras.length * cw + pad * 2;
    const pts = lv.map((v, i) => ({ x: pad + i * cw + cw / 2, y: v ? yHi : yLo }));
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("width", String(W));
    svg.setAttribute("height", String(h));
    svg.setAttribute("viewBox", `0 0 ${W} ${h}`);
    svg.setAttribute("class", "jp-arr-svg");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" "));
    svg.appendChild(path);
    const addHead = (x0, y0, x1, y1, mx, my, len) => {
      const ang = Math.atan2(y1 - y0, x1 - x0);
      const pl = document.createElementNS(ns, "polyline");
      const p1 = `${(mx - len * Math.cos(ang - 0.55)).toFixed(1)},${(my - len * Math.sin(ang - 0.55)).toFixed(1)}`;
      const p2 = `${mx.toFixed(1)},${my.toFixed(1)}`;
      const p3 = `${(mx - len * Math.cos(ang + 0.55)).toFixed(1)},${(my - len * Math.sin(ang + 0.55)).toFixed(1)}`;
      pl.setAttribute("points", `${p1} ${p2} ${p3}`);
      svg.appendChild(pl);
    };
    const aLen = compact ? 4.2 : 5.2;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].y !== pts[i - 1].y) addHead(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, (pts[i - 1].x + pts[i].x) / 2, (pts[i - 1].y + pts[i].y) / 2, aLen);
    }
    const last = pts[pts.length - 1], prev = pts[pts.length - 2];
    addHead(prev.x, prev.y, last.x, last.y, last.x, last.y, aLen);
    const row = el("span", { class: "jp-arr-txt", style: `padding:0 ${pad}px` }, moras.map((m) => el("span", { style: `width:${cw}px` }, m)));
    return el("span", { class: "jp-arr" + (compact ? " sm" : ""), lang: "ja", title: `도쿄 표준 높낮이 [${pitch}]` }, row, svg);
  }
  return el("span", { class: "jp-step" + (compact ? " sm" : ""), lang: "ja", title: `도쿄 표준 높낮이 [${pitch}]` },
    moras.map((m, i) => el("span", { class: "jp-m" + (lv[i] ? " hi" : "") + (pitch > 0 && i === pitch - 1 ? " drop" : "") }, m)));
}
function jaPitchNode(word, reading, { compact = false } = {}) {
  const rd = String(reading || "").trim();
  if (!rd || LANG !== "ja" || jaPitchStyle() === "off") return rd;
  if (!JA_PITCH.ready) {
    loadJaPitch();
    const sp = el("span", { class: "ja-rd-pending" }, rd);
    sp.dataset.pw = String(word || "");
    sp.dataset.pr = rd;
    sp.dataset.pc = compact ? "1" : "0";
    return sp;
  }
  const p = jaPitchOf(word, rd);
  return p >= 0 ? buildJaPitchSpan(word, rd, p, compact) : rd;
}
function hydrateJaPitch() {
  if (!JA_PITCH.ready || LANG !== "ja" || jaPitchStyle() === "off") return;
  document.querySelectorAll(".ja-rd-pending").forEach((sp) => {
    const w = sp.dataset.pw || "", r = sp.dataset.pr || "", compact = sp.dataset.pc === "1";
    const p = jaPitchOf(w, r);
    if (p >= 0) sp.replaceWith(buildJaPitchSpan(w, r, p, compact));
    else sp.classList.remove("ja-rd-pending");
  });
}
let VB = null;               // 단어장 상태
let SAVED = new Set();       // 저장한 말
let SAVED_IDS = new Map();   // 저장한 말 -> 서버 id 매핑
function syncStarButtons(key, isOn) {
  document.querySelectorAll("button.star").forEach((btn) => {
    if (btn.dataset.starKey !== key) return;
    btn.textContent = isOn ? "⭐" : "☆";
    btn.classList.toggle("on", isOn);
    btn.title = isOn ? "복습함 저장 해제" : "복습함에 저장";
  });
}
// ⭐ 저장 토글 단추: 누르면 단어장에 담고, 다시 누르면 저장 해제
function starBtn({ text, reading = "", meaning_ko = "", kind = "word", ex_ja = "", ex_ko = "" }) {
  const key = String(text || "").trim();
  const on = () => SAVED.has(key);
  const b = el("button", { class: "mini star" + (on() ? " on" : ""), title: on() ? "복습함 저장 해제" : "복습함에 저장" }, on() ? "⭐" : "☆");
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
        toast("복습함 저장을 해제했어요");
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
        toast("복습함에 저장했어요");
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
  } }, `☆ 「${text.length > 12 ? text.slice(0, 12) + "…" : text}」 복습함에`);
  document.body.append(pickChip);
  const touch = matchMedia("(pointer: coarse)").matches;
  const top = touch ? Math.min(innerHeight - 56, rect.bottom + 34) : rect.top > 60 ? rect.top - 46 : rect.bottom + 8;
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
  if (!t || t.closest?.("input, textarea, select, a, .choice, .en-ord-chip, .en-chk-pill, .esr-chip, .star, .mini, .tool, .primary, .secondary, .ghost-btn, .vt-ico-btn, .pat-mic-btn, .spkc-mic, .vp-btn, .vl-sp, .vl-del, .qa-q-back, .back-btn, .tabs, .read-text.tap, .rd-peek")) return;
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
// 영어: Chirp 3 HD, 억양 4가지 × 여2·남2 (12/9). 열쇠 앞머리가 억양(없으면 미국). 서버 VOICE_CATALOG 와 열쇠를 맞출 것
const TTS_ACCENTS = [["us", "🇺🇸 미국"], ["uk", "🇬🇧 영국"], ["in", "🇮🇳 인도"], ["au", "🇦🇺 호주"]];
const TTS_ACCENT_KEYS = TTS_ACCENTS.map(([a]) => a);
const accentOf = (k) => (/^(uk|in|au)_/.exec(k || "") || [, "us"])[1];
const voiceGender = (k) => /_(m|m2)$|^(m|m2)$/.test(k || "") ? "m" : "f";
const TTS_VOICES = LANG === "en" ? [
  ["random", "🎲 랜덤 (억양 섞기)"],
  ["f", "여성 1 · 따뜻함"], ["f2", "여성 2 · 산뜻함"], ["m", "남성 1 · 경쾌함"], ["m2", "남성 2 · 친근함"],
  ["uk_f", "여성 1 · 경쾌함"], ["uk_f2", "여성 2 · 부드러움"], ["uk_m", "남성 1 · 편한 말투"], ["uk_m2", "남성 2 · 느긋함"],
  ["in_f", "여성 1 · 산뜻함"], ["in_f2", "여성 2 · 경쾌함"], ["in_m", "남성 1 · 느긋함"], ["in_m2", "남성 2 · 경쾌함"],
  ["au_f", "여성 1 · 느긋함"], ["au_f2", "여성 2 · 따뜻함"], ["au_m", "남성 1 · 생기 있음"], ["au_m2", "남성 2 · 친근함"],
] : [
  ["random", "🎲 랜덤 (남·녀 4명)"],
  ["f", "여성 1 · 산뜻함"],
  ["f2", "여성 2 · 따뜻함"],
  ["m", "남성 1 · 편한 말투"],
  ["m2", "남성 2 · 경쾌함"],
];
const TTS_VOICE_POOL = TTS_VOICES.map(([k]) => k).filter((k) => k !== "random");
const ttsEngine = () => getPref("ttsEngine", "google");
const ttsVoice = () => getPref("ttsVoice", "f");
// 영어 억양 다중 선택(예: ["us", "uk", "au"]). 저장값이 없으면 기존 ttsVoice 설정에서 호환 도출
function ttsAccents() {
  if (LANG !== "en") return [];
  const raw = getPref("ttsAccents", "");
  if (raw) {
    const set = new Set(String(raw).split(",").map((x) => x.trim()).filter((a) => TTS_ACCENT_KEYS.includes(a)));
    if (set.size) return TTS_ACCENT_KEYS.filter((a) => set.has(a));
  }
  const v = ttsVoice();
  if (v === "random" || v === "mix_f" || v === "mix_m") return [...TTS_ACCENT_KEYS];
  return [accentOf(v)];
}
function setTtsAccents(list) {
  const set = new Set((list || []).filter((a) => TTS_ACCENT_KEYS.includes(a)));
  const ordered = TTS_ACCENT_KEYS.filter((a) => set.has(a));
  if (!ordered.length) return null;
  setPref("ttsAccents", ordered.join(","));
  return ordered;
}
function ttsVoicePool(accents = ttsAccents()) {
  if (LANG !== "en") return TTS_VOICE_POOL;
  const set = new Set(accents);
  const sub = TTS_VOICE_POOL.filter((k) => set.has(accentOf(k)));
  return sub.length ? sub : TTS_VOICE_POOL;
}
function listenVoiceSig() {
  const v = ttsVoice();
  return LANG === "en" ? `${ttsAccents().join("-")}_${v}` : v;
}
const useGoogleTts = () => ttsEngine() !== "browser" && !TTS_BROKEN;
// 일본어는 읽는 법을 함께 보내기 시작하면서 v5(예전에 잘못 읽은 소리를 버림). 영어는 그대로 v4
const TTS_CACHE = LANG === "ja" ? "talk-tts-v6" : "talk-tts-v4";
const GTTS = { el: null, gen: 0, mem: new Map(), inflight: new Map() };
// 목소리를 바꾸며 캐시 이름을 올렸으니 예전 캐시는 지움(폰 저장 공간)
if ("caches" in window) ["talk-tts-v1", "talk-tts-v2", "talk-tts-v3", ...(LANG === "ja" ? ["talk-tts-v4", "talk-tts-v5"] : [])].forEach((n) => caches.delete(n).catch(() => {}));

function ttsHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function resolveTtsVoice(clean, voice = ttsVoice()) {
  const pool = ttsVoicePool();
  if (voice === "random") return pool[parseInt(ttsHash(clean), 36) % pool.length];
  if (voice === "mix_f" || voice === "mix_m") {
    const g = voice === "mix_m" ? "m" : "f";
    const gp = pool.filter((k) => voiceGender(k) === g);
    const use = gp.length ? gp : pool;
    return use[parseInt(ttsHash(clean), 36) % use.length];
  }
  return TTS_VOICE_POOL.includes(voice) ? voice : (pool[0] || TTS_VOICE_POOL[0]);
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
  const reading = effLang === "ja" ? JA_READS.get(clean) || "" : "";
  const h = ttsHash(clean) + (reading ? "." + ttsHash(reading) : "");
  const ck = `${effLang}:${vKey}:${h}:${clean.length}`;
  if (GTTS.mem.has(ck)) return Promise.resolve(GTTS.mem.get(ck));
  if (GTTS.inflight.has(ck)) return GTTS.inflight.get(ck);
  const cachePath = `/talk-tts/${effLang}/${vKey}/${h}-${clean.length}`;
  const p = (async () => {
    try {
      const cache = "caches" in window ? await caches.open(TTS_CACHE).catch(() => null) : null;
      const hit = cache && (await cache.match(cachePath));
      if (hit) {
        const blob = await hit.blob();
        return gttsRemember(ck, URL.createObjectURL(blob));
      }
      const r = await api("/api/tts/speak", { method: "POST", body: JSON.stringify({ text: clean, voice: vKey, ...(ttsLang ? { ttsLang } : {}), ...(reading ? { reading } : effLang === "ja" && JA_HINTS.has(clean) ? { hints: JA_HINTS.get(clean) } : {}) }) });
      const blob = b64Blob(r.mp3);
      if (S?.tts && r.used != null) S.tts.used = r.used;
      if (!r.guess) cache?.put(cachePath, new Response(blob, { headers: { "content-type": "audio/mpeg" } })).catch(() => {});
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

// 곧 누를 소리를 미리 받아 둠(누른 뒤에 서버에서 만들면 1초 넘게 늦음). 한 번에 하나씩만 받고, 새로 부르면 남은 줄은 버리고 바꿈.
// 여기서 받은 소리는 speak() 가 같은 글 · 같은 목소리일 때 그대로 씀. 미리 받기가 실패하면 조용히 멈추고, 누를 때 다시 받음
const WARM = { q: [], busy: false };
async function warmTts(texts) {
  WARM.q = [...new Set((texts || []).map((t) => String(t || "").trim()).filter(Boolean))];
  if (WARM.busy) return;
  WARM.busy = true;
  try {
    while (WARM.q.length && useGoogleTts()) await fetchTtsUrl(WARM.q.shift());
  } catch { WARM.q = []; } finally { WARM.busy = false; }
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
  // 기기 음성은 읽는 법을 받지 못하므로, 낱말 하나면 아는 읽기로 바꿔 읽힘
  const rd = LANG === "ja" && ttsLang !== "ko" && !/[ぁ-ん]/.test(text) ? JA_READS.get(String(text).trim()) : "";
  const u = new SpeechSynthesisUtterance(rd || text);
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
  if (QF && !QF.pane.contains(btn)) { QF.after.push(() => onEnd?.()); return; } // 말 찾기를 보는 동안 뒤 화면은 소리를 내지 않음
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
const AP = { text: "", sents: [], i: 0, playing: false, single: false, gen: 0, views: new Set() };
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
function plPlay(from, { single = false } = {}) {
  if (from != null) AP.i = from;
  if (AP.i >= AP.sents.length) AP.i = 0;
  if (LA.el && !LA.el.paused) audioStop();
  stopSpeak();
  AP.single = !!single;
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
    u.onend = () => { if (gen !== AP.gen) return; if (AP.single) { AP.playing = false; noiseOff(); setLessonCoachMood("listen", ""); plNotify(); return; } AP.i++; if (AP.i >= AP.sents.length) noiseOff(); next(); };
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
        onEnd: () => { if (gen !== AP.gen) return; if (AP.single) { AP.playing = false; noiseOff(); setLessonCoachMood("listen", ""); plNotify(); return; } AP.i++; if (AP.i >= AP.sents.length) noiseOff(); next(); },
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
function playReply(text) { if (QF) { QF.after.push(() => playReply(text)); return; } plLoad(text); AP.text = text; plPlay(0); }

// 말풍선마다 붙는 조작 줄
function playerTools(text) {
  const mine = () => AP.text === text;
  const sents = splitSents(text);
  const multi = sents.length > 1;
  const curIdx = () => (!mine() ? 0 : AP.i >= AP.sents.length ? Math.max(0, AP.sents.length - 1) : Math.max(0, AP.i));
  const playB = el("button", { class: "tool" });
  const restartB = el("button", { class: "tool", title: "처음부터" }, "⏮");
  const prevB = multi ? el("button", { class: "tool pl-step", title: "이전 문장만 듣기" }, "‹") : null;
  const againB = el("button", { class: "tool", title: "현재 문장만 다시 듣기" }, "↺ 한 문장");
  const nextB = multi ? el("button", { class: "tool pl-step", title: "다음 문장만 듣기" }, "›") : null;
  const speedB = el("button", { class: "tool", title: "속도" });
  const pos = el("span", { class: "pl-pos" });
  const draw = () => {
    if (playB._mounted && !playB.isConnected) { AP.views.delete(draw); return; }
    const on = mine() && AP.playing;
    playB.textContent = on ? "⏸ 멈춤" : mine() && AP.i > 0 && AP.i < AP.sents.length ? "▶ 이어" : "▶ 듣기";
    playB.classList.toggle("speaking", on);
    speedB.textContent = `${speedMul()}×`;
    if (multi) {
      const idx = curIdx();
      const len = mine() ? AP.sents.length : sents.length;
      pos.textContent = `${Math.min(idx + 1, len)}/${len}`;
      prevB.disabled = idx <= 0;
      nextB.disabled = idx >= len - 1;
    } else {
      pos.textContent = "";
    }
  };
  playB.onclick = () => { if (mine() && AP.playing) plPause(); else { plLoad(text); plPlay(); } };
  restartB.onclick = () => { plLoad(text); plPlay(0); };
  againB.onclick = () => { plLoad(text); plPlay(curIdx(), { single: true }); };
  if (prevB) prevB.onclick = () => { plLoad(text); plPlay(Math.max(0, curIdx() - 1), { single: true }); };
  if (nextB) nextB.onclick = () => { plLoad(text); plPlay(Math.min(AP.sents.length - 1, curIdx() + 1), { single: true }); };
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
  setTimeout(() => { playB._mounted = true; }, 0);
  return [playB, restartB, prevB, againB, nextB, speedB, pos].filter(Boolean);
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
  if (!$("#appVer")) $(".brand").append(el("span", { id: "appVer", class: "app-ver", title: `현재 앱 버전 ${APP_VER}` }, APP_VER));
  else $("#appVer").textContent = APP_VER;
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
    ...(LANG === "ja" ? [
      el("div", { class: "h" }, "요미카타 높낮이 (도쿄 표준 악센트)"),
      el("div", { class: "chips" }, [["step", "윗선 + ↓ (추천)"], ["arrow", "아래 대각선 화살표"], ["off", "끄기"]].map(([v, t]) => el("button", { class: "chip" + (jaPitchStyle() === v ? " on" : ""), onclick: () => {
        localStorage.setItem("jaPitchStyle", v); openSettingsModal(); if (currentView === "weak") renderWeak(); else if (currentView === "course") renderCourse();
      } }, t))),
      jaPitchStyle() !== "off" ? el("div", { class: "jp-preview" },
        [["雨", "あめ", "비"], ["飴", "あめ", "사탕"], ["食べる", "たべる", "먹다"], ["公園", "こうえん", "공원"]].map(([w, r, m]) =>
          el("span", { class: "jp-prev-item" }, el("b", { lang: "ja" }, w), " ", jaPitchNode(w, r, { compact: true }), el("small", {}, m)))) : null,
      el("div", { class: "level-desc" }, "표준어 사전(12만 어휘) 기준으로 낱말·표현의 높낮이를 표시해요. 사전에 없는 문장·고유명사는 틀린 표시 없이 원래대로 나와요."),
    ] : []),
    el("div", { class: "h" }, "통과할 때 띵동 소리"),
    el("div", { class: "chips" }, [["1", "켜기"], ["0", "끄기"]].map(([v, t]) => el("button", { class: "chip" + (getPref("passSound", "1") === v ? " on" : ""), onclick: () => {
      setPref("passSound", v); openSettingsModal(); if (v === "1") dingDong();
    } }, t))),
    el("div", { class: "h" }, "내 발음 녹음 (🎙 내 발음 듣기)"),
    el("div", { class: "chips" }, [[false, "끄기 (인식 우선)"], [true, "켜기"]].map(([v, t]) => el("button", { class: "chip" + (myRecOn() === v ? " on" : ""), onclick: () => {
      setPref("myRec", v ? "1" : "0"); openSettingsModal();
    } }, t))),
    el("div", { class: "level-desc" }, DUAL_MIC_OK ? "말하는 동안 내 목소리를 녹음해 원어민 발음과 비교해요." : "폰에서는 녹음과 음성 인식이 마이크를 같이 못 써서, 켜면 「잘 못 들었어요」가 자꾸 나올 수 있어요. 그래서 기본은 꺼 두었어요."),
    el("div", { class: "h" }, "쉬었다 말해도 이어 듣기"),
    el("div", { class: "chips" }, [["1", "켜기"], ["0", "끄기 (예전 방식)"]].map(([v, t]) => el("button", { class: "chip" + ((recContOn() ? "1" : "0") === v ? " on" : ""), onclick: () => {
      localStorage.setItem("recCont", v); openSettingsModal();
    } }, t)),
      el("button", { class: "chip", onclick: async () => {
        const d = localStorage.getItem("recDbg");
        if (!d) return toast("아직 기록이 없어요. 마이크로 한 번 말한 뒤 눌러 주세요.");
        try { await navigator.clipboard.writeText(d); toast("마이크 기록을 복사했어요."); } catch { prompt("아래 글을 복사해 주세요", d); }
      } }, "마이크 기록 복사")),
    el("div", { class: "level-desc" }, "말하다 잠깐 쉬어도 마이크를 끊지 않고 계속 들어요. 같은 말이 두 번씩 찍히면 끄고, 「마이크 기록 복사」로 기록을 보내 주세요."),
    el("div", { class: "h" }, "음성 엔진 (전체 앱 적용)"),
    el("div", { class: "chips" }, [["google", "✨ Google 원어민 (Chirp 3 HD)"], ["browser", "브라우저 기본 음성"]].map(([k, t]) => el("button", { class: "chip" + (ttsEngine() === k ? " on" : ""), onclick: () => {
      setPref("ttsEngine", k);
      if (k === "google") { TTS_BROKEN = false; TTS_WARNED = false; LA.failed = null; }
      openSettingsModal();
      speak(LANG === "en" ? "Hello! Let's practice together today." : "こんにちは。今日も頑張りましょう。");
    } }, t))),
    ...(ttsEngine() !== "browser" ? (() => {
      const curAcc = LANG === "en" ? ttsAccents() : [];
      const curV = ttsVoice();
      const multiAcc = LANG === "en" && curAcc.length > 1;
      const accNames = curAcc.map((a) => (TTS_ACCENTS.find(([k]) => k === a)?.[1] || a).replace(/^[^\s]+\s/, "")).join(" · ");
      const resetListenCache = () => { TTS_BROKEN = false; TTS_WARNED = false; LA.failed = null; LA.id = null; LA.sig = null; audioStop(); };
      const voiceChips = multiAcc
        ? [["random", "🎲 남·녀 모두 섞기"], ["mix_f", "👩 여성만 섞기"], ["mix_m", "👨 남성만 섞기"]]
        : TTS_VOICES.filter(([k]) => LANG !== "en" || k === "random" || accentOf(k) === curAcc[0])
            .map(([k, t]) => k === "random" && LANG === "en" ? [k, `🎲 랜덤 (${accNames} 섞기)`] : [k, t]);
      const sampleFor = (vKey, accs) => {
        const pool = ttsVoicePool(accs);
        if (vKey === "random") return pool[Math.floor(Math.random() * pool.length)];
        if (vKey === "mix_f" || vKey === "mix_m") {
          const gp = pool.filter((k) => voiceGender(k) === (vKey === "mix_m" ? "m" : "f"));
          const u = gp.length ? gp : pool;
          return u[Math.floor(Math.random() * u.length)];
        }
        return vKey;
      };
      return [
        el("div", { class: "h" }, LANG === "en" ? "원어민 목소리 (억양 여러 개 동시 선택 · 듣기에도 적용)" : "원어민 목소리 (수업·듣기 전체 적용)"),
        ...(LANG === "en" ? [el("div", { class: "chips" }, TTS_ACCENTS.map(([a, t]) => el("button", { class: "chip" + (curAcc.includes(a) ? " on" : ""), onclick: () => {
          const on = curAcc.includes(a);
          if (on && curAcc.length <= 1) { toast("억양은 최소 1개 이상 선택해 주세요"); return; }
          const nextAcc = setTtsAccents(on ? curAcc.filter((x) => x !== a) : [...curAcc, a]);
          if (!nextAcc) return;
          let nextV = curV;
          if (nextAcc.length > 1) {
            if (!["random", "mix_f", "mix_m"].includes(nextV)) nextV = "random";
          } else {
            const onlyAcc = nextAcc[0];
            if (nextV === "mix_f") nextV = onlyAcc === "us" ? "f" : `${onlyAcc}_f`;
            else if (nextV === "mix_m") nextV = onlyAcc === "us" ? "m" : `${onlyAcc}_m`;
            else if (nextV !== "random" && accentOf(nextV) !== onlyAcc) {
              const g = voiceGender(nextV);
              nextV = onlyAcc === "us" ? g : `${onlyAcc}_${g}`;
            }
          }
          setPref("ttsVoice", nextV);
          resetListenCache();
          openSettingsModal();
          const previewAcc = on ? nextAcc[0] : a;
          const previewV = !on ? (previewAcc === "us" ? "f" : `${previewAcc}_f`) : sampleFor(nextV, nextAcc);
          speak("Hello! Let's practice together today.", { voice: previewV });
        } }, t)))] : []),
        el("div", { class: "chips" }, voiceChips.map(([k, t]) => el("button", { class: "chip" + (curV === k ? " on" : ""), onclick: () => {
          setPref("ttsVoice", k);
          if (LANG === "en" && !["random", "mix_f", "mix_m"].includes(k)) setTtsAccents([accentOf(k)]);
          resetListenCache();
          openSettingsModal();
          speak(LANG === "en" ? "Hello! Let's practice together today." : "こんにちは。今日も頑張りましょう。", { voice: sampleFor(k, LANG === "en" ? ttsAccents() : []) });
        } }, t))),
        el("div", { class: "level-desc" }, TTS_BROKEN
          ? "현재 서버에서 Google 음성을 불러올 수 없어 브라우저 음성으로 자동 전환된 상태예요. 위 버튼을 다시 눌러 재시도할 수 있어요."
          : LANG === "en"
            ? (multiAcc
                ? `선택한 ${accNames} 억양(${ttsVoicePool(curAcc).length}명)이 수업·듣기 대화에 골고루 섞여 나와요. 한 번 들은 문장은 기기에 캐시되어 즉시 재생돼요.`
                : `${accNames} 억양 원어민 목소리가 수업과 듣기·읽기 전체에 적용돼요. 억양을 여러 개 누르면 미국·영국·호주 등을 동시에 섞어 들을 수 있어요.`)
            : "고른 원어민 목소리가 수업과 듣기·읽기 전체에 적용돼요. 🎲 랜덤은 남·녀 4명이 번갈아 나오며, 한 번 들은 문장은 기기에 캐시되어 즉시 재생돼요."),
      ];
    })() : [
      el("div", { class: "h" }, "브라우저 목소리"),
      el("div", { class: "voice-row", style: "margin-top:0" }, sel),
    ]),
    el("div", { class: "h" }, `하루 목표 점수 (현재 ${S.profile.dailyGoal}점)`),
    el("div", { class: "chips" }, [100, 200, 300, 500, 800].map((v) => el("button", { class: "chip" + (S.profile.dailyGoal === v ? " on" : ""), onclick: () => setDailyGoal(v) }, `${v}점`))),
    el("div", { class: "goal-row" }, goalIn, goalSave),
    el("div", { class: "voice-row", style: "margin-top:14px" }, `버전 ${APP_VER} · 모델 ${S.model} · 오늘 $${S.cost.today.toFixed(3)} · 이번 달 $${S.cost.month.toFixed(2)}` + (S.tts ? ` · Google 음성 ${Math.round(S.tts.used / 1000)}천 / ${S.tts.cap / 10000}만 자` : "")),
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

  // 오늘 할 것 세 줄: 누르면 바로 그 일로 들어감(12/2: 홈에서 수업까지 두 번 눌러야 했고, 타일 네 개는 아래 탭과 같은 곳이었음)
  const co = S.course?.v === 2 ? S.course : null;
  const nd = co ? co.plan.find((d) => !co.done[d.n]) : null;
  const wsH = co ? weekStats(co) : null;
  const doneToday = co ? Object.entries(co.done || {}).filter(([, v]) => v?.date === S.today).map(([n]) => Number(n)) : [];
  const running = !!(CR && co && nd && CR.key === co.key && !CR.study && CR.day === nd.n);
  const goLesson = () => {
    if (!co || !nd || CR?.study) return switchView("course");
    COURSE_AWAY = false;
    switchView("course");
    openDay(nd.n);
  };
  const todo = (cls, ico, title, sub, onclick) => el("button", { class: "challenge todo " + cls, onclick }, el("span", { class: "ico" }, ico), el("div", {}, el("b", {}, title), el("span", {}, sub)));
  const lessonDone = doneToday.length > 0 && !running;
  const courseCard = !S.course ? todo("course-cta", "📅", `${LNAME} 코스 시작하기`, "진단 시험으로 반을 정하고 주 몇 회 목표로", goLesson)
    : !co ? todo("course-cta", "📅", "코스 방식이 바뀌었어요 · 주 횟수 정하기", "눌러서 정해 주세요", goLesson)
    : !nd ? todo("course-cta", "📅", `${co.name} 4주 끝 · 진단 보기`, "처음 점수와 견줘 보세요", goLesson)
    : lessonDone ? todo("done", "✓", `오늘 수업 끝 (${doneToday.join("·")}회차) · 이번 주 ${wsH.now}/${co.perWeek}`, `더 하려면 눌러요 · 다음은 ${nd.n}회차${nd.test ? " 주간 시험" : ""}`, goLesson)
    : todo("course-cta", running ? "▶" : "📅",
        running ? `${co.name} ${nd.n}회차 이어 하기` : `${co.name} ${nd.n}회차${nd.test ? " 주간 시험" : ""} 시작`,
        running ? `${stepsOf().length}단계 중 ${Math.min(CR.step + 1, stepsOf().length)}단계 · ${nd.pattern}` : `${nd.theme_ko} · ${nd.pattern} · 이번 주 ${wsH.now}/${co.perWeek}`, goLesson);

  // 복습함: 오늘 몇 개인지는 복습함 자료를 받아야 알 수 있어 뒤에서 한 번 받아 옴
  if (!RV && !HOME_RV_TRIED) { HOME_RV_TRIED = true; rvLoad(true); }
  const rvN = (RV?.today?.count || 0) + RV_PATS; // 낱말 + 다시 볼 때가 된 배운 문형 문장(158)
  const reviewRow = rvN
    ? todo("", "📒", `복습 ${rvN}개 · 약 ${Math.max(1, Math.round((rvN * 15) / 60))}분`, RV_PATS ? `배운 문형 ${RV_PATS}문장부터 나와요` : "배운 말을 잊을 만할 때 다시 만나요", () => { switchView("weak"); startReview(0); })
    : todo(RV?.today?.done ? "done" : "", RV?.today?.done ? "✓" : "📒", RV?.today?.done ? `오늘 복습 끝 (${RV.today.done}개)` : "복습함", RV ? (RV.today?.done ? "내일 다시 만나요" : "오늘 복습할 것이 아직 없어요") : "불러오는 중…", () => switchView("weak"));

  // 듣기: 코스에서 배운 말이 다시 나오는 1분 듣기. 만들어 둔 것이 있으면 그것부터
  const heardToday = (S.listenings || []).some((x) => x.date === S.today);
  const listenRow = todo(heardToday ? "done" : "", heardToday ? "✓" : "🎧",
    heardToday ? "오늘 듣기 끝" : S.course ? "오늘 듣기 · 배운 말로 1분" : "오늘 듣기 · 1분",
    heardToday ? "더 들으려면 눌러요" : S.course ? "막 배운 문형과 낱말이 다른 장면에서 다시 나와요" : "지금 단계에 맞는 짧은 듣기",
    () => {
      RM = "listen"; localStorage.setItem("readMode", "listen");
      const ready = LS.phase === "ready" || (LS.phase === "idle" && S.listening);
      switchView("read");
      if (!heardToday && !ready && LS.phase === "idle" && !LS.loading) fetchListening(true);
    });

  const regName = (REGISTERS.find(([k]) => k === pick.register) || REGISTERS[0])[1];
  const setBar = el("button", { class: "set-bar", onclick: openSettingsModal },
    el("div", { class: "sb-main" },
      el("b", {}, "⚙️ 소리·말투·목표 설정"),
      el("span", {}, `${regName} · ${speedMul()}× · ${envOf().name} · 자막 ${showSub ? "항상" : "가림"}${autoSend ? " · 자동전송" : ""} · 목표 ${goal}점`)),
    el("em", {}, "바꾸기 ›"));

  put(root,
    !S.hasKey ? el("div", { class: "err-msg", style: "margin-left:0" }, ".env 에 ANTHROPIC_API_KEY 가 없어서 수업을 할 수 없어요.") : null,
    el("div", { class: "h", style: "margin-top:0" }, "오늘 할 것"),
    courseCard, reviewRow, listenRow, cont,
    LANG === "en" ? todo("lumen-row", "💬", "루멘에게 물어보기", "내 기록을 보고 잘하고 있는지, 다음엔 뭘 할지 같이 봐요", lumenOpen) : null,
    idcard, setBar
  );
}
let HOME_RV_TRIED = false;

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
  PG = { fb: false };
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

// ---------- 한 장씩 보기: ① 상대 말 → (내 답) → ② 바로 교정(모범 답안 따라 말하기는 그 장에서, 하고 싶을 때만) → 다음 장 ----------
let LV = localStorage.getItem("lessonView") || "page"; // page | chat
let PG = { fb: false };     // fb: 방금 내 답의 교정 장을 보여 줄 차례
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

// reading 이 정말 이 문장(target)의 읽기인가(183). 회화 「다시 말하기」는 natural(더 자연스럽게 고친 문장)을 말하는데 읽기는 corrected(문법만 고친 문장)의 것이 올 때가 있음.
// 히라가나 · 가타카나 자리만 차례대로 견줘 8할이 안 맞으면 다른 문장의 읽기로 보고 읽기 없이 채점함
let JA_FIT_MEMO = { k: "", v: true };
function jaFitReading(target, reading) {
  if (!reading || LANG !== "ja") return reading || "";
  const k = target + String.fromCharCode(1) + reading;
  if (JA_FIT_MEMO.k !== k) {
    const kana = [...normJaRaw(target)].filter((c) => c >= "ぁ" && c <= "ん"), r = [...normJaRaw(reading)];
    JA_FIT_MEMO = { k, v: kana.length < 5 || lcsSeq(kana, r).filter(Boolean).length >= kana.length * 0.8 };
  }
  return JA_FIT_MEMO.v ? reading : "";
}
// 문장의 4할도 말하지 않았으면 무엇이 맞았든 통과가 아님(183). 짧은 문장은 한자 한 자가 가나 여러 자라 빼 둠
const jaTooShort = (targetNorm, saidNorm) => targetNorm.length >= 12 && saidNorm.length < targetNorm.length * 0.4;

// target(한자·숫자 포함)과 reading(히라가나)을 대조해 한자/숫자 덩어리 -> 히라가나 매핑 추출 (한자 숫자↔아라비아 숫자 별칭 포함)
function extractKanjiReadings(target, reading) {
  const t = normJaRaw(target), r = normJaRaw(reading);
  if (!t || !r || t === r) return [];
  const parts = t.match(KANJI_NUM_RUN_RE) || [];
  const map = [];
  const seen = new Set();
  const add = (k, v) => { if (k && v && !seen.has(k)) { seen.add(k); map.push([k, v]); } };
  // lost: 앞의 가나 자리를 읽기에서 못 찾아 지금 어디인지 모르는 상태. 다음 가나 자리를 찾을 때까지 한자 읽기를 정하지 않음.
  // 예전에는 못 찾으면 나머지 읽기 전부를 그 한자 하나의 읽기로 삼아, 첫 낱말 「10人」만 말해도 문장 전체를 말한 것이 됐음(사용자 지적 12/29, 183)
  let ri = 0, lost = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!KANJI_NUM_RE.test(p)) {
      const idx = r.indexOf(p, ri);
      lost = idx < 0;
      if (!lost) ri = idx + p.length;
      continue;
    }
    if (lost) continue;
    const nextAnchor = parts[i + 1];
    let end = r.length;
    if (nextAnchor && !KANJI_NUM_RE.test(nextAnchor)) {
      const idx = r.indexOf(nextAnchor, ri + 1);
      if (idx <= ri) { lost = true; continue; }
      end = idx;
    }
    const rd = r.slice(ri, end);
    if (rd.length > [...p].length * 5 + 2) { lost = true; continue; } // 한자 한 자의 읽기로는 너무 긺(承る 의 うけたまわ 가 다섯 자)
    if (rd) {
      add(p, rd);
      const pn = normJaStr(p);
      if (pn && pn !== p) add(pn, rd);
    }
    ri = end;
  }
  map.rd = r; // 문장 전체의 읽는 법(dictReadRuns 가 씀). sort 는 같은 배열을 돌려주므로 그대로 따라감
  return map.sort((a, b) => b[0].length - a[0].length);
}
// ── 같은 소리의 다른 한자 (121) ──
// 음성 인식은 소리가 같으면 다른 한자로 적기도 함(回線 → 海鮮 · 開戦, 機械 → 機会, 熱い → 暑い). 말은 맞게 했는데 글자가 달라 틀렸다고 나왔음
// (사용자 지적 12/6. 12/5 의 115 는 가타카나로 적힌 경우만 고쳤고 다른 한자로 적힌 경우는 빠져 있었음).
// 한자마다 읽는 법(음독 전부 + 헷갈리기 쉬운 훈독 어간)을 표로 두고, 인식된 한자 낱말이 모범 낱말과 같은 소리로 읽히는지 따짐.
// 표에 없는 읽기(숙자훈 今日 · 大人 등)는 판정하지 못해 예전처럼 다르다고 봄
const KANJI_ON_SRC = "あ:亜|あい:愛哀挨曖|あく:悪握|あつ:圧|あん:安案暗行|い:以位意医委囲胃移異違維遺依偉威為易椅萎彙畏尉慰緯衣唯|いき:域|いく:育|いち:一壱|いつ:一逸|いん:員院飲引印因音陰隠韻姻咽淫|う:右宇雨羽有|うつ:鬱|うん:運雲|え:会絵回依恵|えい:英営映栄永泳衛鋭影詠|えき:駅液益易役疫|えつ:越悦閲謁|えん:円園遠延演援煙塩縁沿炎宴鉛猿艶怨媛|お:汚悪和|おう:王央応横押欧奥往桜皇黄翁凹旺殴|おく:屋億憶臆|おつ:乙|おん:音温恩穏|か:化科家花歌火下加可価夏果過課河貨仮何荷華菓箇架暇稼佳嫁寡禍渦靴苛|が:画賀我芽雅餓牙瓦|かい:会回海界開階改快解械絵灰皆介戒怪拐悔懐壊塊潰楷諧街|がい:外害街概該涯崖骸慨蓋劾|かく:各角確格覚客画閣革拡較獲穫核殻郭隔嚇|がく:学楽額岳顎|かつ:活割括渇滑褐轄葛喝|かっ:合|がつ:月|がっ:合|かん:間感関館漢完官管観簡寒幹巻看刊慣歓汗甘乾患換款環監緩還艦鑑勧陥貫冠缶肝敢棺閑寛憾韓堪喚|がん:元願岸岩眼顔丸含頑玩|き:気機期記起帰基寄規技希喜季紀器旗揮貴危机奇祈軌既棋棄幾忌岐輝騎飢鬼亀毀畿伎己企|ぎ:議技義疑儀宜擬欺犠偽戯|きく:菊|きち:吉|きつ:喫詰吉|きゃく:客却脚|ぎゃく:逆虐|きゅう:九急級球究休給求救旧吸宮泣久丘弓朽糾窮臼嗅及|ぎゅう:牛|きょ:去居挙許巨拒拠虚距|ぎょ:魚漁御|きょう:教強京共協橋経兄境況供狂恐響驚競郷胸鏡叫凶狭矯脅峡挟恭香興享|ぎょう:業行形仰凝暁|きょく:局曲極|ぎょく:玉|きん:金近勤禁均筋緊菌琴謹襟斤僅錦今|ぎん:銀吟|く:区苦句駆九口工久功供宮紅貢|ぐ:具愚惧|くう:空|ぐう:偶遇隅宮|くつ:屈掘窟|くん:君訓勲薫|ぐん:軍郡群|け:化家気仮華懸|げ:下外解夏牙|けい:計経係形軽警型景敬系径継契傾恵携掲啓慶憩渓鶏蛍刑茎競境兄京稽詣憬|げい:芸迎鯨|げき:劇激撃隙|けつ:決結欠血潔穴傑|げつ:月|けん:見県研建件健験権険券検憲賢軒犬剣圏堅嫌献絹遣謙顕肩兼倹繭懸鍵拳間|げん:元原現限減言源厳玄弦幻験眼舷嫌|こ:古戸庫個故固呼己湖雇顧孤誇弧枯鼓虎股去拠|ご:五語後午護誤互呉娯悟碁御期|こう:行高校口工公広交光考好向後港航降康構講興効厚幸皇候功紅硬鋼耕坑攻抗孝更肯荒郊香項稿衡購綱酵控溝江洪甲貢恒拘慌絞黄侯巧喉乞勾梗孔仰格耗|ごう:号合強業郷豪剛拷傲|こく:国告黒谷刻穀酷克石|ごく:極獄|こつ:骨|こん:今金根混婚困紺魂墾懇昆痕献建|ごん:言権勤厳|さ:左作査差砂茶再佐詐鎖唆沙|ざ:座挫|さい:才西再最際細菜祭済採災妻彩裁載歳催債栽砕斎宰塞采切財殺|ざい:在材財罪剤|さく:作昨策冊削索錯酢搾柵|さつ:察殺札刷撮擦冊拶刹|ざつ:雑|さん:三山算産参散賛酸蚕惨桟傘|ざん:残暫斬惨|し:四子市思止死私使始仕氏史司志支紙指姉試詩誌資歯師視士示自次糸至枝姿飼刺施旨脂祉肢嗣諮賜伺雌紫矢恣摯|じ:字時自事持地寺次治辞示耳児似磁除侍慈滋璽餌仕|しき:式色識織|じき:直食|しち:七質|しつ:室質失湿疾執漆嫉叱|じつ:実日|じっ:十|しゃ:社車者写舎謝射捨煮遮斜赦砂|じゃ:邪蛇|しゃく:借尺釈酌爵石赤昔|じゃく:弱若寂着|しゅ:手主取首酒守種修朱殊狩趣珠腫衆|じゅ:受授樹需寿儒呪就従|しゅう:週習終集州秋修収周宗就衆拾襲愁臭舟秀囚酬醜蹴羞執祝袖|じゅう:十住重中従柔渋獣銃充汁縦拾|じゅっ:十|しゅく:宿祝縮淑叔粛|じゅく:熟塾|しゅつ:出|じゅつ:術述|しゅん:春瞬俊旬|じゅん:順準純巡旬盾潤循遵殉准|しょ:書所初暑署処諸庶緒|じょ:女助序除徐叙如|しょう:小少生正性相消商章勝省将象証賞紹招承昇焼照松笑唱傷障称症渉訟詳床装精星声青政従井上清晶衝掌奨硝粧償礁鐘彰肖尚抄沼宵召匠祥詔升憧姓|じょう:上場定乗情常条状城成静盛蒸丈冗浄剰畳壌嬢錠譲醸縄|しょく:食職色植殖触飾織嘱拭|じょく:辱|しん:新心親真進信身神森深申臣針寝診審震振侵浸辛薪慎紳娠唇伸津芯請|じん:人神仁尽陣尋迅甚刃腎臣|す:子主素数守須|ず:図頭豆事|すい:水吹推垂炊帥粋衰遂酔睡穂出|ずい:随髄|すう:数枢崇|すん:寸|せ:世施|ぜ:是|せい:生正西世性成政製制精清青声静晴星整勢省聖誠盛請斉逝誓牲姓征婿醒凄井歳情|ぜい:税説|せき:石赤席積責績昔夕籍跡析隻惜斥脊戚寂|せつ:切説節設雪接折摂窃拙殺刹|ぜつ:絶舌|せん:先千川線船選戦専洗浅泉宣銭染鮮占扇栓旋繊薦践遷潜仙腺詮箋煎羨|ぜん:前全然善禅漸繕膳|そ:組素祖想礎訴租措粗疎塑阻遡狙曽|そう:早走送相想草総争装層創操窓倉巣騒掃燥葬奏双荘捜挿桑壮僧遭槽喪藻霜爽痩踪曽宗|ぞう:増造像象蔵贈臓雑憎|そく:足速息束側則測即促捉塞|ぞく:族続属俗賊|そつ:卒率|そん:村存孫尊損遜|ぞん:存|た:多太他汰|だ:打妥堕惰駄唾蛇|たい:体対大太待台代貸退態帯隊替滞耐胎泰袋怠逮戴堆|だい:大代台第題弟内|たく:宅度卓拓託択沢濯|だく:濁諾|たつ:達|だつ:脱奪|たん:単短炭担探誕端淡嘆胆鍛丹綻旦反壇|だん:男団談断段暖弾壇旦|ち:地知池置値治遅質恥致稚痴緻|ちく:竹築蓄畜逐|ちつ:秩窒|ちゃ:茶|ちゃく:着嫡|ちゅう:中注昼虫柱駐宙忠仲沖抽鋳衷酎|ちょ:著貯緒|ちょう:長町朝鳥調重丁庁頂帳張超兆腸潮徴聴懲彫眺跳挑澄釣弔脹貼嘲|ちょく:直勅捗|ちん:賃沈珍陳鎮朕|つ:都通|つい:対追墜椎|つう:通痛|てい:低定庭弟体丁停提程底抵帝訂締艇邸亭貞逓偵堤呈廷諦|でい:泥|てき:的適敵笛滴摘|てつ:鉄哲徹撤迭|てん:天店点転展典添殿填|でん:電田伝殿|と:図都土度登頭徒途渡塗吐斗妬賭|ど:土度努怒奴|とう:東答頭冬刀当党島投湯等登灯討豆統糖到倒逃盗塔透桃陶筒唐棟搭痘凍謄騰踏闘稲道読納藤|どう:同道動働堂童導銅胴洞瞳|とく:特得徳読督匿篤|どく:読毒独|とつ:突凸|とん:団豚屯頓|どん:鈍曇貪丼|な:南納奈那|ない:内|なん:南男難軟納|に:二仁児尼弐|にく:肉|にち:日|にゅう:入乳柔|にょ:女如|にょう:尿女|にん:人任認忍妊|ねい:寧|ねつ:熱|ねん:年念然燃粘捻|のう:農能脳納濃悩|は:波派破覇把|ば:馬婆罵|はい:配敗背杯拝俳排廃肺輩|ばい:売買倍梅媒培陪賠|はく:白博薄泊迫拍舶伯剥|ばく:麦幕爆暴漠縛博|はち:八鉢|はつ:発髪鉢|ばつ:末抜罰伐閥|はん:半反飯板判版犯班販般範繁搬畔藩帆伴坂阪煩斑氾汎頒|ばん:番万晩板判盤伴蛮|ひ:比皮非悲費飛否彼批秘肥被疲碑避卑罷扉披泌妃|び:美備鼻微尾眉|ひつ:必筆泌匹|ひゃく:百|びゃく:白|ひょう:表氷標評票俵漂拍兵|びょう:病秒平苗描猫|ひん:品貧浜賓頻|びん:便瓶敏貧|ふ:不夫父付府負婦富普布浮符腐膚扶赴敷怖譜賦附訃歩風阜|ぶ:部分無武舞不歩侮奉|ふう:風封夫富|ふく:服福副復複腹幅覆伏|ふつ:払沸仏|ぶつ:物仏|ふん:分粉紛奮噴墳憤雰|ぶん:分文聞|へい:平兵並閉陛柄併塀幣弊病丙蔽餅|べい:米|へき:壁癖璧|べつ:別蔑|へん:変返辺編片偏遍|べん:便勉弁|ほ:歩保補捕舗哺|ぼ:母墓模募暮慕簿|ほう:方法放報訪豊包宝抱崩砲胞芳邦奉峰縫飽倣俸泡褒蜂封|ぼう:望忘防貿暴棒亡坊忙帽房冒傍妨肪紡剖某謀膨乏貌妄|ほく:北|ぼく:木目牧僕墨朴撲睦|ほつ:発|ぼつ:没勃|ほん:本反奔翻|ぼん:凡盆煩|ま:麻摩磨魔|まい:毎米妹枚埋昧|まく:幕膜|まつ:末抹|まん:万満慢漫|み:味未魅眉|みつ:密蜜|みゃく:脈|みょう:名明命妙冥|みん:民眠|む:無武務夢矛霧謀|めい:名明命鳴迷盟銘冥|めつ:滅|めん:面綿免麺|も:模茂|もう:毛望亡猛盲網耗妄|もく:木目黙|もつ:物|もん:問門文聞紋|や:夜野冶弥|やく:役約薬訳益厄躍疫|ゆ:由油輸遊愉諭癒喩|ゆい:由遺唯|ゆう:友有右由遊優勇郵雄誘憂融裕悠猶幽湧|よ:予余預与誉|よう:用曜要洋様葉陽容養羊踊溶腰揚揺擁謡窯庸妖瘍幼|よく:浴欲翌翼抑沃|らい:来雷頼礼|らく:楽落絡酪|らつ:辣|らん:乱卵覧欄濫藍|り:理利里裏離履痢吏璃|りき:力|りく:陸|りつ:立律率|りゃく:略|りゅう:流留立粒隆硫竜柳|りょ:旅慮虜侶|りょう:料両良量領漁了涼療糧寮僚陵猟霊瞭|りょく:力緑|りん:林輪臨隣倫厘鈴|る:留流瑠|るい:類涙累塁|れい:礼例冷令零齢励麗霊隷鈴戻|れき:歴暦|れつ:列烈裂劣|れん:連練恋廉錬|ろ:路炉露賂呂|ろう:老労郎浪廊朗楼漏糧露籠弄|ろく:六録麓緑|ろん:論|わ:和話|わい:賄|わく:惑|わん:湾腕";
const KANJI_KUN_SRC = "あ:会合遭開空明上挙揚飽|あお:青蒼|あか:赤明|あき:秋空飽|あさ:朝麻浅|あし:足脚|あたた:暖温|あたら:新|あつ:暑熱厚集|あと:後跡痕|あな:穴|あぶら:油脂|あま:甘雨天余|あめ:雨飴天|あやま:誤謝|あら:洗荒新粗|あらわ:表現著|い:行生入言居要射鋳|いえ:家|いき:息生行|いし:石|いた:痛板至傷|いただ:頂戴|いと:糸|いね:稲|いま:今|いろ:色|う:生産売打撃討受請植飢浮埋|うえ:上|うお:魚|うし:牛|うた:歌唄|うち:内家中|うつ:写映移|うま:馬|うみ:海膿|うら:裏浦|え:絵江柄得|えら:選偉|お:置追負起落押推折織降下終生|おお:大多|おか:丘岡犯侵冒|おく:送贈奥遅|おこ:起怒興|おさ:収納治修押抑|おし:教惜|おと:音落|おも:思重主面|おり:折織|おろ:下降卸|おわ:終|おん:御|か:書買飼描欠掛架駆賭貸借刈狩勝代変替換日香蚊|かえ:帰返変代替換|かお:顔|かがみ:鏡|かき:柿垣|かく:隠|かげ:影陰|かさ:傘重|かぜ:風|かた:方形型肩固硬堅片語|がた:方|かたち:形|かど:角門|かね:金鐘|かみ:紙髪神上|かわ:川河皮革乾渇変代|かんが:考|き:木着切聞効利聴来決消黄生|きた:北|きぬ:絹|きみ:君|きわ:極究窮|くらい:位|ぐらい:位|くさ:草腐臭|くち:口|くに:国|くび:首|くも:雲曇|くら:暗倉蔵比暮|くる:車苦狂|くろ:黒|け:毛消|こ:子小粉越超込混来濃恋請|こえ:声肥|こころ:心|こた:答応|こと:事言異琴|ごと:毎事|こま:困細|ころ:殺転頃|ごろ:頃|さ:咲裂割避指刺差挿去冷覚下|さか:坂酒逆栄|さき:先崎|さけ:酒鮭|さま:様|さら:皿更|さわ:触騒沢|し:知死閉締占染強敷|しお:塩潮|した:下舌親|しな:品|しま:島|しめ:示湿|しろ:白城代|す:住済澄吸好捨酢巣|すえ:末|すく:少救|すす:進勧薦|すみ:隅墨炭|せ:背瀬攻責|せま:狭迫|そ:沿添反染|そこ:底|そだ:育|そと:外|そな:備供|そら:空|た:立建経絶断裁食足田手|たか:高|たけ:竹丈|たす:助|たたか:戦闘|ただ:正直|たて:縦盾|たに:谷|たの:楽頼|たび:旅度|だび:度|たま:玉球弾|だま:黙|ため:試為|ち:血乳散千|ちい:小|ちか:近誓|ちから:力|つ:着付就突次継接積詰釣連|つか:使遣疲捕|つき:月|つく:作造創|つち:土|つと:努勤務|つの:角募|つま:妻|つめ:冷爪|つよ:強|て:手照|てら:寺|と:取撮採捕執止泊留解溶説飛跳問戸十閉富研|とお:遠通十|とおり:通|どおり:通|とき:時|ところ:所処|どころ:所処|とし:年歳|とど:届留止|とな:隣唱|とも:友共供|とら:虎捕|とり:鳥|な:無亡鳴泣成慣投名菜|なお:直治|なか:中仲|なが:長永流|なつ:夏|なに:何|なみ:波並|なら:習並|に:似煮荷逃|にし:西|ね:寝練根音値|の:飲乗載伸延述野|のこ:残|のぞ:望臨除|のぼ:上登昇|は:葉歯刃羽履掃吐張貼晴果生映|はか:計測量図墓|はこ:箱運|はし:橋箸端走|はじ:始初恥|はず:筈|はた:畑旗機働|はな:花鼻話放離|はね:羽|はは:母|はや:早速|はやし:林|はら:原腹払|はる:春|ひ:日火引弾冷干灯|ひか:光控|ひかり:光|ひがし:東|ひく:低|ひだり:左|ひと:人一|ひろ:広拾|ふ:降振吹拭踏増触老|ふか:深|ふく:含|ふた:二蓋双|ふで:筆|ふと:太|ふね:船舟|ふゆ:冬|ふる:古震|ほ:干欲掘褒穂|ほう:方|ほか:外他|ほし:星|ほそ:細|ほど:程|ま:待負巻曲混交増間真舞|まえ:前|まち:町街|まつ:松祭|まど:窓|まな:学|まま:儘|まも:守|まる:丸円|まわ:回周|み:見診観実身三満|みぎ:右|みじか:短|みず:水|みせ:店|みち:道|みどり:緑|みなと:港|みなみ:南|みみ:耳|みや:宮|む:向六蒸群|むかし:昔|むし:虫|むす:結|むら:村群|め:目芽女|も:持燃盛漏|もう:申設|もと:元本基下求|もの:物者|もり:森守|や:焼矢屋家八辞止病|やさ:優易|やす:安休|やま:山|やわ:柔軟和|ゆ:湯行結揺|ゆう:夕|ゆき:雪|ゆび:指|ゆめ:夢|よ:読呼良寄夜世四酔|よう:様|よこ:横|よる:夜|よろこ:喜|よわ:弱|わ:分割沸湧輪我|わか:若分別|わけ:訳|わす:忘|わた:渡綿私|わら:笑|わる:悪";
const KANJI_YOMI = (() => {
  const m = new Map();
  for (const src of [KANJI_ON_SRC, KANJI_KUN_SRC]) for (const g of src.split("|")) {
    const [r, ks] = g.split(":");
    for (const k of ks || "") { let st = m.get(k); if (!st) m.set(k, st = new Set()); st.add(r); }
  }
  return m;
})();
const KANJI_RENDAKU = { か: ["が"], き: ["ぎ"], く: ["ぐ"], け: ["げ"], こ: ["ご"], さ: ["ざ"], し: ["じ"], す: ["ず"], せ: ["ぜ"], そ: ["ぞ"], た: ["だ"], ち: ["ぢ", "じ"], つ: ["づ", "ず"], て: ["で"], と: ["ど"], は: ["ば", "ぱ"], ひ: ["び", "ぴ"], ふ: ["ぶ", "ぷ"], へ: ["べ", "ぺ"], ほ: ["ぼ", "ぽ"] };
const KANJI_RUN_RE = /[一-鿿㐀-䶿々]+/g;
const KANJI_ALL_RE = /^[一-鿿㐀-䶿々]+$/;
// 낱말 안에서의 읽기: 둘째 글자부터는 탁음(かい→がい) · 반탁음, 끝 글자가 아니면 촉음(がく+こう → がっこう)도 됨
function kanjiYomi(c, first, last) {
  const base = KANJI_YOMI.get(c);
  if (!base) return [];
  const out = new Set(base);
  if (!first) for (const r of base) for (const d of KANJI_RENDAKU[r[0]] || []) out.add(d + r.slice(1));
  if (!last) for (const r of [...out]) if (r.length >= 2 && "つちくき".includes(r[r.length - 1])) out.add(r.slice(0, -1) + "っ");
  return [...out];
}
// 한자 낱말 run 을 yomi(히라가나)로 읽을 수 있나. same = 모범 낱말: 글자 수가 같을 때 같은 자리의 같은 글자는 어떻게 읽든 통과(光回線 ↔ 光海鮮 의 光)
function kanjiCanRead(run, yomi, same = "") {
  const K = [...run], R = String(yomi || ""), T = [...same];
  if (!K.length || !R || K.length > 8) return false;
  const memo = new Map();
  const go = (i, j) => {
    if (i === K.length) return j === R.length;
    const key = i * 64 + j;
    if (memo.has(key)) return memo.get(key);
    let ok = false;
    if (T.length === K.length && T[i] === K[i]) for (let n = 1; n <= 5 && j + n <= R.length && !ok; n++) ok = go(i + 1, j + n);
    if (!ok) {
      const c = K[i] === "々" && i > 0 ? K[i - 1] : K[i];
      for (const y of kanjiYomi(c, i === 0, i === K.length - 1)) if (R.startsWith(y, j) && go(i + 1, j + y.length)) { ok = true; break; }
    }
    memo.set(key, ok);
    return ok;
  };
  return go(0, 0);
}
// 읽는 법을 모를 때: 두 한자 낱말이 같은 소리로 읽힐 수 있나(둘 다 표에 있는 읽기로만)
function kanjiSameSound(a, b) {
  if (a === b) return true;
  const all = (run) => {
    const K = [...run];
    let acc = [""];
    for (let i = 0; i < K.length; i++) {
      const ys = kanjiYomi(K[i] === "々" && i > 0 ? K[i - 1] : K[i], i === 0, i === K.length - 1);
      if (!ys.length) return [];
      const nx = [];
      for (const pre of acc) for (const y of ys) { nx.push(pre + y); if (nx.length > 800) return []; }
      acc = nx;
    }
    return acc;
  };
  const A = all(a);
  if (!A.length) return false;
  const B = new Set(all(b));
  return A.some((x) => B.has(x));
}
const DIGIT_TO_KANJI = { "0": "〇", "1": "一", "2": "二", "3": "三", "4": "四", "5": "五", "6": "六", "7": "七", "8": "八", "9": "九" };
// 한자 덩어리 kanjiWord 가 실제로 kanaReading 으로 읽힐 수 있는지 검증(12만 단어 사전 + 음훈독 표).
// 「だるい」에 「黙る」가 아무 한자나 통과하던 버그 차단 & 「ひといき」↔「一息/1息」 양방향 정확 인정
function jaKanjiMatchesKana(kanjiWord, kanaReading, tail = "") {
  const rawKw = String(kanjiWord || "").trim();
  const kw = rawKw.replace(/[0-9]/g, (d) => DIGIT_TO_KANJI[d] || d);
  const kr = kataToHira(String(kanaReading || "").trim());
  if (!kw || !kr || !KANJI_ALL_RE.test(kw)) return false;
  if (JA_PITCH.ready) {
    if (JA_PITCH.wr.has(kw + "\t" + kr)) return true;
    const t = kataToHira(String(tail || ""));
    for (let n = 1; n <= Math.min(3, t.length); n++) {
      const suf = t.slice(0, n);
      if (JA_PITCH.wr.has(kw + suf + "\t" + kr + suf)) return true;
    }
  }
  return kanjiCanRead(kw, kr);
}
// 일본어 음성 인식의 구두점 음성 명령 오인식 복원: "まる"→"。" (止まる→止。), "てん"→"、" (回転→回、)
// 기대 문장(target/reading)에 실제로 まる/てん 이 들어 있고, 복원 시 유사도가 뚜렷하게 올라갈 때만 적용
function fixJaDictationPunct(said, target, reading = "") {
  if (LANG !== "ja") return String(said || "");
  let s = String(said || "");
  if (!s || (!s.includes("。") && !s.includes("、"))) return s;
  const ref = kataToHira(String(target || "") + " " + String(reading || ""));
  const rules = [];
  if (s.includes("。") && (ref.includes("まる") || /[丸円]/.test(String(target || "")))) rules.push(["。", "まる"]);
  if (s.includes("、") && (ref.includes("てん") || /[点店天転展典添]/.test(String(target || "")))) rules.push(["、", "てん"]);
  if (!rules.length) return s;
  const map = reading ? extractKanjiReadings(target, reading) : [];
  const rArr = reading ? [...normJaStr(reading)] : null;
  const isKj = (c) => /[一-鿿㐀-䶿々]/.test(c);
  const score = (cand) => {
    let sc = similarity(target, cand, reading);
    if (rArr && rArr.length) {
      const hArr = [...applyReadings(cand, map)];
      const hT = lcsSeq(rArr, hArr), hH = lcsSeq(hArr, rArr);
      let i = 0, j = 0;
      while (i < rArr.length || j < hArr.length) {
        if (i < rArr.length && j < hArr.length && hT[i] && hH[j] && rArr[i] === hArr[j]) { i++; j++; continue; }
        const i0 = i, j0 = j;
        while (i < rArr.length && !hT[i]) i++;
        while (j < hArr.length && !hH[j]) j++;
        const tg = rArr.slice(i0, i), hg = hArr.slice(j0, j);
        if (tg.length && hg.length && hg.every(isKj) && !tg.some(isKj) && jaKanjiMatchesKana(hg.join(""), tg.join(""), rArr.slice(i, i + 3).join(""))) {
          for (let k = i0; k < i; k++) hT[k] = true;
          for (let k = j0; k < j; k++) hH[k] = true;
        }
        if (i === i0 && j === j0) { i++; j++; }
      }
      const s2 = Math.round(((hT.filter(Boolean).length + hH.filter(Boolean).length) / (rArr.length + hArr.length)) * 100);
      if (s2 > sc) sc = s2;
    }
    return sc;
  };
  for (const [ch, word] of rules) {
    const baseSc = score(s);
    const idxs = [];
    for (let i = 0; i < s.length; i++) if (s[i] === ch) idxs.push(i);
    if (!idxs.length || idxs.length > 6) continue;
    const cands = [s.split(ch).join(word)];
    if (idxs.length > 1) {
      for (const p of idxs) cands.push(s.slice(0, p) + word + s.slice(p + 1));
    }
    let best = s, bestSc = baseSc;
    for (const c of cands) {
      const sc = score(c);
      if (sc > bestSc) { bestSc = sc; best = c; }
    }
    if (best !== s && bestSc >= baseSc + 10) s = best;
  }
  return s;
}
// 문장 맨 끝의 정중체(ます/です/ありません) ↔ 반말체(る/だ/ない) 말투 어미만 통일.
// 「〜ないようにしている」↔「〜ないようにしています」, 「〜ではない」↔「〜ではありません」↔「〜じゃない」, 「〜くない」↔「〜くありません」 등
// 뜻·시제·긍정/부정이 100% 같은데 한국어만 보고 알 수 없는 말투 차이로 억울하게 틀리는 현상과 사슬 중복을 제거
function jaNormalizePoliteEnd(s) {
  const x = String(s || "");
  const len = [...x].length;
  if (len < 5) return x;
  const rules = [
    // 부정 과거 정중↔보통 (だ/である 계열)
    [/ではありませんでしたか$|じゃありませんでしたか$|ではなかったですか$|じゃなかったですか$|じゃなかったか$|ではなかったか$/, "ではなかったか"],
    [/ではありませんでした$|じゃありませんでした$|ではなかったです$|じゃなかったです$|じゃなかった$/, "ではなかった"],
    // 부정 현재 정중↔보통 (だ/である 계열: わけではない / わけではありません / じゃない 등)
    [/ではありませんか$|じゃありませんか$|ではないですか$|じゃないですか$|じゃないか$|ではないか$/, "ではないか"],
    [/ではありません$|じゃありません$|ではないです$|じゃないです$|じゃない$/, "ではない"],
    // い형용사 부정 과거·현재
    [/くありませんでした$|くなかったです$/, "くなかった"],
    [/くありませんか$|くないですか$|くないか$/, "くないか"],
    [/くありません$|くないです$/, "くない"],
    // 동사 て형 완료·진행 (과거·부정·현재)
    [/てしまいました$|ちゃいました$|ちゃった$/, "てしまった"],
    [/でしまいました$|じゃいました$|じゃった$/, "でしまった"],
    [/てしまいます$|ちゃいます$|ちゃう$/, "てしまう"],
    [/でしまいます$|じゃいます$|じゃう$/, "でしまう"],
    [/ていました$|てました$|てた$/, "ていた"],
    [/でいました$|でました$|でた$/, "でいた"],
    [/ていません$|てません$|てない$/, "ていない"],
    [/でいません$|でません$|でない$/, "でいない"],
    [/ていますか$|てますか$|てるの$|ているの$/, "ているか"],
    [/ています$|てます$|てる$/, "ている"],
    [/でいますか$|でますか$|でるの$|でいるの$/, "でいるか"],
    [/でいます$|でます$|でる$/, "でいる"],
    // 일반 ありません / ないです 계열
    [/ありませんでした$|なかったです$/, "なかった"],
    [/ありませんか$|ないですか$|ないか$/, "ないか"],
    [/ありません$|ないです$/, "ない"],
  ];
  for (const [re, rep] of rules) if (re.test(x)) return x.replace(re, rep);
  if (len >= 6) {
    if (/かったです$/.test(x)) return x.replace(/かったです$/, "かった");
    if (/でした$/.test(x)) return x.replace(/でした$/, "だった");
    if (/いです$/.test(x)) return x.replace(/いです$/, "い");
  }
  if (len >= 8) {
    if (/しませんでした$/.test(x)) return x.replace(/しませんでした$/, "しなかった");
    if (/しません$/.test(x)) return x.replace(/しません$/, "しない");
    if (/しました$/.test(x)) return x.replace(/しました$/, "した");
    if (/します$/.test(x)) return x.replace(/します$/, "する");
    if (/です$/.test(x)) return x.replace(/です$/, "だ");
  }
  return x;
}
// ── 가나가 섞인 낱말 ↔ 한자로만 적힌 낱말 (152, 사용자 지적 12/12) ──
// 모범은 「友だち · 子ども · 大すき」처럼 가나를 섞어 적는데 음성 인식은 「友達 · 子供 · 大好き」로 적음. 소리는 같은데 「だち 부분이 다르게 들렸어요」로 틀렸다고 나왔음.
// 인식된 한자 낱말(두 글자 이상)을 사전에서 찾아, 그 읽는 법이 모범의 읽는 법 안에 그대로 들어 있으면 그 소리로 바꿈. 모범에 그대로 있는 낱말은 건드리지 않음
function dictReadRuns(x, map) {
  const rd = map.rd;
  if (!rd || !JA_PITCH.ready) return x;
  const isKey = (w) => map.some(([k]) => k === w);
  return x.replace(/([一-鿿㐀-䶿々]{2,})([ぁ-ん]{0,3})/g, (all, run, kana) => {
    const K = [...run];
    let out = "", i = 0;
    while (i < K.length) {
      let hit = null;
      for (let n = K.length - i; n >= 2 && !hit; n--) {
        const w = K.slice(i, i + n).join("");
        if (isKey(w)) { hit = { n, s: w }; break; }
        // 낱말 끝이면 뒤따르는 가나까지 붙여서도 찾아봄(大好 + き)
        for (let t = i + n === K.length ? kana.length : 0; t >= 0 && !hit; t--) {
          const suf = kana.slice(0, t);
          for (const r of JA_PITCH.w2r.get(w + suf) || []) {
            if (r.length > suf.length + 1 && r.endsWith(suf) && rd.includes(r)) { hit = { n, s: r.slice(0, r.length - suf.length) }; break; }
          }
        }
      }
      if (hit) { out += hit.s; i += hit.n; } else { out += K[i]; i++; }
    }
    return out + kana;
  });
}
// 읽는 법을 모르는 문장에서 같은 일: 틈의 한자(達) 앞에 붙은 같은 한자(友)까지 한 낱말(友達 = ともだち)로 보고, 그 끝소리가 모범의 가나(だち)와 같은지 사전에서 확인
function jaMixedWordMatch(h, j0, j, kanaArr) {
  if (!JA_PITCH.ready) return false;
  const isK = (c) => /[一-鿿㐀-䶿々]/.test(c);
  let a = j0;
  while (a > 0 && j0 - a < 3 && isK(h[a - 1])) a--;
  const kana = kataToHira(kanaArr.join(""));
  for (let st = a; st < j0; st++) {
    const pre = h.slice(st, j0).join(""), word = pre + h.slice(j0, j).join("");
    for (const r of JA_PITCH.w2r.get(word) || []) {
      if (r.length <= kana.length || !r.endsWith(kana)) continue;
      const pr = r.slice(0, r.length - kana.length);
      if (JA_PITCH.wr.has(pre + "\t" + pr) || kanjiCanRead(pre, pr)) return true;
    }
  }
  return false;
}
// 인식 문자열(saidNorm)에 남아 있는 한자 덩어리가 기준 문자열(refNorm)의 같은 문맥 자리에서 히라가나(예: 所↔どころ/ところ, 訳↔わけ, 程↔ほど, 位↔くらい/ぐらい 등)로 읽히면 치환
function jaAlignKanjiToRef(saidNorm, refNorm) {
  if (!saidNorm || !refNorm || !/[一-鿿㐀-䶿々]/.test(saidNorm)) return saidNorm;
  const candsOf = (run) => {
    const out = new Set();
    if (JA_PITCH.ready) {
      for (const r of JA_PITCH.w2r.get(run) || []) out.add(kataToHira(r));
    }
    if ([...run].length === 1) {
      for (const y of KANJI_YOMI.get(run) || []) out.add(y);
    }
    return [...out].filter((r) => r && refNorm.includes(r));
  };
  const pickOne = (run, pre1, suf1) => {
    const cands = candsOf(run);
    if (!cands.length) return null;
    let best = "", bestScore = -1;
    for (const r of cands) {
      let sc = 0;
      if (pre1 && suf1 && refNorm.includes(pre1 + r + suf1)) sc = 3;
      else if (pre1 && refNorm.includes(pre1 + r)) sc = 2;
      else if (suf1 && refNorm.includes(r + suf1)) sc = 2;
      else if (refNorm.includes(r)) sc = 1;
      if (sc > bestScore || (sc === bestScore && r.length > best.length)) { best = r; bestScore = sc; }
    }
    return bestScore >= 2 || (bestScore === 1 && cands.length === 1) ? best : null;
  };
  return saidNorm.replace(KANJI_RUN_RE, (run, offset, full) => {
    if (refNorm.includes(run)) return run;
    const pre1 = offset > 0 ? full[offset - 1] : "";
    const suf1 = offset + run.length < full.length ? full[offset + run.length] : "";
    const direct = pickOne(run, pre1, suf1);
    if (direct) return direct;
    // 앞부분 한자가 기준 문장에 그대로 있고 뒤에 1글자 보조명사 한자가 붙은 경우(예: 仕事+所 ↔ 仕事+どころ)
    const chars = [...run];
    if (chars.length >= 2) {
      const headPart = chars.slice(0, -1).join(""), tailCh = chars[chars.length - 1];
      if (refNorm.includes(headPart)) {
        const rep = pickOne(tailCh, headPart[headPart.length - 1], suf1);
        if (rep) return headPart + rep;
      }
      const firstCh = chars[0], restPart = chars.slice(1).join("");
      if (refNorm.includes(restPart)) {
        const rep = pickOne(firstCh, pre1, restPart[0]);
        if (rep) return rep + restPart;
      }
    }
    return run;
  });
}
function applyReadings(s, map) {
  let x = normJaStr(s);
  if (map.rd) x = dictReadRuns(x, map);
  for (const [k, v] of map) x = x.split(k).join(v);
  // 모범에 없는 한자 낱말이 남았으면: 모범의 한자 낱말과 같은 소리로 읽히는지 보고, 그러면 그 읽는 법으로 바꿈(海鮮 → かいせん)
  if (map.length) x = x.replace(KANJI_RUN_RE, (run) => {
    for (const [k, v] of map) if (KANJI_ALL_RE.test(k) && k !== run && kanjiCanRead(run, v, k)) return v;
    return run;
  });
  // 모범은 히라가나인데 인식이 한자로 적은 자리(どころ↔所, ところ↔所, わけ↔訳, ほど↔程 등)를 모범 읽기 문맥에 맞춰 정규화
  if (map.rd) x = jaAlignKanjiToRef(x, map.rd);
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
  aReading = jaFitReading(a, aReading);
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
// 말하다가 틀린 것 같아 고쳐 말한 경우를 살림(사용자 요청 12/5: 「중간에 다시 말하면 무조건 처음부터 다시 말해야 한다」).
// 들은 말 그대로는 틀렸지만, 이어진 한 덩이(틀리게 말한 부분)를 덜어 내면 모범과 맞을 때 맞은 것으로 봄.
//   "I want… I need water." → "I want" 를 덜어 냄(처음부터 다시 말함)
//   "この書類に なまえをかって 名前を書いてください" → 가운데 덩이를 덜어 냄(틀린 데부터 다시 말함)
// 덜어 내는 것은 한 덩이뿐이고 2낱말(일본어는 2글자) 이상이어야 함. 남은 말은 예전과 똑같은 잣대로 채점하므로 느슨해지지 않음
let JUDGE_FIX_MEMO = { k: "", v: null };
// 문장 끝이 부정인지(〜ない · 〜ません · 〜なかった). 뒤에 붙는 설명의 ん/の · です/だ · 끝 조사까지 봄:
// 「〜ないんです」「〜ないのです」「〜ないんだ」「〜ませんでした」「〜ないですよね」 모두 부정(사용자 지적 12/13: ないんです 를 긍정으로 봐서 ないです 와 「긍정과 부정이 달라요」).
// 겉모양만 봄: ざるを得ない · しかない · わけにはいかない · わけではない 는 뜻과 상관없이 양쪽 다 「ない 끝」이라 같게 판정됨
const JA_NEG_END_RE = /(ない|ません|なかった)(ん|の)?(です|でした|だ|だった|でしょう|だろう)?(よね|かな|か|よ|ね|わ)?$/;
const JA_GODAN_A = { き: "か", ぎ: "が", し: "さ", ち: "た", に: "な", び: "ば", み: "ま", り: "ら", い: "わ" };
// 부정 끝을 보통체 「〜ない / 〜なかった」(물음이면 뒤에 か)로 맞춘 후보들. 끝만 다른 같은 부정(いかないです · いかないんです · いきません)을 같은 문장으로 견주려고 씀.
// 〜ません 은 줄기만으로 1단/5단을 모르므로 두 활용을 다 후보로 냄(行きません → 行きない · 行かない). 같은 줄기의 활용이라 다른 말을 통과시키지는 않음
function jaNegCanon(s) {
  const m = String(s || "").match(/^(.*?)(ない|なかった|ませんでした|ません)(?:ん|の)?(です|でした|だ|だった)?(よね|かな|か|よ|ね|わ)?$/);
  if (!m) return [];
  let [, pre, core, cop, tail] = m;
  const past = core === "なかった" || core === "ませんでした" || cop === "でした" || cop === "だった";
  const q = tail === "か" || tail === "かな" ? "か" : "";
  const end = (past ? "なかった" : "ない") + q;
  pre = pre.replace(/じゃ(あり)?$/, "では$1"); // じゃない · じゃありません ↔ ではない
  if (core === "ない" || core === "なかった") return [pre + end];
  if (/あり$/.test(pre)) return [pre.slice(0, -1 * "あり".length) + end];
  const out = [pre + end];
  const last = pre.slice(-1);
  if (JA_GODAN_A[last]) out.push(pre.slice(0, -1) + JA_GODAN_A[last] + end);
  return out;
}
function judgeSpeech(target, said, reading = "", base = 75) {
  reading = jaFitReading(target, reading);
  const r = judgeSpeechRaw(target, said, reading, base);
  if (r.ok) return r;
  const key = [target, said, reading, base].join(String.fromCharCode(1));
  if (JUDGE_FIX_MEMO.k !== key) JUDGE_FIX_MEMO = { k: key, v: judgeRepaired(target, String(said || ""), reading, base) };
  return JUDGE_FIX_MEMO.v || r;
}
function judgeRepaired(target, said, reading, base) {
  const en = LANG === "en";
  const units = en ? said.trim().split(" ").filter(Boolean) : [...said].filter((c) => !" 　、。,.!?！？".includes(c));
  const tLen = en ? normEnTokens(target).length : [...normJaStr(reading || target)].length;
  const n = units.length, extra = n - tLen;
  const minCut = 2;
  if (!tLen || n < tLen + (en ? 1 : 0) || n > tLen * 4 + 8) return null;
  const lo = Math.max(minCut, Math.floor(extra * 0.5)), hi = Math.min(n - 1, Math.max(minCut, extra * 2 + (en ? 2 : 6)));
  const until = Date.now() + 40; // 말하는 동안 여러 번 불리므로 오래 붙잡지 않음
  // 고쳐 말하면 뒤쪽이 맞는 말이므로 앞에서부터 덜어 내 봄. 덜어 낼 길이는 남는 길이(extra)에 가까운 것부터
  const lens = [];
  for (let L = lo; L <= hi; L++) lens.push(L);
  lens.sort((x, y) => Math.abs(x - extra) - Math.abs(y - extra));
  const jaNegEnd = !en && JA_NEG_END_RE.test(normJaStr(said));
  for (const L of lens) {
    for (let i = 0; i + L <= n; i++) {
      if (Date.now() > until) return null;
      const cand = [...units.slice(0, i), ...units.slice(i + L)].join(en ? " " : "");
      // 일본어 부정으로 끝낸 발화(おいしくない·ではありません 등)의 일부를 도려내 긍정 문장으로 통과시키는 오판 차단
      if (jaNegEnd && !JA_NEG_END_RE.test(normJaStr(cand))) continue;
      const r = judgeSpeechRaw(target, cand, reading, base);
      if (r.ok) return { ...r, fixed: true };
    }
  }
  return null;
}
function okuriGap(arr, a, b) {
  const kj = (c) => /[一-鿿㐀-䶿々]/.test(c);
  const n = b - a;
  if (n < 1 || n > 2 || a < 1 || !kj(arr[a - 1])) return false;
  for (let k = a; k < b; k++) if (!(arr[k] >= "ぁ" && arr[k] <= "ん")) return false;
  if (n === 1 && (JA_PARTICLES.has(arr[a]) || "はへやか".includes(arr[a]))) return false;
  return (b < arr.length && kj(arr[b])) || arr.slice(Math.max(0, a - 4), a).filter(kj).length >= 2;
}
function judgeSpeechRaw(target, said, reading = "", base = 75) {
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
  if (!JA_PITCH.ready && !JA_PITCH.loading) loadJaPitch();
  said = fixJaDictationPunct(said, target, reading);
  const strip = (x) => normJaStr(x);
  const map = reading ? extractKanjiReadings(target, reading) : [];
  // 읽기(히라가나)끼리 · 숫자통일 글자 · 한자숫자 보존 원문(一息→1息 깨짐 방지) 가운데 가장 나은 쪽을 채택
  const tries = [];
  if (reading) tries.push({ t: [...strip(reading)], h: [...applyReadings(said, map)], kanjiAware: true });
  const rawT = normJaRaw(target), rawH = normJaRaw(said);
  const strT = strip(target), strH = strip(said);
  const negT = JA_NEG_END_RE.test(reading ? strip(reading) : strT), negH = JA_NEG_END_RE.test(strH);
  const negMismatch = negT !== negH;
  const tooShort = jaTooShort(strT, strH);
  if (rawT !== strT || rawH !== strH) tries.push({ t: [...rawT], h: [...rawH], kanjiAware: true });
  tries.push({ t: [...strT], h: [...strH], kanjiAware: true });
  // 문장 끝 말투(〜ている↔〜ています 등)만 다른 경우 동치 트라이 추가(6자 이상 문장, 뜻·시제 동일 시만)
  const polT = jaNormalizePoliteEnd(strT), polH = jaNormalizePoliteEnd(strH);
  if (polT !== strT || polH !== strH) tries.push({ t: [...polT], h: [...polH], kanjiAware: true });
  if (reading) {
    const rStr = strip(reading), rPolT = jaNormalizePoliteEnd(rStr), rPolH = jaNormalizePoliteEnd(applyReadings(said, map));
    if (rPolT !== rStr || rPolH !== applyReadings(said, map)) tries.push({ t: [...rPolT], h: [...rPolH], kanjiAware: true });
  }
  // 둘 다 부정으로 끝나면 끝맺음(〜ないです · 〜ないんです · 〜ません)을 보통체로 맞춘 트라이도 더함
  if (negT && negH) {
    const pairs = [[strT, strH]];
    if (reading) pairs.push([strip(reading), applyReadings(said, map)]);
    for (const [a, b] of pairs) for (const ca of jaNegCanon(a)) for (const cb of jaNegCanon(b)) if (ca !== a || cb !== b) tries.push({ t: [...ca], h: [...cb], kanjiAware: true });
  }
  let best = null;
  const isKanji = (c) => /[一-鿿㐀-䶿々]/.test(c);
  const isKanjiOrDigit = (c) => isKanji(c) || (c >= "0" && c <= "9");
  for (const { t, h, kanjiAware } of tries) {
    if (!t.length) continue;
    const hitT = lcsSeq(t, h), hitH = lcsSeq(h, t);
    // 틈마다 살펴봄: 조사가 다른 조사로 바뀐 자리(に→が)는 한 글자라도 틀림.
    // 한자↔가나 표기 차이는 12만 단어 사전 + 음훈독 표(jaKanjiMatchesKana)로 실제 같은 발음일 때만 인정!
    let particle = "";
    {
      let i = 0, j = 0;
      while (i < t.length || j < h.length) {
        if (i < t.length && j < h.length && hitT[i] && hitH[j] && t[i] === h[j]) { i++; j++; continue; }
        const i0 = i, j0 = j;
        while (i < t.length && !hitT[i]) i++;
        while (j < h.length && !hitH[j]) j++;
        const tg = t.slice(i0, i), hg = h.slice(j0, j);
        const tail = t.slice(i, i + 3).join("");
        if (tg.length === 1 && hg.length === 1 && JA_PARTICLES.has(tg[0]) && JA_PARTICLES.has(hg[0])) particle ||= `조사 「${tg[0]}」가 「${hg[0]}」로 들렸어요`;
        // 조사가 통째로 빠진 자리(部長が話します ↔ 部長話します): 한 글자 빠진 것은 봐주던 규칙 때문에 통과했음. 조사 연습이 되게 틀린 것으로 봄(사용자 요청 12/7, 124)
        else if (tg.length === 1 && !hg.length && (JA_PARTICLES.has(tg[0]) || "はへ".includes(tg[0]))) particle ||= `조사 「${tg[0]}」가 빠졌어요`;
        // 모범은 가나(ひといき·いただく)인데 인식이 한자(一息·1息·頂く)로 적은 자리: 실제 그 발음으로 읽히는 한자일 때만 일치 인정(だるい↔黙る 차단!)
        else if (kanjiAware && tg.length && hg.length && hg.some(isKanji) && hg.every(isKanjiOrDigit) && !tg.some(isKanji) && (jaKanjiMatchesKana(hg.join(""), tg.join(""), tail) || jaMixedWordMatch(h, j0, j, tg))) {
          for (let k = i0; k < i; k++) hitT[k] = true;
          for (let k = j0; k < j; k++) hitH[k] = true;
        }
        // 거꾸로: 모범은 한자(一息·熱)인데 인식이 가나(ひといき·ネツ)로 적은 자리: 사전·음훈독 표로 실제 같은 발음일 때만 일치 인정
        else if (kanjiAware && tg.length && hg.length && tg.some(isKanji) && tg.every(isKanjiOrDigit) && !hg.some(isKanji) && jaKanjiMatchesKana(tg.join(""), hg.join(""), tail)) {
          for (let k = i0; k < i; k++) hitT[k] = true;
          for (let k = j0; k < j; k++) hitH[k] = true;
        }
        // 모범도 한자, 인식도 한자인데 글자가 다른 자리(回線 ↔ 海鮮, 機械 ↔ 機会 의 械 ↔ 会): 같은 소리로 읽히면 같은 말(121).
        // 읽는 법을 아는 문장은 위의 읽기 견주기(applyReadings)가 낱말째로 더 엄하게 따지므로, 읽는 법을 모르는 문장에서만 씀
        else if (kanjiAware && !map.length && tg.length && hg.length && tg.every(isKanji) && hg.every(isKanji) && kanjiSameSound(tg.join(""), hg.join(""))) {
          for (let k = i0; k < i; k++) hitT[k] = true;
          for (let k = j0; k < j; k++) hitH[k] = true;
        }
        // 보내는 가나만 다른 자리(見積もり ↔ 見積, 打ち合わせ ↔ 打合せ, 売り上げ ↔ 売上): 소리는 같고 적는 법만 다름(123).
        // 한자 바로 뒤의 히라가나 한두 자가 한쪽에만 있고, 한자 둘 이상이 이어진 낱말 안일 때만. 조사 한 글자가 빠진 것(部長が話す ↔ 部長話す)은 봐주지 않음
        else if (kanjiAware && ((tg.length && !hg.length && okuriGap(t, i0, i)) || (hg.length && !tg.length && okuriGap(h, j0, j)))) {
          for (let k = i0; k < i; k++) hitT[k] = true;
          for (let k = j0; k < j; k++) hitH[k] = true;
        }
        if (i === i0 && j === j0) { i++; j++; }
      }
    }
    const pct = Math.round(((hitT.filter(Boolean).length + hitH.filter(Boolean).length) / (t.length + h.length)) * 100);
    const m = runsOf(hitT), x = runsOf(hitH);
    // 짧은 단어(4자 이하: だるい·とまる 등)는 한 글자만 달라도 다른 단어이므로 오차 허용 0(발음이 같은 한자↔가나는 위에서 이미 일치 처리).
    // 5~12자는 1곳, 13~30자는 2곳, 31자 초과는 12자마다 1곳
    const allow = t.length <= 4 ? 0 : t.length <= 12 ? 1 : t.length <= 30 ? 2 : Math.ceil(t.length / 12);
    const extraAllow = t.length <= 4 ? 0 : allow + 1;
    const ok = !tooShort && !particle && !negMismatch && pct >= base && m.max < 2 && x.max < 3 && m.n <= allow && x.n <= extraAllow;
    // 빠진 덩어리를 보여 줄 글
    let gap = "", cur = "";
    t.forEach((c, i) => { if (!hitT[i]) cur += c; else { if (cur.length > gap.length) gap = cur; cur = ""; } });
    if (cur.length > gap.length) gap = cur;
    const r = { ok, pct, why: ok ? "" : tooShort ? "문장의 일부만 들렸어요" : negMismatch ? "긍정과 부정이 달라요" : particle ? particle : gap.length >= 2 ? `「${gap}」 부분이 다르게 들렸어요` : m.n + x.n > allow ? "글자가 여러 군데 달라요" : "" };
    if (!best || (r.ok && !best.ok) || (r.ok === best.ok && r.pct > best.pct)) best = r;
  }
  return best || { ok: false, pct: 0, why: "" };
}

// ---------- 긴 문장 토막 연습 (일본어, 12/10 사용자 요청, 150) ----------
// 긴 문장을 통째로 말하고 통째로 채점하면 매번 뒤쪽에서 무너지고 어디서 막혔는지 모른 채 처음부터 다시 하게 됨.
// 그래서 통째로 말해서 틀리면 → 이음 자리에서 2~3토막으로 나눠 토막마다 듣고 · 말하고 · 그 토막만 채점(틀린 토막만 다시) → 마지막에 통째로 이어 말하기.
// 문장은 고치지 않고 나누기만 함. 읽기 기준 25자 이하이거나 나눌 자리가 마땅치 않으면 토막 없이 예전 그대로
const CHUNK_MIN_LEN = 20, CHUNK_PART_MIN = 5;
const CHUNK_CONJ_RE = /(ので|けれども|けれど|けど|のに|たら|ながら|ように|ために|うちに|てから|ても)(?![、。！？]|$)/g;
// 일본어 긴 문장 분할 후보(2토막 · 3토막 등): 사용자가 선택해서 쓸 수 있도록 여러 분할안을 계산
function splitJaChunkOptions(target, reading = "") {
  if (LANG !== "ja") return [];
  const s = String(target || "").trim();
  const rdTotal = [...normJaStr(reading || s)].length;
  if (rdTotal <= CHUNK_MIN_LEN) return [];
  const isKj = (c) => /[一-鿿㐀-䶿々]/.test(c), isKt = (c) => /[ァ-ヶ]/.test(c), isAN = (c) => /[0-9０-９A-Za-zＡ-Ｚａ-ｚ]/.test(c);
  const head = (c) => isKj(c) || isKt(c) || isAN(c);
  const len = (a, b) => [...normJaStr(s.slice(a, b))].length;
  const primary = new Set();
  for (let i = 0; i < s.length; i++) if ("、，,".includes(s[i])) primary.add(i + 1);
  for (const m of s.matchAll(CHUNK_CONJ_RE)) primary.add(m.index + m[1].length);
  const secondary = new Set();
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1], b = s[i];
    if ("、，,。！？!? 　".includes(b)) continue;
    if (a === "を") secondary.add(i);
    else if ("はがにでともへ".includes(a) && head(b)) secondary.add(i);
    else if (["から", "まで", "より"].includes(s.slice(i - 2, i)) && head(b)) secondary.add(i);
  }
  try {
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      for (const g of new Intl.Segmenter("ja", { granularity: "word" }).segment(s)) {
        const end = g.index + g.segment.length;
        if (["は", "が", "を", "に", "で", "と", "も", "へ", "から", "まで", "より"].includes(g.segment) && g.index > 0 && end < s.length && !"、，,。！？!? 　".includes(s[end])) secondary.add(end);
      }
    }
  } catch {}
  const allCuts = [...new Set([...primary, ...secondary])]
    .filter((c) => len(0, c) >= CHUNK_PART_MIN && len(c, s.length) >= CHUNK_PART_MIN)
    .sort((a, b) => a - b);
  if (!allCuts.length) return [];
  const pickBest = (k) => {
    let best = null;
    const scoreOf = (cs) => {
      const edges = [0, ...cs, s.length];
      const ls = edges.slice(1).map((e, idx) => len(edges[idx], e));
      if (ls.some((l) => l < CHUNK_PART_MIN)) return null;
      const primBonus = cs.filter((c) => primary.has(c)).length * 4;
      const commaBonus = cs.filter((c) => "、，,".includes(s[c - 1])).length * 2;
      return Math.max(...ls) - primBonus - commaBonus;
    };
    if (k === 2) {
      for (const a of allCuts) {
        const sc = scoreOf([a]);
        if (sc != null && (!best || sc < best.sc)) best = { cs: [a], sc };
      }
    } else if (k === 3) {
      for (let x = 0; x < allCuts.length; x++) {
        for (let y = x + 1; y < allCuts.length; y++) {
          const sc = scoreOf([allCuts[x], allCuts[y]]);
          if (sc != null && (!best || sc < best.sc)) best = { cs: [allCuts[x], allCuts[y]], sc };
        }
      }
    }
    if (!best) return null;
    const edges = [0, ...best.cs, s.length];
    const parts = edges.slice(1).map((e, idx) => s.slice(edges[idx], e).trim()).filter(Boolean);
    return parts.length === k ? parts : null;
  };
  const opts = [];
  const p2 = pickBest(2);
  if (p2) opts.push({ n: 2, parts: p2 });
  if (rdTotal >= 24) {
    const p3 = pickBest(3);
    if (p3) opts.push({ n: 3, parts: p3 });
  }
  return opts;
}
function splitJaChunks(target, reading = "") {
  return splitJaChunkOptions(target, reading)[0]?.parts || null;
}
// 토막의 읽는 법: 문장 전체의 읽는 법에서 한자 낱말 → 읽기 짝을 뽑아 토막에 적용(못 뽑으면 "" 로 두고 글자끼리 견줌)
function chunkReadings(target, reading, parts) {
  const map = reading ? extractKanjiReadings(target, reading) : [];
  return parts.map((p) => (map.length ? applyReadings(p, map) : ""));
}
// 통째로 말한 것에서 토막마다 몇 글자가 들렸나 → 0.85 아래인 토막이 「흔들린 토막」
function wobblyChunks(target, reading, parts, said) {
  if (!said) return parts.map((_, k) => k);
  const map = reading ? extractKanjiReadings(target, reading) : [];
  const cover = (conv) => {
    const segs = parts.map((p) => [...conv(p)]);
    const t = segs.flat(), h = [...conv(said)];
    if (!t.length) return null;
    const hit = lcsSeq(t, h);
    let at = 0;
    return segs.map((sg) => { const n = sg.length; const c = n ? hit.slice(at, at + n).filter(Boolean).length / n : 1; at += n; return c; });
  };
  const a = cover(normJaStr), b = map.length ? cover((x) => applyReadings(x, map)) : null;
  return parts.map((_, k) => Math.max(a?.[k] ?? 0, b?.[k] ?? 0)).map((c, k) => (c < 0.85 ? k : -1)).filter((k) => k >= 0);
}
// host 안에서 토막 연습을 돌림. pre = 카드 위에 그대로 둘 것(머리 줄 등), post = 아래 둘 것.
// onExit = 나눠 말하기를 즉시 끝내고 다음 문장으로 빠져나가기. 끝나면 onFinish({ ok, said, why, wobbly, parts, retryFull, retryChunks })
function chunkPractice(host, { target, reading = "", ko = "", parts, chunkOpts = null, pre = [], post = [], base = 75, onFinish, onExit = null }) {
  const opts = Array.isArray(chunkOpts) && chunkOpts.length ? chunkOpts : (parts?.length >= 2 ? [{ n: parts.length, parts }] : []);
  let optIdx = 0;
  let curParts = opts[0]?.parts || parts;
  let rds = chunkReadings(target, reading, curParts);
  let done = curParts.map(() => false);
  let i = 0, again = false, inFull = false;
  const stop = () => { stopSpeak(); if (rec) { try { rec.abort(); } catch {} } };
  const switchOpt = (idx) => {
    if (idx === optIdx || !opts[idx]) return;
    stop();
    optIdx = idx;
    curParts = opts[idx].parts;
    rds = chunkReadings(target, reading, curParts);
    done = curParts.map(() => false);
    i = 0; again = false; inFull = false;
    showChunk();
  };
  const restartChunks = () => {
    stop();
    done = curParts.map(() => false);
    i = 0; again = false; inFull = false;
    showChunk();
  };
  const bar = () => el("div", { class: "chunk-bar" },
    el("div", { class: "chunk-strip" }, curParts.map((p, k) => el("button", {
      type: "button",
      class: "chunk-pill" + (done[k] ? " ok" : !inFull && k === i ? " on" : ""),
      lang: LANG,
      title: `${k + 1}번째 토막으로 이동`,
      onclick: () => { stop(); i = k; again = false; inFull = false; showChunk(); },
    }, (done[k] ? "✓ " : "") + p))),
    el("div", { class: "chunk-tools" },
      opts.length > 1 ? opts.map((o, k) => el("button", {
        type: "button",
        class: "chunk-tool-btn" + (k === optIdx ? " on" : ""),
        onclick: () => switchOpt(k),
      }, `${o.n}토막`)) : null,
      !inFull ? el("button", { type: "button", class: "chunk-tool-btn", onclick: () => { stop(); showFull(false); } }, "🔗 바로 통째로") : null,
      onExit ? el("button", { type: "button", class: "chunk-tool-btn exit", onclick: () => { stop(); onExit(); } }, "다음 문장 ▶") : null));
  const showChunk = () => {
    inFull = false;
    const p = curParts[i], rd = rds[i];
    const prevChunk = () => { stop(); if (i > 0) { i--; again = false; showChunk(); } };
    const skipChunk = () => { stop(); i++; again = false; i < curParts.length ? showChunk() : showFull(false); };
    put(host, pre, bar(), speakDrillCard({
      target: p, reading: rd, ko: "", // 한국어 뜻은 문장 전체의 뜻이라 토막 밑에 두면 어긋남(마지막 이어 말하기에서 보임)
      stageLabel: `✂️ 나눠 말하기 ${i + 1} / ${curParts.length}`,
      maskMode: "open", limit: 0, cleanStage: true,
      autoPlayAudio: !again, autoMic: again, quietStop: 2600,
      canPrev: i > 0,
      onPrev: prevChunk,
      onSkip: skipChunk,
      passCheck: (t) => judgeSpeech(p, t, rd, 72).ok,
      onDone: (said) => {
        const j = judgeSpeech(p, said, rd, 72);
        if (j.ok) {
          done[i] = true; i++; again = false; passFx({ vol: 0.08 });
          setTimeout(() => { if (host.isConnected) (i < curParts.length ? showChunk() : showFull(false)); }, 450);
          return;
        }
        speak(p);
        put(host, pre, bar(), speakResultCard({
          ok: false, label: j.why || "이 토막만 다시 해 봐요", target: p, keepBadge: true,
          main: said ? pronDiff(p, said, rd).node : el("div", { class: "spk-stage", lang: LANG }, p),
          heard: said ? "내 말: " + said : "",
          onRetry: () => { stop(); again = true; showChunk(); },
          onNext: skipChunk,
          misLink: said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { stop(); done[i] = true; i++; again = false; passFx({ vol: 0.08 }); i < curParts.length ? showChunk() : showFull(false); } }, "맞게 말했는데 잘못 들었어요 · 다음 토막") : null,
          nextTitle: i + 1 < curParts.length ? "다음 토막" : "이어서 통째로",
          nav: el("div", { class: "vt-card-nav" },
            el("button", { type: "button", onclick: () => { stop(); showFull(false); } }, "🔗 바로 통째로"),
            el("button", { type: "button", onclick: () => { stop(); onExit ? onExit() : skipChunk(); } }, onExit ? "다음 문장 ›" : "다음 토막 ›")),
        }), post);
      },
    }), post);
  };
  const showFull = (seeing = false) => {
    inFull = true;
    const goFinish = (ok, said, why, wobbly) => onFinish?.({
      ok, said, why, wobbly, parts: curParts,
      retryFull: () => { stop(); showFull(true); },
      retryChunks: restartChunks,
    });
    put(host, pre, bar(), speakDrillCard({
      target, reading, ko,
      stageLabel: seeing ? "🔗 통째로 다시 말하기" : "🔗 이어서 통째로",
      maskMode: "open", limit: 0, cleanStage: true, autoPlayAudio: !seeing, autoMic: seeing, quietStop: 2600,
      canPrev: true,
      onPrev: () => { stop(); i = curParts.length - 1; again = false; showChunk(); },
      onSkip: () => { stop(); if (onExit) onExit(); else goFinish(false, "", "", []); },
      passCheck: (t) => judgeSpeech(target, t, reading, base).ok,
      onDone: (said) => {
        const j = judgeSpeech(target, said, reading, base);
        goFinish(j.ok, said, j.why, j.ok ? [] : wobblyChunks(target, reading, curParts, said));
      },
    }), post);
  };
  showChunk();
}
// ---------- 조금씩 늘려 말하기 (152, 사용자 요청 12/12) ----------
// 주간 시험에서 틀리면 정답을 한 번 보여 주고 곧바로 문장 전체를 가린 채 말하게 했음. 처음 보는 문장이라 따라 하기만 벅차고 남는 것이 없었음.
// 그래서 문장을 말마디 2~4묶음으로 나눠 앞에서부터 한 묶음씩 늘려 가며 보고 따라 말하고(友だちと → 友だちと映画を), 마지막에만 가리고 전체를 말함.
// 나눌 자리가 없는 짧은 문장은 「보고 따라 말하기 → 가리고 말하기」 두 단계
const GROW_EN_LEAD = new Set("to in on at for with from about and but or because so that when if after before than as into by until while".split(" "));
const GROW_EN_HANG = new Set("a an the to of my your his her our their its this that these those is am are was were be very".split(" "));
function growParts(target, reading = "") {
  const s = String(target || "").trim();
  const one = { groups: [s], cum: [s] };
  if (!s) return one;
  const pick = (cands, total, lenOf, minPart, score) => {
    const want = total <= 6 ? 1 : total <= 10 ? 2 : total <= 22 ? 3 : 4;
    for (let g = want; g >= 2; g--) {
      let best = null;
      const walk = (from, chosen) => {
        if (chosen.length === g - 1) {
          const edges = [0, ...chosen, s.length];
          const ls = edges.slice(1).map((e, k) => lenOf(edges[k], e));
          if (ls.some((l) => l < minPart)) return;
          const sc = score(chosen, ls);
          if (!best || sc < best.sc) best = { sc, edges };
          return;
        }
        for (let k = from; k < cands.length; k++) walk(k + 1, [...chosen, cands[k]]);
      };
      walk(0, []);
      if (best) return best.edges;
    }
    return null;
  };
  let edges = null;
  if (LANG === "en") {
    const wordsAt = [];
    for (const m of s.matchAll(/\S+/g)) wordsAt.push({ i: m.index, w: m[0].toLowerCase().replace(/[^a-z']/g, "") });
    if (wordsAt.length < 4) return one;
    const cands = wordsAt.slice(1).map((x) => x.i);
    const wAt = new Map(wordsAt.map((x, k) => [x.i, k]));
    const cnt = (a, b) => wordsAt.filter((x) => x.i >= a && x.i < b).length;
    const total = wordsAt.length <= 7 ? 10 : wordsAt.length <= 13 ? 22 : 30; // 4~7낱말 두 묶음, 8~13 세 묶음, 그보다 길면 네 묶음
    edges = pick(cands, total, cnt, 2, (cs, ls) => Math.max(...ls) * 10 + cs.reduce((n, c) => {
      const k = wAt.get(c);
      const prev = wordsAt[k - 1].w; // 관사 · 전치사 · 접속사로 끝나는 묶음은 피함(to school by | bus)
      return n + (GROW_EN_LEAD.has(wordsAt[k].w) ? -4 : 0) + (GROW_EN_HANG.has(prev) || GROW_EN_LEAD.has(prev) ? 12 : 0);
    }, 0));
  } else {
    const isKj = (c) => /[一-鿿㐀-䶿々]/.test(c), isKt = (c) => /[ァ-ヶ]/.test(c), isAN = (c) => /[0-9０-９A-Za-zＡ-Ｚａ-ｚ]/.test(c);
    const head = (c) => isKj(c) || isKt(c) || isAN(c); // 새 말마디가 시작되는 글자
    const cand = new Set();
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1], b = s[i];
      if ("、，,。！？!? 　".includes(b)) continue;
      if ("、，,".includes(a) || a === "を") cand.add(i);
      else if ("はがにでともへ".includes(a) && head(b)) cand.add(i);
      else if (["から", "まで", "より"].includes(s.slice(i - 2, i)) && head(b)) cand.add(i);
      else if ((isKj(a) && isKt(b)) || (isKt(a) && isKj(b))) cand.add(i);
    }
    // 히라가나로만 이어진 자리(これは|わたしの…)는 글자 모양으로 못 찾음: 브라우저의 낱말 나누기가 조사를 따로 떼어 주면 그 뒤도 자를 자리
    try {
      if (typeof Intl !== "undefined" && Intl.Segmenter) {
        for (const g of new Intl.Segmenter("ja", { granularity: "word" }).segment(s)) {
          const end = g.index + g.segment.length;
          if (["は", "が", "を", "に", "で", "と", "も", "へ", "から", "まで", "より"].includes(g.segment) && g.index > 0 && end < s.length && !"、，,。！？!? 　".includes(s[end])) cand.add(end);
        }
      }
    } catch {}
    // 길이는 소리 기준에 가깝게: 한자 한 글자는 두 글자로 셈(私は = 3)
    const lenOf = (a, b) => { const x = [...normJaStr(s.slice(a, b))]; return x.length + x.filter(isKj).length; };
    const total = [...normJaStr(reading || s)].length;
    const cands = [...cand].sort((a, b) => a - b);
    // 묶음 길이가 고르게, 쉼표 자리를 먼저. 문장 끝에 두 글자(です)만 남는 일이 없게 묶음마다 세 글자 이상
    edges = cands.length ? pick(cands, total, lenOf, 3, (cs, ls) => Math.max(...ls) - 4 * cs.filter((c) => "、，,".includes(s[c - 1])).length) : null;
  }
  if (!edges) return one;
  const groups = edges.slice(1).map((e, k) => s.slice(edges[k], e).trim());
  const cum = edges.slice(1).map((e) => s.slice(0, e).trim());
  cum[cum.length - 1] = s;
  return groups.every(Boolean) ? { groups, cum } : one;
}
// host 안에서 돌림. pre = 카드 위에 둘 것, post = 카드 아래에 둘 것. 끝나면 onFinish({ ok, said, why, retry }): retry() 는 문장을 보면서 전체를 한 번 더
function growPractice(host, { target, reading = "", ko = "", pre = [], post = [], base = 75, onFinish }) {
  const G = growParts(target, reading);
  const n = G.groups.length;
  // 앞부분의 읽는 법: 문장 전체의 읽는 법에서 그만큼을 잘라 씀(장음 표시가 살아 있게: こーひー). 맞아떨어지지 않으면 글자끼리 견주는 읽기 그대로
  const rds = chunkReadings(target, reading, G.cum).map((norm) => {
    if (!reading || !norm) return norm;
    const R = [...reading], want = [...norm].length;
    let k = 0, acc = "";
    while (k < R.length && [...normJaStr(acc)].length < want) acc += R[k++];
    while (k < R.length && R[k] === "ー") acc += R[k++];
    return normJaStr(acc) === norm ? acc.trim() : norm;
  });
  const steps = n > 1 ? n : 2; // 나누지 못한 문장: 보고 따라 말하기 → 가리고 말하기
  let i = 0, again = false;
  const strip = (all) => (n > 1 ? el("div", { class: "chunk-strip" }, G.groups.map((p, k) => el("span", { class: "chunk-pill" + (all || k < i ? " ok" : k === i ? " on" : ""), lang: LANG }, p))) : null);
  const stop = () => { stopSpeak(); if (rec) { try { rec.abort(); } catch {} } };
  const showStep = () => {
    if (i >= steps - 1) return showFull(false);
    const p = n > 1 ? G.cum[i] : target, rd = n > 1 ? rds[i] : reading;
    const fwd = () => { stop(); i++; again = false; showStep(); };
    put(host, pre, strip(false), speakDrillCard({
      target: p, reading: rd, ko: n > 1 ? "" : ko,
      stageLabel: `보고 따라 말하기 ${i + 1} / ${steps}`,
      maskMode: "open", limit: 0, cleanStage: true,
      autoPlayAudio: !again, micAfterAudio: true, autoMic: again, quietStop: 2600,
      passCheck: (t) => judgeSpeech(p, t, rd, 72).ok,
      onDone: (said) => {
        const j = judgeSpeech(p, said, rd, 72);
        if (j.ok) {
          i++; again = false; passFx({ vol: 0.08 });
          setTimeout(() => { if (host.isConnected) showStep(); }, 450);
          return;
        }
        speak(p);
        put(host, pre, strip(false), speakResultCard({
          ok: false, label: j.why || "여기까지만 다시 해 봐요", target: p, keepBadge: true,
          main: said ? pronDiff(p, said, rd).node : el("div", { class: "spk-stage", lang: LANG }, p),
          heard: said ? "내 말: " + said : "",
          onRetry: () => { stop(); again = true; showStep(); },
          onNext: fwd,
          misLink: said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { passFx({ vol: 0.08 }); fwd(); } }, "맞게 말했는데 잘못 들었어요") : null,
          nextTitle: "다음 단계",
        }), post);
      },
    }), post);
  };
  const showFull = (seeing) => {
    i = steps - 1;
    put(host, pre, strip(true), speakDrillCard({
      target, reading, ko,
      stageLabel: seeing ? "보면서 전체 문장 말하기" : `가리고 전체 문장 말하기 ${steps} / ${steps}`,
      maskMode: "open", coverOnSpeak: !seeing, limit: 0, cleanStage: true,
      autoPlayAudio: !seeing, micAfterAudio: true, autoMic: seeing, quietStop: 3000,
      passCheck: (t) => judgeSpeech(target, t, reading, base).ok,
      onDone: (said) => {
        const j = judgeSpeech(target, said, reading, base);
        onFinish?.({ ok: j.ok, said, why: j.why, retry: () => { stop(); showFull(true); } });
      },
    }), post);
  };
  showStep();
}
// 토막 연습 뒤 결과 줄: 흔들린 토막을 짚어 줌
function chunkWobbleNote(parts, wobbly) {
  if (!wobbly?.length) return null;
  return el("div", { class: "chunk-strip" }, parts.map((p, k) => el("span", { class: "chunk-pill" + (wobbly.includes(k) ? " bad" : " ok"), lang: LANG }, p)));
}

// 발음 확인: 모범 문장과 내가 말한 것(음성 인식)을 맞춰 들린 곳은 초록, 안 들린 곳은 빨강
// 일본어는 가타카나↔히라가나·한자↔가나 표기 차이를 자동 보정해 발음이 같으면 초록으로 표시한다.
function pronDiff(target, said, reading = "") {
  reading = jaFitReading(target, reading);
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
  said = fixJaDictationPunct(said, target, reading);
  const cleanTarget = String(target || "").replace(/[\s、。，．・「」『』（）()！？!?…ー〜\-—'’",./]/g, "");
  const map = reading ? extractKanjiReadings(target, reading) : [];
  // 견줄 때는 장음 표시(ー)를 빼지만, 보여 줄 때는 앞 글자에 붙여 돌려놓음(コヒ 로 보이던 것 → コーヒー, 152)
  const longSrc = String(target || "").replace(/[\s、。，．・「」『』（）()！？!?…〜\-—'’",./]/g, "");
  const withLong = (units) => { let at = 0; return units.map((u) => { let lab = u; at += u.length; while (longSrc[at] === "ー") { lab += "ー"; at++; } return lab; }); };
  // 한자 숫자 덩어리(十二, 二万五千 등)를 한 단위로 묶어 아라비아 숫자(12, 25000)와 정확히 대조
  const rawUnits = cleanTarget.match(/[0-9０-９〇零一二三四五六七八九十百千万億]+|./g) || [];
  const rawNormArrs = rawUnits.map((u) => [...normJaStr(u)]);
  const flatRaw = rawNormArrs.flat();
  const hRaw = [...jaAlignKanjiToRef(normJaStr(said), flatRaw.join(""))];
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
      const labs = withLong(chunks);
      const node = el("div", { class: "pron", lang: "ja" }, chunks.map((c, i) => el("span", { class: chunkHit[i] ? "ok" : "miss" }, labs[i])));
      return { pct: pctK, node, missed: chunks.filter((_, i) => !chunkHit[i]) };
    }
  }
  const labsRaw = withLong(rawUnits);
  const node = el("div", { class: "pron", lang: "ja" }, rawUnits.map((c, i) => el("span", { class: hitRaw[i] ? "ok" : "miss" }, labsRaw[i])));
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
  const pageBar = el("div", { class: "page-bar" }, el("span", {}, PG.fb && me ? `${turnNo}번째 답 · 교정` : `${turnNo + 1}번째 차례 · 상대 말`),
    el("div", { style: "display:flex;gap:6px;align-items:center" }, !PG.fb ? subDefaultBtn() : null, el("button", { class: "mini", onclick: () => setLessonView("chat") }, "💬 대화 전체 보기")));
  // ② 교정 장: 내 답 · 고칠 곳 · 모범 답안을 한 장에. 따라 말하기는 모범 답안의 🎙 하나뿐(하고 싶을 때만).
  // 예전에는 이 장 다음에 「이 문장을 말해 보세요」 장이 한 번 더 나와 같은 문장을 두 번 시켰음(사용자 지적 12/3) → 그 장을 없앰.
  // 틀린 문장을 모아 다시 말하는 연습은 끝난 뒤 성적표의 「이번 대화 다시 말하기 연습」 한 곳에만 있음
  if (PG.fb && me) {
    const f = me.feedback || {};
    const ok = f.verdict === "natural";
    const card = meEl(me, true);
    const next = () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } PG.fb = false; retryTarget = null; renderLesson(); };
    put(feed, pageBar, el("div", { class: "page-lab" }, "내가 한 말"), card,
      el("button", { class: "primary", onclick: next }, "다음 ▶ 상대 말 듣기"));
    // 고친 문장은 한 번 들려줌(예전 「이 문장을 말해 보세요」 장이 하던 일). 같은 장을 다시 그릴 때는 또 읽지 않음
    if (!ok && f.natural && !PG.heard) { PG.heard = true; speak(f.natural); }
    return;
  }
  // ① 상대 말 장
  const video = d.find((x) => x.role === "video");
  put(feed, pageBar,
    PG.praise && me ? el("button", { type: "button", class: "page-praise", onclick: () => { PG.fb = true; PG.praise = false; renderLesson(); } }, el("b", {}, "✓ 방금 답은 자연스러웠어요"), el("span", {}, "내 답 보기 ›")) : null,
    turnNo === 0 && video ? videoEl(video.video) : null, aiEl(lastAi, true),
    lastAi?.wrap_up ? null : el("div", { class: "page-hint" }, "아래 🎤를 눌러 대답하세요. 막히면 💡 힌트"));
  if (PG_SPOKEN !== lastAi.reply_ja && turnNo > 0) { PG_SPOKEN = lastAi.reply_ja; playReply(lastAi.reply_ja); }
  else PG_SPOKEN = lastAi.reply_ja;
}

function renderLesson() {
  AP.views.clear();
  renderLessonHead();
  const feed = $("#feed");
  feed.replaceChildren();
  feed.classList.toggle("paged", LV === "page");
  // 한 장씩 보기에서 교정 장이거나 진행 중인 1:1 대화가 없으면 하단 입력줄(중복 마이크)을 숨김
  const live = !!S.current && !TALK_HUB;
  const disp = live ? S.current.display || [] : [];
  const lastMsg = disp[disp.length - 1];
  const wrapped = !!(lastMsg?.role === "ai" && lastMsg.wrap_up);
  document.body.classList.toggle("in-lesson", currentView === "lesson" && live);
  $("#dock").hidden = !live || (LV === "page" && PG.fb) || wrapped;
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
      const vsTitle = VS.phase === "rv" ? "오늘 복습" : VS.phase === "flash" ? "플래시카드 보기" : VS.phase === "triage" ? "아는 말 빼기" : VS.phase === "test" ? "단어 실전 시험" : VS.phase === "study" ? "단어 공부 모드" : VS.phase === "smart" ? "스마트 스피킹 복습" : VS.phase === "combo" ? "문형 × 단어" : "오늘의 단어";
      cards.push(el("button", {
        class: "challenge",
        style: "width:100%",
        onclick: () => switchView("weak"),
      },
        el("span", { class: "ico" }, "📒"),
        el("div", {},
          el("b", {}, `하던 복습 이어하기 (${vsTitle})`),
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
        // 코스에서 끝낸 가장 최근 회차의 문형·표현으로 하는 역할극(Q&A 를 한 회차에는 수업 안에 미니 회화가 없으니 여기서 할 수 있음)
        (() => {
          const n = lastLessonDay();
          if (!n) return null;
          const d = S.course.plan[n - 1] || {};
          return el("button", { class: "challenge", style: "width:100%", onclick: () => start("talk", "course:" + n) },
            el("span", { class: "ico" }, "🎯"),
            el("div", {}, el("b", {}, "배운 문형으로 대화하기"), el("span", {}, `${n}회차 · ${d.pattern || d.theme_ko || ""}`)));
        })(),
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
      el("div", {}, el("b", { lang: LANG }, e.ja), " ", el("span", { class: "rd" }, jaPitchNode(e.ja, e.reading, { compact: true })), " ", sp),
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
    // 성별은 대본에 적힌 것을 씀(118 뒤로 만든 대본). 전에 만든 대본은 성별이 없어 나온 차례로 번갈아 줌
    const gOf = {}; v.script.forEach((l) => { if (!gOf[l.speaker] && (l.gender === "m" || l.gender === "f")) gOf[l.speaker] = l.gender; });
    const scriptLines = v.script.map((l) => ({ speaker: l.speaker, gender: gOf[l.speaker] || (names.indexOf(l.speaker) % 2 ? "m" : "f"), text: l.ja }));
    const cacheId = "vscript2-" + ttsHash(scriptLines.map((l) => `${l.speaker}/${l.gender}:${l.text}`).join("|"));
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
  const rawReply = t.reply_ja || "";
  const sentEls = [];
  function fill() {
    sentEls.length = 0;
    const sents = splitSents(rawReply);
    if (sents.length > 1) {
      const nodes = [];
      sents.forEach((sent, idx) => {
        if (idx > 0 && LANG === "en") nodes.push(" ");
        const sp = el("span", { class: "ai-sent", title: "누르면 이 문장만 다시 듣기" }, ...markHard(sent, t.hard_words || []));
        sp.addEventListener("click", (e) => {
          if (text.classList.contains("hidden")) return;
          if (getSelection() && !getSelection().isCollapsed) return;
          e.stopPropagation();
          plLoad(rawReply);
          plPlay(idx, { single: true });
        });
        sentEls.push(sp);
        nodes.push(sp);
      });
      text.replaceChildren(...nodes);
    } else {
      text.replaceChildren(...markHard(rawReply, t.hard_words || []));
    }
    hard.replaceChildren(...(t.hard_words || []).map(hardEl));
  }
  fill();
  if (sentEls.length > 1) {
    let mounted = false;
    const syncSent = () => {
      if (mounted && !text.isConnected) { AP.views.delete(syncSent); return; }
      const active = AP.text === rawReply && AP.playing ? AP.i : -1;
      sentEls.forEach((sp, idx) => sp.classList.toggle("now", idx === active));
    };
    AP.views.add(syncSent);
    syncSent();
    setTimeout(() => { mounted = true; }, 0);
  }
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
  if (latest && t.wrap_up) wrap.append(el("div", { class: "wrap-card" },
    el("b", {}, CR?.inTalk ? "🏁 미니 회화 끝" : "🏁 대화 끝"),
    el("div", { class: "note" }, "성적표를 보고, 이번 대화에서 틀린 문장을 다시 말하는 연습으로 마무리해요."),
    el("button", { class: "primary", onclick: () => endLesson() }, "끝내고 성적표 · 고쳐 말하기 연습")));
  else if (latest && t.next?.mission_ko) {
    wrap.append(missionCard(t.next));
    const goals = S.current?.goals || [];
    if (goals.length && goals.every((g) => g.done)) {
      wrap.append(el("button", { type: "button", class: "secondary", style: "width:100%;margin-top:8px", onclick: () => endLesson() }, "✓ 할 일을 다 했어요 · 여기서 끝내기"));
    }
  }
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
  return el("div", { class: "hard-item" }, el("b", { lang: LANG }, w.word), el("span", { class: "rd" }, jaPitchNode(w.word, w.reading, { compact: true })), el("span", { class: "mn" }, w.meaning_ko), starBtn({ text: w.word, reading: w.reading, meaning_ko: w.meaning_ko }), b);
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
    parts.push(el("div", { class: "lab blue" }, needFix ? "✏️ 고쳐 말하기: 이 문장을 말해서 맞혀야 다음 차례로 넘어가요" : f.verdict && f.verdict !== "natural" && animate ? "모범 답안 · 🎙 를 누르면 따라 말해 볼 수 있어요" : "모범 답안"), modEl, el("div", { class: "model-tools" }, btn, shadow, starBtn({ text: f.natural, reading: f.model_reading || "", kind: "sentence" }), match));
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
      // 자연스럽게 말했으면 교정 장에서 멈추지 않고 바로 상대의 다음 말로(위에 한 줄로만 알림, 누르면 내 답을 볼 수 있음)
      const natural = r.turn.feedback?.verdict === "natural";
      PG = { fb: !natural, praise: natural };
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
  PG = { fb: false };
  retryTarget = null;
  PG_SPOKEN = "";
  showReview(false);
  try {
    const r = await api("/api/session/end", { method: "POST", body: "{}" });
    S = { ...S, ...r.state };
    renderTop();
    if (r.report?.vocabAdded > 0) RV_AT = 0;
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
    (r.fixes?.length || r.ups?.length || r.circs?.length) && !readonly ? el("button", { class: "primary", style: "margin:6px 0 4px", onclick: () => fixDrill(r) }, `✏️ 이번 대화 다시 말하기 연습 (${(r.fixes?.length || 0) + (r.ups?.length || 0) + (r.circs?.length || 0)}문제)`) : null,
    r.vocabAdded > 0 ? el("div", { class: "note good", style: "margin-top:6px" }, `📒 이번 대화 교정 문장·표현 ${r.vocabAdded}개가 복습함에 자동 담겼어요 (내일부터 간격 복습)`) : null,
    r.vocabSaved?.length ? el("div", { class: "taglist", style: "margin-top:4px" }, r.vocabSaved.map((x) => el("span", { class: "tag" }, x))) : null,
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
// 회화 뒤 「다시 말하기 연습」: 고친 문장과 까닭을 먼저 보고 → 🎤 를 누르면 가린 채 말하고 → 말이 끝나면 바로 채점.
// 틀리면 그 자리에서 다시 말하기만 둠(끝에서 또 나오지 않음). 코스 말하기 화면과 같은 카드(speakDrillCard).
// 예전에는 정답 없이 뜻만 보고 말하게 한 뒤 「확인」을 눌러야 채점됐고, 틀리면 끝에서 정답과 함께 다시 나왔음(사용자 지적 12/3)
function fixDrill(r) {
  const items = [
    ...(r.fixes || []).map((x) => ({ prompt: x.meant_ko || `이 말을 바르게: ${x.said}`, sub: `내가 한 말: ${x.said}`, model: x.natural, reading: x.reading || "", why: x.why })),
    ...(r.ups || []).map((x) => ({ prompt: `「${x.plain}」 대신 더 나은 말로 (${x.meaning_ko})`, sub: "한 단계 위 표현으로 바꿔 말하기", model: x.better, reading: x.reading || "", why: "" })),
    ...(r.circs || []).map((x) => ({ prompt: `「${x.said}」 대신 딱 맞는 말로 (${x.meaning_ko})`, sub: "돌려 말한 표현을 한 단어로", model: x.word, reading: x.reading || "", why: "" })),
  ];
  const D = { i: 0, ok: 0, retry: false, first: {} };
  const sheet = $("#sheet");
  delete sheet.dataset.modal;
  const halt = () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } };
  const step = () => {
    halt();
    if (D.i >= items.length) {
      sheet.classList.remove("fixd-sheet");
      put(sheet, el("h2", {}, "다시 말하기 연습 끝"), el("div", { class: "report-top" }, el("div", { class: "stamp txt g-A" }, `${D.ok}/${items.length}`), el("div", {}, el("div", { class: "sub" }, "한 번에 맞힌 문장 수예요. ⭐를 누르면 복습함에 담겨요."))),
        items.map((it) => el("div", { class: "hard-item" }, el("b", { lang: LANG }, it.model), starBtn({ text: it.model, meaning_ko: it.prompt, kind: "sentence" }))),
        el("button", { class: "primary", style: "margin-top:12px", onclick: closeModal }, "닫기"));
      return;
    }
    const k = D.i, it = items[k], retry = D.retry;
    D.retry = false;
    const okOf = (t) => judgeSpeech(it.model, t, it.reading).ok;
    const head = el("div", { class: "step-name" }, `다시 말하기 ${k + 1} / ${items.length}`);
    const guide = el("div", { class: "fixd-guide" },
      it.sub ? el("div", { class: "note" }, it.sub) : null,
      it.why ? el("div", { class: "note tip" }, it.why) : null);
    sheet.classList.add("fixd-sheet");
    put(sheet, head, guide, speakDrillCard({
      target: it.model,
      reading: it.reading,
      ko: it.prompt,
      maskMode: "open",
      coverOnSpeak: true,
      limit: 0,
      cleanStage: true,
      showAvatar: false,
      autoPlayAudio: !retry,
      autoMic: retry,
      passCheck: okOf,
      onSkip: () => { D.i = k + 1; step(); },
      onDone: (said) => {
        const ok = okOf(said);
        if (ok) { passFx(); addSpokenCount(1); }
        if (!(k in D.first)) { D.first[k] = ok; if (ok) D.ok++; }
        const sent = el("div");
        mountKaraoke(sent, it.model, { reading: it.reading, maskMode: "open" }).revealAll(ok);
        if (!ok) speak(it.model);
        put(sheet, head, guide, speakResultCard({
          ok,
          label: ok ? "✓ 좋아요!" : said ? "다시 확인" : "정답",
          target: it.model,
          main: ok || !said ? sent : pronDiff(it.model, said, it.reading).node,
          notes: el("div", { class: "spkc-res-ko" }, it.prompt),
          said, reading: it.reading, native: { alive: () => D.i === k && !D.retry && !$("#modal").hidden },
          heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
          onNext: () => { D.i = k + 1; step(); },
          onRetry: () => { D.retry = true; step(); },
        }));
      },
    }));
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
let CT = null; // 문형 구분하기 화면(163). 열려 있으면 코스 화면 무엇보다 먼저 그림
let TOEIC_TIMER = null, TOEIC_CLOCK = null;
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
  // Q&A 와 미니 회화는 회차마다 번갈아(12/2 사용자: 「미니 회화 전에 지치고 흐름이 끊긴다」). 홀수 회차 = Q&A, 짝수 회차 = 미니 회화. 주간 시험 회차는 늘 미니 회화
  return [...s2, isTalkDay() ? ["talk", "💬 미니 회화"] : ["qa", "🎥 원어민 Q&A"], ...((CR?.review || []).length ? [["review", "복습"]] : []), ["done", "완료"]];
};
// 끝낸 회차 가운데 가장 최근 것(시험 회차 빼고). 없으면 0
function lastLessonDay() {
  const co = S?.course;
  if (!co || co.v !== 2) return 0;
  return Object.keys(co.done || {}).map(Number).filter((n) => !co.plan?.[n - 1]?.test).sort((a, b) => b - a)[0] || 0;
}
const isTalkDay = () => Number(CR?.day || 0) % 2 === 0;
// 다음 단계 이름(단추 글에 씀)
const nextStepName = () => stepsOf()[(CR?.step || 0) + 1]?.[1] || "다음";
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
  if (!stepsOf().some(([k]) => k === "qa")) return; // 미니 회화를 하는 회차에는 Q&A 를 만들지 않음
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
  if (BQ?.where === "course") return renderBq(root);
  if (CT) return renderContrast(root);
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
        el("div", { class: "id-sub", style: "margin-top:6px" }, `표현·단어 → 문형 수업 → ⚡ 집중 스피킹(한 군데씩 바꿔 말하기)${LANG === "en" ? " → (토익반은 Part 2~7 + 타이머 시험)" : ""} → 원어민 Q&A 또는 미니 회화(하루씩 번갈아) → 복습. 빠짐없이 밟고 4주마다 진단으로 실력을 검증해요.`)),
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
    bqEntry(),
    contrastEntry(co),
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
      el("div", { class: "pl-list" }, co.plan.map((d) => [d.test ? contrastRow(co, d.n) : null, row(d)]))),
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
    CR = { key: S.course.key, day: n, step: 0, score: 0, pkg: r.pkg, review: [], plan: r.plan, i: 0, answers: [], graded: null, sv: 3, study: true };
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
      toast(`📦 레벨 맞춤 필수 덩어리 ${r.seededVocab}개가 코스와 복습함에 자동 세팅됐어요!`, "gold");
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
let PL_AUTO = false;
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
  const auto = PL_AUTO;
  PL_AUTO = false;
  if (!auto) {
    if (rec) { try { rec.abort(); } catch {} }
    put(root, el("div", { class: "card", style: "text-align:center;padding:22px 16px" },
      el("div", { style: "font-size:34px;line-height:1" }, "🎯"),
      el("b", { style: "display:block;font-size:18px;margin:8px 0 10px" }, `${PL.check ? "4주 진단" : "말하기 진단"} · ${P.length}문제`),
      el("div", { class: "note", style: "text-align:left;line-height:1.75" },
        el("div", {}, `· 한국어를 보고 ${LNAME}로 말해 보세요. 문제마다 마이크가 저절로 켜져요.`),
        el("div", {}, "· 말을 멈추면 자동으로 다음 문제로 넘어가요."),
        el("div", {}, "· 모르면 「모르겠어요」를 누르고 넘어가도 돼요.")),
      el("button", { class: "primary", style: "margin-top:14px", onclick: () => { PL_AUTO = true; renderCourse(); } }, PL.i ? `${PL.i + 1}번부터 이어 하기 ▶` : "진단 시작 ▶")));
    return;
  }
  put(root, el("div", { class: "h" }, `${PL.check ? "4주 진단" : "진단"} ${PL.i + 1} / ${P.length}`),
    answerCard({ instant: true, autoMic: true, quietStop: 2800, prompt: P[PL.i], hint: `${LNAME}로 말해 보세요. 말을 멈추면 바로 다음으로 넘어가요.`, onDone: (said) => { PL.answers[PL.i] = said; PL.i++; PL_AUTO = true; renderCourse(); } }));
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
  if (LANG === "en") {
    const accs = ttsAccents();
    if (accs.length > 1) setPref("ttsVoice", next.voice === "m" ? "mix_m" : "mix_f");
    else setPref("ttsVoice", accs[0] === "us" ? next.voice : `${accs[0]}_${next.voice}`);
  } else {
    setPref("ttsVoice", next.voice);
  }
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
// 그 회차의 핵심 문장(160): 사슬마다 한 문장(마무리에 나온 문장)과 문형 수업의 「확인」 문장. 수업 복습 · 복습함 · 주간 시험이 이 문장들을 냄
function coreOfPkg(pkg) {
  const out = [];
  for (const ch of pkg?.chains?.chains || []) {
    const x = Number.isInteger(ch.core) ? ch.steps?.[ch.core] : null;
    if (x?.en && x.ko) out.push({ ja: x.en, ko: x.ko, reading: jaRd(x.reading) });
  }
  const c = pkg?.lecture?.lesson?.check;
  if (out.length && c?.en && c.ko && !out.some((x) => x.ja === c.en)) out.push({ ja: c.en, ko: c.ko, reading: jaRd(c.reading) });
  return out;
}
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
  const core = pkg.test ? [] : coreOfPkg(pkg);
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
    core.length ? el("div", { class: "sum-sec" },
      el("h4", {}, `핵심 문장 (${core.length})`),
      el("div", { class: "note", style: "margin-bottom:6px" }, "수업 마무리에서 한국어만 보고 말한 문장이에요. 복습과 주간 시험에 이 문장들이 나와요."),
      ...core.map((x) => row(x.ja, x.ko, x.reading || "", "sentence"))) : null,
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
    CR && CR.day === dayNum && !CR.study && !S.course?.done?.[dayNum] ? el("button", { class: "secondary", style: "width:100%;margin-top:12px", title: "이 회차의 문형은 그대로 두고 표현·단어·문장을 새로 만들어요", onclick: () => regenDay() }, "↻ 이 회차 새로 만들기") : null,
    el("button", { class: "primary", style: "margin-top:12px", onclick: closeModal }, "닫기"));
  $("#modal").hidden = false;
}
// 만들어 둔 회차가 마음에 안 들 때(어색한 문장 등) 새로 만들기. 문형과 장면은 그대로, 표현·단어·문장·강의를 새로 만든다.
// 끝내지 않은 회차만. 하던 진행은 처음으로 돌아감
async function regenDay() {
  if (!CR) return;
  const day = CR.day;
  if (!confirm(`${day}회차 수업을 새로 만들까요?
문형은 그대로이고 표현·단어·문장이 새로 바뀌어요. 이 회차에서 하던 진행은 처음으로 돌아가요. (20초쯤 걸려요)`)) return;
  closeModal();
  stopLecture(); stopToeicTimer(); stopLines(); stopSpeak(); stopMyAudio();
  if (rec) { try { rec.abort(); } catch {} }
  put($("#view-course"), el("div", { class: "card" }, thinkingEl(`${day}회차 수업을 새로 만드는 중 (20초쯤)`)));
  try {
    const r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day, regen: true }) });
    CR = { key: S.course.key, day, step: 0, score: 0, pkg: r.pkg, review: r.review, plan: r.plan, i: 0, answers: [], graded: null, sv: 3 };
    CR_BLITZ_NET = { fetching: false, err: "", waiting: false };
    saveCR();
    toast("새로 만들었어요", "gold");
  } catch (e) { toast(e.message); }
  renderCourse();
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
  reading = jaFitReading(src, reading);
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
    const done = !jaTooShort(jaStr, h) && cov >= reqCov && posKana >= Math.max(1, kanaStr.length - 2);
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

  function flashFull(ms = 2200) {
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
    // 1단계: 전체 문장을 약 2.2초(2200ms) 보여주고 사라지는 플래시 힌트 (작업기억 인출)
    if (hintStep === 1) {
      flashFull(2200);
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
function speakDrillCard({ target, reading = "", ko = "", stageLabel = "", maskMode = "open", keys = [], forceBlank = "", limit = 5, onDone, autoPlayAudio = false, showAvatar = true, onMicStart = null, onPeekHint = null, cleanStage = false, onPrev = null, onSkip = null, canPrev = false, passCheck = null, autoMic = false, koOrder = "", coverOnSpeak = false, quietStop = 0, micAfterAudio = false }) {
  reading = jaFitReading(target, reading); // 다른 문장의 읽기면 화면에도 보이지 않게
  ko = fixEnGenderKo(target, ko, { hintIfMissing: true });
  koOrder = fixEnGenderKo(target, koOrder);
  const sentHost = el("div");
  const kar = mountKaraoke(sentHost, target, { reading, keys, maskMode, forceBlank });
  const pill = el("span", { class: "spk-pill" }, "🎤 눌러서 말하기");
  const avatarB = showAvatar ? coachAvatarBtn({ mood: "listen" }) : null;
  const bar = el("i");
  const heardEl = el("div", { class: "spk-heard", lang: LANG }, "");
  const retryRecB = el("button", { type: "button", class: "spk-rec-btn retry" }, "↺ 지우고 다시 말하기");
  const cancelRecB = el("button", { type: "button", class: "spk-rec-btn cancel", "data-rec-cancel": "1" }, "✕ 취소");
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
  let qTimer = null, qLive = 0, myRec = null; // quietStop 용(주간 시험의 다시 말하기): 틀린 말이어도 말이 끊기면 마이크를 끄고 채점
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
    clearTimeout(qTimer);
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
    clearTimeout(qTimer);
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

  // 말이 끊겼는지 확인: 아직 말하는 중이거나 문장 가운데면 더 기다렸다가 다시 봄
  function qCheck() {
    if (!(rec && rec === myRec && recording)) return;
    const left = rec.quietLeft(quietStop);
    if (left > 50) { qTimer = setTimeout(qCheck, left); return; }
    sec = (qLive - t0) / 1000;
    rec.stop();
  }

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
        clearTimeout(qTimer);
        if (t) qLive = Date.now();
        if (rec && ((st.done && (kar.getMode() !== "blind" || st.cov >= 0.9)) || (passCheck && t && passCheck(t)))) {
          sec = (Date.now() - t0) / 1000;
          rec.stop();
          return;
        }
        if (quietStop && t) qTimer = setTimeout(qCheck, quietStop);
      },
      onAbort: () => { clearTimeout(qTimer); clearInterval(timer); recording = false; },
      onError: () => cancelRec("마이크를 켜지 못했어요. 🎤를 눌러 주세요."),
      onFinal: (t, audioUrl) => {
        clearTimeout(qTimer);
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
    myRec = rec;
  }

  micB.onclick = () => { if (rec) rec.stop(); else startMic(); };
  typeSend.onclick = () => { clearTimeout(qTimer); if (rec) rec.abort(); finish(typed.value, null, false); };
  typed.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); typeSend.click(); } });
  skipB.onclick = () => { clearTimeout(qTimer); if (rec) rec.abort(); finish("", null, false); };

  if (autoMic) setTimeout(() => { if (!doneFired && !recording && !rec && SR) startMic(); }, 80); // 「다시 말하기」를 누른 직후: 마이크를 다시 누르지 않아도 바로 들음
  // micAfterAudio(153): 모범 소리를 다 들려준 뒤 마이크를 저절로 켬(🎤 를 누르지 않아도 됨). 그사이 다시 듣기 · 힌트 · 직접 입력을 건드렸거나 다른 화면으로 갔으면 켜지 않음
  else if (autoPlayAudio) setTimeout(() => { if (!doneFired && !recording) { avatarB?.setMood("ask"); speak(target, { btn: listenB, onEnd: micAfterAudio ? () => setTimeout(() => { if (!micAuto || !micB.isConnected || doneFired || recording || rec || !SR) return; try { startMic(); } catch {} }, 350) : null }); } }, 220);
  let micAuto = micAfterAudio;
  if (micAfterAudio) {
    [listenB, slowB, hintB, typeToggle].forEach((b) => b?.addEventListener("pointerdown", () => { micAuto = false; }));
    typed.addEventListener("focus", () => { micAuto = false; });
  }

  if (cleanStage) {
    const isBlind = maskMode === "blind";
    const stageCls = maskMode === "open" ? "st-open" : maskMode === "cloze" ? "st-cloze" : "st-blind";
    let peeked = false;
    const blindNote = el("div", { class: "spkc-blind-note" }, "힌트가 필요하면 오른쪽 💡를 눌러 보세요");
    const blindSub = el("div", { class: "spkc-blind-sub" }, "⚡ 뜻만 보고 통으로 말해 보세요!");
    const blindKo = el("div", { class: "spkc-blind-ko" }, ko || "");
    const blindStage = el("div", { class: "spkc-blind-box" }, blindSub, blindKo, useCueEl(target), ordLineEl(koOrder), blindNote);
    const openStage = el("div", { class: "spkc-open-box" },
      sentHost,
      maskMode === "open" && reading && reading !== target ? el("div", { class: "spk-reading" }, LANG === "en" ? `👂 ${reading}` : jaPitchNode(target, reading)) : null,
      ko ? el("div", { class: "spk-hint-row", style: "margin-top:8px" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, ko)) : null,
      useCueEl(target),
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
            toast("⚡ 잠깐 힌트! 잔상으로 바로 말해 보세요");
            blindFlashTimer = setTimeout(() => {
              sentHost.classList.remove("spk-flash");
              kar.reset();
              openStage.hidden = true;
              blindStage.hidden = false;
            }, 2200);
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
          if (kind === "flash") toast("⚡ 잠깐 힌트! 잔상으로 바로 말해 보세요");
          else if (kind === "word") toast("🧩 핵심 어절 공개! 한 번 더 누르면 전체 공개");
          else if (kind === "all") toast("👀 전체 문장을 보고 따라 말해 보세요");
        }
      },
    }, "💡");
    const cleanTypeBtn = el("button", {
      type: "button",
      class: "spkc-foot-link",
      hidden: localStorage.getItem("spkMore") !== "1",
      onclick: () => { if (recording) cancelRec(); typeRow.hidden = !typeRow.hidden; if (!typeRow.hidden) typed.focus(); },
    }, "⌨️ 직접 입력");
    const moreB = el("button", { type: "button", class: "spkc-foot-link spkc-more", title: "더 보기 (직접 입력)", "aria-label": "더 보기", onclick: () => {
      const open = cleanTypeBtn.hidden;
      cleanTypeBtn.hidden = !open;
      localStorage.setItem("spkMore", open ? "1" : "0");
      if (!open) typeRow.hidden = true;
    } }, "⋯");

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
          el("button", { type: "button", class: "spkc-foot-link", onclick: () => skipB.click() }, "모르겠어요 · 정답 보기"),
          moreB)),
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
      maskMode === "open" && LANG === "ja" && reading ? el("div", { class: "spk-reading" }, jaPitchNode(target, reading)) : null),
    ko ? el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, ko)) : null,
    limit ? el("div", { class: "limit" }, bar) : null,
    heardEl,
    recBar,
    el("div", { class: "spk-dock" }, listenB, slowB, micB, hintB, typeToggle),
    typeRow,
    skipB);
}

// 말로 답하는 카드: 문제를 보여 주고, 마이크를 켜고, 다 말하면 onDone(말한 것, 초, 녹음URL)
function answerCard({ prompt, sub, hint, lang = SPEECH, limit = 0, onDone, big = false, emoji = "", expect = "", expectReading = "", instant = true, autoStop = 0, autoMic = false, quietStop = 0 }) {
  const isTarget = !lang.startsWith("ko");
  const live = el("div", { class: "ans-live", lang: isTarget ? LANG : "ko" }, "🎤 마이크를 누르고 말하세요");
  const typed = el("input", { class: "paste-title", placeholder: "말 대신 적어도 돼요", lang: isTarget ? LANG : "ko" });
  const bar = el("i");
  const micB = el("button", { class: "mic" }, "🎤");
  const cancelB = el("button", { class: "ghost-btn", "data-rec-cancel": "1" }, "취소");
  const retryB = el("button", { class: "ghost-btn" }, "🎤 다시 말하기");
  const submitB = el("button", { class: "primary ans-submit" }, "이대로 제출");
  const skipB = el("button", { class: "ghost-btn" }, "모르겠어요");
  const reviewTools = el("div", { class: "model-tools", style: "justify-content:center;margin:4px 0" });
  let t0 = 0, sec = 99, timer = null, said = "", state = "idle", lastAudio = null, micSaid = "";
  let tLive = 0, qTimer = null, myRec = null; // quietStop 용: 마지막으로 말이 들린 때 · 말이 끊겼는지 재는 타이머 · 이 카드가 켠 마이크
  // 마이크가 저절로 켜지는 카드(주간 시험)에서는 듣는 중에도 「모르겠어요」를 누를 수 있게 함
  const giveB = el("button", { class: "ghost-btn", style: "font-size:12.5px" }, "모르겠어요 · 정답 보기");
  const giveRow = el("div", { style: "text-align:center;margin-top:8px", hidden: true }, giveB);
  const row = el("div", { class: "ans-row" });
  const pill = el("span", { class: "speak-pill" });
  function draw() {
    pill.textContent = state === "recording" ? "말하는 중…" : state === "review" ? "이렇게 들었어요" : "말해 보세요";
    pill.className = "speak-pill" + (state === "recording" ? " rec" : state === "review" ? " rv" : "");
    // idle: [입력칸][모르겠어요][마이크]  recording: [취소][마이크(멈춤)]  review: [다시 말하기][입력칸(고쳐 적기)] + 제출
    if (state === "recording") row.replaceChildren(cancelB, el("span", { style: "flex:1;font-size:13px;color:var(--muted)" }, quietStop ? "말을 멈추면 바로 채점해요" : "다 말하면 마이크를 다시 누르세요"), micB);
    else if (state === "review") row.replaceChildren(retryB, typed);
    else row.replaceChildren(typed, skipB, micB);
    giveRow.hidden = !(autoMic && state === "recording");
    if (state === "review" && lastAudio) { put(reviewTools, myAudioBtn(lastAudio, "🎙 내 발음 듣기")); reviewTools.hidden = false; }
    else { reviewTools.replaceChildren(); reviewTools.hidden = true; }
    submitB.hidden = state !== "review";
    micB.classList.toggle("on", state === "recording");
  }
  function clearTimers() { clearInterval(timer); clearTimeout(qTimer); timer = null; qTimer = null; }
  // 말이 끊겼는지 확인: 아직 말하는 중이거나 문장 가운데면 더 기다렸다가 다시 봄
  function qCheck() {
    if (!(card.isConnected && rec && rec === myRec && state === "recording")) return;
    const left = rec.quietLeft(quietStop);
    if (left > 50) { qTimer = setTimeout(qCheck, left); return; }
    rec.stop();
  }
  function startMic() {
    if (!SR) { toast("음성 인식이 안 되는 브라우저예요. 적어서 답해 주세요."); return; }
    said = ""; lastAudio = null; live.textContent = "듣고 있어요…";
    if (!t0) t0 = Date.now();
    state = "recording"; draw();
    if (limit) {
      clearInterval(timer);
      timer = setInterval(() => {
        if (!card.isConnected) { clearTimers(); return; }
        const p = Math.min(1, (Date.now() - t0) / 1000 / limit);
        bar.style.width = `${p * 100}%`;
        bar.classList.toggle("over", p >= 1);
      }, 100);
    }
    startRec({
      lang,
      expect: lang.startsWith("ko") ? "" : expect,
      expectReading: lang.startsWith("ko") ? "" : expectReading,
      onLive: (t) => {
        said = t; live.textContent = t || "듣고 있어요…";
        if (t) tLive = Date.now();
        clearTimeout(qTimer);
        // 맞게 들리면 마이크를 다시 누르지 않아도 바로 채점
        if (expect && !lang.startsWith("ko") && t && rec && (autoStop ? similarity(expect, t, expectReading) >= autoStop : judgeSpeech(expect, t, expectReading).ok)) { rec.stop(); return; }
        // quietStop: 틀린 답이어도 말이 끊기면(그동안 새로 들린 말이 없으면) 마이크를 끄고 채점
        if (quietStop && t) qTimer = setTimeout(qCheck, quietStop);
      },
      onAbort: () => { clearTimers(); },
      onError: () => {
        clearTimers();
        if (!said) t0 = 0;
        bar.style.width = "0%";
        bar.classList.remove("over");
        live.textContent = "마이크를 켜지 못했어요. 🎤를 눌러 주세요.";
        state = "idle";
        draw();
      },
      onFinal: (t, audioUrl) => {
        clearTimers();
        if (!card.isConnected) return;
        said = t; micSaid = t;
        lastAudio = audioUrl || null;
        if (!said.trim()) {
          typed.value = "";
          live.textContent = "잘 못 들었어요. 다시 말하거나 적어 주세요.";
          state = "idle";
          draw();
          return;
        }
        // quietStop 이면 기다린 시간은 빼고 마지막으로 말이 들린 때까지만 잼
        if (sec === 99) sec = (((quietStop && tLive) || Date.now()) - t0) / 1000;
        if (instant) { onDone(said.trim(), sec, lastAudio, { spoken: true }); return; }
        typed.value = said;
        live.textContent = "내 답: " + said;
        state = "review";
        draw();
      },
    });
    myRec = rec;
  }
  const submit = () => { if (rec) return; clearTimers(); const ans = (typed.value || said).trim(); onDone(ans, sec, lastAudio, { spoken: !!ans && ans === micSaid.trim() }); };
  micB.onclick = () => (rec ? rec.stop() : startMic());
  giveB.onclick = () => { if (rec) rec.abort(); clearTimers(); onDone("", 99, null, { spoken: false }); };
  cancelB.onclick = () => { if (rec) rec.abort(); clearTimers(); said = ""; lastAudio = null; live.textContent = "취소했어요. 다시 마이크를 누르세요"; state = "idle"; setTimeout(draw, 250); };
  retryB.onclick = () => { typed.value = ""; lastAudio = null; startMic(); };
  submitB.onclick = submit;
  skipB.onclick = () => { if (typed.value.trim()) { said = typed.value; sec = t0 ? (Date.now() - t0) / 1000 : 99; } submit(); };
  typed.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (state !== "review" && typed.value.trim()) { said = typed.value; sec = t0 ? (Date.now() - t0) / 1000 : 99; } submit(); } });
  typed.addEventListener("input", () => { if (state === "idle") skipB.textContent = typed.value.trim() ? "보내기" : "모르겠어요"; });
  draw();
  const promptLang = !/[가-힣]/.test(prompt) && (/[ぁ-んァ-ン一-龥]/.test(prompt) || /[A-Za-z]/.test(prompt)) ? LANG : "ko";
  const card = el("div", { class: "card ans" },
    pill,
    emoji ? el("div", { class: "ans-emoji" }, emoji) : null,
    el("div", { class: "ans-q" + (big ? " big" : ""), lang: promptLang }, prompt),
    sub ? el("div", { class: "note tip", style: "text-align:center" }, sub) : null,
    limit ? el("div", { class: "limit" }, bar) : null,
    live, reviewTools, row, submitB, giveRow,
    hint ? el("div", { class: "level-desc", style: "text-align:center" }, hint) : null);
  // autoMic: 문제가 뜨면 마이크가 저절로 켜짐. 그사이 다른 화면으로 넘어갔으면 켜지 않고, 앞 마이크가 아직 닫히는 중이면 잠깐 기다림
  if (autoMic) {
    let tries = 0;
    const kick = () => {
      if (!card.isConnected || state !== "idle" || !SR) return;
      if (rec) { if (++tries < 8) setTimeout(kick, 150); return; }
      try { startMic(); } catch { clearTimers(); if (!said) t0 = 0; live.textContent = "마이크를 켜지 못했어요. 🎤를 눌러 주세요."; state = "idle"; draw(); }
    };
    setTimeout(kick, 150);
  }
  return card;
}

async function openDay(day) {
  const root = $("#view-course");
  COURSE_AWAY = false;
  CR_LEC_ERR = "";
  CR_QA_ERR = "";
  if (CR && CR.day === day && CR.key === S.course.key) return renderCourse();
  put(root, el("div", { class: "card" }, thinkingEl(`${day}회차 수업을 준비하는 중 (처음 열 때 ${S.course?.plan?.[day - 1]?.test ? "20초쯤" : "30~50초쯤"})`)));
  try {
    const r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day }) });
    CR = { key: S.course.key, day, step: 0, score: 0, pkg: r.pkg, review: r.review, plan: r.plan, i: 0, answers: [], graded: null, sv: 3 };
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
  CR.tfix = null; CR.tfixed = null; CR_TEST_AUTO = false;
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
  if (!(CR.sv >= 2)) {
    if (!CR.pkg?.test) {
      if (CR.step === 2) { CR.i = 0; CR.patDone = {}; CR.subPhase = null; }
      else if (CR.step > 2 && !steps.some(([k]) => k === "pattern")) CR.step -= 1;
    }
    CR.sv = 2;
    saveCR();
  }
  // 12/2: Q&A 와 미니 회화가 한 회차에 하나만 남음. 그 전에 열어 둔 회차는 빠진 단계 뒤의 번호를 한 칸 당김(한 번만)
  if (CR.sv === 2) {
    if (!CR.pkg?.test && !CR.study) {
      const kept = steps.findIndex(([k]) => k === "qa" || k === "talk");
      const removedOld = isTalkDay() ? kept : kept + 1; // 예전 차례에서 빠진 단계의 번호
      if (kept >= 0 && CR.step > removedOld) CR.step -= 1;
    }
    CR.sv = 3;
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
  // 문형 수업을 하는 동안 다음 단계(패턴 연습) 첫 문장의 조각 소리를 받아 둠
  if (!p.test && key === "lecture" && isEnFoundation() && p.lecture?.lesson) warmPattern(patternScreens(patternDeck()));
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
function speakResultCard({ ok, label, target, main, notes = null, top = null, keepBadge = false, heard = "", onNext, onRetry, misLink = null, extra = null, onTouch = null, nav = null, nextTitle = "다음", said = "", reading = "", native = null }) {
  // said 를 주면: 비슷한 표현 풀이를 붙이고, 통과했어도 다르게 들린 낱말이 있으면 그 자리를 색으로 보여 줌(178)
  const note = useNoteEl(target, said);
  if (note) notes = el("div", {}, notes, note);
  if (ok && passHold(target, said, reading)) { main = pronDiff(target, said, reading).node; heard = "내 말: " + said; }
  // native(178): 맞혔을 때 원어민 소리를 한 번. { minMs, set, alive, next, hold }. next 가 없으면 소리만
  if (ok && native) nativeThenNext(target, native);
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
      el("div", { class: "spkc-sub-links" }, misLink || el("span", { class: "spkc-foot-link", style: "visibility:hidden" }, "·")),
      extra),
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
  const checkCue = L.check ? patCue(L.check.en, L.check.ko, CR.plan) : null;
  if (L.check) screens.push({ kind: "say", tag: "확인", guide: `이번엔 ${LNAME} 없이, 한국어만 보고 말해 보세요.${checkCue?.tag === "문형" ? ` 문형은 ${checkCue.text} 쪽이에요.` : ""}`, en: L.check.en, reading: L.check.reading, ko: L.check.ko, mode: "blind" });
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
        const full = sc.listen ? q.choices[q.answer] : q.q.replace(/_{2,}/, q.choices[q.answer]);
        if (ok) { passFx(); if (!(CR.lesOk ||= {})[i]) { CR.lesOk[i] = true; addScore(2); } nativeThenNext(full, { minMs: 1800, alive: onLesson, next: () => go(i + 1) }); }
        else speak(full);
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
          notes: sc.ko ? el("div", { class: "spkc-res-ko" }, fixEnGenderKo(sc.en, sc.ko, { hintIfMissing: true })) : null,
          heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
          said, reading: scRd, native: { alive: onLesson, next: () => go(i + 1), hold: passHold(sc.en, said, scRd) },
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


// ---------- 1단계: 🎬 1타 직강 개념 강의 (영어: 스픽식 인터랙티브 레슨 / 일본어: 원어민 직강 + 칠판) ----------
function stepLecture(body) {
  return stepEnLesson(body);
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
          e.reading && e.reading !== e.ja ? el("span", { class: "rd" }, jaPitchNode(e.ja, e.reading, { compact: true })) : null),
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
  // 5개씩 끊음: 5개를 듣고 따라 말한 뒤 바로 그 5개를 뜻만 보고 말함(15개를 다 듣고 나서 떠올리면 처음 것은 이미 잊음, 사용자 승인 12/3).
  // 끝에 한두 개만 남으면 앞 묶음에 붙임
  const groups = [];
  for (let s = 0; s < all.length; s += 5) groups.push(all.slice(s, s + 5));
  if (groups.length > 1 && groups[groups.length - 1].length < 3) groups[groups.length - 2].push(...groups.pop());
  let P = CR.prep;
  if (!P || P.n !== items.length || (P.g == null && P.phase !== "done")) { P = CR.prep = { n: items.length, g: 0, phase: "listen", order: groups[0] || [], i: 0, miss: [], again: false, first: 0 }; saveCR(); }
  const onPrep = (ph, i) => CR && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "prep" && !CR.prepList && CR.prep === P && P.phase === ph && P.i === i;
  const halt = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } };
  const render = () => { CR.prepRetry = false; saveCR(); renderCourse(); };
  // 다음으로: 묶음마다 (듣고 따라 말하기 → 뜻 보고 말하기) → 다음 묶음 → 막힌 말 한 번 더 → 끝
  const advance = () => {
    halt();
    P.i++;
    if (P.i >= P.order.length) {
      if (P.again) P.phase = "done";
      else if (P.phase === "listen") { P.phase = "recall"; P.order = shuffleItems(groups[P.g]); P.i = 0; }
      else if (P.g + 1 < groups.length) { P.g++; P.phase = "listen"; P.order = groups[P.g]; P.i = 0; }
      else if (P.miss.length) { P.phase = "recall"; P.order = P.miss; P.miss = []; P.again = true; P.i = 0; }
      else P.phase = "done";
    }
    render();
  };
  const back = () => {
    halt();
    if (P.i > 0) P.i--;
    else if (P.again) { /* 막힌 말 다시 하는 중에는 맨 앞에서 더 못 감 */ }
    else if (P.phase === "recall") { P.phase = "listen"; P.order = groups[P.g]; P.i = P.order.length - 1; }
    else if (P.g > 0) { P.g--; P.phase = "recall"; P.order = shuffleItems(groups[P.g]); P.i = P.order.length - 1; }
    render();
  };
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
    el("div", { class: "les-formula" }, el("b", {}, "오늘 쓸 말"), el("span", {}, P.again ? `막힌 말 ${i + 1} / ${P.order.length}` : `${groups.length > 1 ? `${P.g + 1}묶음 / ${groups.length} · ` : ""}${i + 1} / ${P.order.length}`)),
    el("div", { class: "les-dots" }, P.order.map((_, j) => el("i", { class: j < i ? "ok" : j === i ? "now" : "" }))));
  const guide = el("div", { class: "les-guide" },
    el("span", { class: "les-tag" }, recall ? (P.again ? "막힌 말 한 번 더" : "② 뜻 보고 말하기") : "① 듣고 따라 말하기"),
    el("p", {}, recall ? (P.again ? `뜻만 보고 ${LNAME}로 말해 보세요.` : `방금 들은 ${P.order.length}개를 뜻만 보고 ${LNAME}로 말해 보세요.`) : "소리를 듣고 눈에 담으세요. 🎤를 누르면 글자가 가려져요."));
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", disabled: i === 0 && (P.again || (!recall && !P.g)), onclick: back }, "‹ 이전"),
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
      const phaseNow = P.phase;
      const firstTry = !CR.prepRetry;
      // 뜻 보고 말하기에서 처음에 막힌 말은 끝에 한 번 더 나옴
      if (recall && firstTry) { if (ok) { if (!P.again) P.first++; } else if (!P.miss.includes(k)) P.miss.push(k); saveCR(); }
      const sent = el("div");
      mountKaraoke(sent, x.en, { reading: jaRd(x.rd), maskMode: "open" }).revealAll(ok);
      if (ok) { addSpokenCount(1); passFx(); }
      else speak(x.en);
      put(body, head, guide,
        speakResultCard({
          ok,
          label: ok ? "✓ 좋아요!" : said ? "다시 확인" : "정답",
          target: x.en,
          main: ok || !said ? sent : pronDiff(x.en, said, jaRd(x.rd)).node,
          notes: el("div", { class: "spkc-res-ko" }, x.rd ? `${x.ko} · ${x.rd}` : x.ko),
          heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
          said, reading: jaRd(x.rd), native: { alive: () => onPrep(phaseNow, i), next: advance, hold: passHold(x.en, said, jaRd(x.rd)) },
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
// 영어 한글 자막·어순에서 he/she 성별이 가려지지 않게 보정(이미 저장된 회차에도 즉시 적용, 사용자 지적 2026-12-19)
// 「그 사람」「그분」은 받침 유무에 맞춰 조사까지 「그 여자」「그 남자」로 바꾸고, 주어가 아예 빠져 성별 단서가 없으면 뒤에 (그 여자)/(그 남자) 힌트를 붙임
function fixEnGenderKo(en, ko, { hintIfMissing = false } = {}) {
  const text = String(ko || "");
  if (LANG !== "en" || !text || !en) return text;
  const s = String(en);
  const hasShe = /\b(?:she|she's|she'll|she'd|her|hers|herself)\b/i.test(s);
  const hasHe = /\b(?:he|he's|he'll|he'd|him|his|himself)\b/i.test(s);
  if (hasShe === hasHe) return text;
  const label = hasShe ? "그 여자" : "그 남자";
  const josaMap = {
    "은": "는", "을": "를", "과": "와", "으로": "로",
    "이랑": "랑", "이나": "나", "이에요": "예요", "이잖": "잖",
    "이야": "야", "이라": "라", "이면": "면", "이든": "든",
    "아": "야", "이": "가", "": "",
  };
  let changed = false;
  let out = text.replace(/「(?:그\s*사람|그분)」(은|을|과|으로|이랑|이나|이에요|이잖|이야|이라|이면|이든|아|이(?=\s|$|[.,!?/])|)/g, (_, josa) => {
    changed = true;
    return `「${label}」` + (josaMap[josa] ?? josa);
  });
  out = out.replace(/(?:그\s*사람|그분)(은|을|과|으로|이랑|이나|이에요|이잖|이야|이라|이면|이든|아|이(?=\s|$|[.,!?/])|)/g, (_, josa) => {
    changed = true;
    return label + (josaMap[josa] ?? josa);
  });
  if (!changed && hintIfMissing) {
    const hasCue = hasShe
      ? /(여자|그녀|엄마|어머니|누나|언니|여동생|아내|딸|할머니|이모|고모|숙모|아가씨|아주머니|소녀|여직원)/.test(out)
      : /(남자|그가|그는|그를|그의|그에게|아빠|아버지|형|오빠|남동생|남편|아들|할아버지|삼촌|아저씨|소년|남직원)/.test(out);
    if (!hasCue) out = `${out} (${label})`;
  }
  return out;
}
// 영어 순서로 끊은 한국어(입문·기초반): 「나는 / 피곤해요 / 오늘」. 자연스러운 한국어(오늘 피곤해요)와 영어 사이의 계단.
// 문장에 딸려 온 것(own)이 있으면 그것, 없으면 문형 수업이 만들어 둔 목록(lesson.ords)에서 찾음
const normOrd = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
function enOrdOf(sentence, own = "") {
  if (!isEnFoundation()) return "";
  if (own && own.includes("/")) return fixEnGenderKo(sentence, own);
  const key = normOrd(sentence);
  if (!key) return "";
  const raw = (CR?.pkg?.lecture?.lesson?.ords || []).find((x) => normOrd(x.en) === key)?.ord || "";
  return raw ? fixEnGenderKo(sentence, raw) : "";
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
  return en.map((e, k) => ({ en: e, ko: ko.length === en.length ? fixEnGenderKo(sentence, ko[k]) : "" }));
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
// 화면 차례: 문장마다 만들기 → 말하기. 조각으로 나눌 수 없는 짧은 문장은 말하기만
function patternScreens(deck) {
  const screens = [];
  deck.forEach((d, k) => {
    const parts = enPartsOf(d.ja);
    const chunks = parts ? parts.map((x) => x.en) : splitEnChunks(d.ja);
    const canBuild = chunks.length >= 2;
    if (canBuild) screens.push({ kind: "build", k, d, parts, chunks });
    screens.push({ kind: "say", k, d, built: canBuild });
  });
  return screens;
}
// 지금 화면부터 셋(만들기 → 말하기 → 다음 만들기)에서 날 소리를 누를 차례대로 미리 받음. 마지막 조각은 소리를 내지 않아서 뺌
function warmPattern(screens, i = 0) {
  warmTts(screens.slice(i, i + 3).flatMap((sc) => (sc.kind === "build" ? sc.chunks.slice(0, -1) : [sc.d.ja])));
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
  const screens = patternScreens(deck);
  const i = Math.max(0, Math.min(screens.length - 1, CR.i || 0));
  warmPattern(screens, i);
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
              CR_LES_TIMER = qfLater(() => { if (onHere()) go(i + 1); }, 900);
            } else {
              // 짧은 조각이라 느린 속도(0.8배)로 틀면 굼뜨게 들림(사용자 지적 12/24) → 설정한 말 속도 그대로
              speak(chunks[ci], { noNoise: true });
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
          said, native: { alive: onHere, next: last ? null : () => go(i + 1), hold: passHold(cur.ja, said) },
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
// ---------- 주간 시험 ----------
// 문제가 뜨면 마이크가 저절로 켜지고, 말이 끊기면 바로 채점. 맞히면 저절로 다음 문제,
// 틀리면 그 자리에서 정답을 보고 한 번 다시 말한 뒤 넘어감(점수는 처음 말한 답으로 매김).
// 예전에는 문제마다 🎤 → (틀리면 🎤 한 번 더) → 「다음 문제」를 눌러야 했고, 틀려도 정답만 보여 주고 넘어갔음.
// 사용자 지적(12/5): 「왜 또 마이크가 바로 안 되고 내가 버튼을 눌러야 하나. 틀려도 반복 없이 그냥 넘어간다」
// ---------- 비슷한 문형 가려 쓰기(155) ----------
// 한국어만 보고 말하는 자리에서는 「어느 문형으로 말할지」를 알 수 있어야 함(사용자 지적 12/12: 〜ざるを得ない · 〜わけにはいかない 가 구분이 안 됨).
// ① 한국어 문장에 문형 뜻(pattern_ko)의 알맹이가 없으면 문제 아래에 「문형 뜻」을 붙임 ② 다른 문형으로 말해서 틀리면 둘을 견줘 줌
const patNorm = (t) => (LANG === "en"
  ? " " + String(t || "").toLowerCase().replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim() + " "
  // 받아 적기가 한자로 줄 때가 있는 문형 말만 가나로 맞춤(場所·仕事·翻訳 같은 일반 낱말은 보호)
  : String(t || "")
      .replace(/を得/g, "をえ")
      .replace(/(^|[^一-龥])訳/g, "$1わけ")
      .replace(/筈/g, "はず")
      .replace(/(^|[^一-龥])為/g, "$1ため")
      .replace(/(^|[^一-龥])程/g, "$1ほど")
      .replace(/(^|[^場住務近])[所処](?=では|じゃ|か)/g, "$1どころ")
      .replace(/([るたいてん])[所処]/g, "$1ところ")
      .replace(/[\s。、！？!?.,・「」『』()（）〜~]/g, ""));
// 문형 꼴 하나에서 문장 안에서 찾을 줄기를 뽑음(활용 꼬리를 뗌): 〜ざるを得ない → ざるをえ, 〜わけにはいかない → わけにはい, 〜わけではない → わけでは. 너무 짧으면(3자 미만) 못 찾는 것으로 둠
function patStems(form) {
  let k = String(form || "").replace(/[(（][^)）]*[)）]/g, "").replace(/[가-힣]+/g, "").trim();
  if (LANG === "en") {
    k = k.toLowerCase().replace(/\b(?:v|n|adj|adv|noun|verb|ing)\b/g, " ").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
    return k.length >= 4 ? [" " + k + " "] : [];
  }
  k = patNorm(k);
  const neg = /ない$/.test(k);
  k = k.replace(/(?:ません|ない|ます|です|だ)$/, "");
  if (neg && /[かがさたなばまらわ]$/.test(k) && k.length > 3) k = k.slice(0, -1);
  else if (!neg && /する$/.test(k)) k = k.slice(0, -2);
  else if (!neg && /[うくぐすつぬぶむる]$/.test(k) && k.length > 3) k = k.slice(0, -1);
  return k.length >= 3 ? [k] : [];
}
const patGloss = (ko) => String(ko || "").replace(/\s*[(（][^)）]*[)）]\s*/g, " ").replace(/\s+/g, " ").trim();
// plans([{ pattern, pattern_ko }]) 가운데 target 문장에 들어 있는 문형 { form, ko, stem }. 여럿이면 줄기가 가장 긴 것.
// sure: 이 문장이 그 문형의 문장임을 이미 앎(줄기를 못 찾아도 그 문형으로 침)
function patOf(target, plans, sure = false) {
  const t = patNorm(target);
  let hit = null, tie = false;
  for (const p of plans || []) {
    if (!p?.pattern || !p.pattern_ko) continue;
    const forms = String(p.pattern).split("/").map((x) => x.trim()).filter(Boolean);
    const kos = String(p.pattern_ko).split("/").map(patGloss).filter(Boolean);
    forms.forEach((f, i) => {
      for (const st of patStems(f)) {
        if (!t.includes(st)) continue;
        if (hit && st.length === hit.stem.length && f !== hit.form) tie = true;
        if (!hit || st.length > hit.stem.length) { hit = { form: f, ko: kos.length === forms.length ? kos[i] : kos.join(" / "), stem: st }; tie = false; }
      }
    });
  }
  if (hit && !tie) return hit;
  if (sure && (plans || []).length === 1 && plans[0]?.pattern_ko) return { form: plans[0].pattern, ko: patGloss(plans[0].pattern_ko), stem: "" };
  return null;
}
// 한국어 문장에 그 문형 뜻의 알맹이가 이미 있나(「~할 수밖에 없다」 → 「수밖에없」). 있으면 문형 뜻을 따로 붙이지 않음
function koHasCue(ko, gloss) {
  const g = String(gloss || "");
  let core = g.includes("~") ? g.replace(/^.*?~\S*\s*/, "") : g;
  if (!core) core = (g.match(/~(\S+)/) || [])[1] || "";
  core = core.replace(/다$/, "").replace(/\s/g, "");
  return core.length >= 3 && String(ko || "").replace(/\s/g, "").includes(core);
}
// gloss: 글(문형 뜻) 또는 patCue 가 준 { tag, text }
const patChip = (gloss, inline = false) => {
  const cue = typeof gloss === "string" ? { tag: "문형 뜻", text: gloss } : gloss;
  const chip = el("div", { class: "vb-word-chip" + (inline ? " pat-chip" : "") }, el("span", { class: "vbw-tag" }, cue.tag), el("b", cue.tag === "문형" ? { lang: LANG } : {}, cue.text));
  return inline ? chip : el("div", { class: "spkc-top-slot" }, chip);
};
// 한국어만 보고 말하는 자리에 붙일 문형 안내(160): { tag, text } 또는 null. own = 그 문장이 속한 수업의 { pattern, pattern_ko }
// 한 수업에서 같은 뜻으로 함께 배우는 짝 문형(〜わけではない / 〜とは限らない = 꼭 ~인 건 아니다)은 한국어만 보고는 어느 쪽인지 알 수 없어서,
// 다른 쪽으로 말하면 뜻은 맞는데 틀린 것으로 나옴 → 그런 문장에는 어느 문형으로 말할지를 알려 줌. 그 밖에는 한국어에 문형 뜻이 안 보일 때만 「문형 뜻」
function patCue(ja, ko, own) {
  // 영어에는 붙이지 않음(161): 영어 문형의 뜻은 「~해요 / ~가 아니에요」「나는 ~해요」처럼 여러 뜻을 늘어놓은 것이라 어느 틀로 말할지 가려 주지 못하고 자리만 차지했음
  if (LANG !== "ja" || !own?.pattern || !own.pattern_ko) return null;
  const pi = patOf(ja, [own], true);
  if (!pi) return null;
  const forms = String(own.pattern).split("/").map((x) => x.trim()).filter(Boolean);
  const kos = String(own.pattern_ko).split("/").map(patGloss).filter(Boolean);
  if (LANG === "ja" && forms.length > 1 && kos.length !== forms.length && pi.stem) return { tag: "문형", text: pi.form };
  return koHasCue(ko, pi.ko) ? null : { tag: "문형 뜻", text: pi.ko };
}
// 이번 주 수업의 문형(주간 시험에서 씀)
function weekPlans(day = CR?.day || 0) {
  const co = S?.course;
  if (!co?.plan || !co.perWeek || !day) return [];
  const from = day - ((day - 1) % co.perWeek);
  return co.plan.filter((p) => p && !p.test && p.pattern && p.n >= from && p.n < day);
}
// ---------- 비슷한 표현, 언제 쓰나(178) ----------
// 사용자 지적(12/22): 「I'd like to 와 I want to 의 차이를 모르겠다. 어떤 때 쓰이는지를 알아야 정확하게 쓸 것 아니냐. 일본어도 마찬가지」
// 뜻이 거의 같은 말끼리 묶어 두고 ① 말하기 전에는 힌트 아래에 쓰임새(cue)를 보여 주고 ② 묶음 안의 다른 말로 말하면 둘이 언제 쓰이는지(use) 견줘 줌.
// 모델을 부르지 않는 고정 표. cue 는 문장만 보고 확실히 말할 수 있는 것에만 적음(예: Can you ~? 는 능력을 묻는 말일 수도 있어 비움)
// re 는 영어면 소문자로 고른 문장, 일본어면 문장부호를 뺀 문장(useNorm)에서 찾음. not 에 걸리면 그 말이 아닌 것으로 봄
const USE_GROUPS = {
  en: [
    { same: "~하고 싶어요", items: [
      { f: "I'd like to ~", re: /\bi(?:'d| would) (?:really )?like to\b/, cue: "공손하게 · 식당, 호텔, 회사", use: "식당, 호텔, 회사처럼 예의를 차릴 때" },
      { f: "I want to ~", re: /\bi (?:really )?(?:want to|wanna)\b/, cue: "편하게 · 친구, 가족", use: "친구나 가족에게 편하게, 하고 싶은 것을 바로 말할 때" }] },
    { same: "~ 주세요 (원하는 것 말하기)", items: [
      { f: "I'd like ~", re: /\bi(?:'d| would) like (?!to\b)/, cue: "공손하게 주문, 요청", use: "주문이나 요청을 공손하게 할 때" },
      { f: "I want ~", re: /\bi want (?!to\b)/, cue: "편한 사이에서", use: "편한 사이에서. 가게 직원에게 쓰면 조르는 것처럼 들릴 수 있음" },
      { f: "Can I get ~?", re: /\bcan i (?:get|have)\b/, cue: "카페, 식당에서 편하게 주문", use: "카페나 식당에서 가장 흔한 주문 말투" },
      { f: "Could I get ~?", re: /\bcould i (?:get|have)\b/, cue: "한결 공손하게 주문", use: "Can I get 보다 한결 공손하게 주문할 때" }] },
    { same: "~할래요? (권하기)", items: [
      { f: "Would you like ~?", re: /\bwould you like\b/, cue: "공손하게 권하기 · 손님, 처음 보는 사람", use: "손님이나 처음 보는 사람에게 공손하게 권할 때" },
      { f: "Do you want ~?", re: /\bdo you (?:want|wanna)\b/, cue: "편하게 권하기 · 친구, 가족", use: "친구나 가족에게 편하게 물을 때" }] },
    { same: "~해도 될까요?", items: [
      { f: "May I ~?", re: /\bmay i\b/, cue: "아주 격식 있게", use: "아주 격식 있는 자리에서, 또는 직원이 손님에게" },
      { f: "Could I ~?", re: /\bcould i (?!get\b|have\b)/, cue: "공손하게 허락 구하기", use: "모르는 사람이나 윗사람에게 공손하게 물을 때" },
      { f: "Can I ~?", re: /\bcan i (?!get\b|have\b)/, not: /\b(?:where|what|how|when|who|which) can i\b/, use: "일상에서 가볍게 물을 때" }] },
    { same: "~해 줄래요? (부탁)", items: [
      { f: "Could you ~?", re: /\bcould you\b/, cue: "공손한 부탁 · 모르는 사람, 직장", use: "모르는 사람이나 직장 사람에게 공손하게 부탁할 때" },
      { f: "Would you ~?", re: /\bwould you (?!like\b)/, use: "Could you 처럼 공손하게, 해 줄 뜻이 있는지 물을 때" },
      { f: "Can you ~?", re: /\bcan you\b/, use: "친구나 편한 동료에게 가볍게 부탁할 때" }] },
    { same: "~해야 해요", items: [
      { f: "have to ~", re: /\b(?:i|we|you|they) have to\b|\b(?:he|she|it) has to\b/, cue: "규칙이나 일정 때문에 꼭", use: "규칙, 일정, 남의 지시처럼 바깥 사정 때문에 해야 할 때" },
      { f: "need to ~", re: /\b(?:i|we|you|they) need to\b|\b(?:he|she|it) needs to\b/, cue: "내가 보기에 필요해서", use: "내가 보기에 필요해서 해야 할 때" },
      { f: "must ~", re: /\bmust (?!be\b|have\b)/, cue: "아주 강하게 · 규정, 안내문", use: "규정이나 안내문처럼 아주 강하게 말할 때. 대화에서는 have to 가 더 흔함" },
      { f: "should ~", re: /\bshould\b/, not: /\bshouldn't\b|\bshould not\b|\bshould (?:i|we)\b/, cue: "조언 · 그러는 게 좋다", use: "의무가 아니라 그러는 게 좋다고 조언할 때" },
      { f: "had better ~", re: /\b(?:had|'d) better\b/, cue: "경고 · 안 하면 곤란하다", use: "안 하면 곤란해진다고 경고할 때. 윗사람에게는 쓰지 않음" }] },
    { same: "~할 거예요", items: [
      { f: "I'm going to ~", re: /\b(?:i'm|i am|we're|we are) (?:going to|gonna)\b/, not: /\bgoing to (?:the|a|an|my|your|our|work|school|bed|church)\b/, notRaw: /going to [A-Z]/, cue: "이미 마음먹은 계획", use: "말하기 전에 이미 정해 둔 계획일 때" },
      { f: "I'll ~", re: /\b(?:i'll|i will|we'll|we will)\b/, use: "말하는 그 자리에서 정했거나, 해 주겠다고 약속할 때" }] },
    { same: "미안하거나 말을 걸 때", items: [
      { f: "Excuse me", re: /\bexcuse me\b/, cue: "말을 걸거나 지나갈 때", use: "모르는 사람에게 말을 걸거나 길을 비켜 달라고 할 때" },
      { f: "I'm sorry", re: /\bi'm sorry\b|\bi am sorry\b|^ sorry\b/, use: "이미 잘못했거나 폐를 끼쳐서 사과할 때" }] },
    { same: "안부 묻기", items: [
      { f: "How's it going?", re: /\bhow's it going\b|\bhow is it going\b/, cue: "편한 안부 · 친구, 동료", use: "친구나 동료에게 가볍게 인사할 때" },
      { f: "How are you?", re: /\bhow are you\b/, cue: "누구에게나 쓰는 안부", use: "처음 보는 사람을 포함해 누구에게나 쓸 때" }] },
    { same: "얼마나, 몇", items: [
      { f: "How much ~?", re: /\bhow much\b/, cue: "값이나 셀 수 없는 것", use: "값을 묻거나 물, 시간처럼 셀 수 없는 것의 양을 물을 때" },
      { f: "How many ~?", re: /\bhow many\b/, cue: "하나둘 셀 수 있는 것", use: "사람, 개수처럼 하나둘 셀 수 있는 것을 물을 때" }] },
    { same: "조금", items: [
      { f: "a few ~", re: /\ba few\b/, cue: "하나둘 셀 수 있는 것", use: "a few minutes 처럼 셀 수 있는 것 앞에" },
      { f: "a little ~", re: /\ba little\b/, use: "a little water 처럼 셀 수 없는 것 앞에, 또는 '약간'이라는 뜻으로" }] },
    { same: "좀, 어떤", items: [
      { f: "some", re: /\bsome\b/, use: "보통 문장이나, 무언가를 권하고 부탁할 때" },
      { f: "any", re: /\bany\b/, use: "'~ 있나요?' 하고 묻거나 '하나도 없다'고 할 때" }] },
    { same: "~ 때문에", items: [
      { f: "because of + 명사", re: /\bbecause of\b/, use: "뒤에 the rain 처럼 이름말만 올 때" },
      { f: "because + 문장", re: /\bbecause (?!of\b)/, use: "뒤에 it rained 처럼 주어와 동사가 있는 문장이 올 때" }] },
    { same: "~까지", items: [
      { f: "by ~", re: /\bby (?=(?:\d|noon|midnight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|then|next|the end|one|two|three|four|five|six|seven|eight|nine|ten)\b)/, cue: "마감 · 그때까지 끝내기", use: "그때까지 한 번 끝내면 되는 마감일 때" },
      { f: "until ~", re: /\b(?:until|till)\b/, cue: "그때까지 계속", use: "그때까지 같은 상태가 계속될 때" }] },
    { same: "~부터, ~ 동안", items: [
      { f: "since ~", re: /\bsince\b/, use: "since Monday 처럼 시작한 때를 말할 때" },
      { f: "for ~", re: /\bfor (?=(?:a|an|\d+|two|three|four|five|six|seven|eight|nine|ten|many|several)\b(?: \w+)? ?(?:minutes?|hours?|days?|weeks?|months?|years?|while|long)\b)/, use: "for three days 처럼 이어진 길이를 말할 때" }] },
    { same: "해냈어요", items: [
      { f: "managed to ~", re: /\bmanaged? to\b/, cue: "애써서 겨우 해냄", use: "어려웠는데 애써서 겨우 해냈을 때" },
      { f: "was able to ~", re: /\b(?:was|were) able to\b/, use: "힘들었다는 느낌 없이 그때 할 수 있었다고 할 때" }] },
  ],
  ja: [
    { same: "~해 주세요 (부탁)", items: [
      { f: "〜ていただけないでしょうか", re: /[てで]いただけ(?:ないでしょうか|ませんか|ませんでしょうか)/, cue: "아주 정중한 부탁 · 거래처, 윗사람", use: "거래처나 윗사람에게, 어려운 부탁을 아주 정중하게 할 때" },
      { f: "〜ていただけますか", re: /[てで]いただけますか/, cue: "정중한 부탁 · 직장, 손님", use: "직장이나 손님에게 정중하게 부탁할 때" },
      { f: "〜てもらえますか", re: /[てで]もらえ(?:ます|ません|ない|る)/, cue: "부드러운 부탁 · 동료, 가게", use: "동료나 가게 직원에게 부드럽게 부탁할 때" },
      { f: "〜てくれる？", re: /[てで]くれ(?:る$|ない$|ますか|ませんか)/, cue: "편한 부탁 · 친구, 가족", use: "친구나 가족에게 편하게 부탁할 때" },
      { f: "〜てください", re: /[てで](?:ください|下さい)/, use: "안내나 지시에 가까운 말. 윗사람에게는 강하게 들릴 수 있음" }] },
    { same: "~할 수밖에 없다", items: [
      { f: "〜ざるを得ない", re: /ざるをえ/, cue: "내키지 않지만 사정상 · 딱딱한 말", use: "내키지 않지만 사정상 다른 길이 없을 때. 회의나 글에서 쓰는 딱딱한 말" },
      { f: "〜ないわけにはいかない", re: /ないわけに(?:は|も)(?:い|行)/, cue: "의리, 체면, 책임 때문에", use: "의리, 체면, 책임 때문에 안 하고 넘어갈 수 없을 때" },
      { f: "〜しかない", re: /しか(?:ない|ありません|なかった)/, cue: "남은 방법이 그것뿐 · 일상 말", use: "남은 방법이 그것뿐일 때. 일상에서 가장 편하게 씀" },
      { f: "〜を余儀なくされる", re: /余儀なく|よぎなく/, cue: "바깥 사정에 밀려 · 뉴스, 글", use: "재해나 사고 같은 바깥 사정에 밀렸을 때. 뉴스나 글에서 씀" }] },
    { same: "~할 수 없다", items: [
      { f: "〜わけにはいかない", re: /わけに(?:は|も)(?:い|行)/, not: /ないわけに/, cue: "할 수는 있지만 도리나 사정상 안 됨", use: "하려면 할 수 있지만 도리나 사정상 그러면 안 될 때" },
      { f: "〜かねます", re: /かねま/, cue: "손님, 거래처에 정중히 거절", use: "손님이나 거래처에 못 한다고 정중히 거절할 때" },
      { f: "〜どころではない", re: /どころ(?:では|じゃ)/, cue: "바쁘거나 급해서 그럴 여유가 없음", use: "바쁘거나 급한 일이 있어 그럴 여유가 없을 때" },
      { f: "〜ことができない", re: /(?:こと|事)が(?:できな|できませ|出来な|出来ませ)/, use: "능력이나 조건이 안 돼서 못 할 때" }] },
    { same: "꼭 ~인 것은 아니다", items: [
      { f: "〜とは限らない", re: /とは(?:限|かぎ)(?:ら|り)/, cue: "일반론 · 예외도 있다", use: "'늘 그런 것은 아니고 예외도 있다'고 일반적인 이야기를 할 때" },
      { f: "〜わけではない", re: /わけ(?:では|じゃ)/, cue: "오해 풀기 · 그런 뜻은 아니다", use: "상대가 짐작한 것을 '그런 뜻은 아니다'라고 바로잡을 때" }] },
    { same: "~해야 한다", items: [
      { f: "〜なければならない", re: /なければな[らり]/, cue: "규칙, 의무 · 딱딱한 말", use: "규칙이나 의무를 딱딱하게 말할 때" },
      { f: "〜ないといけない", re: /ないと(?:いけ|だめ|ダメ)|なければい[けか]|なくてはい[けか]/, cue: "그때그때 내 할 일 · 일상 말", use: "그때그때 내가 할 일을 일상에서 말할 때" },
      { f: "〜なきゃ / 〜なくちゃ", re: /なきゃ|なくちゃ/, cue: "친구에게나 혼잣말로", use: "친구에게 말하거나 혼잣말할 때" },
      { f: "〜べきだ", re: /べき/, cue: "그것이 마땅하다는 내 의견", use: "도리로 보아 그것이 마땅하다고 의견을 말할 때" },
      { f: "〜たほうがいい", re: /[ただ](?:ほう|方)が(?:いい|良い|よい)/, cue: "상대에게 조언", use: "안 하면 좋지 않을 것 같아 상대에게 조언할 때" }] },
    { same: "~인 것 같다", items: [
      { f: "〜らしい", re: /らしい/, not: /素晴らし|すばらし|珍し|めずらし|愛らし|あいらし|男らし|女らし|自分らし|人らし/, cue: "들은 말이나 근거가 있음", use: "남에게 들었거나 바깥에 근거가 있을 때" },
      { f: "〜みたいだ", re: /みたい(?:だ|です|$|な)/, not: /[てで]みたい/, cue: "내가 보고 느끼기에 · 편한 말", use: "내가 보고 느낀 것을 편하게 말할 때" },
      { f: "〜はずだ", re: /はず/, not: /はずかし/, cue: "근거가 있어 거의 확신", use: "일정이나 약속 같은 근거가 있어 거의 확신할 때" },
      { f: "〜かもしれない", re: /かも(?:しれ|知れ|$)/, cue: "반반 · 잘 모르겠음", use: "그럴 수도 있고 아닐 수도 있을 때" }] },
    { same: "~하면", items: [
      { f: "〜たら", re: /[いしっんきちりびみ]?[ただ]ら(?!け|な|し|い)/, not: /くだら|ただら|はたら/, use: "'~하고 나면'처럼 한 번 있을 일이나 약속을 말할 때. 대화에서 가장 넓게 씀" },
      { f: "〜なら", re: /なら(?!な|ば|い|ず|ぶ|べ|ん)/, not: /さよなら|さようなら/, use: "상대가 꺼낸 말을 받아 '그런 거라면' 하고 권하거나 답할 때" },
      { f: "〜ば", re: /[けせてねべめれえげ]ば/, not: /なければ|たとえば|例えば/, use: "그 조건만 갖춰지면 된다고 조건을 앞세울 때" }] },
    { same: "~하기 위해, ~하도록", items: [
      { f: "〜ために", re: /ために/, use: "합격, 이직처럼 내 의지로 이루려는 목표를 말할 때" },
      { f: "〜ように", re: /ように/, not: /ようにな|のように|ようにし|ようにい|ように言|ように見/, use: "늦지 않도록, 들리도록처럼 그런 상태가 되기를 바랄 때" }] },
    { same: "~하게 되다, ~하기로 하다", items: [
      { f: "〜ことにする", re: /(?:こと|事)に(?:する|した|しま|して)/, cue: "내가 스스로 정함", use: "내가 스스로 마음먹고 정했을 때" },
      { f: "〜ことになる", re: /(?:こと|事)にな/, cue: "회사나 상황이 정함", use: "회사나 상황에 따라 그렇게 정해졌을 때" },
      { f: "〜ようになる", re: /ようにな/, cue: "습관이나 능력이 바뀜", use: "전에는 안 그랬는데 습관이나 능력이 바뀌었을 때" }] },
    { same: "~해 버리다", items: [
      { f: "〜てしまう", re: /[てで]しま/, cue: "직장에서도 쓰는 말투", use: "직장이나 정중한 자리에서도 쓸 수 있는 말투" },
      { f: "〜ちゃう", re: /(?:ちゃ|じゃ)(?:う|っ|い)/, not: /ちゃいけ|じゃいけ|じゃい[やけ]|おもちゃ|赤ちゃ|あかちゃ/, cue: "편한 말투 · 친구, 가족", use: "친구나 가족에게 편하게 말할 때" }] },
    { same: "~라서 (이유)", items: [
      { f: "〜ものだから", re: /もの?んで|もので|もん(?:だから|で)|ものだから/, cue: "사정을 들어 변명하듯", use: "그럴 만한 사정이 있었다고 변명할 때" },
      { f: "〜ので", re: /ので/, not: /もので/, cue: "부드럽게 이유 대기 · 직장, 윗사람", use: "직장이나 윗사람에게 이유를 부드럽게 말할 때" },
      { f: "〜から", re: /(?:だ|です|ます|ません|い|った|した|る)から/, not: /だからこそ/, use: "내 생각이나 이유를 또렷하게 말할 때. 부탁하거나 사과할 때는 조금 세게 들림" }] },
    { same: "~함에 따라", items: [
      { f: "〜につれて", re: /につれ/, cue: "한쪽이 변하면 조금씩 같이 변함", use: "시간이나 나이처럼 한쪽이 변하면 조금씩 같이 변할 때" },
      { f: "〜に伴って", re: /に(?:伴|ともな)/, cue: "큰 변화가 딸려 옴 · 딱딱한 말", use: "인구 감소나 이전 같은 큰 변화에 다른 일이 딸려 올 때. 글이나 업무에서 씀" },
      { f: "〜に従って", re: /に(?:従|したが)/, use: "변화에 맞춰서, 또는 규칙이나 지시를 따를 때" },
      { f: "〜に応じて", re: /に(?:応|おう)じ/, cue: "상황이나 수준에 맞춰 다르게", use: "나이, 예산, 상황에 맞춰 내용을 다르게 할 때" }] },
    { same: "~에 대해, ~에 관해", items: [
      { f: "〜にとって", re: /にとって/, cue: "그 사람 입장에서 보면", use: "'나에게는 소중하다'처럼 그 사람 입장에서 평가할 때" },
      { f: "〜に対して", re: /に(?:対|たい)し/, cue: "동작이나 태도가 향하는 상대", use: "손님에게 친절하다처럼 동작이나 태도가 향하는 상대를 말할 때. 둘을 견줄 때도 씀" },
      { f: "〜をめぐって", re: /を(?:めぐ|巡)/, cue: "여럿이 다투거나 논의하는 문제", use: "여러 사람이 다투거나 논의하는 문제를 말할 때" },
      { f: "〜に関して", re: /に(?:関|かん)し/, cue: "다루는 주제 · 딱딱한 말", use: "회의나 글에서 다루는 주제를 말할 때" },
      { f: "〜につきまして", re: /につきまして/, cue: "손님, 거래처에 정중하게", use: "손님이나 거래처에 정중하게 주제를 꺼낼 때" },
      { f: "〜について", re: /について/, use: "일상에서 다루는 주제를 말할 때 가장 흔하게 씀" }] },
    { same: "~을 바탕으로", items: [
      { f: "〜を踏まえて", re: /を(?:踏まえ|ふまえ)/, cue: "앞선 결과나 의견을 고려해서", use: "앞선 결과나 의견을 고려해서 다음 판단을 할 때" },
      { f: "〜をもとに", re: /を(?:もと|基|元)に/, cue: "재료로 삼아 만들기", use: "자료나 경험을 재료로 삼아 무언가를 만들 때" },
      { f: "〜に基づいて", re: /に(?:基|もと)づ/, cue: "규칙이나 자료를 근거로", use: "규칙, 법, 자료를 근거로 그대로 따를 때" },
      { f: "〜を前提に", re: /を前提に/, cue: "그것이 정해졌다고 치고", use: "그것이 이미 정해졌다고 치고 이야기할 때" }] },
    { same: "너무 ~해서 견딜 수 없다", items: [
      { f: "〜てたまらない", re: /[てで]たまら/, cue: "몸이나 마음이 참기 힘듦", use: "덥다, 보고 싶다처럼 몸이나 마음이 참기 힘들 때" },
      { f: "〜てならない", re: /[てで]なら(?:ない|な|ず)/, cue: "저절로 드는 마음 · 딱딱한 말", use: "걱정이나 아쉬움이 저절로 들 때. 글에서 쓰는 딱딱한 말" },
      { f: "〜てしょうがない", re: /[てで](?:しょうが|しかたが|仕方が)/, cue: "편한 말투", use: "친구에게 편하게 말할 때" }] },
    { same: "~하기 쉽다, ~한 기미", items: [
      { f: "〜がち", re: /がち/, cue: "자주 그렇게 되는 버릇이나 경향", use: "자주 그렇게 되는 경향을 말할 때. 좋지 않은 일에 많이 씀" },
      { f: "〜気味", re: /気味|ぎみ/, cue: "지금 조금 그런 기색", use: "감기 기운처럼 지금 조금 그런 기색이 있을 때" }] },
    { same: "점점 ~하다", items: [
      { f: "〜つつある", re: /つつあ/, cue: "변하는 중 · 뉴스, 글", use: "변화가 한창 진행 중일 때. 뉴스나 글에서 씀" },
      { f: "〜一方だ", re: /一方(?:だ|です)/, cue: "나쁜 쪽으로만 계속", use: "한쪽으로만 계속 변할 때. 나쁜 변화에 많이 씀" }] },
    { same: "~한 채", items: [
      { f: "〜っぱなし", re: /っぱなし/, cue: "그대로 내버려 둠 · 불만이나 반성", use: "해야 할 뒷일을 안 하고 내버려 두었을 때. 불만이나 반성이 담김" },
      { f: "〜まま", re: /まま(?!さん)/, not: /わがまま/, cue: "그 상태 그대로", use: "좋고 나쁨 없이 그 상태 그대로라고 할 때" }] },
    { same: "~인데도, ~하지만", items: [
      { f: "〜にもかかわらず", re: /にも(?:かかわ|関わ|拘)/, cue: "딱딱한 말 · 뉴스, 업무", use: "사실을 담담하게 말할 때. 뉴스나 업무에서 씀" },
      { f: "〜ものの", re: /ものの/, cue: "하기는 했지만 결과는 아쉬움", use: "하기는 했는데 뒤가 기대만큼 안 됐을 때" },
      { f: "〜とはいえ", re: /とはい?え|とは言え/, cue: "앞말을 인정하고 단서 달기", use: "앞말을 인정하면서 '그래도' 하고 단서를 달 때" },
      { f: "〜のに", re: /のに/, not: /ものに/, use: "뜻밖이거나 못마땅한 마음을 담아 편하게 말할 때" }] },
    { same: "~뿐 아니라", items: [
      { f: "〜にとどまらず", re: /にとどまら/, cue: "더 넓은 데까지 번짐 · 글", use: "영향이나 범위가 더 넓은 데까지 번질 때. 글에서 씀" },
      { f: "〜に限らず", re: /に(?:限|かぎ)らず/, cue: "그 대상만이 아니라 다른 데도", use: "젊은이만이 아니라 모두처럼, 대상이 더 넓다고 할 때" },
      { f: "〜ばかりか", re: /ばかりか/, cue: "놀라움을 담아 거기다가 또", use: "한술 더 뜬다는 놀라움을 담아 말할 때" },
      { f: "〜だけでなく", re: /だけ(?:で|じゃ)な/, use: "일상과 업무 어디서나 쓰는 가장 흔한 말" }] },
    { same: "말을 꺼내기 전에 덧붙이는 말", items: [
      { f: "恐れ入りますが", re: /(?:恐れ|おそれ)(?:入|い)りますが/, cue: "부탁이나 질문을 꺼내기 전에", use: "손님이나 거래처에 부탁이나 질문을 꺼내기 전에" },
      { f: "申し訳ございませんが", re: /(?:申し訳|もうしわけ)(?:ございません|ありません|ない)(?:が|けど|です)/, cue: "거절하거나 폐를 끼칠 때", use: "거절하거나 상대에게 폐를 끼칠 때" },
      { f: "せっかくですが", re: /せっかくです/, cue: "초대나 제안을 거절할 때", use: "상대의 초대나 제안을 고맙지만 거절할 때" },
      { f: "あいにく", re: /あいにく|生憎/, cue: "하필 사정이 안 맞을 때", use: "재고나 일정처럼 하필 사정이 안 맞을 때" },
      { f: "差し支えなければ", re: /(?:差し支え|さしつかえ)なけ/, cue: "말하기 곤란할 수도 있는 것을 물을 때", use: "상대가 말하기 곤란할 수도 있는 것을 조심스럽게 물을 때" }] },
  ],
};
const useNorm = (t) => (LANG === "en"
  ? " " + String(t || "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim() + " "
  : patNorm(t));
// notRaw: 대문자를 봐야 아는 것(I'm going to Seoul 은 계획의 going to 가 아님)
const useHit = (it, norm, raw = "") => it.re.test(norm) && !(it.not && it.not.test(norm)) && !(it.notRaw && it.notRaw.test(raw));
// 말하기 전 힌트 아래에 붙일 쓰임새. 문장에 cue 가 있는 표현이 없으면 null
function useCueEl(target) {
  const t = useNorm(target);
  for (const g of USE_GROUPS[LANG] || []) {
    const it = g.items.find((x) => useHit(x, t, target));
    if (it?.cue) return el("div", { class: "use-cue" }, el("b", {}, "쓰임새"), el("span", {}, it.cue));
  }
  return null;
}
// 모범 문장의 표현 대신 같은 묶음의 다른 표현으로 말했나: { same, a: 이 문장, b: 내 말 } 또는 null
function useTwin(target, said) {
  if (!said) return null;
  const t = useNorm(target), h = useNorm(said);
  for (const g of USE_GROUPS[LANG] || []) {
    const a = g.items.find((x) => useHit(x, t, target));
    if (!a || useHit(a, h)) continue;
    const b = g.items.find((x) => x !== a && useHit(x, h) && !useHit(x, t));
    if (b) return { same: g.same, a, b };
  }
  return null;
}
// 영어: 모범에 없는 a / an / the 를 넣어 말했을 때(have a lunch). 색칠 화면은 모범의 낱말만 보여 줘서 군더더기가 안 보였음
function extraArticle(target, said) {
  if (LANG !== "en" || !said) return "";
  const t = useNorm(target), h = useNorm(said);
  for (const m of h.matchAll(/ (a|an|the) (?=([a-z']+) )/g)) {
    const w = m[2];
    if (!t.includes(` ${w} `) || new RegExp(` (?:a|an|the|my|your|his|her|our|their|this|that) ${w} `).test(t)) continue;
    // 모범에서도 바로 앞 낱말이 같을 때만(자리가 다른 낱말끼리 잘못 견주지 않게)
    const before = (h.slice(0, m.index).match(/([a-z0-9']+)$/) || [])[1];
    if (!before || !t.includes(` ${before} ${w} `)) continue;
    const meal = /^(?:breakfast|lunch|dinner|brunch|supper)$/.test(w);
    return `「${m[1]} ${w}」로 들렸어요. 여기서는 ${m[1]} 없이 「${before} ${w}」라고 해요.` + (meal ? " 식사 이름 앞에는 보통 a를 붙이지 않아요." : "");
  }
  return "";
}
// 결과 화면에 붙이는 풀이(비슷한 표현 견주기 + 관사). 적을 것이 없으면 null
function useNoteEl(target, said) {
  const tw = useTwin(target, said), art = extraArticle(target, said);
  if (!tw && !art) return null;
  const row = (tag, x, cls) => el("div", { class: "use-row " + cls }, el("div", { class: "use-row-h" }, el("span", {}, tag), el("b", { lang: LANG }, x.f)), el("div", {}, x.use));
  return el("div", { class: "use-note" },
    tw ? [el("div", { class: "use-h" }, `「${tw.same}」, 언제 쓸까요`), row("이 문장", tw.a, "is-a"), row("내 말", tw.b, "is-b")] : null,
    art ? el("div", { class: "use-art" }, art) : null);
}
// 통과했어도 읽어 볼 것이 있나(빨간 글자나 풀이가 있음). 있으면 저절로 넘어가지 않음.
// 사용자 요청(12/22): 「오답이 나왔을 때 읽어볼 수 있게 바로 넘어가지 않도록」. 예전에는 한두 낱말이 달라도 통과로 치고 2.5초 뒤 넘어갔음
const passHold = (target, said, reading = "") => !!said && (pronDiff(target, said, reading).missed.length > 0 || !!useTwin(target, said) || !!extraArticle(target, said));
// 맞혔을 때(178, 사용자 요청): 원어민 소리를 한 번 들려주고, 소리가 끝난 뒤에 저절로 다음으로. hold 면 소리만 들려주고 기다림.
// set 은 타이머를 담아 둘 곳(CR_LES_TIMER · VS_AUTO_TIMER): 화면을 건드리면 부르는 쪽이 그 타이머를 지워 멈춤
function nativeThenNext(text, { minMs = 1200, set = (t) => { CR_LES_TIMER = t; }, alive = () => true, next = null, hold = false } = {}) {
  const t0 = Date.now();
  let endAt = 0;
  setTimeout(() => { if (alive() && !speakingBtn?.isConnected && !rec) speak(text, { onEnd: () => { endAt = Date.now(); } }); }, 350);
  if (hold || !next) return;
  const wait = (ms) => set(qfLater(() => {
    if (!alive()) return;
    const now = Date.now();
    // 소리가 끝나고 0.5초 뒤. 소리가 끝났다는 신호가 안 오면 12초에 넘어감
    if (now - t0 >= minMs && ((endAt && now - endAt >= 500) || now - t0 >= 12000)) { set(null); next(); return; }
    wait(150);
  }, ms));
  wait(Math.min(minMs, 600));
}

// 다른 문형으로 말해서 틀렸을 때 둘을 견주는 한 줄. own = 그 문장의 문형을 이미 알 때 { pattern, pattern_ko }
function patMixNote(target, said, own = null, all = false) {
  if (!said || !S?.course?.plan || useTwin(target, said)) return ""; // 쓰임새 풀이(useNoteEl)가 나오는 짝은 거기서 견줌
  const day = CR?.day || 0;
  const plans = S.course.plan.filter((p) => p && !p.test && p.pattern && p.pattern_ko && (all ? !!S.course.done?.[p.n] : p.n <= day && p.n >= day - 12));
  const A = own?.pattern_ko ? patOf(target, [own], true) : patOf(target, plans);
  if (!A) return "";
  const t = patNorm(target), h = patNorm(said);
  if (A.stem && h.includes(A.stem)) return "";
  let B = null;
  for (const p of plans) {
    const forms = String(p.pattern).split("/").map((x) => x.trim()).filter(Boolean);
    const kos = String(p.pattern_ko).split("/").map(patGloss).filter(Boolean);
    forms.forEach((f, i) => {
      for (const st of patStems(f)) {
        if (!h.includes(st) || t.includes(st) || f === A.form) continue;
        if (!B || st.length > B.stem.length) B = { form: f, ko: kos.length === forms.length ? kos[i] : kos.join(" / "), stem: st };
      }
    });
  }
  return B ? `문형이 달라요. 이 문장은 ${A.form}(${A.ko}), 방금 말한 것은 ${B.form}(${B.ko})예요.` : "";
}

// 문형 장부(157): 문형 문장을 맞혔는지 틀렸는지 서버에 적어 둠. 틀린 문형은 두 번 이어 맞힐 때까지 다음 수업 마무리에 먼저 나옴.
// 사용자 지적(12/12): 「그날은 그 문형만 하고 다음 날은 다른 문형, 일주일 뒤 복습하면 다 틀리고 또 새 문형」. 예전 서버면 조용히 실패(false)
function patLog(items) {
  // ja(160): 어느 문장이었는지. 틀린/애매한 문장이 다음 날부터 그 문형의 문장 가운데 먼저 나오게
  const list = (items || []).filter((x) => x && x.d > 0).map((x) => ({
    d: x.d,
    ok: !!x.ok,
    ...(x.grade ? { grade: x.grade } : {}),
    ...(x.recheck ? { recheck: true } : {}),
    ja: String(x.ja || "").slice(0, 200),
  }));
  if (!list.length || !S?.course) return Promise.resolve(false);
  return api("/api/course/patlog", { method: "POST", body: JSON.stringify({ items: list }) }).then((r) => !!r.ok).catch(() => false);
}
// 수업 복습에 나온 약점 노트의 결과를 적음(158): good 두 번 맞히면 졸업, hard는 유지, again은 초기화, 세 번 내리 못 맞히면 수업 복습에서 빠짐(노트에는 남음).
// 예전에는 여기서 맞혀도 기록이 안 남아 같은 말이 끝없이 돌았음. 예전 서버는 모르는 action 이라 아무 일도 안 함
function weakRvLog(id, ok, grade = "", recheck = false) {
  const body = { id, action: "review", ok: !!ok };
  if (grade) body.grade = grade;
  if (recheck) body.recheck = true;
  api("/api/weak/update", { method: "POST", body: JSON.stringify(body) }).then((r) => { if (r?.weak) S.weak = r.weak; }).catch(() => {});
}
// ---------- 문형 빈칸(180, 영어만) ----------
// 사용자 요청(12/24): 「한국어로 상황을 주고, 어떤 문형을 빈칸에 넣어야 문장이 성립하는지 반복 문제로. want / need to / have to 차이를 모르겠다」
// 문제는 public/en-blanks.js 의 고정 문제(모델 호출 없음). 코스 화면에서 묶음을 풀고, 틀린 문제만 복습함에 들어가 1 · 3 · 7일 간격으로 다시 나옴.
// 기록은 이 기기(localStorage bqLog_en)에만 남음. 묶음은 그 문형을 수업에서 배운 뒤에 열림(need). 다른 문형도 말이 통하는 문제(near)는 틀린 것으로 세지 않음
let BQ = null; // 풀고 있는 판. where: course | weak
const BQ_N = 8;               // 한 판 문제 수
const BQ_GAPS = [1, 3, 7];    // 복습함 간격(일). 세 번 맞히면 복습함에서 나감
const bqSets = () => (LANG === "en" ? window.EN_BLANKS || [] : []);
const bqToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const bqPlus = (n) => new Date(Date.now() + 9 * 3600e3 + n * 864e5).toISOString().slice(0, 10);
function bqLoad() { try { return JSON.parse(localStorage.getItem("bqLog_en") || "{}") || {}; } catch { return {}; } }
function bqSave(log) { try { localStorage.setItem("bqLog_en", JSON.stringify(log)); } catch {} }
function bqFind(id) {
  const [sid, i] = String(id).split(":");
  const set = bqSets().find((x) => x.id === sid), q = set?.qs[Number(i)];
  return q ? { id, set, q } : null;
}
// 그 문형을 배운 수업(끝낸 것만). 없으면 0
const bqLesson = (key) => (S?.course?.plan || []).find((p) => p && !p.test && String(p.pattern || "").includes(key) && S.course.done?.[p.n])?.n || 0;
// 입문반은 배운 묶음만 엶. 입문반을 지난 반에서는 이미 배운 문형이라 모두 엶
const bqOpen = (set) => set.open || (S?.course && S.course.key !== "intro") || (set.need || []).every((k) => bqLesson(k));
// 복습함에 남은 문제: { due: 오늘 풀 것, later: 다음에 나올 것 }
function bqReview() {
  const today = bqToday(), due = [], later = [];
  if (!bqSets().length) return { due, later };
  for (const [id, r] of Object.entries(bqLoad())) if (r.due && bqFind(id)) (r.due <= today ? due : later).push(id);
  return { due, later };
}
// 푼 결과 적기. ok = 틀리지 않았나(말이 통하는 답도 포함), right = 딱 맞게 골랐나(아니면 다음 판에 먼저 나옴)
function bqMark(id, ok, right) {
  const log = bqLoad(), r = (log[id] ||= { n: 0 }), today = bqToday();
  r.n = (r.n || 0) + 1; r.at = today; r.ok = right;
  if (!ok) { r.box = 0; r.due = bqPlus(BQ_GAPS[0]); r.miss = (r.miss || 0) + 1; }
  else if (r.due && r.due <= today) {
    r.box = (r.box || 0) + 1;
    if (r.box >= BQ_GAPS.length) { delete r.due; delete r.box; } else r.due = bqPlus(BQ_GAPS[r.box]);
  }
  bqSave(log);
}
const bqShuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const bqFull = (q) => { const o = q.o?.[q.a] || q.set.pats[q.a].f; return q.e.replace("___", o); };
function bqRender() {
  const root = $(BQ?.where === "weak" || currentView === "weak" ? "#view-weak" : "#view-course");
  if (currentView === "weak") renderWeak(); else renderCourse();
  root.scrollTop = 0;
}
function bqClose() {
  stopSpeak();
  const weak = BQ?.where === "weak";
  BQ = null;
  if (weak) { VS = { phase: "hub" }; renderWeak(); } else renderCourse();
}
// 코스: 묶음 고르기 → 견줘 보기 → 문제
function bqOpenList(setId = "") { stopSpeak(); BQ = { where: "course", page: setId ? "sheet" : "list", set: setId, one: !!setId }; bqRender(); }
function bqStart(ids, set = "") {
  stopSpeak();
  BQ = { ...BQ, page: "quiz", set, order: ids, at: 0, first: {}, again: {}, pick: null, hint: false, logged: false };
  bqWarm();
  bqRender();
}
// 한 판: 틀렸던 문제 → 안 풀어 본 문제 → 오래된 문제 차례로 고르고, 나오는 차례는 섞음
function bqStartSet(set) {
  const log = bqLoad();
  const rank = (id) => { const r = log[id]; return !r ? 1 : r.ok === false ? 0 : 2; };
  const ids = bqShuffle(set.qs.map((_, i) => `${set.id}:${i}`)).sort((a, b) => rank(a) - rank(b) || String(log[a]?.at || "").localeCompare(String(log[b]?.at || "")));
  bqStart(bqShuffle(ids.slice(0, BQ_N)), set.id);
}
function bqStartReview() {
  const { due } = bqReview();
  if (!due.length) return;
  VS = { phase: "bq" };
  BQ = { where: "weak" };
  bqStart(bqShuffle(due).slice(0, 12));
}
const bqWarm = () => warmTts(BQ.order.slice(BQ.at, BQ.at + 2).map((id) => { const x = bqFind(id); return bqFull({ ...x.q, set: x.set }); }));
// 코스 첫 화면의 들어가는 곳
function bqEntry() {
  if (!bqSets().length) return null;
  return el("button", { type: "button", class: "secondary bq-entry", onclick: () => bqOpenList() }, "🧩 문형 빈칸 문제 · 상황에 맞는 문형 고르기");
}
// 수업을 마친 화면: 그날 문형이 들어 있는 묶음
function bqDayEntry(pattern) {
  const p = String(pattern || "");
  const set = p && bqSets().find((x) => bqOpen(x) && x.pats.some((y) => p.includes(y.less)));
  if (!set) return null;
  return el("button", { type: "button", class: "secondary bq-entry", onclick: () => { CR = null; saveCR(); bqOpenList(set.id); } }, `🧩 오늘 문형 빈칸 문제 · ${set.title}`);
}
// 복습함: 틀린 문제만
function bqReviewRow() {
  const { due, later } = bqReview();
  if (due.length) return el("button", { type: "button", class: "secondary bq-entry", onclick: bqStartReview }, `🧩 틀린 문형 빈칸 ${due.length}문제 다시 풀기 ▶`);
  return later.length ? el("div", { class: "note bq-later" }, `🧩 틀린 문형 빈칸 ${later.length}문제는 복습할 날에 여기에 나와요.`) : null;
}
const bqTag = (set, i, text = "") => el("span", { class: "ct-tag " + CT_COLORS[i % CT_COLORS.length], lang: "en" }, text || set.pats[i].f);
function renderBq(root) {
  if (BQ.page === "list") return bqList(root);
  if (BQ.page === "sheet") return bqSheet(root);
  if (BQ.page === "done") return bqDone(root);
  return bqQuiz(root);
}
function bqList(root) {
  const log = bqLoad();
  const open = bqSets().filter(bqOpen), locked = bqSets().filter((x) => !bqOpen(x));
  put(root, backBar("문형 빈칸 문제", bqClose),
    el("div", { class: "note bq-lead" }, "상황을 읽고 빈칸에 맞는 문형을 골라요. 틀린 문제는 복습함에서 다시 나와요."),
    el("div", { class: "pl-list" }, open.map((x) => {
      const ok = x.qs.filter((_, i) => log[`${x.id}:${i}`]?.ok).length;
      return el("button", { type: "button", class: "pl-row", onclick: () => { BQ.page = "sheet"; BQ.set = x.id; bqRender(); } },
        el("span", { class: "rm-no" }, ok === x.qs.length ? "✓" : "🧩"),
        el("div", { class: "rm-body" }, el("b", { lang: "en" }, x.title), el("span", {}, x.sub)),
        el("span", { class: "pl-act" }, `${ok}/${x.qs.length}`));
    })),
    locked.length ? [el("div", { class: "h" }, "수업에서 배우면 열려요"),
      el("div", { class: "pl-list" }, locked.map((x) => el("div", { class: "pl-row bq-lock" }, el("span", { class: "rm-no" }, "🔒"),
        el("div", { class: "rm-body" }, el("b", { lang: "en" }, x.title), el("span", {}, x.sub)))))] : null);
}
function bqSheet(root) {
  const set = bqSets().find((x) => x.id === BQ.set);
  const n = Math.min(BQ_N, set.qs.length);
  const start = () => el("button", { type: "button", class: "primary", style: "width:100%;margin-bottom:10px", onclick: () => bqStartSet(set) }, `문제 풀기 ▶ (${n}문제)`);
  put(root, backBar(set.title, bqBack),
    el("div", { class: "card ct-axis" }, el("b", {}, "이렇게 골라요"), el("div", {}, set.axis)),
    start(),
    set.pats.map((p, i) => {
      const k = set.qs.findIndex((q) => q.a === i), q = set.qs[k];
      return el("div", { class: "card ct-pat " + CT_COLORS[i % CT_COLORS.length] },
        el("div", { class: "ct-pat-top" }, el("b", { lang: "en" }, p.f), el("span", {}, p.ko)),
        el("div", { class: "ct-core" }, p.core),
        q ? el("div", { class: "ct-ex" }, ctSay(bqFull({ ...q, set })), el("div", { class: "note" }, q.k)) : null);
    }));
}
function bqBack() {
  stopSpeak();
  if (BQ.page === "sheet" && !BQ.one) { BQ.page = "list"; return bqRender(); }
  if (BQ.where === "course" && BQ.page !== "list" && BQ.page !== "sheet") { BQ.page = "sheet"; return bqRender(); }
  bqClose();
}
function bqNext() {
  stopSpeak();
  BQ.at++; BQ.pick = null; BQ.hint = false;
  if (BQ.at >= BQ.order.length) BQ.page = "done"; else bqWarm();
  bqRender();
}
function bqQuiz(root) {
  const id = BQ.order[BQ.at], { set, q } = bqFind(id);
  const opt = (i) => q.o?.[i] || set.pats[i].f;
  const [pre, post] = q.e.split("___");
  const picked = BQ.pick != null, near = picked && (q.near || []).includes(BQ.pick), ok = picked && BQ.pick === q.a;
  const top = [backBar(`${BQ.where === "weak" ? "틀린 문형 빈칸" : "문형 빈칸 문제"} · ${BQ.at + 1} / ${BQ.order.length}`, bqBack),
    el("div", { class: "card ct-sit" }, el("div", { class: "id-sub" }, "상황"), el("div", { class: "ct-sit-t" }, q.s)),
    el("div", { class: "card bq-sent", lang: "en" }, pre, el("span", { class: "bq-gap" + (picked ? " on" : "") }, picked ? opt(q.a) : " "), post,
      picked || BQ.hint ? el("div", { class: "note bq-ko", lang: "ko" }, q.k) : null)];
  if (!picked) {
    return put(root, ...top,
      el("div", { class: "ct-choices" }, set.pats.map((p, i) => el("button", { type: "button", class: "ct-choice " + CT_COLORS[i % CT_COLORS.length], onclick: () => {
        BQ.pick = i;
        const right = i === q.a, pass = right || (q.near || []).includes(i);
        if (!(id in BQ.first)) { BQ.first[id] = right ? "ok" : pass ? "near" : "bad"; bqMark(id, pass, right); }
        // 딱 맞게 고르지 못한 문제는 이 판 끝에 한 번 더
        if (!right && !BQ.again[id]) { BQ.again[id] = true; BQ.order.push(id); }
        if (right) passFx({ vol: 0.08 });
        bqRender();
        speak(bqFull({ ...q, set }));
      } }, el("b", { lang: "en" }, opt(i)), el("span", {}, p.ko)))),
      BQ.hint ? null : el("button", { type: "button", class: "spkc-foot-link", onclick: () => { BQ.hint = true; bqRender(); } }, "한국어 문장 보기"));
  }
  const mine = set.pats[BQ.pick], ans = set.pats[q.a];
  put(root, ...top,
    el("div", { class: "card ct-fb " + (ok ? "good" : near ? "near" : "bad") },
      el("div", { class: "ct-fb-v" }, ok ? "⭕ 맞아요" : near ? "🔺 그렇게 말해도 통해요. 여기에는 이 문형이 더 잘 맞아요" : "❌ 여기에는 다른 문형이 들어가요"),
      el("div", { class: "ct-fb-ans" }, bqTag(set, q.a, opt(q.a)), el("span", {}, ans.ko)),
      el("div", { class: "ct-line" }, el("i", {}, "까닭"), el("span", {}, q.w)),
      ok ? null : el("div", { class: "ct-line" }, el("i", {}, "고른 것"), el("span", {}, bqTag(set, BQ.pick, opt(BQ.pick)), ` ${mine.ko} · ${mine.core}`)),
      ctSay(bqFull({ ...q, set }), "big")),
    el("button", { type: "button", class: "primary", style: "width:100%", onclick: bqNext }, BQ.at + 1 >= BQ.order.length ? "결과 보기 ▶" : "다음 ▶"));
}
function bqDone(root) {
  const firsts = Object.entries(BQ.first);
  const right = firsts.filter(([, v]) => v === "ok").length, near = firsts.filter(([, v]) => v === "near").length;
  const bad = firsts.filter(([, v]) => v === "bad").map(([id]) => bqFind(id));
  // 틀린 문형은 문형 장부에도 적어 수업 마무리와 복습함에 먼저 나오게 함. 고르기로 맞힌 것은 말할 줄 안다는 뜻이 아니라서 맞힌 기록은 보내지 않음
  if (!BQ.logged) {
    BQ.logged = true;
    if (BQ.where === "course") patLog([...new Set(bad.map((x) => bqLesson(x.set.pats[x.q.a].less)).filter(Boolean))].map((d) => ({ d, ok: false, ja: "" })));
  }
  const set = bqSets().find((x) => x.id === BQ.set);
  const left = bqReview().due.length;
  put(root, backBar("결과", BQ.where === "weak" ? bqClose : bqBack),
    el("div", { class: "card", style: "text-align:center" }, el("div", { class: "big" }, `${firsts.length}문제 중 ${right}개를 바로 맞혔어요`),
      near ? el("div", { class: "note" }, `말은 통하지만 덜 맞는 답 ${near}개는 틀린 것으로 세지 않았어요.`) : null,
      bad.length ? el("div", { class: "note" }, `틀린 ${bad.length}문제는 내일 복습함에 나와요.`) : null),
    bad.length ? el("div", { class: "card ct-same" }, el("b", {}, "틀린 문제"),
      bad.map((x) => el("div", { class: "ct-same-row" }, bqTag(x.set, x.q.a, x.q.o?.[x.q.a]), ctSay(bqFull({ ...x.q, set: x.set })), el("div", { class: "note" }, x.q.k), el("div", { class: "ct-gist" }, x.q.w)))) : null,
    BQ.where === "weak"
      ? [left ? el("button", { type: "button", class: "primary", style: "width:100%", onclick: bqStartReview }, `이어서 풀기 ▶ (${left}문제)`) : null,
        el("button", { type: "button", class: "secondary", style: "width:100%;margin-top:8px", onclick: bqClose }, "복습함으로")]
      : [el("button", { type: "button", class: "primary", style: "width:100%", onclick: () => bqStartSet(set) }, "한 판 더 풀기 ▶"),
        el("button", { type: "button", class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { stopSpeak(); BQ = { where: "course", page: "list" }; bqRender(); } }, "다른 문형 고르기")]);
}

// ---------- 문형 구분하기(163) ----------
// 사용자 지적(12/13): 1주차 문형 넷이 한국어 뜻으로는 거의 같아 보여서 「어떤 때 이 문형을 쓰는지」 모르겠다.
// 한 주의 문형을 ① 한눈에 보기(가르는 물음 · 문형별 핵심과 쓰는 때 · 같은 이야기를 문형만 바꿔 말하기) ② 골라 보기(상황 → 어느 문형? → 왜 → 그 문장 말하기)로 견줌.
// 자료는 서버 /api/course/contrast 가 주마다 한 번 지어 둠. 골라 보기 첫 답은 문형 장부(patLog)에 적음. 일본어만
const ctWeekOf = (co, n) => n - ((n - 1) % co.perWeek);
function ctLessons(co, n) {
  const from = ctWeekOf(co, n);
  return co.plan.slice(from - 1, from - 1 + co.perWeek).filter((p) => p && !p.test && p.pattern);
}
// 그 주를 견줄 만한가: 문형이 둘 이상이고, 둘 이상 끝냈거나 그 주의 시험 차례가 됨
function ctReady(co, n) {
  const ls = ctLessons(co, n);
  return LANG === "ja" && ls.length >= 2 && ls.filter((p) => co.done?.[p.n]).length >= 2;
}
// 회차별 문형 목록: 주간 시험 줄 바로 위
function contrastRow(co, testN) {
  if (!ctReady(co, testN)) return null;
  const wk = Math.ceil(testN / co.perWeek);
  return el("button", { type: "button", class: "pl-row ct-entry", onclick: () => openContrast(testN) },
    el("span", { class: "rm-no" }, "🔍"),
    el("div", { class: "rm-body" }, el("b", {}, `${wk}주차 문형 구분하기`), el("span", {}, "비슷한 문형을 나란히 보고, 상황에 맞는 것을 골라 말해 봐요")),
    el("span", { class: "pl-act" }, "열기"));
}
// 코스 첫 화면: 가장 최근에 끝낸 수업의 주
function contrastEntry(co) {
  const last = co.plan.filter((p) => !p.test && co.done?.[p.n]).pop();
  if (!last || !ctReady(co, last.n)) return null;
  const wk = Math.ceil(last.n / co.perWeek);
  return el("button", { class: "secondary", style: "width:100%;margin-bottom:10px", onclick: () => openContrast(last.n) }, `🔍 ${wk}주차 문형 구분하기 · 언제 무엇을 쓰나`);
}
async function openContrast(n, force = false) {
  stopSpeak();
  CT = { n, wk: Math.ceil(n / S.course.perWeek), loading: true, page: "sheet" };
  renderCourse();
  $("#view-course").scrollTop = 0;
  try {
    const r = await api("/api/course/contrast", { method: "POST", body: JSON.stringify({ n, force }) });
    if (!CT || CT.n !== n) return;
    CT.data = r.contrast; CT.loading = false;
  } catch (e) {
    if (!CT || CT.n !== n) return;
    CT.loading = false; CT.err = /404|not found|Unknown|찾을 수 없/i.test(e.message) ? "서버가 아직 이 기능을 몰라요(서버 배포가 필요해요)." : e.message;
  }
  if (currentView === "course") renderCourse();
}
function closeContrast() {
  stopSpeak();
  if (rec) { try { rec.abort(); } catch {} }
  CT = null;
  renderCourse();
}
const CT_COLORS = ["ct-c0", "ct-c1", "ct-c2", "ct-c3", "ct-c4"];
function ctTag(D, i) {
  const p = D.pats[i];
  return el("span", { class: "ct-tag " + CT_COLORS[i % CT_COLORS.length], lang: "ja" }, p ? p.pattern : "?");
}
function ctSay(ja, cls = "") {
  const b = el("button", { type: "button", class: "mini" }, "🔊");
  b.onclick = (e) => { e.stopPropagation(); speak(ja, { btn: b }); };
  return el("div", { class: "ct-ja " + cls, lang: "ja" }, ja, " ", b);
}
function ctStartQuiz(only = null) {
  const D = CT.data;
  const idx = only || D.quiz.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  CT.page = "quiz";
  CT.q = { order: idx, at: 0, first: {}, retried: {}, pick: null, speak: false, logged: false };
  renderCourse();
  $("#view-course").scrollTop = 0;
}
function renderContrast(root) {
  const head = backBar(`${CT.wk}주차 문형 구분하기`, closeContrast);
  if (CT.loading) return put(root, head, el("div", { class: "card" }, thinkingEl("문형을 나란히 견줄 자료를 만드는 중 (주마다 처음 한 번 · 30초쯤)")));
  if (CT.err || !CT.data) return put(root, head, el("div", { class: "card" }, el("div", { class: "err-msg", style: "margin-left:0" }, CT.err || "자료를 못 불러왔어요"),
    el("button", { class: "primary", onclick: () => openContrast(CT.n) }, "다시 불러오기")));
  const D = CT.data;
  if (CT.page === "quiz") return renderContrastQuiz(root, head, D);
  if (CT.page === "done") return renderContrastDone(root, head, D);
  const tabs = el("div", { class: "ct-tabs" },
    el("button", { type: "button", class: "on" }, "① 한눈에 보기"),
    el("button", { type: "button", onclick: () => ctStartQuiz() }, `② 골라 보기 ${D.quiz.length}문제`));
  put(root, head, tabs,
    D.axis_ko ? el("div", { class: "card ct-axis" }, el("b", {}, "이렇게 물어보면 갈려요"), el("div", {}, D.axis_ko)) : null,
    D.pats.map((p, i) => el("div", { class: "card ct-pat " + CT_COLORS[i % CT_COLORS.length] },
      el("div", { class: "ct-pat-top" }, el("b", { lang: "ja" }, p.pattern), el("span", {}, p.pattern_ko)),
      p.core_ko ? el("div", { class: "ct-core" }, p.core_ko) : null,
      p.when_ko ? el("div", { class: "ct-line" }, el("i", {}, "쓰는 때"), p.when_ko) : null,
      p.vs_ko ? el("div", { class: "ct-line" }, el("i", {}, "헷갈리면"), p.vs_ko) : null,
      p.ex_ja ? el("div", { class: "ct-ex" }, ctSay(p.ex_ja), el("div", { class: "note" }, p.ex_ko)) : null)),
    D.same?.length ? el("div", { class: "card ct-same" },
      el("b", {}, `같은 이야기, 문형만 바꾸면${D.same_topic_ko ? ` · ${D.same_topic_ko}` : ""}`),
      el("div", { class: "note" }, "낱말은 거의 같은데, 문형에 따라 결국 하는지와 그 까닭이 달라져요."),
      D.same.map((x) => el("div", { class: "ct-same-row" }, ctTag(D, x.i), ctSay(x.ja), el("div", { class: "note" }, x.ko), x.gist_ko ? el("div", { class: "ct-gist" }, "→ " + x.gist_ko) : null))) : null,
    el("button", { class: "primary", style: "width:100%", onclick: () => ctStartQuiz() }, `골라 보기 시작 ▶ (${D.quiz.length}문제)`));
}
function renderContrastQuiz(root, head, D) {
  const Q = CT.q;
  if (Q.at >= Q.order.length) { CT.page = "done"; return renderContrastDone(root, head, D); }
  const qi = Q.order[Q.at], q = D.quiz[qi];
  const next = () => { stopSpeak(); if (rec) { try { rec.abort(); } catch {} } Q.at++; Q.pick = null; Q.speak = false; renderCourse(); $("#view-course").scrollTop = 0; };
  const top = [head,
    el("div", { class: "ct-tabs" },
      el("button", { type: "button", onclick: () => { stopSpeak(); CT.page = "sheet"; renderCourse(); } }, "① 한눈에 보기"),
      el("button", { type: "button", class: "on" }, `② 골라 보기 ${Q.at + 1} / ${Q.order.length}`)),
    el("div", { class: "card ct-sit" }, el("div", { class: "id-sub" }, "상황"), el("div", { class: "ct-sit-t" }, q.sit_ko))];
  if (Q.pick == null) {
    return put(root, ...top,
      el("div", { class: "note", style: "margin:2px 2px 8px" }, "이 상황에서 하는 말은 어느 문형일까요?"),
      el("div", { class: "ct-choices" }, D.pats.map((p, i) => el("button", { type: "button", class: "ct-choice " + CT_COLORS[i % CT_COLORS.length], onclick: () => {
        Q.pick = i;
        const ok = i === q.ans;
        if (!(qi in Q.first)) Q.first[qi] = ok;
        // 틀린 문제는 끝에 한 번 더(같은 문제를 두 번까지만)
        if (!ok && !Q.retried[qi]) { Q.retried[qi] = true; Q.order.push(qi); }
        if (ok) passFx({ vol: 0.08 });
        renderCourse();
        speak(q.ja);
      } }, el("b", { lang: "ja" }, p.pattern), el("span", {}, p.pattern_ko)))));
  }
  const ok = Q.pick === q.ans;
  const P = D.pats[q.ans], W = D.pats[Q.pick];
  const fb = el("div", { class: "card ct-fb " + (ok ? "good" : "bad") },
    el("div", { class: "ct-fb-v" }, ok ? "⭕ 맞아요" : "❌ 이 상황은 다른 문형이에요"),
    el("div", { class: "ct-fb-ans" }, ctTag(D, q.ans), el("span", {}, P.core_ko || P.pattern_ko)),
    q.why_ko ? el("div", { class: "ct-line" }, el("i", {}, "까닭"), q.why_ko) : null,
    !ok ? el("div", { class: "ct-line" }, el("i", {}, "고른 것"), Q.pick === q.trap && q.trap_ko ? q.trap_ko : `${W.pattern} 는 「${W.core_ko || W.pattern_ko}」는 말이에요.`) : null,
    ok && q.trap >= 0 && q.trap_ko ? el("div", { class: "ct-line" }, el("i", {}, "헷갈리면"), q.trap_ko) : null,
    ctSay(q.ja, "big"), el("div", { class: "note" }, q.ko));
  if (!Q.speak) {
    return put(root, ...top, fb,
      el("div", { class: "row-btns" },
        el("button", { class: "primary", style: "margin-top:0", onclick: () => { Q.speak = true; renderCourse(); } }, "🎤 이 문장 말해 보기"),
        el("button", { class: "secondary", onclick: next }, Q.at + 1 >= Q.order.length ? "결과 보기 ▶" : "다음 ▶")));
  }
  // 말해 보기: 문형이 들어가면 통과(낱말이 조금 달라도). 보고 시작해서 마이크를 켜면 가려짐
  const plan = { pattern: P.pattern, pattern_ko: P.pattern_ko || "-" };
  const stem = (patOf(q.ja, [plan]) || {}).stem || "";
  const passOf = (t) => judgeSpeech(q.ja, t, q.reading || "", 70).ok || (!!stem && patNorm(t).includes(stem) && [...patNorm(t)].length >= [...patNorm(q.ja)].length * 0.6);
  const host = el("div");
  const card = () => speakDrillCard({
    target: q.ja, reading: q.reading || "", ko: q.ko, stageLabel: `상황에 맞게 · ${P.pattern}`,
    maskMode: "open", coverOnSpeak: true, limit: 0, cleanStage: true, autoMic: true, quietStop: 2600,
    onSkip: next,
    passCheck: passOf,
    onDone: (said) => {
      if (passOf(said)) { passFx({ vol: 0.08 }); put(host, el("div", { class: "note good" }, "⭕ 문형을 맞게 썼어요"), el("div", { class: "spk-stage", lang: LANG }, q.ja)); nativeThenNext(q.ja, { minMs: 900, alive: () => host.isConnected, next }); return; }
      speak(q.ja);
      const mix = patMixNote(q.ja, said, plan, true);
      put(host, speakResultCard({
        ok: false, label: mix || "이 문형을 넣어 다시 말해 봐요", target: q.ja, keepBadge: true,
        main: said ? pronDiff(q.ja, said, q.reading || "").node : el("div", { class: "spk-stage", lang: "ja" }, q.ja),
        heard: said ? "내 말: " + said : "",
        said, reading: q.reading || "",
        onRetry: () => put(host, card()),
        onNext: next,
        misLink: said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { passFx({ vol: 0.08 }); next(); } }, "맞게 말했는데 잘못 들었어요") : null,
        nextTitle: "다음",
      }));
    },
  });
  put(host, card());
  put(root, ...top, fb, host);
}
function renderContrastDone(root, head, D) {
  const Q = CT.q;
  const firsts = Object.entries(Q.first);
  const right = firsts.filter(([, ok]) => ok).length;
  // 첫 답만 문형 장부에 적음(한 번만)
  if (!Q.logged) {
    Q.logged = true;
    patLog(firsts.map(([qi, ok]) => { const q = D.quiz[qi]; return { d: D.pats[q.ans]?.d || 0, ok, ja: q.ja }; }));
  }
  const per = D.pats.map((p, i) => {
    const mine = firsts.filter(([qi]) => D.quiz[qi].ans === i);
    return { p, i, n: mine.length, ok: mine.filter(([, ok]) => ok).length };
  });
  const wrongQs = firsts.filter(([, ok]) => !ok).map(([qi]) => Number(qi));
  put(root, head,
    el("div", { class: "card", style: "text-align:center" }, el("div", { class: "big" }, `${firsts.length}문제 중 ${right}개를 바로 골랐어요`),
      el("div", { class: "note" }, wrongQs.length ? "헷갈린 문형은 다음 수업 마무리에 다시 나와요." : "네 문형을 상황으로 가를 수 있어요 👏")),
    el("div", { class: "card ct-per" }, per.map((x) => el("div", { class: "ct-per-row" }, ctTag(D, x.i), el("span", {}, x.p.core_ko || x.p.pattern_ko), el("b", { class: x.n && x.ok < x.n ? "bad" : "good" }, `${x.ok}/${x.n}`)))),
    wrongQs.length ? el("button", { class: "primary", style: "width:100%", onclick: () => ctStartQuiz(wrongQs) }, `헷갈린 ${wrongQs.length}문제만 다시`) : null,
    el("div", { class: "row-btns" },
      el("button", { class: "secondary", onclick: () => { CT.page = "sheet"; renderCourse(); $("#view-course").scrollTop = 0; } }, "① 한눈에 보기"),
      el("button", { class: "secondary", onclick: () => ctStartQuiz() }, "처음부터 다시"),
      el("button", { class: "secondary", onclick: () => { if (confirm("새 상황으로 문제를 다시 만들까요? (30초쯤)")) openContrast(CT.n, true); } }, "🔄 새 문제로")),
    el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: closeContrast }, "닫기"));
}
// 문장이 어느 회차의 문형인지(시험 문제에 회차가 안 적혀 있을 때). 못 찾으면 0
function patDayOf(ja, max = CR?.day || 0) {
  const t = patNorm(ja);
  let best = 0, len = 0;
  for (const p of S?.course?.plan || []) {
    if (!p || p.test || !p.pattern || p.n > max) continue;
    for (const f of String(p.pattern).split("/")) for (const st of patStems(f.trim())) if (t.includes(st) && st.length >= len) { best = p.n; len = st.length; }
  }
  return best;
}

const TEST_SEC = 7;          // 빨리 말한 덤(+3)의 기준. 문제가 뜬 때부터 잼(마이크가 저절로 켜지므로 읽는 시간이 들어감. 예전에는 마이크를 누른 때부터 5초)
const TEST_QUIET_MS = 2500;  // 이만큼 새로 들린 말이 없으면 말이 끝난 것으로 봄
let CR_FW_ASKED = "";        // 예전 방식 시험을 다시 만들 수 있는지 이번에 물어본 회차(반:회차). 저장하지 않음: 서버를 고친 뒤 앱을 다시 열면 또 물어보게
let CR_TEST_AUTO = false;    // 시험 안에서 넘어온 화면에서만 마이크를 저절로 켬. 목록에서 들어왔거나 새로 고친 직후에는 「시험 시작」 화면부터
function stepDrills(body, key) {
  if (key !== "test") return stepCourseBlitz(body);
  const list = CR.pkg.drills;
  if (CR.graded) return showGraded(body, list.map((d) => ({ kind: "ko2ja", prompt: fixEnGenderKo(d.ja, d.ko, { hintIfMissing: true }), expected: d.ja, reading: d.reading || "" })), true);
  if (CR.tfix && list[CR.tfix.i]) return testFixCard(body, list);
  const rt = CR.testRetry;
  const activeLen = rt ? rt.q.length : list.length;
  const pos = rt ? rt.at : CR.i;
  if (pos < activeLen) {
    const auto = CR_TEST_AUTO;
    CR_TEST_AUTO = false;
    clearTimeout(CR_LES_TIMER);
    const n = rt ? rt.q[pos] : pos, d = list[n];
    if (!auto) {
      if (rec) { try { rec.abort(); } catch {} }
      if (rt) {
        put(body, el("div", { class: "card", style: "text-align:center;padding:22px 16px" },
          el("div", { style: "font-size:34px;line-height:1" }, "🔁"),
          el("b", { style: "display:block;font-size:18px;margin:8px 0 10px" }, `틀린 문제 보충 시험 · ${activeLen}문제`),
          el("div", { class: "note", style: "text-align:left;line-height:1.75" },
            el("div", {}, "· 앞서 맞힌 문제는 그대로 유지되고, 틀린 문제만 다시 봐요."),
            el("div", {}, "· 여기서 맞힌 점수를 합산해 70점을 넘기면 바로 통과해요.")),
          el("button", { class: "primary", style: "margin-top:14px", onclick: () => { CR_TEST_AUTO = true; renderCourse(); } }, pos ? `${pos + 1}번째 보충 문제 이어 하기 ▶` : "보충 시험 시작 ▶"),
          el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { CR.graded = rt.prevGraded; CR.testRetry = null; saveCR(); renderCourse(); } }, "직전 결과로 돌아가기")));
        return;
      }
      // 예전 방식으로 만든 시험(서버가 새로 지은 문장이라 수업에 안 나온 낱말이 섞임)이 남아 있으면, 시작하기 전에 이번 주에 말해 본 문장으로 다시 만듦(159).
      // 사용자 지적(12/12): 「주간 시험에 배우지도 않은 단어가 엄청 나온다. 지식이 없으면 말할 수가 없다」. 154에서는 「시험 다시 보기」를 눌렀을 때만 다시 만들어서,
      // 서버를 고친 뒤에도 처음 한 번은 예전 시험을 또 봐야 했음. 예전 서버(fromWeekOk 없음)면 그대로 둠. 앱을 연 동안 회차마다 한 번만 물어봄
      if (!CR.pkg.fromWeek && !CR.fwNo && !n && !(CR.answers || []).length && CR_FW_ASKED !== `${CR.key}:${CR.day}`) {
        CR_FW_ASKED = `${CR.key}:${CR.day}`;
        const day = CR.day, run = CR;
        put(body, el("div", { class: "card" }, thinkingEl("시험을 준비하는 중")));
        (async () => {
          try {
            let r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day }) });
            if (r.fromWeekOk && !r.pkg?.fromWeek) {
              if (CR === run && currentView === "course") put(body, el("div", { class: "card" }, thinkingEl("이번 주에 말해 본 문장으로 시험을 다시 만드는 중 (20초쯤)")));
              r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day, regen: true }) });
            }
            if (CR !== run) return;
            if (r.pkg?.fromWeek) { CR = { key: S.course.key, day, step: 0, score: 0, pkg: r.pkg, review: r.review, plan: r.plan, i: 0, answers: [], graded: null, sv: 3 }; saveCR(); }
            else if (r.fromWeekOk) { CR.fwNo = true; saveCR(); } // 서버가 방법은 아는데 이번 주에 말한 문장이 모자람: 또 시키지 않음(시킬 때마다 20초씩 새로 지음)
          } catch {}
          if (CR && CR.day === day && currentView === "course") renderCourse();
        })();
        return;
      }
      put(body, el("div", { class: "card", style: "text-align:center;padding:22px 16px" },
        el("div", { style: "font-size:34px;line-height:1" }, "📝"),
        el("b", { style: "display:block;font-size:18px;margin:8px 0 10px" }, `주간 시험 · ${list.length}문제`),
        el("div", { class: "note", style: "text-align:left;line-height:1.75" },
          CR.pkg.fromWeek ? el("div", {}, "· 문제는 이번 주 수업에서 말해 본 문장에서 나와요.") : null,
          el("div", {}, `· 한국어를 보고 ${LNAME}로 말해요. 마이크는 문제마다 저절로 켜져요.`),
          el("div", {}, "· 말을 멈추면 바로 채점하고, 맞히면 저절로 다음 문제로 넘어가요."),
          el("div", {}, "· 틀리면 어디가 달랐는지 보여 줘요. 짧게 나눠 차례로 다시 말하거나, 잘못 들은 것이면 맞은 것으로 넘길 수 있어요."),
          el("div", {}, `· 70점부터 통과해요(미달 시 틀린 문제만 보충 시험 가능 · ${TEST_SEC}초 안에 말하면 +3).`)),
        // 이번 주 문형을 한국어 뜻과 나란히(155): 비슷한 문형을 뜻으로 가르게
        weekPlans().length ? el("div", { class: "week-pats" },
          el("b", {}, "이번 주 문형"),
          weekPlans().flatMap((p) => {
            const forms = String(p.pattern).split("/").map((x) => x.trim()).filter(Boolean);
            const kos = String(p.pattern_ko || "").split("/").map((x) => x.trim()).filter(Boolean);
            return forms.map((f, k) => el("div", { class: "week-pat" }, el("span", { lang: LANG }, f), el("i", {}, kos.length === forms.length ? kos[k] : kos.join(" / "))));
          })) : null,
        LANG === "ja" && weekPlans().length >= 2 ? el("button", { class: "secondary", style: "width:100%;margin-top:12px", onclick: () => openContrast(CR.day) }, "🔍 시험 전에 이번 주 문형 구분하기") : null,
        el("button", { class: "primary", style: "margin-top:14px", onclick: () => { CR_TEST_AUTO = true; renderCourse(); } }, n ? `${n + 1}번 문제부터 이어 하기 ▶` : "시험 시작 ▶")));
      return;
    }
    const headOf = (extra) => el("div", { class: "h" }, rt ? `보충 시험 ${pos + 1} / ${activeLen} (원래 ${n + 1}번)${extra}` : `주간 시험 ${pos + 1} / ${activeLen}${extra}`);
    const pi = d.pat_ko || LANG !== "ja" ? null : patOf(d.ja, weekPlans());
    const cue = d.pat_ko ? patCue(d.ja, d.ko, { pattern: d.pat, pattern_ko: d.pat_ko }) : pi && !koHasCue(d.ko, pi.ko) ? { tag: "문형 뜻", text: pi.ko } : null;
    const promptKo = fixEnGenderKo(d.ja, d.ko, { hintIfMissing: true });
    put(body, headOf(` · ${TEST_SEC}초 안에 말하면 +3`),
      answerCard({ prompt: promptKo, sub: [cue ? `${cue.tag} · ${cue.text}` : "", useCueEl(d.ja)?.textContent.replace("쓰임새", "쓰임새 · ") || ""].filter(Boolean).join(" / "), limit: TEST_SEC, big: true, expect: d.ja, expectReading: d.reading || "", autoMic: true, quietStop: TEST_QUIET_MS, onDone: (said, sec) => {
        // 바로 판정(모범과 같은지). 뜻이 통하는 다른 표현은 끝에 AI 채점이 따로 인정해 줌
        const okNow = judgeSpeech(d.ja, said, d.reading || "").ok;
        CR.answers[n] = { said, sec, ok: okNow };
        if (rt) rt.at = pos + 1; else CR.i = pos + 1;
        if (!okNow) { CR.tfix = { i: n }; saveCR(); renderCourse(); return; }
        saveCR();
        passFx();
        const goNext = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); CR_TEST_AUTO = true; renderCourse(); };
        const nextBtn = el("button", { class: "primary", onclick: goNext }, pos + 1 < activeLen ? "다음 문제 ▶" : (rt ? "합산 채점하기 ▶" : "채점하기 ▶"));
        const held = passHold(d.ja, said, d.reading || "");
        const okCard = el("div", { class: "card ans" },
          el("div", { class: "verdict v-ok" }, `⭕ 정답${sec <= TEST_SEC ? ` · ⚡${sec.toFixed(1)}초` : ""}`),
          held ? pronDiff(d.ja, said, d.reading || "").node : el("div", { class: "model", lang: LANG }, d.ja),
          held ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말: " + said) : null,
          useNoteEl(d.ja, said),
          LANG === "ja" && d.reading ? el("div", { class: "note", style: "text-align:center" }, d.reading) : null,
          el("div", { class: "note", style: "text-align:center" }, promptKo),
          nextBtn);
        put(body, headOf(""), okCard);
        // 맞히면 저절로 다음 문제로. 문장을 더 보려고 카드를 건드리면 멈춤
        okCard.addEventListener("pointerdown", (e) => { if (e.target !== nextBtn) clearTimeout(CR_LES_TIMER); });
        nativeThenNext(d.ja, { minMs: 1100, alive: () => okCard.isConnected && currentView === "course" && !COURSE_AWAY, next: goNext, hold: held });
      } }));
    return;
  }
  // 그 자리에서 맞았거나 「맞게 말했는데 잘못 들었어요」로 넘긴 문제는 모범 답으로 보냄: 잘못 받아 적힌 글자 때문에 끝에서 또 틀리거나 약점 노트에 담기지 않게(152)
  if (rt) {
    const retryItems = rt.q.map((idx) => {
      const d = list[idx], a = CR.answers[idx];
      return { kind: "ko2ja", prompt: d.ko, expected: d.ja, said: a?.ok || a?.pass ? d.ja : a?.said || "" };
    });
    gradeNow(body, retryItems, { mergeIdx: rt.q, baseGraded: rt.prevGraded });
    return;
  }
  gradeNow(body, list.map((d, i) => { const a = CR.answers[i]; return { kind: "ko2ja", prompt: d.ko, expected: d.ja, said: a?.ok || a?.pass ? d.ja : a?.said || "" }; }));
}

// 주간 시험에서 틀린 문제(152 에서 다시 짬, 사용자 요청 12/12):
//   ① 먼저 어디가 달랐는지만 보여 줌. 여기서 「맞게 말했는데 잘못 들었어요」를 누르면 맞은 것으로 치고 다음 문제로(점수도 정답으로)
//   ② 🎤 를 누르면 짧은 묶음부터 한 묶음씩 늘려 가며 보고 따라 말하고, 마지막에만 가리고 전체를 말함(growPractice)
// 예전에는 틀리자마자 정답을 보여 주고 곧바로 가린 채 전체 문장을 말하게 했음.
// 여기서 다시 말해 맞힌 문장은 채점 뒤의 「틀린 문장 다시 말하기」에 또 나오지 않음
function testFixCard(body, list) {
  clearTimeout(CR_LES_TIMER);
  const F = CR.tfix;
  const i = F.i, d = list[i];
  const reading = d.reading || "";
  const halt = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } };
  const next = () => {
    halt();
    if (F.ret != null && F.ret !== i) { CR.tfix = { i: F.ret }; saveCR(); renderCourse(); return; }
    CR.tfix = null; CR_TEST_AUTO = true; saveCR(); renderCourse();
  };
  const mine = CR.answers[i]?.said || "";
  const rt = CR.testRetry;
  const rtPos = rt ? Math.max(0, rt.at - 1) : i;
  const rtLen = rt ? rt.q.length : list.length;
  const head = el("div", { class: "les-head" },
    el("div", { class: "les-formula" }, el("b", {}, F.ret != null ? `앞선 틀린 문장 (${i + 1}번)` : rt ? `보충 시험 ${rtPos + 1} / ${rtLen}` : `주간 시험 ${i + 1} / ${list.length}`), el("span", {}, F.ph === "go" ? "틀린 문장 다시 말하기" : "틀린 문장")),
    el("div", { class: "les-dots" }, Array.from({ length: rtLen }, (_, j) => el("i", { class: j < rtPos ? "ok" : j === rtPos ? "now" : "" }))));
  const nextLabel = F.ret != null ? "원래 문제로 ›" : rtPos + 1 < rtLen ? "다음 문제 ›" : (rt ? "합산 채점 ›" : "채점 ›");
  // 이전에 틀렸던 문장 인덱스(뒤로 가서 설명 다시 보기용)
  const prevWrongIdx = (() => {
    const order = rt ? rt.q.slice(0, rt.q.indexOf(i)) : Array.from({ length: i }, (_, k) => k);
    for (let k = order.length - 1; k >= 0; k--) {
      const a = CR.answers[order[k]];
      if (a && !a.ok && !a.pass) return order[k];
    }
    return -1;
  })();
  body.className = "step-fill-body les-fill";
  if (F.ph !== "go") {
    const j = judgeSpeech(d.ja, mine, reading);
    const mix = patMixNote(d.ja, mine, d.pat_ko ? { pattern: d.pat, pattern_ko: d.pat_ko } : null);
    const guide = el("div", { class: "les-guide" },
      el("span", { class: "les-tag" }, "어디가 달랐나"),
      el("p", {}, "설명을 충분히 읽은 뒤, 🎤를 눌러 다시 말하거나 ▶로 다음 문제로 넘어가세요."));
    const startGo = () => { halt(); F.ph = "go"; saveCR(); renderCourse(); };
    const sent = el("div");
    if (!mine) mountKaraoke(sent, d.ja, { reading, maskMode: "open" }).revealAll(false);
    const res = speakResultCard({
      ok: false,
      label: mine ? (mix ? "문형이 달라요" : j.why || "모범 답과 달라요") : "말이 들리지 않았어요",
      target: d.ja,
      main: mine ? pronDiff(d.ja, mine, reading).node : sent,
      notes: el("div", {}, el("div", { class: "spkc-res-ko" }, fixEnGenderKo(d.ja, d.ko, { hintIfMissing: true })), mix ? el("div", { class: "pat-mix" }, mix.replace("문형이 달라요. ", "")) : null),
      heard: mine ? "내 말: " + mine : "",
      said: mine, reading,
      onRetry: startGo,
      onNext: next,
      onTouch: () => clearTimeout(CR_LES_TIMER),
      // 발음은 맞았는데 받아 적기가 틀린 경우: 맞은 것으로 치고 넘어감(채점에는 모범 답이 감)
      misLink: mine && !CR.answers[i]?.pass ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { (CR.answers[i] ||= { said: mine, sec: 99 }).pass = true; passFx({ vol: 0.1 }); addSpokenCount(1); next(); } }, "맞게 말했는데 잘못 들었어요 · 정답으로 넘어가기") : null,
      nextTitle: F.ret != null ? "원래 문제로 돌아가기" : "다시 말하지 않고 " + nextLabel.replace(" ›", ""),
    });
    const expNav = el("div", { class: "les-nav" },
      prevWrongIdx >= 0
        ? el("button", { type: "button", onclick: () => { halt(); CR.tfix = { i: prevWrongIdx, ret: F.ret ?? i }; saveCR(); renderCourse(); } }, "‹ 앞 틀린 문장")
        : el("span", {}),
      el("button", { type: "button", onclick: next }, nextLabel));
    put(body, head, guide, res, expNav);
    // 정답 소리만 들려주고 자동으로 넘어가지 않음(설명을 읽은 뒤 사용자가 🎤 또는 ▶ 를 눌러 이동, #157)
    speak(d.ja);
    return;
  }
  const split = growParts(d.ja, reading).groups.length > 1;
  const backToExplain = () => { halt(); delete F.ph; saveCR(); renderCourse(); };
  const guide = el("div", { class: "les-guide" },
    el("span", { class: "les-tag" }, split ? "조금씩 늘려 말하기" : "다시 말하기"),
    el("p", {}, split ? "앞에서부터 조금씩 늘려 가며 따라 말해요. 마지막에만 가리고 전체를 말해요." : "먼저 보면서 따라 말하고, 그다음에 가리고 말해요."));
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", onclick: backToExplain }, "‹ 설명 다시 보기"),
    el("button", { type: "button", onclick: next }, nextLabel));
  growPractice(body, {
    target: d.ja, reading, ko: d.ko, pre: [head, guide], post: [nav], base: 75,
    onFinish: (q) => {
      const ok = q.ok, said = q.said;
      const markFixed = () => { if (!(CR.tfixed ||= {})[i]) { CR.tfixed[i] = true; addScore(3); } };
      if (ok) { passFx(); addSpokenCount(1); markFixed(); }
      else speak(d.ja);
      saveCR();
      const sent = el("div");
      mountKaraoke(sent, d.ja, { reading, maskMode: "open" }).revealAll(ok);
      const res = speakResultCard({
        ok,
        label: ok ? "✓ 좋아요! ▶를 눌러 다음으로" : said ? (q.why || "다시 확인") : "정답",
        target: d.ja,
        main: ok || !said ? sent : pronDiff(d.ja, said, reading).node,
        notes: el("div", { class: "spkc-res-ko" }, d.ko),
        heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
        said, reading, native: { alive: () => body.contains(sent) || body.querySelector(".spkc-result") },
        onNext: next,
        onRetry: q.retry,
        misLink: !ok && said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { passFx({ vol: 0.1 }); addSpokenCount(1); markFixed(); saveCR(); next(); } }, "맞게 말했는데 잘못 들었어요") : null,
        onTouch: () => clearTimeout(CR_LES_TIMER),
        nextTitle: "다음 문제",
      });
      put(body, head, guide, res, nav);
    },
  });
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
  chains.forEach((ch, ci) => {
    // 일본어 사슬에서 앞 문장과 끝 말투(〜ている↔〜ています 등)만 바꾼 중복 말장난 스텝은 자동 제거(이미 캐시된 회차 보호)
    const steps = [];
    for (const x of ch.steps || []) {
      if (LANG === "ja" && steps.length) {
        const prevKey = jaNormalizePoliteEnd(normJaStr(steps[steps.length - 1].en));
        const curKey = jaNormalizePoliteEnd(normJaStr(x.en));
        if (prevKey && prevKey === curKey) continue;
      }
      steps.push(x);
    }
    // 핵심 문장(160): 서버가 알려 준 자리. 마무리 · 수업 복습 · 복습함 · 주간 시험이 이 문장을 같이 씀
    const coreEn = Number.isInteger(ch.core) ? String(ch.steps?.[ch.core]?.en || "") : "";
    steps.forEach((x, si) => items.push({
      ja: x.en, ko: x.ko, reading: jaRd(x.reading), tag: ch.scene_ko || "", ord: x.ord || "",
      stage: si === 0 ? "open" : "blind", // 바탕 문장은 보고(가리고) 말하고, 그다음부터는 앞 문장만 보고 바꿔 말함
      chain: ci + 1, chainN: chains.length, stepNo: si + 1, stepN: steps.length,
      prev: si > 0 ? steps[si - 1].en : "", change: x.change_ko || "", kind: x.kind || "", core: !!coreEn && si > 0 && x.en === coreEn,
    }));
  });
  return items;
}
// 마무리(154): 사슬마다 한 문장을 골라, 앞 문장 없이 한국어만 보고 말해 봄.
// 사슬은 앞 문장을 띄워 놓고 한 군데만 바꿔 말하는 것이라 문형 꼬리가 늘 눈앞에 있음 → 다 맞혀도 주간 시험(한국어만 보고 말하기)에서는 떠오르지 않았음(사용자 지적 12/12)
function coldItems(items) {
  const by = new Map();
  for (const x of items) if (x.chain) (by.get(x.chain) || by.set(x.chain, []).get(x.chain)).push(x);
  const len = (x) => (LANG === "en" ? String(x.ja).trim().split(/\s+/).length * 2.5 : normJaStr(x.ja).length);
  const picks = [];
  for (const steps of by.values()) {
    if (steps.length < 2) continue;
    // 가운데 문장(보고 말한 바탕 문장과 방금 말한 마지막 문장은 피함). 너무 길면 한 칸 앞 문장
    let k = Math.min(steps.length - 1, Math.max(1, Math.floor(steps.length / 2)));
    while (k > 1 && len(steps[k]) > 24) k--;
    picks.push(steps.find((x) => x.core) || steps[k]);
  }
  // 앞 수업의 문형 문장(복습 목록의 pat 항목)을 사이사이에 섞음(155): 문장마다 「어느 문형으로 말할지」를 골라야 비슷한 문형이 갈림.
  // 여기서 쓴 문장은 복습 단계에서 또 나오지 않게 복습 목록에서 뺌(CR.patRev 에 따로 둠: 이 단계를 다시 시작해도 다시 섞이게)
  if (CR && !CR.study) {
    CR.patRev ||= (CR.review || []).filter((x) => x.pat);
    if (CR.patRev.length) CR.review = (CR.review || []).filter((x) => !x.pat);
  }
  const olds = (CR?.patRev || []).map((x) => ({ ja: x.ja, ko: x.meaning_ko, reading: jaRd(x.reading), tag: "", ord: "", old: true, pat: x.pat, pat_ko: x.pat_ko || "", d: x.d || 0 }));
  const mixed = [];
  picks.forEach((x, i) => { mixed.push({ ja: x.ja, ko: x.ko, reading: x.reading, tag: x.tag, ord: x.ord }); if (olds[i]) mixed.push(olds[i]); });
  mixed.push(...olds.slice(picks.length));
  return mixed.map((x, i) => ({ ...x, stage: "blind", cold: true, coldNo: i + 1, coldN: mixed.length }));
}
// 상황 보고 말하기는 사용자 결정(2026-12-21, v174)으로 일본어·영어 모두 비활성화.
// 마무리·복습함 모두 억지 상황 대신 정확한 한국어 뜻(ko) + 필요 시 문형 칩(patChip)을 보고 말함.
function fetchSits() { return; }
function sitPatOk() { return false; }
// 상황 문제를 모범 답과 다르게 말했을 때: 그 말도 이 상황에서 통하는지 물어봄(비슷한 표현 판정을 그대로 씀. 상황을 「말할 내용」 자리에 넘김).
// 한 상황에 문형이 둘 다 맞는 때가 있어서(〜ざるを得ない 와 〜ないわけにはいかない) 문형 이름만으로 틀렸다고 하지 않음
function sitAltBox(it, said, onOk, onBad) {
  const box = el("div", { class: "sit-alt" }, thinkingEl("이 상황에서 통하는 말인지 보는 중"));
  api("/api/speak/alt", { method: "POST", body: JSON.stringify({ target: it.ja, said, ko: `상황: ${it.sit_ko}${it.say_ko ? ` / 말할 내용: ${it.say_ko}` : ""}`.slice(0, 200) }) })
    .then((r) => {
      const good = r.verdict === "ok_alt" || r.verdict === "same";
      put(box, el("div", { class: "alt-v " + (good ? "mid" : "bad") }, good ? "△ 이 상황에서는 그 말도 통해요" : "✗ 이 상황에는 맞지 않아요"), r.note_ko ? el("div", { class: "note" }, r.note_ko) : null);
      (good ? onOk : onBad)?.();
    })
    .catch(() => { box.remove(); onBad?.(); });
  return box;
}
function stepCourseBlitz(body) {
  clearTimeout(CR_LES_TIMER);
  const p = CR.pkg;
  // 영어: 아직 시작 전이면 사슬로 채움. 사슬이 없으면 받아 오고, 못 받으면 예전 방식(같은 문장 세 번)으로
  const fresh = !CR.blitz || (CR.blitz.i === 0 && !(CR.blitz.scored || []).length && !CR.blitz.chainMode && CR.blitz.mode !== "retry");
  if (!p.test && fresh && !CR.blitzOld) {
    if (p.chains?.chains?.length) {
      const items = chainItems(p.chains.chains);
      items.push(...coldItems(items));
      setTimeout(fetchSits, 0);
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
  // 「헷갈린 문장만 다시 말하기」(mode retry)는 여기서 새 묶음으로 갈아 끼우지 않음: 그 묶음에는 spiral 표시가 없어 첫 문장에서 통째로 새로 만들어졌음(사용자 지적 12/5)
  if (!CR.blitz || (!CR.blitz.spiral && CR.blitz.i === 0 && CR.blitz.mode !== "retry")) {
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
  const nextLabel = `다음: ${nextStepName()} ▶`;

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
  const sitOn = false; // 상황 보고 말하기 비활성화(v174): 항상 명확한 한국어 뜻(ko)을 보고 말함
  const koText = fixEnGenderKo(it.ja, it.ko, { hintIfMissing: true });
  const stageLabel = it.cold && B.mode === "main"
    ? `마무리 ${it.coldNo}/${it.coldN} · ${sitOn ? "상황 보고 말하기" : "한국어만 보고 말하기"}`
    : inChain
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

  // 말하는 화면 아래의 큰 「← 앞 단계 / 다음 단계 ▶」 단추는 뺌(12/2): 마이크와 같은 색이라 실수로 단계를 건너뛰기 쉬웠음. 단계 이동은 위쪽 단계 고르기와 끝 화면에서
  const bottomNav = null;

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
      quietStop: 2600,
      passCheck: (t) => judgeSpeech(it.ja, t, it.reading || "").ok,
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
        // 상황 문제(일본어): 낱말이 모범 문장과 달라도 문형을 맞게 골랐으면 통과(모범 문장과 견줘 보여 줌)
        const sitMain = sitOn && B.mode === "main";
        if (!jg.ok && it.cold) { const mix = patMixNote(it.ja, said, it.old ? { pattern: it.pat, pattern_ko: it.pat_ko } : CR.plan); if (mix) jg.why = sitMain ? mix.replace("문형이 달라요. ", "모범 답과 다른 문형이에요. ") : mix; }
        const held = !!said && jg.ok && passHold(it.ja, said, it.reading || ""); // 통과했어도 다르게 들린 곳이 있으면 저절로 안 넘어감
        const useNote = useNoteEl(it.ja, said);
        if (!jg.ok && useTwin(it.ja, said)) jg.why = "뜻은 비슷해요. 언제 쓰는지만 달라요"; // 「would, like 가 다르게 들렸어요」는 발음 문제처럼 읽혔음(178)
        const pct = jg.pct;
        const patPass = !jg.ok && sitMain && sitPatOk(it, said);
        if (patPass) jg.why = "";
        const ok = jg.ok || patPass;
        let patWait = 0;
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
          // 문형 장부: 마무리 문장의 첫 결과를 적음. 상황 문제를 다르게 말한 경우는 그 말도 통하는지 본 뒤에 적음(아래 sitAltBox)
          if (it.cold && B.mode === "main") {
            const pd = it.old ? it.d || 0 : CR.day;
            if (sitMain && !ok && said) patWait = pd;
            else patLog([{ d: pd, ok, ja: it.ja }]);
          }
        }
        const doneSent = el("div");
        if (ok && !held) {
          const dk = mountKaraoke(doneSent, it.ja, { reading: it.reading || "", keys: patKeys, maskMode: "open" });
          dk.revealAll(true);
        }
        const sp = el("button", { class: "tool" }, "🔊 원어민"); sp.onclick = () => speak(it.ja, { btn: sp });
        const slow = el("button", { class: "tool" }, "🐢 천천히"); slow.onclick = () => speak(it.ja, { slow: true, btn: slow });
        const goNext = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } B.i++; saveCR(); renderCourse(); };
        const goPrev = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } B.i = Math.max(0, B.i - 1); saveCR(); renderCourse(); };
        const nextBtn = el("button", { class: ok ? "primary" : "secondary", onclick: goNext }, B.i + 1 < total ? "다음 문장 ▶" : "결과 보기");
        let patResolved = false;
        const markMisheardPass = () => {
          patResolved = true;
          if (B.wrong.includes(B.i)) {
            B.wrong = B.wrong.filter((x) => x !== B.i);
            if (B.missedMap) delete B.missedMap[B.i];
            B.passed++; B.streak++; if (B.streak > B.bestStreak) B.bestStreak = B.streak;
            addSpokenCount(1); addScore(2); saveCR();
          }
          if (it.cold && B.mode === "main") patLog([{ d: it.old ? it.d || 0 : CR.day, ok: true, ja: it.ja }]);
          passFx({ vol: 0.1 });
          goNext();
        };
        // 기본은 항상 「↺ 다시 말하기」(통째로). 긴 일본어 문장은 사용자가 원할 때만 「✂️ 나눠서 말하기」 선택(무한루프·강제 2분할 방지)
        const chunkOpts = !ok ? splitJaChunkOptions(it.ja, it.reading || "") : [];
        const runChunks = () => {
          clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} }
          body.className = "step-fill-body";
          chunkPractice(body, {
            target: it.ja, reading: it.reading || "", ko: it.ko, chunkOpts, pre: [head, modeBar], base: 75,
            onExit: goNext,
            onFinish: (r) => {
              if (r.ok) { addSpokenCount(1); passFx({ vol: 0.12 }); }
              const sent = el("div");
              mountKaraoke(sent, it.ja, { reading: it.reading || "", keys: patKeys, maskMode: "open" }).revealAll(r.ok);
              const resCard = speakResultCard({
                ok: r.ok, label: r.ok ? "✓ 이어서 통과" : (r.why || "통째로 다시 말하거나 넘어갈 수 있어요"), target: it.ja, keepBadge: true,
                main: r.ok || !r.said ? sent : el("div", {}, chunkWobbleNote(r.parts || chunkOpts[0]?.parts, r.wobbly), pronDiff(it.ja, r.said, it.reading || "").node),
                notes: el("div", { class: "spkc-res-ko" }, it.ko),
                heard: r.ok ? "" : r.said ? "내 말: " + r.said : "",
                said: r.said, reading: it.reading || "", native: { minMs: 2200, alive: () => resCard.isConnected && currentView === "course" && !COURSE_AWAY, next: goNext, hold: passHold(it.ja, r.said, it.reading || "") },
                onNext: goNext,
                onRetry: r.retryFull,
                misLink: !r.ok && r.said ? el("button", { type: "button", class: "spkc-foot-link", onclick: markMisheardPass }, "맞게 말했는데 잘못 들었어요") : null,
                extra: !r.ok ? el("button", { type: "button", class: "spkc-foot-link", style: "margin-top:2px", onclick: r.retryChunks }, "✂️ 토막부터 다시 연습하기") : null,
                onTouch: () => clearTimeout(CR_LES_TIMER),
                nextTitle: B.i + 1 < total ? "다음 문장" : "결과 보기",
                nav: el("div", { class: "vt-card-nav" },
                  el("button", { type: "button", disabled: B.i <= 0, onclick: goPrev }, "‹ 이전"),
                  el("button", { type: "button", onclick: goNext }, B.i + 1 < total ? "다음 문장 ›" : "결과 보기 ›")),
              });
              put(body, head, modeBar, resCard);
            },
          });
        };
        const retryBtn = el("button", { class: ok ? "secondary" : "primary", onclick: () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } renderCourse(); } }, "↺ 다시 말하기");
        const chunkBtn = chunkOpts.length ? el("button", { type: "button", class: "tool chunk-pick-btn", onclick: runChunks }, "✂️ 나눠서 말하기") : null;

        // 틀리면: 모범 소리가 나오고 「다시 말하기」(가리고 다시)가 큰 단추. 틀린 문장은 20문장 끝에 한 번 더 나옴.
        // 예전의 「2번 따라 말하기」 상자는 같은 일을 세 겹으로 시켜서 없앰(사용자 지적 12/3).

        // 결과도 말하기 카드와 같은 틀(화면을 채우는 같은 크기의 카드 · 아래 단추 줄 같은 자리 · 맨 아래 단계 이동 줄 그대로).
        // 내용이 많은 「즉시 교정」은 카드 안에서만 스크롤 → 카드가 커졌다 작아졌다 하지 않음
        body.className = "step-fill-body";
        put(body, head, modeBar,
          el("div", { class: "card spk-card spkc-card blitz-res" },
            el("div", { class: "spkc-star" }, starBtn({ text: it.ja, reading: it.reading || "", meaning_ko: it.ko, kind: "sentence" })),
            el("div", { class: "blitz-res-scroll" + (ok ? " is-ok" : "") },
            jg.why ? el("div", { class: "note blitz-why", style: "text-align:center;color:#b91c1c;font-weight:700;margin-bottom:6px" }, jg.why) : null,
            patPass ? el("div", { class: "note good", style: "text-align:center;margin-bottom:6px" }, "문형을 맞게 골랐어요. 나머지는 모범 문장과 견줘 보세요.") : null,
            sitMain && !ok && said ? sitAltBox(it, said, () => {
              if (patWait && !patResolved) { patResolved = true; patLog([{ d: patWait, ok: true, ja: it.ja }]); }
              if (!B.wrong.includes(B.i)) return;
              B.wrong = B.wrong.filter((x) => x !== B.i); B.passed++; B.streak++; if (B.streak > B.bestStreak) B.bestStreak = B.streak;
              if (B.missedMap) delete B.missedMap[B.i];
              addSpokenCount(1); addScore(1); saveCR(); passFx({ vol: 0.12 });
              const pill = body.querySelector(".blitz-res .spk-pill");
              if (pill) { pill.className = "spk-pill ok"; pill.textContent = "✓ 통하는 말이에요"; }
              const why = body.querySelector(".blitz-res .blitz-why");
              if (why) { why.style.color = ""; why.style.fontWeight = ""; }
              body.querySelector(".blitz-res-scroll")?.classList.add("is-ok");
            }, () => { if (patWait && !patResolved) { patResolved = true; patLog([{ d: patWait, ok: false, ja: it.ja }]); } }) : null,
            ok && !patPass && !held ? el("div", { class: "spk-stage", style: "min-height:0;padding:0" }, doneSent) : diff.node,
            LANG === "ja" && it.reading ? el("div", { class: "spk-reading" }, it.reading) : null,
            el("div", { class: "spk-hint-row" }, el("span", { class: "spk-hint-tag" }, "Hint"), el("span", {}, koText)),
            useNote,
            sitMain && it.use_ko ? el("div", { class: "sit-use" }, el("b", {}, "이럴 때 써요"), el("span", {}, it.use_ko)) : null,
            (!ok || pct < 100) && said ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): " + said) : !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): (무응답)") : null,
            el("div", { class: "spk-compare" }, sp, slow, chunkBtn),
            pronSelfCheckBar(it.ja, audioUrl),
            !ok && said ? (() => {
              // 발음 코치 · 비슷한 표현은 눌렀을 때만 (저절로 뜨지 않음)
              const slot = el("div");
              const pb = el("button", { class: "tool", onclick: () => { pb.remove(); const c = pronTipCard(it.ja, said, it.reading || ""); if (c) slot.append(c); } }, "🗣 발음 코치");
              const ab = el("button", { class: "tool", onclick: () => { ab.remove(); slot.append(altCard(it.ja, said, it.ko, (v) => {
                  if (v !== "ok_alt" || !B.wrong.includes(B.i)) return;
                  B.wrong = B.wrong.filter((x) => x !== B.i); B.passed++; B.streak++; if (B.streak > B.bestStreak) B.bestStreak = B.streak;
                  if (B.missedMap) delete B.missedMap[B.i];
                  addSpokenCount(1);
                  addScore(1); saveCR(); passFx({ vol: 0.12 });
              })); } }, "💬 비슷한 표현");
              return el("div", { class: "alt-ask" }, el("div", { class: "alt-ask-row" }, pb, ab), slot);
            })() : null,
            ok ? altBtn(() => altCard(it.ja, "", it.ko)) : null),
            el("div", { class: "spkc-controls" },
              el("div", { class: "spkc-live-slot" },
                el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, patPass ? "✓ 문형이 맞아요" : `${ok ? (held ? "✓ 통과 · 빨간 곳을 봐 주세요" : "✓ 완벽") : "다시 해 봐요"} · ${pct}%${ok && sec <= 5 ? ` · ⚡${sec.toFixed(1)}초` : ""}`)),
              el("div", { class: "row-btns blitz-res-btns" }, retryBtn, nextBtn),
              el("div", { class: "spkc-sub-links" }, !ok && said
                ? el("button", { type: "button", class: "spkc-foot-link", onclick: markMisheardPass }, "맞게 말했는데 잘못 들었어요")
                : el("span", { class: "spkc-foot-link", style: "visibility:hidden" }, "·"))),
            el("div", { class: "vt-card-nav" },
              el("button", { type: "button", disabled: B.i <= 0, onclick: () => { stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } B.i = Math.max(0, B.i - 1); saveCR(); renderCourse(); } }, "‹ 이전"),
              el("button", { type: "button", onclick: goNext }, "건너뛰기 ›"))),
          bottomNav);
        if (!ok) speak(it.ja);
        else {
          // 맞히면 정답 문장·내 발음 인식을 눈으로 확인할 시간(2.5초)을 준 뒤 다음 문장으로(원하면 ▶ 즉시 이동, 카드를 건드리면 멈춤)
          passFx();
          clearTimeout(CR_LES_TIMER);
          // 상황 문제는 「이럴 때 써요」를 읽을 틈을 더 줌. 원어민 소리를 끝까지 들려준 뒤 넘어감(178)
          nativeThenNext(it.ja, { minMs: sitMain ? 4500 : 2500, alive: () => nextBtn.isConnected && currentView === "course" && !COURSE_AWAY, next: goNext, hold: held || patPass });
          body.querySelector(".blitz-res-scroll")?.addEventListener("pointerdown", () => clearTimeout(CR_LES_TIMER));
        }
      },
    }),
    bottomNav);
  // 마무리에 앞 수업 문형이 섞여 있을 때: 한국어에 문형 뜻이 안 보이는 문장에는 「문형 뜻」을 붙임(155)
  if (sitOn && it.cold && B.mode === "main") {
    // 상황 문제(156): 한국어 문장 대신 상황과 말할 내용만 보여 줌. 문형 뜻은 붙이지 않음(문형을 고르는 것이 문제)
    const z = body.querySelector(".spkc-card .spkc-prompt-zone");
    const sub = z ? z.querySelector(".spkc-blind-sub") : null, koEl = z ? z.querySelector(".spkc-blind-ko") : null;
    if (sub && koEl) {
      sub.textContent = "⚡ 이 상황에서 뭐라고 말할까요?";
      koEl.textContent = it.sit_ko;
      koEl.classList.add("is-sit");
      if (it.say_ko) koEl.after(el("div", { class: "spkc-sit-say" }, el("b", {}, "말할 내용"), el("span", {}, it.say_ko)));
      // 영어 순서 줄(「나는 → 없어요 → 시간이」)은 한국어 문장을 그대로 알려 주는 셈이라 상황 문제에서는 가림(정답 쪽에는 그대로 나옴)
      z.querySelector(".spkc-blind-box .spkc-ord")?.remove();
    }
  } else if (it.cold && B.mode === "main") {
    const own = it.old ? { pattern: it.pat, pattern_ko: it.pat_ko } : CR.plan;
    const cue = patCue(it.ja, it.ko, own);
    // 문형 뜻은 앞 수업 문형이 섞여 있을 때만(오늘 문형뿐이면 다 같은 뜻). 짝 문형 가운데 어느 쪽인지는 늘 알려 줌
    // 한국어 문장 바로 위(단계 이름표 아래)에 둠: 카드 맨 위에 두면 문장과 멀어서 눈에 안 들어옴
    if (cue && (cue.tag === "문형" || B.items.some((x) => x.old))) body.querySelector(".spkc-card .spkc-prompt-zone .spkc-badge")?.after(patChip(cue, true));
  }
  // 사슬의 2번째 문장부터: 카드 맨 위에 앞 문장과 「무엇을 바꿀지」를 보여 줌(영어 답은 가려져 있음)
  if (inChain && it.stepNo > 1) {
    body.querySelector(".spkc-card .spkc-prompt-zone")?.prepend(el("div", { class: "spkc-top-slot" },
      el("div", { class: "les-rungs" }, el("div", {}, "앞 문장: " + it.prev)),
      it.change ? el("div", { class: "chain-change" }, el("span", {}, "바꿀 것"), el("b", {}, fixEnGenderKo(it.ja, it.change))) : null));
  }
}

async function gradeNow(body, items, mergeOpts = null) {
  put(body, el("div", { class: "card" }, thinkingEl(mergeOpts ? "보충 시험 결과를 합산하는 중" : "엄격하게 채점하는 중")));
  try {
    const r = await api("/api/course/grade", { method: "POST", body: JSON.stringify({ items, day: CR.day }) });
    if (mergeOpts?.mergeIdx && Array.isArray(mergeOpts.baseGraded)) {
      const rank = { wrong: 0, awkward: 1, ok: 2 };
      const merged = mergeOpts.baseGraded.map((x) => ({ ...x }));
      mergeOpts.mergeIdx.forEach((origIdx, k) => {
        const nx = r.results[k];
        if (!nx) return;
        const prev = merged[origIdx];
        if (!prev || (rank[nx.verdict] ?? 0) >= (rank[prev.verdict] ?? 0)) {
          merged[origIdx] = { ...nx, _retryOk: nx.verdict === "ok" && prev?.verdict !== "ok" };
        }
        if (nx.verdict === "ok" && prev?.verdict !== "ok") addScore(10);
        else if (nx.verdict === "awkward" && prev?.verdict === "wrong") addScore(5);
      });
      CR.graded = merged;
      CR.testRetry = null;
      if (r.results.some((x) => x.verdict === "ok")) passFx();
      saveCR();
      if (CR.pkg.test) {
        const run = CR;
        patLog(mergeOpts.mergeIdx.map((origIdx, k) => ({
          d: (CR.pkg.drills || [])[origIdx]?.d || patDayOf(items[k]?.expected || ""),
          ok: r.results[k]?.verdict === "ok",
          ja: items[k]?.expected || "",
        }))).then((done) => { if (done && CR === run) { CR.patLogged = true; saveCR(); if (currentView === "course" && CR.graded && !CR.redo) renderCourse(); } });
      }
      renderCourse();
      return;
    }
    CR.graded = r.results;
    if (r.results.some((x) => x.verdict === "ok")) passFx();
    r.results.forEach((x, i) => addScore(x.verdict === "ok" ? 10 : x.verdict === "awkward" ? 5 : 0) || ((CR.answers[i]?.sec ?? 99) <= TEST_SEC && x.verdict !== "wrong" ? addScore(3) : 0));
    saveCR();
    // 주간 시험: 문제마다 어느 문형이 맞고 틀렸는지 장부에 적음(틀린 문형이 다음 수업 마무리에 다시 나오게)
    if (CR.pkg.test) {
      const run = CR;
      patLog(items.map((it, i) => ({ d: (CR.pkg.drills || [])[i]?.d || patDayOf(it.expected), ok: r.results[i]?.verdict === "ok", ja: it.expected })))
        .then((done) => { if (done && CR === run) { CR.patLogged = true; saveCR(); if (currentView === "course" && CR.graded && !CR.redo) renderCourse(); } });
    }
    renderCourse();
  } catch (e) { put(body, el("div", { class: "err-msg" }, e.message), el("button", { class: "primary", onclick: () => gradeNow(body, items, mergeOpts) }, "다시 채점")); }
}

function showGraded(body, items, isTest) {
  const g = CR.graded;
  if (CR.redo && CR.redo.i < CR.redo.q.length) return redoCard(body, items);
  body.className = "";
  const pts = g.reduce((n, x) => n + (x.verdict === "ok" ? 1 : x.verdict === "awkward" ? 0.5 : 0), 0);
  const pct = Math.round((pts / g.length) * 100);
  const pass = pct >= 70;
  const V = { ok: ["⭕", "v-ok"], awkward: ["△", "v-mid"], wrong: ["❌", "v-bad"] };
  const wrongIdx = items.map((it, i) => (g[i]?.verdict !== "ok" && it.kind !== "ja2ko" ? i : -1)).filter((i) => i >= 0);
  // 시험 도중 그 자리에서 다시 말해 맞힌 문장(CR.tfixed)은 여기서 또 시키지 않음(같은 문장을 다시 시키는 장치는 한 겹만)
  const redone = CR.redo?.done || { ...(CR.tfixed || {}) };
  const left = wrongIdx.filter((i) => !redone[i]);
  const restartFullTest = async () => {
    // 예전 방식으로 만든 시험(새로 지은 문장)은 이번 주에 말해 본 문장으로 다시 만들어서 봄(154). 못 만들면 같은 문제로 다시.
    // 서버가 그렇게 낼 줄 알 때만(fromWeekOk) 다시 만들라고 함: 모르는 서버에 시키면 또 새로 지은 문장이 나옴
    const day = CR.day;
    if (!CR.pkg.fromWeek && !CR.fwNo) {
      put(body, el("div", { class: "card" }, thinkingEl("시험을 준비하는 중")));
      try {
        let r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day }) });
        if (r.fromWeekOk && !r.pkg?.fromWeek) {
          put(body, el("div", { class: "card" }, thinkingEl("이번 주에 말해 본 문장으로 시험을 다시 만드는 중 (20초쯤)")));
          r = await api("/api/course/package", { method: "POST", body: JSON.stringify({ n: day, regen: true }) });
        }
        if (!CR || CR.day !== day) return;
        if (r.pkg?.fromWeek) {
          CR = { key: S.course.key, day, step: 0, score: 0, pkg: r.pkg, review: r.review, plan: r.plan, i: 0, answers: [], graded: null, sv: 3 };
          saveCR(); renderCourse();
          return;
        }
        if (r.fromWeekOk) CR.fwNo = true;
      } catch (e) { if (!CR || CR.day !== day) return; }
    }
    CR.i = 0; CR.answers = []; CR.graded = null; CR.testRetry = null; CR.redo = null; CR.tfix = null; CR.tfixed = null; CR_TEST_AUTO = true; saveCR(); renderCourse();
  };
  const startRetryWrong = () => {
    CR.testRetry = { q: [...wrongIdx], at: 0, prevGraded: g.map((x) => ({ ...x })) };
    CR.graded = null; CR.redo = null; CR.tfix = null; CR.tfixed = null;
    CR_TEST_AUTO = true;
    saveCR();
    renderCourse();
  };
  put(body,
    el("div", { class: "card" }, el("div", { class: "report-top" }, el("div", { class: `stamp txt ${pct >= 90 ? "g-S" : pct >= 70 ? "g-A" : "g-C"}` }, `${pct}`),
      el("div", {}, el("div", { class: "big" }, `${pct}점`), el("div", { class: "sub" }, isTest ? (pass ? "통과! 다음 주가 열려요." : "70점까지 조금 모자라요. 틀린 문제만 보충 시험으로 합산 통과하거나, 틀린 문형을 챙겨서 바로 다음 주로 넘어갈 수 있어요.") : "틀린 문장은 약점 노트에 담았어요.")))),
    isTest && CR.patLogged && wrongIdx.length ? el("div", { class: "note tip", style: "margin:0 0 8px" }, "틀린 문형은 다음 수업 마무리와 복습함에 자동으로 다시 나와요. 두 번 이어 맞히면 빠져요.") : null,
    isTest && !pass && wrongIdx.length
      ? el("button", { class: "primary", style: "width:100%;margin-bottom:8px", onclick: startRetryWrong }, `🔁 틀린 ${wrongIdx.length}문제만 보충 시험 보기 (합산 70점 통과)`)
      : null,
    left.length ? el("button", { class: isTest && !pass ? "secondary" : "primary", style: "width:100%;margin-bottom:8px", onclick: () => { CR.redo = { q: [...left], i: 0, tries: {}, done: redone }; saveCR(); renderCourse(); } }, isTest && !pass ? `🗣️ 틀린 문장 ${left.length}개 먼저 연습하기` : `🔁 틀린 문장 ${left.length}개 다시 말하기`) : wrongIdx.length ? el("div", { class: "note good", style: "margin-bottom:10px" }, "틀린 문장을 모두 다시 말해 맞혔어요 👏") : null,
    items.map((it, i) => {
      const x = g[i] || {};
      const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => speak(x.fix || it.expected, { btn: sp });
      return el("div", { class: "card q" }, el("div", { class: "q-t" }, `${(V[x.verdict] || ["?"])[0]}${x._retryOk ? " (보충 통과)" : redone[i] ? " → 🔁⭕" : ""} ${it.prompt}`),
        el("div", { class: "note", lang: LANG }, "내 답: " + (CR.answers[i]?.said || "(무응답)") + (CR.answers[i]?.pass ? " (잘못 들은 것으로 넘김)" : "")),
        el("div", { class: "model", lang: LANG }, x.fix || it.expected, " ", sp), x.why_ko ? el("div", { class: "note tip" }, x.why_ko) : null);
    }),
    isTest && !pass
      ? el("div", { style: "margin-top:8px" },
          el("button", { class: "secondary", style: "width:100%", onclick: nextStep }, "▶ 틀린 문형 챙겨서 다음 주로 넘어가기"),
          el("div", { style: "text-align:center;margin-top:8px" },
            el("button", { type: "button", class: "spkc-foot-link", onclick: restartFullTest }, `전체 ${items.length}문제 처음부터 다시 보기`)))
      : el("button", { class: left.length ? "secondary" : "primary", style: "width:100%;margin-top:8px", onclick: nextStep }, left.length ? "다시 말하기 건너뛰고 다음" : "다음"));
}

// 채점 뒤 「틀린 문장 다시 말하기」: 고친 문장을 짧은 묶음부터 한 묶음씩 늘려 가며 보고 따라 말하고, 마지막에만 가리고 전체를 말함(growPractice, 152).
// 예전에는 고친 문장을 한 번 보여 주고 곧바로 가린 채 전체를 말하게 했음. 틀리면 그 자리에서 보면서 다시 말하기만(끝에서 또 나오지 않음)
function redoCard(body, items) {
  clearTimeout(CR_LES_TIMER);
  const R2 = CR.redo;
  const at = R2.i, i = R2.q[at], it = items[i], g = CR.graded[i] || {};
  const model = g.fix || it.expected;
  const modelReading = g.fix_reading || it.reading || "";
  const halt = () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } };
  const go = (n) => { halt(); R2.i = Math.max(0, n); delete R2.goAt; saveCR(); renderCourse(); };
  const mine = CR.answers[i]?.said || "";
  const last = at + 1 >= R2.q.length;
  const head = el("div", { class: "les-head" },
    el("div", { class: "les-formula" }, el("b", {}, "틀린 문장 다시 말하기"), el("span", {}, `${at + 1} / ${R2.q.length}`)),
    el("div", { class: "les-dots" }, R2.q.map((_, j) => el("i", { class: j < at ? "ok" : j === at ? "now" : "" }))));
  body.className = "step-fill-body les-fill";
  // 1단계: 틀린 이유 설명을 먼저 천천히 읽고, 사용자가 직접 🎤를 눌러야 다시 말하기 시작(자동 넘김 없음, #157)
  if (R2.goAt !== at) {
    const startPractice = () => { halt(); R2.goAt = at; saveCR(); renderCourse(); };
    const guide = el("div", { class: "les-guide" },
      el("span", { class: "les-tag" }, "어디가 달랐나"),
      el("p", {}, g.why_ko || "정답 문장과 내 답을 비교해 본 뒤, 🎤를 눌러 다시 말해 보세요.",
        mine ? el("span", { class: "les-mine", lang: LANG }, "내 답: " + mine) : null));
    const nav = el("div", { class: "les-nav" },
      el("button", { type: "button", disabled: at === 0, onclick: () => go(at - 1) }, "‹ 이전 문장"),
      el("button", { type: "button", onclick: () => go(at + 1) }, last ? "결과로 ›" : "다음 문장 ›"));
    const sent = el("div");
    if (!mine) mountKaraoke(sent, model, { reading: modelReading, maskMode: "open" }).revealAll(false);
    const res = speakResultCard({
      ok: false,
      label: R2.done?.[i] ? "✓ 다시 말하기 완료 · 설명 확인" : "설명을 읽고 🎤를 눌러 다시 말하기",
      target: model,
      main: mine ? pronDiff(model, mine, modelReading).node : sent,
      notes: el("div", { class: "spkc-res-ko" }, it.prompt),
      heard: mine ? "내 말: " + mine : "",
      onRetry: startPractice,
      onNext: () => go(at + 1),
      nextTitle: last ? "결과 보기" : "다음 문장",
    });
    put(body, head, guide, res, nav);
    speak(model);
    return;
  }
  const split = growParts(model, modelReading).groups.length > 1;
  const backToExplain = () => { halt(); delete R2.goAt; saveCR(); renderCourse(); };
  const guide = el("div", { class: "les-guide" },
    el("span", { class: "les-tag" }, split ? "조금씩 늘려 말하기" : "다시 말하기"),
    el("p", {}, g.why_ko || (split ? "앞에서부터 조금씩 늘려 가며 따라 말해요. 마지막에만 가리고 전체를 말해요." : "먼저 보면서 따라 말하고, 그다음에 가리고 말해요."),
      mine ? el("span", { class: "les-mine", lang: LANG }, "내 답: " + mine) : null));
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", onclick: backToExplain }, "‹ 설명 다시 보기"),
    el("button", { type: "button", onclick: () => go(at + 1) }, last ? "결과로 ›" : "다음 문장 ›"));
  growPractice(body, {
    target: model, reading: modelReading, ko: it.prompt, pre: [head, guide], post: [nav], base: 75,
    onFinish: (q) => {
      const ok = q.ok, said = q.said;
      const markDone = () => { if (!R2.done[i]) { R2.done[i] = true; addScore(3); } };
      if (ok) { passFx(); addSpokenCount(1); markDone(); }
      else speak(model);
      R2.tries[i] = (R2.tries[i] || 0) + 1;
      saveCR();
      const sent = el("div");
      mountKaraoke(sent, model, { reading: modelReading, maskMode: "open" }).revealAll(ok);
      const res = speakResultCard({
        ok,
        label: ok ? "✓ 좋아요! ▶를 눌러 다음으로" : said ? (q.why || "다시 확인") : "정답",
        target: model,
        main: ok || !said ? sent : pronDiff(model, said, modelReading).node,
        notes: el("div", { class: "spkc-res-ko" }, it.prompt),
        heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
        said, reading: modelReading, native: { alive: () => !!body.querySelector(".spkc-result") },
        onNext: () => go(at + 1),
        onRetry: q.retry,
        misLink: !ok && said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { passFx({ vol: 0.1 }); addSpokenCount(1); markDone(); saveCR(); go(at + 1); } }, "맞게 말했는데 잘못 들었어요") : null,
        onTouch: () => clearTimeout(CR_LES_TIMER),
        nextTitle: last ? "결과 보기" : "다음 문장",
      });
      put(body, head, guide, res, nav);
    },
  });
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
// 회화·별표 등에서 넘어온 긴 통문장 여부: 백지 암기 금지 → 문장 뼈대 빈칸(cloze) + 뜻이 통하는 다른 표현(altCard) 인정 대상
function isLongSentenceCard(text, kind = "") {
  const t = String(text || "").trim();
  if (!t) return false;
  if (LANG === "en") {
    const wc = t.split(/\s+/).length;
    return wc >= 6 || (kind === "sentence" && wc >= 5);
  }
  const len = normJaStr(t).length;
  return len >= 13 || (kind === "sentence" && len >= 10);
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
      list.map((w, i) => { const a = CR.answers[i] || {}; return el("div", { class: "hard-item" }, el("span", {}, a.grade === "hard" ? "🤔" : a.ok ? "⭕" : a.fixed ? "🔁" : "❌"), el("b", { lang: LANG }, w.ja), el("span", { class: "mn" }, w.meaning_ko)); }),
      el("button", { class: "primary", style: "margin-top:12px", onclick: nextStep }, "다음 단계 ▶"));
    return;
  }
  const at = CR.i, idx = CR.queue[at], w = list[idx];
  const tries = CR.tries[idx] || 0;
  // 앞 수업의 문형 문장(w.pat = 그 수업의 문형, 154): 길이와 상관없이 뜻만 보고 말함. 빈칸으로 내면 문형 꼬리가 그대로 보여서 문형을 떠올리는 연습이 안 됨
  const patKeys = w.pat ? extractPatternKeys(w.pat) : [];
  const useCloze = hasWordInExample(w.example_ja, w.ja);
  const isLongSent = !useCloze && !w.pat && isLongSentenceCard(w.ja, w.kind);
  const target = useCloze ? w.example_ja : w.ja;
  const targetRd = useCloze ? "" : jaRd(w.reading);
  const retry = !!CR.revRetry;
  const mode = retry ? "open" : (useCloze || isLongSent) ? "cloze" : "blind";
  const again = at >= list.length;
  const onRev = () => CR && currentView === "course" && !COURSE_AWAY && stepsOf()[CR.step]?.[0] === "review" && CR.i === at + 1;
  const go = (n) => { halt(); CR.i = Math.max(0, n); CR.revRetry = false; saveCR(); renderCourse(); };
  const head = el("div", { class: "les-head" },
    el("div", { class: "les-formula" }, el("b", {}, again ? "틀린 것 다시" : "복습"), el("span", {}, `${Math.min(at + 1, CR.queue.length)} / ${CR.queue.length}${w.from ? " · " + w.from : ""}`)),
    el("div", { class: "les-dots" }, CR.queue.map((_, j) => el("i", { class: j < at ? "ok" : j === at ? "now" : "" }))));
  const guide = el("div", { class: "les-guide" },
    el("span", { class: "les-tag" }, retry ? "보고 다시 말하기" : useCloze ? "빈칸 채워 말하기" : isLongSent ? "핵심 빈칸 채워 말하기" : "뜻 보고 말하기"),
    el("p", {}, retry ? "문장을 보고 따라 말해 보세요." : useCloze ? "빈칸의 말을 떠올려서 문장 전체를 말해 보세요." : isLongSent ? "문장 뼈대를 보며 빈칸을 채워 말해 보세요." : `뜻을 보고 ${LNAME}로 말해 보세요.`));
  const nav = el("div", { class: "les-nav" },
    el("button", { type: "button", disabled: at === 0, onclick: () => go(at - 1) }, "‹ 이전"),
    el("button", { type: "button", onclick: () => go(at + 1) }, "건너뛰기 ›"));
  // 빈칸 문장이 나온 카드는 문장 전체를 말해야 통과(126). 전에는 빈칸의 말만 해도 통과였음(사용자 지적 12/7)
  const okOf = (t) => (useCloze ? judgeSpeech(w.example_ja, t, "", 72).ok : judgeSpeech(w.ja, t, jaRd(w.reading), 70).ok);
  body.className = "step-fill-body les-fill";
  const micCard = speakDrillCard({
    target,
    reading: targetRd,
    ko: useCloze ? (w.example_ko || w.meaning_ko) : w.meaning_ko,
    koOrder: useCloze ? enOrdOf(w.example_ja) : "",
    maskMode: mode,
    forceBlank: useCloze ? w.ja : "",
    keys: useCloze ? [w.ja] : patKeys,
    limit: 0,
    cleanStage: true,
    autoPlayAudio: false,
    autoMic: retry,
    quietStop: 2600,
    passCheck: okOf,
    onDone: (said, sec) => {
      const ok = okOf(said);
      if (ok) { passFx(); addSpokenCount(1); }
      CR.tries[idx] = tries + 1;
      if (!tries) { CR.answers[idx] = { said, sec, ok }; if (ok) addScore(5 + (sec <= 3 ? 3 : 0)); if (w.pat && w.d) patLog([{ d: w.d, ok, ja: w.ja }]); if (w.weakId) weakRvLog(w.weakId, ok); }
      else if (ok) { (CR.answers[idx] ||= { said, sec, ok: false }).fixed = true; addScore(3); }
      const willRetry = !ok && tries + 1 < 3;
      if (willRetry) CR.queue.push(idx); // 틀리면 끝에 한 번 더
      CR.i = at + 1; CR.revRetry = false; saveCR();
      const sent = el("div");
      mountKaraoke(sent, target, { reading: targetRd, keys: useCloze ? [w.ja] : [], maskMode: "open" }).revealAll(ok);
      const revHold = ok && passHold(target, said, targetRd);
      const revRateAutoMs = revHold ? 0 : ok && !tries && rvAutoNextOn() ? 3200 : ok && tries ? 2200 : 0;
      if (ok) nativeThenNext(target, { minMs: revRateAutoMs, alive: () => onRev() && !!resCard?.isConnected, next: () => renderCourse(), hold: !revRateAutoMs });
      else speak(target);
      const unqueue = () => { if (willRetry && CR.queue[CR.queue.length - 1] === idx) CR.queue.pop(); };
      const markRevMisheard = () => {
        halt(); unqueue();
        if (!tries) { CR.answers[idx] = { said, sec, ok: true, grade: "good" }; addScore(5); if (w.pat && w.d) patLog([{ d: w.d, ok: true, grade: "good", recheck: true, ja: w.ja }]); if (w.weakId) weakRvLog(w.weakId, true, "good", true); }
        else { (CR.answers[idx] ||= { said, sec, ok: false }).fixed = true; addScore(3); }
        passFx({ vol: 0.1 }); addSpokenCount(1); saveCR(); renderCourse();
      };
      let revRateBar = null;
      if (ok && !tries) {
        revRateBar = rvGradeBar(w, {
          current: "good",
          autoMs: revRateAutoMs,
          labels: [
            { g: "again", ico: "🎲", title: "우연히 맞힘", sub: "끝에 한 번 더 · 내일" },
            { g: "hard", ico: "🤔", title: "애매해요", sub: "끝에 한 번 더 · 짧게" },
            { g: "good", ico: "✨", title: "확실해요", sub: "통과" },
          ],
          onPick: (g) => {
            clearTimeout(CR_LES_TIMER);
            if (g === "good") { halt(); renderCourse(); return; }
            CR.answers[idx] = { ...(CR.answers[idx] || { said, sec }), ok: g !== "again", grade: g };
            CR.queue.push(idx);
            if (w.pat && w.d) patLog([{ d: w.d, ok: g !== "again", grade: g, recheck: true, ja: w.ja }]);
            if (w.weakId) weakRvLog(w.weakId, true, g, true);
            if (!w.pat && !w.weakId && w.ja) {
              api("/api/review/answer", { method: "POST", body: JSON.stringify({ text: w.ja, ok: g !== "again", grade: g }) }).catch(() => {});
            }
            saveCR();
            toast(g === "again" ? "🎲 우연히 맞힘 · 끝에 한 번 더 & 내일 복습해요" : "🤔 애매함 · 끝에 한 번 더 & 짧은 간격으로 복습해요");
            halt();
            renderCourse();
          },
        });
      }
      const chunkOpts = !ok && said ? splitJaChunkOptions(target, targetRd) : [];
      const runChunks = () => {
        halt(); unqueue();
        chunkPractice(body, {
          target, reading: targetRd, ko: useCloze ? (w.example_ko || w.meaning_ko) : w.meaning_ko, chunkOpts, pre: [head, guide], post: [nav], base: 70,
          onExit: () => { halt(); renderCourse(); },
          onFinish: (q) => {
            if (q.ok) {
              passFx({ vol: 0.1 }); addSpokenCount(1);
              (CR.answers[idx] ||= { said: q.said, sec, ok: false }).fixed = true; addScore(3); saveCR();
            }
            const s2 = el("div");
            mountKaraoke(s2, target, { reading: targetRd, keys: useCloze ? [w.ja] : [], maskMode: "open" }).revealAll(q.ok);
            put(body, head, guide, speakResultCard({
              ok: q.ok, label: q.ok ? "✓ 이어서 통과!" : (q.why || "통째로 다시 말하거나 넘어갈 수 있어요"), target,
              main: q.ok || !q.said ? s2 : el("div", {}, chunkWobbleNote(q.parts || chunkOpts[0]?.parts, q.wobbly), pronDiff(target, q.said, targetRd).node),
              notes: w.meaning_ko ? el("div", { class: "spkc-res-ko" }, w.meaning_ko) : null,
              heard: q.ok ? "" : q.said ? "내 말: " + q.said : "",
              said: q.said, reading: targetRd, native: { alive: onRev },
              onNext: () => { halt(); renderCourse(); },
              onRetry: q.retryFull,
              misLink: !q.ok && q.said ? el("button", { type: "button", class: "spkc-foot-link", onclick: markRevMisheard }, "맞게 말했는데 잘못 들었어요") : null,
              extra: !q.ok ? el("button", { type: "button", class: "spkc-foot-link", style: "margin-top:2px", onclick: q.retryChunks }, "✂️ 토막부터 다시 연습하기") : null,
              onTouch: () => clearTimeout(CR_LES_TIMER),
            }), nav);
          },
        });
      };
      const revMix = !ok && w.pat ? patMixNote(target, said, w.pat_ko ? { pattern: w.pat, pattern_ko: w.pat_ko } : null) : "";
      let resCard = null;
      const altEl = !ok && said && isLongSent
        ? altCard(target, said, w.meaning_ko || "", (v) => {
            if (v !== "ok_alt") return;
            unqueue();
            if (!tries) { if (!CR.answers[idx]?.ok) { CR.answers[idx] = { said, sec, ok: true }; addScore(5); addSpokenCount(1); } }
            else if (!CR.answers[idx]?.fixed) { (CR.answers[idx] ||= { said, sec, ok: false }).fixed = true; addScore(3); addSpokenCount(1); }
            saveCR();
            passFx({ vol: 0.1 });
            if (resCard?.isConnected) {
              resCard.classList.remove("is-bad"); resCard.classList.add("is-ok");
              const pill = resCard.querySelector(".spk-pill");
              if (pill) { pill.className = "spk-pill ok"; pill.textContent = "✓ 통하는 다른 표현이에요"; }
            }
          }, true)
        : null;
      const chunkBtn = chunkOpts.length ? el("button", { type: "button", class: "tool chunk-pick-btn", style: "margin-top:4px", onclick: runChunks }, "✂️ 나눠서 말하기") : null;
      const extraSlot = (altEl || chunkBtn) ? el("div", { class: "chunk-extra-slot" }, chunkBtn, altEl) : null;
      resCard = speakResultCard({
        ok,
        label: ok ? "✓ 좋아요!" : revMix ? "문형이 달라요" : said ? "다시 확인" : "정답",
        target,
        top: isLongSent || w.pat ? null : el("div", { class: "spkc-top-slot" }, el("div", { class: "vb-word-chip" }, el("span", { class: "vbw-tag" }, "오늘의 말"), el("b", {}, w.ja), el("span", { class: "vbw-m" }, w.meaning_ko))),
        main: ok || !said ? sent : pronDiff(target, said, targetRd).node,
        notes: (useCloze && w.example_ko) || ((isLongSent || w.pat) && w.meaning_ko)
          ? el("div", {}, el("div", { class: "spkc-res-ko" }, useCloze ? w.example_ko : w.meaning_ko), revMix ? el("div", { class: "pat-mix" }, revMix.replace("문형이 달라요. ", "")) : null) : null,
        heard: ok ? "" : said ? "내 말: " + said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
        said, reading: targetRd,
        onNext: () => { halt(); renderCourse(); },
        // 바로 다시 말하기: 기본은 통째로 다시 말하기(나눠 말하기는 아래 ✂️ 버튼으로 선택)
        onRetry: () => { halt(); unqueue(); CR.i = at; CR.revRetry = true; saveCR(); renderCourse(); },
        misLink: revRateBar || (!ok && said ? el("button", { type: "button", class: "spkc-foot-link", onclick: markRevMisheard }, "맞게 말했는데 잘못 들었어요") : null),
        extra: extraSlot,
        onTouch: () => { clearTimeout(CR_LES_TIMER); revRateBar?.stopAuto?.(); },
      });
      put(body, head, guide, resCard, nav);
    },
  });
  if (w.pat && w.pat_ko && !retry) { const cue = patCue(w.ja, w.meaning_ko, { pattern: w.pat, pattern_ko: w.pat_ko }); if (cue) micCard.querySelector(".spkc-prompt-zone .spkc-blind-box")?.before(patChip(cue, true)); }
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
        w.reading ? el("div", { class: "spk-reading" }, jaPitchNode(w.ja, w.reading)) : null,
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
      list.map((w, i) => { const a = CR.answers[i] || {}; return el("div", { class: "hard-item" }, el("span", {}, a.ok ? "⭕" : a.fixed ? "🔁" : "❌"), el("b", { lang: LANG }, w.ja), el("span", { class: "rd" }, jaPitchNode(w.ja, w.reading, { compact: true })), el("span", { class: "mn" }, w.meaning_ko)); }),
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
    // 빈칸 문장이 나온 카드는 문장 전체를 말해야 통과(126). 전에는 빈칸의 말만 해도 통과였음(사용자 지적 12/7)
    const jgWord = useCloze ? { ok: false, pct: 0 } : judgeSpeech(w.ja, said, w.reading || "", 70);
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
      w.reading ? el("div", { class: "spk-reading" }, jaPitchNode(w.ja, w.reading)) : null,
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
              (!ok || jg.pct < 100) && said ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): " + said) : !ok ? el("div", { class: "note", lang: LANG, style: "text-align:center" }, "내 말(인식): (무응답)") : null,
              !ok ? el("div", { style: "margin:6px 0 2px;text-align:center" }, repStatus) : null,
              !ok ? repBtn : el("div", { style: "text-align:center;margin-top:4px" }, repBtn),
              !ok && said ? altBtn(() => altCard(it.expected, said, it.prompt, (v) => {
                if (v !== "ok_alt") return;
                CR.answers[CR.i] = { said, sec, ok: true };
                addScore(6); addSpokenCount(1); saveCR(); passFx({ vol: 0.12 });
              })) : null,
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
  TOEIC_CLOCK = T;
  const tickTimer = () => {
    if (QF) return; // 말 찾기를 보는 동안은 시계를 멈춤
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
          el("button", { class: "secondary", onclick: nextStep }, "다음 단계로 →")));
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
        el("button", { class: "primary", style: "margin-top:0", onclick: nextStep }, `다음: ${nextStepName()} ▶`)));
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
    CR.qaRetry = false;
    saveCR();
    renderCourse();
  };

  const enFnd = isEnFoundation();

  // ---------- 화면 1: 원어민 질문 듣기 (모바일 1화면 최적화 — 군더더기 제거 & 글자 잘림 ZERO!) ----------
  if (phase === "ask") {
    // 처음 듣는 질문은 다 듣고 나면 저절로 대답 화면으로 가서 마이크가 켜짐(「대답하기」를 누르지 않아도 됨).
    // 다시 듣기·느리게를 누르거나 「‹ 질문」으로 돌아온 경우에는 넘기지 않고 기다림
    let autoLive = CR.qaSeen !== CR.i;
    const askAgain = (slowMode = false) => {
      autoLive = false;
      cf.setMood("ask", "speaking");
      speak(q.q_ja, { slow: slowMode, onEnd: () => cf.setMood("listen", "") });
    };
    const cf = coachVideoFrame({
      coach,
      mood: "ask",
      variant: "call",
      subJa: q.q_ja,
      subKo: fixEnGenderKo(q.q_ja, q.q_ko),
      maskedSub: !showSub, // 먼저 귀로 듣게: 자막을 가리는 설정이면 질문 글과 뜻도 가려 둠(누르면 보임)
      onReplay: () => askAgain(false),
      onSwitchCoach: () => askAgain(false),
    });
    const qIdx = CR.i;
    setTimeout(() => {
      const here = () => currentView === "course" && !COURSE_AWAY && CR?.i === qIdx && (CR?.qaPhase || "ask") === "ask" && stepsOf()[CR.step]?.[0] === "qa" && cf.el.isConnected;
      if (!here()) return;
      if (!autoLive) { askAgain(false); return; }
      cf.setMood("ask", "speaking");
      speak(q.q_ja, { onEnd: () => {
        cf.setMood("listen", "");
        if (!autoLive || !here()) return;
        CR.qaSeen = qIdx; CR.qaPhase = "answer"; CR.qaAuto = true; saveCR(); renderCourse();
      } });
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
          el("span", {}, fixEnGenderKo(q.model_ja, q.hint_ko, { hintIfMissing: true }) || "질문을 잘 듣고 대답해 보세요"))),
      el("div", { class: "row-btns step-bottom-bar qa-ask-bar" },
        el("button", { class: "secondary qa-sm-btn", onclick: () => askAgain(true) }, "🐢 느리게"),
        el("button", { class: "secondary qa-sm-btn", onclick: () => askAgain(false) }, "🔊 다시"),
        el("button", { class: "primary qa-go-btn", style: "margin-top:0", onclick: () => { stopSpeak(); CR.qaPhase = "answer"; saveCR(); renderCourse(); } }, "🎙 대답하기 ▶")));
    body.querySelector(".qa-ask-bar")?.addEventListener("pointerdown", () => { autoLive = false; CR.qaSeen = CR.i; });
    return;
  }

  // ---------- 화면 2: 내 대답 화면 (질문 전체 표시 + 군더더기 제거 + 1화면 집중 스피킹!) ----------
  // 방식 고르기(보고 말하기·빈칸·백지)는 없앰: 처음엔 핵심 말을 가린 빈칸, 틀려서 다시 말할 땐 문장을 보여 줌
  const qaRetry = !!CR.qaRetry;
  const qaAuto = !!CR.qaAuto;
  CR.qaAuto = false; CR.qaSeen = CR.i;
  const maskPref = qaRetry ? "open" : "cloze";
  const qStrip = el("div", { class: "qa-q-strip" },
    el("button", { type: "button", class: "qa-q-back", onclick: () => { stopSpeak(); if (rec) { try { rec.abort(); } catch {} } CR.qaPhase = "ask"; saveCR(); renderCourse(); } }, "‹ 질문"),
    el("button", { type: "button", class: "qa-q-txt", onclick: () => speak(q.q_ja, { slow: false }) },
      showSub ? el("b", { lang: LANG }, q.q_ja) : el("b", {}, "질문 다시 듣기"),
      showSub && q.q_ko ? el("span", {}, fixEnGenderKo(q.q_ja, q.q_ko)) : null),
    el("button", { type: "button", class: "vl-sp", title: "질문 다시 듣기", onclick: () => speak(q.q_ja, { slow: false }) }, "🔊"));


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
      quietStop: 2800,
      canPrev: CR.i > 0,
      autoMic: qaAuto || qaRetry,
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
          speak(q.model_ja, { onEnd: () => { if (nextBtn.isConnected) speak(q.reaction_ja, { onEnd: () => { cfReact.setMood("smile", ""); setTimeout(() => autoNext(700), 0); } }); } });
        } else {
          speak(q.model_ja, { onEnd: () => { if (ok) autoNext(700); } });
        }

        const doneSent = el("div");
        if (ok) {
          const dk = mountKaraoke(doneSent, q.model_ja, { reading: q.model_reading || "", keys: patKeys, maskMode: "open" });
          dk.revealAll(true);
        }
        const sp = el("button", { class: "tool" }, "🔊 모범 답변"); sp.onclick = () => speak(q.model_ja, { btn: sp });
        const retryBtn = el("button", { class: "secondary", onclick: () => { stopSpeak(); stopMyAudio(); CR.qaPhase = "answer"; CR.qaRetry = true; saveCR(); renderCourse(); } }, "↺ 다시 대답");
        const nextBtn = el("button", { class: "primary", style: "margin-top:0", onclick: () => { clearTimeout(CR_LES_TIMER); stopSpeak(); stopMyAudio(); CR.i++; CR.qaPhase = "ask"; CR.qaRetry = false; saveCR(); renderCourse(); } }, CR.i + 1 < list.length ? "다음 질문 ▶" : "오늘 정리 ▶");
        // 맞히면 맞장구를 다 듣고 저절로 다음 질문으로. 결과를 더 보려고 화면을 건드리면 멈춤
        let touched = false;
        const autoNext = (ms) => { if (!ok || touched || passHold(q.model_ja, said, q.model_reading || "")) return; clearTimeout(CR_LES_TIMER); CR_LES_TIMER = qfLater(() => { if (nextBtn.isConnected && currentView === "course" && !COURSE_AWAY) nextBtn.click(); }, ms); };

        body.className = "";
        put(body,
          cfReact.el,
          el("div", { class: "card spk-card qa-react-card" },
            el("div", { class: "spk-top" },
              el("span", { class: "spk-stage-tag" }, `일치 ${jg.pct}%`),
              el("span", { class: "spk-pill " + (ok ? "ok" : "bad") }, ok ? "✓ 자연스러워요" : "다시 확인"),
              starBtn({ text: q.model_ja, reading: q.model_reading || "", meaning_ko: q.hint_ko || "", kind: "sentence" })),
            ok && !passHold(q.model_ja, said, q.model_reading || "") ? el("div", { class: "spk-stage", style: "min-height:48px;padding:8px 0" }, doneSent) : pronDiff(q.model_ja, said, q.model_reading || "").node,
            useNoteEl(q.model_ja, said),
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
            }, true) : null),
          el("div", { class: "row-btns step-bottom-bar" }, retryBtn, nextBtn));
        [...body.children].forEach((ch) => { if (!ch.contains(nextBtn)) ch.addEventListener("pointerdown", () => { touched = true; clearTimeout(CR_LES_TIMER); }); });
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
      bqDayEntry(S.course.plan[day - 1]?.pattern),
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
  return el("div", { class: "seg-sw" }, [["listen", "🎧 듣기"], ["read", "📖 읽기"], ["write", "✍️ 쓰기"]].map(([k, t]) =>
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
const LA = { id: null, sig: null, url: null, blob: null, clipUrl: null, baseTime: 0, marks: null, loading: null, failed: null, el: null, timer: null, stopAt: null, onLine: null };
const audioEl = () => (LA.el ||= Object.assign(new Audio(), { preload: "auto" }));
function b64Blob(b64) { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: "audio/mpeg" }); }
// 기존 캐시 MP3(bStart/bEnd 없음)에도 MP3 프레임을 직접 훑어 줄별 정확한 바이트 경계를 채워 탐색 밀림을 막는다
const MP3_BR = { 1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const MP3_SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
function mp3HdrAt(u, i) {
  if (i + 4 > u.length || u[i] !== 0xff || (u[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (u[i + 1] >> 3) & 3, layer = (u[i + 1] >> 1) & 3;
  const bri = (u[i + 2] >> 4) & 0xf, sri = (u[i + 2] >> 2) & 3, pad = (u[i + 2] >> 1) & 1;
  if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) return null;
  const kbps = MP3_BR[ver === 3 ? 1 : 2][bri], rate = MP3_SR[ver][sri];
  const spf = ver === 3 ? 1152 : 576;
  const len = Math.floor(((ver === 3 ? 144 : 72) * kbps * 1000) / rate) + pad;
  if (len < 4) return null;
  return { ver, mode: (u[i + 3] >> 6) & 3, rate, spf, len };
}
function mp3IsMeta(u, i, h) {
  const side = h.ver === 3 ? (h.mode === 3 ? 17 : 32) : (h.mode === 3 ? 9 : 17);
  const o = i + 4 + side;
  const tag = (p) => p + 4 <= i + h.len ? String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]) : "";
  const t1 = tag(o);
  return t1 === "Xing" || t1 === "Info" || tag(i + 36) === "VBRI";
}
function hasByteMarks(marks) {
  return Array.isArray(marks) && marks.length > 0 && marks.every((m) => Number.isFinite(m?.bStart) && Number.isFinite(m?.bEnd) && m.bEnd > m.bStart);
}
async function ensureListenByteMarks(blob, marks) {
  if (!Array.isArray(marks) || !marks.length || hasByteMarks(marks)) return marks;
  try {
    const u = new Uint8Array(await blob.arrayBuffer());
    const frames = [];
    let i = 0, t = 0;
    while (i + 4 <= u.length) {
      if (i + 10 <= u.length && u[i] === 0x49 && u[i + 1] === 0x44 && u[i + 2] === 0x33) {
        const sz = ((u[i + 6] & 0x7f) << 21) | ((u[i + 7] & 0x7f) << 14) | ((u[i + 8] & 0x7f) << 7) | (u[i + 9] & 0x7f);
        i = Math.min(u.length, i + 10 + sz + ((u[i + 5] & 0x10) ? 10 : 0));
        continue;
      }
      const h = mp3HdrAt(u, i);
      if (!h || i + h.len > u.length) { i++; continue; }
      if (!frames.length && i + h.len + 4 <= u.length && !mp3HdrAt(u, i + h.len)) { i++; continue; }
      const fSec = h.spf / h.rate;
      frames.push({ bStart: i, bEnd: i + h.len, tMid: t + fSec / 2, meta: mp3IsMeta(u, i, h) });
      t += fSec;
      i += h.len;
    }
    if (!frames.length) return marks;
    return marks.map((m) => {
      let bStart = null, bEnd = null;
      for (const f of frames) {
        if (f.meta) continue;
        if (f.tMid >= m.start - 0.002 && f.tMid <= m.end + 0.002) {
          if (bStart == null) bStart = f.bStart;
          bEnd = f.bEnd;
        }
      }
      return bStart != null && bEnd > bStart ? { ...m, bStart, bEnd } : m;
    });
  } catch { return marks; }
}
async function loadListenAudio(item) {
  const sig = listenVoiceSig();
  const loadKey = `${item.id}|${sig}`;
  if (LA.id === item.id && LA.sig === sig && LA.url) return true;
  if (LA.failed === loadKey) return false;
  if (LA.loading?.key === loadKey) return LA.loading.p;
  const key = `/talk-audio/${LANG}/${sig}/${item.id}${LANG === "ja" ? "/y2" : ""}`; // y2: 읽는 법을 함께 보내 만든 소리
  const legacyKey = `/talk-audio/${LANG}/${item.id}`;
  const isDefaultVoice = LANG === "en" && sig === "us_f"; // 일본어의 예전 파일은 잘못 읽은 곳이 있을 수 있어 쓰지 않음
  const p = (async () => {
    try {
      let blob, marks, upgraded = false;
      const cache = "caches" in window ? await caches.open("talk-audio").catch(() => null) : null;
      const hit = cache && ((await cache.match(key)) || (isDefaultVoice && (await cache.match(legacyKey))));
      if (hit) {
        blob = await hit.blob();
        marks = JSON.parse(decodeURIComponent(hit.headers.get("x-marks") || "[]"));
        if (!hasByteMarks(marks)) { marks = await ensureListenByteMarks(blob, marks); upgraded = hasByteMarks(marks); }
      } else {
        const r = await api("/api/listen/audio", { method: "POST", body: JSON.stringify({
          lines: item.lines.map((l) => ({ speaker: l.speaker, gender: l.gender, text: l.text })),
          voice: ttsVoice(),
          ...(LANG === "en" ? { accents: ttsAccents() } : {}),
          seed: item.id,
        }) });
        blob = b64Blob(r.mp3); marks = await ensureListenByteMarks(blob, r.marks); if (S.tts) S.tts.used = r.used;
        upgraded = !r.guess;
      }
      if (upgraded) cache?.put(key, new Response(blob, { headers: { "content-type": "audio/mpeg", "x-marks": encodeURIComponent(JSON.stringify(marks)) } })).catch(() => {});
      if (LA.url) URL.revokeObjectURL(LA.url);
      if (LA.clipUrl) { URL.revokeObjectURL(LA.clipUrl); LA.clipUrl = null; }
      LA.id = item.id; LA.sig = sig; LA.blob = blob; LA.url = URL.createObjectURL(blob); LA.marks = marks; LA.baseTime = 0;
      audioEl().src = LA.url;
      return true;
    } catch (e) {
      LA.failed = loadKey; console.warn(e);
      if (!IS_REMOTE || /한도|credential|auth|token|실패|Could not load|401|403|500/i.test(String(e?.message || ""))) TTS_BROKEN = true;
      toast("음성 파일을 못 만들어서 브라우저 음성으로 들려줘요 (화면이 꺼지면 멈춰요)");
      return false;
    } finally { LA.loading = null; }
  })();
  LA.loading = { key: loadKey, p };
  return p;
}
function listenRate() { const lv = M.LEVELS[pick.level - 1]; return Math.max(0.5, Math.min(2.5, lv.rate * speedMul() * envOf().rate)); }
function audioLineAt(t) { const m = LA.marks || []; let k = -1; for (let i = 0; i < m.length; i++) if (t >= m[i].start - 0.05) k = i; return k; }
function audioStop() { const a = LA.el; if (a) { a.pause(); a.onended = null; a.onloadedmetadata = null; } clearInterval(LA.timer); LA.timer = null; LA.stopAt = null; }
// 대본 전체(item.lines) 중 from 줄부터. only 면 그 줄만
function audioPlay(item, from, onLine, only) {
  const a = audioEl();
  const playGen = ++LS.gen;
  stopSpeak();
  if (AP.playing) plPause();
  audioStop();
  noiseOn();
  const m = LA.marks?.[from];
  const rate = listenRate();
  const hasBytes = !!(LA.blob && m && Number.isFinite(m.bStart) && Number.isFinite(m.bEnd) && m.bEnd > m.bStart);
  if (LA.clipUrl) { URL.revokeObjectURL(LA.clipUrl); LA.clipUrl = null; }
  LA.onLine = onLine;

  const startPlayback = () => {
    a.defaultPlaybackRate = rate;
    a.playbackRate = rate;
    a.play().then(() => { if (playGen === LS.gen) a.playbackRate = listenRate(); }).catch((e) => {
      if (playGen !== LS.gen) return;
      audioStop(); noiseOff(); onLine?.(-1);
      toast("재생을 시작하지 못했어요. 한 번 더 눌러 주세요"); console.warn(e);
    });
  };

  if (only && hasBytes) {
    // 이 줄만 듣기: 해당 줄의 정확한 MP3 바이트만 잘라 0초부터 끝까지 재생 (seek 밀림·중간 끊김 원천 차단)
    LA.clipUrl = URL.createObjectURL(LA.blob.slice(m.bStart, m.bEnd, "audio/mpeg"));
    LA.baseTime = m.start;
    LA.stopAt = null;
    a.defaultPlaybackRate = rate;
    a.src = LA.clipUrl;
    a.onloadedmetadata = () => { if (playGen === LS.gen) a.playbackRate = listenRate(); };
    a.onended = () => { if (playGen !== LS.gen) return; audioStop(); noiseOff(); onLine?.(-1); };
    onLine?.(from);
    startPlayback();
  } else {
    let last = -2;
    const tick = () => {
      if (playGen !== LS.gen) return;
      const curT = LA.baseTime + a.currentTime;
      if (LA.stopAt != null && curT >= LA.stopAt) { audioStop(); noiseOff(); onLine?.(-1); return; }
      const k = audioLineAt(curT);
      if (k !== last) { last = k; onLine?.(k); }
    };
    a.onended = () => { if (playGen !== LS.gen) return; audioStop(); noiseOff(); onLine?.(-1); };
    if (!only && from > 0 && hasBytes) {
      // 중간 줄부터 끝까지: 해당 줄 첫 바이트부터 잘라 0초부터 재생
      LA.clipUrl = URL.createObjectURL(LA.blob.slice(m.bStart, undefined, "audio/mpeg"));
      LA.baseTime = m.start;
      LA.stopAt = null;
      a.defaultPlaybackRate = rate;
      a.src = LA.clipUrl;
      a.onloadedmetadata = () => { if (playGen === LS.gen) a.playbackRate = listenRate(); };
      startPlayback();
    } else {
      LA.baseTime = 0;
      const startAt = m?.start || 0;
      LA.stopAt = only && m ? m.end + 0.05 : null;
      a.defaultPlaybackRate = rate;
      if (a.src !== LA.url) {
        a.src = LA.url;
        a.onloadedmetadata = () => {
          if (playGen !== LS.gen) return;
          if (startAt > 0) a.currentTime = startAt;
          a.playbackRate = listenRate();
        };
      } else {
        a.currentTime = startAt;
      }
      startPlayback();
    }
    LA.timer = setInterval(tick, 100);
    tick();
  }
  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: item.title_ko || "듣기", artist: LANG === "en" ? "영어 듣기" : "일본어 듣기", album: item.genreName || "" });
    const jump = (d) => {
      const cur = only ? from : audioLineAt(LA.baseTime + a.currentTime);
      const k = Math.max(0, Math.min((LA.marks?.length || 1) - 1, cur + d));
      audioPlay(item, k, onLine, false);
    };
    for (const [act, fn] of [["play", () => a.play()], ["pause", () => a.pause()], ["previoustrack", () => jump(-1)], ["nexttrack", () => jump(1)],
      ["seekbackward", () => (a.currentTime = Math.max(0, a.currentTime - 5))], ["seekforward", () => (a.currentTime = a.currentTime + 5)]])
      try { navigator.mediaSession.setActionHandler(act, fn); } catch {}
  }
}
// 듣기 화면의 재생: Google 음성 파일(기본)이 있으면 그걸로, 없으면 받아 오고, 못 받거나 브라우저 설정이면 브라우저 음성
async function playItem(item, from, onLine, only, btn) {
  if (!useGoogleTts()) return playLines(only ? [item.lines[from]] : item.lines, only ? 0 : from, only ? null : onLine);
  const sig = listenVoiceSig();
  const loadKey = `${item.id}|${sig}`;
  if (LA.id === item.id && LA.sig === sig && LA.url) return audioPlay(item, from, onLine, only);
  const reqGen = ++LS.gen;
  if (LA.failed !== loadKey) {
    const t = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = "음성 준비 중…"; }
    const ok = await loadListenAudio(item);
    if (btn) { btn.disabled = false; btn.textContent = t; }
    if (reqGen !== LS.gen) return;
    if (ok) return audioPlay(item, from, onLine, only);
  }
  if (reqGen !== LS.gen) return;
  playLines(only ? [item.lines[from]] : item.lines, only ? 0 : from, only ? null : onLine);
}

// 다화자 대본 재생(토익 Part 3/4 · AI 영상 대본): Google Neural2 다화자 MP3 + Cache API + 브라우저 자동 폴백
async function playMultiLines(lines, cacheId, onLine, btn) {
  if (!lines?.length) return;
  if (!useGoogleTts()) return playLines(lines, 0, onLine);
  const item = { id: cacheId, lines, title_ko: "대화 듣기", genreName: "" };
  const sig = listenVoiceSig();
  const loadKey = `${item.id}|${sig}`;
  if (LA.id === item.id && LA.sig === sig && LA.url) return audioPlay(item, 0, onLine, false);
  const reqGen = ++LS.gen;
  if (LA.failed !== loadKey) {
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
  // 같은 성별이 둘 이상이면 사람마다 높낮이를 달리 줌(브라우저 음성은 성별마다 하나뿐이라)
  const seenG = { f: 0, m: 0 }, spkPitch = {};
  for (const l of lines) { const g = l.gender === "m" ? "m" : "f"; if (!(l.speaker in spkPitch)) spkPitch[l.speaker] = [1, g === "m" ? 0.8 : 1.25, g === "m" ? 1.2 : 0.82][seenG[g]++ % 3]; }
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
    u.pitch = Math.max(0.3, Math.min(2, envOf().pitch * (same ? (l.gender === "m" ? 0.78 : 1.22) : 1) * (spkPitch[l.speaker] || 1)));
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
    // 단추 하나로 시작(12/2 사용자: 고르는 화면이 번거롭다). 코스에서 배운 말이 다시 나오는 1분 듣기가 기본, 고르기는 접어 둠
    (() => {
      const hasCourse = !!S.course;
      const resume = LS.phase === "ready" && LS.item;
      const wait = { short: "15초", mid: "30초", long: "1분", xl: "1~2분" }[LS.length] || "15초";
      return [
        resume ? el("button", { class: "primary", onclick: () => { LS.phase = "play"; LS.plays = 0; LS.answers = []; LS.revealed = new Set(); LS.koSeen = new Set(); renderRead(); } }, `이어서 듣기: ${LS.item.title_ko}`) : null,
        resume ? el("div", { class: "hint-line" }, `만들어 두고 아직 안 푼 듣기예요 (${LS.item.genreName || ""}).`) : null,
        el("button", { class: resume ? "secondary today-go" : "primary today-go", disabled: !!LS.loading, onclick: () => fetchListening(true) },
          LS.loading === "today" ? "듣기를 만드는 중… (15초쯤)" : hasCourse ? "🎧 오늘 듣기 · 배운 말로 1분" : "🎧 오늘 듣기 · 1분"),
        el("div", { class: "level-desc" }, hasCourse ? "코스에서 막 배운 문형과 낱말이 다른 장면에서 다시 나와요. 수준은 지금 반에 맞춰요." : "지금 단계에 맞는 짧은 듣기를 바로 만들어요."),
        el("details", { class: "home-more-det pick-det", open: !!LS.pickOpen, ontoggle: (e) => { LS.pickOpen = e.target.open; } },
          el("summary", {}, "직접 골라서 듣기 (장르·상황·길이·단계)"),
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
          el("button", { class: "secondary", style: "width:100%;margin-top:12px", disabled: !!LS.loading, onclick: () => fetchListening(false) },
            LS.loading === "pick" ? (listenNeedsFacts() ? "사실을 찾아보고 만드는 중… (1분쯤)" : `들을 거리를 만드는 중… (${wait}쯤)`) : "고른 대로 새 듣기 받기")),
      ];
    })(),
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
    LS.item = r.listening; S.listening = r.listening; LS.phase = "play"; LS.plays = 0; LS.answers = []; LS.revealed = new Set(); LS.koSeen = new Set(); if (r.listenLib) S.listenLib = r.listenLib; LS.result = null;
  } catch (e) { toast(e.message); }
  LS.opening = false;
  if (currentView === "read") renderRead();
}
// today = 「오늘 듣기」 단추: 고른 것과 상관없이 코스에서 배운 말로 1분(코스가 없으면 지금 단계의 짧은 듣기)
async function fetchListening(today = false) {
  today = today === true;
  LS.loading = today ? "today" : "pick"; renderRead();
  try {
    const r = await api("/api/listen/new", { method: "POST", body: JSON.stringify(today ? { fromCourse: true, length: "short" } : { level: pick.level, genre: LS.genre, length: LS.length, sub: LS.sub,
      custom: LS.sub === "custom" && LS.custom.trim() ? { name: LS.custom.trim(), hint: "", typed: true } : (LS.more[LS.genre] || []).find((x) => x.key === LS.sub) || null }) });
    LS.item = r.listening; S.listening = r.listening; LS.phase = "play"; LS.plays = 0; LS.answers = []; LS.revealed = new Set(); LS.koSeen = new Set(); if (r.listenLib) S.listenLib = r.listenLib;
  } catch (e) { toast(e.message); }
  LS.loading = false;
  if (currentView === "read") renderRead();
}
function listenPlay(root) {
  const x = LS.item;
  LS.revealed ||= new Set();
  LS.koSeen ||= new Set();
  // 줄마다: 이 줄만 다시 듣기 · 뜻(한국어, 기본 숨김. 하나라도 열면 첫 듣기 보너스 없음)
  const rows = x.lines.map((l, i) => {
    const one = el("button", { class: "mini", title: "이 줄만 다시 듣기", onclick: () => { if (!LS.plays) LS.plays = 1; playItem(x, i, mark, true); } }, "↺ 이 줄만");
    const koEl = l.ko ? el("div", { class: "ls-ko", hidden: !LS.koSeen.has(i) }, l.ko) : null;
    const koB = koEl ? el("button", { class: "mini" + (LS.koSeen.has(i) ? " on" : ""), title: "한국어 뜻 보기 (보면 첫 듣기 보너스 없음)", onclick: () => { LS.koSeen.add(i); koEl.hidden = !koEl.hidden; koB.classList.toggle("on", !koEl.hidden); } }, "뜻") : null;
    return el("div", { class: "ls-line " + (l.gender === "m" ? "m" : "f") },
      el("span", { class: "ls-who", title: "여기부터 끝까지 듣기", onclick: () => { if (!LS.plays) LS.plays = 1; playItem(x, i, mark); } }, "▸ " + l.speaker),
      el("div", { class: "ls-body" },
        el("span", { class: "ls-text" + (LS.revealed.has(i) ? "" : " hidden"), lang: LANG, onclick: (e) => { LS.revealed.add(i); e.target.classList.remove("hidden"); } }, l.text),
        koEl, el("div", { class: "model-tools" }, one, koB)));
  });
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
    el("div", { class: "card ls-box" }, el("div", { class: "note", style: "margin-bottom:6px" }, x.lines.some((l) => l.ko) ? "자막은 가려져 있어요. 정 모르겠으면 줄을 눌러 보세요. 「뜻」을 열면 첫 듣기 보너스는 없어져요." : "자막은 가려져 있어요. 정 모르겠으면 줄을 눌러 보세요."), rows),
    !quiz ? el("button", { class: "primary", disabled: false, onclick: () => { if (!LS.plays) { toast("먼저 한 번 들어 보세요"); return; } stopLines(); LS.phase = "quiz"; renderRead(); } }, "다 들었어요 → 문제 풀기") : null,
    quizNodes);
}
async function submitListenUI(btn) {
  if (LS.submitting) return;
  LS.submitting = true;
  if (btn) btn.disabled = true;
  stopLines();
  try {
    const r = await api("/api/listen/submit", { method: "POST", body: JSON.stringify({ id: LS.item.id, answers: LS.answers, plays: LS.plays, koPeek: LS.koSeen?.size || 0 }) });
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
  const lines = Array.isArray(R2.lines) && R2.lines.length ? R2.lines : x.lines;
  const hasKo = lines.some((l) => l.ko);
  const koEls = [];
  let allKoOpen = false;
  const rows = lines.map((l, i) => {
    const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => playItem(x, i, null, true);
    const out = el("span", { class: "match" });
    const sh = el("button", { class: "mini", onclick: () => shadowing(l.text, sh, out) }, "🎙");
    const koEl = l.ko ? el("div", { class: "ls-ko", hidden: true }, l.ko) : null;
    if (koEl) koEls.push(koEl);
    const toggleKo = () => { if (koEl) koEl.hidden = !koEl.hidden; };
    const koB = koEl ? el("button", { class: "mini", title: "한국어 뜻 보기", onclick: toggleKo }, "뜻") : null;
    const txtEl = el("span", { class: "ls-text", lang: LANG, title: koEl ? "누르면 한국어 뜻 보기" : "" }, l.text);
    if (koEl) txtEl.onclick = () => { if (getSelection() && !getSelection().isCollapsed) return; toggleKo(); };
    return el("div", { class: "ls-line open " + (l.gender === "m" ? "m" : "f") }, el("span", { class: "ls-who" }, l.speaker),
      el("div", { class: "ls-body" }, txtEl, koEl, el("div", { class: "model-tools" }, sp, sh, koB, starBtn({ text: l.text, meaning_ko: l.ko || "", kind: "sentence" }), out)));
  });
  const allB = el("button", { class: "secondary" }, "▶ 대본 보며 전체 듣기"); allB.onclick = () => playItem(x, 0, (k) => rows.forEach((r, i) => r.classList.toggle("now", i === k)), false, allB);
  const koAllB = hasKo ? el("button", { class: "secondary", onclick: () => { allKoOpen = !allKoOpen; koEls.forEach((n) => { n.hidden = !allKoOpen; }); koAllB.textContent = allKoOpen ? "🙈 전체 뜻 숨기기" : "📖 전체 뜻 보기"; } }, "📖 전체 뜻 보기") : null;
  put(root, rmSwitch(),
    el("div", { class: "card" }, el("div", { class: "report-top" }, el("div", { class: `stamp txt ${res.correct === res.total ? "g-S" : res.correct >= res.total - 1 ? "g-A" : "g-C"}` }, `${res.correct}/${res.total}`),
      el("div", {}, el("div", { class: "big" }, `+${res.score}점`), el("div", { class: "sub" }, `${res.plays}번 듣고 풀었어요${res.koPeek ? ` · 뜻 ${res.koPeek}줄 봄` : ""} · ${x.title_ko}`)))),
    el("div", { class: "h" }, "해설"),
    R2.answers.map((a, i) => el("div", { class: "card q" }, el("div", { class: "q-t" }, `${a.ok ? "⭕" : "❌"} ${i + 1}. ${x.questions[i].q_ko}`),
      el("div", { class: "note" }, `정답 ${"①②③④"[a.answer]} ${x.questions[i].choices[a.answer]}` + (a.ok ? "" : ` · 내 답 ${"①②③④"[a.mine] || "-"}`)), el("div", { class: "note tip" }, a.explain_ko))),
    el("div", { class: "h" }, hasKo ? "대본 (문장을 누르면 뜻 보기 · 🔊 듣기 · 🎙 따라 말하기 · ☆ 저장)" : "대본 (줄마다 🔊 다시 듣기 · 🎙 따라 말하기 · ☆ 저장)"),
    el("div", { class: "ls-bar" }, allB, koAllB), el("div", { class: "card ls-box" }, rows),
    el("div", { class: "h" }, "들을 때 막힐 만한 말"), el("div", { class: "hard" }, (R2.vocab || []).map(hardEl)),
    factSources(x),
    el("button", { class: "primary", style: "margin-top:12px", onclick: () => { stopLines(); LS.phase = "idle"; LS.item = null; LS.result = null; renderRead(); } }, "다음 듣기"));
}

function renderRead() {
  const root = $("#view-read");
  closeReadPeek();
  document.body.classList.toggle("wr-run", RM === "write" && WR.phase === "run");
  if (RM === "write") { holdScroll(root, `write-${WR.phase}`); return renderWrite(root); }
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
    // 단추 하나로 시작(12/2): 코스에서 배운 말이 다시 나오는 짧은 글이 기본, 장르·주제·단계·읽는 방식은 접어 둠
    (() => {
      const hasCourse = !!S.course;
      const resume = R.phase === "ready" && R.reading;
      return [
        resume ? el("button", { class: "primary", onclick: beginReading }, `읽기 시작: ${R.reading.title_ja || ""} (${R.reading.chars}${UNIT})`) : null,
        resume ? el("div", { class: "hint-line" }, "만들어 둔 글이에요. 시작을 누르면 시간을 재요. 새로 만들면 이 글은 사라져요.") : null,
        el("button", { class: resume ? "secondary today-go" : "primary today-go", disabled: !!R.loading, onclick: () => fetchReading(true) },
          R.loading === "today" ? "글을 만드는 중… (20초쯤)" : hasCourse ? "📖 오늘 읽기 · 배운 말로 짧게" : "📖 오늘 읽기 · 짧은 글"),
        el("div", { class: "level-desc" }, hasCourse ? "코스에서 막 배운 문형과 낱말이 글 속에 다시 나와요. 수준은 지금 반에 맞춰요." : "지금 단계에 맞는 짧은 글을 바로 만들어요."),
        el("details", { class: "home-more-det pick-det", open: !!R.pickOpen, ontoggle: (e) => { R.pickOpen = e.target.open; } },
          el("summary", {}, "직접 골라서 읽기 (장르·주제·단계·읽는 방식)"),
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
          el("button", { class: "secondary", style: "width:100%;margin-top:12px", disabled: !!R.loading, onclick: () => fetchReading(false) },
            R.loading === "pick" ? (readNeedsFacts() ? "사실을 찾아보고 쓰는 중… (1분쯤)" : "글을 만드는 중… (20초쯤)") : "고른 대로 새 글 받기")),
      ];
    })(),
    last.length ? [el("div", { class: "h" }, "최근 기록"), el("div", { class: "rec-list" }, last.map((r) =>
      el("div", { class: "rec" }, el("div", { class: `stamp sm g-${r.acc >= 1 ? "S" : r.acc >= 0.8 ? "A" : r.acc >= 0.6 ? "B" : "C"}` }, `${r.correct}`),
        el("div", { class: "mid" }, el("b", { lang: LANG }, r.title), el("span", {}, `${r.date} · ${r.genreName} · ${r.chars}${UNIT} · ${fmtTime(r.seconds)}${r.pace === "aloud" ? " · 소리 내어" : r.pace ? " · 페이스" : ""}`)),
        el("div", { class: "sc" }, `${r.cpm}${UNIT}/분`))))] : null);
}
function readNeedsFacts() {
  return !!(R.topic || "").trim() || ["news", "article", "explain"].includes(R.genre);
}
async function fetchReading(today = false) {
  today = today === true;
  R.loading = today ? "today" : "pick"; renderRead();
  try {
    const r = await api("/api/read/new", { method: "POST", body: JSON.stringify(today ? { fromCourse: true } : { level: pick.level, genre: R.genre, topic: (R.topic || "").trim() }) });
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
// ---------- 쓰기 연습(받아쓰기): 듣기·읽기 탭의 「✍️ 쓰기」 ----------
// 영어: 낱말 철자(소리+뜻 → 철자) · 문장 받아쓰기(소리 → 문장). 일본어: 한자 낱말의 읽는 법 · 문장 받아쓰기(히라가나).
// 문제는 서버 /api/write/set 이 이미 배운 말(코스·단어장·읽은 글)에서 모아 준다(새로 만들지 않음).
// 엔터를 치면 바로 채점, 맞히면 저절로 다음, 틀린 것은 끝에 한 번만 다시 씀
let WR = { phase: "idle", items: [], i: 0, wrong: [], round: 1, right: 0, loading: false };
let WR_T = null;
// 로마자 → 히라가나(폰에 일본어 자판이 없어도 kouen → こうえん). 끝에 남은 자음은 그대로 둬서 이어 칠 수 있게 함
const ROMA_KANA = (() => {
  const t = { a: "あ", i: "い", u: "う", e: "え", o: "お", n: "ん", "-": "ー" };
  const rows = { k: "かきくけこ", s: "さしすせそ", t: "たちつてと", n: "なにぬねの", h: "はひふへほ", m: "まみむめも", r: "らりるれろ", g: "がぎぐげご", z: "ざじずぜぞ", d: "だぢづでど", b: "ばびぶべぼ", p: "ぱぴぷぺぽ" };
  for (const [c, ks] of Object.entries(rows)) [..."aiueo"].forEach((v, i) => { t[c + v] = ks[i]; });
  Object.assign(t, { ya: "や", yu: "ゆ", yo: "よ", wa: "わ", wo: "を", shi: "し", chi: "ち", tsu: "つ", fu: "ふ", ji: "じ", fa: "ふぁ", fi: "ふぃ", fe: "ふぇ", fo: "ふぉ", she: "しぇ", che: "ちぇ", je: "じぇ", ti: "ち", tu: "つ" });
  const y = { k: "き", s: "し", t: "ち", n: "に", h: "ひ", m: "み", r: "り", g: "ぎ", z: "じ", d: "ぢ", b: "び", p: "ぴ", sh: "し", ch: "ち", j: "じ" };
  for (const [c, k] of Object.entries(y)) [["a", "ゃ"], ["u", "ゅ"], ["o", "ょ"]].forEach(([v, sm]) => { t[c + (c.length > 1 || c === "j" ? "" : "y") + v] = k + sm; if (c === "j") t["jy" + v] = k + sm; });
  // 작은 글자: 일본어 자판처럼 x 나 l 을 앞에 붙임(xi → ぃ, xtu → っ). 외래어 소리(thi → てぃ 등)도 같이
  const small = { a: "ぁ", i: "ぃ", u: "ぅ", e: "ぇ", o: "ぉ", ya: "ゃ", yu: "ゅ", yo: "ょ", tu: "っ", tsu: "っ", wa: "ゎ" };
  for (const [k, v] of Object.entries(small)) { t["x" + k] = v; t["l" + k] = v; }
  Object.assign(t, { thi: "てぃ", dhi: "でぃ", dhu: "でゅ", twu: "とぅ", dwu: "どぅ", wi: "うぃ", we: "うぇ", va: "ゔぁ", vi: "ゔぃ", vu: "ゔ", ve: "ゔぇ", vo: "ゔぉ", tsa: "つぁ", tsi: "つぃ", tse: "つぇ", tso: "つぉ" });
  return t;
})();
function romaToKana(str, final = false) {
  const src = String(str || "").toLowerCase();
  let out = "", i = 0;
  const isC = (c) => /[bcdfghjkmprstwyz]/.test(c || "");
  while (i < src.length) {
    const c = src[i];
    if (!/[a-z-]/.test(c)) { out += c; i++; continue; }
    if (c === "n") {
      const nx = src[i + 1];
      if (nx === "n") { out += "ん"; i += /[aiueoy]/.test(src[i + 2] || "") ? 1 : 2; continue; } // nn → ん (뒤에 모음이 오면 ん+な행)
      if (nx === "'") { out += "ん"; i += 2; continue; }
      if (nx && !/[aiueoy]/.test(nx)) { out += "ん"; i++; continue; }
      if (!nx) { out += final ? "ん" : "n"; i++; continue; }
    }
    if (isC(c) && src[i + 1] === c && c !== "n") { out += "っ"; i++; continue; } // 같은 자음 두 번 → っ
    if (c === "t" && src.slice(i + 1, i + 3) === "ch") { out += "っ"; i++; continue; } // matcha → まっちゃ
    let hit = false;
    for (const len of [4, 3, 2, 1]) {
      const k = ROMA_KANA[src.slice(i, i + len)];
      if (k && !(len === 1 && c === "n")) { out += k; i += len; hit = true; break; }
    }
    if (!hit) { out += c; i++; }
  }
  return out;
}
// 글자 단위 맞춤: 정답 글자마다 내가 맞게 쓴 글자인지(가장 긴 공통 부분열)
function lcsMask(target, typed) {
  const n = target.length, m = typed.length;
  const d = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i][j] = target[i] === typed[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1]);
  const mask = new Array(n).fill(false);
  for (let i = 0, j = 0; i < n && j < m;) { if (target[i] === typed[j]) { mask[i] = true; i++; j++; } else if (d[i + 1][j] >= d[i][j + 1]) i++; else j++; }
  return mask;
}
// 내가 쓴 것: 정답에 없는(더 쓰거나 잘못 쓴) 글자·낱말을 빨갛게
function wrMine(mine, target, norm = (x) => x, sep = "") {
  if (!mine.length) return null;
  const keys = mine.map((x) => norm(x));
  const mask = lcsMask(keys, target);
  return el("div", { class: "wr-mine" }, el("span", { class: "lb" }, "내가 쓴 것"), mine.map((x, i) => [el("span", { class: mask[i] || !keys[i] ? "" : "b" }, x), sep]));
}
const wrNormWord = (x) => String(x || "").toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9' -]/g, "").replace(/\s+/g, " ").trim();
const wrLetters = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function wrJudge(it, typedRaw) {
  const typed = String(typedRaw || "").trim();
  if (LANG === "en") {
    if (it.type === "word") {
      const a = wrNormWord(it.w), b = wrNormWord(typed);
      const ok = a === b || wrLetters(a) === wrLetters(b);
      const mask = lcsMask([...a], [...b]);
      const show = String(it.w).length === a.length ? [...String(it.w)] : [...a]; // 대문자는 원래대로 보여 줌
      return { ok, typed, node: el("div", { class: "wr-ans", lang: "en" }, show.map((ch, i) => el("span", { class: mask[i] || ok ? "g" : "b" }, ch))), mine: ok ? null : wrMine([...b], [...a]) };
    }
    // 문장: 낱말 단위. 대소문자·문장부호·줄임표(')는 봐줌
    const tw = it.ja.split(/\s+/).filter(Boolean);
    const a = tw.map(wrLetters), b = typed.split(/\s+/).map(wrLetters).filter(Boolean);
    const ok = wrLetters(it.ja) === wrLetters(typed);
    const mask = lcsMask(a, b);
    const mw = typed.split(/\s+/).filter((w) => wrLetters(w));
    return { ok, typed, node: el("div", { class: "wr-ans", lang: "en" }, tw.map((w, i) => [el("span", { class: mask[i] || ok ? "g" : "b" }, w), " "])), mine: ok ? null : wrMine(mw, a, wrLetters, " ") };
  }
  const kana = romaToKana(typed, true);
  const strict = it.type === "word";
  // 문장은 は/わ, を/お 같은 조사 소리는 같게 봄. 낱말은 로마자 zu·ji 로 칠 수밖에 없는 づ·ぢ 만 봐줌
  const norm = strict ? (x) => normJaStr(x).replace(/づ/g, "ず").replace(/ぢ/g, "じ") : jaPhoneticNorm;
  const a = norm(it.r), b = norm(kana);
  const ok = !!a && (a === b || (!strict && normJaStr(it.ja) === normJaStr(typed)) || (strict && WR.mode !== "kanji" && normJaStr(it.w) === normJaStr(typed)));
  const shown = [...String(it.r || "")];
  const mask = lcsMask(shown.map((c) => norm(c)), [...b]);
  return { ok, typed: kana, node: el("div", { class: "wr-ans", lang: "ja" }, shown.map((ch, i) => el("span", { class: ok || mask[i] || !norm(ch) ? "g" : "b" }, ch))), mine: ok || !kana ? null : wrMine([...kana], shown.map((c) => norm(c)).filter(Boolean), norm) };
}
// 틀린 말은 기기에 적어 두었다가 다음 쓰기에서 먼저 냄. 처음에 바로 맞히면 지움
const wrMissKey = () => `wrMiss_${LANG}`;
const wrKey = (it) => (it.type === "word" ? "w:" + it.w : "s:" + it.ja);
function wrMissLoad() { try { const a = JSON.parse(localStorage.getItem(wrMissKey()) || "[]"); return Array.isArray(a) ? a.filter((x) => x && (x.w || x.ja)) : []; } catch { return []; } }
function wrMissSet(it, miss) {
  const k = wrKey(it), all = wrMissLoad(), prev = all.find((x) => wrKey(x) === k), a = all.filter((x) => wrKey(x) !== k);
  const n = miss ? (prev?.n || 0) + 1 : 0;
  if (miss) a.push({ ...it, n });
  try { localStorage.setItem(wrMissKey(), JSON.stringify(a.slice(-30))); } catch {}
  if (n === 2) wrAutoSave(it); // 두 번 틀리면 단어장(서버)에 저절로 담음: 복습함의 복습 주기에 들어가고 다른 기기에서도 보임
}
async function wrAutoSave(it) {
  const word = it.type === "word", key = String(word ? it.w : it.ja).trim();
  if (!key || SAVED.has(key)) return;
  try {
    const r = await api("/api/vocab/save", { method: "POST", body: JSON.stringify({ text: key, reading: it.r || "", meaning_ko: (word ? it.m : it.ko) || "", kind: word ? "word" : "sentence", ex_ja: word ? it.ex || "" : "" }) });
    const w = r.item?.w || key;
    SAVED.add(w);
    if (r.item?.id) SAVED_IDS.set(w, r.item.id);
    if (VB) { VB.vocab = r.vocab; if (Array.isArray(VB.saved) && r.item?.id && !VB.saved.some((i) => i.w === w)) VB.saved.unshift(r.item); }
    syncStarButtons(key, true);
    toast("두 번 틀려서 복습함에 담았어요");
  } catch {}
}
// 일본어 쓰기는 두 갈래(사용자 지적 12/6: 「듣고 받아쓰기보다 한자 읽는 법에 치중돼 있다. 얼마나 잘 들리나를 보고 싶다」)
//   listen(기본): 낱말도 문장도 소리만 듣고 받아씀. 한자와 뜻은 채점 뒤에 보여 줌
//   kanji: 한자를 보고 읽는 법을 씀(예전 낱말 문제). 소리는 답이 되므로 채점 뒤에만
// 영어는 갈래가 없음(늘 듣고 씀)
async function startWrite(mode) {
  if (WR.loading) return;
  mode = LANG === "en" ? "listen" : mode || WR.mode || "listen";
  const kanji = mode === "kanji";
  WR.loading = true; renderRead();
  try {
    const r = await api("/api/write/set", { method: "POST", body: JSON.stringify(kanji ? { words: 10, sentences: 0 } : LANG === "en" ? { words: 6, sentences: 4 } : { words: 4, sentences: 6 }) });
    const fresh = [...(r.words || []).map((x) => ({ type: "word", ...x })), ...(r.sentences || []).map((x) => ({ type: "sent", ...x }))].filter((x) => !kanji || x.type === "word");
    // 지난번에 틀린 말을 많아야 4개 먼저(오래된 것부터). 그만큼 새 문제를 줄여 10개를 넘기지 않음
    const old = wrMissLoad().filter((x) => !kanji || x.type === "word").slice(0, 4).map((x) => ({ ...x, src: "지난번에 틀린 말", again: true }));
    const oldKeys = new Set(old.map(wrKey));
    const rest = fresh.filter((x) => !oldKeys.has(wrKey(x)));
    const items = [...old, ...rest.slice(0, Math.max(0, Math.max(10, fresh.length) - old.length))];
    if (items.length < 3) toast("아직 쓸 말이 모자라요. 코스 수업이나 읽기를 한 번 하면 그 말로 문제가 나와요.");
    else WR = { phase: "run", items, i: 0, wrong: [], round: 1, right: 0, loading: false, mode };
  } catch (e) { toast(e.message); }
  WR.loading = false;
  if (currentView === "read") renderRead();
}
function renderWrite(root) {
  clearTimeout(WR_T);
  if (WR.phase === "run") return renderWriteQ(root);
  if (WR.phase === "done") {
    const n = WR.items.length, miss = WR.wrong;
    return put(root, el("div", { class: "card wr-card" },
      el("div", { class: "wr-big" }, `${WR.right} / ${n}`),
      el("div", { class: "level-desc", style: "text-align:center" }, miss.length ? `틀린 ${miss.length}개는 다음 쓰기에서 먼저 다시 나와요.` : "다 맞혔어요 👏"),
      miss.length ? el("div", { class: "rdp-words" }, miss.map((it) => el("div", { class: "rdp-w" },
        el("b", { lang: LANG }, it.type === "word" ? it.w : it.ja), LANG === "ja" ? el("span", { class: "rd" }, jaPitchNode(it.type === "word" ? it.w : it.ja, it.r, { compact: true })) : null, el("span", { class: "mn" }, it.type === "word" ? it.m : it.ko),
        starBtn(it.type === "word" ? { text: it.w, reading: it.r || "", meaning_ko: it.m, kind: "word", ex_ja: it.ex || "" } : { text: it.ja, reading: it.r || "", meaning_ko: it.ko, kind: "sentence" })))) : null,
      el("button", { class: "primary", style: "width:100%;margin-top:12px", onclick: () => { const m = WR.mode; WR = { phase: "idle", items: [], i: 0, wrong: [], round: 1, right: 0, loading: false, mode: m }; startWrite(m); } }, "새 문제 10개"),
      el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { WR.phase = "idle"; renderRead(); } }, "끝내기")));
  }
  put(root, rmSwitch(),
    el("div", { class: "card" },
      el("div", { class: "level-desc" }, LANG === "en"
        ? "배운 낱말의 철자를 써 보고, 문장을 듣고 받아써요. 새로 만드는 문제가 아니라 코스·복습함·읽은 글에서 나와요."
        : "배운 낱말과 문장을 소리만 듣고 히라가나로 받아써요. 얼마나 잘 들리는지 보는 연습이에요. 일본어 자판이 없어도 영어 자판으로 kouen 이라고 치면 こうえん 으로 바뀌어요."),
      el("button", { class: "primary today-go", disabled: WR.loading, onclick: () => startWrite("listen") }, WR.loading ? "문제를 모으는 중…" : LANG === "en" ? "✍️ 쓰기 시작 · 10문제" : "🎧 듣고 받아쓰기 · 10문제"),
      LANG === "en" ? null : el("button", { class: "secondary", style: "width:100%;margin-top:8px", disabled: WR.loading, onclick: () => startWrite("kanji") }, "漢 한자 읽는 법 맞히기 · 10문제"),
      LANG === "en" ? null : el("div", { class: "level-desc" }, "한자 읽는 법은 한자를 보고 읽는 법을 쓰는 연습이에요. 소리는 답을 쓴 뒤에 나와요."),
      el("div", { class: "level-desc" }, "엔터를 치면 바로 채점해요. 틀리면 정답을 보고 한 번 따라 쓴 뒤 넘어가고, 그 말은 다음 쓰기에서 먼저 다시 나와요.")));
}
// 문제 화면은 한 번만 짓고 문제마다 속만 갈아 끼움: 입력 칸이 그대로 남아야 폰 자판이 문제 사이에 내려갔다 올라오지 않음.
// 푸는 동안은 머리띠와 아래 탭을 숨겨(body.wr-run) 자판이 올라와도 문제 · 입력 칸 · 채점 결과가 한 화면에 들어오게 함
function renderWriteQ(root) {
  if (!WR.items[WR.i]) { WR.phase = "done"; return renderWrite(root); }
  const en = LANG === "en";
  let it = null, word = false, sayText = "", listenFirst = true, done = false, nextB = null, fix = false;
  const spk = el("button", { type: "button", class: "wr-spk", title: "다시 듣기" }, "🔊 듣기");
  const slow = el("button", { type: "button", class: "tool" }, "🐢 천천히");
  const inp = el("textarea", { class: "wr-input", rows: "1", lang: en ? "en" : "ja", autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", enterkeyhint: "done" });
  spk.onclick = () => { speak(sayText, { btn: spk }); inp.focus(); };
  slow.onclick = () => { speak(sayText, { slow: true, btn: slow }); inp.focus(); };
  const count = el("span", {}), srcEl = el("span", { class: "wr-src" });
  const tag = el("span", { class: "wr-tag" }), tools = el("div", { class: "wr-tools" }, spk, slow);
  const body = el("div"), result = el("div"), row = el("div", { class: "wr-row" });
  let graded = "";
  inp.addEventListener("input", (e) => {
    if (done && !fix) { inp.value = graded; return; } // 맞힌 뒤에는 글자를 못 바꿈(칸을 잠그면 자판이 내려가므로 값만 되돌림)
    inp.classList.remove("no");
    if (en || e.isComposing) return;
    const v = romaToKana(inp.value); if (v !== inp.value) inp.value = v;
  });
  const quit = () => { clearTimeout(WR_T); stopSpeak(); WR.phase = "idle"; renderRead(); };
  const next = () => { clearTimeout(WR_T); stopSpeak(); WR.i++; show(); };
  function show() {
    it = WR.items[WR.i];
    if (!it) { WR.phase = "done"; return renderRead(); }
    done = false; nextB = null; fix = false;
    word = it.type === "word"; sayText = word ? it.w : it.ja;
    const kanjiQ = !en && word && WR.mode === "kanji"; // 한자를 보고 읽는 법 쓰기
    listenFirst = !kanjiQ; // 한자 읽기는 소리를 먼저 들려주면 답이 되므로 채점 뒤에만. 그 밖에는 소리부터
    count.textContent = `${WR.round === 2 ? "틀린 것 다시 · " : ""}${WR.i + 1} / ${WR.items.length}`;
    srcEl.textContent = it.src || "";
    tag.textContent = en ? (word ? (/\s/.test(it.w) ? "표현 철자" : "낱말 철자") : "문장 받아쓰기") : (kanjiQ ? "한자 읽는 법" : word ? "낱말 받아쓰기" : "문장 받아쓰기");
    tools.hidden = !listenFirst;
    // 듣고 받아쓰는 문제(일본어 낱말 포함)는 뜻을 가려 두고 누르면 보여 줌
    const hintKo = word ? (!en && !kanjiQ ? it.m : "") : it.ko;
    const koHint = hintKo ? el("button", { type: "button", class: "ghost-btn wr-hint", onclick: () => { koHint.replaceWith(el("div", { class: "wr-mean" }, hintKo)); inp.focus(); } }, "뜻 힌트 보기") : null;
    let exN = null;
    if (kanjiQ) { // 예문이 있으면 그 속에서 밑줄로 보여 줌
      const ex = String(it.ex || ""), k = ex.indexOf(it.w);
      if (ex && k >= 0) exN = el("div", { class: "wr-ex", lang: "ja" }, ex.slice(0, k), el("u", {}, it.w), ex.slice(k + it.w.length));
    }
    put(body, exN, kanjiQ ? el("div", { class: "wr-kanji", lang: "ja" }, it.w) : null, word && (en || kanjiQ) ? el("div", { class: "wr-mean" }, it.m) : koHint);
    inp.value = ""; inp.rows = word ? 1 : 2; inp.classList.remove("ok", "no");
    inp.placeholder = en ? (word ? "철자를 써 보세요" : "들은 문장을 써 보세요") : (kanjiQ ? "읽는 법 (예: kouen → こうえん)" : "들은 대로 히라가나로");
    put(result);
    put(row, el("button", { type: "button", class: "ghost-btn", onclick: () => { grade(true); inp.focus(); } }, "모르겠어요"),
      el("button", { type: "button", class: "primary", onclick: () => { grade(); inp.focus(); } }, "확인"));
    if (listenFirst) speak(sayText, { btn: spk });
    inp.focus();
    root.scrollTop = 0;
  }
  function grade(giveUp = false) {
    if (done) return;
    if (!giveUp && !inp.value.trim()) { inp.focus(); return; }
    done = true;
    stopSpeak();
    const j = wrJudge(it, giveUp ? "" : inp.value);
    if (!en && !giveUp) inp.value = j.typed;
    graded = inp.value;
    inp.classList.add(j.ok ? "ok" : "no");
    if (j.ok) { WR.right++; passFx(); } else WR.wrong.push(it);
    wrMissSet(it, !j.ok);
    // 복습함과 복습 간격을 같이 씀: 맞힌 말은 다음 차례까지 쓰기에도 복습함에도 안 나옴(114~117 뒤의 118)
    api("/api/write/answer", { method: "POST", body: JSON.stringify({ text: word ? it.w : it.ja, ok: j.ok }) }).then(() => { RV_AT = 0; }).catch(() => {});
    // 틀리면 정답을 보고 그 자리에서 한 번 따라 써야 넘어감(보고만 지나가면 안 남음)
    fix = !j.ok;
    if (fix) { inp.value = ""; inp.classList.remove("no"); inp.placeholder = "정답을 보고 그대로 따라 써 보세요"; }
    nextB = fix
      ? el("button", { type: "button", class: "primary", onclick: () => { copyCheck(); inp.focus(); } }, "따라 썼어요")
      : el("button", { type: "button", class: "primary", onclick: () => next() }, WR.i + 1 < WR.items.length ? "다음 ▶" : "결과 보기 ▶");
    const again = el("button", { type: "button", class: "tool" }, "🔊"); again.onclick = () => { speak(sayText, { btn: again }); inp.focus(); };
    put(result, el("div", { class: "wr-res " + (j.ok ? "ok" : giveUp ? "no plain" : "no") },
      el("div", { class: "wr-verdict" }, j.ok ? "✓ 맞았어요" : giveUp ? "정답" : "✗ 빨간 곳이 달라요",
        el("span", { class: "wr-res-acts" }, again,
          starBtn(word ? { text: it.w, reading: it.r || "", meaning_ko: it.m, kind: "word", ex_ja: it.ex || "" } : { text: it.ja, reading: it.r || "", meaning_ko: it.ko, kind: "sentence" }))),
      !en && (!word || WR.mode !== "kanji") ? el("div", { class: "wr-ans-top", lang: "ja" }, word ? it.w : it.ja) : null,
      j.node,
      j.mine,
      word ? (!en && WR.mode !== "kanji" ? el("div", { class: "wr-mean" }, it.m || "") : null) : el("div", { class: "wr-mean" }, it.ko || "")));
    put(row, fix ? el("button", { type: "button", class: "ghost-btn", onclick: () => next() }, "건너뛰기") : null, nextB);
    if (!j.ok || !listenFirst) speak(sayText); // 틀렸으면 정답을 들려줌. 일본어 낱말은 맞혀도 소리를 한 번 들려줌
    // 맞히면 저절로 다음. 결과를 건드리면 멈춤
    if (j.ok) {
      const nb = nextB;
      WR_T = setTimeout(() => { if (nb === nextB && nb.isConnected && currentView === "read" && RM === "write") next(); }, listenFirst ? 1200 : 2200);
      result.addEventListener("pointerdown", () => clearTimeout(WR_T), { once: true });
    }
    setTimeout(() => row.scrollIntoView({ block: "nearest" }), 50);
  }
  function copyCheck() {
    if (!inp.value.trim()) return;
    const j = wrJudge(it, inp.value);
    if (j.ok) { passFx(); return next(); }
    if (!en) inp.value = j.typed;
    inp.classList.add("no");
    toast("정답과 달라요. 위의 정답을 보고 다시 써 보세요.");
  }
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); !done ? grade() : fix ? copyCheck() : next(); } });
  put(root,
    el("div", { class: "wr-top" }, el("button", { type: "button", class: "back-btn", onclick: quit }, "‹ 그만"), count, srcEl),
    el("div", { class: "card wr-card" }, el("div", { class: "wr-headrow" }, tag, tools), body, inp, result, row));
  show();
}

// ---------- 읽기: 문장을 톡 누르면 아래에 그 문장의 뜻 · 낱말(읽는 법, 뜻) · ☆ 담기 · 듣기 ----------
// 꾹 눌러 글자를 고르는 방식(pick-chip)은 폰에서 브라우저의 복사·검색 메뉴가 같은 자리에 떠서 못 씀(사용자 지적 12/4) → 톡 누르기로.
// 풀이는 서버 /api/read/ruby 가 글 하나에 한 번 만들어 붙여 둔다(문장마다 ko 와 words). 보는 동안은 읽기 시계를 멈춤
let RD_PEEK = null; // { el, sp, pausedAt }
const stripWs = (x) => String(x || "").replace(/\s+/g, "");
function readGloss(r) {
  if (R.gloss?.id === r.id && !R.gloss.err) return R.gloss;
  const G = R.gloss = { id: r.id, sentences: null, err: "", wait: [] };
  api("/api/read/ruby", { method: "POST", body: JSON.stringify({ id: r.id }) })
    .then((x) => { G.sentences = x.sentences || []; })
    .catch((e) => { G.err = e.message || "풀이를 불러오지 못했어요."; })
    .finally(() => { G.wait.splice(0).forEach((f) => f()); });
  return G;
}
// 화면에서 자른 문장과 서버가 자른 문장이 다를 수 있어: 글자가 같은 문장 → 서로 품는 문장 → 본문에서의 자리 순으로 찾음
function glossFor(G, sent, start) {
  const list = G.sentences || [];
  const key = stripWs(sent);
  if (!key) return null;
  let hit = list.find((x) => stripWs(x.ja) === key);
  if (hit) return hit;
  const mid = start + key.length / 2;
  let acc = 0, byPos = null;
  for (const x of list) { const n = stripWs(x.ja).length; if (!byPos && mid < acc + n) byPos = x; acc += n; }
  if (byPos && (stripWs(byPos.ja).includes(key) || key.includes(stripWs(byPos.ja)))) return byPos;
  hit = list.find((x) => { const j = stripWs(x.ja); return j.length > 3 && (j.includes(key) || key.includes(j)); });
  return hit || byPos || null;
}
function closeReadPeek() {
  const P = RD_PEEK;
  if (!P) return;
  RD_PEEK = null;
  P.sp.classList.remove("peek");
  P.el.remove();
  if (P.pausedAt && R.phase === "reading" && R.t0) R.t0 += Date.now() - P.pausedAt; // 본 시간만큼 시계를 뒤로
}
function openReadPeek(r, sp, text, start, ev) {
  const sent = text.trim();
  if (!sent) return;
  // 누른 자리의 낱말: 영어는 그 단어, 일본어는 문장 안에서 몇 번째 글자인지
  let tapWord = "", tapOff = -1;
  if (LANG === "en") tapWord = wordAtPoint(ev.clientX, ev.clientY)?.word || "";
  else {
    const cr = document.caretRangeFromPoint ? document.caretRangeFromPoint(ev.clientX, ev.clientY) : null;
    if (cr && sp.contains(cr.startContainer) && cr.startContainer.nodeType === 3) {
      // caretRangeFromPoint 는 글자 사이의 가까운 틈을 돌려주므로, 앞뒤 두 글자 가운데 실제로 손가락이 닿은 글자를 고름
      const node = cr.startContainer;
      let idx = cr.startOffset;
      for (const i of [cr.startOffset - 1, cr.startOffset]) {
        if (i < 0 || i >= node.length) continue;
        const rg = document.createRange(); rg.setStart(node, i); rg.setEnd(node, i + 1);
        if ([...rg.getClientRects()].some((q) => ev.clientX >= q.left && ev.clientX <= q.right && ev.clientY >= q.top && ev.clientY <= q.bottom)) { idx = i; break; }
      }
      tapOff = idx - (text.length - text.trimStart().length);
    }
  }
  const pausedAt = RD_PEEK?.pausedAt || (R.phase === "reading" ? Date.now() : 0); // 다른 문장으로 옮겨 눌러도 멈춘 시간은 이어짐
  if (RD_PEEK) { RD_PEEK.sp.classList.remove("peek"); RD_PEEK.el.remove(); }
  hideWordPop(); hidePickChip();
  const box = el("div", { class: "rd-peek" });
  RD_PEEK = { el: box, sp, pausedAt };
  sp.classList.add("peek");
  const G = readGloss(r);
  const wordRow = (w, hit) => el("div", { class: "rdp-w" + (hit ? " hit" : "") },
    el("b", { lang: LANG }, w.w), w.r && w.r !== w.w ? el("span", { class: "rd" }, jaPitchNode(w.w, w.r, { compact: true })) : null, el("span", { class: "mn" }, w.m || ""),
    w.m ? starBtn({ text: w.w, reading: w.r || "", meaning_ko: w.m, kind: "word", ex_ja: sent, ex_ko: w.ko || "" }) : null);
  // 영어: 누른 단어가 풀이 목록에 없으면 따로 뜻을 찾아 맨 위에 보여 줌
  const tapSlot = el("div");
  let tapAsked = false;
  const draw = () => {
    if (RD_PEEK?.el !== box) return;
    const g = G.sentences ? glossFor(G, sent, start) : null;
    const spk = el("button", { class: "tool", title: "이 문장 듣기" }, "🔊"); spk.onclick = () => speak(sent, { btn: spk });
    let words = (g?.words || []).filter((w) => w.w && w.m).map((w) => ({ ...w, ko: g.ko || "" }));
    let hitW = null;
    if (LANG === "en" && tapWord) hitW = words.find((w) => w.w.toLowerCase() === tapWord.toLowerCase() || w.w.toLowerCase().split(/\s+/).includes(tapWord.toLowerCase())) || null;
    else if (tapOff >= 0) hitW = words.find((w) => { for (let k = sent.indexOf(w.w); k >= 0; k = sent.indexOf(w.w, k + 1)) if (k <= tapOff && tapOff < k + w.w.length) return true; return false; }) || null;
    if (hitW) words = [hitW, ...words.filter((w) => w !== hitW)];
    if (LANG === "en" && tapWord && !hitW && !tapAsked) {
      tapAsked = true;
      const local = localQuickLookup(tapWord);
      const show = (info) => { if (RD_PEEK?.el === box) tapSlot.replaceChildren(wordRow({ w: info.word || tapWord, r: info.reading_ko || "", m: info.meaning_ko || "뜻을 찾지 못했어요" }, true)); };
      if (local) show(local);
      else {
        tapSlot.replaceChildren(el("div", { class: "rdp-w hit" }, el("b", { lang: LANG }, tapWord), el("span", { class: "mn" }, "뜻 찾는 중…")));
        api("/api/vocab/lookup", { method: "POST", body: JSON.stringify({ word: tapWord, context: sent.slice(0, 260) }) }).then(show).catch(() => show({ word: tapWord }));
      }
    }
    put(box,
      el("div", { class: "rdp-head" }, el("b", {}, "누른 문장"),
        el("div", { class: "rdp-acts" }, spk, g?.ko ? starBtn({ text: sent, meaning_ko: g.ko, kind: "sentence" }) : null,
          el("button", { type: "button", class: "mini", title: "닫기", onclick: closeReadPeek }, "✕"))),
      el("div", { class: "rdp-ja", lang: LANG }, sent),
      g ? el("div", { class: "rdp-ko" }, g.ko || "이 문장의 뜻을 만들지 못했어요.")
        : G.err ? el("div", { class: "rdp-ko" }, G.err + " 문장을 다시 눌러 보세요.")
        : G.sentences ? el("div", { class: "rdp-ko" }, "이 문장의 풀이를 찾지 못했어요.")
        : el("div", { class: "rdp-ko" }, thinkingEl("뜻과 낱말을 불러오는 중 (글마다 처음 한 번, 10~20초)")),
      tapSlot,
      words.length ? el("div", { class: "rdp-words" }, words.map((w) => wordRow(w, w === hitW))) : null);
  };
  draw();
  if (!G.sentences && !G.err) G.wait.push(draw);
  document.body.append(box);
  // 누른 문장이 풀이 상자에 가려지면 위로 올림
  requestAnimationFrame(() => { const rc = sp.getBoundingClientRect(); if (rc.bottom > innerHeight - box.offsetHeight - 12 || rc.top < 60) sp.scrollIntoView({ block: "center", behavior: "smooth" }); });
}
// 본문을 문장 조각으로 그리고, 조각을 누르면 풀이가 뜨게 함(읽는 중 화면과 「본문 다시 보기」가 같이 씀)
function readTextEl(r, { paced = false, onSpan = null } = {}) {
  let off = 0;
  return el("div", { class: "read-text tap" + (paced ? " paced" : ""), lang: LANG }, splitSentences(r.text_ja).map((ss) =>
    el("p", {}, ss.map((t) => {
      const start = off;
      off += stripWs(t).length;
      const sp = el("span", { class: "rs" }, t);
      sp.onclick = (e) => { if (getSelection() && !getSelection().isCollapsed) return; openReadPeek(r, sp, t, start, e); };
      onSpan?.(sp, t);
      return sp;
    }))));
}
function renderReading(root) {
  if (R.pace === "aloud") return renderAloud(root);
  const r = R.reading;
  const spans = [];
  const body = readTextEl(r, { paced: !!R.pace, onSpan: (sp, t) => spans.push({ sp, len: t.replace(/\s/g, "").length }) });
  readGloss(r); // 문장 풀이는 읽기 시작할 때 미리 받아 둠(누르면 바로 뜨게)
  const clock = el("b", { class: "clock" }, fmtTime((Date.now() - R.t0) / 1000));
  put(root,
    el("div", { class: "read-head" }, el("div", {}, el("span", { class: "rd-genre" }, r.genreName), el("h2", { lang: LANG }, r.title_ja)), clock),
    el("div", { class: "hint-line", style: "margin:0 0 8px" }, "모르는 문장은 톡 눌러 보세요. 뜻과 낱말이 아래에 나와요. 보는 동안은 시간이 멈춰요."),
    body,
    el("button", { class: "primary sticky-done", onclick: () => { closeReadPeek(); R.elapsed = (Date.now() - R.t0) / 1000; R.phase = "quiz"; renderRead(); window.scrollTo(0, 0); root.scrollTop = 0; } }, "다 읽었어요 → 문제 풀기"));
  // 페이스: 누적 글자 수가 경과 시간 × 속도에 닿은 문장까지 밝힘
  let acc = 0;
  const ends = spans.map((s) => (acc += s.len));
  R.timer = setInterval(() => {
    if (RD_PEEK?.pausedAt || QF) return; // 문장 풀이를 보는 동안은 시계와 페이스를 멈춤
    const sec = (Date.now() - R.t0) / 1000;
    clock.textContent = fmtTime(sec);
    if (!R.pace) return;
    const reach = (sec * R.pace * (LANG === "en" ? 5.5 : 1)) / 60;
    spans.forEach((s, i) => {
      const start = i ? ends[i - 1] : 0;
      s.sp.classList.toggle("past", ends[i] <= reach);
      s.sp.classList.toggle("now", ends[i] > reach && start <= reach);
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
    if (QF) return;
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
      return el("div", { class: "hard-item" }, el("b", { lang: LANG }, w.w), el("span", { class: "rd" }, jaPitchNode(w.w, w.r, { compact: true })), el("span", { class: "mn" }, w.m), sp);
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
    el("details", { class: "card" }, el("summary", {}, "본문 다시 보기 · 문장을 누르면 뜻과 낱말"), readTextEl(r)),
    factNote(r), factSources(r),
    el("button", { class: "primary", onclick: () => { R.phase = "idle"; R.reading = null; R.result = null; renderRead(); } }, "다음 글"));
}

// ---------- 단어장: 2탭(🏠 단어장 홈 / 📋 내 단어·시험) + 공부 모드 + 실전 시험 모드(말하기·타이핑·오답 추적·재출제) ----------
let VS = { phase: "hub" }; // 단어 공부/시험 진행
let VS_AUTO_TIMER = null;
let FC_TIMER = null;
function clearVocabAutoTimer() { if (VS_AUTO_TIMER) { clearTimeout(VS_AUTO_TIMER); VS_AUTO_TIMER = null; } }
function clearFlashTimer() { if (FC_TIMER) { clearTimeout(FC_TIMER); FC_TIMER = null; } }











function shuffleItems(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}






// 단어장 통합 집중 스피킹 엔진 (O/X 완전 제거 · 2단계 제출 제거 · 문장 속 단어 빈칸 · 즉시 피드백 · 이전 단어 복귀/재도전)







// ---------- 복습함(영어부터): 단추 하나 · 말하면 바로 채점 · 아는 말 빼기 · 하루 상한 ----------
// 무엇을 몇 개 낼지는 서버(/api/review/*)가 정한다. 화면은 고르게 하지 않는다.
let RV = null, RV_AT = 0, RV_LOADING = false, RV_CHAIN = Promise.resolve();
let RV_POOL_ASKED = false; // 낱말 은행 미리 채우기를 이번에 이미 부탁했나
// 배운 문형 가운데 다시 볼 때가 된 것의 수(158). 복습함은 낱말 · 표현만 내서 수업에서 배운 문형을 들고 다니며 복습할 길이 없었음(사용자 지적 12/12).
// 이제 「오늘 복습」은 배운 문형 문장부터 냄(/api/review/pats). 예전 서버면 0 이라 낱말만 나옴
let RV_PATS = 0;
const rvPatItem = (p) => ({ id: p.id, w: p.w, ja: p.w, r: p.r || "", m: p.m || "", kind: "sentence", pat: true, patForm: p.pat || "", patKo: p.pat_ko || "", d: p.d, patOk: p.patOk || 0, lastGrade: p.lastGrade || "",
  sit_ko: "", say_ko: "", use_ko: "", seen: 1, box: 3, right: 0, wrong: 0, mode: "blind", type: "speak", useEx: false, isLongSent: false });
const RVUI = { tab: "today", open: "", scope: "word" };
function rvIsSent(x) {
  if (!x) return false;
  if (typeof x.isSent === "boolean") return x.isSent;
  if (x.pat || x.kind === "sentence") return true;
  const t = String(x.w || "").trim();
  if (!t) return false;
  if (LANG === "en") return t.split(/\s+/).length >= 5 && /[.!?]$/.test(t);
  return /[。！？!?]$/.test(t) || normJaStr(t).length >= 13;
}
// 에빙하우스 망각곡선 간격 (서버 vocab.js / course.js 와 동일)
const RV_GAPS = [1, 3, 7, 14, 30, 60, 120, 240];
const RV_HARD_GAPS = [1, 1, 2, 3, 5, 10, 20, 40, 80];
const RV_PAT_GAPS = [0, 2, 5, 10, 20, 40];
const RV_PAT_HARD_GAPS = [1, 1, 2, 3, 5, 10];
const rvAutoNextOn = () => getPref("rvAutoNext", "1") !== "0";
const setRvAutoNext = (on) => setPref("rvAutoNext", on ? "1" : "0");
function rvDayLabel(days) { return days <= 1 ? "내일" : `${days}일 뒤`; }
function rvNextDays(x, grade) {
  if (grade === "again") return 1;
  if (x?.pat) {
    const cur = Number(x.patOk || 0);
    if (grade === "hard") return RV_PAT_HARD_GAPS[Math.min(cur, RV_PAT_HARD_GAPS.length - 1)] || 1;
    return RV_PAT_GAPS[Math.min(cur + 1, RV_PAT_GAPS.length - 1)] || 2;
  }
  const cur = Number(x?.box || 0);
  if (grade === "hard") return RV_HARD_GAPS[Math.min(cur, RV_HARD_GAPS.length - 1)] || 1;
  return RV_GAPS[Math.min(cur, RV_GAPS.length - 1)] || 1;
}
function rvGradeToast(x, grade) {
  const d = rvDayLabel(rvNextDays(x, grade));
  if (grade === "again") return `🎲 우연히 맞힘 · ${d}(1일 차) 다시 나와요`;
  if (grade === "hard") return `🤔 애매함 · ${d} 짧게 다시 나와요`;
  return `✨ 확실함 · ${d} 다시 나와요`;
}
// 정답을 맞혔을 때 에빙하우스 기억 강도(우연히 맞힘 · 애매해요 · 확실해요) 선택 바
function rvGradeBar(x, { current = "good", autoMs = 0, labels = null, onPick } = {}) {
  const opts = labels || [
    { g: "again", ico: "🎲", title: "우연히 맞힘", sub: rvDayLabel(rvNextDays(x, "again")) },
    { g: "hard", ico: "🤔", title: "애매해요", sub: rvDayLabel(rvNextDays(x, "hard")) },
    { g: "good", ico: "✨", title: "확실해요", sub: rvDayLabel(rvNextDays(x, "good")) },
  ];
  const bar = el("div", { class: "rv-rate-bar", role: "group", "aria-label": "기억 강도 선택" });
  for (const o of opts) {
    const isOn = current === o.g;
    const prog = autoMs > 0 && o.g === "good" ? el("i", { class: "rv-rate-prog", style: `--auto-ms:${autoMs}ms` }) : null;
    const b = el("button", {
      type: "button",
      class: `rv-rate-btn is-${o.g}${isOn ? " on" : ""}${prog ? " auto-go" : ""}`,
      onclick: (ev) => {
        ev.stopPropagation();
        bar.querySelectorAll(".rv-rate-btn").forEach((n) => n.classList.remove("on", "auto-go"));
        b.classList.add("on");
        onPick?.(o.g);
      },
    },
      el("span", { class: "rv-rate-t" }, `${o.ico} ${o.title}`),
      el("span", { class: "rv-rate-sub" }, o.sub),
      prog);
    bar.append(b);
  }
  bar.stopAuto = () => bar.querySelectorAll(".rv-rate-btn.auto-go").forEach((n) => n.classList.remove("auto-go"));
  return bar;
}
function rvSet(r) { RV = { ...(RV || {}), ...r }; RV_AT = Date.now(); }
async function rvLoad(force = false) {
  if (RV_LOADING) return;
  if (!force && RV && Date.now() - RV_AT < 20000) return;
  RV_LOADING = true;
  api("/api/review/pats", { method: "POST", body: JSON.stringify({ peek: true }) })
    .then((r) => { const n = r.count || 0; if (n !== RV_PATS) { RV_PATS = n; if (currentView === "weak" && VS.phase === "hub") renderWeak(); if (currentView === "home" && S) renderHome(); } }).catch(() => {});
  try { rvSet(await api("/api/review/state", { method: "POST", body: "{}" })); } catch (e) { if (!RV) toast(e.message); }
  RV_LOADING = false;
  if (currentView === "weak" && VS.phase === "hub") renderWeak();
  if (currentView === "home" && S) renderHome();
}
// 답은 그 장을 떠날 때 한 번만 보냄(「잘못 들었어요」·기억 강도 변경 틈을 둠). 차례대로 보내 서로 덮어쓰지 않게 함
function rvCommit(x) {
  if (x.gram) return; // 문형 문제는 낱말 복습 간격과 상관없음
  const o = VS.out?.[x.id];
  if (!o || VS.sent?.[x.id]) return;
  VS.sent[x.id] = true;
  const grade = o.grade || (o.ok ? "good" : "again");
  const ok = grade !== "again";
  if (x.pat) { const d = x.d, ja = x.w; RV_CHAIN = RV_CHAIN.then(() => patLog([{ d, ok, grade, ja }])); return; } // 배운 문형 문장은 문형 장부에(낱말 간격과 따로)
  const body = JSON.stringify({ id: x.id, ok, grade });
  RV_CHAIN = RV_CHAIN.then(() => api("/api/review/answer", { method: "POST", body })).then((r) => {
    if (r?.xp != null) { S.xp = r.xp; S.todayXp = r.todayXp; renderTop(); }
  }).catch(() => {});
}
function rvSetGrade(x, grade, idx = -1) {
  if (!x || x.gram || !rvRecords(x)) return;
  const g = grade === "good" || grade === "hard" || grade === "again" ? grade : "good";
  const pass = g !== "again";
  const prev = VS.out?.[x.id];
  if (!prev) {
    VS.out[x.id] = { ok: pass, grade: g };
    VS.n++;
    if (pass) VS.passed++;
  } else {
    if (prev.ok && !pass && VS.passed > 0) VS.passed--;
    else if (!prev.ok && pass) VS.passed++;
    prev.ok = pass;
    prev.grade = g;
  }
  if (x.stage === "final") {
    if (!pass && idx >= 0) rvRepeat(x, idx);
    else if (pass) rvUnrepeat(x);
  }
  if (VS.sent?.[x.id]) {
    if (x.pat) {
      RV_CHAIN = RV_CHAIN.then(() => patLog([{ d: x.d, ok: pass, grade: g, recheck: true, ja: x.w }]));
    } else {
      const body = JSON.stringify({ id: x.id, ok: pass, grade: g, recheck: true });
      RV_CHAIN = RV_CHAIN.then(() => api("/api/review/answer", { method: "POST", body })).catch(() => {});
    }
  }
}
function rvMarkWrong(x) { rvSetGrade(x, "again"); }
function rvRecord(x, ok, grade = "") {
  if (!rvRecords(x)) return;
  const g = grade || (ok ? "good" : "again");
  const pass = g !== "again";
  if (!(x.id in VS.out)) { VS.out[x.id] = { ok: pass, grade: g }; VS.n++; if (pass) VS.passed++; }
  else if (!pass && VS.out[x.id].ok) rvSetGrade(x, "again");
}
function rvLeave() {
  clearVocabAutoTimer();
  clearFlashTimer();
  clearTimeout(VS._late);
  if (VS.phase === "rv" || VS.phase === "rvDone") { (VS.queue || []).forEach(rvCommit); RV_CHAIN.then(() => rvLoad(true)); }
  else if (VS.phase === "flash" && VS.dirty) { RV_CHAIN.then(() => rvLoad(true)); }
}
function rvPlan(queue) {
  const pool = (RV?.items || []).filter((y) => y.m);
  let k = 0;
  const out = queue.map((x) => {
    const useEx = x.kind !== "sentence" && !!x.ex && hasWordInExample(x.ex, x.w);
    const isLongSent = !useEx && isLongSentenceCard(x.w, x.kind);
    // 처음 보는 말은 보고 말하기, 익숙해지면 빈칸, 오래 기억한 말은 한국어만 보고 말하기
    let mode = !x.seen || !x.m ? "open" : x.box <= 1 ? "cloze" : "blind";
    // 회화·별표 등에서 넘어온 긴 통문장은 백지 암기 금지 → 문장 뼈대가 보이는 핵심 빈칸(cloze)으로 출제
    if (mode === "blind" && isLongSent) mode = "cloze";
    // 낱말 하나만 있을 때만 빈칸을 못 만들어 blind 전환 (일본어는 띄어쓰기가 없어 글자 수 기준으로 판별)
    const singleWord = LANG === "ja" ? normJaStr(x.w).length < 6 : String(x.w).trim().split(/\s+/).length < 2;
    if (mode === "cloze" && !useEx && singleWord) mode = "blind";
    // 세 번에 한 번은 듣고 뜻 고르기(시험에서 쓰는 힘)
    const type = x.seen > 0 && x.m && pool.length >= 6 && ++k % 3 === 0 ? "listen" : "speak";
    return { ...x, useEx, isLongSent, mode, type };
  });
  // 계속 틀리는 말(158): 세 번 넘게 틀렸고 아직 첫 칸에 머문 말은 말하기 대신 듣고 뜻 고르기로 내고 판의 맨 뒤로 보냄.
  // 틀리면 다음 날 맨 앞에 다시 나오는 얼개라, 발음(음성 인식) 때문에 못 넘어가는 말 몇 개가 날마다 복습의 앞자리를 차지했음(사용자 지적 12/12).
  // 듣고 맞히면 칸이 올라가고, 두 칸을 올라간 뒤에는 다시 말하기로 나옴
  const stuck = (x) => (x.wrong || 0) >= 3 && (x.box || 0) <= 1 && !!x.m && pool.length >= 6;
  return [...out.filter((x) => !stuck(x)), ...out.filter(stuck).map((x) => ({ ...x, type: "listen" }))];
}
// 새 낱말 배우기의 차례(126 사용자 제안, 127 학습법 점검으로 다듬음).
// 말하는 판: ① 보면서 읽기 ② 그 낱말만 빈칸 ③ 문장을 통째로 가리고, 다 끝나면 ④ 전체를 섞어 통째로 가리고 마지막 확인.
// 조용히 판: ① 카드로 보기 ② 뜻 보고 말 고르기 ③ 말 보고 뜻 고르기, 끝에 ④ 빈칸에 들어갈 말 고르기.
// 기록은 ④의 첫 답으로만 남김(따라 읽은 것 · 연습 단계는 기록하지 않음).
// 묶음(5개)을 엇갈리게 냄: 「묶음1 ①② → 묶음2 ①② → 묶음1 ③ → 묶음3 ①② → 묶음2 ③ …」. 카드 수는 그대로인데 같은 말 사이가 네 장에서 열 장쯤으로 벌어짐.
//   한 묶음 안에서만 돌리면 방금 본 것을 꺼내는 것이라 남지 않음(작은 묶음보다 사이를 벌리는 쪽이 나음: Kornell 2009).
// 「빈칸 한 번 더」는 ②를 처음에 틀린 말에만 끼움(rvClozeMore). 같은 날 되풀이는 세 번쯤 맞히면 효과가 줄어 맞힌 말에는 안 시킴.
// 예문에 그 말이 안 보이는 낱말(useEx 아님)은 빈칸을 만들 수 없어 뜻만 보고 그 말을 말하는 것으로 대신함.
function rvPlanNew(queue, silent) {
  const base = queue.map((x) => ({ ...x, type: "speak", useEx: x.kind !== "sentence" && !!x.ex && hasWordInExample(x.ex, x.w) }));
  const out = [];
  // 섞되, 앞 차례의 마지막 말이 다음 차례의 첫 말로 바로 또 나오지 않게
  const push = (a, extra) => {
    let b = shuffleItems(a);
    if (b.length > 1 && out.length && out[out.length - 1].id === b[0].id) b = [...b.slice(1), b[0]];
    for (const x of b) out.push({ ...x, ...extra(x) });
  };
  const parts = [];
  for (let i = 0; i < base.length; i += 5) parts.push(base.slice(i, i + 5));
  for (let t = 0; t <= parts.length; t++) {
    if (t < parts.length) {
      for (const x of parts[t]) out.push({ ...x, stage: "read", mode: "open" });
      if (silent) push(parts[t], () => ({ stage: "pick", useEx: false }));
      else push(parts[t], (x) => ({ stage: "cloze", mode: x.useEx ? "cloze" : "blind" }));
    }
    if (t > 0) {
      if (silent) push(parts[t - 1], () => ({ stage: "mean", type: "listen" }));
      else push(parts[t - 1], () => ({ stage: "blind", mode: "blind" }));
    }
  }
  push(base, () => ({ stage: "final", mode: "blind" }));
  return out;
}
// ②(낱말 빈칸)를 처음에 틀린 말만 빈칸을 한 번 더: 그 말의 「문장 가리고」 카드까지 가는 길 가운데쯤에 끼움. 자리가 없으면(바로 뒤에 오면) 안 끼움
function rvClozeMore(x, idx) {
  if (x.stage !== "cloze" || x.again || x._c2) return;
  x._c2 = true;
  const q = VS.queue.findIndex((y, k) => k > idx && y.id === x.id && y.stage === "blind" && !y.again);
  if (q < 0 || q - idx < 7) return;
  const y = { ...x, stage: "cloze2" }; delete y._sil; delete y._rep; delete y._c2;
  VS.queue.splice(Math.floor((idx + q) / 2) + 2, 0, y);
}
// 기록을 남기는 카드: 보통 복습 카드, 그리고 새 낱말 배우기의 마지막 확인
const rvRecords = (x) => !x.stage || x.stage === "final";
// 새 낱말 배우기에서 틀린 카드는 두 장 뒤에 다시 냄(맞힐 때까지 되풀이). 기록은 건드리지 않음
function rvRepeat(x, idx) {
  if (!x.stage || x.stage === "read" || x._rep) return;
  const y = { ...x, again: true }; delete y._sil; delete y._rep;
  x._rep = y;
  let p = Math.min(VS.queue.length, idx + 3);
  while (p < VS.queue.length && (VS.queue[p].id === x.id || VS.queue[p - 1]?.id === x.id)) p++; // 같은 말이 연달아 나오지 않게 한 칸씩 미룸
  VS.queue.splice(p, 0, y);
}
// 「맞게 말했는데 잘못 들었어요」: 다시 내려고 끼워 둔 카드를 뺌
function rvUnrepeat(x) {
  const k = x._rep ? VS.queue.indexOf(x._rep) : -1;
  if (k > VS.i) VS.queue.splice(k, 1);
  x._rep = null;
}
// kind: "" 오늘 복습 · "new" 새 낱말 배우기 · "bank" 이미 추가한 새 낱말만 복습 · "hard" 틀렸던 말만 · "saved" 별표한 말만
// scope: "" 전체(단어 먼저·문장 뒤) · "word" 단어·표현만 · "sent" 문장·배운 문형만
async function startReview(more = 0, silent = false, kind = "", n = 0, scope = "") {
  const sc = scope === "word" || scope === "sent" ? scope : "";
  VS = { phase: "loading", msg: kind === "new" ? "새 낱말을 준비하는 중" : kind === "bank" ? "추가한 새 낱말을 불러오는 중" : sc === "word" ? "단어 복습을 준비하는 중" : sc === "sent" ? "문장·문형 복습을 준비하는 중" : "복습을 준비하는 중" }; renderWeak();
  try {
    const [r, pp] = await Promise.all([
      api("/api/review/today", { method: "POST", body: JSON.stringify({ more, kind, n, scope: sc }) }),
      !kind && !silent && sc !== "word" ? api("/api/review/pats", { method: "POST", body: "{}" }).catch(() => null) : null, // 문장·문형 복습에만
      silent && LANG === "ja" ? Promise.race([loadJaPitch(), new Promise((ok) => setTimeout(ok, 2000))]) : null, // 읽기가 없는 말의 후리가나(rvReadOf)
    ]);
    if (VS.phase !== "loading") return; // 기다리다 뒤로 나감
    rvSet(r);
    const pats = (pp?.pats || []).map(rvPatItem);
    // 조용히 복습: 문장·문형 모드(또는 전체)에서만 끝낸 회차의 문형(문법) 문제 붙임(단어 복습에 섞지 않음)
    let gram = [];
    if (silent && !kind && sc !== "word") {
      const g = await api("/api/review/grammar", { method: "POST", body: "{}" }).catch(() => null);
      if (VS.phase !== "loading") return;
      gram = (g?.items || []).slice(0, 12);
      gram = shuffleItems(gram).slice(0, 4).map((x) => ({ ...x, gram: true, type: "gram", w: x.choices[x.answer], m: x.formula }));
    }
    const rawQ = sc === "word" ? (r.queue || []).filter((x) => !rvIsSent(x))
      : sc === "sent" ? (r.queue || []).filter((x) => rvIsSent(x))
      : [...(r.queue || []).filter((x) => !rvIsSent(x)), ...(r.queue || []).filter((x) => rvIsSent(x))];
    if (!rawQ.length && !gram.length && !pats.length) {
      VS = { phase: "hub" };
      toast(kind === "new" ? "새로 배울 낱말이 없어요." : kind === "bank" ? "아직 추가해 둔 새 낱말이 없어요." : sc === "word" ? "오늘 복습할 단어가 없어요!" : sc === "sent" ? "오늘 복습할 문장·문형이 없어요!" : kind ? "해당하는 말이 없어요." : "오늘 복습할 것이 없어요!");
      return renderWeak();
    }
    const planned = kind === "new" ? rvPlanNew(rawQ, silent)
      : sc === "word" ? rvPlan(rawQ)
      : sc === "sent" ? [...pats, ...rvPlan(rawQ), ...gram]
      : [...rvPlan(rawQ.filter((x) => !rvIsSent(x))), ...pats, ...rvPlan(rawQ.filter((x) => rvIsSent(x))), ...gram];
    VS = { phase: "rv", queue: planned, i: 0, out: {}, sent: {}, passed: 0, n: 0, retry: false, silent, kind, scope: sc };
  } catch (e) { toast(e.message); VS = { phase: "hub" }; }
  renderWeak();
}
async function rvKnown(ids, known, after, triaged = false) {
  try { rvSet(await api("/api/review/known", { method: "POST", body: JSON.stringify({ ids, known, triaged }) })); } catch (e) { toast(e.message); }
  after?.();
}

function renderReviewBox(root) {
  if (VS.phase === "bq") { if (BQ?.where === "weak") return renderBq(root); VS = { phase: "hub" }; }
  if (VS.phase === "rv") return reviewRun(root);
  if (VS.phase === "rvDone") return reviewDone(root);
  if (VS.phase === "flash") return renderFlashcards(root);
  if (VS.phase === "triage") return reviewTriage(root);
  if (VS.phase === "weaklist") { renderWeakList(root); root.prepend(backBar("틀린 문장 노트", goBack)); return; }
  if (VS.phase === "loading") return put(root, el("div", { class: "card" }, thinkingEl(VS.msg || "준비 중")));
  if (VS.phase !== "hub") VS = { phase: "hub" };
  if (!RV) { put(root, el("div", { class: "card" }, thinkingEl("복습함 불러오는 중"))); rvLoad(true); return; }
  rvLoad(); // 오래됐으면 뒤에서 새로 고침

  const t = RV.today, c = RV.counts, items = RV.items || [];
  const byId = new Map(items.map((x) => [x.id, x]));
  const nPat = RV_PATS;
  const qItems = (RV.queueIds || []).map((id) => byId.get(id)).filter(Boolean);
  const dueWords = typeof t.words === "number" ? t.words : qItems.filter((x) => !rvIsSent(x)).length;
  const dueSentsOnly = typeof t.sents === "number" ? t.sents : qItems.filter((x) => rvIsSent(x)).length;
  const dueSents = dueSentsOnly + nPat;
  const nAll = dueWords + dueSents;
  const mins = Math.max(1, Math.round((nAll * 15) / 60));
  const subParts = [];
  if (dueWords) subParts.push(`단어 ${dueWords}개`);
  if (dueSents) subParts.push(`문장·문형 ${dueSents}개`);
  const hero = el("div", { class: "card idcard vhub-hero" },
    el("div", { class: "id-top" },
      el("div", {}, el("div", { class: "id-sub" }, "오늘 복습"), el("div", { class: "id-rank" }, nAll ? `${nAll}개 · 약 ${mins}분` : "오늘 복습 끝!"),
        subParts.length ? el("div", { class: "id-sub" }, `${subParts.join(" · ")} (따로 복습)`) : null),
      el("div", { class: "id-streak" }, el("div", { class: "id-sub" }, "오늘 한 것"), el("b", {}, `${t.done}`))),
    el("div", { class: "id-foot", style: "margin-top:8px" },
      el("span", {}, `기다리는 말 ${c.waiting} · 헷갈리는 말 ${c.confusing} · 외운 말 ${c.mastered}`),
      el("span", {}, `한 판에 ${RV.cap}개씩`)));
  // 단어 복습과 문장·문형 복습을 명확히 분리(섞이지 않게)
  const startB = dueWords && dueSents
    ? el("div", { class: "rv-start-row" },
        el("button", { type: "button", class: "primary rv-start", onclick: () => startReview(0, false, "", 0, "word") }, `📖 단어 복습 ${dueWords}개 ▶`),
        el("button", { type: "button", class: "secondary rv-start-sub", onclick: () => startReview(0, false, "", 0, "sent") }, `💬 문장·문형 ${dueSents}개 ▶`))
    : dueWords
      ? el("button", { type: "button", class: "primary rv-start", onclick: () => startReview(0, false, "", 0, "word") }, `📖 오늘 단어 복습 ${dueWords}개 ▶`)
      : dueSents
        ? el("button", { type: "button", class: "primary rv-start", onclick: () => startReview(0, false, "", 0, "sent") }, `💬 문장·문형 복습 ${dueSents}개 ▶`)
        : c.waiting ? el("button", { type: "button", class: "secondary rv-start", onclick: () => startReview(10, false, "", 0, "word") }, "📖 단어 10개 더 복습") : null;
  // 말할 수도 들을 수도 없는 곳에서: 단어 조용히 / 문장·문형 조용히 분리 + 버스·이동 중 눈으로만 보고 넘기는 단어 플래시카드
  const silentB = el("div", { class: "row-btns", style: "margin-top:8px" },
    el("button", { type: "button", class: "rv-silent-btn", style: "flex:1;margin-top:0", onclick: () => startReview(dueWords ? 0 : c.waiting ? 10 : 0, true, "", 0, "word") }, "🔇 단어 조용히 복습"),
    el("button", { type: "button", class: "rv-silent-btn", style: "flex:1;margin-top:0", onclick: () => startReview(dueSentsOnly ? 0 : 0, true, "", 0, "sent") }, "🔇 문장·문형 조용히"));
  const wordCountAll = items.filter((x) => !rvIsSent(x)).length;
  const sentCountAll = items.filter((x) => rvIsSent(x)).length;
  const flashB = items.length
    ? el("button", { type: "button", class: "rv-flash-btn", onclick: () => startFlashcards("", wordCountAll ? "word" : "sent") },
        el("span", { class: "rv-flash-ico" }, "🃏"),
        el("div", { class: "rv-flash-txt" },
          el("b", {}, "단어 플래시카드 보고 넘기기"),
          el("span", {}, "버스·이동 중 단어만 눈으로 슥슥 (모름·애매 누르면 바로 뜻 표시)")))
    : null;
  const triageB = RV.needTriage
    ? el("button", { class: "challenge rv-triage", onclick: () => { VS = { phase: "triage", pick: {} }; renderWeak(); } },
        el("span", { class: "ico" }, "🧹"),
        el("div", {}, el("b", {}, `쌓인 ${c.unseen}개에서 아는 말 빼기`), el("span", {}, "한 번만 하면 돼요. 아는 말은 복습에 안 나와요")))
    : null;

  if (RVUI.scope === "word" && !wordCountAll && sentCountAll) RVUI.scope = "sent";
  else if (RVUI.scope === "sent" && !sentCountAll && wordCountAll) RVUI.scope = "word";
  const scopeFn = (x) => RVUI.scope === "word" ? !rvIsSent(x) : RVUI.scope === "sent" ? rvIsSent(x) : true;
  const scopedItems = items.filter(scopeFn);
  const scopedQueueIds = RVUI.scope === "word" && RV.queueWordIds ? RV.queueWordIds
    : RVUI.scope === "sent" && RV.queueSentIds ? RV.queueSentIds
    : (RV.queueIds || []);
  const groups = {
    today: scopedQueueIds.map((id) => byId.get(id)).filter((x) => x && scopeFn(x)),
    hard: scopedItems.filter((x) => !x.known && x.seen > 0 && ((x.wrong > 0 && x.box <= 1) || (x.lastGrade === "hard" && x.box <= 2))),
    all: scopedItems.filter((x) => !x.known && x.box < 4).reverse(),
    done: scopedItems.filter((x) => x.known || x.box >= 4).reverse(),
  };
  if (!groups[RVUI.tab]) RVUI.tab = "today";
  const scopeRow = wordCountAll && sentCountAll
    ? el("div", { class: "rv-scope-bar" }, [
        ["word", `📖 단어만 ${wordCountAll}`],
        ["sent", `💬 문장만 ${sentCountAll}`],
        ["all", `전체 ${items.length}`],
      ].map(([k, label]) => el("button", { type: "button", class: RVUI.scope === k ? "on" : "", onclick: () => { RVUI.scope = k; RVUI.open = ""; renderWeak(); } }, label)))
    : null;
  const seg = el("div", { class: "rv-seg" }, [["today", "오늘 할 것"], ["hard", "헷갈리는 말"], ["all", "전체"], ["done", "외운 말"]].map(([k, name]) =>
    el("button", { type: "button", class: RVUI.tab === k ? "on" : "", onclick: () => { RVUI.tab = k; RVUI.open = ""; renderWeak(); } }, `${name} ${groups[k].length}`)));
  const list = groups[RVUI.tab];
  const empty = { today: "오늘 할 복습을 다 했어요.", hard: "헷갈리는 말이 없어요.", all: "아직 담긴 말이 없어요. 코스를 한 회차 마치면 그날 배운 말이 들어와요.", done: "아직 외운 말이 없어요." }[RVUI.tab];
  const rows = list.length ? el("div", { class: "rv-list" }, list.slice(0, 150).map(rvRow)) : el("div", { class: "empty" }, empty);
  // 새 낱말 배우기 · 틀렸던 말만 · 별표한 말만(사용자 지적 12/6: 「코스에서 몇 개 써 본 낱말만 되풀이한다. 새 낱말 공부와 틀린 말 · 별표한 말 복습을 따로」)
  // 새 낱말: 급수별 낱말 은행에서 받아 오는 말만(수업에서 배운 말 · 별표한 말은 여기 안 나옴. 그것들은 「오늘 복습」에서).
  // 하루 분량은 서버가 급수 · 정답률 · 밀린 복습을 보고 정함(RV.plan). 권장량을 채운 뒤에도 10개씩 더 배울 수 있음
  const pl = RV.plan || { target: 20, learned: 0, left: 20, batch: 20, why: [], auto: 20 };
  // 낱말 은행이 비어 있으면 처음 누를 때 20초쯤 기다려야 해서, 복습함을 열 때 미리 채워 둠(은행이 20개 넘으면 서버가 아무것도 안 함)
  if (!RV_POOL_ASKED && typeof RV.pool === "number" && RV.pool < 20) { RV_POOL_ASKED = true; api("/api/vocab/refill", { method: "POST", body: "{}" }).then(() => { RV_AT = 0; }).catch(() => {}); }
  const nNew = pl.left > 0 ? pl.batch : 10;
  const learnNew = async (silent) => {
    newMain.disabled = newQuiet.disabled = true; newMain.textContent = "새 낱말을 고르는 중… (길면 20초쯤 걸려요)";
    try { await api("/api/vocab/today", { method: "POST", body: JSON.stringify({ n: nNew }) }); } catch (e) { toast(e.message); }
    startReview(0, silent, "new", nNew);
    // 공부하는 동안 다음 묶음을 미리 받아 둠(은행이 넉넉하면 서버가 아무것도 안 함)
    api("/api/vocab/refill", { method: "POST", body: "{}" }).catch(() => {});
  };
  const newMain = el("button", { type: "button", class: "secondary", style: "flex:1 1 auto;min-width:0", onclick: () => learnNew(false) }, pl.left > 0 ? `📗 새 낱말 ${nNew}개 배우기` : pl.hold ? "📗 그래도 새 낱말 10개 배우기" : "📗 오늘 권장량 완료 · 10개 더 배우기");
  // 말할 수 없는 곳(지하철)에서: 카드로 보고, 뜻 보고 고르기로 확인(사용자 요청 12/7)
  const newQuiet = el("button", { type: "button", class: "secondary", style: "flex:0 0 auto;padding-left:14px;padding-right:14px", title: "말하지 않고 눌러서만 배워요", onclick: () => learnNew(true) }, "🔇 조용히");
  const newB = el("div", { style: "display:flex;gap:8px;margin-top:8px" }, newMain, newQuiet);
  // 새 단어를 더 추가하지 않고 이미 추가해 둔 급수 새 낱말만 복습(오늘 추가한 것 먼저)
  const bankB = (c.bank || 0) > 0
    ? el("div", { style: "display:flex;gap:8px;margin-top:6px" },
        el("button", { type: "button", class: "secondary", style: "flex:1 1 auto;min-width:0", title: "새 단어를 더 추가하지 않고 이미 추가한 새 낱말만 복습해요", onclick: () => startReview(0, false, "bank") },
          `🔁 추가한 새 낱말만 복습 (${c.bankToday ? `오늘 ${c.bankToday} · ` : ""}${c.bank}개)`),
        el("button", { type: "button", class: "secondary", style: "flex:0 0 auto;padding-left:14px;padding-right:14px", title: "이미 추가한 새 낱말만 조용히 복습해요", onclick: () => startReview(0, true, "bank") }, "🔇 조용히"))
    : null;
  const setNew = async (val) => {
    try { await api("/api/vocab/settings", { method: "POST", body: JSON.stringify({ newPerDay: val }) }); RV_LOADING = false; await rvLoad(true); } catch (e) { toast(e.message); }
    renderWeak();
  };
  const mini = (label, fn) => el("button", { type: "button", class: "chip", style: "padding:2px 9px;font-size:12px", onclick: fn }, label);
  const planRow = el("div", { style: "margin:6px 2px 0;font-size:12.5px;color:var(--muted);text-align:center;line-height:1.55" },
    el("div", {}, el("b", { style: "color:var(--ink,inherit)" }, pl.hold ? "오늘은 복습 먼저" : `오늘 권장 ${pl.target}개`), ` · 배운 것 ${pl.learned}개`, pl.manual ? " · 직접 정함" : ""),
    pl.manual ? el("div", {}, pl.backlog > 20 ? `복습할 말이 ${pl.backlog}개 남아 있어요 · 기록으로 계산한 권장은 복습 먼저` : `기록으로 계산한 권장은 ${pl.auto}개`)
      : el("div", {}, pl.hold ? (pl.why || []).slice(-1)[0] : (pl.why || []).join(" · ")),
    el("div", { class: "chips", style: "justify-content:center;margin:5px 0 0" },
      mini("−5", () => setNew(Math.max(5, pl.target - 5))), mini("+5", () => setNew(pl.target + 5)),
      pl.manual ? mini("권장으로 되돌리기", () => setNew("auto")) : null));
  const lvRow = (RV.levelsAll || []).length ? el("div", { class: "chips", style: "margin:6px 0 2px;justify-content:center" },
    el("span", { style: "font-size:12px;color:var(--muted);align-self:center" }, "새 낱말 급수"),
    RV.levelsAll.map((lv) => el("button", { type: "button", class: "chip" + ((RV.levels || []).includes(lv) ? " on" : ""), onclick: async () => {
      const cur = new Set(RV.levels || []);
      if (cur.has(lv)) { if (cur.size <= 1) return toast("급수는 하나 이상 골라야 해요."); cur.delete(lv); } else cur.add(lv);
      try { await api("/api/vocab/settings", { method: "POST", body: JSON.stringify({ levels: RV.levelsAll.filter((x) => cur.has(x)) }) }); RV_POOL_ASKED = false; RV_LOADING = false; await rvLoad(true); } catch (e) { toast(e.message); }
      renderWeak();
    } }, lv))) : null;
  const pickRow = el("div", { class: "row-btns", style: "margin-top:8px" },
    el("button", { type: "button", class: "secondary", style: "flex:1;margin-top:0", disabled: !c.hard, onclick: () => startReview(0, false, "hard") }, `틀렸던 말만 ${c.hard || 0}`),
    el("button", { type: "button", class: "secondary", style: "flex:1;margin-top:0", disabled: !c.saved, onclick: () => startReview(0, false, "saved") }, `⭐ 별표한 말만 ${c.saved || 0}`));
  const moreB = null;
  const foot = el("div", { class: "rv-foot" },
    moreB,
    !RV.needTriage && c.unseen >= 5 ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { VS = { phase: "triage", pick: {} }; renderWeak(); } }, "아는 말 한꺼번에 빼기") : null,
    RV.weakCount ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { VS = { phase: "weaklist" }; renderWeak(); } }, `틀린 문장 노트 ${RV.weakCount}`) : null);
  put(root, hero, startB, bqReviewRow(), flashB, newB, bankB, planRow, lvRow, pickRow, silentB, triageB, scopeRow, seg, rows, foot);
}

function rvRow(x) {
  const open = RVUI.open === x.id;
  const sp = el("button", { type: "button", class: "vl-sp", onclick: (e) => { e.stopPropagation(); speak(x.w, { btn: sp }); } }, "🔊");
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const st = x.known ? "아는 말" : x.box >= 4 ? "외움" : !x.seen ? "새 말"
    : x.lastGrade === "hard" && x.box <= 2 ? "애매함"
    : x.wrong && x.box <= 1 ? "헷갈림"
    : (RV.queueIds || []).includes(x.id) ? "오늘" : x.due && x.due > today ? `${x.due.slice(5).replace("-", "/")} 복습` : "기다리는 중";
  const stCls = st === "헷갈림" ? " hot" : st === "애매함" ? " mid" : "";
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
    el("div", { class: "rv-row-top" }, el("b", { lang: LANG }, x.w), el("span", { class: "rv-st" + stCls }, st), sp),
    x.m ? el("div", { class: "rv-m" }, LANG === "ja" && x.r && x.r !== x.w ? [jaPitchNode(x.w, x.r, { compact: true }), " · ", x.m] : x.m) : null,
    open && x.ex ? el("div", { class: "rv-ex" }, el("div", {}, x.ex), x.exKo ? el("span", {}, x.exKo) : null) : null,
    acts);
}

function reviewRun(root) {
  clearVocabAutoTimer();
  const q = VS.queue || [];
  if (VS.i >= q.length) { VS.phase = "rvDone"; return reviewDone(root); }
  const idx = VS.i, x = q[idx];
  const leave = () => { clearVocabAutoTimer(); clearTimeout(VS._late); stopSpeak(); stopMyAudio(); if (rec) { try { rec.abort(); } catch {} } rvCommit(x); };
  const go = (n, peek = false) => { leave(); VS.i = Math.max(0, n); VS.retry = false; VS.peek = !!peek; renderWeak(); };
  const autoOn = rvAutoNextOn();
  const autoB = el("button", {
    type: "button",
    class: "rv-auto-btn" + (autoOn ? " on" : ""),
    title: autoOn ? "맞히면 자동으로 넘어가요 (누르면 직접 평가 모드로 전환)" : "맞혀도 기다려요 · 기억 강도를 직접 눌러 넘어가세요",
    onclick: (ev) => {
      ev.stopPropagation();
      const next = !rvAutoNextOn();
      setRvAutoNext(next);
      if (!next) clearVocabAutoTimer();
      toast(next ? "⚡ 자동 넘김 켜짐 (맞히면 3초 뒤 이동)" : "✋ 직접 평가 모드 (기억 강도를 눌러 이동)");
      renderWeak();
    },
  }, autoOn ? "⚡자동" : "✋직접");
  const head = el("div", { class: "rv-head" },
    el("button", { type: "button", class: "vt-back", onclick: () => { leave(); rvLeave(); VS = { phase: "hub" }; renderWeak(); } }, "‹ 나가기"),
    el("button", { type: "button", class: "rv-prev", disabled: idx === 0, title: "이전 단어의 정답과 해설 보기", onclick: (ev) => { ev.stopPropagation(); go(idx - 1, true); } }, "‹ 이전"),
    el("b", {}, `${idx + 1} / ${q.length}`),
    el("div", { class: "vt-bar" }, el("i", { style: `width:${Math.max(4, Math.round((idx / q.length) * 100))}%` })),
    autoB,
    x.pat ? null : el("button", { type: "button", class: "rv-known", title: "복습에서 빼요", onclick: () => { delete VS.out[x.id]; VS.queue = VS.queue.filter((y, k) => k <= idx || y.id !== x.id); rvKnown([x.id], true, () => go(idx + 1)); } }, "이미 아는 말"));

  if (VS.peek) return rvPeekCard(root, head, x, idx, go);
  if (VS.silent && x.stage === "read") return rvIntroCard(root, head, x, idx, go);
  if (VS.silent && x.stage === "final") return rvTypeCard(root, head, x, idx, go);
  if (VS.silent) return rvSilentCard(root, head, x, idx, go);
  if (x.type === "listen") return rvListenCard(root, head, x, idx, go);

  const mode = VS.retry ? "open" : x.mode;
  const target = x.useEx ? x.ex : x.w;
  const koHint = x.useEx ? (x.exKo || x.m || "") : (x.m || "");
  const wRd = jaRd(x.r), tRd = x.useEx ? "" : wRd;
  const wordOk = (t) => x.useEx && mode === "blind" && !x.stage && judgeSpeech(x.w, t, wRd, 78).ok; // 문장을 통째로 가린 복습 카드에서만 그 말만 말해도 통과. 빈칸 카드와 새 낱말 배우기는 문장 전체(126)
  const NEW_STAGE = { read: "① 새 낱말 · 보면서 읽기", cloze: x.useEx ? "② 낱말 빈칸 채워 말하기" : "② 뜻만 보고 말하기", cloze2: "빈칸 한 번 더", blind: x.useEx ? "③ 문장 가리고 말하기" : "③ 뜻만 보고 말하기", final: "④ 마지막 확인" };
  const stage = VS.retry ? "보고 다시 말하기" : x.pat ? "배운 문형 · 한국어만 보고 말하기" : x.stage ? (x.again ? "🔁 다시 · " : x.stage === "cloze2" ? "🔁 " : "") + NEW_STAGE[x.stage] : { open: x.seen ? "보고 말하기" : "새로 들어온 말 · 보고 말하기", cloze: x.isLongSent ? "핵심 빈칸 채워 말하기" : "빈칸 채워 말하기", blind: "한국어만 보고 말하기" }[mode];
  // 카드 위 한 줄(말·뜻)은 자리를 늘 잡아 둠 → 있는 카드와 없는 카드, 마이크 화면과 결과 화면에서 카드가 같은 자리
  const chip = el("div", { class: "rv-chip-slot" }, x.useEx && x.m
    ? el("div", { class: "vb-word-chip" }, mode === "open"
        ? [el("span", { class: "vbw-tag" }, "오늘의 말"), el("b", {}, x.w), el("span", { class: "vbw-m" }, x.m)]
        : [el("span", { class: "vbw-tag" }, mode === "blind" ? "이 말을 넣어서" : "빈칸의 뜻"), el("span", { class: "vbw-m" }, x.m)])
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
    coverOnSpeak: !VS.retry && !!x.seen, // 처음 보는 말은 말하는 동안에도 가리지 않음: 한 번 듣고 바로 가리면 외우기가 아니라 받아쓰기(사용자 지적 12/7)
    autoMic: !!VS.retry,
    quietStop: 2600,
    canPrev: idx > 0,
    onPrev: () => go(idx - 1, true),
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
      const patPass = false;
      const ok = jf.ok || jw;
      // 새 낱말 배우기의 연습 단계는 기록하지 않음. 마지막 확인의 첫 답만 기록. 틀린 카드는 두 장 뒤에 다시
      rvRecord(x, ok);
      if (!ok) { rvRepeat(x, idx); rvClozeMore(x, idx); }
      if (ok) addSpokenCount(1);
      rvResult(root, head, x, { idx, target, said, ok, wordOnly: !jf.ok && jw, patPass, go });
    },
  });
  if (x.pat && mode === "blind" && LANG === "ja" && x.patKo) {
    const cue = patCue(x.w, x.m, { pattern: x.patForm, pattern_ko: x.patKo });
    if (cue) micCard.querySelector(".spkc-prompt-zone .spkc-blind-box")?.before(patChip(cue, true));
  }
  micCard.classList.add("spkc-fixed");
  put(root, head, chip, micCard);
}

// 이전 단어로 돌아갔을 때: 문제를 다시 숨기지 않고 정답·뜻·예문·해설을 바로 펼쳐서 차분히 다시 확인(원하면 다시 풀기·내일 다시 보기 가능)
function rvPeekCard(root, head, x, idx, go) {
  const last = idx + 1 >= (VS.queue || []).length;
  const st = VS.out?.[x.id];
  const curG = st ? (st.grade || (st.ok ? "good" : "again")) : "";
  const stTag = !st ? "" : curG === "hard" ? ` · 🤔 애매함 (${rvDayLabel(rvNextDays(x, "hard"))})` : curG === "good" ? ` · ✓ 확실함 (${rvDayLabel(rvNextDays(x, "good"))})` : " · 🔁 내일 다시";
  const retryB = el("button", { type: "button", class: "secondary", style: "flex:1;margin-top:0", onclick: () => { stopSpeak(); VS.peek = false; VS.retry = false; renderWeak(); } }, "🔁 다시 풀어보기");
  const nextB = el("button", { type: "button", class: "primary", style: "flex:1;margin-top:0", onclick: () => go(idx + 1, false) }, last ? "끝내기 ▶" : "다음 ▶");
  const actions = el("div", { class: "row-btns", style: "margin-top:12px" }, retryB, nextB);
  if (x.gram) {
    const answer = x.choices[x.answer];
    const full = x.kind === "blank" ? x.q.replace(/_{2,}/, answer) : answer;
    const wrongChoice = x.kind === "fix" ? x.choices.find((c) => c !== answer) : "";
    const card = el("div", { class: "card spk-card rv-peek" },
      el("span", { class: "spkc-badge st-open" }, `👀 이전 문형 확인 · ${x.n}회차${stTag}`),
      el("div", { class: "note", style: "text-align:center;margin-top:6px" }, `${x.formula}${x.formula_ko ? " · " + x.formula_ko : ""}`),
      el("div", { class: "rv-peek-w", lang: LANG }, full),
      wrongChoice ? el("div", { class: "rv-peek-wrong", lang: LANG }, `✕ ${wrongChoice}`) : null,
      x.why_ko ? el("div", { class: "rv-peek-box" }, el("b", {}, "해설"), el("div", {}, x.why_ko)) : null,
      actions);
    put(root, head, card);
    return;
  }
  const spW = el("button", { type: "button", class: "tool", onclick: () => speak(x.w, { btn: spW }) }, "🔊 듣기");
  const spEx = x.ex ? el("button", { type: "button", class: "tool", onclick: () => speak(x.ex, { btn: spEx }) }, "🔊 예문") : null;
  const rateBar = rvRecords(x) && st
    ? el("div", { class: "rv-peek-rate" },
        el("div", { class: "rv-rate-cap" }, "기억 강도 바꾸기 (에빙하우스 복습 간격 반영)"),
        rvGradeBar(x, {
          current: curG,
          autoMs: 0,
          onPick: (g) => { rvSetGrade(x, g, idx); toast(rvGradeToast(x, g)); renderWeak(); },
        }))
    : null;
  const card = el("div", { class: "card spk-card rv-peek" },
    el("span", { class: "spkc-badge st-open" }, `👀 이전 단어 확인${stTag}`),
    el("div", { class: "rv-peek-w", lang: LANG }, x.w),
    x.r && x.r !== x.w ? el("div", { class: "rv-intro-r", lang: LANG === "ja" ? "ja" : "ko" }, jaPitchNode(x.w, x.r)) : null,
    x.m ? el("div", { class: "rv-intro-m" }, x.m) : null,
    x.ex ? el("div", { class: "rv-peek-box" }, el("b", { lang: LANG }, x.ex), x.exKo ? el("div", {}, x.exKo) : null) : null,
    el("div", { class: "model-tools", style: "justify-content:center;margin-top:10px" }, spW, spEx, starBtn({ text: x.w, reading: x.r || "", meaning_ko: x.m || "", kind: x.kind || "word", ex_ja: x.ex || "", ex_ko: x.exKo || "" })),
    rateBar,
    actions);
  put(root, head, card);
}

function rvResult(root, head, x, r) {
  const practice = !!x.stage && x.stage !== "final"; // 기록하지 않는 연습 카드
  const firstOk = practice ? !!r.ok : !!VS.out[x.id]?.ok;
  const sent = el("div");
  const rRd = x.useEx ? "" : jaRd(x.r);
  mountKaraoke(sent, r.target, { reading: rRd, keys: x.useEx ? [x.w] : [], maskMode: "open" }).revealAll(r.ok);
  const last = r.idx + 1 >= VS.queue.length;
  // 맞게 말했는데 음성 인식이 잘못 들은 경우: 통과로 고쳐 줌(틀린 말로 쌓이지 않게)
  const misB = !firstOk && r.said
    ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { rvUnrepeat(x); if (!practice) rvSetGrade(x, "good", r.idx); passFx({ vol: 0.1 }); r.go(r.idx + 1); } }, "맞게 말했는데 잘못 들었어요")
    : null;
  const canRate = firstOk && !practice && rvRecords(x);
  const gaveUpRate = !r.ok && !r.said && !practice && rvRecords(x);
  const rvHold = r.ok && !r.wordOnly && passHold(r.target, r.said, rRd);
  const autoMs = r.ok && !rvHold ? (canRate ? (rvAutoNextOn() ? (r.patPass ? 4500 : 3200) : 0) : 2200) : 0;
  const rateBar = canRate
    ? rvGradeBar(x, {
        current: VS.out[x.id]?.grade || "good",
        autoMs,
        onPick: (g) => {
          clearVocabAutoTimer();
          rvSetGrade(x, g, r.idx);
          if (g !== "good") toast(rvGradeToast(x, g));
          r.go(r.idx + 1);
        },
      })
    : gaveUpRate
      ? rvGradeBar(x, {
          current: VS.out[x.id]?.grade || "again",
          autoMs: 0,
          labels: [
            { g: "again", ico: "🎲", title: "모름·다시", sub: rvDayLabel(rvNextDays(x, "again")) },
            { g: "hard", ico: "🤔", title: "애매해요", sub: rvDayLabel(rvNextDays(x, "hard")) },
          ],
          onPick: (g) => {
            rvSetGrade(x, g, r.idx);
            toast(rvGradeToast(x, g));
            r.go(r.idx + 1);
          },
        })
      : null;
  const mix = x.pat && !r.ok && r.said ? patMixNote(r.target, r.said, x.patKo ? { pattern: x.patForm, pattern_ko: x.patKo } : null, true) : "";
  const label = r.patPass ? "✓ 문형이 맞아요" : mix ? "문형이 달라요" : r.ok ? (practice ? (x.stage === "read" ? "✓ 좋아요" : "✓ 통과") : firstOk ? (r.wordOnly || !x.useEx ? "✓ 통과" : "✓ 문장까지 통과!") : "좋아요! 내일 한 번 더 나와요") : r.said ? (x.stage && x.stage !== "read" ? "다시 확인 · 두 장 뒤에 또 나와요" : "다시 확인") : "정답";
  if (r.ok) {
    passFx(firstOk ? {} : { vol: 0.1 });
    nativeThenNext(r.target, { minMs: autoMs, set: (t) => { VS_AUTO_TIMER = t; }, alive: () => VS.phase === "rv" && VS.i === r.idx && currentView === "weak" && !!card?.isConnected, next: () => r.go(r.idx + 1), hold: !autoMs });
  } else {
    speak(r.target);
  }
  // 마이크 화면과 같은 뼈대(카드 위 한 줄 + 같은 높이의 카드 + 카드 안 이전/건너뛰기)
  const chip = el("div", { class: "rv-chip-slot" }, x.useEx && x.m
    ? el("div", { class: "vb-word-chip" }, el("span", { class: "vbw-tag" }, "오늘의 말"), el("b", {}, x.w), el("span", { class: "vbw-m" }, x.m))
    : null);
  // 기본은 통째로 다시 말하기, 긴 일본어 문장은 원할 때만 「✂️ 나눠서 말하기」 선택(무한루프·강제 2분할 방지)
  const koLine = fixEnGenderKo(r.target, x.useEx ? (x.exKo || "") : (x.m || ""), { hintIfMissing: true });
  const chunkOpts = !r.ok && r.said ? splitJaChunkOptions(r.target, rRd) : [];
  const rvNav = () => el("div", { class: "vt-card-nav" },
    el("button", { type: "button", disabled: r.idx === 0, onclick: () => r.go(r.idx - 1, true) }, "‹ 이전"),
    el("button", { type: "button", onclick: () => r.go(r.idx + 1) }, last ? "끝내기 ›" : "다음 ›"));
  const runChunks = () => {
    clearVocabAutoTimer(); stopSpeak(); stopMyAudio();
    chunkPractice(root, {
      target: r.target, reading: rRd, ko: koLine, chunkOpts, pre: [head, chip], base: 72,
      onExit: () => r.go(r.idx + 1),
      onFinish: (q) => {
        if (q.ok) passFx({ vol: 0.1 });
        const s2 = el("div");
        mountKaraoke(s2, r.target, { reading: rRd, keys: x.useEx ? [x.w] : [], maskMode: "open" }).revealAll(q.ok);
        const c2 = speakResultCard({
          ok: q.ok, label: q.ok ? "✓ 이어서 통과 · 뒤에서 한 번 더 나와요" : (q.why || "통째로 다시 말하거나 넘어갈 수 있어요"), target: r.target, keepBadge: true,
          main: q.ok || !q.said ? s2 : el("div", {}, chunkWobbleNote(q.parts || chunkOpts[0]?.parts, q.wobbly), pronDiff(r.target, q.said, rRd).node),
          notes: koLine ? el("div", { class: "spkc-res-ko" }, koLine) : null,
          heard: q.ok ? "" : q.said ? "내 말: " + q.said : "",
          said: q.said, reading: rRd, native: { alive: () => VS.phase === "rv" && VS.i === r.idx && currentView === "weak" },
          onNext: () => r.go(r.idx + 1),
          onRetry: q.retryFull,
          misLink: !q.ok && q.said ? el("button", { type: "button", class: "spkc-foot-link", onclick: () => { rvUnrepeat(x); if (!practice) rvSetGrade(x, "good", r.idx); passFx({ vol: 0.1 }); r.go(r.idx + 1); } }, "맞게 말했는데 잘못 들었어요") : null,
          extra: !q.ok ? el("button", { type: "button", class: "spkc-foot-link", style: "margin-top:2px", onclick: q.retryChunks }, "✂️ 토막부터 다시 연습하기") : null,
          onTouch: clearVocabAutoTimer,
          nextTitle: last ? "끝내기" : "다음",
          nav: rvNav(),
        });
        c2.classList.add("spkc-fixed");
        put(root, head, chip, c2);
      },
    });
  };
  let card = null;
  const isLongSent = x.isLongSent || (!x.useEx && isLongSentenceCard(r.target, x.kind));
  const altPass = (text) => {
    rvUnrepeat(x);
    if (!practice && VS.out[x.id] && !VS.out[x.id].ok) rvSetGrade(x, "good", r.idx);
    addSpokenCount(1);
    passFx({ vol: 0.1 });
    if (card?.isConnected) {
      card.classList.remove("is-bad"); card.classList.add("is-ok");
      const pill = card.querySelector(".spk-pill");
      if (pill) { pill.className = "spk-pill ok"; pill.textContent = text; }
    }
  };
  // 상황 보고 말하기 비활성화(v174): 항상 한국어 뜻(ko)을 보고 말하며, 긴 문장 오답 시에만 비슷한 표현 판정
  const useSit = false;
  const altEl = useSit && !r.ok && r.said
    ? sitAltBox(x, r.said, () => altPass("✓ 통하는 말이에요"))
    : !r.ok && r.said && isLongSent
      ? altCard(r.target, r.said, koLine, (v) => { if (v === "ok_alt") altPass("✓ 통하는 다른 표현이에요"); }, true)
      : null;
  const chunkBtn = chunkOpts.length ? el("button", { type: "button", class: "tool chunk-pick-btn", style: "margin-top:4px", onclick: runChunks }, "✂️ 나눠서 말하기") : null;
  const extraSlot = (altEl || chunkBtn) ? el("div", { class: "chunk-extra-slot" }, chunkBtn, altEl) : null;
  card = speakResultCard({
    ok: r.ok, label, target: r.target, keepBadge: true,
    main: r.ok || !r.said ? sent : pronDiff(r.target, r.said, rRd).node,
    notes: x.pat
      ? el("div", {}, koLine ? el("div", { class: "spkc-res-ko" }, koLine) : null,
          r.patPass ? el("div", { class: "note good", style: "text-align:center;margin-top:6px" }, "문형을 맞게 골랐어요. 나머지는 모범 문장과 견줘 보세요.") : null,
          mix ? el("div", { class: "pat-mix" }, (useSit ? "모범 답과 다른 문형이에요. " : "") + mix.replace("문형이 달라요. ", "")) : null,
          useSit && x.use_ko ? el("div", { class: "sit-use" }, el("b", {}, "이럴 때 써요"), el("span", {}, x.use_ko)) : null)
      : koLine ? el("div", { class: "spkc-res-ko" }, koLine) : null,
    heard: r.ok ? "" : r.said ? "내 말: " + r.said : "듣고 나서 🎤를 눌러 따라 말해 보세요",
    said: r.wordOnly ? "" : r.said, reading: rRd,
    onNext: () => r.go(r.idx + 1),
    onRetry: () => { clearVocabAutoTimer(); stopSpeak(); VS.retry = true; renderWeak(); },
    misLink: misB || rateBar,
    extra: extraSlot,
    onTouch: () => { clearVocabAutoTimer(); rateBar?.stopAuto?.(); },
    nextTitle: last ? "끝내기" : "다음",
    nav: rvNav(),
  });
  card.classList.add("spkc-fixed");
  if (useSit && altEl) card.classList.add("rv-sit-res"); // 낮은 화면에서 풀이가 모범 문장 자리를 밀어내지 않게(app.css)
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
      rvRecord(x, ok);
      if (!ok) rvRepeat(x, idx);
      grid.querySelectorAll("button").forEach((bb) => { bb.disabled = true; if (bb.textContent === answer) bb.classList.add("ok"); });
      if (!ok) b.classList.add("bad");
      reveal.hidden = false;
      nextB.disabled = false;
      rvRevealFit(card, grid);
      if (ok) VS_AUTO_TIMER = qfLater(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, 1400);
    };
    return b;
  }));
  const card = el("div", { class: "card spk-card rv-listen rv-quiz", onclick: () => { if (picked) clearVocabAutoTimer(); } },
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
// 조용히 새 낱말 익히기: 소리 없이 카드로 봄(말 · 읽는 법 · 뜻 · 예문). 카드 아무 데나 누르면 다음
function rvIntroCard(root, head, x, idx, go) {
  const rd = x.r || rvReadOf(x.w);
  const nextB = el("button", { type: "button", class: "primary", onclick: (ev) => { ev.stopPropagation(); go(idx + 1); } }, "다음 ▶");
  const card =
    el("div", { class: "card spk-card rv-listen rv-quiz", onclick: () => go(idx + 1) },
      el("div", { class: "les-quiz-scroll" },
        el("div", { class: "les-quiz-top" },
          el("span", { class: "spkc-badge st-cloze" }, "🔇 ① 새 낱말 · 보고 익히기"),
          el("div", { class: "rv-sil-q rv-intro-w", lang: LANG }, x.w),
          rd && rd !== x.w ? el("div", { class: "rv-intro-r", lang: LANG === "ja" ? "ja" : "ko" }, jaPitchNode(x.w, rd)) : null,
          el("div", { class: "rv-intro-m" }, x.m)),
        x.ex ? el("div", { class: "rv-ans" }, el("div", { class: "note", lang: LANG }, x.ex), x.exKo ? el("span", {}, x.exKo) : null) : null),
      nextB);
  put(root, head, card);
  fitCardToScreen(card);
}
// 조용히 새 낱말 배우기의 마지막 확인: 보기에서 고르지 않고 직접 써서 떠올림(128). 고르는 것보다 떠올려 쓰는 쪽이 오래 남음.
// 일본어는 읽는 법을 로마자나 가나로(치는 대로 가나로 바뀜), 한자로 쳐도 됨. 영어는 철자(대소문자 · 띄어쓰기 · 문장부호는 봐줌)
function rvTypeCard(root, head, x, idx, go) {
  const en = LANG === "en";
  const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blanked = x.useEx && x.ex ? x.ex.replace(new RegExp(esc(x.w), "i"), "_____") : "";
  const hasBlank = blanked.includes("_____");
  const norm = (t) => normJaStr(t).replace(/づ/g, "ず").replace(/ぢ/g, "じ");
  const right = (typed) => (en
    ? wrLetters(wrNormWord(x.w)) === wrLetters(wrNormWord(typed))
    : norm(x.r || x.w) === norm(romaToKana(typed, true)) || normJaStr(x.w) === normJaStr(typed));
  let done = false;
  const inp = el("input", { type: "text", class: "wr-input", lang: en ? "en" : "ja", autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", enterkeyhint: "done", placeholder: en ? "영어로 써 보세요" : "읽는 법을 로마자나 가나로" });
  inp.addEventListener("input", (e) => { if (done || en || e.isComposing) return; const v = romaToKana(inp.value); if (v !== inp.value) inp.value = v; });
  const reveal = el("div", { class: "rv-ans", hidden: true }, el("b", {}, !en && x.r && x.r !== x.w ? `${x.w}（${x.r}） · ${x.m}` : `${x.w} · ${x.m}`), x.ex ? el("div", { class: "note", lang: LANG }, x.ex) : null);
  const rateSlot = el("div", { class: "rv-rate-slot", hidden: true });
  let rateBar = null;
  const nextB = el("button", { type: "button", class: "primary" }, "확인");
  const giveUp = el("button", { type: "button", class: "spkc-foot-link" }, "모르겠어요 · 정답 보기");
  const submit = (blank) => {
    if (done) return go(idx + 1);
    const typed = blank ? "" : inp.value.trim();
    if (!typed && !blank) { inp.focus(); return; }
    done = true;
    const ok = !blank && right(typed);
    rvRecord(x, ok);
    if (!ok) rvRepeat(x, idx);
    inp.readOnly = true; inp.blur(); // 자판을 내려 정답과 「다음」이 보이게
    inp.classList.add(ok ? "ok" : "no");
    reveal.hidden = false; giveUp.hidden = true;
    nextB.textContent = idx + 1 >= VS.queue.length ? "끝내기 ▶" : "다음 ▶";
    if (ok && rvRecords(x)) {
      const autoMs = rvAutoNextOn() ? 3200 : 0;
      rateBar = rvGradeBar(x, {
        current: "good",
        autoMs,
        onPick: (g) => { clearVocabAutoTimer(); rvSetGrade(x, g, idx); if (g !== "good") toast(rvGradeToast(x, g)); go(idx + 1); },
      });
      put(rateSlot, rateBar);
      rateSlot.hidden = false;
      if (autoMs > 0) VS_AUTO_TIMER = qfLater(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, autoMs);
    } else if (ok) {
      VS_AUTO_TIMER = qfLater(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, 1000);
    }
  };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); submit(false); } });
  nextB.onclick = () => submit(false);
  giveUp.onclick = () => submit(true);
  const card =
    el("div", { class: "card spk-card rv-listen rv-quiz rv-type", onclick: () => { if (done) { clearVocabAutoTimer(); rateBar?.stopAuto?.(); } } },
      el("div", { class: "les-quiz-top" },
        el("span", { class: "spkc-badge st-cloze" }, "🔇 " + (x.again ? "🔁 다시 · " : "④ 마지막 확인 · ") + (hasBlank ? "빈칸에 들어갈 말 쓰기" : `뜻 보고 ${LNAME} 쓰기`)),
        hasBlank ? [el("div", { class: "rv-sil-q", lang: LANG }, blanked), el("div", { class: "note" }, x.exKo || ""), el("div", { class: "rv-type-m" }, `빈칸의 뜻 · ${x.m}`)] : el("div", { class: "rv-sil-q" }, x.m)),
      inp, nextB, reveal, rateSlot, giveUp);
  put(root, head, card);
  setTimeout(() => { if (card.isConnected && VS.i === idx) inp.focus(); }, 60);
}
// 조용히 복습의 읽는 법(185. 사용자 요청 2027-01-02): 소리가 없는 판이라 문제 · 보기 · 정답의 일본어에 후리가나를 붙임
// 담긴 읽기가 없으면 사전(ja-pitch.tsv)에서 읽기가 하나뿐인 말만 채움. 今日 처럼 갈리는 말은 틀린 읽기를 보일 수 있어 비워 둠
function rvReadOf(w, r = "") {
  if (LANG !== "ja" || !w) return r || "";
  const own = jaFitReading(w, r);
  if (own) return own;
  const t = String(w).trim();
  for (const suf of ["", "する", "な", "に"]) {
    if (suf && !t.endsWith(suf)) continue;
    const c = JA_PITCH.w2r.get(suf ? t.slice(0, -suf.length) : t);
    if (c?.length === 1) return c[0] + suf;
  }
  return "";
}
// 한자 · 숫자 자리에만 읽기를 나눠 붙임: 締め切り + しめきり → [締|し][め][切|き][り]. 자리가 안 맞으면 null
const FURI_RUN_RE = /[0-9０-９A-Za-zＡ-Ｚａ-ｚ〇々ヶ一-鿿㐀-䶿]/;
const FURI_SKIP_RE = /[\s、。，．・「」『』（）()！？!?…〜~'",.:：\/-]/;
function furiParts(w, r) {
  const R = [...kataToHira(r)].filter((c) => !FURI_SKIP_RE.test(c)).join("");
  const toks = [];
  for (const c of String(w)) {
    const k = FURI_RUN_RE.test(c) ? "run" : FURI_SKIP_RE.test(c) ? "skip" : "kana";
    const last = toks[toks.length - 1];
    if (last && last.k === k) last.t += c; else toks.push({ k, t: c });
  }
  const dead = new Set();
  const walk = (i, j) => {
    if (i === toks.length) return j === R.length ? [] : null;
    const key = i + ":" + j;
    if (dead.has(key)) return null;
    const { k, t } = toks[i];
    if (k !== "run") {
      const h = k === "skip" ? "" : kataToHira(t);
      const rest = R.startsWith(h, j) ? walk(i + 1, j + h.length) : null;
      if (rest) return [{ t }, ...rest];
    } else {
      for (let e = j + 1; e <= Math.min(R.length, j + [...t].length * 5 + 2); e++) {
        const rest = walk(i + 1, e);
        if (rest) return [{ t, r: R.slice(j, e) }, ...rest];
      }
    }
    dead.add(key);
    return null;
  };
  return walk(0, 0);
}
function furiNode(w, r) {
  const rd = LANG === "ja" && FURI_RUN_RE.test(w || "") ? rvReadOf(w, r) : "";
  if (!rd || rd === w) return String(w || "");
  const parts = furiParts(w, rd) || ([...w].length <= 12 ? [{ t: w, r: rd }] : null);
  if (!parts) return String(w);
  return el("bdi", { class: "furi", lang: "ja" }, parts.map((p) => (p.r && p.r !== p.t.toLowerCase() ? el("ruby", {}, p.t, el("rt", {}, p.r)) : p.t)));
}
function rvSilentCard(root, head, x, idx, go) {
  if (x.gram) return rvGramCard(root, head, x, idx, go);
  const rdOf = new Map([...(RV?.items || []), ...(VS.queue || []), x].filter((y) => y.w && y.r).map((y) => [y.w, y.r]));
  const toKo = x.type === "listen"; // 영어 → 뜻
  const answer = toKo ? x.m : x.w;
  if (!x._sil) {
    const pool = [...new Set((RV?.items || []).map((y) => (toKo ? y.m : y.w)).filter((v) => v && v !== answer))];
    // 영어를 고를 때는 길이가 비슷한 말을 보기로(낱말엔 낱말, 표현엔 표현)
    const near = toKo ? pool : pool.sort((a, b) => Math.abs(a.split(" ").length - answer.split(" ").length) - Math.abs(b.split(" ").length - answer.split(" ").length)).slice(0, 8);
    // 방금 익힌 말의 확인은 같이 익힌 말들을 보기로(처음 보는 말이라 딴 말 사이에서는 너무 쉽게 골라짐)
    const mates = x.stage ? shuffleItems([...new Set(VS.queue.filter((y, k) => y.stage === "read" && k < idx && y.id !== x.id).map((y) => (toKo ? y.m : y.w)))].filter((v) => v && v !== answer)).slice(0, 3) : [];
    x._sil = shuffleItems([answer, ...mates, ...shuffleItems(near.filter((v) => !mates.includes(v))).slice(0, 3 - mates.length)]);
  }
  let picked = false, wrong = false;
  const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blanked = !toKo && x.useEx && x.ex ? x.ex.replace(new RegExp(esc(x.w), "i"), "_____") : "";
  const hasBlank = blanked.includes("_____");
  // 정답은 보기에서 초록으로 표시되므로 아래에는 「말 · 뜻」 한 줄과 예문만(카드 안에서도 스크롤이 안 생기게 짧게)
  const reveal = el("div", { class: "rv-ans", hidden: true }, el("b", {}, furiNode(x.w, x.r), ` · ${x.m}`), x.ex ? el("div", { class: "note", lang: LANG }, x.ex) : null);
  const rateSlot = el("div", { class: "rv-rate-slot", hidden: true });
  let rateBar = null;
  const nextB = el("button", { type: "button", class: "primary", disabled: true, onclick: () => go(idx + 1) }, idx + 1 >= VS.queue.length ? "끝내기 ▶" : "다음 ▶");
  const giveUpB = el("button", { type: "button", class: "spkc-foot-link rv-giveup-btn" }, "🤔 잘 모르겠어요 · 뜻 바로 보기");
  const finishChoice = (ok, clickedBtn = null) => {
    if (picked) return;
    picked = true;
    wrong = !ok;
    giveUpB.hidden = true;
    rvRecord(x, ok);
    if (!ok) rvRepeat(x, idx);
    grid.querySelectorAll("button").forEach((bb) => { bb.disabled = true; if (bb._c === answer) bb.classList.add("ok"); });
    if (!ok && clickedBtn) clickedBtn.classList.add("bad");
    reveal.hidden = false;
    nextB.disabled = false;
    if (ok && rvRecords(x)) {
      const autoMs = rvAutoNextOn() ? 3200 : 0;
      rateBar = rvGradeBar(x, {
        current: "good",
        autoMs,
        onPick: (g) => { clearVocabAutoTimer(); rvSetGrade(x, g, idx); if (g !== "good") toast(rvGradeToast(x, g)); go(idx + 1); },
      });
      put(rateSlot, rateBar);
      rateSlot.hidden = false;
      rvRevealFit(card, grid);
      if (autoMs > 0) VS_AUTO_TIMER = qfLater(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, autoMs);
    } else if (!ok && rvRecords(x)) {
      rateBar = rvGradeBar(x, {
        current: "again",
        autoMs: 0,
        labels: [
          { g: "again", ico: "🎲", title: "모름·내일", sub: rvDayLabel(rvNextDays(x, "again")) },
          { g: "hard", ico: "🤔", title: "애매해요", sub: rvDayLabel(rvNextDays(x, "hard")) },
        ],
        onPick: (g) => { rvSetGrade(x, g, idx); toast(rvGradeToast(x, g)); go(idx + 1); },
      });
      put(rateSlot, rateBar);
      rateSlot.hidden = false;
      rvRevealFit(card, grid);
    } else {
      rvRevealFit(card, grid);
      // 연습 단계는 1초 뒤 스스로 다음. 틀리면 정답을 읽고 「다음」을 눌러야 넘어감(178. 예전에는 카드 아무 데나 눌러도 넘어갔음)
      if (ok) VS_AUTO_TIMER = qfLater(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, 1000);
    }
  };
  giveUpB.onclick = (ev) => { ev.stopPropagation(); finishChoice(false, null); };
  const grid = el("div", { class: "rv-choices" }, x._sil.map((c) => {
    const b = el("button", { type: "button", class: "choice", lang: toKo ? "ko" : LANG }, toKo ? c : furiNode(c, rdOf.get(c)));
    b._c = c; // 후리가나가 섞이면 textContent 로는 정답을 못 견줌
    b.onclick = (ev) => { ev.stopPropagation(); finishChoice(c === answer, b); };
    return b;
  }));
  const card =
    el("div", { class: "card spk-card rv-listen rv-quiz", onclick: () => { if (picked) { clearVocabAutoTimer(); rateBar?.stopAuto?.(); } } },
      el("div", { class: "les-quiz-scroll" },
        el("div", { class: "les-quiz-top" },
          el("span", { class: "spkc-badge st-cloze" }, "🔇 " + (x.again ? "🔁 다시 · " : ({ pick: "② ", mean: "③ ", final: "④ 마지막 확인 · " }[x.stage] || "")) + (toKo ? `${LNAME} 보고 뜻 고르기` : hasBlank ? "빈칸에 들어갈 말 고르기" : `뜻 보고 ${LNAME} 고르기`)),
          toKo ? el("div", { class: "rv-sil-q", lang: LANG }, furiNode(x.w, x.r))
            : hasBlank ? [el("div", { class: "rv-sil-q", lang: LANG }, blanked), el("div", { class: "note" }, x.exKo || x.m)]
            : el("div", { class: "rv-sil-q" }, x.m)),
        grid, giveUpB, el("div", { class: "les-why-slot" }, reveal, rateSlot)),
      nextB);
  put(root, head, card);
  fitCardToScreen(card);
}

function rvListenCard(root, head, x, idx, go) {
  if (!x._choices) {
    const others = shuffleItems([...new Set((RV?.items || []).map((y) => y.m).filter((m) => m && m !== x.m))]).slice(0, 3);
    x._choices = shuffleItems([x.m, ...others]);
  }
  let picked = false, wrong = false;
  const sp = el("button", { type: "button", class: "rv-listen-btn" }, "🔊 다시 듣기"); sp.onclick = (ev) => { ev.stopPropagation(); speak(x.w, { btn: sp }); };
  const reveal = el("div", { class: "rv-ans", hidden: true }, el("b", {}, x.w), el("span", {}, x.m), x.ex ? el("div", { class: "note" }, x.ex) : null);
  const rateSlot = el("div", { class: "rv-rate-slot", hidden: true });
  let rateBar = null;
  // 「다음」 단추와 정답 자리는 처음부터 잡아 둠(고른 뒤에 카드가 늘어나지 않게)
  const nextB = el("button", { type: "button", class: "primary", disabled: true, onclick: () => go(idx + 1) }, idx + 1 >= VS.queue.length ? "끝내기 ▶" : "다음 ▶");
  const giveUpB = el("button", { type: "button", class: "spkc-foot-link rv-giveup-btn" }, "🤔 잘 모르겠어요 · 뜻 바로 보기");
  const finishListen = (ok, clickedBtn = null) => {
    if (picked) return;
    picked = true;
    wrong = !ok;
    giveUpB.hidden = true;
    rvRecord(x, ok);
    grid.querySelectorAll("button").forEach((bb) => { bb.disabled = true; if (bb.textContent === x.m) bb.classList.add("ok"); });
    if (!ok && clickedBtn) clickedBtn.classList.add("bad");
    reveal.hidden = false;
    nextB.disabled = false;
    if (ok) {
      passFx();
      if (rvRecords(x)) {
        const autoMs = rvAutoNextOn() ? 3200 : 0;
        rateBar = rvGradeBar(x, {
          current: "good",
          autoMs,
          onPick: (g) => { clearVocabAutoTimer(); rvSetGrade(x, g, idx); if (g !== "good") toast(rvGradeToast(x, g)); go(idx + 1); },
        });
        put(rateSlot, rateBar);
        rateSlot.hidden = false;
        if (autoMs > 0) VS_AUTO_TIMER = qfLater(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, autoMs);
      } else {
        VS_AUTO_TIMER = qfLater(() => { VS_AUTO_TIMER = null; if (VS.phase === "rv" && VS.i === idx) go(idx + 1); }, 1100);
      }
    } else {
      speak(x.w);
      if (rvRecords(x)) {
        rateBar = rvGradeBar(x, {
          current: "again",
          autoMs: 0,
          labels: [
            { g: "again", ico: "🎲", title: "모름·내일", sub: rvDayLabel(rvNextDays(x, "again")) },
            { g: "hard", ico: "🤔", title: "애매해요", sub: rvDayLabel(rvNextDays(x, "hard")) },
          ],
          onPick: (g) => { rvSetGrade(x, g, idx); toast(rvGradeToast(x, g)); go(idx + 1); },
        });
        put(rateSlot, rateBar);
        rateSlot.hidden = false;
      }
    }
  };
  giveUpB.onclick = (ev) => { ev.stopPropagation(); finishListen(false, null); };
  const grid = el("div", { class: "rv-choices" }, x._choices.map((m) => {
    const b = el("button", { type: "button", class: "choice" }, m);
    b.onclick = (ev) => { ev.stopPropagation(); finishListen(m === x.m, b); };
    return b;
  }));
  const card = el("div", { class: "card spk-card rv-listen rv-quiz", onclick: () => { if (picked) { clearVocabAutoTimer(); rateBar?.stopAuto?.(); } } },
    el("div", { class: "les-quiz-scroll" },
      el("div", { class: "les-quiz-top" }, el("span", { class: "spkc-badge st-cloze" }, "듣고 뜻 고르기"), el("div", { class: "rv-listen-ico" }, "🎧"), sp),
      grid, giveUpB, el("div", { class: "les-why-slot" }, reveal, rateSlot)),
    nextB);
  put(root, head, el("div", { class: "rv-chip-slot" }), card);
  setTimeout(() => { if (VS.phase === "rv" && VS.i === idx && !picked) speak(x.w, { btn: sp }); }, 250);
}

function reviewDone(root) {
  const q = VS.queue || [];
  q.forEach(rvCommit);
  RV_CHAIN.then(() => rvLoad(true));
  const seenIds = new Set();
  const graded = q.filter((x) => !x.gram && VS.out[x.id] && !seenIds.has(x.id) && seenIds.add(x.id));
  const gradeOf = (x) => VS.out[x.id]?.grade || (VS.out[x.id]?.ok ? "good" : "again");
  const goodList = graded.filter((x) => gradeOf(x) === "good");
  const hardList = graded.filter((x) => gradeOf(x) === "hard");
  const missed = graded.filter((x) => gradeOf(x) === "again");
  const doneRow = (m, badgeText, badgeCls, showEdit = false) => {
    const cur = gradeOf(m);
    const sp = el("button", { type: "button", class: "vl-sp", onclick: () => speak(m.w, { btn: sp }) }, "🔊");
    const edit = showEdit ? el("div", { class: "rv-done-pills" },
      [["again", "🎲 우연"], ["hard", "🤔 애매"], ["good", "✨ 확실"]].map(([g, txt]) =>
        el("button", {
          type: "button",
          class: `rv-dpill is-${g}${cur === g ? " on" : ""}`,
          onclick: () => {
            if (cur === g) return;
            rvSetGrade(m, g);
            toast(rvGradeToast(m, g));
            reviewDone(root);
          },
        }, txt))) : null;
    return el("div", { class: "rv-row" },
      el("div", { class: "rv-row-top" }, el("b", { lang: LANG }, m.w), badgeText ? el("span", { class: "rv-st " + badgeCls }, badgeText) : null, sp),
      m.m ? el("div", { class: "rv-m" }, m.m) : null,
      edit);
  };
  const summaryParts = [`확실함 ${goodList.length}`];
  if (hardList.length) summaryParts.push(`애매함 ${hardList.length}`);
  if (missed.length) summaryParts.push(`내일 다시 ${missed.length}`);
  put(root,
    el("div", { class: "card vt-done-card" },
      el("div", { class: "vt-done-emo" }, missed.length || hardList.length ? "👏" : "🏆"),
      el("div", { class: "big", style: "text-align:center" }, "오늘 복습 끝"),
      el("div", { class: "note", style: "text-align:center" }, `${VS.n}개 완료 (${summaryParts.join(" · ")}). 에빙하우스 곡선에 맞춰 다음 복습 날을 잡았어요.`),
      spokenStatsEl()),
    hardList.length
      ? el("div", { class: "card" },
          el("div", { class: "h", style: "margin-top:0" }, `🤔 애매해서 짧은 간격으로 다시 볼 말 ${hardList.length}개`),
          el("div", { class: "rv-list" }, hardList.map((m) => doneRow(m, rvDayLabel(rvNextDays(m, "hard")), "mid", true))))
      : null,
    missed.length
      ? el("div", { class: "card" },
          el("div", { class: "h", style: "margin-top:0" }, `🔁 내일(1일 차) 다시 볼 말 ${missed.length}개`),
          el("div", { class: "rv-list" }, missed.map((m) => doneRow(m, "내일", "hot", true))))
      : null,
    goodList.length
      ? el("details", { class: "card rv-done-edit", open: !!VS.doneEditOpen, ontoggle: (ev) => { VS.doneEditOpen = !!ev.currentTarget.open; } },
          el("summary", {}, `방금 통과한 말 중 애매함·우연히 맞힘 표시하기 (${goodList.length}개)`),
          el("div", { class: "rv-list", style: "margin-top:8px" }, goodList.map((m) => doneRow(m, rvDayLabel(rvNextDays(m, "good")), "", true))))
      : null,
    el("button", { class: "primary", style: "margin-top:10px", onclick: () => { VS = { phase: "hub" }; renderWeak(); } }, "복습함으로"),
    q.length ? el("button", { type: "button", class: "secondary", style: "width:100%;margin-top:8px", onclick: () => { VS.phase = "rv"; VS.i = q.length - 1; VS.retry = false; VS.peek = true; renderWeak(); } }, "‹ 마지막 단어 다시 보기") : null,
    VS.kind === "bank" ? el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => startReview(0, VS.silent, "bank") }, "🔁 추가한 새 낱말 한 번 더 복습")
      : (RV?.counts?.dueLeft || 0) > 0 ? el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => startReview(0, VS.silent, "", 0, VS.scope || "") }, `이어서 복습하기 · ${RV.counts.dueLeft}개 남음`)
      : (RV?.counts?.waiting || 0) > 0 ? el("button", { class: "secondary", style: "width:100%;margin-top:8px", onclick: () => startReview(10, VS.silent, "", 0, VS.scope || "") }, "10개 더 하기") : null);
}

// 버스·이동 중 한 손 플래시카드 모드 (단어·문장 완전 분리 · 모름/애매 누르면 즉시 뜻 공개 후 다음으로 이동)
function fcDecks(scope = "word") {
  const allItems = RV?.items || [];
  const sc = scope === "sent" ? "sent" : "word";
  const match = (x) => sc === "sent" ? rvIsSent(x) : !rvIsSent(x);
  const items = allItems.filter(match);
  const byId = new Map(items.map((x) => [x.id, x]));
  const qIds = sc === "word" && RV?.queueWordIds ? RV.queueWordIds : sc === "sent" && RV?.queueSentIds ? RV.queueSentIds : (RV?.queueIds || []);
  return {
    today: qIds.map((id) => byId.get(id)).filter(Boolean),
    hard: items.filter((x) => !x.known && x.seen > 0 && ((x.wrong > 0 && x.box <= 1) || (x.lastGrade === "hard" && x.box <= 2))),
    saved: items.filter((x) => !x.known && x.src === "saved").reverse(),
    all: items.filter((x) => !x.known && x.box < 4).reverse(),
    done: items.filter((x) => x.known || x.box >= 4).reverse(),
  };
}
function startFlashcards(filter = "", scope = "word") {
  let sc = scope === "sent" ? "sent" : "word";
  let decks = fcDecks(sc);
  const order = filter ? [filter, "today", "hard", "all", "done"] : ["today", "hard", "all", "done"];
  let picked = order.find((k) => (decks[k] || []).length > 0);
  if (!picked) {
    sc = sc === "word" ? "sent" : "word";
    decks = fcDecks(sc);
    picked = order.find((k) => (decks[k] || []).length > 0);
  }
  if (!picked) { toast("아직 볼 단어가 없어요. 코스를 진행하거나 새 낱말을 추가해 보세요."); return; }
  clearVocabAutoTimer();
  clearFlashTimer();
  VS = {
    phase: "flash",
    scope: sc,
    filter: picked,
    list: decks[picked].slice(),
    i: 0,
    flipped: false,
    revealJustGraded: false,
    mode: getPref("fcMode", "flip"), // "flip" 뒤집기 | "open" 한눈에 보기
    side: getPref("fcSide", "w"),    // "w" 외국어 앞면 | "m" 뜻 앞면
    ruby: getPref("fcRuby", "1") !== "0",
    auto: false,
    graded: {},
    dirty: false,
  };
  renderWeak();
}
function fcStep(delta, fromAuto = false) {
  if (VS.phase !== "flash" || !VS.list?.length) return;
  clearFlashTimer();
  stopSpeak();
  if (!fromAuto && VS.auto) VS.auto = false;
  const n = VS.list.length;
  const next = VS.i + delta;
  if (next >= n) {
    VS.i = 0;
    VS.flipped = false;
    VS.revealJustGraded = false;
    toast("한 바퀴 완료 · 처음부터 다시 봐요");
  } else if (next < 0) {
    VS.i = n - 1;
    VS.flipped = false;
    VS.revealJustGraded = false;
  } else {
    VS.i = next;
    VS.flipped = false;
    VS.revealJustGraded = false;
  }
  renderWeak();
}
function renderFlashcards(root) {
  clearFlashTimer();
  const list = VS.list || [];
  if (!list.length) { VS = { phase: "hub" }; return renderWeak(); }
  const idx = Math.max(0, Math.min(VS.i || 0, list.length - 1));
  VS.i = idx;
  const x = list[idx];
  const sc = VS.scope === "sent" ? "sent" : "word";
  const decks = fcDecks(sc);
  const allItems = RV?.items || [];
  const wordTotal = allItems.filter((y) => !rvIsSent(y)).length;
  const sentTotal = allItems.filter((y) => rvIsSent(y)).length;
  const isOpen = VS.mode === "open";
  const showBack = isOpen || !!VS.flipped;
  const isJa = LANG === "ja";
  const curG = VS.graded?.[x.id] || "";
  const justRevealed = !!VS.revealJustGraded && showBack;

  const leaveFc = () => {
    clearFlashTimer();
    stopSpeak();
    if (VS.dirty) RV_CHAIN.then(() => rvLoad(true));
    VS = { phase: "hub" };
    renderWeak();
  };
  const head = el("div", { class: "rv-head fc-head" },
    el("button", { type: "button", class: "vt-back", onclick: leaveFc }, "‹ 나가기"),
    el("b", {}, `${idx + 1} / ${list.length}`),
    el("div", { class: "vt-bar" }, el("i", { style: `width:${Math.max(4, Math.round(((idx + 1) / list.length) * 100))}%` })),
    el("button", {
      type: "button",
      class: "rv-prev",
      title: "카드 순서 섞기",
      onclick: () => { clearFlashTimer(); VS.list = shuffleItems(VS.list); VS.i = 0; VS.flipped = false; VS.revealJustGraded = false; toast("카드 순서를 섞었어요"); renderWeak(); },
    }, "🔀"),
    el("button", {
      type: "button",
      class: "rv-auto-btn" + (VS.auto ? " on" : ""),
      title: VS.auto ? "자동 넘기기 멈춤" : "손 안 대고 자동으로 넘겨 보기",
      onclick: () => {
        VS.auto = !VS.auto;
        toast(VS.auto ? "▶ 자동 넘기기 시작 (카드를 누르면 멈춰요)" : "⏸ 자동 넘기기 멈춤");
        renderWeak();
      },
    }, VS.auto ? "⏸ 정지" : "▶ 자동"));

  // 단어 vs 문장 1탭 분리 스위치 (둘 다 있을 때만 노출, 절대 뒤섞이지 않음)
  const scopeSwitch = wordTotal && sentTotal
    ? el("div", { class: "fc-scope-bar" }, [
        ["word", `📖 단어 ${wordTotal}`],
        ["sent", `💬 문장 ${sentTotal}`],
      ].map(([k, label]) => el("button", {
        type: "button",
        class: "fc-scope-btn" + (sc === k ? " on" : ""),
        onclick: () => {
          if (sc === k) return;
          startFlashcards(VS.filter, k);
        },
      }, label)))
    : null;

  const deckBar = el("div", { class: "fc-decks" }, [
    ["today", "오늘 할 것"],
    ["hard", "헷갈리는 말"],
    ["saved", "⭐ 별표"],
    ["all", "전체"],
    ["done", "외운 말"],
  ].map(([k, label]) => {
    const cnt = (decks[k] || []).length;
    return el("button", {
      type: "button",
      class: "fc-deck-chip" + (VS.filter === k ? " on" : ""),
      disabled: !cnt,
      onclick: () => {
        if (!cnt || VS.filter === k) return;
        clearFlashTimer();
        VS.filter = k; VS.list = decks[k].slice(); VS.i = 0; VS.flipped = false; VS.revealJustGraded = false; VS.auto = false;
        renderWeak();
      },
    }, `${label} ${cnt}`);
  }));

  const modeKey = isOpen ? "open" : VS.side === "m" ? "m" : "w";
  const modeBar = el("div", { class: "fc-modes" }, [
    ["w", `${LNAME} → 뜻`],
    ["m", `뜻 → ${LNAME}`],
    ["open", "👀 한눈에 보기"],
  ].map(([k, label]) => el("button", {
    type: "button",
    class: "fc-mode-btn" + (modeKey === k ? " on" : ""),
    onclick: () => {
      clearFlashTimer();
      VS.revealJustGraded = false;
      if (k === "open") { VS.mode = "open"; setPref("fcMode", "open"); }
      else { VS.mode = "flip"; VS.side = k; VS.flipped = false; setPref("fcMode", "flip"); setPref("fcSide", k); }
      renderWeak();
    },
  }, label)));

  const statusTag = x.known ? "외운 말" : x.lastGrade === "hard" && x.box <= 2 ? "애매함" : x.wrong && x.box <= 1 ? "헷갈림" : x.level || (x.seen ? `복습 ${x.box}단계` : "새 말");
  const statusCls = statusTag === "헷갈림" ? " hot" : statusTag === "애매함" ? " mid" : "";
  const spW = el("button", { type: "button", class: "fc-ico-btn", title: "발음 듣기", onclick: (ev) => { ev.stopPropagation(); speak(x.w, { btn: spW }); } }, "🔊");
  const rubyBtn = isJa && x.r && x.r !== x.w
    ? el("button", {
        type: "button",
        class: "fc-ico-btn" + (VS.ruby ? " on" : ""),
        title: "읽기(후리가나) 보이기/숨기기",
        onclick: (ev) => { ev.stopPropagation(); VS.ruby = !VS.ruby; setPref("fcRuby", VS.ruby ? "1" : "0"); renderWeak(); },
      }, "あ")
    : null;
  const star = starBtn({ text: x.w, reading: x.r || "", meaning_ko: x.m || "", kind: x.kind || "word", ex_ja: x.ex || "", ex_ko: x.exKo || "" });
  star.addEventListener("click", (ev) => ev.stopPropagation());

  const spEx = x.ex ? el("button", { type: "button", class: "fc-ex-sp", title: "예문 듣기", onclick: (ev) => { ev.stopPropagation(); speak(x.ex, { btn: spEx }); } }, "🔊") : null;
  const exBox = x.ex
    ? el("div", { class: "fc-ex" },
        el("div", { class: "fc-ex-top" }, el("b", { lang: LANG }, x.ex), spEx),
        x.exKo ? el("div", { class: "fc-ex-ko" }, x.exKo) : null)
    : null;

  const wordNode = el("div", { class: "fc-word" + (sc === "sent" ? " is-sent" : ""), lang: LANG }, x.w);
  const readNode = x.r && x.r !== x.w && (!isJa || VS.ruby || showBack)
    ? el("div", { class: "fc-read", lang: isJa ? "ja" : "ko" }, isJa ? jaPitchNode(x.w, x.r) : x.r)
    : null;
  const meanNode = el("div", { class: "fc-mean" }, x.m || "(뜻 없음)");
  const revealBanner = justRevealed
    ? el("div", { class: "fc-reveal-banner is-" + curG },
        curG === "again"
          ? "🎲 모름 · 내일(1일 차) 다시 나와요 — 뜻 확인 후 탭하면 다음"
          : `🤔 애매함 · ${rvDayLabel(rvNextDays(x, "hard"))} 다시 나와요 — 뜻 확인 후 탭하면 다음`)
    : null;

  let bodyNodes = [];
  if (showBack) {
    bodyNodes = [
      revealBanner,
      wordNode,
      readNode,
      el("div", { class: "fc-div" }),
      meanNode,
      exBox,
    ];
  } else if (VS.side === "m") {
    bodyNodes = [
      el("div", { class: "fc-side-tag" }, sc === "sent" ? "뜻을 보고 문장을 떠올려 보세요" : "뜻을 보고 단어를 떠올려 보세요"),
      el("div", { class: "fc-mean fc-mean-front" }, x.m || "(뜻 없음)"),
      x.exKo ? el("div", { class: "fc-front-hint" }, x.exKo) : null,
    ];
  } else {
    bodyNodes = [
      el("div", { class: "fc-side-tag" }, sc === "sent" ? "문장을 보고 뜻을 떠올려 보세요" : "단어를 보고 뜻을 떠올려 보세요"),
      wordNode,
      isJa && x.r && x.r !== x.w && VS.ruby ? el("div", { class: "fc-read", lang: "ja" }, jaPitchNode(x.w, x.r)) : null,
    ];
  }

  let swiping = false;
  const card = el("div", {
    class: "card fc-card" + (showBack ? " is-back" : " is-front") + (isOpen ? " is-open" : "") + (justRevealed ? " is-revealed" : ""),
    onclick: (ev) => {
      if (swiping) { swiping = false; return; }
      if (ev.target.closest("button")) return;
      clearFlashTimer();
      if (VS.auto) { VS.auto = false; }
      // 모름·애매함을 눌러 방금 뜻을 확인한 카드면 아무 데나 탭해서 바로 다음 카드로 이동!
      if (justRevealed) { fcStep(1); return; }
      if (isOpen) {
        const rect = card.getBoundingClientRect();
        const relX = (ev.clientX - rect.left) / Math.max(1, rect.width);
        fcStep(relX < 0.3 ? -1 : 1);
      } else {
        VS.flipped = !VS.flipped;
        renderWeak();
      }
    },
  },
    el("div", { class: "fc-card-top" },
      el("span", { class: "rv-st" + statusCls }, statusTag),
      curG ? el("span", { class: "fc-graded-tag is-" + curG }, curG === "again" ? "내일 다시" : curG === "hard" ? `애매 · ${rvDayLabel(rvNextDays(x, "hard"))}` : `확실 · ${rvDayLabel(rvNextDays(x, "good"))}`) : null,
      el("div", { class: "fc-card-tools" }, rubyBtn, spW, star)),
    el("div", { class: "fc-body" }, bodyNodes),
    el("div", { class: "fc-tip" }, justRevealed ? "뜻을 확인했으면 카드를 탭하거나 「다음 ›」을 누르세요" : isOpen ? "왼쪽 탭 이전 · 오른쪽 탭/밀기 다음" : showBack ? "탭해서 앞면 · 좌우로 밀어 넘기기" : "탭해서 뜻 보기 · 아래 「모름·애매」를 눌러도 뜻이 바로 나와요"));

  // 한 손 좌우 스와이프 제스처
  let sx = 0, sy = 0, dx = 0, locked = "";
  card.addEventListener("touchstart", (ev) => {
    if (ev.touches.length !== 1) return;
    sx = ev.touches[0].clientX;
    sy = ev.touches[0].clientY;
    dx = 0; locked = "";
    card.style.transition = "none";
  }, { passive: true });
  card.addEventListener("touchmove", (ev) => {
    if (ev.touches.length !== 1) return;
    const mx = ev.touches[0].clientX - sx;
    const my = ev.touches[0].clientY - sy;
    if (!locked) {
      if (Math.abs(mx) > 10 && Math.abs(mx) > Math.abs(my) * 1.2) locked = "h";
      else if (Math.abs(my) > 10) locked = "v";
    }
    if (locked === "h") {
      dx = mx;
      swiping = true;
      card.style.transform = `translateX(${dx * 0.65}px) rotate(${(dx / 38).toFixed(2)}deg)`;
    }
  }, { passive: true });
  card.addEventListener("touchend", () => {
    card.style.transition = "";
    card.style.transform = "";
    if (locked === "h" && Math.abs(dx) >= 52) {
      fcStep(dx < 0 ? 1 : -1);
      setTimeout(() => { swiping = false; }, 50);
    } else {
      setTimeout(() => { swiping = false; }, 30);
    }
    locked = ""; dx = 0;
  }, { passive: true });

  const nav = el("div", { class: "fc-nav" },
    el("button", { type: "button", class: "secondary fc-nav-btn", onclick: () => fcStep(-1) }, "‹ 이전"),
    isOpen
      ? el("button", { type: "button", class: "secondary fc-nav-mid", onclick: () => speak(x.w) }, "🔊 듣기")
      : el("button", { type: "button", class: "secondary fc-nav-mid", onclick: () => { clearFlashTimer(); VS.auto = false; VS.revealJustGraded = false; VS.flipped = !VS.flipped; renderWeak(); } }, VS.flipped ? "앞면 보기" : "뜻 보기"),
    el("button", { type: "button", class: "primary fc-nav-btn" + (justRevealed ? " pulse" : ""), onclick: () => fcStep(1) }, idx + 1 >= list.length ? "처음으로 ↺" : "다음 ›"));

  const rateBox = el("div", { class: "fc-rate" },
    el("div", { class: "fc-rate-cap" }, !showBack ? "모름·애매를 누르면 뜻이 먼저 나오고, 한 번 더 누르면 다음으로 넘어가요" : "그냥 넘기면 기록 유지 · 누르면 복습 간격에 바로 반영"),
    rvGradeBar(x, {
      current: curG,
      autoMs: 0,
      labels: [
        { g: "again", ico: "🎲", title: "모름·다시", sub: rvDayLabel(rvNextDays(x, "again")) },
        { g: "hard", ico: "🤔", title: "애매해요", sub: rvDayLabel(rvNextDays(x, "hard")) },
        { g: "good", ico: "✨", title: "확실해요", sub: rvDayLabel(rvNextDays(x, "good")) },
      ],
      onPick: (g) => {
        clearFlashTimer();
        VS.auto = false;
        const already = !!VS.graded[x.id];
        VS.graded[x.id] = g;
        VS.dirty = true;
        const body = JSON.stringify({ id: x.id, ok: g !== "again", grade: g, ...(already ? { recheck: true } : {}) });
        RV_CHAIN = RV_CHAIN.then(() => api("/api/review/answer", { method: "POST", body })).then((r) => {
          if (r?.xp != null) { S.xp = r.xp; S.todayXp = r.todayXp; renderTop(); }
        }).catch(() => {});
        // 앞면(아직 뜻을 안 본 상태)에서 모름·애매해요를 누르면 즉시 뜻을 펼쳐 보여주고, 뜻을 본 뒤 탭/다음으로 이동!
        if (!showBack && g !== "good") {
          VS.flipped = true;
          VS.revealJustGraded = true;
          renderWeak();
          return;
        }
        toast(rvGradeToast(x, g));
        fcStep(1);
      },
    }));

  put(root, head, scopeSwitch, deckBar, modeBar, card, nav, rateBox);

  if (VS.auto) {
    if (!isOpen && !VS.flipped) {
      FC_TIMER = qfLater(() => {
        if (VS.phase === "flash" && VS.auto && VS.i === idx) { VS.flipped = true; renderWeak(); }
      }, 2200);
    } else {
      FC_TIMER = qfLater(() => {
        if (VS.phase === "flash" && VS.auto && VS.i === idx) fcStep(1, true);
      }, isOpen ? 3500 : 2800);
    }
  }
}
document.addEventListener("keydown", (ev) => {
  if (currentView !== "weak" || VS.phase !== "flash") return;
  if (ev.target && /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
  if (ev.key === "ArrowRight") { ev.preventDefault(); fcStep(1); }
  else if (ev.key === "ArrowLeft") { ev.preventDefault(); fcStep(-1); }
  else if (ev.key === " " || ev.key === "ArrowUp" || ev.key === "ArrowDown") {
    if (VS.mode !== "open") { ev.preventDefault(); clearFlashTimer(); VS.auto = false; VS.flipped = !VS.flipped; renderWeak(); }
  }
});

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
  // 두 언어 모두 복습함(12/2). 예전 단어장 화면(단어 시험·스마트 복습·문형×단어)은 12/2 에 지움
  holdScroll(root, `rv-${VS.phase}-${VS.i ?? ""}-${VS.retry ? "r" : ""}-${RVUI.tab}`); return renderReviewBox(root);
}

// ---------- 스픽 스타일 스마트 스피킹 복습 (Saved Lines + 약점 노트 무한 3단계 스피킹) ----------





// 새 단어 먼저 익히기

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
// 비슷한 표현: 다르게 말했으면 통하는 표현인지 가르고(onVerdict), 같은 뜻의 다른 표현을 뉘앙스와 함께.
// 저절로 펼쳐지지 않음(사용자 요청 12/2): 누르면 뜨는 단추(altBtn)로 쓰거나, quiet 로 판정만 조용히 받고 단추만 둠.
function altBtn(make, label = "💬 비슷한 표현") {
  const slot = el("div");
  const cb = el("button", { class: "tool", onclick: () => { cb.remove(); slot.replaceChildren(make()); } }, label);
  return el("div", { class: "alt-ask" }, el("div", { class: "alt-ask-row" }, cb), slot);
}
function altCard(target, said, ko = "", onVerdict = null, quiet = false) {
  const title = said ? "💬 내 표현은 통할까" : "💬 비슷한 표현";
  const box = el("div", { class: quiet ? "alt-quiet" : "alt-card" });
  const verdictOf = (r) => ({ same: ["✓ 모범과 같은 말이에요", "ok"], ok_alt: ["△ 통하는 다른 표현이에요", "mid"], different: ["✗ 뜻이 달라져요", "bad"] }[r.verdict] || ["", ""]);
  let res = null, open = !quiet;
  const draw = () => {
    if (!open) {
      // 접힌 상태: 통하는 표현이었을 때만 한 줄로 알리고, 나머지는 단추 뒤에
      const V = res ? verdictOf(res) : null;
      return put(box,
        V && said && res.verdict === "ok_alt" ? el("div", { class: "alt-v " + V[1] }, V[0]) : null,
        el("button", { class: "tool", onclick: () => { open = true; box.className = "alt-card"; draw(); } }, "💬 비슷한 표현"));
    }
    if (!res) return put(box, el("div", { class: "pt-h" }, title), thinkingEl("표현 살펴보는 중"));
    const V = verdictOf(res);
    put(box, el("div", { class: "pt-h" }, title),
      said && res.verdict !== "same" ? el("div", { class: "alt-v " + V[1] }, V[0]) : null,
      said && res.note_ko ? el("div", { class: "note" }, res.note_ko) : null,
      el("div", { class: "alt-list" }, (res.alts || []).map((a) => {
        const sp = el("button", { class: "mini" }, "🔊"); sp.onclick = () => speak(a.text, { btn: sp });
        return el("div", { class: "alt-item" }, el("div", {}, el("b", { lang: LANG }, a.text), a.reading && a.reading !== a.text ? el("span", { class: "rd" }, a.reading) : null, el("div", { class: "note" }, a.nuance_ko)),
          el("div", { class: "alt-tools" }, sp, starBtn({ text: a.text, reading: a.reading, meaning_ko: ko || a.nuance_ko, kind: "sentence" })));
      })));
  };
  draw();
  api("/api/speak/alt", { method: "POST", body: JSON.stringify({ target, said, ko }) }).then((r) => {
    res = r; draw();
    onVerdict?.(r.verdict);
  }).catch(() => box.remove());
  return box;
}
// 오늘의 단어 시험: O/X·2단계 제출 완전 폐지 → 집중 스피킹 통합 엔진(문장 빈칸·즉시 피드백·이전 복귀)으로 통일


// 문형 × 단어 조합 문장 (집중 스피킹 방식: 즉시 피드백 · 문장 빈칸 선택 · 이전 문장 복귀 · 일괄 채점 폐지!)



let weakFilter = "all";
function renderWeakList(root) {
  const K = { grammar: "문법", vocab: "어휘", listening: "듣기", sentence: "문장" };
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
 // 따라 말하기일 때 { text, btn, out }
// 브라우저는 말이 잠깐 멈추면 인식을 스스로 끝낸다. 사용자가 다시 누르기 전까지는 끝난 토막을 모아 두고 곧바로 다시 듣는다.
// 동시에 MediaRecorder로 내 발음 오디오도 안전하게 녹음한다(브라우저가 동시 마이크를 막으면 조용히 생략하고 STT만 동작).
const REC_MAX_MS = 5 * 60 * 1000;
// 안드로이드 크롬은 녹음이 마이크를 잡으면 음성 인식이 소리를 못 받아 「잘 못 들었어요」만 나옴 → 폰에서는 기본으로 끔
const DUAL_MIC_OK = !/Android|iPhone|iPad/i.test(navigator.userAgent);
const myRecOn = () => getPref("myRec", DUAL_MIC_OK ? "1" : "0") === "1";

// ── 쉬었다 말해도 이어 듣기 (120) ──
// 전에는 말이 잠깐 멈출 때마다 인식을 끝내고 새로 켰음(continuous=false). 새로 켜지는 0.5초쯤은 아무것도 못 들어서,
// 쉬었다가 바로 이어 말하면 첫 낱말이 사라졌음(사용자 지적 12/6: 「와카리마시타, (쉼) 오캬쿠사마니 렌라쿠시마스」가 「와카리마시타 니 렌라쿠시마스」로 찍힘).
// 그래서 한 번 켠 채로 계속 듣고(continuous=true), 결과 목록을 한 줄로 접음. 브라우저마다 목록 꼴이 다름:
//  - 데스크톱 크롬: 끝난 토막이 차례로 쌓이고, 맨 뒤에 지금 듣는 토막이 붙음 → 이어 붙임
//  - 안드로이드 크롬: 지금까지 들은 말 전체를 새 항목으로 되풀이해 줌(앞 항목을 품음) → 품은 것은 갈아 끼움
// 설정에서 끌 수 있음(localStorage recCont = "0" 이면 예전 방식)
const recContOn = () => localStorage.getItem("recCont") !== "0";
const IS_ANDROID = /Android/i.test(navigator.userAgent);
const REC_SKIP = " 　、。,.!?！？・「」";
const recBare = (x) => [...toHira(String(x || "")).toLowerCase()].filter((c) => !REC_SKIP.includes(c) && c.charCodeAt(0) > 32).join("");
function recLcs(a, b) {
  const A = [...a], B = [...b];
  let prev = new Array(B.length + 1).fill(0);
  for (let i = 1; i <= A.length; i++) {
    const cur = [0];
    for (let j = 1; j <= B.length; j++) cur[j] = A[i - 1] === B[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[B.length];
}
// t 가 out 을 품고 있나(지금까지 들은 말 전체를 다시 준 것인가). 훨씬 짧으면 새 토막으로 봄
function recCovers(t, out) {
  const a = recBare(out), b = recBare(t);
  if (!a) return true;
  if (b.length < a.length * 0.6) return false;
  if (b.startsWith(a)) return true;
  return recLcs(a, b.slice(0, Math.ceil(a.length * 1.15))) >= a.length * 0.6;
}
// list: [{ t, final, conf }] → 한 줄
function recFold(list, android = IS_ANDROID) {
  let segs = [];
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    // 안드로이드는 듣는 중인 말도 final 로 주되 confidence 가 0. 뒤에 다른 항목이 있으면 낡은 것
    if (android && x.final && x.conf === 0 && i < list.length - 1) continue;
    const t = String(x.t || "").trim();
    if (!recBare(t)) continue;
    // 지금까지 전체를 품으면 통째로, 바로 앞 토막만 품으면 그 토막만 갈아 끼움
    if (recCovers(t, segs.join(" "))) segs = [t];
    else if (segs.length > 1 && recCovers(t, segs[segs.length - 1])) segs[segs.length - 1] = t;
    else segs.push(t);
  }
  return segs.join(" ");
}
// 기대하는 문장이 있으면, 접는 방법 셋(품은 것 갈아 끼우기 · 마지막 것만 · 다 이어 붙이기) 가운데 그 문장에 가장 가까운 것을 고름.
// 셋 다 실제로 들은 말로만 만든 것이라 안 한 말이 생기지는 않음
function recPick(list, pre, expect, reading, android = IS_ANDROID) {
  const fold = recFold(list, android);
  const real = list.filter((x) => recBare(x.t));
  if (!expect || real.length < 2) return fold;
  let best = fold, bs = similarity(expect, pre + fold, reading);
  const cands = [String(real[real.length - 1].t).trim()];
  if (real.length <= 8) cands.push(real.map((x) => String(x.t).trim()).join(" "));
  for (const c of cands) {
    if (c === best) continue;
    const sc = similarity(expect, pre + c, reading);
    if (sc > bs) { best = c; bs = sc; }
  }
  return best;
}
function startRec({ onFinal, onLive, lang = SPEECH, expect = "", expectReading = "", onError = null, onAbort = null }) {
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
  const text = () => {
    const raw = [acc, part.trim()].filter(Boolean).join(" ");
    return expect ? fixJaDictationPunct(raw, expect, expectReading) : raw;
  };
  let finished = false;
  // 「말이 끊겼나」를 재는 값. 인식 결과가 한동안 안 온다고 말이 끝난 것은 아님:
  // 폰에서는 한 토막(「この書類に」)이 끝나면 인식을 새로 시작하고, 다음 결과는 그 토막이 끝나야 옴.
  // 그사이 말하는 중인데 틀렸다고 채점한 일이 있었음(사용자 지적 12/5). 그래서 말소리가 잡히는 동안은 끊긴 것으로 보지 않음
  let speaking = false, lastAct = Date.now();
  const cont = recContOn(); // 한 번 켠 채로 계속 듣기
  let chosen = [];          // cont: 끝난 토막마다 고른 인식 후보
  // 폰에서 어떻게 들리는지 내가 볼 수 없어서 남기는 기록(설정 「마이크 기록 복사」). 마지막으로 켠 한 번 것만 폰 안에 둠
  const dbg = [];
  const note = (k, v) => { if (dbg.length < 120) dbg.push([Date.now() - t0, k, v ?? ""]); };
  const bare = (x) => [...String(x || "")].filter((c) => !" 　、。,.!?！？".includes(c)).length;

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
    // 말이 끊긴 것으로 보려면 앞으로 몇 밀리초를 더 기다려야 하는지(0 이하면 끊긴 것).
    // 말하는 중이면 계속 기다리고, 들은 말이 기대하는 문장의 70%에 못 미치면(아직 문장 가운데) 1.6배 더 기다림
    quietLeft(ms) {
      // cont 에서는 말이 시작됐다는 신호만 오고 끝났다는 신호는 마이크를 끌 때에야 옴. 그래서 결과가 1.5초 넘게 안 오면 말하는 중이 아닌 것으로 봄
      if (speaking && (!cont || Date.now() - lastAct < 1500)) return 500;
      const need = expect && bare(text()) < bare(expect) * 0.7 ? ms * 1.6 : ms;
      return need - (Date.now() - lastAct);
    },
    // 소리 내어 읽기 등 연속 모드에서 다음 문장으로 넘어갈 때 이전 문장 인식 버퍼를 깨끗이 비우고 새 기대 문장으로 재시작
    resetText(nextExpect = "", nextReading = "") {
      resetting = true;
      acc = "";
      part = "";
      chosen = [];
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
    try { localStorage.setItem("recDbg", JSON.stringify({ at: new Date().toISOString(), ua: navigator.userAgent, cont, lang, expect, final: text(), cancelled, ev: dbg })); } catch {}
    if (cancelled) { try { onAbort?.(); } catch {} return; }
    const finalText = text();
    Promise.race([audioDone, new Promise((res) => setTimeout(() => res(null), 350))])
      .then((audioUrl) => onFinal(finalText, audioUrl || null));
  }
  function run(isRetry = false) {
    resetting = false;
    r = new SR();
    r.lang = lang;
    r.interimResults = true;
    // 안드로이드 크롬은 continuous 에서 앞 결과를 겹쳐 돌려줌. 그대로 붙이면 말이 되풀이되므로 recFold 로 접음(120). 끄면 예전처럼 토막마다 끝내고 다시 들음
    r.continuous = cont;
    r.maxAlternatives = expect ? 5 : 1;
    chosen = [];
    note("start", isRetry ? "retry" : "");
    r.onresult = (e) => {
      if (resetting) return;
      const last = e.results[e.results.length - 1];
      if (cont) {
        const n = e.results.length, pre = acc ? acc + " " : "", list = [];
        for (let i = 0; i < n; i++) {
          const res = e.results[i];
          let t = res[0].transcript;
          if (i === n - 1) {
            if (expect && res.length > 1) {
              let best = -1;
              for (let k = 0; k < res.length; k++) {
                const sc = similarity(expect, pre + recFold([...list, { t: res[k].transcript, final: res.isFinal, conf: res[k].confidence }]), expectReading);
                if (sc > best) { best = sc; t = res[k].transcript; }
              }
            }
            if (res.isFinal) chosen[i] = t;
          } else if (chosen[i] != null) t = chosen[i];
          list.push({ t, final: res.isFinal, conf: res[0].confidence });
        }
        part = recPick(list, pre, expect, expectReading);
        note("res", list.map((x) => (x.final ? "F" : "i") + Math.round((x.conf || 0) * 10) + ":" + String(x.t).slice(0, 16)).slice(-6).join(" | ") + " #" + n);
        fails = 0;
        lastAct = Date.now();
        onLive(text());
        return;
      }
      note("res", (last.isFinal ? "F" : "i") + Math.round((last[0].confidence || 0) * 10) + ":" + String(last[0].transcript).slice(0, 16) + " #" + e.results.length);
      part = last[0].transcript;
      // 기대하는 답(힌트 문장)이 있으면 인식 후보 가운데 발음이 가장 가까운 것을 고른다(가타카나·한자 표기 차이 보정)
      if (expect && last.length > 1) {
        let best = -1;
        for (let k = 0; k < last.length; k++) { const sc = similarity(expect, acc + last[k].transcript, expectReading); if (sc > best) { best = sc; part = last[k].transcript; } }
      }
      fails = 0;
      lastAct = Date.now();
      onLive(text());
    };
    r.onspeechstart = () => { speaking = true; lastAct = Date.now(); note("speechstart"); };
    r.onspeechend = () => { speaking = false; lastAct = Date.now(); note("speechend"); };
    r.onaudiostart = () => note("audiostart");
    r.onerror = (e) => {
      note("err", e.error);
      if (e.error === "no-speech" || e.error === "aborted" || e.error === "network") return; // 다시 듣기로 넘어감
      cancelled = stopped = true;
      finish();
      toast(e.error === "not-allowed" || e.error === "service-not-allowed" ? "마이크 권한을 허용해 주세요." : `음성 인식 오류: ${e.error}`);
      try { onError?.(e.error); } catch {}
    };
    r.onend = () => {
      speaking = false;
      note("end");
      chosen = [];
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
        try { run(true); return; } catch {}
      }
      finish();
    };
    try {
      r.start();
    } catch (err) {
      if (isRetry || acc || part) { finish(); return; }
      cancelled = stopped = true;
      finish();
      try { onError?.(err?.name || "start-failed"); } catch {}
    }
  }
  run(false);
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

// ---------- 성과 코치 루멘 (2026-12-20 Claude) ----------
// 사용자 요청: 「실력이 엉망진창이라 스트레스를 받는데, 중간중간 내 성과를 가지고 방향이나 위안을 삼을 수 있는 대화창」
// 서버 /api/lumen/state(기록 요약 + 저장된 대화) · /api/lumen/say(흘려보내기) · /api/lumen/reset. 영어 홈에서만 들어옴
let LU = null; // { pane, feed, input, sending, data, showAll }
const LU_ASKS = ["내가 진짜 잘하고 있는 거예요?", "지금 제일 약한 게 뭐예요?", "이번 주엔 뭘 먼저 하면 돼요?", "솔직히 너무 힘들어요"];
function lumenOpen() {
  if (LU) return;
  const feed = el("div", { class: "lu-feed" });
  const input = el("textarea", { class: "lu-input", rows: "1", placeholder: "루멘에게 물어보기", lang: "ko" });
  const send = el("button", { class: "lu-send", "aria-label": "보내기", onclick: () => lumenSend(input.value) },
    svgEl('<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3.4 10l12 2-12 2z"/></svg>'));
  input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(120, input.scrollHeight) + "px"; });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); lumenSend(input.value); } });
  const pane = el("div", { class: "lu-pane", role: "dialog", "aria-label": "루멘 성과 코치" },
    el("div", { class: "lu-head" },
      el("button", { class: "back-btn", onclick: lumenClose }, "‹ 뒤로"),
      el("div", { class: "lu-title" }, el("span", { class: "lu-ava" }, "L"), el("div", {}, el("b", {}, "루멘"), el("span", {}, "내 기록으로 보는 성과 코치"))),
      el("button", { class: "lu-new", onclick: lumenRestart, title: "대화를 지우고 새로 시작" }, "새로")),
    feed,
    el("div", { class: "lu-dock" }, input, send));
  document.body.append(pane);
  document.body.classList.add("lu-on");
  LU = { pane, feed, input, sending: false, data: null, showAll: false };
  lumenLoad();
}
function lumenClose() {
  if (!LU) return;
  LU.pane.remove();
  document.body.classList.remove("lu-on");
  LU = null;
}
async function lumenLoad() {
  const lu = LU;
  put(lu.feed, el("div", { class: "card" }, thinkingEl("기록을 모으는 중")));
  try {
    const d = await api("/api/lumen/state", { method: "POST", body: JSON.stringify({ client: { spokenTotal: getSpokenStats().total } }) });
    if (LU !== lu) return;
    lu.data = d;
    lumenRender();
    if (!d.msgs.length) lumenSend("", true);
  } catch (e) {
    if (LU !== lu) return;
    put(lu.feed, el("div", { class: "err-msg", style: "margin-left:0" }, e.message), el("button", { class: "primary", onclick: lumenLoad }, "다시 불러오기"));
  }
}
function lumenSummaryCard() {
  const d = LU.data;
  const chips = el("div", { class: "lu-chips" }, (d.chips || []).map((c) => el("div", { class: "lu-chip" }, el("span", {}, c.k), el("b", {}, c.v), el("em", {}, c.sub || ""))));
  const rows = lumenFacts(d.summary);
  const more = el("button", { class: "lu-more", onclick: () => { LU.showAll = !LU.showAll; lumenRender(); } }, LU.showAll ? "근거 접기 ▲" : "루멘이 보는 기록 전부 ▼");
  return el("div", { class: "card lu-sum" }, el("div", { class: "lab blue" }, "내 기록 요약"), chips, more,
    LU.showAll ? el("div", { class: "lu-facts" }, rows.map(([k, v]) => el("div", {}, el("b", {}, k), el("span", {}, v)))) : null);
}
function lumenFacts(s) {
  const a = s.activity, c = s.course, rv = s.review, t = s.talk, l = s.listen;
  const out = [["꾸준함", `공부한 날 ${a.activeDays}일 · 연속 ${a.streak}일 · 처음 1주 ${a.first7}일 → 그 전 주 ${a.prev7}일 → 최근 1주 ${a.last7}일`]];
  if (c) {
    out.push(["코스", `${c.name} ${c.done}/${c.total}회차 · 최근 1주 ${c.doneLast7}회차 (주 ${c.perWeek}회 목표)`]);
    out.push(["주간 시험", c.tests.length ? c.tests.map((x) => `${x.n}회차 ${x.passed ? "통과" : "미통과"}${x.firstPct != null ? ` ${x.firstPct}점` : ""}`).join(" · ") : "아직 없음"]);
    out.push(["문형 (안 보고 말하기)", `배운 ${c.lessonsDone}개 중 자리 잡음 ${c.pats.solid} · 한 번 맞힘 ${c.pats.once} · 회복 중 ${c.pats.shaky} · 확인 전 ${c.pats.untested}`]);
  }
  if (rv) out.push(["복습함", `${rv.total}개 중 복습한 것 ${rv.studied} · 자리 잡음 ${rv.settled} · 정답률 ${rv.accAll ?? "-"}% (최근 1주 ${rv.last7.acc ?? "-"}%, ${rv.last7.answered}개)`]);
  out.push(["약점 노트", `${s.weak.total}개 중 졸업 ${s.weak.mastered}`]);
  out.push(["회화", t ? `${t.count}번 · 평균 점수 ${t.firstAvg} → ${t.recentAvg} · 문장 길이 ${t.firstLen} → ${t.recentLen}자` : "기록 없음"]);
  out.push(["듣기", l ? `${l.count}편 · 정답률 ${l.firstAcc}% → ${l.recentAcc}%` : "기록 없음"]);
  return out;
}
function lumenBubble(m) {
  const mine = m.r === "u";
  return el("div", { class: "lu-msg " + (mine ? "me" : "ai") }, mine ? null : el("span", { class: "lu-ava sm" }, "L"), el("div", { class: "lu-b" }, m.t));
}
function lumenRender() {
  const lu = LU;
  const d = lu.data;
  const lastDay = d.lastAt ? new Date(Date.parse(d.lastAt) + 9 * 3600e3).toISOString().slice(0, 10) : "";
  const stale = d.msgs.length && lastDay && todayKeyLocal() !== lastDay && !lu.sending;
  put(lu.feed,
    lumenSummaryCard(),
    d.msgs.map(lumenBubble),
    lu.live || null,
    stale ? el("button", { class: "challenge todo lu-again", onclick: () => lumenSend("", true) }, el("span", { class: "ico" }, "↻"), el("div", {}, el("b", {}, "오늘 기록으로 다시 이야기하기"), el("span", {}, "지난번 뒤로 무엇이 달라졌는지 봐 줘요"))) : null,
    d.msgs.length && !lu.sending ? el("div", { class: "lu-asks" }, LU_ASKS.map((q) => el("button", { onclick: () => lumenSend(q) }, q))) : null);
  requestAnimationFrame(() => { lu.feed.scrollTop = lu.feed.scrollHeight; });
}
async function lumenSend(text, open = false) {
  const lu = LU;
  if (!lu || lu.sending) return;
  text = String(text || "").trim();
  if (!text && !open) return;
  lu.sending = true;
  lu.input.value = ""; lu.input.style.height = "auto";
  if (text) lu.data.msgs.push({ r: "u", t: text, at: new Date().toISOString() });
  const body = el("div", { class: "lu-b" }, thinkingEl(open ? "기록을 보는 중" : ""));
  lu.live = el("div", { class: "lu-msg ai" }, el("span", { class: "lu-ava sm" }, "L"), body);
  lumenRender();
  let got = "";
  try {
    const res = await fetch(API_BASE + "/api/lumen/say", { method: "POST", headers: headersFor(), body: JSON.stringify({ text, open, client: { spokenTotal: getSpokenStats().total } }) });
    if (res.status === 401 && IS_REMOTE) { goLogin(); return; }
    if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || `오류 ${res.status}`); }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "", done = null;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.type === "delta") { got += msg.t; if (LU === lu) { body.textContent = got; lu.feed.scrollTop = lu.feed.scrollHeight; } }
        else if (msg.type === "error") throw new Error(msg.error);
        else if (msg.type === "done") done = msg;
      }
      if (end) break;
    }
    if (!done) throw new Error("응답이 끊겼어요. 다시 해 주세요.");
    if (LU !== lu) return;
    lu.data.msgs = done.msgs;
    lu.data.lastAt = new Date().toISOString();
    lu.lastCost = done.cost;
  } catch (e) {
    if (LU !== lu) return;
    if (text) { lu.data.msgs.pop(); lu.input.value = text; }
    toast(e.message || "답을 받지 못했어요.");
  } finally {
    if (LU === lu) { lu.sending = false; lu.live = null; lumenRender(); }
  }
}
async function lumenRestart() {
  if (!LU || LU.sending) return;
  if (!confirm("지금까지 루멘과 나눈 대화를 지우고 새로 시작할까요? (공부 기록은 그대로예요)")) return;
  try { await api("/api/lumen/reset", { method: "POST", body: "{}" }); } catch (e) { toast(e.message); return; }
  if (!LU) return;
  LU.data.msgs = [];
  lumenRender();
  lumenSend("", true);
}

// ---------- 말 찾기(v184): 어느 화면에서든 떠오른 말을 찾아 복습함에 담고, 하던 연습으로 그대로 돌아옴 ----------
// 뒤 화면은 다시 그리지 않음. 열려 있는 동안 저절로 넘어가기(qfLater) · 소리 · 시계를 멈췄다가 닫을 때 이어 감
let QF = null; // { pane, after: [], t0, line }
let QF_LAST = { q: "", node: null };
function qfLater(fn, ms) { return setTimeout(() => { if (QF) QF.after.push(fn); else fn(); }, ms); }
const QF_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';
function qfButton() {
  if ($("#qfBtn")) return;
  const b = el("button", { id: "qfBtn", type: "button", class: "qf-btn", title: "떠오른 말 찾기", "aria-label": "떠오른 말 찾기" }, svgEl(QF_ICON));
  const place = (y) => { b.style.top = `${Math.max(60, Math.min(innerHeight - 110, y))}px`; };
  place(innerHeight * (Number(localStorage.getItem("qfY")) || 0.55));
  addEventListener("resize", () => place(innerHeight * (Number(localStorage.getItem("qfY")) || 0.55)));
  // 글이나 단추를 가리면 위아래로 끌어 옮길 수 있음
  let y0 = 0, top0 = 0, moved = false;
  b.addEventListener("pointerdown", (e) => { y0 = e.clientY; top0 = b.offsetTop; moved = false; try { b.setPointerCapture(e.pointerId); } catch {} });
  b.addEventListener("pointermove", (e) => { if (!e.buttons) return; if (Math.abs(e.clientY - y0) > 6) moved = true; if (moved) place(top0 + e.clientY - y0); });
  b.addEventListener("pointerup", () => { if (moved) localStorage.setItem("qfY", String(b.offsetTop / innerHeight)); });
  b.addEventListener("click", (e) => { e.stopPropagation(); if (moved) { moved = false; return; } qfOpen(); });
  document.body.append(b);
}
function qfOpen() {
  if (QF) return;
  hideWordPop(); hidePickChip();
  // 말하는 중이었으면 취소 단추를 누른 것과 같게(하다 만 말이 틀린 답으로 채점되지 않게)
  if (rec) {
    const c = [$("#liveCancel"), ...document.querySelectorAll("[data-rec-cancel]")].find((x) => x && x.getClientRects().length);
    if (c) c.click(); else if (currentView === "read") rec.stop(); else rec.abort();
  }
  if (AP.playing) plPause();
  stopSpeak(); stopMyAudio();
  const line = LA.el && !LA.el.paused ? LA.el : null;
  line?.pause();
  const input = el("input", { class: "qf-in", type: "text", enterkeyhint: "search", autocomplete: "off", autocapitalize: "off", maxlength: "120", placeholder: `한국어나 ${LNAME}로 적기`, "aria-label": "찾을 말" });
  const body = el("div", { class: "qf-body" });
  const form = el("form", { class: "qf-form" }, input, el("button", { type: "submit", class: "qf-go" }, "찾기"));
  form.addEventListener("submit", (e) => { e.preventDefault(); qfFind(input.value, body); });
  const pane = el("div", { class: "qf-pane", role: "dialog", "aria-modal": "true", "aria-label": "떠오른 말 찾기" },
    el("div", { class: "qf-box" },
      el("div", { class: "qf-head" }, el("b", {}, "떠오른 말 찾기"), el("button", { type: "button", class: "qf-x", onclick: () => qfClose() }, "하던 연습으로")),
      form, body));
  pane.addEventListener("click", (e) => { if (e.target === pane) qfClose(); });
  document.body.append(pane);
  document.body.classList.add("qf-on");
  QF = { pane, after: [], t0: Date.now(), line };
  if (QF_LAST.node) { input.value = QF_LAST.q; put(body, QF_LAST.node); }
  else put(body, el("div", { class: "qf-tip" }, `☆를 누르면 ${LNAME} 복습함에 들어가 오늘 복습부터 나와요.`));
  input.focus(); input.select();
}
function qfClose() {
  if (!QF) return;
  const { pane, after, t0, line } = QF, ms = Date.now() - t0;
  hideWordPop(); stopSpeak();
  pane.remove();
  document.body.classList.remove("qf-on");
  QF = null;
  // 본 시간만큼 시계를 뒤로
  if (R.phase === "reading" && R.t0) { if (RD_PEEK?.pausedAt) RD_PEEK.pausedAt += ms; R.t0 += ms; }
  if (R.al?.started) R.al.started += ms;
  if (TOEIC_TIMER && TOEIC_CLOCK?.started) { TOEIC_CLOCK.started += ms; saveCR(); }
  line?.play().catch(() => {});
  after.forEach((f) => setTimeout(f, 400));
}
async function qfFind(raw, body) {
  const q = String(raw || "").trim();
  if (!q) return;
  const mine = (QF_LAST = { q, node: null });
  const show = (n) => { if (QF_LAST !== mine) return; mine.node = n; if (body.isConnected) put(body, n); else if (QF) put($(".qf-body", QF.pane), n); };
  show(el("div", { class: "qf-tip" }, thinkingEl("찾는 중")));
  try {
    const r = await api("/api/vocab/find", { method: "POST", body: JSON.stringify({ q }) });
    for (const x of r.items) if (x.savedId) { SAVED.add(x.word); SAVED_IDS.set(x.word, x.savedId); }
    show(el("div", {}, r.items.length ? r.items.map(qfItem) : el("div", { class: "qf-tip" }, "맞는 말을 찾지 못했어요. 다르게 적어 보세요.")));
  } catch (e) {
    show(el("div", { class: "qf-tip" }, `찾지 못했어요. ${e.message || ""}`, el("button", { type: "button", class: "secondary", style: "width:100%;margin-top:10px", onclick: () => qfFind(q, body) }, "다시 찾기")));
  }
}
function qfItem(x) {
  const spk = el("button", { type: "button", class: "mini", title: "듣기", onclick: () => speak(x.word, { btn: spk, noNoise: true }) }, "🔊");
  const exSpk = el("button", { type: "button", class: "mini", title: "예문 듣기", onclick: () => speak(x.ex, { btn: exSpk, noNoise: true }) }, "🔊");
  return el("div", { class: "qf-item" },
    el("div", { class: "qf-row" },
      el("div", { class: "qf-w" }, el("b", { lang: LANG }, x.word), x.reading && x.reading !== x.word ? el("span", {}, x.reading) : null),
      spk, starBtn({ text: x.word, reading: x.reading || "", meaning_ko: x.meaning_ko, kind: x.kind === "sentence" ? "sentence" : "word", ex_ja: x.ex || "", ex_ko: x.ex_ko || "" })),
    el("div", { class: "qf-m" }, x.meaning_ko),
    x.when_ko ? el("div", { class: "qf-when" }, x.when_ko) : null,
    x.ex ? el("div", { class: "qf-ex" }, el("div", {}, el("div", { lang: LANG }, x.ex), el("div", { class: "qf-exko" }, x.ex_ko || "")), exSpk) : null);
}

// ---------- 탭 ----------
let currentView = "home";
function switchView(v) {
  if (v !== "course") { stopLecture(); stopToeicTimer(); dropStudy(); }
  if (v !== "weak") { clearFlashTimer(); if (VS.phase === "flash") VS.auto = false; }
  currentView = v;
  document.body.classList.remove("wr-run");
  closeReadPeek();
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
