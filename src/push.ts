// Push-уведомления на Android: регистрируем телефон у Matrix-сервера (pusher), сервер шлёт на шлюз
// Sygnal (jsmessenger.ru), шлюз — в Firebase, Firebase — на телефон. Формат event_id_only: через шлюз и
// Google идут только ID события и комнаты; текст приложение берёт с вашего Matrix-сервера само.
import type { MatrixClient } from "matrix-js-sdk";
import { isAndroidApp } from "./platform";
import { getPrefs } from "./prefs";
import { lang } from "./i18n";

const APP_ID = "io.github.jedysan.jsmessenger.android";
const CLOUD = (import.meta.env.VITE_JSM_CLOUD_URL || "https://jsmessenger.ru").replace(/\/+$/, "");
const PUSH_URL = `${CLOUD}/_matrix/push/v1/notify`;
const LAST_KEY = (userId: string) => `jsm.pushkey:${userId}`;

interface NativeBridge {
  postMessage(data: string): void;
  addEventListener(type: "message", f: (e: { data: string }) => void): void;
}
const bridge = (): NativeBridge | undefined => (window as unknown as { JsmPushNative?: NativeBridge }).JsmPushNative;

/** Есть ли в этой сборке приём push (Android с настроенным Firebase). */
export const pushSupported = () => isAndroidApp() && !!bridge();

let seq = 0;
const waiting = new Map<string, (v: Record<string, unknown>) => void>();
let listening = false;
function call(op: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const b = bridge();
  if (!b) return Promise.reject(new Error("no push bridge"));
  if (!listening) {
    listening = true;
    b.addEventListener("message", (e) => {
      try {
        const m = JSON.parse(e.data) as Record<string, unknown>;
        waiting.get(String(m.id))?.(m);
        waiting.delete(String(m.id));
      } catch {
        /* не наше */
      }
    });
  }
  const id = String(++seq);
  return new Promise((resolve, reject) => {
    waiting.set(id, resolve);
    b.postMessage(JSON.stringify({ id, op, ...args }));
    setTimeout(() => {
      if (waiting.delete(id)) reject(new Error("push bridge timeout"));
    }, 5000);
  });
}

/** Токен FCM: при первом запуске Firebase выдаёт его не сразу — немного подождём. */
async function fcmToken(): Promise<string | null> {
  for (let i = 0; i < 10; i++) {
    const r: Record<string, unknown> = await call("token").catch(() => ({}));
    const t = String(r.token ?? "");
    if (t) return t;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

/** Включить уведомления при закрытом приложении для аккаунта (или выключить, если так в настройках). */
export async function syncPusher(client: MatrixClient): Promise<"on" | "off" | "unsupported" | "no-token"> {
  if (!pushSupported()) return "unsupported";
  const userId = client.getSafeUserId();
  if (!getPrefs().push) {
    await removePusher(client);
    return "off";
  }
  const token = await fcmToken();
  if (!token) return "no-token";
  // токен сменился — старую регистрацию убираем, чтобы сервер не слал в пустоту
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_KEY(userId));
  } catch {
    /* без памяти — просто перезапишем */
  }
  if (last && last !== token) await client.setPusher({ pushkey: last, app_id: APP_ID, kind: null } as never).catch(() => {});
  await client.setPusher({
    kind: "http",
    app_id: APP_ID,
    pushkey: token,
    app_display_name: "JsMessenger",
    device_display_name: `JsMessenger Android (${client.getDeviceId() ?? ""})`,
    lang,
    data: { url: PUSH_URL, format: "event_id_only", default_payload: { jsm_user: userId } },
    append: true,
  } as never);
  try {
    localStorage.setItem(LAST_KEY(userId), token);
  } catch {
    /* ладно */
  }
  // доступ для фоновой службы: она сама спросит у сервера, от кого сообщение и что в нём
  await call("setAccount", { user: userId, hs: client.getHomeserverUrl(), accessToken: client.getAccessToken() }).catch(() => {});
  return "on";
}

/** Убрать регистрацию (выход из аккаунта или выключили в настройках). */
export async function removePusher(client: MatrixClient): Promise<void> {
  if (!pushSupported()) return;
  const userId = client.getSafeUserId();
  let key: string | null = null;
  try {
    key = localStorage.getItem(LAST_KEY(userId));
    localStorage.removeItem(LAST_KEY(userId));
  } catch {
    /* ничего */
  }
  if (key) await client.setPusher({ pushkey: key, app_id: APP_ID, kind: null } as never).catch(() => {});
  await call("removeAccount", { user: userId }).catch(() => {});
}

/** Открыли приложение нажатием на уведомление — какой чат показать. */
export async function takeOpenRoom(): Promise<{ room: string; user: string } | null> {
  if (!pushSupported()) return null;
  const r = await call("takeOpenRoom").catch(() => null);
  const room = String(r?.room ?? "");
  return room ? { room, user: String(r?.user ?? "") } : null;
}
