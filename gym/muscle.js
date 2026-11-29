// 근육 지도: 최근 4주 실제 기록을 앞·뒤 해부학 일러스트 18개 부위에 중량(kg)/세트 수로 표시한다.
// 부위 클릭·지표 전환 시 전체를 다시 그리지 않고 제자리에서 갱신해 스크롤 튐을 없앤다.
(function () {
  const G = window.Gym;
  const { el, svg } = G;

  const MUSCLES = {
    quads: {
      name: "허벅지 앞 (대퇴사두)",
      change: "내 몸에서 가장 큰 에너지 저장고(글리코겐)가 커져 식곤증·오후 방전이 줄고, 공부·업무 집중력과 하루 기본 체력이 오래 버텨요. 출퇴근 걷기·계단에서도 다리가 훨씬 덜 지쳐요.",
      machines: ["레그프레스 (レッグプレス)", "레그 익스텐션 (レッグエクステンション)"],
      nextMoves: ["고블릿 스쿼트 (덤벨)", "불가리안 스플릿 스쿼트 (스미스머신)"],
    },
    lats: {
      name: "등 넓은 근육 (광배)",
      change: "척추를 양옆에서 단단히 받쳐 오래 앉아 있어도 허리·등이 쉽게 무너지지 않고, 호흡이 깊어져 피로 회복이 빨라져요. 자연스럽게 상체 라인과 옷 핏도 살아나요.",
      machines: ["랫풀다운 (ラットプル)", "시티드 로우 (ローイング)"],
      nextMoves: ["원암 덤벨 로우 (벤치+덤벨)", "스트레이트 암 풀다운 (케이블)", "어시스트 친업"],
    },
    midBack: {
      name: "등 가운데 (승모·능형)",
      change: "날개뼈를 뒤로 딱 잡아 주어 모니터 볼 때 거북목·구부정한 등이 눈에 띄게 펴지고, 퇴근 무렵 어깨·목 뒤가 돌처럼 뭉치는 피로가 크게 줄어요.",
      machines: ["시티드 로우 (ローイング)", "페이스풀 (フェイスプル)"],
      nextMoves: ["케이블 로우 (랫풀 하부 풀리)", "덤벨 슈러그 (승모 상부)"],
    },
    chest: {
      name: "가슴 (대흉근)",
      change: "가슴 앞판이 탄탄해지면서 웅크려 있던 흉곽이 열려 숨쉬기가 편해지고, 문이나 무거운 짐을 밀고 버티는 일상 힘이 올라가요. 티셔츠·셔츠 앞핏도 깔끔해져요.",
      machines: ["체스트프레스 (チェストプレス)", "펙플라이 (ペックフライ)"],
      nextMoves: ["인클라인 덤벨 프레스 (윗가슴)", "케이블 크로스오버 (펑셔널 트레이너)"],
    },
    glutes: {
      name: "엉덩이 (둔근)",
      change: "오래 앉아 일할 때 약해지기 쉬운 골반 중심을 받쳐 허리 뻐근함을 줄여 주고, 걸을 때마다 하체가 안정돼 오래 서 있거나 걸어도 허리·무릎 피로가 훨씬 덜해요.",
      machines: ["아웃 싸이 (アブダクター)", "레그프레스 (レッグプレス)"],
      nextMoves: ["스미스 힙 쓰러스트", "덤벨 루마니안 데드리프트"],
    },
    hams: {
      name: "허벅지 뒤 (햄스트링)",
      change: "무릎 관절을 뒤에서 잡아 주는 브레이크 역할을 해 계단 내려갈 때나 장시간 걷기 시 무릎 부담이 줄고, 대퇴사두와 함께 하체 에너지 저장·지구력을 크게 올려 줘요.",
      machines: ["레그 컬 (レッグカール)", "레그프레스 (レッグプレス)"],
      nextMoves: ["덤벨 루마니안 데드리프트", "케이블 풀스루"],
    },
    abs: {
      name: "복근 (코어 전면)",
      change: "배 안쪽 압력으로 척추를 감싸 주어 의자에 오래 앉아도 허리가 꺾이지 않고, 무거운 걸 들거나 운동할 때 몸통 흔들림이 줄어 온몸에 힘이 잘 실려요.",
      machines: ["복근 머신 (アブドミナル)", "플랭크 (プランク)"],
      nextMoves: ["케이블 크런치 (로프)", "행잉 니 레이즈 (파워랙)"],
    },
    frontDelt: {
      name: "어깨 앞·옆 (삼각근)",
      change: "어깨 관절을 감싸는 보호막이 튼튼해져 선반 위 짐을 올리거나 팔을 들어 올릴 때 가볍고 안정적이며, 어깨 끝라인이 직각으로 잡혀 자세가 당당해 보여요.",
      machines: ["숄더프레스 (ショルダープレス)"],
      nextMoves: ["덤벨 사이드 레터럴 레이즈 (어깨 넓이 핵심)", "케이블 원암 래터럴 레이즈"],
    },
    rearDelt: {
      name: "어깨 뒤 (후면 삼각)",
      change: "앞으로 말린 어깨(라운드숄더)를 뒤로 돌려 세우는 핵심 근육이에요. 키울수록 어깨 앞쪽 걸림·찌릿함이 줄고 가만히 있어도 곧은 자세가 편해져요.",
      machines: ["리어 델트 플라이 (リアデルトフライ)", "페이스풀 (フェイスプル)"],
      nextMoves: ["인클라인 덤벨 리어 레이즈", "케이블 리버스 플라이"],
    },
    biceps: {
      name: "팔 앞 (이두)",
      change: "장바구니·가방·짐을 들 때 팔이 쉽게 뻐근해지지 않고, 랫풀다운·로우 같은 등 운동을 할 때 팔이 먼저 지치지 않아 등 자극에 더 집중할 수 있어요.",
      machines: ["바이셉스컬 (バイセプスカール)"],
      nextMoves: ["덤벨 해머 컬 (팔뚝+이두 동시)", "케이블 로프 컬"],
    },
    triceps: {
      name: "팔 뒤 (삼두)",
      change: "팔꿈치 관절을 안정적으로 받쳐 주고 팔 전체 둘레의 2/3를 채워 줘요. 바닥·책상을 짚고 일어나거나 체스트·숄더프레스를 밀 때 힘이 훨씬 탄탄해져요.",
      machines: ["삼두 푸시다운 (プッシュダウン)"],
      nextMoves: ["케이블 오버헤드 익스텐션", "덤벨 킥백"],
    },
    adductors: {
      name: "허벅지 안쪽 (내전근)",
      change: "걸을 때와 계단 오를 때 무릎이 안쪽으로 흔들리지 않게 중심을 잡아 주고, 골반 좌우 균형을 맞춰 오래 걸어도 고관절·무릎 피로가 줄어요.",
      machines: ["이너 싸이 (アダクター)"],
      nextMoves: ["와이드 고블릿 스쿼트 (덤벨)"],
    },
    calves: {
      name: "종아리 뒤 (비복근·가자미근)",
      change: "'제2의 심장'이라 불려 아래로 쏠린 혈액을 심장으로 밀어 올려 줘요. 오래 앉아 있거나 서 있을 때 다리 붓기·저림이 줄고, 저녁 무렵 전신 피로감이 덜해요.",
      machines: [],
      nextMoves: ["레그프레스 카프 레이즈 (발끝으로 밀기)", "스미스 스탠딩 카프 레이즈", "계단 까치발 들기"],
    },
    shins: {
      name: "정강이 앞 (전경골근)",
      change: "걸을 때 발끝을 들어 올려 발목이 꺾이거나 발이 끌리는 걸 막아 줘요. 출퇴근 빠른 걷기나 런닝머신 경사 걷기를 오래 해도 정강이 뻐근함 없이 편하게 걸을 수 있어요.",
      machines: [],
      nextMoves: ["벽 기대고 발끝 들기 (티비알리스 레이즈)", "런닝머신 경사 걷기"],
    },
    forearmFront: {
      name: "팔뚝 안쪽 (전완 굴근 · 악력)",
      change: "손으로 쥐는 힘(악력)이 강해져 랫풀다운·로우 무게를 올려도 손이 먼저 풀리지 않고, 키보드·마우스를 오래 쓸 때 오는 손목 피로도 덜해져요.",
      machines: [],
      nextMoves: ["덤벨 리스트 컬 (손바닥 위로 굽히기)", "덤벨 파머스 워크 (무겁게 쥐고 걷기)", "철봉 매달리기"],
    },
    forearmBack: {
      name: "팔뚝 바깥 (전완 신근 · 상완요골근)",
      change: "손목을 젖히고 버티는 힘을 키워 팔꿈치 바깥쪽 시큰거림을 예방해 주고, 소매를 걷었을 때 팔뚝 라인이 단단하게 살아나요.",
      machines: [],
      nextMoves: ["케이블/덤벨 리버스 컬 (손등 위로)", "덤벨 해머 컬 (엄지 위로)", "가벼운 리버스 리스트 컬"],
    },
    obliques: {
      name: "옆구리 (외복사근)",
      change: "몸통이 좌우로 쏠리지 않게 잡아 주어 한쪽 손에 가방을 들거나 몸을 비틀 때 허리가 삐끗하는 걸 막아 주고, 허리 옆라인도 탄탄하게 정리돼요.",
      machines: [],
      nextMoves: ["케이블 우드촙 (펑셔널 트레이너)", "케이블 팔로프 프레스 (허리 부담 0)", "사이드 플랭크"],
    },
    lowerBack: {
      name: "허리 (척추기립근)",
      change: "척추를 세워 주는 중심 기둥이 튼튼해져 책상에 오래 앉아 있을 때 오는 허리 뻐근함과 복근 운동 시 허리 당김이 눈에 띄게 줄어요.",
      machines: [],
      nextMoves: ["백 익스텐션 머신/벤치 (バックエクステンション)", "버드독 (매트 코어)", "가벼운 덤벨 굿모닝"],
    },
  };

  // 종목별 근육 기여도
  const USES = {
    chestpress: { chest: 1, frontDelt: 0.3, triceps: 0.4 },
    pecfly: { chest: 1, frontDelt: 0.3 },
    shoulderpress: { frontDelt: 1, triceps: 0.4 },
    reardelt: { rearDelt: 1, midBack: 0.5 },
    db_reardelt: { rearDelt: 1, midBack: 0.5 },
    facepull: { rearDelt: 1, midBack: 0.6 },
    latpull: { lats: 1, biceps: 0.3, midBack: 0.3 },
    chinup: { lats: 1, biceps: 0.4, midBack: 0.3 },
    row: { midBack: 1, lats: 0.7, biceps: 0.3, rearDelt: 0.3 },
    cable_row: { midBack: 1, lats: 0.7, biceps: 0.3 },
    biceps: { biceps: 1 },
    triceps: { triceps: 1 },
    abs: { abs: 1 },
    plank: { abs: 1 },
    legpress: { quads: 1, glutes: 0.6, hams: 0.3 },
    legext: { quads: 1 },
    legcurl: { hams: 1 },
    abductor: { glutes: 1 },
    adductor: { adductors: 1 },
  };
  const NO_VOL = new Set(["chinup", "plank"]);
  const PULL = new Set(["rearDelt", "lats", "midBack"]);
  const PUSH = new Set(["chest", "frontDelt"]);

  // muscle_base.webp (viewBox 0 0 800 643)에 정밀 정합된 18개 부위 경로
  const ZONES = {
    frontDelt: [
      "M118,119 Q98,119 84,134 Q76,154 80,174 Q96,162 106,152 Q114,135 118,119 Z",
      "M226,119 Q246,119 260,134 Q268,154 264,174 Q248,162 238,152 Q230,135 226,119 Z",
    ],
    chest: [
      "M169,130 Q144,121 124,126 Q109,140 107,164 Q118,185 142,186 Q165,184 169,170 Z",
      "M175,130 Q200,121 220,126 Q235,140 237,164 Q226,185 202,186 Q179,184 175,170 Z",
    ],
    biceps: [
      "M104,164 Q89,173 77,194 Q70,217 77,232 Q91,222 101,205 Q109,184 104,164 Z",
      "M240,164 Q255,173 267,194 Q274,217 267,232 Q253,222 243,205 Q235,184 240,164 Z",
    ],
    abs: [
      "M144,188 Q172,183 200,188 L197,274 Q184,296 172,302 Q160,296 147,274 Z",
    ],
    quads: [
      "M115,297 Q103,336 103,384 Q108,424 124,440 Q144,438 152,412 Q156,374 144,324 Z",
      "M229,297 Q241,336 241,384 Q236,424 220,440 Q200,438 192,412 Q188,374 200,324 Z",
    ],
    adductors: [
      "M145,320 L166,342 Q164,382 153,412 Q155,368 145,320 Z",
      "M199,320 L178,342 Q180,382 191,412 Q189,368 199,320 Z",
    ],
    midBack: [
      "M628,99 Q604,113 576,121 Q591,158 606,192 L628,224 L650,192 Q665,158 680,121 Q652,113 628,99 Z",
    ],
    rearDelt: [
      "M570,120 Q546,125 534,144 Q531,163 537,173 Q556,163 573,155 Q579,138 570,120 Z",
      "M686,120 Q710,125 722,144 Q725,163 719,173 Q700,163 683,155 Q677,138 686,120 Z",
    ],
    lats: [
      "M566,180 Q566,218 577,258 Q597,253 615,226 Q600,196 566,180 Z",
      "M690,180 Q690,218 679,258 Q659,253 641,226 Q656,196 690,180 Z",
    ],
    triceps: [
      "M555,169 Q538,178 527,204 Q520,227 528,240 Q545,230 555,208 Q563,186 555,169 Z",
      "M701,169 Q718,178 729,204 Q736,227 728,240 Q711,230 701,208 Q693,186 701,169 Z",
    ],
    glutes: [
      "M574,286 Q600,278 626,296 L626,348 Q604,356 580,348 Q568,324 574,286 Z",
      "M682,286 Q656,278 630,296 L630,348 Q652,356 676,348 Q688,324 682,286 Z",
    ],
    hams: [
      "M566,353 Q592,358 618,354 Q614,404 606,445 L577,445 Q564,404 566,353 Z",
      "M690,353 Q664,358 638,354 Q642,404 650,445 L679,445 Q692,404 690,353 Z",
    ],
    shins: [
      "M108,458 Q101,492 108,534 L124,574 L137,572 L139,510 Q138,476 128,458 Z",
      "M236,458 Q243,492 236,534 L220,574 L207,572 L205,510 Q206,476 216,458 Z",
    ],
    calves: [
      "M574,458 Q557,488 564,530 L580,574 L596,574 L604,524 Q608,484 598,458 Z",
      "M682,458 Q699,488 692,530 L676,574 L660,574 L652,524 Q648,484 658,458 Z",
    ],
    forearmFront: [
      "M68,236 Q52,262 42,298 L58,304 Q72,272 86,242 Z",
      "M276,236 Q292,262 302,298 L286,304 Q272,272 258,242 Z",
    ],
    forearmBack: [
      "M519,242 Q502,268 492,302 L509,308 Q524,276 537,248 Z",
      "M737,242 Q754,268 764,302 L747,308 Q732,276 719,248 Z",
    ],
    obliques: [
      "M116,188 Q130,192 143,194 L145,270 Q128,274 119,254 Q116,220 116,188 Z",
      "M228,188 Q214,192 201,194 L199,270 Q216,274 225,254 Q228,220 228,188 Z",
    ],
    lowerBack: [
      "M612,226 L628,222 L644,226 L651,274 Q628,284 605,274 Z",
    ],
  };

  const WHY = {"quads": [["우리 몸에서 가장 큰 '보조 배터리(글리코겐 창고)'", "밥(탄수화물)을 먹으면 포도당이 글리코겐 형태로 간과 근육에 저장됩니다. 간 저장량은 작고 전체 글리코겐의 약 70~80%가 근육(그중 절반 이상이 허벅지·엉덩이 하체)에 저장되므로, 허벅지 근육이 커질수록 몸의 배터리 용량 자체가 커져 오후·퇴근 후에도 쉽게 방전되지 않습니다."], ["식곤증 감소 · 공부/업무 집중력 유지 (혈당 스파이크 방지)", "허벅지 근육이 부족하면 식사 후 포도당을 받아줄 창고가 좁아 혈당이 급격히 치솟았다가 인슐린 때문에 뚝 떨어집니다. 이때 식곤증과 오후 3~4시 멍함이 찾아옵니다. 허벅지 근육이 탄탄하면 식후 포도당을 스펀지처럼 흡수해 혈당을 잔잔하게 잡아 주어, 뇌로 가는 에너지 공급이 일정하게 유지됩니다."], ["일상 체력 여유분 증가 (덜 지치는 몸)", "출퇴근 걷기·계단·서 있기는 하루 종일 하체 힘을 씁니다. 허벅지 최대 힘이 커지면 같은 거리를 걸어도 쓰는 힘의 비율이 줄어 하루 끝에 남는 체력이 확연히 달라집니다."]], "lats": [["척추를 양옆에서 감싸는 '등 지지대'", "광배근은 팔에서 시작해 등 전체와 골반·허리 근막(흉요근막)까지 넓게 붙어 있습니다. 이 근육이 단단하면 오래 앉아 있어도 상체가 앞으로 무너지지 않고 허리 부담이 분산됩니다."], ["깊은 호흡과 빠른 피로 회복", "등 근육이 약해 어깨가 말리면 갈비뼈(흉곽)가 눌려 호흡이 얕아집니다. 광배근을 키우며 상체를 펴 주면 숨쉬기가 깊어지고 하루 피로감이 덜 쌓입니다."]], "midBack": [["거북목·라운드숄더를 막는 '날개뼈 브레이크'", "중부 승모근과 능형근은 양쪽 날개뼈를 척추 쪽으로 모아 고정하는 역할을 합니다. 모니터를 오래 볼 때 앞으로 쏠리려는 머리와 어깨를 뒤에서 버텨 줍니다."], ["퇴근 무렵 목·어깨 결림 해소", "등 가운데가 약하면 목 위쪽(상부 승모근)이 혼자 무게를 버티다 돌처럼 뭉칩니다. 날개뼈 근육이 제 몫을 해 주면 목 뒤 뻐근함과 긴장성 두통이 크게 줄어듭니다."]], "chest": [["가슴 앞판 탄력과 열린 흉곽", "대흉근을 적절한 가동범위로 단련하고 등(당기기)과 균형을 맞추면, 앞판 두께가 살아나면서 웅크렸던 가슴이 펴져 호흡과 자세가 편안해집니다."], ["일상 밀기·지탱 힘 강화", "무거운 문을 밀거나 짐을 가슴 앞으로 지탱하고, 바닥에서 일어날 때 쓰는 핵심 상체 힘의 원천입니다."]], "glutes": [["오래 앉아 생기는 '둔근 약화' 예방 & 허리 보호", "의자에 오래 앉아 있으면 엉덩이 근육이 눌려 힘을 쓰는 법을 잊기 쉽고, 그 일을 허리(요추)가 대신 떠안아 허리가 뻐근해집니다. 둔근이 깨어나면 허리 부담이 절반 이하로 줄어듭니다."], ["골반 수평 유지와 안정된 보행", "걸을 때 한쪽 다리로 서는 순간 골반이 옆으로 흔들리지 않게 잡아 주어, 오래 걷거나 서 있어도 무릎·허리 피로가 훨씬 덜합니다."]], "hams": [["무릎 관절의 '뒤쪽 브레이크'", "허벅지 앞(대퇴사두)만 강하고 뒤(햄스트링)가 약하면 무릎 관절에 앞쪽 전단력이 쏠립니다. 햄스트링이 뒤에서 균형을 잡아 주면 계단 내려갈 때와 레그프레스 시 무릎이 훨씬 안전해집니다."], ["하체 글리코겐 저장량·지구력 확장", "대퇴사두·둔근과 함께 하체 에너지 창고를 이루는 큰 근육이라, 오래 걷기·뛰기에서도 쉽게 지치지 않는 바탕이 됩니다."]], "abs": [["척추를 감싸는 '천연 복대(복압)'", "복근이 단단해지면 배 안쪽 압력(복압)이 안정되어 척추 뼈 사이 디스크에 실리는 하중을 덜어 줍니다. 의자에 오래 앉아 있을 때 허리가 꺾이는 걸 막아 줍니다."], ["상·하체 힘의 연결 다리", "몸통 중심이 흔들리지 않아 체스트프레스·랫풀다운·레그프레스 등 어떤 기구를 써도 원하는 부위에 힘이 정확히 전달됩니다."]], "frontDelt": [["불안정한 어깨 관절을 감싸는 보호막", "어깨는 360도 움직이는 대신 관절이 얕아 다치기 쉽습니다. 삼각근이 탄탄하게 감싸 주면 팔을 들거나 물건을 올릴 때 관절 흔들림이 줄어듭니다."], ["당당한 상체 윤곽과 실생활 편의", "높은 선반에 짐을 올릴 때 가볍게 들 수 있고, 어깨 끝선이 직각으로 정리되어 체형이 훨씬 균형 잡혀 보입니다."]], "rearDelt": [["말린 어깨를 뒤로 돌리는 '역회전 엔진'", "하루 종일 키보드·스마트폰을 쓰면 어깨가 안쪽으로 말립니다(내회전). 후면 삼각근은 팔뼈를 바깥·뒤로 돌려 원래 자리로 되돌려 놓는 핵심 근육입니다."], ["어깨 걸림(충돌) 예방의 열쇠", "어깨 뒤쪽이 강해지면 팔을 들거나 밀 때 어깨뼈 사이 공간이 확보되어, 앞쪽에서 찌릿하거나 걸리는 통증을 예방하는 데 가장 중요합니다."]], "biceps": [["등 운동의 '병목' 해소", "랫풀다운이나 로우를 할 때 이두근이 너무 약하면 등이 자극받기도 전에 팔이 먼저 지쳐 세트가 끝납니다. 이두 기초 체력이 올라가면 등 운동 효율이 크게 좋아집니다."], ["일상 들기 동작의 편안함", "장바구니·노트북 가방·택배 상자를 들 때 팔 앞쪽과 팔꿈치 인대에 걸리는 부담을 줄여 줍니다."]], "triceps": [["팔 둘레의 2/3를 차지하는 핵심 근육", "팔뚝에서 실제로 가장 큰 비중을 차지하는 건 이두가 아니라 뒤쪽 삼두입니다. 팔 라인이 가장 빠르게 탄탄해지는 부위입니다."], ["팔꿈치 안정성과 밀기 운동의 완성", "체스트프레스·숄더프레스 마지막에 팔을 안정적으로 뻗어 주고, 바닥이나 의자를 짚고 일어날 때 팔꿈치 관절을 보호해 줍니다."]], "adductors": [["무릎 안쪽 흔들림 방지", "레그프레스나 계단 오르기에서 무릎이 안쪽으로 말려 들어가는(외반) 현상을 제어해 무릎 안쪽 통증을 예방합니다."], ["고관절과 골반 좌우 균형", "엉덩이 바깥쪽(중둔근)과 서로 줄다리기를 하며 골반을 정중앙에 고정해 주어 걸음걸이가 가볍고 안정됩니다."]], "calves": [["'제2의 심장' 정맥혈 순환 펌프", "중력 때문에 다리 아래로 쏠린 혈액은 심장 힘만으로 올라오기 어렵습니다. 종아리 근육이 수축하며 혈관을 짜 올려 주면 오래 앉아 있거나 서 있을 때 다리 붓기·저림과 저녁 피로가 크게 줄어듭니다."], ["보행 추진력과 발목 보호", "걸을 때 땅을 밀고 나가는 마지막 추진력을 만들어 오래 걸어도 발바닥·무릎 충격이 덜합니다."]], "shins": [["발목 꺾임·발 끌림 방지", "전경골근은 발등을 위로 들어 올리는 근육입니다. 걸을 때 발끝이 바닥에 걸리지 않게 들어 주고, 발목이 바깥으로 접질리는 위험을 줄여 줍니다."], ["빠른 걷기·경사 걷기 정강이 피로 예방", "런닝머신 경사 걷기나 빠른 퇴근길 걷기 시 정강이 앞이 뻐근하게 아픈 증상(신스플린트)을 막아 유산소를 훨씬 편하게 만들어 줍니다."]], "forearmFront": [["등 운동 무게를 결정짓는 '악력'", "등 근육은 40kg을 당길 힘이 있어도 손아귀가 35kg에서 풀리면 더 못 올립니다. 전완 굴근을 키우면 등·하체 운동에서 내 진짜 근력을 끝까지 쓸 수 있습니다."], ["키보드·마우스 손목 피로 완화", "손목과 손가락을 굽히는 지구력이 올라가 장시간 타이핑이나 업무 후 손목 시큰거림이 덜해집니다."]], "forearmBack": [["팔꿈치 바깥쪽 통증(테니스엘보) 예방", "손목을 젖히거나 물건을 쥘 때 바깥쪽 힘줄이 버티는 힘을 키워, 팔꿈치 외측 시큰거림과 과사용 부상을 예방해 줍니다."], ["손목 안정성과 탄탄한 팔뚝 라인", "물건을 잡을 때 손목이 꺾이지 않게 고정해 주며, 반팔·셔츠 소매를 걷었을 때 가장 먼저 보이는 팔뚝 바깥 라인을 단단하게 만들어 줍니다."]], "obliques": [["한쪽 짐 들 때 척추 쏠림 방지", "한 손에 가방이나 장바구니를 들었을 때 몸이 옆으로 기울지 않게 반대쪽에서 버텨 주는 근육이라 허리 한쪽 뻐근함을 막아 줍니다."], ["몸통 비틀기에서 허리 디스크 보호", "갑자기 몸을 돌리거나 일어날 때 척추가 과하게 비틀리지 않도록 안전벨트 역할을 해 줍니다."]], "lowerBack": [["앉은 자세를 지탱하는 '척추 중심 기둥'", "척추기립근은 척추 양옆을 따라 길게 뻗어 상체를 세워 줍니다. 지구력이 좋아지면 책상에 오래 앉아 있어도 오후 허리 뻐근함이 확연히 줄어듭니다."], ["복근 운동·물건 줍기 시 허리 당김 예방", "앞쪽(복근)과 뒤쪽(기립근)의 균형이 맞아야 복근 머신이나 일상에서 허리를 숙일 때 갑작스러운 허리 당김 없이 안전하게 움직일 수 있습니다."]]};
  let metric = "kg"; // "kg" | "sets"
  let picked = "quads";
  let whyOpen = false;

  G.muscleScores = (sessions, today, days = 28) => {
    const from = G.addDays(today, -days + 1);
    const score = Object.fromEntries(Object.keys(MUSCLES).map((k) => [k, 0]));
    for (const s of sessions || []) {
      if (s.date < from || s.date > today) continue;
      for (const e of s.exercises || []) {
        const u = USES[e.id];
        if (!u) continue;
        for (const [g, w] of Object.entries(u)) score[g] += e.sets.length * w;
      }
    }
    return score;
  };

  G.muscleVolumes = (sessions, today, days = 28) => {
    const from = G.addDays(today, -days + 1);
    const vol = Object.fromEntries(Object.keys(MUSCLES).map((k) => [k, 0]));
    for (const s of sessions || []) {
      if (s.date < from || s.date > today) continue;
      for (const e of s.exercises || []) {
        if (NO_VOL.has(e.id)) continue;
        const u = USES[e.id];
        if (!u) continue;
        let ev = 0;
        for (const x of e.sets || []) {
          if (typeof x.kg === "number" && typeof x.reps === "number") ev += x.kg * x.reps;
        }
        for (const [g, w] of Object.entries(u)) vol[g] += ev * w;
      }
    }
    return vol;
  };

  function topExerciseFor(S, grp, days = 28) {
    const from = G.addDays(S.today, -days + 1);
    const acc = new Map();
    const bestKg = new Map();
    for (const s of S.sessions || []) {
      if (s.date < from || s.date > S.today) continue;
      for (const e of s.exercises || []) {
        const w = USES[e.id]?.[grp];
        if (!w) continue;
        acc.set(e.id, (acc.get(e.id) || 0) + e.sets.length * w);
        const mx = Math.max(0, ...e.sets.map((x) => (typeof x.kg === "number" ? x.kg : 0)));
        if (mx > (bestKg.get(e.id) || 0)) bestKg.set(e.id, mx);
      }
    }
    if (!acc.size) return "아직 미진행";
    const [topId] = [...acc.entries()].sort((a, b) => b[1] - a[1])[0];
    const name = S.catalog?.find((c) => c.id === topId)?.ko || topId;
    const kg = bestKg.get(topId);
    return kg ? `${name} ${kg}kg` : name;
  }

  function levels(values) {
    const max = Math.max(1, ...Object.values(values));
    return Object.fromEntries(Object.entries(values).map(([k, v]) => {
      if (!v || v <= 0) return [k, 0];
      const r = v / max;
      return [k, r < 0.25 ? 1 : r < 0.55 ? 2 : r < 0.8 ? 3 : 4];
    }));
  }

  function palette() {
    return document.body.dataset.theme === "dark"
      ? ["rgba(0,0,0,0)", "rgba(217,118,74,0.28)", "rgba(224,104,54,0.46)", "rgba(235,92,38,0.66)", "rgba(255,96,38,0.86)"]
      : ["rgba(0,0,0,0)", "rgba(236,164,132,0.42)", "rgba(222,122,78,0.62)", "rgba(202,82,36,0.78)", "rgba(162,48,14,0.92)"];
  }

  G.renderMuscleMap = function (S, root) {
    const sets = G.muscleScores(S.sessions, S.today);
    const vols = G.muscleVolumes(S.sessions, S.today);
    const lvKg = levels(vols);
    const lvSets = levels(sets);

    const isDark = () => document.body.dataset.theme === "dark";
    const getFill = (id) => {
      const lv = metric === "kg" ? lvKg[id] : lvSets[id];
      return palette()[lv] || "rgba(0,0,0,0)";
    };

    const heatSvg = svg("svg", { viewBox: "0 0 800 643", class: "mm-svg heat" });
    const hlSvg = svg("svg", { viewBox: "0 0 800 643", class: "mm-svg hl" });
    const panel = el("div", { class: "mm-panel" });

    const btnKg = el("button", { type: "button", class: metric === "kg" ? "on" : "", onclick: () => setMetric("kg") }, "중량(kg)");
    const btnSets = el("button", { type: "button", class: metric === "sets" ? "on" : "", onclick: () => setMetric("sets") }, "세트 수");

    function updateHeat() {
      heatSvg.querySelectorAll("path").forEach((p) => {
        p.setAttribute("fill", getFill(p.dataset.m));
      });
    }

    function updateHighlight() {
      hlSvg.replaceChildren();
      const stroke = isDark() ? "#ffffff" : "#161b24";
      for (const d of ZONES[picked] || []) {
        hlSvg.append(svg("path", { d, fill: "none", stroke, "stroke-width": "3.2", "stroke-linejoin": "round", opacity: "0.88" }));
      }
    }

    function updatePanel() {
      const m = MUSCLES[picked] || MUSCLES.quads;
      const vKg = Math.round(vols[picked] || 0);
      const vSets = Math.round(sets[picked] || 0);
      const top = topExerciseFor(S, picked);
      const isUntrained = vSets === 0;
      const badge = isUntrained ? "미훈련 · 추가 추천" : metric === "kg" ? `${G.num(vKg)}kg` : `${vSets}세트`;

      panel.replaceChildren(
        el("div", { class: "mm-phead" }, el("b", {}, m.name), el("em", {}, badge)),
        el("div", { class: "mm-stats" },
          el("div", {}, el("span", {}, "4주 누적 중량"), el("b", {}, vKg ? `${G.num(vKg)}kg` : "-")),
          el("div", {}, el("span", {}, "4주 세트 수"), el("b", {}, vSets ? `${vSets}세트` : "0세트")),
          el("div", {}, el("span", {}, "대표 기록"), el("b", { title: top }, top))),
        el("div", { class: "mm-guide" },
          el("div", {},
            el("div", { class: "mm-guide-head" },
              el("h4", {}, "커지면 체감되는 변화"),
              el("button", {
                type: "button",
                class: `mm-why-btn${whyOpen ? " on" : ""}`,
                onclick: () => { whyOpen = !whyOpen; updatePanel(); },
              }, whyOpen ? "원리 닫기 ×" : "원리 ?")),
            el("p", {}, m.change),
            whyOpen && WHY[picked]
              ? el("div", { class: "mm-why-box" }, WHY[picked].map(([title, desc]) =>
                  el("div", {}, el("b", {}, title), el("span", {}, desc))))
              : null),
          el("div", { class: "sec" },
            el("h4", {}, "현재 루틴에서 쓰는 기구"),
            m.machines.length
              ? el("div", { class: "tag-row" }, m.machines.map((x) => el("span", { class: "tag-chip" }, x)))
              : el("p", {}, "아직 현재 A·B 루틴에 포함되지 않았어요.")),
          el("div", { class: "sec next" },
            el("h4", {}, "앞으로 도전할 LifeFit 기구 · 새 운동"),
            el("div", { class: "tag-row" }, m.nextMoves.map((x) => el("span", { class: "tag-chip accent" }, x))))),
        el("button", {
          class: "mm-consult",
          type: "button",
          onclick: () => {
            const q = isUntrained
              ? `${m.name} 부위가 아직 미훈련인데, LifeFit 기구 중에서 부담 없이 시작할 수 있는 운동을 알려 줘.`
              : `${m.name} 부위를 더 키우거나 자극을 잘 느끼려면 현재 루틴에서 어떤 기구·방법을 조절하면 좋을까?`;
            if (G.askCoach) G.askCoach(q, { sendNow: false });
          },
        }, `코치에게 ${m.name.split(" (")[0]} 운동 묻기 ›`),
      );
    }

    function pick(id) {
      if (picked !== id) whyOpen = false;
      picked = id;
      updateHighlight();
      updatePanel();
    }

    function setMetric(next) {
      metric = next;
      btnKg.classList.toggle("on", metric === "kg");
      btnSets.classList.toggle("on", metric === "sets");
      updateHeat();
      updatePanel();
    }

    // 18개 부위 패스 생성 (미훈련 부위 포함 전부 클릭 가능)
    for (const [id, ds] of Object.entries(ZONES)) {
      for (const d of ds) {
        const p = svg("path", {
          d,
          fill: getFill(id),
          "pointer-events": "all",
          "data-m": id,
          style: "cursor:pointer;transition:fill 0.2s ease",
        });
        p.append(svg("title", {}, `${MUSCLES[id].name} · ${Math.round(sets[id] || 0)}세트`));
        p.addEventListener("click", () => pick(id));
        heatSvg.append(p);
      }
    }

    updateHighlight();
    updatePanel();

    // 당기기 : 밀기 균형
    const pull = [...PULL].reduce((a, k) => a + (sets[k] || 0), 0);
    const push = [...PUSH].reduce((a, k) => a + (sets[k] || 0), 0);
    const ratio = push ? pull / push : null;
    const pullPct = pull + push ? Math.round((pull / (pull + push)) * 100) : 50;

    // 범례 색상
    const pal = palette();
    const legendSwatches = el("span", {}, pal.slice(1).map((c) => el("i", { style: `background:${c}` })));

    // 전체 부위 표
    const sorted = Object.keys(MUSCLES).sort((a, b) => (vols[b] || 0) - (vols[a] || 0) || (sets[b] || 0) - (sets[a] || 0));

    root.replaceChildren(
      el("section", { class: "card" },
        el("div", { class: "mm-head" },
          el("div", {},
            el("h2", {}, "근육 지도 (최근 4주)"),
            el("p", { class: "fine", style: "margin-top:2px" }, "안 칠해진 부위(종아리·팔뚝·허리 등)도 눌러 보세요.")),
          el("div", { class: "mm-toggle" }, btnKg, btnSets)),
        el("div", { class: "mm-stage" },
          el("img", { src: "./assets/muscle_base.webp", alt: "앞뒤 인체 근육도" }),
          heatSvg,
          hlSvg),
        el("div", { class: "mm-caps" }, el("span", {}, "앞면 (FRONT)"), el("span", {}, "뒷면 (BACK)")),
        el("div", { class: "mm-legend" }, el("span", {}, "미훈련"), legendSwatches, el("span", {}, "많이 씀")),
        panel),
      el("section", { class: "card" },
        el("div", { class: "card-head" },
          el("h2", {}, "당기기 : 밀기 균형"),
          ratio != null ? el("b", { style: "color:var(--good);font-size:0.86rem" }, `${ratio.toFixed(1)} : 1${ratio >= 1.2 ? " ✓" : ""}`) : null),
        el("div", { class: "bal-bar" },
          el("div", { class: "bal-pull", style: `width:${pullPct}%` }),
          el("div", { class: "bal-push", style: `width:${100 - pullPct}%` })),
        el("div", { class: "bal-caps" },
          el("span", {}, `당기기(등·어깨 뒤) ${Math.round(pull)}세트`),
          el("span", {}, `밀기(가슴·어깨 앞) ${Math.round(push)}세트`)),
        el("p", { class: "fine" }, ratio != null && ratio >= 1.2
          ? "등과 어깨 뒤쪽을 가슴보다 충분히 많이 쓰고 있어요. 말린 어깨를 펴는 자세 목표에 딱 맞는 비율이에요."
          : "밀기 비중이 높아요. 어깨 보호와 곧은 자세를 위해 당기기 운동(로우·페이스풀)을 조금 더 챙겨 보세요."),
        el("details", { class: "mm-bal-det" },
          el("summary", {}, "밀기·당기기란? 한쪽만 커지면 왜 안 될까?"),
          el("div", { class: "body" },
            el("div", {}, el("b", {}, "밀기(Push)"), ": 몸에서 바깥으로 밀어내는 운동 (체스트프레스, 숄더프레스, 삼두) → 가슴·어깨 앞쪽 강화"),
            el("div", {}, el("b", {}, "당기기(Pull)"), ": 몸 쪽으로 끌어당기는 운동 (랫풀다운, 로우, 페이스풀) → 등·어깨 뒤쪽 강화"),
            el("div", {}, el("b", {}, "밀기만 강해지면"), ": 가슴 근육이 어깨를 앞으로 잡아당겨 라운드숄더와 어깨 앞쪽 걸림(충돌)이 심해져요."),
            el("div", {}, el("b", {}, "당기기만 너무 강하면"), ": 앞판 힘이 약해져 가슴·팔 라인이 덜 잡혀요. 자세 교정기에는 ", el("b", {}, "당기기 1.2~1.5 : 밀기 1"), "이 가장 이상적이에요.")))),
      el("section", { class: "card" },
        el("details", { class: "table-view", style: "margin-top:0" },
          el("summary", { style: "margin-top:0;font-weight:750;color:var(--ink)" }, "18개 부위 전체 수치 표로 보기"),
          el("table", {},
            el("tbody", {}, sorted.map((k) => el("tr", {
              style: "cursor:pointer",
              onclick: () => { pick(k); },
            },
              el("td", {}, MUSCLES[k].name),
              el("td", { style: "text-align:right;font-weight:700" }, vols[k] ? `${G.num(vols[k])}kg` : "-"),
              el("td", { style: "text-align:right;color:var(--muted)" }, `${Math.round(sets[k] || 0)}세트`))))))),
    );
  };
})();
