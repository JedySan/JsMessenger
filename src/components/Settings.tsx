// Окно «Настройки»: внешний вид, чаты, приватность, уведомления и звонки, ключи шифрования, общее.
// Настройки — этого устройства (кроме блокировок и ключей: они общие для аккаунта).
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MatrixClient } from "matrix-js-sdk";
import {
  Bell,
  Check,
  Copy,
  Download,
  KeyRound,
  LoaderCircle,
  MessagesSquare,
  Palette,
  Settings2,
  ShieldCheck,
  Upload,
  UserX,
} from "lucide-react";
import { Modal, Toggle } from "./ui";
import { ask, notice } from "./Ask";
import { setPref, usePrefs } from "../prefs";
import { ACCENTS, ZOOMS } from "../appearance";
import { electron, isDesktop, isMobile } from "../platform";
import { LANGS, lang, setLang, tr } from "../i18n";
import { DevicePickers } from "./CallDevices";
import { saveDevice, savedDevice, type DeviceKind } from "../devices";
import { testNotification } from "../notifications";
import { isAutostartEnabled, setAutostart } from "../desktop";
import { exportKeys, importKeys, keyStatus, setUpRecovery, type KeyStatus } from "../keys";
import { saveFile } from "../downloads";
import { errText } from "../App";

export type SettingsSection = "appearance" | "chats" | "privacy" | "notify" | "keys" | "general";

const SECTIONS: Array<{ id: SettingsSection; icon: ReactNode; title: () => string }> = [
  { id: "appearance", icon: <Palette size={16} />, title: () => tr("Внешний вид") },
  { id: "chats", icon: <MessagesSquare size={16} />, title: () => tr("Чаты") },
  { id: "privacy", icon: <UserX size={16} />, title: () => tr("Приватность") },
  { id: "notify", icon: <Bell size={16} />, title: () => tr("Уведомления и звонки") },
  { id: "keys", icon: <KeyRound size={16} />, title: () => tr("Ключи шифрования") },
  { id: "general", icon: <Settings2 size={16} />, title: () => tr("Общее") },
];

export default function SettingsDialog({
  client,
  accounts,
  initial = "appearance",
  onClose,
  onQuickReactions,
  onVerify,
}: {
  client: MatrixClient;
  accounts: number;
  initial?: SettingsSection;
  onClose: () => void;
  onQuickReactions: () => void;
  onVerify: () => void;
}) {
  const [section, setSection] = useState<SettingsSection>(initial);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={tr("Настройки")} icon={<Settings2 size={18} />} onClose={onClose} wide busy={busy}>
      <div className="settings">
        <nav className="settings-nav">
          {SECTIONS.map((s) => (
            <button key={s.id} className={section === s.id ? "on" : ""} onClick={() => setSection(s.id)}>
              {s.icon}
              <span>{s.title()}</span>
            </button>
          ))}
        </nav>
        <div className="settings-body">
          {section === "appearance" && <Appearance />}
          {section === "chats" && <Chats accounts={accounts} onQuickReactions={onQuickReactions} />}
          {section === "privacy" && <Privacy client={client} />}
          {section === "notify" && <Notify />}
          {section === "keys" && <Keys client={client} onVerify={onVerify} setBusy={setBusy} />}
          {section === "general" && <General />}
        </div>
      </div>
    </Modal>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-group">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** Ряд кнопок-вариантов (как переключатель). */
function Choice<T extends string | number>({ value, options, onChange }: { value: T; options: Array<{ id: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div className="segmented settings-choice">
      {options.map((o) => (
        <button key={String(o.id)} className={value === o.id ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- внешний вид ----------
function Appearance() {
  const p = usePrefs();
  return (
    <>
      <Group title={tr("Тема")}>
        <Choice
          value={p.theme}
          onChange={(v) => setPref("theme", v)}
          options={[
            { id: "system", label: tr("Как в системе") },
            { id: "light", label: tr("Светлая") },
            { id: "dark", label: tr("Тёмная") },
          ]}
        />
      </Group>
      <Group title={tr("Цвет акцента")}>
        <div className="accent-row">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              className={"accent-dot" + (p.accent === a.id ? " on" : "")}
              style={{ background: `linear-gradient(135deg, ${a.light.bubble[0]}, ${a.light.bubble[1]})` }}
              onClick={() => setPref("accent", a.id)}
              title={a.name()}
              aria-label={a.name()}
            >
              {p.accent === a.id && <Check size={16} />}
            </button>
          ))}
        </div>
      </Group>
      {!isMobile() && (
        <Group title={tr("Масштаб интерфейса")}>
          <Choice value={p.zoom} onChange={(v) => setPref("zoom", v)} options={ZOOMS.map((z) => ({ id: z, label: `${Math.round(z * 100)}%` }))} />
        </Group>
      )}
      <Group title={tr("Список чатов")}>
        <Choice
          value={p.density}
          onChange={(v) => setPref("density", v)}
          options={[
            { id: "normal", label: tr("Обычный") },
            { id: "compact", label: tr("Компактный") },
          ]}
        />
      </Group>
    </>
  );
}

// ---------- чаты ----------
function Chats({ accounts, onQuickReactions }: { accounts: number; onQuickReactions: () => void }) {
  const p = usePrefs();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <>
      {!isMobile() && (
        <Group title={tr("Отправка сообщения")}>
          <Choice
            value={p.sendKey}
            onChange={(v) => setPref("sendKey", v)}
            options={[
              { id: "enter", label: tr("Enter") },
              { id: "mod-enter", label: mac ? "⌘ + Enter" : "Ctrl + Enter" },
            ]}
          />
          <p className="settings-note">
            {p.sendKey === "enter" ? tr("Новая строка — Shift + Enter.") : tr("Enter — новая строка.")}
          </p>
        </Group>
      )}
      <Group title={tr("Время")}>
        <Choice
          value={p.clock}
          onChange={(v) => setPref("clock", v)}
          options={[
            { id: "auto", label: tr("Как в языке") },
            { id: "24", label: "24 " + tr("ч") },
            { id: "12", label: "12 " + tr("ч") },
          ]}
        />
      </Group>
      <Group title={tr("Медиа")}>
        <Toggle checked={p.autoMedia} onChange={(v) => setPref("autoMedia", v)} label={tr("Загружать фото автоматически")} hint={tr("Выключите, чтобы экономить мобильный трафик: фото загрузится по нажатию")} />
      </Group>
      <Group title={tr("Прочее")}>
        {accounts > 1 && <Toggle checked={p.unified} onChange={(v) => setPref("unified", v)} label={tr("Все аккаунты в одном списке")} />}
        <button className="settings-link" onClick={onQuickReactions}>
          {tr("Быстрые реакции…")}
        </button>
      </Group>
    </>
  );
}

// ---------- приватность ----------
function Privacy({ client }: { client: MatrixClient }) {
  const p = usePrefs();
  const [ignored, setIgnored] = useState<string[]>(() => client.getIgnoredUsers());
  const unblock = async (id: string) => {
    const next = ignored.filter((x) => x !== id);
    try {
      await client.setIgnoredUsers(next);
      setIgnored(next);
    } catch (e) {
      notice(tr("Не удалось: {0}", errText(e)));
    }
  };
  return (
    <>
      <Group title={tr("Что видят собеседники")}>
        <Toggle
          checked={p.readReceipts}
          onChange={(v) => setPref("readReceipts", v)}
          label={tr("Отметки о прочтении")}
          hint={tr("Выключено — собеседники не видят, что вы прочитали. Счётчики на ваших устройствах работают как обычно")}
        />
        <Toggle checked={p.typing} onChange={(v) => setPref("typing", v)} label={tr("«Печатает…»")} />
        <Toggle checked={p.presence} onChange={(v) => setPref("presence", v)} label={tr("Статус «в сети»")} hint={tr("Выключено — для всех вы «не в сети»")} />
      </Group>
      <Group title={tr("Заблокированные")}>
        {ignored.length ? (
          <div className="settings-list">
            {ignored.map((id) => (
              <div key={id} className="settings-list-row">
                <span>{id}</span>
                <button className="pill" onClick={() => void unblock(id)}>
                  {tr("Разблокировать")}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="settings-note">{tr("Никого. Заблокировать человека можно в его карточке.")}</p>
        )}
      </Group>
    </>
  );
}

// ---------- уведомления и звонки ----------
function Notify() {
  const p = usePrefs();
  const [devs, setDevs] = useState<Partial<Record<DeviceKind, string>>>(() => ({
    audioinput: savedDevice("audioinput"),
    videoinput: savedDevice("videoinput"),
    audiooutput: savedDevice("audiooutput"),
  }));
  const [granted, setGranted] = useState(false);
  const muted = p.muteUntil === -1 || p.muteUntil > Date.now();
  const askDevices = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }));
      s.getTracks().forEach((t) => t.stop());
      setGranted(true);
    } catch {
      notice(tr("Нет доступа к микрофону и камере. Разрешите его в настройках системы"));
    }
  };
  return (
    <>
      <Group title={tr("Уведомления")}>
        <Toggle checked={p.sound} onChange={(v) => setPref("sound", v)} label={tr("Звук новых сообщений")} />
        <Toggle checked={muted} onChange={(v) => setPref("muteUntil", v ? -1 : 0)} label={tr("Не беспокоить")} hint={tr("Звонки всё равно звонят")} />
        {electron() && (
          <Toggle
            checked={p.notifyStyle === "popup"}
            onChange={(v) => setPref("notifyStyle", v ? "popup" : "system")}
            label={tr("Свои всплывающие уведомления")}
            hint={tr("Как в Telegram; выключено — уведомления системы")}
          />
        )}
        <button className="settings-link" onClick={() => void testNotification().then((m) => notice(m))}>
          {tr("Проверить уведомления")}
        </button>
      </Group>
      <Group title={tr("Звонки")}>
        <Toggle checked={p.callLobby} onChange={(v) => setPref("callLobby", v)} label={tr("Окно проверки перед звонком")} hint={tr("Выбрать устройства и выключить камеру или микрофон до входа")} />
        <DevicePickers
          ready={granted}
          value={devs}
          onChange={(kind, id) => {
            saveDevice(kind, id);
            setDevs((d) => ({ ...d, [kind]: id }));
          }}
        />
        {!granted && (
          <button className="settings-link" onClick={() => void askDevices()}>
            {tr("Показать микрофоны и камеры")}
          </button>
        )}
      </Group>
    </>
  );
}

// ---------- ключи шифрования ----------
function Keys({ client, onVerify, setBusy }: { client: MatrixClient; onVerify: () => void; setBusy: (b: boolean) => void }) {
  const [st, setSt] = useState<KeyStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [work, setWork] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [pw, setPw] = useState<{ mode: "export" | "import"; file?: File } | null>(null);
  const [account, setAccount] = useState<{ resolve: (p: string | null) => void } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const reload = () => void keyStatus(client).then(setSt, (e) => setErr(errText(e)));
  useEffect(reload, [client]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setWork(label);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notice(errText(e));
    } finally {
      setWork(null);
      setBusy(false);
      reload();
    }
  };

  const createKey = async () => {
    if (st?.hasRecovery && !(await ask(tr("Старый ключ восстановления перестанет работать. Создать новый?"), { ok: tr("Создать") }))) return;
    await run(tr("Создаю ключ…"), async () => {
      const key = await setUpRecovery(client, () => new Promise((resolve) => setAccount({ resolve })));
      setNewKey(key);
    });
  };

  if (err) return <p className="form-error">{err}</p>;
  if (!st)
    return (
      <p className="settings-note">
        <LoaderCircle size={14} className="spin" /> {tr("Проверяю…")}
      </p>
    );

  if (newKey)
    return (
      <Group title={tr("Ваш ключ восстановления")}>
        <p className="settings-note">
          {tr("Сохраните его в надёжном месте — например, в менеджере паролей. Он нужен, чтобы читать зашифрованные чаты на новом устройстве. Больше его показать не получится.")}
        </p>
        <code className="recovery-key">{newKey}</code>
        <div className="modal-actions">
          <button onClick={() => void navigator.clipboard.writeText(newKey).then(() => notice(tr("Скопировано")))}>
            <Copy size={15} /> {tr("Копировать")}
          </button>
          <button onClick={() => void saveFile("jsmessenger-recovery-key.txt", new Blob([newKey + "\n"], { type: "text/plain" }))}>
            <Download size={15} /> {tr("Сохранить в файл")}
          </button>
          <button className="primary" onClick={() => setNewKey(null)}>
            {tr("Я сохранил")}
          </button>
        </div>
      </Group>
    );

  return (
    <>
      <Group title={tr("Этот сеанс")}>
        <div className="settings-status">
          {st.verified ? <ShieldCheck size={18} className="ok" /> : <KeyRound size={18} className="warn" />}
          <span>{st.verified ? tr("Подтверждён") : tr("Не подтверждён — история зашифрованных чатов может быть недоступна")}</span>
          {!st.verified && (
            <button className="pill" onClick={onVerify}>
              {tr("Подтвердить")}
            </button>
          )}
        </div>
        <div className="settings-status">
          {st.backupActive ? <ShieldCheck size={18} className="ok" /> : <KeyRound size={18} className="warn" />}
          <span>
            {st.backupActive
              ? tr("Ключи сохраняются в резервную копию на сервере")
              : st.backupVersion
                ? tr("Резервная копия есть, но этот сеанс в неё не пишет — подтвердите сеанс")
                : tr("Резервной копии ключей нет")}
          </span>
        </div>
      </Group>

      <Group title={tr("Ключ восстановления")}>
        <p className="settings-note">
          {st.hasRecovery
            ? tr("Ключ уже создан. Показать его нельзя — он не хранится ни на сервере, ни на устройствах. Если потеряли, создайте новый.")
            : tr("С ключом восстановления можно открыть историю зашифрованных чатов на новом устройстве, даже если старых не осталось.")}
        </p>
        {st.canSetUp ? (
          <button className={st.hasRecovery ? "" : "primary"} disabled={!!work} onClick={() => void createKey()}>
            {work === tr("Создаю ключ…") ? <LoaderCircle size={15} className="spin" /> : <KeyRound size={15} />}{" "}
            {st.hasRecovery ? tr("Создать новый ключ") : tr("Создать ключ восстановления")}
          </button>
        ) : (
          <p className="settings-note">{tr("Чтобы создать новый ключ, сначала подтвердите этот сеанс.")}</p>
        )}
      </Group>

      <Group title={tr("Файл с ключами")}>
        <p className="settings-note">{tr("Выгрузка ключей всех чатов в файл, защищённый паролем. Его открывает и Element.")}</p>
        {pw ? (
          <PasswordForm
            confirm={pw.mode === "export"}
            okLabel={pw.mode === "export" ? tr("Выгрузить") : tr("Загрузить")}
            busy={!!work}
            onCancel={() => setPw(null)}
            onSubmit={(password) =>
              void run(work ?? (pw.mode === "export" ? tr("Выгружаю…") : tr("Загружаю…")), async () => {
                if (pw.mode === "export") {
                  const n = await exportKeys(client, password);
                  if (n !== null) notice(tr("Выгружено ключей: {0}", n));
                } else {
                  const n = await importKeys(client, pw.file!, password, (d, t) => setWork(tr("Загружаю: {0} из {1}", d, t)));
                  notice(tr("Загружено ключей: {0}", n));
                }
                setPw(null);
              })
            }
          />
        ) : (
          <div className="modal-actions start">
            <button disabled={!!work} onClick={() => setPw({ mode: "export" })}>
              <Download size={15} /> {tr("Выгрузить ключи")}
            </button>
            <button disabled={!!work} onClick={() => fileInput.current?.click()}>
              <Upload size={15} /> {tr("Загрузить из файла")}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".txt,text/plain"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) setPw({ mode: "import", file: f });
              }}
            />
          </div>
        )}
        {work && (
          <p className="settings-note">
            <LoaderCircle size={14} className="spin" /> {work}
          </p>
        )}
      </Group>

      {account && (
        <AccountPassword
          onDone={(p) => {
            account.resolve(p);
            setAccount(null);
          }}
        />
      )}
    </>
  );
}

function PasswordForm({ confirm, okLabel, busy, onSubmit, onCancel }: { confirm: boolean; okLabel: string; busy: boolean; onSubmit: (p: string) => void; onCancel: () => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const bad = confirm && b.length > 0 && a !== b;
  const ok = a.length >= (confirm ? 8 : 1) && (!confirm || a === b);
  return (
    <form
      className="settings-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok && !busy) onSubmit(a);
      }}
    >
      <input className="text-input" type="password" autoFocus placeholder={confirm ? tr("Пароль для файла (от 8 символов)") : tr("Пароль от файла")} value={a} onChange={(e) => setA(e.target.value)} />
      {confirm && <input className="text-input" type="password" placeholder={tr("Пароль ещё раз")} value={b} onChange={(e) => setB(e.target.value)} />}
      {bad && <p className="form-error">{tr("Пароли не совпадают")}</p>}
      <div className="modal-actions start">
        <button type="button" onClick={onCancel} disabled={busy}>
          {tr("Отмена")}
        </button>
        <button type="submit" className="primary" disabled={!ok || busy}>
          {okLabel}
        </button>
      </div>
    </form>
  );
}

/** Пароль от аккаунта: сервер просит его, чтобы включить кросс-подпись. */
function AccountPassword({ onDone }: { onDone: (p: string | null) => void }) {
  const [p, setP] = useState("");
  return (
    <div className="modal-bg nested" onClick={() => onDone(null)}>
      <form
        className="card modal"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (p) onDone(p);
        }}
      >
        <h2>{tr("Пароль от аккаунта")}</h2>
        <p className="modal-text">{tr("Сервер просит подтвердить, что это вы, — введите пароль от Matrix-аккаунта.")}</p>
        <input className="text-input" type="password" autoFocus value={p} onChange={(e) => setP(e.target.value)} />
        <div className="modal-actions">
          <button type="button" onClick={() => onDone(null)}>
            {tr("Отмена")}
          </button>
          <button type="submit" className="primary" disabled={!p}>
            {tr("Продолжить")}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------- общее ----------
function General() {
  const [auto, setAuto] = useState<boolean | null>(null);
  useEffect(() => {
    if (isDesktop()) void isAutostartEnabled().then(setAuto);
  }, []);
  return (
    <>
      <Group title={tr("Язык")}>
        <Choice value={lang} onChange={(v) => setLang(v)} options={LANGS.map((l) => ({ id: l.id, label: l.name }))} />
      </Group>
      {isDesktop() && auto !== null && (
        <Group title={tr("Запуск")}>
          <Toggle
            checked={auto}
            onChange={(v) =>
              void setAutostart(v)
                .then(() => setAuto(v))
                .catch((e) => notice(tr("Не удалось изменить автозапуск: {0}", e)))
            }
            label={tr("Запускать при входе в систему")}
          />
        </Group>
      )}
    </>
  );
}
