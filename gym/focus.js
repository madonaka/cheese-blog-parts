// 대화에서 "지금 할 종목"을 알아낸다. 상단 패널이 이걸 보고 저절로 넘어간다(서버·비용 없음).
//   사용자 말: "레그프레스 할게", "다음은 랫풀", "로우 25 12번"
//   코치 답:   첫머리가 종목 이름인 안내 줄 "랫풀다운 ラットプル, 35kg, 3세트 × 12회"
(function () {
  const G = window.Gym = window.Gym || {};

  // 종목 목록(catalog)의 이름·별칭 말고 말할 때 자주 쓰는 이름
  const EXTRA = {
    adductor: ["이너사이", "이너타이"], abductor: ["아웃사이", "아웃타이", "아우터 싸이"],
    biceps: ["이두 머신", "이두", "암컬"], triceps: ["삼두", "푸시다운", "푸쉬다운"],
    reardelt: ["리어델트"], shoulderpress: ["어깨 프레스"], chestpress: ["가슴 프레스"],
    legcurl: ["레그컬"], legext: ["레그 익스텐션", "익스텐션"], pecfly: ["펙덱"], abs: ["복근 운동"],
  };
  const INTENT = /할\s*게|할\s*께|할\s*래|할\s*거|할\s*건데|하\s*자|하러|해\s*볼|해볼|하려고|할려고|시작|갈게|갈래|가자|들어간다|한다|추가|다음|먼저|바꿔|바꿀|더\s*할|할\s*차례/;
  const ASK = /\?|할까|될까|돼요|되나|어때|어떨까|어떻게|왜|뭐|언제|몇\s*(kg|키로|킬로)/;
  const NOT = /^\s*(은|는|이|가|을|를)?\s*(기계|기구|머신|자리)?\s*(은|는|이|가|에|을|를)?\s*(말고|대신|빼고|빼줘|안\s*할|못|건너|패스|사람|누가|누구|꽉|자리\s*없)/;

  const esc = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const loose = (name) => [...name.replace(/\s+/g, "")].map(esc).join("\\s*");

  let cacheKey = null, names = [];
  function table(catalog) {
    if (cacheKey === catalog) return names;
    names = [];
    for (const e of catalog || []) {
      if (e.id === "plank") continue; // 초로 재는 종목이라 무게·횟수 패널에 맞지 않음
      const all = new Set([e.ko, ...(e.aliases || []), ...(EXTRA[e.id] || [])].map((n) => n.replace(/\(.*\)/, "").trim()).filter(Boolean));
      for (const n of all) names.push({ id: e.id, len: n.replace(/\s+/g, "").length, src: loose(n) });
    }
    names.sort((a, b) => b.len - a.len); // 긴 이름 먼저: "케이블 로우"가 "로우"로 잡히지 않게
    cacheKey = catalog;
    return names;
  }

  // 글에 나온 종목들을 나온 순서대로
  function mentions(text, catalog) {
    let rest = text;
    const out = [];
    for (const n of table(catalog)) {
      const re = new RegExp(`(?<![가-힣])${n.src}`, "g");
      rest = rest.replace(re, (m, at) => { out.push({ id: n.id, at, end: at + m.length }); return "\u0001".repeat(m.length); });
    }
    return out.sort((a, b) => a.at - b.at);
  }

  G.focusFromUser = (text, catalog) => {
    const t = String(text || "");
    const found = mentions(t, catalog).filter((m) => !NOT.test(t.slice(m.end)));
    if (!found.length) return null;
    const last = found.at(-1);
    const intent = INTENT.test(t);
    if (ASK.test(t)) return null;
    const bare = t.replace(/\s+/g, "").length <= (last.end - last.at) + 4;   // "랫풀!", "레그프레스 머신"
    const report = /\d/.test(t.slice(last.end)) && !/어제|지난|저번/.test(t);
    return intent || bare || report ? { id: last.id, intent: intent || bare } : null;
  };

  // strong = 일본어 이름까지 적은 안내 줄(코치 말투 규칙). 여러 종목을 늘어놓은 답이면 정하지 않는다.
  G.focusFromCoach = (text, catalog) => {
    const strong = new Set(), weak = new Set();
    for (const raw of String(text || "").split("\n")) {
      const line = raw.replace(/^[\s\-·•「*\d.]+/, "").replace(/^(그럼|좋아요[,.!]?|자[,.]?|이제|오늘은)\s*/, "").replace(/^(다음\s*(종목)?\s*(은|:|으로)?|첫\s*종목\s*(은|:)?|바로)\s*/, "").replace(/^「/, "");
      const m = mentions(line, catalog)[0];
      if (!m || m.at !== 0 || !/\d\s*(kg|키로|세트|회)/.test(line)) continue;
      (/[ァ-ヶー]{3,}/.test(line) ? strong : weak).add(m.id);
    }
    if (strong.size) return strong.size === 1 ? { id: [...strong][0], strong: true } : null;
    return weak.size === 1 ? { id: [...weak][0], strong: false } : null;
  };

  // 오늘 대화를 끝에서부터 훑어 가장 최근에 정해진 종목. hold = 방금 사용자가 직접 고른 것(세트를 다 했어도 넘기지 않음)
  G.focusFromDisplay = (display, catalog) => {
    const list = display || [];
    const lastUser = list.map((m) => m.role).lastIndexOf("user");
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m.role === "user") {
        const u = G.focusFromUser(m.text, catalog);
        if (u) return { id: u.id, hold: i === lastUser && u.intent };
      } else {
        const c = G.focusFromCoach(m.text, catalog);
        if (!c) continue;
        const said = list[i - 1]?.role === "user" ? G.focusFromUser(list[i - 1].text, catalog) : null;
        if (!c.strong && said) continue;                 // 지난 종목을 되짚은 줄이 사용자 말을 덮지 않게
        return { id: c.id, weak: !c.strong, hold: i > lastUser && !!said?.intent && said.id === c.id };
      }
    }
    return null;
  };
})();
