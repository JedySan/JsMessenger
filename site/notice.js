// Уведомление о данных (cookie и журналы). Cookie сайт не ставит и счётчиков нет; в браузере хранится
// только выбранный язык и то, что вы закрыли это уведомление. Показываем один раз.
(() => {
  const KEY = "jsm.site.notice";
  try {
    if (localStorage.getItem(KEY)) return;
  } catch {
    /* без хранилища — покажем, просто не запомним */
  }
  let lang = "ru";
  try {
    lang = localStorage.getItem("jsm.site.lang") || "";
  } catch {
    /* по языку браузера */
  }
  if (lang !== "ru" && lang !== "en") lang = /^(ru|be|uk|kk)\b/i.test(navigator.language || "") ? "ru" : "en";
  const T =
    lang === "en"
      ? {
          text: "We don't use cookies or trackers. Your browser only stores the chosen language, and the server, like any website, logs IP addresses for security.",
          more: "Privacy policy",
          ok: "Got it",
        }
      : {
          text: "Мы не используем cookie и счётчики. В браузере сохраняется только выбранный язык, а сервер, как любой сайт, записывает IP-адреса в журнал для безопасности.",
          more: "Политика конфиденциальности",
          ok: "Понятно",
        };

  const css = document.createElement("style");
  css.textContent = `
.site-notice { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 50;
  width: min(640px, calc(100vw - 24px)); display: flex; align-items: center; gap: 14px; padding: 12px 14px 12px 16px;
  background: var(--bg, #fff); color: var(--text, #17202b); border: 1px solid var(--line, #e3e6ea); border-radius: 14px;
  box-shadow: 0 10px 30px rgba(0,0,0,.14); font: 14px/1.45 Onest, system-ui, sans-serif; }
.site-notice p { margin: 0; flex: 1; }
.site-notice a { color: var(--accent, #0f766e); white-space: nowrap; }
.site-notice button { flex-shrink: 0; border: 0; border-radius: 10px; padding: 8px 16px; font: inherit; font-weight: 600; cursor: pointer;
  background: var(--accent, #0f766e); color: var(--accent-fg, #fff); }
.site-notice button:hover { background: var(--accent-hover, #0b625b); }
@media (max-width: 520px) { .site-notice { flex-direction: column; align-items: stretch; bottom: 10px; } }`;
  document.head.appendChild(css);

  const box = document.createElement("div");
  box.className = "site-notice";
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", T.more);
  const p = document.createElement("p");
  p.append(T.text + " ");
  const a = document.createElement("a");
  a.href = "/privacy/";
  a.textContent = T.more;
  p.append(a);
  const ok = document.createElement("button");
  ok.type = "button";
  ok.textContent = T.ok;
  ok.addEventListener("click", () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* не запомним */
    }
    box.remove();
  });
  box.append(p, ok);
  document.body.appendChild(box);
})();
