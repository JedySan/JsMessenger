// Вкладка «Виджеты» в информации о комнате и окно с открытым виджетом.
import { useEffect, useRef, useState } from "react";
import { RoomStateEvent, type MatrixClient, type Room } from "matrix-js-sdk";
import { AppWindow, ExternalLink, Plus, Trash2 } from "lucide-react";
import { addWidget, allowWidget, attachWidgetApi, canEditWidgets, hostOf, isWidgetAllowed, removeWidget, roomWidgets, widgetUrl, type RoomWidget } from "../roomWidgets";
import { openExternal } from "../widgets";
import { ask, notice } from "./Ask";
import { Modal } from "./ui";
import { errText } from "../App";
import { tr } from "../i18n";

export function WidgetsTab({ client, room }: { client: MatrixClient; room: Room }) {
  const [, bump] = useState(0);
  const [open, setOpen] = useState<RoomWidget | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const on = () => bump((x) => x + 1);
    room.currentState.on(RoomStateEvent.Events, on);
    return () => void room.currentState.off(RoomStateEvent.Events, on);
  }, [room]);
  const list = roomWidgets(room);
  const canEdit = canEditWidgets(client, room);

  const openWidget = async (w: RoomWidget) => {
    if (!isWidgetAllowed(room.roomId, w)) {
      const ok = await ask(
        tr("Виджет «{0}» откроет сайт {1}. Сайт узнает ваш Matrix ID, имя и комнату. Доступа к сообщениям у него не будет. Открыть?", w.name, hostOf(w.url)),
        { ok: tr("Открыть") },
      );
      if (!ok) return;
      allowWidget(room.roomId, w);
    }
    setOpen(w);
  };

  return (
    <div className="widgets-tab">
      {list.length ? (
        list.map((w) => (
          <div key={w.id} className="widget-row">
            <button className="widget-open" onClick={() => void openWidget(w)}>
              <AppWindow size={18} />
              <span>
                <b>{w.name}</b>
                <small>{hostOf(w.url)}</small>
              </span>
            </button>
            {canEdit && (
              <button
                className="icon-btn small"
                title={tr("Удалить виджет")}
                aria-label={tr("Удалить виджет")}
                onClick={() =>
                  void ask(tr("Удалить виджет «{0}» из комнаты для всех?", w.name), { ok: tr("Удалить"), danger: true }).then(
                    (ok) => {
                      if (ok) void removeWidget(client, room, w.id).catch((e) => notice(errText(e)));
                    },
                  )
                }
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        ))
      ) : (
        <p className="settings-note">{tr("В этой комнате нет виджетов. Виджет — это сайт, прикреплённый к комнате: доска, таблица, бот, трансляция.")}</p>
      )}
      {canEdit &&
        (adding ? (
          <form
            className="settings-form"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              void addWidget(client, room, name, url)
                .then(() => {
                  setAdding(false);
                  setName("");
                  setUrl("");
                })
                .catch((err) => notice(errText(err)))
                .finally(() => setBusy(false));
            }}
          >
            <input className="text-input" placeholder={tr("Название")} value={name} onChange={(e) => setName(e.target.value)} />
            <input className="text-input" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} autoFocus />
            <div className="modal-actions start">
              <button type="button" onClick={() => setAdding(false)}>
                {tr("Отмена")}
              </button>
              <button type="submit" className="primary" disabled={busy || !url.trim()}>
                {tr("Добавить")}
              </button>
            </div>
          </form>
        ) : (
          <button className="pill" onClick={() => setAdding(true)}>
            <Plus size={15} /> {tr("Добавить виджет")}
          </button>
        ))}
      {open && <WidgetWindow client={client} room={room} widget={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function WidgetWindow({ client, room, widget, onClose }: { client: MatrixClient; room: Room; widget: RoomWidget; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => widgetUrl(client, room, widget));
  useEffect(() => {
    if (!frame.current) return;
    return attachWidgetApi(frame.current, widget);
  }, [widget]);
  return (
    <Modal title={widget.name} icon={<AppWindow size={18} />} onClose={onClose} wide>
      <div className="widget-frame-wrap">
        <iframe
          ref={frame}
          src={src}
          title={widget.name}
          className="widget-frame"
          // без доступа к самому приложению: своё происхождение сайта, но не наше
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
          allow="camera; microphone; display-capture; clipboard-write; fullscreen"
          referrerPolicy="no-referrer"
        />
      </div>
      <div className="modal-actions">
        <button className="ghost" onClick={() => void openExternal(src)}>
          <ExternalLink size={15} /> {tr("Открыть в браузере")}
        </button>
      </div>
    </Modal>
  );
}
