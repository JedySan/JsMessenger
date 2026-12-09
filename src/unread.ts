// «Отметить непрочитанным», как в Telegram: m.marked_unread (Matrix 1.12) в данных комнаты.
// Пишем и старое название com.famedly.marked_unread — так отметку видят и другие клиенты (Element, FluffyChat).
import { ReceiptType, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import { getPrefs } from "./prefs";

const TYPES = ["m.marked_unread", "com.famedly.marked_unread"] as const;

export function isMarkedUnread(room: Room): boolean {
  return TYPES.some((t) => room.getAccountData(t as never)?.getContent()?.unread === true);
}

export async function setMarkedUnread(client: MatrixClient, room: Room, unread: boolean) {
  await Promise.all(TYPES.map((t) => client.setRoomAccountData(room.roomId, t as never, { unread } as never).catch(() => {})));
}

/**
 * Отметить прочитанным до события. Если в настройках выключены отметки о прочтении — отметка
 * частная (m.read.private): счётчики и уведомления на моих устройствах гаснут, собеседники её не видят.
 */
export function setReadUpTo(client: MatrixClient, roomId: string, ev: MatrixEvent): Promise<unknown> {
  return getPrefs().readReceipts
    ? client.setRoomReadMarkers(roomId, ev.getId()!, ev)
    : client.setRoomReadMarkers(roomId, ev.getId()!, undefined, ev);
}

/** Отметка внутри треда. */
export function sendThreadRead(client: MatrixClient, ev: MatrixEvent): Promise<unknown> {
  return client.sendReadReceipt(ev, getPrefs().readReceipts ? ReceiptType.Read : ReceiptType.ReadPrivate);
}

/** «Отметить прочитанным»: отметка о прочтении последнего сообщения (сервер обнулит счётчик) и снятие пометки. */
export async function markRoomRead(client: MatrixClient, room: Room) {
  const last = room.getLiveTimeline().getEvents().filter((e) => !e.isSending() && e.getId()?.startsWith("$")).at(-1);
  if (last) await setReadUpTo(client, room.roomId, last).catch(() => {});
  if (isMarkedUnread(room)) await setMarkedUnread(client, room, false);
}
