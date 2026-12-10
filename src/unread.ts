// «Отметить непрочитанным», как в Telegram: m.marked_unread (Matrix 1.12) в данных комнаты.
// Пишем и старое название com.famedly.marked_unread — так отметку видят и другие клиенты (Element, FluffyChat).
import { NotificationCountType, ReceiptType, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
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

/**
 * Самое новое событие комнаты — в основной ленте или в любом треде. Отметку ставим по нему:
 * ответы в тредах в основную ленту не попадают и бывают новее её последнего сообщения, и если отметить
 * только ленту, сервер оставит их непрочитанными — чат «висит» в непрочитанных, хотя его открыли.
 */
export function latestRoomEvent(room: Room): MatrixEvent | undefined {
  const sent = (e?: MatrixEvent | null) => !!e && !e.isSending() && !!e.getId()?.startsWith("$");
  let best = room
    .getLiveTimeline()
    .getEvents()
    .filter((e) => sent(e))
    .at(-1);
  for (const t of room.getThreads()) {
    const r = t.lastReply();
    if (sent(r) && (!best || r!.getTs() > best.getTs())) best = r!;
  }
  return best;
}

/** Обнулить счётчики у себя сразу (сервер обнулит их сам, но ответ синхронизации приходит позже). */
export function clearLocalCounts(room: Room) {
  for (const type of [NotificationCountType.Total, NotificationCountType.Highlight]) {
    room.setUnreadNotificationCount(type, 0);
    for (const t of room.getThreads()) room.setThreadUnreadNotificationCount(t.id, type, 0);
  }
}

/** «Отметить прочитанным»: отметка о прочтении последнего сообщения (сервер обнулит счётчик) и снятие пометки. */
export async function markRoomRead(client: MatrixClient, room: Room) {
  const last = latestRoomEvent(room);
  if (last) {
    await setReadUpTo(client, room.roomId, last).catch(() => {});
    clearLocalCounts(room);
  }
  if (isMarkedUnread(room)) await setMarkedUnread(client, room, false);
}
