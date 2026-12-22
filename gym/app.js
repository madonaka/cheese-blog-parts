// 운동 코치 본체: 5탭(홈·코치·달력·성장·루틴), 통합 대화, 세트 첨부 트레이, 2컷 모션 시트, 설정.
// 일반 script(관리자 규칙: ES Module 금지)
(function () {
  const G = window.Gym;
  const { $, el } = G;

  // 배포판(admin.cheesehistory.com/gym/)은 Cloud Function 코치 서버를 부르고, 관리자 로그인 토큰을 쓴다.
  const IS_REMOTE = !["localhost", "127.0.0.1"].includes(location.hostname);
  const API_BASE = IS_REMOTE ? "https://asia-northeast3-cheese-history-platform.cloudfunctions.net/gymCoach" : "";
  const TOKEN_KEY = "cheese_gym_token";

  function goLogin() {
    localStorage.removeItem(TOKEN_KEY);
    location.href = "/?return=" + encodeURIComponent(location.pathname);
  }
  function authHeader() {
    const t = localStorage.getItem(TOKEN_KEY);
    return IS_REMOTE && t ? { authorization: "Bearer " + t } : {};
  }
  function tokenAlive() {
    try {
      const body = (localStorage.getItem(TOKEN_KEY) || "").split(".")[0];
      const p = JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")));
      return p.exp > Date.now();
    } catch { return false; }
  }

  // ---------- 앱 상태 ----------
  let S = null;
  let currentView = "home";
  let routineTabType = "A";
  let activeExId = null;      // 코치 HUD에서 현재 포커스한 종목 ID
  let activeHold = false;     // 사용자가 방금 직접 고른 종목이면 세트를 다 채웠어도 넘기지 않는다
  let reopened = false;       // 유산소를 마감한 뒤 머신을 더 하기로 했을 때
  let pendingImage = null;
  let busy = false;

  // 사용자 설정 (로컬 저장)
  const PREFS = {
    theme: localStorage.getItem("gym_theme") || "light",
    restSec: Number(localStorage.getItem("gym_rest_sec")) || 90,
    showMic: localStorage.getItem("gym_mic") === "1",
  };

  // 세트 첨부 트레이 상태
  const tray = {
    open: false,
    exId: null,
    kg: 20,
    reps: 12,
    feel: "적당",
  };

  // 휴식 타이머 상태 (1초 틱은 DOM 전체를 다시 그리지 않고 #restClock만 갱신)
  let restLeft = 0;
  let restTimer = null;

  // 종목 상세 모션/템포 타이머
  let motionTimer = null;

  function applyPrefs() {
    document.body.dataset.theme = PREFS.theme === "dark" ? "dark" : "light";
    const meta = $("#themeColorMeta");
    if (meta) meta.setAttribute("content", PREFS.theme === "dark" ? "#0f1115" : "#f2f4f7");
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const micBtn = $("#micBtn");
    if (micBtn) micBtn.hidden = !(SR && PREFS.showMic);
  }
  applyPrefs();

  // ---------- 서버 ----------
  async function api(path, opts = {}) {
    const headers = { "content-type": "application/json", ...authHeader(), ...(opts.headers || {}) };
    const pc = localStorage.getItem("passcode");
    if (pc && !IS_REMOTE) headers["x-passcode"] = pc;
    const res = await fetch(API_BASE + path, { ...opts, headers });
    if (res.status === 401) {
      if (IS_REMOTE) { goLogin(); throw new Error("로그인이 필요합니다."); }
      const v = prompt("앱 암호를 입력해 주세요");
      if (v) { localStorage.setItem("passcode", v); return api(path, opts); }
    }
    const data = await res.json().catch(() => ({ error: "서버 응답을 읽지 못했습니다." }));
    if (!res.ok) throw new Error(data.error || `오류 ${res.status}`);
    return data;
  }
  G.api = api;

  async function load() {
    S = await api("/api/state");
    routineTabType = ["A", "B"].includes(S.todaySession?.type) ? S.todaySession.type : S.nextType;
    syncFromChat();
    render();
    renderChat();
  }

  function getActivePlan() {
    const t = S?.todaySession;
    const type = t && G.isWeight(t) ? t.type : S?.nextType || "A";
    return S?.routines?.[type] || [];
  }

  // 루틴 밖 종목(유산소 날 머신, 다른 루틴 종목)도 루틴 종목과 같은 꼴로 만든다. 무게는 루틴 목표, 없으면 지난번.
  function exItem(id) {
    if (!id || !S) return null;
    const inPlan = getActivePlan().find((r) => r.id === id) || [...S.routines.A, ...S.routines.B].find((r) => r.id === id);
    if (inPlan) return inPlan;
    const c = S.catalog.find((x) => x.id === id);
    if (!c) return null;
    const last = G.series(S.sessions.filter((s) => s.date < S.today), id).at(-1);
    return { ...c, kg: last?.kg ?? c.steps?.[0] ?? 20, reps: last?.reps || 12, sets: 3, note: null, last: last ? { date: last.date, sets: last.sets } : null };
  }
  const setsDone = (id) => S?.todaySession?.exercises?.find((e) => e.id === id)?.sets.length || 0;

  // 지금 세트를 적을 수 있는 상태인지. 유산소 날도 머신을 고르면 웨이트 날처럼 다룬다.
  function liftingNow() {
    const t = S?.todaySession;
    if (!t) return false;
    if (G.isWeight(t)) return !t.finished;
    return !!activeExId && (!t.finished || reopened);
  }

  function getActiveExercise() {
    const t = S?.todaySession;
    const picked = exItem(activeExId);
    if (t && !G.isWeight(t)) return picked;
    const plan = getActivePlan();
    if (picked && (activeHold || !t || setsDone(picked.id) < picked.sets)) return picked;
    if (!plan.length) return picked;
    if (t) {
      // 고른 종목을 다 했으면 남은 종목으로: 하다 만 것 먼저, 그다음은 루틴 순서
      const left = plan.filter((r) => setsDone(r.id) < r.sets);
      return left.find((r) => setsDone(r.id) > 0) || left[0] || picked || plan.at(-1);
    }
    return plan[0];
  }

  function syncActiveExercise(forceExId) {
    if (forceExId) { activeExId = forceExId; activeHold = true; }
    const r = getActiveExercise();
    if (!r) return;
    activeExId = r.id;
    if (tray.exId !== r.id) {
      tray.exId = r.id;
      const done = S?.todaySession?.exercises?.find((e) => e.id === r.id)?.sets || [];
      const lastSet = done.at(-1);
      tray.kg = typeof lastSet?.kg === "number" ? lastSet.kg : (typeof r.kg === "number" ? r.kg : 20);
      tray.reps = typeof lastSet?.reps === "number" ? lastSet.reps : (parseTargetReps(r.reps) || 12);
      tray.feel = "적당";
    }
  }

  // 오늘 대화에서 가장 최근에 정해진 종목으로 상단 패널을 맞춘다.
  function syncFromChat() {
    const f = G.focusFromDisplay(S.display, S.catalog);
    const extraDay = S.todaySession && !G.isWeight(S.todaySession);
    if (f && !(extraDay && f.weak)) { activeExId = f.id; activeHold = f.hold; }
    else if (extraDay) activeExId = null;   // 유산소 날은 머신을 고르기 전까지 비워 둔다
    syncActiveExercise();
  }

  function parseTargetReps(reps) {
    if (typeof reps === "number") return reps;
    const m = String(reps || "").match(/\d+/);
    return m ? Number(m[0]) : 12;
  }

  function render() {
    if (!S) return;
    const streak = G.weekStreak(S.sessions, S.today);
    $("#topSub").textContent = `${G.md(S.today)}(${S.weekday}) · LifeFit`;
    const ts = $("#topStreak");
    if (streak > 0) {
      ts.textContent = `${streak}주 연속`;
      ts.hidden = false;
    } else {
      ts.hidden = true;
    }
    renderHome();
    renderCoachHud();
    renderSetTray();
    renderQuick();
    renderRoutineTab();
    if (currentView === "calendar") G.renderCalendar(S, $("#calRoot"));
    if (currentView === "growth") G.renderGrowth(S, $("#growthRoot"));
  }

  // ---------- 공통 계산 ----------
  function lastWeightBefore(type, date) {
    for (let i = S.sessions.length - 1; i >= 0; i--) {
      const s = S.sessions[i];
      if (s.date < date && s.type === type) return s;
    }
    return null;
  }

  function monthVolume() {
    const ym = S.today.slice(0, 7);
    return S.sessions.filter((s) => s.date.slice(0, 7) === ym).reduce((a, s) => a + G.volume(s), 0);
  }

  function monthRecordsCount() {
    const ids = S.catalog.map((c) => c.id);
    const recs = G.records(S.sessions, ids);
    const ym = S.today.slice(0, 7);
    return recs.filter((r) => r.date.slice(0, 7) === ym).length;
  }

  function getCautions() {
    const raw = S?.profile?.cautions;
    if (Array.isArray(raw)) return raw.filter(Boolean);
    if (typeof raw === "string" && raw.trim()) {
      return raw.split(/\.\s+|\n+/).map((s) => s.trim().replace(/\.$/, "")).filter(Boolean);
    }
    return [];
  }

  function cautionParts(list) {
    const parts = [];
    for (const item of list) {
      const idx = item.indexOf(":");
      if (idx > 0 && idx <= 12) parts.push(item.slice(0, idx).trim());
    }
    return parts;
  }

  // ---------- 1. 홈 대시보드 ----------
  function renderHome() {
    const t = S.todaySession;
    const wk = G.weekSummary(S.sessions, S.today);
    const weightNow = t && G.isWeight(t);
    const nt = S.nextType;
    const prev = lastWeightBefore(weightNow ? t.type : nt, S.today);
    const rm = G.roadmapSummary ? G.roadmapSummary(S) : null;

    let kicker = `${G.md(S.today)}(${S.weekday}) · 이번 주 현황`;
    let title = `오늘은 ${nt}루틴 차례`;
    let sub = prev ? `지난 ${nt}(${G.md(prev.date)}) ${G.num(G.volume(prev))}kg · 컨디션에 맞춰 시작해 보세요` : `${S.routines[nt]?.length || 0}종목 준비됨`;
    let ringEl = G.ring(Math.min(1, wk.weights / 3), `${wk.weights}/3`, "주간 웨이트");

    let ctaTitle = `${nt}루틴 시작하기`;
    let ctaSub = `${S.routines[nt]?.length || 0}종목 · 코치와 바로 시작`;
    let ctaAction = () => askCoach(`${nt}루틴 시작할게`, { sendNow: true });

    if (weightNow) {
      const plan = S.routines[t.type] || [];
      const done = plan.filter((r) => (t.exercises.find((e) => e.id === r.id)?.sets.length || 0) >= r.sets).length;
      const vol = G.volume(t);
      if (t.finished) {
        title = `${t.type}루틴 완료`;
        sub = `${done}/${plan.length}종목 · ${G.setCount(t)}세트 · ${G.num(vol)}kg`;
        ringEl = G.ring(1, "✓", "완료");
        ctaTitle = "코치와 오늘 운동 정리하기";
        ctaSub = "회복 팁 · 다음 루틴 상담";
        ctaAction = () => switchView("coach");
      } else {
        title = `${t.type}루틴 진행 중`;
        sub = `${done}/${plan.length}종목 완료 · 현재 ${G.setCount(t)}세트 · ${G.num(vol)}kg`;
        ringEl = G.ring(done / Math.max(1, plan.length), `${done}/${plan.length}`, "종목");
        ctaTitle = `${t.type}루틴 이어서 하기`;
        ctaSub = "코치 대화창으로 바로 돌아가기";
        ctaAction = () => switchView("coach");
      }
    } else if (t) {
      const min = G.cardioMin(t);
      const lifts = G.liftCount(t);
      const parts = G.dayParts(t);
      if (t.type === "유산소") title = lifts ? `유산소 + 머신 ${lifts}종목` : "유산소 기록됨";
      else title = t.typeNote || "오늘 기록";
      sub = parts.length ? `${parts.join(" · ")} · 다음 웨이트 ${nt}루틴` : `다음 웨이트 ${nt}루틴`;
      ringEl = min || !lifts
        ? G.ring(Math.min(1, min / 30), min ? `${min}` : "✓", min ? "분" : "기록")
        : G.ring(1, `${G.setCount(t)}`, "세트");
      ctaTitle = "코치와 대화 이어가기";
      ctaSub = "컨디션·일정 조정하기";
      ctaAction = () => switchView("coach");
    }

    const sc = G.muscleScores(S.sessions, S.today);
    const pull = sc.rearDelt + sc.lats + sc.midBack;
    const push = sc.chest + sc.frontDelt;
    const ratio = push ? (pull / push).toFixed(1) : null;
    const cautions = getCautions();
    const parts = cautionParts(cautions);
    const cautionShort = parts.length
      ? parts.slice(0, 3).join(" · ")
      : (cautions.length ? cautions[0].slice(0, 22) : "등록된 주의 부위 없음");
    const cautionCount = parts.length || cautions.length || 0;

    const weekStrip = el("div", { class: "wk-row" }, wk.days.map(({ d, type }) => {
      const meta = type ? G.TYPE[type] : null;
      return el("div", { class: `wk-day${d === S.today ? " today" : ""}` },
        el("span", { class: "wk-wd" }, G.wd(d)),
        el("span", { class: `wk-dot ${meta ? meta.cls : ""}` }, meta ? meta.short : Number(d.slice(8))));
    }));

    $("#homeRoot").replaceChildren(
      // 다크 주간 퍼포먼스 패스
      el("section", { class: "hero-pass" },
        el("div", { class: "hp-top" },
          el("div", {},
            el("div", { class: "hp-kicker" }, kicker),
            el("div", { class: "hp-title" }, title),
            el("div", { class: "hp-sub" }, sub)),
          ringEl),
        el("div", { class: "hp-stats" },
          el("div", { class: "hp-stat" }, el("b", {}, `${(monthVolume() / 1000).toFixed(1)}t`), el("span", {}, "이번 달 운동량")),
          el("div", { class: "hp-stat" }, el("b", {}, `${monthRecordsCount()}개`), el("span", {}, "이번 달 신기록")),
          el("div", { class: "hp-stat" }, el("b", {}, `${wk.cardio}/2`), el("span", {}, "이번 주 유산소")))),

      // 1차 CTA + 보조 2버튼
      el("div", { class: "home-cta-wrap" },
        el("button", { class: "home-cta", type: "button", onclick: ctaAction },
          el("div", {}, el("b", {}, ctaTitle), el("span", {}, ctaSub)),
          el("em", {}, "시작 →")),
        el("div", { class: "home-sub-acts" },
          el("button", { class: "sub-act-btn", type: "button", onclick: () => askCoach("오늘은 유산소만 할게", { sendNow: true }) }, "유산소만 하기"),
          el("button", { class: "sub-act-btn", type: "button", onclick: () => switchView("coach") }, "코치와 대화하기"))),

      // 슬림 1줄 로드맵 배너 (성장 > 목표·로드맵 연결)
      rm ? el("button", {
        class: "rm-banner",
        type: "button",
        onclick: () => { G.openGrowth("roadmap"); switchView("growth"); },
      },
        el("div", { class: "rm-banner-main" },
          el("div", { class: "rm-banner-top" },
            el("b", {}, `2/5단계 로드맵 · ${rm.s2Pct}%`),
            el("span", {}, `~${rm.s2MonthLabel} (D-${rm.dLeft})`)),
          el("div", { class: "bar-track" }, el("div", { class: "bar-fill", style: `width:${rm.s2Pct}%` }))),
        el("span", { class: "rm-banner-go" }, "보기 ›")) : null,

      // 이번 주 출석 스트립
      el("section", { class: "card" },
        el("div", { class: "card-head" },
          el("h2", {}, "이번 주 출석"),
          el("button", { class: "card-link", type: "button", onclick: () => switchView("calendar") }, "달력 ›")),
        weekStrip),

      // 하단 2열 퀵 타일
      el("div", { class: "home-two" },
        el("button", {
          class: "mini-tile good",
          type: "button",
          onclick: () => { G.openGrowth("muscle"); switchView("growth"); },
        },
          el("span", {}, "당기기 : 밀기"),
          el("b", {}, ratio ? `${ratio} : 1` : "-"),
          el("small", {}, ratio && Number(ratio) >= 1.2 ? "자세 목표 적정 ✓" : "근육 지도 보기 ›")),
        el("button", {
          class: "mini-tile warn",
          type: "button",
          onclick: () => switchView("routine"),
        },
          el("span", {}, "주의 부위 가드"),
          el("b", {}, `${cautionCount}곳 관리`),
          el("small", {}, cautionShort))),
    );
  }

  // ---------- 2. 코치 (상시 통합 대화창 + 3상태 다크 HUD) ----------
  function formatClock(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function startRestTimer(seconds) {
    stopRestTimer();
    restLeft = seconds || PREFS.restSec;
    updateRestClock();
    restTimer = setInterval(() => {
      restLeft--;
      if (restLeft <= 0) {
        stopRestTimer();
        navigator.vibrate?.([120, 80, 120]);
      }
      updateRestClock();
    }, 1000);
  }

  function stopRestTimer() {
    if (restTimer) { clearInterval(restTimer); restTimer = null; }
    restLeft = 0;
  }

  function updateRestClock() {
    const elClock = $("#restClock");
    if (!elClock) return;
    elClock.textContent = restLeft > 0 ? `휴식 ${formatClock(restLeft)}` : `휴식 ${PREFS.restSec}초`;
  }

  function renderCoachHud() {
    const hud = $("#coachHud");
    const t = S.todaySession;
    const weightNow = t && G.isWeight(t);

    // 상태 1: 운동 시작 전
    if (!t) {
      const nt = S.nextType;
      hud.replaceChildren(
        el("div", { class: "hud-row" },
          el("div", { class: "hud-left" },
            el("span", { class: "hud-dot" }),
            el("b", {}, "운동 시작 전"),
            el("span", {}, `오늘은 ${nt}루틴 차례 · 일정 변경도 먼저 말해 주세요`)),
          el("button", {
            class: "hud-start-btn",
            type: "button",
            onclick: () => send(`${nt}루틴 시작할게`),
          }, `${nt}루틴 시작`)));
      return;
    }

    // 상태 3: 완료됨 또는 유산소 세션
    if (!liftingNow()) {
      const isCardio = t.type === "유산소";
      const min = G.cardioMin(t);
      const lifts = G.liftCount(t);
      const parts = G.dayParts(t);
      const summaryTxt = weightNow
        ? `${G.setCount(t)}세트 · ${G.num(G.volume(t))}kg 완료${min ? ` · 유산소 ${min}분` : ""}`
        : lifts ? `${G.setCount(t)}세트${min ? ` · ${min}분` : ""}`
        : isCardio ? (min ? `유산소 ${min}분 기록됨` : "유산소 세션 진행 중") : (t.typeNote || "오늘 기록됨");
      const hudTitle = weightNow ? `${t.type}루틴 완료`
        : isCardio ? (lifts ? `유산소 + 머신 ${lifts}종목` : "유산소")
        : (lifts ? `오늘 기록 · ${lifts}종목` : "오늘 기록");
      hud.replaceChildren(
        el("div", { class: "hud-row" },
          el("div", { class: "hud-left" },
            el("span", { class: "hud-dot done" }),
            el("b", {}, hudTitle),
            el("span", {}, summaryTxt)),
          el("div", { class: "hud-btns" },
            weightNow ? el("button", { class: "hud-list-btn", type: "button", onclick: openRoutineDrawer }, "운동 목록") : null,
            !weightNow ? el("button", { class: "hud-list-btn", type: "button", onclick: openRoutineDrawer }, "+ 머신") : null,
            !weightNow ? el("button", { class: "hud-start-btn", type: "button", onclick: () => send(`${S.nextType}루틴 시작할게`) }, `${S.nextType} 시작`) : null)));
      if (!weightNow && lifts) hud.append(el("div", { class: "hud-parts" }, parts.map((p) => el("span", {}, p))));
      return;
    }

    // 상태 2: 웨이트 운동 중 (다크 컨트롤 덱)
    const plan = weightNow ? S.routines[t.type] || [] : [];
    const doneCnt = plan.filter((r) => (t.exercises.find((e) => e.id === r.id)?.sets.length || 0) >= r.sets).length;
    const r = getActiveExercise();
    const exRec = r ? t.exercises.find((e) => e.id === r.id) : null;
    const doneSets = exRec?.sets?.length || 0;

    const bars = el("div", { class: "hud-bars", "aria-hidden": "true" }, plan.map((item) => {
      const n = t.exercises.find((e) => e.id === item.id)?.sets.length || 0;
      const cls = n >= item.sets ? "done" : (r && item.id === r.id ? "now" : "");
      return el("i", { class: cls });
    }));

    const setChips = [];
    if (r) {
      const total = Math.max(r.sets, doneSets);
      for (let i = 0; i < total; i++) {
        const sObj = exRec?.sets?.[i];
        const cls = sObj ? "done" : (i === doneSets ? "now" : "");
        const txt = sObj ? `${i + 1}세트 ${G.setsText([sObj])}` : `${i + 1}세트`;
        setChips.push(el("span", { class: cls }, txt));
      }
    }

    hud.replaceChildren(
      el("div", { class: "hud-row" },
        el("div", { class: "hud-left" },
          el("span", { class: "hud-dot active" }),
          el("b", {}, weightNow ? `${t.type}루틴 진행 중` : `${t.type === "유산소" ? "유산소" : "오늘"} + 머신`),
          el("span", {}, `${!weightNow && G.cardioMin(t) ? `${G.cardioMin(t)}분 · ` : ""}${G.setCount(t)}세트 · ${G.num(G.volume(t))}kg`)),
        el("div", { class: "hud-btns" },
          el("button", { class: "hud-list-btn", type: "button", onclick: openRoutineDrawer }, weightNow ? `운동 목록 (${doneCnt}/${plan.length})` : "머신 목록"),
          el("button", { class: "hud-ghost-btn", type: "button", onclick: () => send("끝!") }, "마무리"))),
      ...(plan.length ? [bars] : []),
      r ? el("div", { class: "hud-card" },
        el("button", { class: "hud-ex-btn", type: "button", onclick: () => openSheet(r) },
          el("div", { class: "hud-ex-title" },
            el("b", {}, r.ko),
            el("small", {}, `${r.kg}kg × ${r.reps} · 자세 ⓘ`)),
          el("div", { class: "hud-sets" }, setChips)),
        el("div", { class: "hud-ex-right" },
          el("button", {
            class: "rest-pill",
            id: "restClock",
            type: "button",
            onclick: () => {
              if (restLeft > 0) { stopRestTimer(); updateRestClock(); }
              else startRestTimer(PREFS.restSec);
            },
          }, restLeft > 0 ? `휴식 ${formatClock(restLeft)}` : `휴식 ${PREFS.restSec}초`),
          el("button", {
            class: "hud-swap-btn",
            type: "button",
            onclick: () => send(`${r.ko} 사람 있어`),
          }, "사람 있어 ↻"))) : null,
    );
  }

  // ---------- 세트 첨부 트레이 (전송 버튼 1개) ----------
  function stepWeight(r, dir) {
    if (r?.steps?.length) {
      const idx = r.steps.findIndex((v) => v >= tray.kg);
      if (dir > 0) {
        const nextIdx = idx === -1 ? r.steps.length - 1 : (r.steps[idx] === tray.kg ? Math.min(r.steps.length - 1, idx + 1) : idx);
        tray.kg = r.steps[nextIdx];
      } else {
        const prevIdx = idx <= 0 ? 0 : idx - 1;
        tray.kg = r.steps[prevIdx];
      }
      return;
    }
    const delta = tray.kg >= 20 ? 5 : 2.5;
    tray.kg = Math.max(0, Math.round((tray.kg + dir * delta) * 10) / 10);
  }

  function renderSetTray() {
    const box = $("#setTray");
    const t = S?.todaySession;
    const inSession = liftingNow();
    const r = getActiveExercise();

    if (!inSession || !r || !tray.open) {
      box.hidden = true;
      box.replaceChildren();
      $("#input").placeholder = "질문이나 몸 상태 입력…";
      return;
    }

    syncActiveExercise();
    const doneSets = t.exercises.find((e) => e.id === r.id)?.sets.length || 0;
    const nextSet = doneSets + 1;
    $("#input").placeholder = "메모 추가(선택) 후 ▶ 전송 시 세트와 함께 기록";

    box.hidden = false;
    box.replaceChildren(
      el("div", { class: "st-head" },
        el("b", {}, `${r.ko} · ${nextSet}세트 첨부됨`),
        el("button", { class: "st-close", type: "button", "aria-label": "세트 첨부 닫기", onclick: () => { tray.open = false; renderSetTray(); renderQuick(); } }, "×")),
      el("div", { class: "st-steppers" },
        el("div", { class: "stepper" },
          el("button", { type: "button", onclick: () => { stepWeight(r, -1); renderSetTray(); renderQuick(); } }, "−"),
          el("b", {}, `${tray.kg}kg`),
          el("button", { type: "button", onclick: () => { stepWeight(r, 1); renderSetTray(); renderQuick(); } }, "+")),
        el("span", { class: "st-x" }, "×"),
        el("div", { class: "stepper" },
          el("button", { type: "button", onclick: () => { tray.reps = Math.max(1, tray.reps - 1); renderSetTray(); renderQuick(); } }, "−"),
          el("b", {}, `${tray.reps}회`),
          el("button", { type: "button", onclick: () => { tray.reps = Math.min(50, tray.reps + 1); renderSetTray(); renderQuick(); } }, "+"))),
      el("div", { class: "st-feels" },
        ["여유", "적당", "빡셈", "불편함"].map((f) =>
          el("button", {
            type: "button",
            class: `${f === "불편함" ? "warn " : ""}${tray.feel === f ? "on" : ""}`,
            onclick: () => { tray.feel = f; renderSetTray(); },
          }, f))),
    );
  }

  function renderQuick() {
    const qBox = $("#quick");
    const t = S?.todaySession;
    const inSession = liftingNow();
    const r = getActiveExercise();

    if (inSession && r) {
      const doneSets = t.exercises.find((e) => e.id === r.id)?.sets.length || 0;
      const nextSet = doneSets + 1;
      qBox.replaceChildren(
        el("button", {
          type: "button",
          class: tray.open ? "accent-chip" : "primary-chip",
          onclick: () => {
            tray.open = !tray.open;
            renderSetTray();
            renderQuick();
          },
        }, tray.open ? `✓ ${nextSet}세트 첨부 중` : `+ ${nextSet}세트 · ${tray.kg}kg×${tray.reps}`),
        el("button", { type: "button", onclick: () => (G.isWeight(t) ? send("다음 종목 뭐 할까?") : openRoutineDrawer()) }, G.isWeight(t) ? "다음 종목" : "다른 머신"),
        el("button", { type: "button", onclick: () => send("어깨가 조금 불편해") }, "어깨 불편"),
        el("button", { type: "button", onclick: () => send("끝!") }, "끝!"),
      );
      return;
    }

    const items = t
      ? ["오늘 요약해 줘", "내일은 뭐 해?", "체중·인바디 기록할게"]
      : [`${S.nextType}루틴 시작할게`, "퇴근길 걷기로 유산소 대체할게", "오늘 컨디션 체크해 줘"];
    qBox.replaceChildren(...items.map((txt, idx) =>
      el("button", {
        type: "button",
        class: idx === 0 && !t ? "primary-chip" : "",
        onclick: () => send(txt),
      }, txt)));
  }

  // ---------- 채팅 렌더링 ----------
  function renderChat() {
    const box = $("#chat");
    box.replaceChildren();
    if (!S.display.length) {
      box.append(el("div", { class: "empty-chat" },
        el("b", {}, "코치 대화창은 언제나 열려 있어요"),
        "운동을 시작하기 전에도 컨디션, 일정 변경(\"퇴근길 걷기로 유산소 대체할게\"), 기구 질문이나 목표 상담을 편하게 남길 수 있어요.",
        el("br"),
        "웨이트를 시작하면 하단 ", el("b", { style: "display:inline;font-size:inherit" }, "+ 세트"), " 버튼으로 무게·횟수·체감을 한 번에 보낼 수 있어요."));
    } else {
      for (const m of S.display) {
        addMsg(m.role, m.text + (m.image ? (m.text ? "\n[사진]" : "[사진]") : ""), m.t, false, m.model);
      }
    }
    scrollFeed();
  }

  function scrollFeed() {
    const f = $("#feed");
    if (f) f.scrollTop = f.scrollHeight;
  }

  function inferBadge(text) {
    if (/주의|통증|불편|걸림|아프|어깨|무릎|허리/.test(text) && /줄이|낮추|조심|피하|멈추|보호/.test(text)) {
      return { cls: "warn", label: "안전 주의" };
    }
    if (/기록했|저장했|완료|수고|잘하셨|좋아요|안착/.test(text)) {
      return { cls: "good", label: "기록 · 코칭" };
    }
    return { cls: "", label: "코치 안내" };
  }

  function addMsg(role, text, t, scroll = true, model = "") {
    const box = $("#chat");
    box.querySelector(".empty-chat")?.remove();
    const time = t ? new Date(t).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false }) : "";
    const n = el("div", { class: `msg ${role}` });

    if (role === "coach") {
      const badge = inferBadge(text);
      const tag = model ? (model === "opus" ? "Opus" : "Sonnet") : "";
      n.append(el("div", { class: "coach-meta" },
        el("span", { class: `coach-badge ${badge.cls}` }, badge.label),
        tag ? el("span", { class: "coach-tag" }, tag) : null));

      const lines = String(text || "").split("\n");
      const firstLine = lines[0]?.trim() || "";
      const restText = lines.slice(1).join("\n").trim();
      if (restText && firstLine.length <= 72) {
        const lead = el("div", { class: "coach-lead" });
        G.fillText(lead, firstLine, true);
        const body = el("div", { class: "coach-body" });
        G.fillText(body, restText, true);
        n.append(lead, body);
      } else {
        const body = el("div", { class: "coach-body" });
        G.fillText(body, text, true);
        n.append(body);
      }
    } else {
      G.fillText(n, text, false);
    }

    if (time) n.append(el("span", { class: "when" }, time));
    box.append(n);
    if (scroll) scrollFeed();
    return n;
  }

  async function send(rawText, opts = {}) {
    if (busy) return;
    const image = pendingImage;
    const userNote = String(rawText || "").trim();

    let text = userNote;
    let sentSet = false;
    if (!opts.skipTray && tray.open) {
      const r = getActiveExercise();
      const t = S?.todaySession;
      if (r && liftingNow()) {
        const doneSets = t.exercises.find((e) => e.id === r.id)?.sets.length || 0;
        const setStr = `${r.ko} ${doneSets + 1}세트 ${tray.kg}kg ${tray.reps}회 (${tray.feel})`;
        text = userNote ? `${setStr} · ${userNote}` : setStr;
        sentSet = true;
      }
    }

    if (!text && !image) return;
    busy = true;
    $("#sendBtn").disabled = true;
    if (currentView !== "coach") switchView("coach");

    if (sentSet) {
      tray.open = false;
      renderSetTray();
      renderQuick();
    }

    // 종목을 말하면 답을 기다리지 않고 패널부터 넘긴다
    const said = G.focusFromUser(text, S.catalog);
    if (said) reopened = true;
    if (/끝|마무리/.test(text)) reopened = false;
    if (said && S.todaySession) {
      syncActiveExercise(said.id);
      renderCoachHud();
      renderSetTray();
      renderQuick();
    }

    addMsg("user", text + (image ? (text ? "\n[사진]" : "[사진]") : ""), new Date().toISOString());
    $("#input").value = "";
    autoGrow();
    clearPhoto();

    const wait = el("div", { class: "msg coach wait" },
      el("span", { class: "dots", "aria-label": "답을 쓰는 중" }, el("i"), el("i"), el("i")));
    $("#chat").append(wait);
    scrollFeed();

    try {
      const out = await api("/api/chat", { method: "POST", body: JSON.stringify({ text, image }) });
      wait.remove();
      addMsg("coach", out.reply, new Date().toISOString(), true, out.model);
      const fresh = await api("/api/state");
      S = fresh;
      if (["A", "B"].includes(S.todaySession?.type)) routineTabType = S.todaySession.type;
      syncFromChat();
      if (sentSet) startRestTimer(PREFS.restSec);
      render();
    } catch (err) {
      wait.remove();
      addMsg("err", err.message);
    } finally {
      busy = false;
      $("#sendBtn").disabled = false;
    }
  }

  function askCoach(promptText, opts = { sendNow: false }) {
    switchView("coach");
    if (opts.sendNow) {
      send(promptText, { skipTray: true });
    } else {
      const inp = $("#input");
      inp.value = promptText;
      autoGrow();
      inp.focus();
    }
  }
  G.askCoach = askCoach;

  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    send($("#input").value);
  });
  $("#input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(pointer: fine)").matches) {
      e.preventDefault();
      send($("#input").value);
    }
  });
  function autoGrow() {
    const t = $("#input");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 110) + "px";
  }
  $("#input").addEventListener("input", autoGrow);

  // 키보드 열릴 때(모바일) 대화 공간 최대화
  const touch = matchMedia("(pointer: coarse)").matches;
  $("#input").addEventListener("focus", () => {
    if (!touch) return;
    document.body.classList.add("kbd");
    setTimeout(scrollFeed, 240);
  });
  $("#input").addEventListener("blur", () => setTimeout(() => {
    if (document.activeElement !== $("#input")) document.body.classList.remove("kbd");
  }, 120));

  // ---------- 오늘 운동 목록 드로어 ----------
  function drawerRow(r, badge) {
    const n = setsDone(r.id);
    const isDone = n >= r.sets;
    const isNow = liftingNow() && activeExId === r.id && !isDone;
    return el("div", { class: `dr-item${isDone ? " done" : isNow ? " now" : ""}` },
      el("button", {
        type: "button",
        style: "border:0;background:none;padding:0;display:flex;align-items:center;gap:9px;flex:1;min-width:0;text-align:left",
        onclick: () => {
          $("#routineDrawer").close();
          syncActiveExercise(r.id);
          renderCoachHud();
          renderSetTray();
          renderQuick();
          send(`${r.ko} 할게`, { skipTray: true });
        },
      },
        el("span", { class: "dr-badge" }, isDone ? "✓" : badge),
        el("div", { style: "min-width:0" },
          el("div", { class: "dr-name" }, r.ko),
          el("div", { class: "dr-sub" }, `${r.kg}kg × ${r.reps}회 × ${r.sets}세트`))),
      el("div", { style: "display:flex;align-items:center;gap:8px;flex:none" },
        el("span", { class: "dr-prog" }, `${n}/${r.sets}`),
        el("button", {
          type: "button",
          class: "icon-circle",
          style: "width:28px;height:28px;font-size:0.75rem;font-weight:800",
          "aria-label": `${r.ko} 자세 보기`,
          onclick: () => { $("#routineDrawer").close(); openSheet(r); },
        }, "ⓘ")));
  }

  function openRoutineDrawer() {
    const t = S?.todaySession;
    const extraDay = t && !G.isWeight(t);           // 유산소 날·기타 날: 루틴 없이 머신만 고른다
    const type = t && !extraDay ? t.type : S.nextType;
    const plan = extraDay ? [] : S.routines[type] || [];
    const doneCnt = plan.filter((r) => setsDone(r.id) >= r.sets).length;

    const seen = new Set(plan.map((r) => r.id));
    const pick = (ids) => ids.filter((id) => !seen.has(id) && seen.add(id)).map(exItem).filter(Boolean);
    const groups = extraDay
      ? [["A루틴 종목", pick(S.routines.A.map((r) => r.id))], ["B루틴 종목", pick(S.routines.B.map((r) => r.id))]]
      : [["다른 루틴 종목", pick([...S.routines.A, ...S.routines.B].map((r) => r.id))]];
    groups.push(["그 밖의 종목", pick(S.catalog.map((c) => c.id).filter((id) => id !== "plank"))]);

    $("#drawerBody").replaceChildren(
      el("div", { class: "dr-head" },
        el("h2", {}, extraDay ? "머신 고르기" : `${type}루틴 운동 목록 (${doneCnt}/${plan.length})`),
        el("p", {}, "종목을 누르면 현재 운동으로 바로 전환되고, 우측 ⓘ로 자세를 볼 수 있어요.")),
      el("div", {}, plan.map((r, idx) => drawerRow(r, idx + 1))),
      ...groups.filter(([, list]) => list.length).map(([name, list]) =>
        el("div", {}, el("div", { class: "dr-group" }, name), list.map((r) => drawerRow(r, "·")))),
    );
    $("#routineDrawer").showModal();
  }

  // ---------- 종목 상세 바텀시트 (2컷 모션 + 템포 바 + 유튜브 영상) ----------
  function stopMotionLoop() {
    if (motionTimer) { clearTimeout(motionTimer); motionTimer = null; }
  }
  $("#sheet").addEventListener("close", stopMotionLoop);

  function renderMotionBox(r) {
    stopMotionLoop();
    const box = $("#sheetMotion");
    const tempo = r.tempo || { go: 1, hold: 1, back: 2.5, label: "밀기/당기기 1초 · 정지 1초 · 천천히 복귀 2.5초" };
    const hasMotion = Array.isArray(r.motion) && r.motion.length >= 2;

    const phasePill = el("span", { class: "motion-phase-pill" }, "준비 · 호흡");

    if (hasMotion) {
      const imgs = r.motion.map((src, idx) => el("img", {
        src,
        alt: `${r.ko} 동작 ${idx + 1}`,
        style: `opacity:${idx === 0 ? 1 : 0}`,
      }));
      box.replaceChildren(
        el("div", { class: "motion-stage" }, ...imgs, phasePill),
        el("div", { class: "tempo-caption" }, tempo.label));

      const showFrame = (fi) => imgs.forEach((im, idx) => { im.style.opacity = idx === fi ? "1" : "0"; });
      // 깜빡임 없는 즉각 전환 + 자연스러운 왕복 리듬 (준비 → 중간 → 수축 유지 → 천천히 중간 → 복귀)
      const seq = imgs.length >= 3
        ? [
            { f: 0, ms: 480, label: "준비 자세" },
            { f: 1, ms: 260, label: "1. 힘 있게 동작" },
            { f: 2, ms: 950, label: "2. 끝지점 수축" },
            { f: 1, ms: 580, label: "3. 천천히 버티며 복귀" },
          ]
        : [
            { f: 0, ms: 650, label: "준비 자세" },
            { f: 1, ms: 1100, label: "수축 유지" },
          ];
      let stepIdx = 0;
      const runStep = () => {
        const cur = seq[stepIdx % seq.length];
        showFrame(cur.f);
        phasePill.textContent = cur.label;
        stepIdx++;
        motionTimer = setTimeout(runStep, cur.ms);
      };
      runStep();
    } else {
      box.replaceChildren(
        el("div", { class: "motion-fallback" },
          el("b", {}, "권장 템포"),
          el("span", {}, tempo.label)));
    }
  }

  function openSheet(r) {
    $("#sheetPart").textContent = r.part || "";
    $("#sheetTitle").textContent = r.ko;
    $("#sheetJa").textContent = r.ja || "";
    renderMotionBox(r);

    // 주의 부위 가드
    const guard = $("#sheetGuard");
    const warnHint = /어깨|팔꿈치|무릎|허리|주의|살짝|낮|걸림/.test(r.note || "")
      ? r.note
      : (r.id === "chestpress" || r.id === "pecfly" || r.id === "shoulderpress"
        ? "주의 부위 가드: 어깨 앞쪽 걸림 방지를 위해 어깨를 내리고 과도하게 뒤로 젖히지 마세요."
        : "");
    if (warnHint) {
      guard.textContent = warnHint;
      guard.hidden = false;
    } else {
      guard.hidden = true;
    }

    $("#sheetCues").replaceChildren(...(r.cues || []).map((c) => el("li", {}, c)));
    const pts = G.series(S.sessions, r.id);
    const best = pts.length ? pts.reduce((a, b) => (b.kg > a.kg ? b : a)) : null;
    $("#sheetStats").replaceChildren(
      el("div", {}, el("span", {}, "목표"), el("b", {}, `${r.kg}kg`), el("small", {}, `${r.reps}회 × ${r.sets}세트`)),
      el("div", {}, el("span", {}, "지난번"), el("b", {}, r.last ? `${Math.max(...r.last.sets.map((s) => s.kg || 0))}kg` : "-"), el("small", {}, r.last ? G.md(r.last.date) : "")),
      el("div", {}, el("span", {}, "최고"), el("b", {}, best ? `${best.kg}kg` : "-"), el("small", {}, best ? `${best.reps ?? "?"}회 · ${G.md(best.date)}` : "")),
    );
    const extra = [];
    if (r.steps) extra.push(`이 헬스장 무게 칸: ${r.steps.join(" / ")}kg`);
    if (r.note && r.note !== warnHint) extra.push(r.note);
    if (extra.length) $("#sheetStats").append(el("p", { class: "sheet-note" }, extra.join(" · ")));

    const yt = $("#sheetYt");
    yt.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${r.ko} 머신 자세`)}`;
    $("#sheetGo").onclick = () => {
      $("#sheet").close();
      syncActiveExercise(r.id);
      send(`${r.ko} 할게`, { skipTray: true });
    };
    $("#sheet").showModal();
  }

  // ---------- 5. 루틴 & 몸 관리 탭 ----------
  function renderRoutineTab() {
    const cautions = getCautions();
    const plan = S.routines[routineTabType] || [];
    const hasWarn = (r) => /어깨|팔꿈치|무릎|허리|주의/.test(r.note || "") || ["chestpress", "pecfly", "shoulderpress", "legpress", "abs"].includes(r.id);

    $("#routineRoot").replaceChildren(
      el("section", { class: "card guard-card" },
        el("div", { class: "guard-title" }, "주의 부위 가드 (항상 코치에 반영됨)"),
        cautions.length
          ? el("ul", { class: "plain-list", style: "margin-top:0" }, cautions.map((c) => el("li", {}, c)))
          : el("p", { class: "guard-body" }, "등록된 주의 부위가 없어요. 불편한 곳이 생기면 코치에게 말해 주세요.")),

      el("section", { class: "card" },
        el("div", { class: "card-head" },
          el("h2", {}, "내 루틴 목록"),
          el("div", { class: "seg2" },
            ["A", "B"].map((k) => el("button", {
              type: "button",
              class: routineTabType === k ? "on" : "",
              onclick: () => { routineTabType = k; renderRoutineTab(); },
            }, `${k}루틴`)))),
        el("p", { class: "fine", style: "margin:0 0 6px" }, "종목을 누르면 동작 모션·템포 가이드와 자세 포인트를 볼 수 있어요."),
        el("div", { class: "rt-list" }, plan.map((r, i) =>
          el("button", { class: "rt-row", type: "button", onclick: () => openSheet(r) },
            el("div", { class: "rt-l" },
              el("span", { class: "rt-num" }, i + 1),
              el("div", { style: "min-width:0" },
                el("div", { class: "rt-name" },
                  r.ko,
                  hasWarn(r) ? el("span", { class: "warn-dot", title: "주의 부위 가드 적용" }) : null,
                  r.motion ? el("span", { class: "tag-chip accent", style: "font-size:0.6rem;padding:1px 5px" }, "모션") : null),
                el("div", { class: "rt-sub" }, r.ja || r.part || ""))),
            el("span", { class: "rt-tgt" }, `${r.kg}kg × ${r.reps} × ${r.sets}`))))),

      el("section", { class: "card" },
        el("h2", {}, "몸 상태 기록"),
        S.bodyLog?.length
          ? el("ul", { class: "plain-list" }, [...S.bodyLog].reverse().slice(0, 12).map((b) =>
              el("li", {}, el("span", { class: "date" }, G.md(b.date)), `${b.part}: ${b.what}`)))
          : el("p", { class: "muted" }, "기록된 몸 상태 메모가 없어요.")),

      el("section", { class: "card" },
        el("h2", {}, "루틴이 바뀐 기록"),
        S.changes?.length
          ? el("ul", { class: "plain-list" }, [...S.changes].reverse().slice(0, 10).map((c) =>
              el("li", {}, el("span", { class: "date" }, G.md(c.date)), c.change)))
          : el("p", { class: "muted" }, "아직 루틴 변경 기록이 없어요.")),
    );
  }

  // ---------- 설정 모달 ----------
  function openSettings() {
    const draw = () => {
      $("#settingsBody").replaceChildren(
        el("h2", {}, "앱 설정"),
        el("p", { class: "fine", style: "margin-top:2px" }, "헬스장 환경에 맞게 화면 테마와 타이머를 조정하세요."),

        el("div", { class: "set-sec" },
          el("label", {}, "화면 테마"),
          el("div", { class: "set-opts two" },
            [["light", "차분한 스톤 (기본)"], ["dark", "무광 다크"]].map(([v, lbl]) =>
              el("button", {
                type: "button",
                class: PREFS.theme === v ? "on" : "",
                onclick: () => {
                  PREFS.theme = v;
                  localStorage.setItem("gym_theme", v);
                  applyPrefs();
                  if (currentView === "growth") G.renderGrowth(S, $("#growthRoot"));
                  draw();
                },
              }, lbl)))),

        el("div", { class: "set-sec" },
          el("label", {}, "세트 간 기본 휴식 타이머"),
          el("div", { class: "set-opts" },
            [60, 90, 120].map((sec) =>
              el("button", {
                type: "button",
                class: PREFS.restSec === sec ? "on" : "",
                onclick: () => {
                  PREFS.restSec = sec;
                  localStorage.setItem("gym_rest_sec", String(sec));
                  updateRestClock();
                  draw();
                },
              }, `${sec}초`)))),

        el("div", { class: "set-sec" },
          el("label", {}, "음성 마이크 버튼 (헬스장 무음 기본)"),
          el("div", { class: "set-opts two" },
            [[false, "숨김 (무음 기본)"], [true, "표시"]].map(([v, lbl]) =>
              el("button", {
                type: "button",
                class: PREFS.showMic === v ? "on" : "",
                onclick: () => {
                  PREFS.showMic = v;
                  localStorage.setItem("gym_mic", v ? "1" : "0");
                  applyPrefs();
                  draw();
                },
              }, lbl)))),

        S ? el("div", { class: "set-sec" },
          el("label", {}, "코치 AI 사용량"),
          el("div", { class: "set-info" },
            el("div", {}, el("b", {}, "이번 달 API 비용"), el("span", {}, "판단 Opus · 기록 Sonnet 자동 전환")),
            el("b", { style: "font-size:0.98rem" }, G.money(S.cost?.month || 0)))) : null,
      );
    };
    draw();
    $("#settingsSheet").showModal();
  }
  $("#settingsBtn").addEventListener("click", openSettings);

  // ---------- 사진 첨부 (1024px JPEG 축소) ----------
  $("#photoInput").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    const img = await createImageBitmap(f);
    const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.82);
    pendingImage = { media_type: "image/jpeg", data: url.split(",")[1] };
    $("#photoThumb").src = url;
    $("#photoChip").hidden = false;
  });
  function clearPhoto() {
    pendingImage = null;
    $("#photoChip").hidden = true;
  }
  $("#photoClear").addEventListener("click", clearPhoto);

  // ---------- 음성 인식 (설정에서 켠 경우에만) ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  let cancelled = false;

  function stopListeningUI() {
    $("#micBtn").classList.remove("on");
    $("#micBtn").setAttribute("aria-pressed", "false");
    $("#listening").hidden = true;
  }
  $("#micBtn").addEventListener("click", () => {
    if (!SR) return;
    if (rec) { rec.stop(); return; }
    if (busy) return;
    cancelled = false;
    rec = new SR();
    rec.lang = "ko-KR";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    const before = $("#input").value.trim();
    rec.onresult = (e) => {
      let fin = "", interim = "";
      for (const r of e.results) (r.isFinal ? (fin += r[0].transcript) : (interim += r[0].transcript));
      const said = (fin + interim).trim();
      $("#input").value = [before, said].filter(Boolean).join(" ");
      $("#listenText").textContent = said || "듣고 있어요…";
      autoGrow();
    };
    rec.onerror = (e) => {
      cancelled = true;
      const msg = e.error === "not-allowed" || e.error === "service-not-allowed"
        ? "마이크 권한이 꺼져 있어요. 브라우저 설정에서 마이크를 허용해 주세요."
        : e.error === "no-speech" ? null : `음성 인식 오류: ${e.error}`;
      if (msg) addMsg("err", msg);
    };
    rec.onend = () => {
      rec = null;
      stopListeningUI();
      const text = $("#input").value.trim();
      if (!cancelled && text) send(text);
    };
    $("#micBtn").classList.add("on");
    $("#micBtn").setAttribute("aria-pressed", "true");
    $("#listenText").textContent = "듣고 있어요…";
    $("#listening").hidden = false;
    navigator.vibrate?.(12);
    rec.start();
  });
  $("#listening").addEventListener("click", () => {
    if (rec) { cancelled = true; rec.abort(); $("#input").value = ""; }
  });

  // ---------- 탭 전환 ----------
  function switchView(v) {
    currentView = v;
    document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x.dataset.view === v));
    for (const k of ["home", "coach", "calendar", "growth", "routine"]) {
      const sec = $(`#view-${k}`);
      if (sec) sec.hidden = k !== v;
    }
    if (!S) return;
    if (v === "coach") scrollFeed();
    if (v === "calendar") G.renderCalendar(S, $("#calRoot"));
    if (v === "growth") G.renderGrowth(S, $("#growthRoot"));
  }

  $("#tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b && S) switchView(b.dataset.view);
  });
  addEventListener("resize", () => { if (currentView === "growth" && S) G.redrawGrowthLine(S); });

  // 배포판에서는 상단 브랜드를 누르면 관리자 대시보드로 이동
  if (IS_REMOTE) {
    const brand = $("#brandEl");
    brand.replaceWith(el("a", { class: "brand", id: "brandEl", href: "/admin/dashboard/new_dashboard.html", title: "관리자 대시보드로" }, ...brand.childNodes));
  }

  // ---------- 시작 ----------
  async function start() {
    if (IS_REMOTE && !tokenAlive()) return goLogin();
    await load();
    const [rawV, sub] = location.hash.slice(1).split(":");
    const v = rawV === "today" ? "home" : rawV;
    if (v === "growth" && sub) G.openGrowth(sub);
    if (["home", "coach", "calendar", "growth", "routine"].includes(v)) switchView(v);
  }
  start().catch((err) => {
    switchView("coach");
    addMsg("err", `불러오지 못했습니다: ${err.message}`);
  });
})();
