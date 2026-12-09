// Плагины на JavaScript. Каждый плагин работает в своём изолированном iframe (sandbox без same-origin):
// у него нет доступа ни к приложению, ни к ключам, ни к токенам, ни к localStorage. Сеть по умолчанию
// закрыта политикой CSP. С приложением плагин общается только сообщениями — через объект `jsm`, и только
// в пределах разрешений, которые пользователь подтвердил при установке.
//
// Файл плагина — обычный .js с заголовком:
//   // ==JsMessengerPlugin==
//   // @name        Привет
//   // @version     1.0
//   // @author      я
//   // @description Команда /hello
//   // @permission  commands, send-messages
//   // ==/JsMessengerPlugin==
//   jsm.addCommand("hello", "Поздороваться", (args, ctx) => ctx.reply("Привет, " + (args || "мир") + "!"));
import { useSyncExternalStore } from "react";
import { MatrixEventEvent, MsgType, RoomEvent, type IRoomTimelineData, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import { tr } from "./i18n";

export type Permission = "commands" | "message-actions" | "read-messages" | "send-messages" | "network";

export const PERMISSIONS: Record<Permission, { name: () => string; risky?: boolean }> = {
  commands: { name: () => tr("Свои команды в поле ввода (/команда)") },
  "message-actions": { name: () => tr("Пункты в меню сообщения — плагин получит текст сообщения, на котором вы их нажали") },
  "send-messages": { name: () => tr("Отправлять сообщения от вашего имени") },
  "read-messages": { name: () => tr("Читать все новые сообщения во всех чатах"), risky: true },
  network: { name: () => tr("Выходить в интернет"), risky: true },
};

export interface Plugin {
  id: string;
  name: string;
  version?: string;
  author?: string;
  description?: string;
  permissions: Permission[];
  code: string;
  enabled: boolean;
  source?: string;
}

const KEY = "jsm.plugins";
const DATA_KEY = (id: string) => `jsm.plugin-data:${id}`;
const MAX_CODE = 500_000;

// ---------- хранение ----------
let plugins: Plugin[] = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
})();
const listeners = new Set<() => void>();
function changed() {
  try {
    localStorage.setItem(KEY, JSON.stringify(plugins));
  } catch {
    /* до перезапуска */
  }
  listeners.forEach((f) => f());
  runtime?.sync();
}
export const listPlugins = () => plugins;
export function usePlugins(): Plugin[] {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => plugins,
  );
}

/** Разобрать файл плагина. */
export function parsePlugin(code: string, source?: string): Plugin {
  if (code.length > MAX_CODE) throw new Error(tr("Плагин слишком большой"));
  const head = /==JsMessengerPlugin==([\s\S]*?)==\/JsMessengerPlugin==/.exec(code);
  if (!head) throw new Error(tr("Это не плагин JsMessenger: нет заголовка ==JsMessengerPlugin=="));
  const meta: Record<string, string> = {};
  for (const line of head[1].split("\n")) {
    const m = /@(\w+)\s+(.+)$/.exec(line.replace(/^\s*\/\/\s?/, "").trim());
    if (m) meta[m[1]] = m[2].trim();
  }
  if (!meta.name) throw new Error(tr("В заголовке плагина нет @name"));
  const known = Object.keys(PERMISSIONS) as Permission[];
  const perms = (meta.permission ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase() as Permission);
  const unknown = perms.filter((p) => !known.includes(p));
  if (unknown.length) throw new Error(tr("Неизвестные разрешения: {0}", unknown.join(", ")));
  return {
    id: "p_" + Math.random().toString(36).slice(2, 10),
    name: meta.name.slice(0, 60),
    version: meta.version?.slice(0, 20),
    author: meta.author?.slice(0, 60),
    description: meta.description?.slice(0, 300),
    permissions: [...new Set(perms)],
    code,
    enabled: true,
    source,
  };
}

export function installPlugin(p: Plugin) {
  // та же программа (по имени) — обновляем, сохраняя её данные
  const old = plugins.find((x) => x.name === p.name);
  plugins = old ? plugins.map((x) => (x === old ? { ...p, id: old.id } : x)) : [...plugins, p];
  changed();
}
export function setPluginEnabled(id: string, on: boolean) {
  plugins = plugins.map((p) => (p.id === id ? { ...p, enabled: on } : p));
  changed();
}
export function removePlugin(id: string) {
  plugins = plugins.filter((p) => p.id !== id);
  try {
    localStorage.removeItem(DATA_KEY(id));
  } catch {
    /* нечего чистить */
  }
  changed();
}

export async function fetchPlugin(url: string): Promise<Plugin> {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error(tr("Неверная ссылка"));
  }
  if (u.protocol !== "https:") throw new Error(tr("Нужна ссылка https://"));
  const res = await fetch(u.toString());
  if (!res.ok) throw new Error(tr("Не удалось скачать плагин: HTTP {0}", res.status));
  return parsePlugin(await res.text(), u.toString());
}

export function pluginTemplate(): string {
  return `// ==JsMessengerPlugin==
// @name        Example
// @version     1.0
// @author      you
// @description /hello command, "Shout" action and a word counter
// @permission  commands, send-messages, message-actions
// ==/JsMessengerPlugin==

// The plugin runs in an isolated sandbox. The only way to talk to the app is the "jsm" object:
//   jsm.addCommand(name, description, handler(args, ctx))   - /name in the message field   [commands]
//   jsm.addMessageAction(label, handler(message, ctx))      - item in the message menu      [message-actions]
//   jsm.onMessage(handler(message))                         - every new message             [read-messages]
//   jsm.sendMessage(roomId, text)                           - send a message                [send-messages]
//   jsm.notify(text)                                        - show a notice
//   jsm.storage.get(key) / jsm.storage.set(key, value)      - plugin's own storage
// ctx: { roomId, reply(text) }; message: { roomId, sender, body, eventId, ts }

jsm.addCommand("hello", "Say hello", (args, ctx) => ctx.reply("Hello, " + (args || "world") + "!"));

jsm.addMessageAction("Shout", (msg, ctx) => ctx.reply(msg.body.toUpperCase()));

jsm.addCommand("count", "How many times /count was used", async () => {
  const n = ((await jsm.storage.get("n")) || 0) + 1;
  await jsm.storage.set("n", n);
  jsm.notify("Used " + n + " times");
});
`;
}

// ---------- что плагины добавили ----------
export interface PluginCommand {
  pluginId: string;
  plugin: string;
  name: string;
  description: string;
}
export interface PluginAction {
  pluginId: string;
  plugin: string;
  id: string;
  label: string;
}
let commands: PluginCommand[] = [];
let actions: PluginAction[] = [];
const regListeners = new Set<() => void>();
const regChanged = () => regListeners.forEach((f) => f());
export const pluginCommands = () => commands;
export const pluginActions = () => actions;
export function usePluginActions(): PluginAction[] {
  return useSyncExternalStore(
    (f) => {
      regListeners.add(f);
      return () => regListeners.delete(f);
    },
    () => actions,
  );
}

// ---------- запуск ----------
interface Running {
  plugin: Plugin;
  frame: HTMLIFrameElement;
  pending: Map<number, (v: unknown) => void>;
  seq: number;
}

function bootstrap(p: Plugin): string {
  const connect = p.permissions.includes("network") ? "https:" : "'none'";
  const code = p.code.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; connect-src ${connect}; img-src data:">
<script>
(() => {
  const pending = new Map(); let seq = 0;
  const cmds = {}, acts = {}, listeners = [];
  const call = (method, args) => new Promise((res, rej) => {
    const id = ++seq; pending.set(id, { res, rej });
    parent.postMessage({ jsm: 1, type: "call", id, method, args }, "*");
  });
  const ctxFor = (roomId) => ({ roomId, reply: (text) => call("sendMessage", { roomId, text: String(text) }) });
  window.addEventListener("message", async (e) => {
    if (e.source !== parent || !e.data || e.data.jsm !== 1) return;
    const m = e.data;
    if (m.type === "result") { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.error ? p.rej(new Error(m.error)) : p.res(m.value); return; }
    let value, error;
    try {
      if (m.type === "command") value = await cmds[m.name](m.args, ctxFor(m.roomId));
      else if (m.type === "action") value = await acts[m.action](m.message, ctxFor(m.message.roomId));
      else if (m.type === "message") for (const f of listeners) await f(m.message);
    } catch (err) { error = String(err && err.message || err); }
    if (m.reply) parent.postMessage({ jsm: 1, type: "done", reply: m.reply, value: typeof value === "string" ? value : undefined, error }, "*");
  });
  let n = 0;
  window.jsm = Object.freeze({
    addCommand(name, description, fn) { name = String(name).replace(/^\\//, ""); cmds[name] = fn; return call("addCommand", { name, description: String(description || "") }); },
    addMessageAction(label, fn) { const id = "a" + (++n); acts[id] = fn; return call("addAction", { id, label: String(label) }); },
    onMessage(fn) { listeners.push(fn); return call("subscribe", {}); },
    sendMessage(roomId, text) { return call("sendMessage", { roomId: String(roomId), text: String(text) }); },
    notify(text) { return call("notify", { text: String(text) }); },
    storage: Object.freeze({ get: (key) => call("storageGet", { key: String(key) }), set: (key, value) => call("storageSet", { key: String(key), value }) }),
  });
})();
</script>
<script>
try {
${code}
} catch (e) { parent.postMessage({ jsm: 1, type: "call", id: 0, method: "error", args: { text: String(e && e.message || e) } }, "*"); }
</script>`;
}

class Runtime {
  private running = new Map<string, Running>();
  private subscribed = new Set<string>();
  private waiting = new Map<string, { resolve: (v: { value?: string; error?: string }) => void }>();
  private client: MatrixClient | null = null;
  private notify: (text: string) => void = () => {};
  private detach: (() => void) | null = null;

  constructor() {
    window.addEventListener("message", this.onMessage);
  }

  setClient(client: MatrixClient | null, notify: (text: string) => void) {
    this.notify = notify;
    if (client === this.client) return;
    this.detach?.();
    this.client = client;
    if (client) this.detach = this.watchMessages(client);
  }

  /** Запустить включённые, остановить выключенные и удалённые. */
  sync() {
    const want = new Map(plugins.filter((p) => p.enabled).map((p) => [p.id, p]));
    for (const [id, r] of this.running)
      if (!want.has(id) || want.get(id)!.code !== r.plugin.code || want.get(id)!.permissions.join() !== r.plugin.permissions.join()) this.stop(id);
    for (const [id, p] of want) if (!this.running.has(id)) this.start(p);
  }

  private start(p: Plugin) {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.style.display = "none";
    frame.srcdoc = bootstrap(p);
    document.body.appendChild(frame);
    this.running.set(p.id, { plugin: p, frame, pending: new Map(), seq: 0 });
  }

  private stop(id: string) {
    this.running.get(id)?.frame.remove();
    this.running.delete(id);
    this.subscribed.delete(id);
    commands = commands.filter((c) => c.pluginId !== id);
    actions = actions.filter((a) => a.pluginId !== id);
    regChanged();
  }

  private byFrame(source: MessageEventSource | null): Running | undefined {
    for (const r of this.running.values()) if (r.frame.contentWindow === source) return r;
    return undefined;
  }

  private onMessage = async (e: MessageEvent) => {
    const r = this.byFrame(e.source);
    const m = e.data;
    if (!r || !m || m.jsm !== 1) return;
    if (m.type === "done") {
      this.waiting.get(m.reply)?.resolve({ value: m.value, error: m.error });
      this.waiting.delete(m.reply);
      return;
    }
    if (m.type !== "call") return;
    const reply = (value?: unknown, error?: string) => r.frame.contentWindow?.postMessage({ jsm: 1, type: "result", id: m.id, value, error }, "*");
    const p = r.plugin;
    const need = (perm: Permission) => {
      if (!p.permissions.includes(perm)) throw new Error(`permission "${perm}" is not granted`);
    };
    try {
      const a = m.args ?? {};
      switch (m.method) {
        case "addCommand":
          need("commands");
          if (!/^[\w-]{1,32}$/.test(a.name)) throw new Error("bad command name");
          commands = [...commands.filter((c) => !(c.pluginId === p.id && c.name === a.name)), { pluginId: p.id, plugin: p.name, name: a.name, description: String(a.description).slice(0, 120) }];
          regChanged();
          return reply(true);
        case "addAction":
          need("message-actions");
          actions = [...actions, { pluginId: p.id, plugin: p.name, id: String(a.id), label: String(a.label).slice(0, 40) }];
          regChanged();
          return reply(true);
        case "subscribe":
          need("read-messages");
          this.subscribed.add(p.id);
          return reply(true);
        case "sendMessage": {
          need("send-messages");
          if (!this.client) throw new Error("no client");
          const room = this.client.getRoom(String(a.roomId));
          if (!room) throw new Error("unknown room");
          const res = await this.client.sendMessage(room.roomId, { msgtype: MsgType.Text, body: String(a.text).slice(0, 20_000) });
          return reply(res.event_id);
        }
        case "notify":
          this.notify(`${p.name}: ${String(a.text).slice(0, 500)}`);
          return reply(true);
        case "storageGet":
          return reply(readData(p.id)[a.key]);
        case "storageSet": {
          const d = readData(p.id);
          d[a.key] = a.value;
          const s = JSON.stringify(d);
          if (s.length > 100_000) throw new Error("storage limit (100 KB)");
          localStorage.setItem(DATA_KEY(p.id), s);
          return reply(true);
        }
        case "error":
          console.warn(`[plugin ${p.name}]`, a.text);
          this.notify(tr("Ошибка в плагине «{0}»: {1}", p.name, String(a.text).slice(0, 200)));
          return;
        default:
          throw new Error("unknown method");
      }
    } catch (err) {
      reply(undefined, err instanceof Error ? err.message : String(err));
    }
  };

  private ask(id: string, msg: Record<string, unknown>, timeout = 30_000): Promise<{ value?: string; error?: string }> {
    const r = this.running.get(id);
    if (!r) return Promise.reject(new Error(tr("Плагин не запущен")));
    const reply = Math.random().toString(36).slice(2);
    return new Promise((resolve, reject) => {
      this.waiting.set(reply, { resolve });
      r.frame.contentWindow?.postMessage({ jsm: 1, ...msg, reply }, "*");
      setTimeout(() => {
        if (this.waiting.delete(reply)) reject(new Error(tr("Плагин не ответил")));
      }, timeout);
    });
  }

  runCommand(cmd: PluginCommand, args: string, roomId: string) {
    return this.ask(cmd.pluginId, { type: "command", name: cmd.name, args, roomId });
  }

  runAction(action: PluginAction, message: PluginMessage) {
    return this.ask(action.pluginId, { type: "action", action: action.id, message });
  }

  private watchMessages(client: MatrixClient): () => void {
    const send = (ev: MatrixEvent) => {
      if (!this.subscribed.size) return;
      const msg = toMessage(ev);
      if (!msg) return;
      for (const id of this.subscribed) void this.ask(id, { type: "message", message: msg }, 10_000).catch(() => {});
    };
    const onTimeline = (ev: MatrixEvent, room: Room | undefined, toStart: boolean | undefined, removed: boolean, data: IRoomTimelineData) => {
      if (toStart || removed || !data?.liveEvent || !room) return;
      if (ev.isBeingDecrypted() || ev.shouldAttemptDecryption()) ev.once(MatrixEventEvent.Decrypted, () => send(ev));
      else send(ev);
    };
    client.on(RoomEvent.Timeline, onTimeline);
    return () => void client.off(RoomEvent.Timeline, onTimeline);
  }
}

export interface PluginMessage {
  roomId: string;
  eventId: string;
  sender: string;
  body: string;
  ts: number;
}
export function toMessage(ev: MatrixEvent): PluginMessage | null {
  if (ev.getType() !== "m.room.message" || ev.isRedacted()) return null;
  const c = ev.getContent();
  if (typeof c.body !== "string") return null;
  return { roomId: ev.getRoomId()!, eventId: ev.getId()!, sender: ev.getSender()!, body: c.body, ts: ev.getTs() };
}

function readData(id: string): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(DATA_KEY(id)) ?? "{}");
  } catch {
    return {};
  }
}

let runtime: Runtime | null = null;
/** Запустить плагины (один раз) и привязать к активному аккаунту. */
export function startPlugins(client: MatrixClient, notify: (text: string) => void) {
  if (!runtime) runtime = new Runtime();
  runtime.setClient(client, notify);
  runtime.sync();
}

/** Если текст — команда плагина (/имя аргументы), выполнить её. true — обработано (не отправлять). */
export async function tryPluginCommand(text: string, roomId: string, notify: (t: string) => void): Promise<boolean> {
  const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m || !runtime) return false;
  const cmd = commands.find((c) => c.name === m[1]);
  if (!cmd) return false;
  try {
    const r = await runtime.runCommand(cmd, (m[2] ?? "").trim(), roomId);
    if (r.error) notify(tr("Плагин «{0}»: {1}", cmd.plugin, r.error));
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e));
  }
  return true;
}

export async function runPluginAction(action: PluginAction, ev: MatrixEvent, notify: (t: string) => void) {
  const msg = toMessage(ev);
  if (!msg || !runtime) return;
  try {
    const r = await runtime.runAction(action, msg);
    if (r.error) notify(tr("Плагин «{0}»: {1}", action.plugin, r.error));
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e));
  }
}
