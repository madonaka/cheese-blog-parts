// 앱 버전 배지(talk·gym 공용). 버전 = 그 앱 index.html 의 app.js?v=숫자. 배포할 때 그 숫자만 올리면 배지도 따라 바뀐다.
(function () {
  var s = document.querySelector('script[src*="app.js?v="]');
  var m = s && /[?&]v=([\w.-]+)/.exec(s.getAttribute("src"));
  var brand = document.querySelector(".top .brand");
  if (!m || !brand || document.getElementById("verBadge")) return;
  var st = document.createElement("style");
  st.textContent = ".ver-badge{display:inline-block;margin-left:2px;padding:1px 6px;border-radius:999px;border:1px solid var(--line-soft,var(--line,rgba(0,0,0,.12)));color:var(--muted,#8a8f98);font:600 10.5px/1.5 system-ui,sans-serif;letter-spacing:0;font-variant-numeric:tabular-nums;vertical-align:middle;white-space:nowrap;flex:none}";
  document.head.appendChild(st);
  var b = document.createElement("span");
  b.id = "verBadge";
  b.className = "ver-badge";
  b.textContent = "v" + m[1];
  b.title = "앱 버전 " + m[1];
  brand.appendChild(b);
})();
