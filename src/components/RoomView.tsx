import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { Direction, MsgType, NotificationCountType, ThreadEvent, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
import { ChevronLeft, Ellipsis, LockKeyhole, MessagesSquare, PanelRight, Search, Upload, Images } from "lucide-react";
import { useNarrow } from "../hooks";
import { PopupMenu } from "./ui";
import { dayLabel, isVisibleMessage, sameDay } from "../format";
import { RoomAvatar } from "./Avatar";
import CallPanel from "./CallPanel";
import CallButtons from "./CallButtons";
import Composer, { type ComposerMode } from "./Composer";
import Message, { effectiveContent } from "./Message";
import { readInfo } from "../receipts";
import { linkCaptions } from "../caption";
import { clearLocalCounts, isMarkedUnread, latestRoomEvent, setMarkedUnread, setReadUpTo } from "../unread";
import UploadDialog from "./UploadDialog";
import RoomInfo from "./RoomInfo";
import { isDirect } from "../rooms";
import { flashEvent, loadUntil, onJump, takeJump } from "../jump";
import { PinnedBar, PinsPanel, SearchPanel, ThreadPanel, ThreadsPanel } from "./Panels";
import { plural } from "../i18n";
import { tr } from "../i18n";
import { notice } from "./Ask";
import { isAppFocused, onAppFocus } from "../focus";
import MediaPanel from "./MediaPanel";
import { useFeature } from "../features";

type Panel =
  | { kind: "info" }
  | { kind: "thread"; rootId: string; fromList?: boolean }
  | { kind: "threads" }
  | { kind: "search" }
  | { kind: "pins" }
  | { kind: "media" }
  | null;

export default function RoomView({
  client,
  room,
  infoOpen,
  onToggleInfo,
  onOpenRoom,
  onBack,
}: {
  client: MatrixClient;
  room: Room;
  infoOpen: boolean;
  onToggleInfo: () => void;
  onOpenRoom: (roomId: string) => void;
  /** телефон: назад к списку чатов */
  onBack?: () => void;
}) {
  const allEvents = room.getLiveTimeline().getEvents();
  const events = linkCaptions(allEvents.filter(isVisibleMessage));
  // Кто что прочитал: галочки у своих сообщений, в группах — аватарки дочитавших
  const reads = readInfo(client, room, allEvents, events);
  const isGroup = room.getJoinedMemberCount() > 2;
  const lastId = events.at(-1)?.getId();
  const me = client.getSafeUserId();

  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [canLoadMore, setCanLoadMore] = useState(true);
  const [mode, setMode] = useState<ComposerMode>({ kind: "normal" });
  const [pending, setPending] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [panel, setPanel] = useState<Panel>(infoOpen ? { kind: "info" } : null);

  // Main просит открыть «Участники и настройки» (например, из меню списка чатов)
  useEffect(() => {
    if (infoOpen) setPanel({ kind: "info" });
    else setPanel((p) => (p?.kind === "info" ? null : p));
  }, [infoOpen]);
  const closePanel = () => {
    if (panel?.kind === "info") onToggleInfo();
    else setPanel(null);
  };
  const togglePanel = (kind: "search" | "threads" | "media") => {
    if (panel?.kind === "info") onToggleInfo();
    setPanel((p) => (p?.kind === kind ? null : { kind }));
  };

  /** Перейти к сообщению: подгружаем историю, если нужно, и подсвечиваем. */
  const jumpTo = async (eventId: string) => {
    stickToBottom.current = false;
    if (!flashEvent(eventId)) {
      const ok = await loadUntil(client, room, eventId);
      requestAnimationFrame(() => {
        if (!flashEvent(eventId) && !ok) notice(tr("Сообщение не найдено в истории этого чата"));
      });
    }
  };
  // переходы из поиска (в том числе из другой комнаты)
  useEffect(() => {
    const run = () => {
      const id = takeJump(room.roomId);
      if (id) setTimeout(() => jumpTo(id), 50);
    };
    run();
    return onJump(run);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.roomId]);

  // Держим прокрутку внизу, если пользователь уже был внизу
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [lastId, events.length]);

  // Отметка о прочтении последнего сообщения — сразу, если окно активно, иначе когда к нему вернутся.
  // Учитываем и ответы в тредах: они новее ленты, и без этого чат оставался в непрочитанных.
  const sentFor = useRef("");
  const unmarking = useRef(false);
  const [threadTick, setThreadTick] = useState(0);
  useEffect(() => {
    const on = () => setThreadTick((x) => x + 1);
    room.on(ThreadEvent.NewReply, on);
    room.on(ThreadEvent.New, on);
    return () => {
      room.off(ThreadEvent.NewReply, on);
      room.off(ThreadEvent.New, on);
    };
  }, [room]);
  useEffect(() => {
    const send = () => {
      if (!isAppFocused()) return;
      // открыли чат, отмеченный непрочитанным, — пометку снимаем
      if (isMarkedUnread(room) && !unmarking.current) {
        unmarking.current = true;
        void setMarkedUnread(client, room, false).finally(() => (unmarking.current = false));
      }
      const last = latestRoomEvent(room);
      if (!last) return;
      const unread = room.getUnreadNotificationCount(NotificationCountType.Total) > 0;
      if (!unread && room.getEventReadUpTo(client.getSafeUserId(), true) === last.getId() && sentFor.current === last.getId()) return; // уже отмечено
      sentFor.current = last.getId()!;
      // Отметка без привязки к треду (как у Element X) + маркер «прочитано до сюда»:
      // по ней сервер обнуляет счётчик непрочитанных и гасит уведомления на телефоне.
      setReadUpTo(client, room.roomId, last)
        .then(() => clearLocalCounts(room))
        .catch(() => {
          sentFor.current = "";
        });
    };
    send();
    return onAppFocus(send);
  }, [client, room, lastId, threadTick]);

  // Мало сообщений, чтобы появилась прокрутка, — подгружаем историю сразу
  useEffect(() => {
    const el = scroller.current;
    if (el && canLoadMore && !loadingMore && el.scrollHeight <= el.clientHeight + 40) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.length, canLoadMore]);

  // Лента стала ниже (открылась клавиатура, панель звонка) — остаёмся у последних сообщений
  const viewHeight = useRef(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    viewHeight.current = el.clientHeight;
    const ro = new ResizeObserver(() => {
      viewHeight.current = el.clientHeight;
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [room.roomId]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    // прокрутка из-за смены высоты — не жест пользователя, «прилипание» к низу не сбрасываем
    if (el.clientHeight !== viewHeight.current) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (el.scrollTop < 120 && canLoadMore && !loadingMore) loadMore();
  };

  const loadMore = async () => {
    const el = scroller.current;
    setLoadingMore(true);
    const prevHeight = el?.scrollHeight ?? 0;
    const prevTop = el?.scrollTop ?? 0;
    try {
      await client.scrollback(room, 40);
      setCanLoadMore(!!room.getLiveTimeline().getPaginationToken(Direction.Backward));
    } catch {
      setCanLoadMore(false);
    } finally {
      setLoadingMore(false);
      // сохраняем позицию после подгрузки сверху
      requestAnimationFrame(() => {
        if (el && !stickToBottom.current) el.scrollTop = el.scrollHeight - prevHeight + prevTop;
      });
    }
  };

  const editLast = () => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      const c = effectiveContent(e);
      if (e.getSender() === me && !e.isRedacted() && (c.msgtype === MsgType.Text || c.msgtype === MsgType.Emote)) {
        setMode({ kind: "edit", ev: e });
        return;
      }
    }
  };

  const threadsOn = useFeature("threads");
  const callsOn = useFeature("calls");
  const actions = {
    onReply: (ev: MatrixEvent) => setMode({ kind: "reply", ev }),
    onEdit: (ev: MatrixEvent) => setMode({ kind: "edit", ev }),
    onThread: threadsOn
      ? (ev: MatrixEvent) => {
          if (panel?.kind === "info") onToggleInfo();
          setPanel({ kind: "thread", rootId: ev.getId()! });
        }
      : undefined,
  };

  // ---------- перетаскивание файлов ----------
  const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes("Files");
  const onDragEnter = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  };
  const onDragLeave = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (files.length) setPending((p) => [...p, ...files]);
  };

  // телефон: шапка и поле ввода «парят» над лентой — лента получает отступы по их высоте
  const viewRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const ro = new ResizeObserver(() => {
      view.style.setProperty("--top-h", `${topRef.current?.offsetHeight ?? 0}px`);
      view.style.setProperty("--bottom-h", `${bottomRef.current?.offsetHeight ?? 0}px`);
    });
    if (topRef.current) ro.observe(topRef.current);
    if (bottomRef.current) ro.observe(bottomRef.current);
    return () => ro.disconnect();
  }, []);

  const members = room.getJoinedMemberCount();
  const isDm = isDirect(client, room);
  const narrow = useNarrow();
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  const openInfo = () => {
    if (panel && panel.kind !== "info") setPanel(null);
    onToggleInfo();
  };
  const typing = room
    .getMembers()
    .filter((m) => m.typing && m.userId !== me)
    .map((m) => m.name);

  return (
    <div className="room-shell">
    <div
      className="room-view"
      ref={viewRef}
      onDragEnter={onDragEnter}
      onDragOver={(e) => hasFiles(e) && e.preventDefault()}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="room-float-top" ref={topRef}>
      <header className="room-head" data-tauri-drag-region>
        {onBack && (
          <button className="icon-btn back-btn" onClick={onBack} title={tr("К списку чатов")} aria-label={tr("К списку чатов")}>
            <ChevronLeft size={22} />
          </button>
        )}
        {narrow ? (
          // телефон: имя чата — «капсула», нажатие открывает участники и настройки (как в Telegram)
          <button className="room-head-title" onClick={openInfo}>
            <RoomAvatar client={client} room={room} size={30} />
            <span className="room-head-text">
              <span className="room-title">{room.name}</span>
              <span className="room-sub">
                {room.hasEncryptionStateEvent() && <LockKeyhole size={11} />}
                {isDm ? tr("Личный чат") : `${members} ${plural(members, "участник", "участника", "участников")}`}
              </span>
            </span>
          </button>
        ) : (
          <>
            <RoomAvatar client={client} room={room} size={34} />
            <div className="room-head-text" data-tauri-drag-region>
              <div className="room-title">{room.name}</div>
              <div className="room-sub">
                {room.hasEncryptionStateEvent() && <LockKeyhole size={11} />}
                {isDm ? tr("Личный чат") : `${members} ${plural(members, "участник", "участника", "участников")}`}
              </div>
            </div>
          </>
        )}
        <div className="room-head-actions">
        {callsOn && <CallButtons client={client} room={room} />}
        {narrow && (
          <button
            className="icon-btn"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMoreMenu({ x: r.right - 230, y: r.bottom + 6 });
            }}
            title={tr("Ещё")}
            aria-label={tr("Ещё")}
          >
            <Ellipsis size={19} />
          </button>
        )}
        {!narrow && (
        <>
        <button
          className={"icon-btn" + (panel?.kind === "search" ? " on" : "")}
          onClick={() => togglePanel("search")}
          title={tr("Поиск по сообщениям")}
          aria-label={tr("Поиск по сообщениям")}
        >
          <Search size={18} />
        </button>
        <button
          className={"icon-btn" + (panel?.kind === "media" ? " on" : "")}
          onClick={() => togglePanel("media")}
          title={tr("Медиа и файлы")}
          aria-label={tr("Медиа и файлы")}
        >
          <Images size={18} />
        </button>
        <button
          className={"icon-btn" + (panel?.kind === "threads" || panel?.kind === "thread" ? " on" : "")}
          onClick={() => togglePanel("threads")}
          title={tr("Треды")}
          aria-label={tr("Треды")}
        >
          <MessagesSquare size={18} />
        </button>
        <button
          className={"icon-btn" + (panel?.kind === "info" ? " on" : "")}
          onClick={openInfo}
          title={tr("Участники и настройки")}
          aria-label={tr("Участники и настройки")}
        >
          <PanelRight size={18} />
        </button>
        </>
        )}
        </div>
      </header>
      {moreMenu && (
        <PopupMenu
          x={moreMenu.x}
          y={moreMenu.y}
          onClose={() => setMoreMenu(null)}
          items={[
            { label: tr("Поиск по сообщениям"), icon: <Search size={15} />, onClick: () => togglePanel("search") },
            { label: tr("Медиа и файлы"), icon: <Images size={15} />, onClick: () => togglePanel("media") },
            { label: tr("Треды"), icon: <MessagesSquare size={15} />, onClick: () => togglePanel("threads") },
            { label: tr("Участники и настройки"), icon: <PanelRight size={15} />, onClick: openInfo },
          ]}
        />
      )}

      <CallPanel client={client} room={room} />
      <PinnedBar client={client} room={room} onOpen={() => setPanel({ kind: "pins" })} />
      </div>

      <div className={"timeline" + (narrow ? " bubbles" : "")} ref={scroller} onScroll={onScroll}>
        {loadingMore && <div className="timeline-loading">{tr("Загружаю историю…")}</div>}
        {!canLoadMore && <div className="timeline-start">{tr("Начало переписки")}</div>}
        {events.map((ev, i) => {
          const prev = events[i - 1];
          const next = events[i + 1];
          const newDay = !prev || !sameDay(prev.getTs(), ev.getTs());
          return (
            <div key={ev.getId() ?? i}>
              {newDay && (
                <div className="day-sep">
                  <span>{dayLabel(ev.getTs())}</span>
                </div>
              )}
              <Message
                client={client}
                room={room}
                ev={ev}
                prev={newDay ? undefined : prev}
                next={next && sameDay(next.getTs(), ev.getTs()) ? next : undefined}
                dm={isDm}
                actions={actions}
                status={reads.status.get(ev.getId() ?? "")}
                readers={isGroup ? reads.readers.get(ev.getId() ?? "") : undefined}
              />
            </div>
          );
        })}
      </div>

      <div className="room-float-bottom" ref={bottomRef}>
      <div className="typing">{typing.length > 0 && typingText(typing)}</div>

      <Composer
        client={client}
        room={room}
        mode={mode}
        setMode={setMode}
        onFiles={(files) => setPending((p) => [...p, ...files])}
        onSent={() => (stickToBottom.current = true)}
        onEditLast={editLast}
      />
      </div>

      {dragging && (
        <div className="drop-overlay">
          <div className="drop-box">
            <Upload size={28} />
            <div>{tr("Отпустите, чтобы отправить в «{0}»", room.name)}</div>
          </div>
        </div>
      )}

      {pending.length > 0 && (
        <UploadDialog
          client={client}
          room={room}
          files={pending}
          replyTo={mode.kind === "reply" ? mode.ev : undefined}
          onRemove={(i) => setPending((p) => p.filter((_, j) => j !== i))}
          onClose={(sent) => {
            setPending([]);
            if (sent) {
              stickToBottom.current = true;
              if (mode.kind === "reply") setMode({ kind: "normal" });
            }
          }}
        />
      )}
    </div>
    {panel?.kind === "info" && <RoomInfo client={client} room={room} onClose={closePanel} onOpenRoom={onOpenRoom} />}
    {panel?.kind === "thread" && (
      <ThreadPanel
        key={panel.rootId}
        client={client}
        room={room}
        rootId={panel.rootId}
        onClose={closePanel}
        onBack={panel.fromList ? () => setPanel({ kind: "threads" }) : undefined}
      />
    )}
    {panel?.kind === "threads" && (
      <ThreadsPanel client={client} room={room} onClose={closePanel} onOpen={(rootId) => setPanel({ kind: "thread", rootId, fromList: true })} />
    )}
    {panel?.kind === "search" && (
      <SearchPanel
        client={client}
        room={room}
        onClose={closePanel}
        onOpenThread={(rootId) => setPanel({ kind: "thread", rootId })}
        onOpenRoom={onOpenRoom}
      />
    )}
    {panel?.kind === "media" && <MediaPanel
        client={client}
        room={room}
        onClose={closePanel}
        onJump={(id) => {
          // на телефоне панель закрывает чат — убираем её, чтобы было видно сообщение
          if (matchMedia("(max-width: 720px)").matches) closePanel();
          void jumpTo(id);
        }}
      />}
    {panel?.kind === "pins" && <PinsPanel client={client} room={room} onClose={closePanel} onJump={jumpTo} />}
    </div>
  );
}

function typingText(names: string[]): string {
  if (names.length === 1) return tr("{0} печатает…", names[0]);
  if (names.length === 2) return tr("{0} и {1} печатают…", names[0], names[1]);
  return tr("{0} и ещё {1} печатают…", names[0], names.length - 1);
}

