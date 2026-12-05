// 성장 탭: 3분할 [목표·로드맵 | 분석 요약 | 근육 지도] + 8종 상세 드릴다운
(function () {
  const G = window.Gym;
  const { el, svg } = G;
  const SKIP = new Set(["chinup", "plank", "db_reardelt", "cable_row"]);

  let subTab = "roadmap"; // "roadmap" | "summary" | "muscle"
  let openKey = null;     // 상세 드릴다운 키 (gains, records, volume, proj, body, line, photos)
  let pickedStage = 2;    // 1~5단계 선택
  let chartEx = null;

  G.openGrowth = (key) => {
    if (["roadmap", "summary", "muscle"].includes(key)) {
      subTab = key;
      openKey = null;
    } else if (key) {
      subTab = "summary";
      openKey = key;
    }
  };

  function bestOf(sessions, id) {
    const pts = G.series(sessions || [], id);
    return pts.length ? Math.max(...pts.map((p) => p.kg)) : 0;
  }

  function buildRoadmapData(S) {
    const today = S.today;
    const ms = (S.measures || []).filter((m) => m.weight || m.bodyFat || m.muscle);
    const lastM = ms.at(-1) || {};
    const legBest = bestOf(S.sessions, "legpress");
    const latBest = bestOf(S.sessions, "latpull");
    const chestBest = bestOf(S.sessions, "chestpress");
    const uniqueEx = new Set();
    for (const s of S.sessions || []) for (const e of s.exercises || []) if (e.sets?.length) uniqueEx.add(e.id);
    const exCount = uniqueEx.size;
    const streak = G.weekStreak(S.sessions, today);
    const sc = G.muscleScores(S.sessions, today);
    const pull = sc.rearDelt + sc.lats + sc.midBack;
    const push = sc.chest + sc.frontDelt;
    const ratio = push ? pull / push : 1.4;

    // 2단계 목표일: 현재 날짜 기준 약 2개월 뒤 월말 (2026-11 기준 2027-01-31)
    const [ty, tm] = today.split("-").map(Number);
    const s2EndDate = new Date(Date.UTC(ty, tm + 2, 0)).toISOString().slice(0, 10);
    const dLeft = Math.max(0, G.daysBetween(today, s2EndDate));
    const s2MonthLabel = `${Number(s2EndDate.slice(5, 7))}월 말`;

    const s2Checks = [
      { done: legBest >= 60, now: legBest > 0 && legBest < 60, text: `레그프레스 60kg 안착 (현재 최고 ${legBest || 0}kg)` },
      { done: latBest >= 35, now: latBest > 0 && latBest < 35, text: `랫풀다운 35kg 안정화 (현재 최고 ${latBest || 0}kg)` },
      { done: ratio >= 1.2, now: ratio < 1.2, text: `당기기 : 밀기 비율 1.2:1 이상 유지 (현재 ${ratio.toFixed(1)}:1)` },
      { done: streak >= 4, now: streak < 4, text: `주 3회 웨이트 4주 연속 달성 (현재 ${streak}주 연속)` },
    ];
    const s2DoneCnt = s2Checks.filter((c) => c.done).length;
    const s2Pct = Math.min(95, Math.max(35, Math.round((s2DoneCnt / s2Checks.length) * 60 + Math.min(40, (exCount / 12) * 35))));

    const stages = [
      {
        n: 1, short: "자세·습관", name: "기초 자세 · 습관 만들기", status: "done",
        period: "시작 ~ 첫 4주 (완료)", dday: "완료 ✓", img: "./assets/stage1.webp",
        bodySub: "라운드숄더 · 입문",
        feel: "헬스장 가는 리듬이 몸에 붙고, 10종 이상 머신 좌석·손잡이 세팅이 익숙해지는 단계예요.",
        checks: [
          { done: true, text: `기본 머신 ${Math.max(10, exCount)}종 자세 익히기 완료` },
          { done: true, text: "A/B 2분할 루틴 정착 & 주 3회 출석 습관" },
          { done: true, text: "통증 없는 가동범위 파악" },
        ],
        gearLabel: "익힌 기구",
        gears: ["레그프레스", "랫풀다운", "시티드 로우", "체스트프레스", "페이스풀", "복근 머신"],
      },
      {
        n: 2, short: "증량·등펴기", name: "머신 증량 · 말린 어깨 펴기", status: "now",
        period: `목표 ~${s2MonthLabel} (${s2EndDate})`, dday: `진행 중 · D-${dLeft}`, img: "./assets/stage2.webp",
        bodySub: "어깨 펴짐 · 기초 탄탄",
        feel: "거울을 볼 때 앞으로 말렸던 어깨가 펴지고, 책상에 오래 앉아도 등이 덜 뻐근해져요. 티셔츠 어깨선이 자연스럽게 살기 시작해요.",
        checks: s2Checks,
        gearLabel: `사용 중 (${exCount}종) · 다음 추가`,
        gears: [`레그 ${legBest || 60}kg`, `랫풀 ${latBest || 35}kg`, `체스트 ${chestBest || 30}kg`, "리어델트·페이스풀", "이두·삼두 머신"],
      },
      {
        n: 3, short: "덤벨·라인", name: "덤벨 입문 · 상하체 라인 잡기", status: "todo",
        period: "약 3 ~ 6개월 차", dday: "다음 단계", img: "./assets/stage3.webp",
        bodySub: "어깨선 · 복부 정리",
        feel: "셔츠·니트 핏이 눈에 띄게 단단해지고, 뱃살이 줄어 허리선과 팔·어깨 윤곽이 또렷해져요.",
        checks: [
          { todo: true, text: "사이드 레터럴 레이즈 · 원암 덤벨 로우 추가" },
          { todo: true, text: "인클라인 덤벨 프레스 (어깨 안전한 각도)" },
          { todo: true, text: `체지방 ${lastM.bodyFat ? `${Math.max(16, lastM.bodyFat - 2.5).toFixed(1)}%` : "17%"} 진입 · 골격근 +1kg` },
        ],
        gearLabel: "새로 추가할 기구",
        gears: ["덤벨 (어깨·등·가슴)", "케이블 크로스오버", "고블릿 스쿼트"],
      },
      {
        n: 4, short: "분할·선명", name: "분할 확장 · 탄탄한 선명도", status: "todo",
        period: "약 6 ~ 10개월 차", dday: "중장기", img: "./assets/stage4.webp",
        bodySub: "탄탄한 상체 · V라인",
        feel: "반팔만 입어도 운동하는 체형이 바로 느껴지고, 등 넓이와 팔 둘레가 균형 있게 자리 잡아요.",
        checks: [
          { todo: true, text: "스미스머신 복합 종목 도입 (인클라인·스플릿 스쿼트)" },
          { todo: true, text: "종아리·전완·옆구리 약점 보완 루틴 추가" },
          { todo: true, text: "체지방 14~15%대 유지 · 체중 대비 근력 안정화" },
        ],
        gearLabel: "확장 기구",
        gears: ["스미스머신", "케이블 복합", "카프·전완 보강"],
      },
      {
        n: 5, short: "평생 루틴", name: "자립 · 평생 유지 체형 완성", status: "todo",
        period: "1년 이후", dday: "최종 목표", img: "./assets/stage5.webp",
        bodySub: "균형 잡힌 완성 체형",
        feel: "무리한 다이어트 없이도 컨디션에 맞게 스스로 무게와 루틴을 조절하며 탄탄한 몸과 활력을 평생 유지해요.",
        checks: [
          { todo: true, text: "부상 없이 1년 누적 웨이트 120회+ 달성" },
          { todo: true, text: "컨디션·일정에 따른 자율 분할(주 3~4회) 정착" },
          { todo: true, text: "균형 잡힌 상·하체 및 곧은 자세 유지" },
        ],
        gearLabel: "자유 운용",
        gears: ["전 머신", "프리웨이트", "케이블·유산소 조합"],
      },
    ];

    return { stages, s2Pct, s2MonthLabel, dLeft, lastM, exCount, ratio };
  }

  G.roadmapSummary = buildRoadmapData;

  G.renderGrowth = function (S, root) {
    const today = S.today;
    const lifts = S.catalog.filter((c) => !SKIP.has(c.id)).map((c) => ({ c, pts: G.series(S.sessions, c.id) })).filter((x) => x.pts.length >= 2);
    const recs = G.records(S.sessions, lifts.map((x) => x.c.id));
    const ctx = { S, today, lifts, recs };

    // 상세 드릴다운 화면
    const section = SECTIONS.find((s) => s.key === openKey);
    if (section) {
      const body = el("div", { class: "detail-body" });
      root.replaceChildren(
        el("div", { class: "detail-top" },
          el("button", { class: "back", type: "button", onclick: () => { openKey = null; G.renderGrowth(S, root); root.closest(".view").scrollTop = 0; } }, "‹ 성장"),
          el("h2", {}, section.title)),
        el("section", { class: "card" }, body));
      section.open(ctx, body);
      return;
    }

    // 3분할 서브탭 바
    const seg = el("div", { class: "seg3" },
      [["roadmap", "목표·로드맵"], ["summary", "분석 요약"], ["muscle", "근육 지도"]].map(([k, label]) =>
        el("button", {
          type: "button",
          class: subTab === k ? "on" : "",
          onclick: () => { subTab = k; G.renderGrowth(S, root); },
        }, label)));

    const content = el("div");
    if (subTab === "roadmap") renderRoadmap(S, content);
    else if (subTab === "summary") renderSummary(ctx, content, root);
    else G.renderMuscleMap(S, content);

    root.replaceChildren(seg, content);
  };

  function renderRoadmap(S, container) {
    const rm = buildRoadmapData(S);
    const detailWrap = el("div");

    const stepBtns = rm.stages.map((st) => {
      const btn = el("button", {
        type: "button",
        class: `rm-step${st.status === "now" ? " now" : ""}${st.n === pickedStage ? " on" : ""}`,
        onclick: () => {
          pickedStage = st.n;
          stepBtns.forEach((b, idx) => {
            const item = rm.stages[idx];
            b.className = `rm-step${item.status === "now" ? " now" : ""}${item.n === pickedStage ? " on" : ""}`;
          });
          drawStageDetail();
        },
      },
        el("b", {}, `${st.n}단계`),
        el("span", {}, st.short));
      return btn;
    });

    function drawStageDetail() {
      const st = rm.stages.find((x) => x.n === pickedStage) || rm.stages[1];
      const leftStage = st.n === 1 ? rm.stages[0] : rm.stages[0];
      const rightStage = st.n === 1 ? rm.stages[1] : st;
      const rightTitle = st.n === 1 ? "2단계 (현재 목표)" : `${st.n}단계 목표`;

      const m = rm.lastM;
      const bodySummary = m.weight
        ? `${m.weight}kg · 체지방 ${m.bodyFat ?? "?"}% · 골격근 ${m.muscle ?? "?"}kg · 당기기 ${rm.ratio.toFixed(1)}:1`
        : `당기기 ${rm.ratio.toFixed(1)}:1 · 익힌 기구 ${rm.exCount}종`;

      detailWrap.replaceChildren(
        // 체형 비교 카드
        el("section", { class: "card" },
          el("div", { class: "card-head" },
            el("h2", {}, "단계별 체형 변화"),
            el("span", { style: "font-size:0.72rem;font-weight:750;color:var(--accent)" }, st.dday)),
          el("div", { class: "phys-compare" },
            el("div", { class: "phys-card" },
              el("img", { src: leftStage.img, alt: "1단계 시작 체형" }),
              el("b", {}, "1단계 (시작)"),
              el("span", {}, leftStage.bodySub)),
            el("span", { class: "phys-arrow", "aria-hidden": "true" }, "→"),
            el("div", { class: "phys-card target" },
              el("img", { src: rightStage.img, alt: `${rightTitle} 체형` }),
              el("b", {}, rightTitle),
              el("span", {}, rightStage.bodySub))),
          el("p", { class: "fine", style: "text-align:center" }, "위 단계 버튼을 누르면 각 시점의 목표 체형과 기준이 바뀝니다.")),

        // 선택된 단계 상세 카드
        el("section", { class: "card" },
          el("div", { class: "card-head" },
            el("div", {},
              el("span", { style: "font-size:0.7rem;font-weight:800;color:var(--accent)" }, `${st.n}단계 / 5단계 · ${st.period}`),
              el("h2", { style: "margin-top:2px" }, st.name)),
            st.status === "now" ? el("b", { style: "font-size:0.86rem;color:var(--accent)" }, `${rm.s2Pct}%`) : null),
          st.status === "now"
            ? el("div", { class: "bar-track", style: "margin-bottom:8px" }, el("div", { class: "bar-fill", style: `width:${rm.s2Pct}%` }))
            : null,
          el("div", { class: "rm-feel" }, `체감 변화: ${st.feel}`),
          el("div", { class: "rm-checks" }, st.checks.map((c) =>
            el("div", {},
              el("span", { class: c.done ? "st-done" : c.now ? "st-now" : "st-todo" }, c.done ? "✓" : c.now ? "●" : "○"),
              el("span", {}, c.text)))),
          el("div", { style: "border-top:1px solid var(--line);padding-top:10px;margin-bottom:10px" },
            el("div", { style: "font-size:0.7rem;font-weight:750;color:var(--muted)" }, st.gearLabel),
            el("div", { class: "tag-row" }, st.gears.map((g) => el("span", { class: `tag-chip${st.n >= 3 ? " accent" : ""}` }, g)))),
          el("div", { style: "font-size:0.74rem;color:var(--ink-2);background:var(--surface-2);border-radius:10px;padding:8px 10px;margin-bottom:10px" },
            el("b", { style: "color:var(--ink)" }, "현재 몸 · 상태: "), bodySummary),
          el("button", {
            class: "mm-consult",
            type: "button",
            onclick: () => {
              const q = `현재 ${st.n}단계(${st.name}, ${st.period}) 목표를 보고 있어. 지금 내 페이스에 맞게 기한이나 다음 추가 기구를 어떻게 조정하면 좋을지 상담해 줘.`;
              if (G.askCoach) G.askCoach(q, { sendNow: false });
            },
          }, `코치와 ${st.n}단계 목표·기한 상담하기 ›`)),
      );
    }

    drawStageDetail();
    container.replaceChildren(el("div", { class: "rm-steps" }, stepBtns), detailWrap);
  }

  function renderSummary(ctx, container, root) {
    const { S, today, lifts, recs } = ctx;
    const first = S.sessions[0]?.date || today;
    const weeks = Math.max(1, Math.round(G.daysBetween(first, today) / 7));
    const trainDays = S.sessions.filter((s) => G.isWeight(s)).length;
    const monthRecs = recs.filter((r) => r.date.slice(0, 7) === today.slice(0, 7)).length;
    const streak = G.weekStreak(S.sessions, today);
    const totalTons = (S.sessions.reduce((a, s) => a + G.volume(s), 0) / 1000).toFixed(1);

    const openDetail = (key) => {
      openKey = key;
      G.renderGrowth(S, root);
      root.closest(".view").scrollTop = 0;
    };

    // 8주 미니 막대
    const wks = weekVolumes(S, today);
    const maxW = Math.max(1, ...wks.map((w) => w.v));
    const curW = wks.at(-1)?.v || 0;

    // Top 3 증량
    const topGains = gainRows(lifts).slice(0, 3);
    const maxPct = Math.max(1, ...topGains.map((r) => r.pct));

    // 체성분
    const lastM = (S.measures || []).filter((m) => m.weight || m.bodyFat || m.muscle).at(-1);

    // 균형
    const sc = G.muscleScores(S.sessions, today);
    const pull = sc.rearDelt + sc.lats + sc.midBack;
    const push = sc.chest + sc.frontDelt;
    const ratio = push ? pull / push : null;
    const pullPct = pull + push ? Math.round((pull / (pull + push)) * 100) : 50;

    const tileKeys = ["records", "proj", "line", "photos"];

    container.replaceChildren(
      // 다크 퍼포먼스 히어로
      el("section", { class: "hero-pass" },
        el("div", { class: "hp-top" },
          el("div", {},
            el("div", { class: "hp-kicker" }, `${G.md(first)} 시작 · ${weeks}주째`),
            el("div", { class: "hp-title" }, `누적 ${totalTons}톤`),
            el("div", { class: "hp-sub" }, "지금까지 들어 올린 총 웨이트 운동량"))),
        el("div", { class: "hp-stats" },
          el("div", { class: "hp-stat" }, el("b", {}, `${trainDays}일`), el("span", {}, "웨이트 한 날")),
          el("div", { class: "hp-stat" }, el("b", {}, `${monthRecs}번`), el("span", {}, "이번 달 신기록")),
          el("div", { class: "hp-stat" }, el("b", {}, `${streak}주`), el("span", {}, "주 3회 연속")))),

      // 인라인 8주 주간 운동량
      el("section", { class: "card", style: "cursor:pointer", onclick: () => openDetail("volume") },
        el("div", { class: "card-head" },
          el("h2", {}, "주간 운동량 (8주)"),
          el("span", { class: "card-link" }, `이번 주 ${(curW / 1000).toFixed(1)}t ›`)),
        el("div", { class: "mini-bars" }, wks.map((w, i) => {
          const isCur = i === wks.length - 1;
          const pct = Math.max(6, Math.round((w.v / maxW) * 100));
          return el("div", { class: `mini-bar-col${isCur ? " cur" : ""}` },
            el("i", { style: `height:${w.v ? pct : 4}%` }),
            el("span", {}, isCur ? "이번주" : G.md(w.m)));
        }))),

      // 인라인 Top 3 증량
      topGains.length ? el("section", { class: "card", style: "cursor:pointer", onclick: () => openDetail("gains") },
        el("div", { class: "card-head" },
          el("h2", {}, "처음보다 늘어난 무게 Top 3"),
          el("span", { class: "card-link" }, "전체 ›")),
        el("div", { class: "top-gains" }, topGains.map((r) =>
          el("div", { class: "tg-row" },
            el("div", { class: "tg-head" },
              el("b", {}, r.c.ko),
              el("span", {}, `${r.a}→${r.b}kg`, el("em", {}, `+${r.pct}%`))),
            el("div", { class: "bar-track" }, el("div", { class: "bar-fill", style: `width:${Math.max(10, Math.round((r.pct / maxPct) * 100))}%` })))))) : null,

      // 인라인 체성분 요약
      el("section", { class: "card", style: "cursor:pointer", onclick: () => openDetail("body") },
        el("div", { class: "card-head" },
          el("h2", {}, "체성분 & 12주 예상"),
          el("span", { class: "card-link" }, "체형 비교 ›")),
        lastM
          ? el("div", { class: "body-grid", style: "margin-bottom:0" },
              bodyCell("체지방률", `${lastM.bodyFat ?? "?"}%`, lastM.bodyFat ? `${(lastM.bodyFat - 2.2).toFixed(1)}%` : "?", "down"),
              bodyCell("골격근량", `${lastM.muscle ?? "?"}kg`, lastM.muscle ? `${(lastM.muscle + 1.5).toFixed(1)}kg` : "?", "up"),
              bodyCell("체중", `${lastM.weight ?? "?"}kg`, "유지", ""))
          : el("p", { class: "muted", style: "margin-top:0" }, "인바디 숫자를 코치에게 보내면 12주 예상을 그려 드려요.")),

      // 인라인 당기기:밀기
      el("section", { class: "card", style: "cursor:pointer", onclick: () => { subTab = "muscle"; G.renderGrowth(S, root); } },
        el("div", { class: "card-head" },
          el("h2", {}, "당기기 : 밀기 균형"),
          el("span", { class: "card-link" }, ratio != null ? `${ratio.toFixed(1)} : 1 · 근육 지도 ›` : "근육 지도 ›")),
        el("div", { class: "bal-bar" },
          el("div", { class: "bal-pull", style: `width:${pullPct}%` }),
          el("div", { class: "bal-push", style: `width:${100 - pullPct}%` })),
        el("div", { class: "bal-caps" },
          el("span", {}, `당기기 ${Math.round(pull)}세트`),
          el("span", {}, `밀기 ${Math.round(push)}세트`))),

      // 나머지 4개 드릴다운 타일
      el("div", { class: "tiles" }, tileKeys.map((k) => {
        const s = SECTIONS.find((x) => x.key === k);
        const sum = s.summary(ctx);
        return el("button", { class: "tile", type: "button", onclick: () => openDetail(k) },
          el("span", { class: "tile-title" }, s.title),
          el("b", { class: "tile-big" }, sum.big),
          sum.small ? el("span", { class: "tile-small" }, sum.small) : null,
          el("span", { class: "tile-go", "aria-hidden": "true" }, "›"));
      })),
    );
  }

  // ---------- 8개 상세 드릴다운 정의 ----------
  const SECTIONS = [
    { key: "body", title: "몸은 어떻게 바뀔까",
      summary: ({ S }) => {
        const m = (S.measures || []).at(-1);
        return m ? { big: `체지방 ${m.bodyFat}% → ${(m.bodyFat - 2.2).toFixed(1)}%`, small: "12주 뒤 예상 체형" } : { big: "측정 없음" };
      },
      open: ({ S, today }, body) => body.replaceChildren(...inner(bodyCard(S, today))) },
    { key: "gains", title: "처음보다 늘어난 무게",
      summary: ({ lifts }) => {
        const r = gainRows(lifts)[0];
        return r ? { big: `+${r.pct}%`, small: `${r.c.ko} ${r.a}→${r.b}kg` } : { big: "-" };
      },
      open: ({ lifts }, body) => body.replaceChildren(...inner(gainsCard(lifts))) },
    { key: "records", title: "신기록",
      summary: ({ recs, today }) => {
        const n = recs.filter((r) => r.date.slice(0, 7) === today.slice(0, 7)).length;
        return { big: `이번 달 ${n}번`, small: recs[0] ? `최근 ${G.md(recs[0].date)} ${recs[0].kg}kg` : "기록 대기" };
      },
      open: ({ recs, S }, body) => body.replaceChildren(...inner(recordsCard(recs, S))) },
    { key: "volume", title: "주간 운동량",
      summary: ({ S, today }) => {
        const w = weekVolumes(S, today);
        return { big: `${(w.at(-1).v / 1000).toFixed(1)}t`, small: `지난주 ${(w.at(-2).v / 1000).toFixed(1)}t` };
      },
      open: ({ S, today }, body) => body.replaceChildren(...inner(volumeCard(S, today))) },
    { key: "proj", title: "12주 무게 예상",
      summary: ({ lifts, today }) => {
        const r = projRows(lifts, today)[0];
        return r ? { big: `${r.c.ko}`, small: `${r.now} → ${r.w12}kg` } : { big: "-" };
      },
      open: ({ lifts, S, today }, body) => body.replaceChildren(...inner(projectionCard(lifts, S, today))) },
    { key: "photos", title: "월별 몸 사진",
      summary: ({ S, today }) => {
        const d = S.photoDates || [];
        const thisMonth = d.some((x) => x.slice(0, 7) === today.slice(0, 7));
        return { big: `${d.length}장`, small: d.length ? (thisMonth ? `이번 달 찍음 · ${G.md(d.at(-1))}` : `마지막 ${G.md(d.at(-1))}`) : "비공개 월별 기록" };
      },
      open: ({ S }, body) => G.renderPhotos(S, body) },
    { key: "line", title: "종목별 무게 그래프",
      summary: () => ({ big: "추이 보기", small: "종목별 최고 무게 선" }),
      open: ({ S, lifts }, body) => { body.replaceChildren(...lineCard(S, lifts).childNodes); drawLine(S); } },
  ];

  function inner(card) {
    const kids = [...card.childNodes];
    return kids[0]?.tagName === "H2" ? kids.slice(1) : kids;
  }

  function gainRows(lifts) {
    return lifts.map(({ c, pts }) => {
      const a = pts[0].kg, b = Math.max(...pts.map((p) => p.kg));
      return { c, a, b, pct: a ? Math.round(((b - a) / a) * 100) : 0 };
    }).sort((x, y) => y.pct - x.pct);
  }
  function projRows(lifts, today) {
    return lifts.map(({ c, pts }) => {
      const now = Math.max(...pts.map((p) => p.kg));
      const t = G.trend(pts, today);
      return { c, now, t, w4: G.project(now, t, 4, c.steps), w12: G.project(now, t, 12, c.steps) };
    }).filter((r) => r.t != null).sort((a, b) => b.w12 - b.now - (a.w12 - a.now));
  }
  function weekVolumes(S, today) {
    const map = G.byDate(S.sessions);
    const mon = G.mondayOf(today);
    const wks = [];
    for (let k = 7; k >= 0; k--) {
      const m = G.addDays(mon, -7 * k);
      let v = 0;
      for (let i = 0; i < 7; i++) v += G.volume(map.get(G.addDays(m, i)));
      wks.push({ m, v });
    }
    return wks;
  }

  function gainsCard(lifts) {
    const rows = gainRows(lifts);
    const max = Math.max(1, ...rows.map((r) => r.pct));
    return el("section", { class: "card" },
      el("h2", {}, "처음보다 얼마나 늘었나"),
      el("p", { class: "sub" }, "종목별 처음 기록한 최고 무게와 지금까지의 최고 무게"),
      el("ol", { class: "gains" }, rows.map((r, i) =>
        el("li", { class: i < 3 ? "top" : "" },
          el("span", { class: "rank" }, i + 1),
          el("span", { class: "g-name" }, r.c.ko),
          el("span", { class: "g-bar" }, el("i", { style: `width:${Math.max(4, (r.pct / max) * 100)}%` })),
          el("span", { class: "g-val" }, `${r.a}→${r.b}kg`, el("em", {}, r.pct > 0 ? `+${r.pct}%` : "유지"))))));
  }

  function recordsCard(recs, S) {
    const name = (id) => S.catalog.find((c) => c.id === id)?.ko || id;
    const list = recs.slice(0, 12);
    return el("section", { class: "card" },
      el("h2", {}, "최근 신기록"),
      list.length
        ? el("ul", { class: "recs" }, list.map((r) =>
            el("li", {}, el("span", { class: "rec-date" }, G.md(r.date)), el("b", {}, name(r.id)),
              el("span", {}, `${r.kg}kg × ${r.reps ?? "?"}`), el("small", {}, `전 ${r.prev.kg}kg × ${r.prev.reps ?? "?"}`))))
        : el("p", { class: "muted" }, "아직 신기록이 없어요."));
  }

  function volumeCard(S, today) {
    const wks = weekVolumes(S, today);
    const cur = wks.at(-1).v, prev = wks.at(-2).v;
    const diff = prev ? Math.round(((cur - prev) / prev) * 100) : null;
    const W = 320, H = 150, L = 4, R = 4, T = 22, B = 22;
    const max = Math.max(1, ...wks.map((w) => w.v));
    const bw = (W - L - R) / wks.length;
    const g = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "bars", role: "img", "aria-label": "주간 운동량 최근 8주" });
    wks.forEach((w, i) => {
      const h = ((H - T - B) * w.v) / max;
      const x = L + i * bw + 3, y = H - B - h;
      const isCur = i === wks.length - 1;
      const bar = svg("rect", { x, y, width: bw - 6, height: Math.max(h, w.v ? 2 : 0), rx: 4, class: isCur ? "bar cur" : "bar" });
      bar.append(svg("title", {}, `${G.md(w.m)} 주: ${G.num(w.v)}kg`));
      g.append(bar);
      g.append(svg("text", { x: x + (bw - 6) / 2, y: H - 6, "text-anchor": "middle", class: "axis" }, G.md(w.m)));
      if (isCur || i === wks.length - 2) g.append(svg("text", { x: x + (bw - 6) / 2, y: y - 6, "text-anchor": "middle", class: "bar-lab" }, `${Math.round(w.v / 100) / 10}t`));
    });
    return el("section", { class: "card" },
      el("h2", {}, "주간 운동량"),
      el("p", { class: "sub" }, "한 주 동안 든 무게 × 횟수의 합 (t = 1,000kg)"),
      el("p", { class: "vs" }, `이번 주 ${G.num(cur)}kg`,
        !prev ? null
        : cur >= prev ? el("em", { class: "up" }, `지난주보다 +${diff}%`)
        : el("em", { class: "down" }, `지난주 ${G.num(prev)}kg까지 ${G.num(prev - cur)}kg 남음`)),
      g,
      el("details", { class: "table-view" }, el("summary", {}, "표로 보기"),
        el("table", {}, el("tbody", {}, wks.map((w) => el("tr", {}, el("td", {}, `${G.md(w.m)} 주`), el("td", {}, `${G.num(w.v)}kg`)))))));
  }

  function projectionCard(lifts, S, today) {
    const rows = projRows(lifts, today);
    const d4 = G.addDays(today, 28), d12 = G.addDays(today, 84);
    return el("section", { class: "card" },
      el("h2", {}, "이대로 가면"),
      el("p", { class: "sub" }, "최근 6주 추세가 이어진다면. 처음엔 빨리 늘다 점점 느려지는 걸 감안해 줄여 잡았어요."),
      el("table", { class: "proj" },
        el("thead", {}, el("tr", {}, el("th", {}, "종목"), el("th", {}, "지금"), el("th", {}, `${G.md(d4)}`), el("th", {}, `${G.md(d12)}`))),
        el("tbody", {}, rows.map((r) => el("tr", {},
          el("td", {}, r.c.ko, el("small", {}, r.t > 0 ? `주당 +${r.t.toFixed(1)}kg` : "정체")),
          el("td", {}, `${r.now}`),
          el("td", { class: r.w4 > r.now ? "up" : "" }, `${r.w4}`),
          el("td", { class: r.w12 > r.now ? "up" : "" }, `${r.w12}`))))),
      el("p", { class: "fine" }, "단위 kg. 기계 무게 칸에 맞춰 내림했어요."));
  }

  function bodyCard(S, today) {
    const ms = (S.measures || []).filter((m) => m.weight || m.bodyFat || m.muscle);
    const last = ms.at(-1);
    const d12 = G.addDays(today, 84);
    let fatRange, muscleRange, basis;
    const span = ms.length >= 3 ? G.daysBetween(ms[0].date, last.date) : 0;
    if (ms.length >= 3 && span >= 28) {
      const per = (k) => ((last[k] - ms[0][k]) / span) * 84;
      fatRange = [last.bodyFat + per("bodyFat"), last.bodyFat + per("bodyFat")];
      muscleRange = [last.muscle + per("muscle"), last.muscle + per("muscle")];
      basis = `내 측정 ${ms.length}번의 추세로 계산`;
    } else if (last) {
      fatRange = [last.bodyFat - 3, last.bodyFat - 1.5];
      muscleRange = [last.muscle + 1, last.muscle + 2];
      basis = "측정이 적어서, 주 3회 웨이트 + 단백질 하루 100g 이상을 지킨 초보자에게 흔한 범위로 계산";
    }
    const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
    // 그림은 목표·로드맵의 단계 그림을 그대로 쓴다: 지금 = 진행 중 단계, 12주 뒤 = 그다음 단계(3~6개월 차), 6개월 = 그 다음(6~10개월 차).
    let figs = null;
    if (last?.bodyFat) {
      const stages = buildRoadmapData(S).stages;
      const nowIdx = Math.max(0, stages.findIndex((st) => st.status === "now"));
      const at = (i) => stages[Math.min(stages.length - 1, nowIdx + i)];
      const midFat = fatRange ? (fatRange[0] + fatRange[1]) / 2 : last.bodyFat;
      const midMg = muscleRange ? (muscleRange[0] + muscleRange[1]) / 2 - last.muscle : 0;
      const d26 = G.addDays(today, 182);
      const fig = (label, when, bf, mg, st, hl) => el("figure", { class: "bs-fig" + (hl ? " now" : "") },
        el("img", { src: st.img, alt: "", class: "bodyshape", loading: "lazy", decoding: "async" }),
        el("figcaption", {}, el("b", {}, label), el("span", {}, `${st.n}단계 · ${st.bodySub}`),
          el("span", {}, `${when} · 체지방 ${f1(bf)}%`), mg ? el("span", {}, `근육 +${f1(mg)}kg`) : null));
      figs = el("div", { class: "bs-row" },
        fig("지금", G.md(last.date), last.bodyFat, 0, at(0), true),
        fig("12주 뒤 예상", G.md(d12), midFat, midMg, at(1), false),
        fig("6개월 꾸준히", G.md(d26), Math.max(12, last.bodyFat - 4.5), 3, at(2), false));
    }
    return el("section", { class: "card" },
      el("h2", {}, "몸은 어떻게 바뀔까"),
      figs,
      figs ? el("p", { class: "fine" }, "그림은 목표·로드맵의 단계별 체형 예시예요. 숫자가 어느 정도 몸인지 감을 잡기 위한 그림이에요.") : null,
      last
        ? el("div", { class: "body-grid" },
            bodyCell("체지방률", `${last.bodyFat ?? "?"}%`, fatRange ? `${f1(fatRange[0])}~${f1(fatRange[1])}%` : "?", "down"),
            bodyCell("골격근량", `${last.muscle ?? "?"}kg`, muscleRange ? `${f1(muscleRange[0])}~${f1(muscleRange[1])}kg` : "?", "up"),
            bodyCell("체중", `${last.weight ?? "?"}kg`, "비슷", ""))
        : el("p", { class: "muted" }, "아직 체성분 기록이 없어요."),
      el("p", { class: "sub" }, last ? `${G.md(last.date)} 측정 → ${G.md(d12)} 예상. ${basis}.` : ""),
      el("p", { class: "fine" }, "인바디나 체중계를 재면 숫자나 화면 사진을 코치에게 보내 주세요. 기록되고 예상이 바뀝니다."));
  }
  function bodyCell(label, now, later, dir) {
    return el("div", { class: "body-cell" }, el("span", {}, label), el("b", {}, now), el("em", { class: dir }, `→ ${later}`));
  }

  function lineCard(S, lifts) {
    if (!chartEx || !lifts.some((x) => x.c.id === chartEx)) chartEx = lifts[0]?.c.id;
    const sel = el("select", { "aria-label": "종목 고르기", onchange: (e) => { chartEx = e.target.value; drawLine(S); } },
      lifts.map(({ c }) => el("option", { value: c.id, selected: c.id === chartEx }, c.ko)));
    return el("section", { class: "card" },
      el("div", { class: "chart-head" }, el("h2", { id: "lineTitle" }, "종목별 무게 변화"), sel),
      el("p", { class: "sub" }, "그날 가장 무거운 세트"),
      el("div", { class: "chart-wrap" }, svg("svg", { id: "chart", role: "img" }), el("div", { class: "tip", id: "tip", hidden: true })),
      el("details", { class: "table-view" }, el("summary", {}, "표로 보기"), el("table", { id: "chartTable" }, el("tbody"))));
  }

  function drawLine(S) {
    const svgEl = document.getElementById("chart");
    if (!svgEl || !chartEx) return;
    const pts = G.series(S.sessions, chartEx);
    const name = S.catalog.find((c) => c.id === chartEx)?.ko || "";
    const titleEl = document.getElementById("lineTitle");
    if (titleEl) titleEl.textContent = `${name} 무게 변화`;
    svgEl.setAttribute("aria-label", `${name} 무게 변화, ${pts.length}번 기록`);
    const W = svgEl.clientWidth || 320, H = 190, L = 34, R = 44, T = 12, B = 24;
    svgEl.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svgEl.replaceChildren();
    const tbody = document.querySelector("#chartTable tbody");
    if (tbody) tbody.replaceChildren(...[...pts].reverse().map((p) => el("tr", {}, el("td", {}, G.md(p.date)), el("td", {}, G.setsText(p.sets)))));
    if (pts.length < 2) return;
    const t0 = Date.parse(pts[0].date), t1 = Date.parse(pts.at(-1).date);
    const kmin = Math.min(...pts.map((p) => p.kg)), kmax = Math.max(...pts.map((p) => p.kg));
    const step = kmax - kmin > 30 ? 10 : 5;
    const lo = Math.max(0, Math.floor(kmin / step) * step - (kmax === kmin ? step : 0));
    const hi = Math.ceil(kmax / step) * step + (kmax === kmin ? step : 0);
    const x = (d) => L + ((Date.parse(d) - t0) / Math.max(1, t1 - t0)) * (W - L - R);
    const y = (k) => T + (1 - (k - lo) / Math.max(1, hi - lo)) * (H - T - B);
    for (let k = lo; k <= hi; k += step) {
      svgEl.append(svg("line", { class: "grid", x1: L, x2: W - R, y1: y(k), y2: y(k) }));
      svgEl.append(svg("text", { class: "axis", x: L - 6, y: y(k) + 4, "text-anchor": "end" }, k));
    }
    const f = new Date(pts[0].date + "T00:00:00Z");
    for (let m = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 1)); m.getTime() <= t1; m.setUTCMonth(m.getUTCMonth() + 1)) {
      svgEl.append(svg("text", { class: "axis", x: x(m.toISOString().slice(0, 10)), y: H - 6, "text-anchor": "middle" }, `${m.getUTCMonth() + 1}월`));
    }
    svgEl.append(svg("path", { class: "line", d: pts.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.kg).toFixed(1)}`).join("") }));
    for (const p of pts) svgEl.append(svg("circle", { class: "dot", cx: x(p.date), cy: y(p.kg), r: 4 }));
    const last = pts.at(-1);
    svgEl.append(svg("text", { class: "end-label", x: x(last.date) + 8, y: y(last.kg) + 4 }, `${last.kg}kg`));
    const cross = svg("line", { class: "cross", y1: T, y2: H - B, x1: -10, x2: -10 });
    svgEl.append(cross);
    const tip = document.getElementById("tip");
    const move = (ev) => {
      const r = svgEl.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      let best = pts[0];
      for (const p of pts) if (Math.abs(x(p.date) - px) < Math.abs(x(best.date) - px)) best = p;
      cross.setAttribute("x1", x(best.date)); cross.setAttribute("x2", x(best.date));
      tip.hidden = false;
      tip.textContent = `${G.md(best.date)} · 최고 ${best.kg}kg · ${G.setsText(best.sets)}`;
      tip.style.left = `${(x(best.date) / W) * r.width}px`;
      tip.style.top = `${(y(best.kg) / H) * r.height}px`;
    };
    svgEl.onpointermove = move;
    svgEl.onpointerdown = move;
    svgEl.onpointerleave = () => { tip.hidden = true; cross.setAttribute("x1", -10); cross.setAttribute("x2", -10); };
  }
  G.redrawGrowthLine = drawLine;
})();
