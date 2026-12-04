// 홈 화면 설치용 서비스 워커. 삼성 인터넷 등은 이것이 있어야 「앱으로 설치」를 내줌.
// 일부러 아무것도 저장하지 않음(캐시 없음): 요청은 그대로 네트워크로 가므로 화면을 고쳐 올리면 전과 똑같이 바로 바뀜.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
// 페이지를 여는 요청만 받아서 그대로 네트워크로 보냄. 인터넷이 없을 때만 안내 한 줄을 대신 보여 줌(설치 조건: 오프라인에서도 응답)
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;padding:40px 24px;text-align:center">인터넷에 연결한 뒤 다시 열어 주세요.</body>',
    { headers: { "content-type": "text/html; charset=utf-8" } })));
});
