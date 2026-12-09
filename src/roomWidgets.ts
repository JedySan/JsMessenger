// Виджеты Matrix (как в Element): веб-приложения, прикреплённые к комнате — Jitsi, доски, таблицы, боты.
// Хранятся в состоянии комнаты (im.vector.modular.widgets). Открываем в изолированном iframe и
// отвечаем на рукопожатие Widget API, но доступа к сообщениям и аккаунту виджету не даём.
import type { MatrixClient, Room } from "matrix-js-sdk";
import { ClientWidgetApi, Widget, WidgetDriver, type Capability, type IWidget } from "matrix-widget-api";
import { lang, tr } from "./i18n";

export const WIDGET_TYPE = "im.vector.modular.widgets";

export interface RoomWidget {
  id: string;
  name: string;
  url: string;
  type: string;
  creator: string;
  data?: Record<string, unknown>;
}

export function roomWidgets(room: Room): RoomWidget[] {
  return room.currentState
    .getStateEvents(WIDGET_TYPE)
    .map((e) => ({ ev: e, c: e.getContent() as Partial<IWidget> & { name?: string } }))
    .filter(({ c }) => typeof c.url === "string" && /^https:\/\//i.test(c.url as string))
    .map(({ ev, c }) => ({
      id: ev.getStateKey()!,
      name: String(c.name || hostOf(c.url as string)),
      url: c.url as string,
      type: String(c.type || "m.custom"),
      creator: ev.getSender() ?? "",
      data: c.data as Record<string, unknown> | undefined,
    }));
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export const canEditWidgets = (client: MatrixClient, room: Room) =>
  room.currentState.maySendStateEvent(WIDGET_TYPE, client.getSafeUserId());

export async function addWidget(client: MatrixClient, room: Room, name: string, url: string) {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error(tr("Неверная ссылка"));
  }
  if (u.protocol !== "https:") throw new Error(tr("Нужна ссылка https://"));
  const id = "jsm_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await client.sendStateEvent(
    room.roomId,
    WIDGET_TYPE as never,
    { type: "m.custom", url: u.toString(), name: name.trim() || u.host, data: {}, creatorUserId: client.getSafeUserId(), id } as never,
    id,
  );
}

export async function removeWidget(client: MatrixClient, room: Room, id: string) {
  await client.sendStateEvent(room.roomId, WIDGET_TYPE as never, {} as never, id);
}

// ---------- разрешение открыть ----------
const OK_KEY = "jsm.widgetsAllowed";
export function isWidgetAllowed(roomId: string, w: RoomWidget): boolean {
  try {
    return (JSON.parse(localStorage.getItem(OK_KEY) ?? "[]") as string[]).includes(`${roomId}|${w.id}|${w.url}`);
  } catch {
    return false;
  }
}
export function allowWidget(roomId: string, w: RoomWidget) {
  try {
    const list = JSON.parse(localStorage.getItem(OK_KEY) ?? "[]") as string[];
    list.push(`${roomId}|${w.id}|${w.url}`);
    localStorage.setItem(OK_KEY, JSON.stringify(list.slice(-500)));
  } catch {
    /* спросим ещё раз */
  }
}

// ---------- запуск в iframe ----------
/** Драйвер без прав: виджет работает как обычный сайт, к Matrix доступа не получает. */
class NoAccessDriver extends WidgetDriver {
  async validateCapabilities(): Promise<Set<Capability>> {
    return new Set();
  }
}

export function widgetUrl(client: MatrixClient, room: Room, w: RoomWidget): string {
  const def = new Widget({ id: w.id, creatorUserId: w.creator, type: w.type, url: w.url, name: w.name, data: w.data } as IWidget);
  const dark = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
  return def.getCompleteUrl({
    widgetRoomId: room.roomId,
    currentUserId: client.getSafeUserId(),
    userDisplayName: room.getMember(client.getSafeUserId())?.name,
    clientId: "io.github.jedysan.jsmessenger",
    clientTheme: dark ? "dark" : "light",
    clientLanguage: lang,
  });
}

/** Подключить Widget API к iframe; вернуть функцию остановки. */
export function attachWidgetApi(iframe: HTMLIFrameElement, w: RoomWidget): () => void {
  const def = new Widget({ id: w.id, creatorUserId: w.creator, type: w.type, url: w.url, name: w.name, data: w.data } as IWidget);
  const api = new ClientWidgetApi(def, iframe, new NoAccessDriver());
  return () => {
    api.stop();
    api.removeAllListeners();
  };
}
