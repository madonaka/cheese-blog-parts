// 문형 빈칸 문제(180, 영어만): 한국어 상황을 보고 빈칸에 들어갈 문형을 고름. 사람이 고른 고정 문제라 모델을 부르지 않음.
// need = 이 묶음을 풀려면 배웠어야 하는 문형(코스 문형 글에서 찾음). open = 배우기 전에도 열어 둠
// pats: f 문형 · ko 뜻 · core 고르는 기준 · less 그 문형을 배운 수업
// qs: s 상황 · k 한국어 문장 · e 빈칸 문장(___) · a 정답 번호 · w 까닭 · o 빈칸에 들어갈 꼴(없으면 pats 의 f) · near 말은 통하지만 덜 맞는 번호(틀린 것으로 세지 않음)
// 문제 번호(순서)가 풀어 본 기록의 이름이 되므로, 문제를 더할 때는 맨 뒤에만 붙일 것
window.EN_BLANKS = [
  { id: "want", open: true, title: "want to · need to · have to", sub: "하고 싶어요 · 필요해요 · 해야 해요",
    axis: "왜 하는지를 물어보세요. 하고 싶은 마음이면 want to, 하는 게 필요해 보이면 need to, 안 하면 안 되는 사정이 있으면 have to예요. need to와 have to는 서로 바꿔 써도 통할 때가 많아요.",
    pats: [
      { f: "want to", ko: "~하고 싶어요", core: "하고 싶은 마음이에요", less: "want to" },
      { f: "need to", ko: "~할 필요가 있어요", core: "내가 보기에 필요해요 (몸, 상태, 상황)", less: "need to" },
      { f: "have to", ko: "~해야 해요", core: "안 하면 안 돼요 (규칙, 예약, 일정)", less: "have to" }],
    qs: [
      { s: "그 남자는 운동을 좋아해요. 오늘도 헬스장에 갈 생각에 신났어요.", k: "그 남자는 오늘 헬스장에 가고 싶어 해요.", e: "He ___ go to the gym today.", o: ["wants to", "needs to", "has to"], a: 0, w: "신나서 가는 것이니 마음을 말하는 want예요. he라서 wants가 돼요." },
      { s: "그 남자는 요즘 살이 많이 쪘어요. 운동이 부족해 보여요.", k: "그 남자는 헬스장에 더 자주 갈 필요가 있어요.", e: "He ___ go to the gym more.", o: ["wants to", "needs to", "has to"], a: 1, near: [2], w: "몸 상태를 보니 필요한 것이라 need예요. he라서 needs가 돼요." },
      { s: "그 남자는 오늘 헬스장에 PT를 예약했어요. 안 가면 돈을 날려요.", k: "그 남자는 오늘 헬스장에 가야 해요.", e: "He ___ go to the gym today.", o: ["wants to", "needs to", "has to"], a: 2, near: [1], w: "예약 때문에 안 가면 안 되니 have예요. he라서 has가 돼요." },
      { s: "친구가 제주도 사진을 보여 줬어요. 바다가 너무 예뻐서 부러워요.", k: "나는 제주도에 가고 싶어요.", e: "I ___ go to Jeju.", a: 0, w: "부러워서 생긴 마음이니 want to예요." },
      { s: "회사 출근 시간은 9시예요. 늦으면 혼나요.", k: "나는 9시까지 출근해야 해요.", e: "I ___ be at work by nine.", a: 2, near: [1], w: "회사가 정한 시간이니 have to예요." },
      { s: "휴대폰 배터리가 3% 남았어요.", k: "나는 휴대폰을 충전할 필요가 있어요.", e: "I ___ charge my phone.", a: 1, near: [2], w: "누가 시킨 것이 아니라 상태를 보니 필요한 것이라 need to예요." },
      { s: "메뉴판에서 아주 맛있어 보이는 피자를 봤어요.", k: "나는 이 피자를 먹어 보고 싶어요.", e: "I ___ try this pizza.", a: 0, w: "맛있어 보여서 생긴 마음이니 want to예요." },
      { s: "그 여자는 내일 학교 시험이 있어요. 날짜는 못 바꿔요.", k: "그 여자는 내일 시험을 봐야 해요.", e: "She ___ take a test tomorrow.", o: ["wants to", "needs to", "has to"], a: 2, near: [1], w: "학교가 정한 일정이니 have예요. she라서 has가 돼요." },
      { s: "그 여자는 하루 종일 물을 한 잔도 안 마셨어요.", k: "그 여자는 물을 좀 마실 필요가 있어요.", e: "She ___ drink some water.", o: ["wants to", "needs to", "has to"], a: 1, near: [2], w: "몸에 필요한 것이라 need예요. she라서 needs가 돼요." },
      { s: "우리는 새로 나온 영화가 정말 궁금해요. 주말이 기다려져요.", k: "우리는 새 영화를 보고 싶어요.", e: "We ___ see the new movie.", a: 0, w: "궁금해서 기다리는 마음이니 want to예요." },
      { s: "비행기 안이에요. 모두 안전벨트를 매라는 방송이 나와요.", k: "우리는 안전벨트를 매야 해요.", e: "We ___ wear our seat belts.", a: 2, near: [1], w: "비행기 안의 규칙이니 have to예요." },
      { s: "방이 너무 어질러져서 물건을 찾을 수가 없어요.", k: "나는 방을 청소할 필요가 있어요.", e: "I ___ clean my room.", a: 1, near: [2], w: "방 상태를 보니 필요한 것이라 need to예요." }] },

  { id: "like", need: ["want to"], title: "I want to · I'd like to", sub: "편하게 · 공손하게",
    axis: "뜻은 둘 다 「~하고 싶어요」예요. 듣는 사람을 보세요. 친구나 가족이면 I want to, 직원이나 손님, 처음 보는 사람이면 I'd like to예요.",
    pats: [
      { f: "I want to", ko: "편하게 말할 때", core: "친구, 가족에게 써요", less: "want to" },
      { f: "I'd like to", ko: "공손하게 말할 때", core: "호텔, 식당, 회사에서 써요", less: "like to" }],
    qs: [
      { s: "호텔에 도착했어요. 직원에게 체크인하겠다고 말해요.", k: "체크인하고 싶습니다.", e: "___ check in, please.", a: 1, near: [0], w: "호텔 직원에게 하는 말이라 공손한 I'd like to가 어울려요." },
      { s: "친한 친구가 주말에 뭐 할지 물어요. 나는 잠이 부족해요.", k: "하루 종일 자고 싶어.", e: "___ sleep all day.", a: 0, near: [1], w: "친한 친구에게 하는 말이라 편한 I want to가 어울려요." },
      { s: "식당에 전화해서 자리를 예약해요.", k: "예약하고 싶습니다.", e: "___ make a reservation.", a: 1, near: [0], w: "식당 직원에게 하는 말이라 공손한 I'd like to가 어울려요." },
      { s: "동생과 저녁 메뉴를 정하고 있어요.", k: "오늘 밤에 피자 먹고 싶어.", e: "___ eat pizza tonight.", a: 0, near: [1], w: "가족에게 하는 말이라 편한 I want to가 어울려요." },
      { s: "회사에서 처음 만난 손님에게 질문을 하나 해요.", k: "질문을 하나 드리고 싶습니다.", e: "___ ask you a question.", a: 1, near: [0], w: "처음 만난 손님이라 공손한 I'd like to가 어울려요." },
      { s: "가족과 걷다가 다리가 아파졌어요.", k: "잠깐 쉬고 싶어.", e: "___ rest for a minute.", a: 0, near: [1], w: "가족에게 하는 말이라 편한 I want to가 어울려요." }] },

  { id: "neg", need: ["It's not", "I don't"], title: "I'm not · I don't · It's not", sub: "아니에요 · 안 해요",
    axis: "빈칸 뒤를 보세요. tired, ready처럼 나의 상태가 오면 I'm not, drink, know처럼 행동을 나타내는 말이 오면 I don't예요. 내가 아니라 물건이나 거리 이야기면 It's not이에요.",
    pats: [
      { f: "I'm not", ko: "나는 ~하지 않아요 (상태)", core: "뒤에 나의 상태가 와요", less: "It's not" },
      { f: "I don't", ko: "나는 ~ 안 해요 (행동)", core: "뒤에 행동이 와요", less: "I don't" },
      { f: "It's not", ko: "그것은 ~하지 않아요", core: "물건, 거리, 값 이야기예요", less: "It's not" }],
    qs: [
      { s: "친구가 피곤하냐고 물어요. 나는 멀쩡해요.", k: "나는 안 피곤해요.", e: "___ tired.", a: 0, w: "tired는 나의 상태라 I'm not이에요." },
      { s: "동료가 커피를 권해요. 나는 커피를 안 마셔요.", k: "나는 커피를 안 마셔요.", e: "___ drink coffee.", a: 1, w: "drink는 행동이라 I don't예요." },
      { s: "누가 길을 물어요. 나도 처음 온 동네예요.", k: "나는 몰라요.", e: "___ know.", a: 1, w: "know(알다) 앞에는 I don't가 와요." },
      { s: "친구가 식당이 머냐고 물어요. 걸어서 5분이에요.", k: "안 멀어요.", e: "___ far.", a: 2, w: "식당까지의 거리 이야기라 It's not이에요." },
      { s: "친구가 지금 나가재요. 나는 아직 옷도 못 입었어요.", k: "나는 준비가 안 됐어요.", e: "___ ready.", a: 0, w: "ready는 나의 상태라 I'm not이에요." },
      { s: "가게에서 현금만 받는대요. 내 지갑에는 카드뿐이에요.", k: "나는 현금이 없어요.", e: "___ have cash.", a: 1, w: "have(가지고 있다) 앞에는 I don't가 와요." },
      { s: "가방 값을 보니 만 원이에요.", k: "안 비싸요.", e: "___ expensive.", a: 2, w: "가방 값 이야기라 It's not이에요." },
      { s: "친구가 밥을 먹재요. 나는 방금 먹고 왔어요.", k: "나는 배가 안 고파요.", e: "___ hungry.", a: 0, w: "hungry는 나의 상태라 I'm not이에요." },
      { s: "프린터 단추를 눌러도 아무 반응이 없어요.", k: "작동을 안 해요.", e: "___ working.", a: 2, w: "프린터 이야기라 It's not이에요." },
      { s: "외국인이 빠르게 말해요. 무슨 말인지 하나도 모르겠어요.", k: "나는 이해가 안 돼요.", e: "___ understand.", a: 1, w: "understand(이해하다) 앞에는 I don't가 와요." }] },

  { id: "ask", need: ["Are you", "Do you", "Does"], title: "Are you · Do you · Is it · Does she", sub: "질문 시작하기",
    axis: "먼저 누구 이야기인지 보세요. 상대방이면 Are you나 Do you, 날씨나 거리면 Is it, 그 여자면 Does she예요. Are you 뒤에는 상태, Do you 뒤에는 행동이 와요.",
    pats: [
      { f: "Are you", ko: "당신은 ~한가요?", core: "상대방의 상태를 물어요", less: "Are you" },
      { f: "Do you", ko: "당신은 ~하나요?", core: "상대방의 행동, 가진 것을 물어요", less: "Do you" },
      { f: "Is it", ko: "~한가요?", core: "날씨, 거리, 물건을 물어요", less: "Is it" },
      { f: "Does she", ko: "그 여자는 ~하나요?", core: "그 여자의 행동을 물어요", less: "Does" }],
    qs: [
      { s: "친구 얼굴이 안 좋아 보여요. 친구에게 물어보세요.", k: "너 괜찮아?", e: "___ okay?", a: 0, w: "친구의 상태를 물으니 Are you예요." },
      { s: "친구에게 고양이를 좋아하는지 물어보세요.", k: "너는 고양이를 좋아해?", e: "___ like cats?", a: 1, w: "like(좋아하다) 앞이고 상대방에게 물으니 Do you예요." },
      { s: "나가기 전에 바깥 날씨가 추운지 물어보세요.", k: "밖이 추워요?", e: "___ cold outside?", a: 2, w: "날씨를 물을 때는 Is it이에요." },
      { s: "카페에서 본 그 여자가 이곳 직원인지 궁금해요.", k: "그 여자는 여기서 일해요?", e: "___ work here?", a: 3, w: "그 여자의 행동(work)을 물으니 Does she예요." },
      { s: "옷이 작아요. 직원에게 더 큰 사이즈가 있는지 물어보세요.", k: "더 큰 사이즈 있어요?", e: "___ have a bigger size?", a: 1, w: "have(가지고 있다) 앞이고 직원에게 직접 물으니 Do you예요." },
      { s: "이제 나갈 시간이에요. 친구가 준비됐는지 친구에게 물어보세요.", k: "너 준비됐어?", e: "___ ready?", a: 0, w: "친구의 상태를 물으니 Are you예요." },
      { s: "역까지 걸어가려고 해요. 거리가 먼지 물어보세요.", k: "여기서 멀어요?", e: "___ far from here?", a: 2, w: "거리를 물을 때는 Is it이에요." },
      { s: "그 여자에게 커피를 사 주려고 해요. 커피를 마시는 사람인지 그 여자의 친구에게 물어보세요.", k: "그 여자는 커피를 마셔요?", e: "___ drink coffee?", a: 3, w: "앞에 있는 친구가 아니라 그 여자 이야기라 Does she예요." }] },

  { id: "can", need: ["Can I", "I can't", "Can you"], title: "Can I · Can you · I can · I can't", sub: "해도 돼요? · 해 줄래요? · 할 수 있어요",
    axis: "그 일을 누가 하는지 보세요. 내가 해도 되는지 물으면 Can I, 상대방에게 해 달라고 부탁하면 Can you예요. 묻는 말이 아니면 I can이나 I can't예요.",
    pats: [
      { f: "Can I", ko: "내가 ~해도 돼요?", core: "내가 해요. 허락, 주문", less: "Can I" },
      { f: "Can you", ko: "~해 줄래요?", core: "상대방이 해 줘요. 부탁", less: "Can you" },
      { f: "I can", ko: "나는 ~할 수 있어요", core: "내가 할 수 있어요", less: "I can" },
      { f: "I can't", ko: "나는 ~할 수 없어요", core: "내가 할 수 없어요", less: "I can't" }],
    qs: [
      { s: "카페에서 아이스커피를 주문해요.", k: "아이스커피 한 잔 주시겠어요?", e: "___ get an iced coffee?", a: 0, w: "커피를 받는 사람은 나라서 Can I get이에요." },
      { s: "상대방이 너무 빨리 말했어요. 다시 말해 달라고 부탁해요.", k: "다시 말해 줄래요?", e: "___ say that again?", a: 1, w: "다시 말하는 사람은 상대방이라 Can you예요." },
      { s: "빈자리가 있어요. 앉아도 되는지 물어봐요.", k: "여기 앉아도 돼요?", e: "___ sit here?", a: 0, w: "앉는 사람은 나라서 Can I예요." },
      { s: "짐이 너무 무거워요. 친구에게 도움을 부탁해요.", k: "나 좀 도와줄래?", e: "___ help me?", a: 1, w: "돕는 사람은 친구라서 Can you예요." },
      { s: "전화 소리가 너무 작아요. 하나도 안 들려요.", k: "당신 말이 안 들려요.", e: "___ hear you.", a: 3, w: "안 들린다고 알리는 말이라 I can't예요." },
      { s: "친구가 운전할 사람을 찾아요. 나는 면허가 있고 운전도 잘해요.", k: "나는 운전할 수 있어요.", e: "___ drive.", a: 2, w: "할 수 있다고 알리는 말이라 I can이에요." },
      { s: "오늘 저녁 모임에 초대받았는데 늦게까지 일이 있어요.", k: "나는 오늘 밤에 못 가요.", e: "___ come tonight.", a: 3, w: "못 간다고 알리는 말이라 I can't예요." },
      { s: "식당에서 화장실을 써도 되는지 물어봐요.", k: "화장실을 써도 돼요?", e: "___ use the restroom?", a: 0, w: "화장실을 쓰는 사람은 나라서 Can I예요." },
      { s: "양손에 짐이 있어요. 친구에게 문을 열어 달라고 해요.", k: "문 좀 열어 줄래?", e: "___ open the door?", a: 1, w: "문을 여는 사람은 친구라서 Can you예요." },
      { s: "친구가 일요일에 시간이 되냐고 물어요. 그날은 아무 일도 없어요.", k: "나는 일요일에 너를 만날 수 있어.", e: "___ meet you on Sunday.", a: 2, w: "만날 수 있다고 알리는 말이라 I can이에요." }] },

  { id: "there", need: ["There's", "It's"], title: "There's · There are · It's · I have", sub: "~가 있어요 · ~해요",
    axis: "어딘가에 무엇이 있으면 하나는 There's, 둘 이상은 There are예요. 날씨, 거리, 상태를 말하면 It's, 나에게 있는 것이면 I have예요.",
    pats: [
      { f: "There's", ko: "~가 하나 있어요", core: "어딘가에 하나가 있어요", less: "There's" },
      { f: "There are", ko: "~가 여러 개 있어요", core: "어딘가에 둘 이상 있어요", less: "There's" },
      { f: "It's", ko: "~해요", core: "날씨, 거리, 상태를 말해요", less: "It's" },
      { f: "I have", ko: "나는 ~가 있어요", core: "나에게 있어요", less: "have" }],
    qs: [
      { s: "길 건너에 카페가 하나 보여요.", k: "길 건너에 카페가 있어요.", e: "___ a cafe across the street.", a: 0, w: "길 건너에 하나가 있으니 There's예요." },
      { s: "이 동네에는 식당이 아주 많아요.", k: "여기에는 식당이 많이 있어요.", e: "___ many restaurants here.", a: 1, w: "식당이 여럿이라 There are예요." },
      { s: "창문을 열었더니 찬 바람이 들어와요.", k: "밖이 추워요.", e: "___ cold outside.", a: 2, w: "날씨를 말할 때는 It's예요." },
      { s: "친구가 내 가족을 물어요. 여동생이 한 명 있어요.", k: "나는 여동생이 있어요.", e: "___ a younger sister.", a: 3, w: "나의 가족이니 I have예요." },
      { s: "호텔 방에 들어가 보니 침대가 두 개예요.", k: "방에 침대가 두 개 있어요.", e: "___ two beds in the room.", a: 1, w: "침대가 둘이라 There are예요." },
      { s: "호텔 샤워기에서 물이 안 나와요. 직원에게 알려요.", k: "샤워기에 문제가 있어요.", e: "___ a problem with the shower.", a: 0, near: [3], w: "샤워기에 문제가 하나 있으니 There's예요." },
      { s: "친구가 역이 머냐고 물어요. 걸어서 2분이에요.", k: "아주 가까워요.", e: "___ very close.", a: 2, w: "거리를 말할 때는 It's예요." },
      { s: "친구가 내일 만나재요. 그런데 내 일정표에 회의가 있어요.", k: "나는 내일 회의가 있어요.", e: "___ a meeting tomorrow.", a: 3, near: [0], w: "나의 일정이니 I have예요." }] },

  { id: "wh", need: ["What ~", "Where", "Who", "How ~"], title: "What · Where · When · Who · How", sub: "무엇 · 어디 · 언제 · 누구 · 어떻게",
    axis: "모르는 것이 무엇인지 먼저 찾으세요. 물건이나 일이면 What, 장소면 Where, 때면 When, 사람이면 Who, 방법이나 느낌이면 How예요.",
    pats: [
      { f: "What", ko: "무엇", core: "물건, 일을 몰라요", less: "What ~" },
      { f: "Where", ko: "어디", core: "장소를 몰라요", less: "Where" },
      { f: "When", ko: "언제", core: "날짜, 시간을 몰라요", less: "When" },
      { f: "Who", ko: "누구", core: "사람을 몰라요", less: "Who" },
      { f: "How", ko: "어떻게, 어떤지", core: "방법, 느낌을 몰라요", less: "How ~" }],
    qs: [
      { s: "급하게 화장실을 찾고 있어요.", k: "화장실이 어디예요?", e: "___ is the restroom?", a: 1, w: "장소를 모르니 Where예요." },
      { s: "회의가 있다는데 몇 시인지 못 들었어요.", k: "회의가 언제예요?", e: "___ is the meeting?", a: 2, w: "시간을 모르니 When이에요." },
      { s: "사무실에 처음 보는 남자가 앉아 있어요. 동료에게 물어요.", k: "그 남자는 누구예요?", e: "___ is he?", a: 3, w: "사람을 모르니 Who예요." },
      { s: "역까지 걸어갈지 버스를 탈지, 가는 방법을 몰라요.", k: "역에 어떻게 가요?", e: "___ do I get to the station?", a: 4, w: "방법을 모르니 How예요." },
      { s: "친구가 처음 보는 물건을 들고 있어요.", k: "그게 뭐예요?", e: "___ is that?", a: 0, w: "물건을 모르니 What이에요." },
      { s: "새로 만난 사람의 직업이 궁금해요.", k: "무슨 일을 하세요?", e: "___ do you do?", a: 0, w: "하는 일을 모르니 What이에요." },
      { s: "친구 집이 어느 동네인지 몰라요.", k: "너는 어디 살아?", e: "___ do you live?", a: 1, w: "장소를 모르니 Where예요." },
      { s: "친구가 여행에서 돌아왔어요. 재미있었는지 궁금해요.", k: "여행 어땠어?", e: "___ was your trip?", a: 4, w: "느낌을 물으니 How예요." },
      { s: "친구에게 선물을 주려는데 생일 날짜를 몰라요.", k: "네 생일이 언제야?", e: "___ is your birthday?", a: 2, w: "날짜를 모르니 When이에요." },
      { s: "문을 두드리는 소리가 나요. 밖에 있는 사람이 궁금해요.", k: "문 앞에 누구예요?", e: "___ is at the door?", a: 3, w: "사람을 모르니 Who예요." }] },

  { id: "much", need: ["How much"], title: "How much · How many", sub: "얼마 · 몇 개",
    axis: "하나, 둘 하고 셀 수 있는지 보세요. 사람, 달걀처럼 셀 수 있으면 How many예요. 값, 물, 시간처럼 셀 수 없으면 How much예요.",
    pats: [
      { f: "How much", ko: "얼마, 얼마나", core: "값, 또는 셀 수 없는 것", less: "How much" },
      { f: "How many", ko: "몇 개, 몇 명", core: "하나, 둘 셀 수 있는 것", less: "How many" }],
    qs: [
      { s: "가게에서 티셔츠를 들고 값을 물어봐요.", k: "이거 얼마예요?", e: "___ is this?", a: 0, w: "값을 물을 때는 How much예요." },
      { s: "식당에 손님이 들어왔어요. 직원이 인원을 물어요.", k: "몇 분이세요?", e: "___ people?", a: 1, w: "사람은 셀 수 있으니 How many예요." },
      { s: "장을 보러 왔어요. 달걀 개수를 전화로 물어봐요.", k: "달걀이 몇 개 필요해?", e: "___ eggs do you need?", a: 1, w: "달걀은 셀 수 있으니 How many예요." },
      { s: "의사가 하루에 마시는 물의 양을 물어요.", k: "물을 얼마나 마시세요?", e: "___ water do you drink?", a: 0, w: "물은 하나, 둘 셀 수 없으니 How much예요." },
      { s: "영화가 곧 시작해요. 남은 시간을 물어봐요.", k: "우리 시간이 얼마나 있어?", e: "___ time do we have?", a: 0, w: "이 문장의 time(시간)은 셀 수 없는 것으로 봐서 How much예요." },
      { s: "친구가 커피를 정말 많이 마셔요. 하루에 몇 잔인지 궁금해요.", k: "하루에 커피를 몇 잔 마셔?", e: "___ cups of coffee do you drink a day?", a: 1, w: "커피는 못 세지만 잔(cups)은 셀 수 있으니 How many예요." },
      { s: "박물관 입구에서 표 값을 물어봐요.", k: "표가 얼마예요?", e: "___ is a ticket?", a: 0, w: "값을 물을 때는 How much예요." },
      { s: "친구에게 남자 형제가 몇 명인지 물어봐요.", k: "너는 남자 형제가 몇 명이야?", e: "___ brothers do you have?", a: 1, w: "사람은 셀 수 있으니 How many예요." }] },

  { id: "verb", need: ["만능동사 take", "만능동사 get", "만능동사 have", "만능동사 make"], title: "take · get · have · make", sub: "짝이 정해진 말",
    axis: "이 네 낱말은 뒤에 오는 말과 짝이 정해져 있어요. 낱말 하나씩이 아니라 take a shower처럼 한 덩어리로 기억하는 것이 쉬워요.",
    pats: [
      { f: "take", ko: "take a shower, take the subway", core: "샤워, 휴식, 교통수단", less: "만능동사 take" },
      { f: "get", ko: "get home, get ready", core: "도착, 준비, 상태가 바뀜", less: "만능동사 get" },
      { f: "have", ko: "have lunch, have a meeting", core: "식사, 회의", less: "만능동사 have" },
      { f: "make", ko: "make a reservation, make sure", core: "예약, 확인, 이해", less: "만능동사 make" }],
    qs: [
      { s: "나는 아침마다 샤워를 해요.", k: "나는 매일 아침 샤워해요.", e: "I ___ a shower every morning.", a: 0, near: [2], w: "샤워하다는 take a shower예요. 영국에서는 have a shower라고도 해요." },
      { s: "퇴근하면 7시에 집에 도착해요.", k: "나는 7시에 집에 도착해요.", e: "I ___ home at seven.", a: 1, w: "집에 도착하다는 get home이에요." },
      { s: "오늘 오후에 우리 팀 회의가 있어요.", k: "우리는 오늘 오후에 회의가 있어요.", e: "We ___ a meeting this afternoon.", a: 2, w: "회의가 있다는 have a meeting이에요." },
      { s: "식당 자리를 미리 잡으려고 전화해요.", k: "예약하고 싶어요.", e: "I want to ___ a reservation.", a: 3, w: "예약하다는 make a reservation이에요." },
      { s: "두 시간 내내 일했어요. 잠깐 쉬자고 해요.", k: "잠깐 쉬어요.", e: "Let's ___ a break.", a: 0, near: [2], w: "잠깐 쉬다는 take a break예요. 영국에서는 have a break라고도 해요." },
      { s: "나는 지하철로 출근해요.", k: "나는 지하철을 타고 출근해요.", e: "I ___ the subway to work.", a: 0, w: "지하철을 타다는 take the subway예요." },
      { s: "10분 뒤에 나가야 하는데 아직 잠옷 차림이에요.", k: "나는 준비를 해야 해요.", e: "I need to ___ ready.", a: 1, w: "준비하다는 get ready예요." },
      { s: "집을 나서는 가족에게 문이 잠겼는지 꼭 확인해 달라고 해요.", k: "문이 잠겼는지 꼭 확인해 주세요.", e: "Please ___ sure the door is locked.", a: 3, w: "꼭 확인하다는 make sure예요." },
      { s: "친구에게 점심을 같이 먹자고 해요.", k: "같이 점심 먹자.", e: "Let's ___ lunch together.", a: 2, near: [1], w: "점심을 먹다는 have lunch예요. get lunch도 자주 써요." },
      { s: "설명을 들으니 이해가 돼요.", k: "이해가 돼요.", e: "That ___ sense.", o: ["takes", "gets", "has", "makes"], a: 3, w: "말이 된다, 이해된다는 make sense예요. that이라 makes가 돼요." }] },
];
