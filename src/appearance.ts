// Внешний вид: тема, цвет акцента, масштаб, плотность. Применяется сразу и при каждом изменении настроек.
import { getPrefs, onPrefs } from "./prefs";
import { electron } from "./platform";
import { tr } from "./i18n";

interface Accent {
  id: string;
  name: () => string;
  light: { accent: string; hover: string; soft: string; selected: string; bubble: [string, string] };
  dark: { accent: string; hover: string; soft: string; selected: string; fg: string; bubble: [string, string] };
}

/** Цвета акцента: подобраны пары для светлой и тёмной темы, чтобы текст на кнопках читался. */
export const ACCENTS: Accent[] = [
  {
    id: "teal",
    name: () => tr("Бирюзовый"),
    light: { accent: "#0f766e", hover: "#0b625b", soft: "#e1f2ef", selected: "#dcebe8", bubble: ["#179487", "#0f766e"] },
    dark: { accent: "#2db3a3", hover: "#3cc4b3", soft: "#1e3532", selected: "#22403c", fg: "#06231f", bubble: ["#1f8f82", "#17695f"] },
  },
  {
    id: "blue",
    name: () => tr("Синий"),
    light: { accent: "#2563eb", hover: "#1d4fd0", soft: "#e3ebfd", selected: "#dbe5fb", bubble: ["#3b7bf0", "#2158d6"] },
    dark: { accent: "#5b93f5", hover: "#76a6f7", soft: "#1c2a44", selected: "#22344f", fg: "#07142b", bubble: ["#2f6ad8", "#1f4fae"] },
  },
  {
    id: "violet",
    name: () => tr("Фиолетовый"),
    light: { accent: "#7c3aed", hover: "#6a2bd6", soft: "#efe7fd", selected: "#e8defb", bubble: ["#8b4cf0", "#6d2ed9"] },
    dark: { accent: "#a07af5", hover: "#b291f7", soft: "#2a2142", selected: "#33284f", fg: "#160b2e", bubble: ["#7445d6", "#5a32b0"] },
  },
  {
    id: "rose",
    name: () => tr("Розовый"),
    light: { accent: "#db2777", hover: "#c01f68", soft: "#fce6f0", selected: "#f8dde9", bubble: ["#e43f86", "#c41f68"] },
    dark: { accent: "#f06aa5", hover: "#f483b5", soft: "#3d1f2d", selected: "#4a2536", fg: "#2b0717", bubble: ["#c63c79", "#9e2b5e"] },
  },
  {
    id: "orange",
    name: () => tr("Оранжевый"),
    light: { accent: "#c2410c", hover: "#a8380a", soft: "#fdeadf", selected: "#fae2d4", bubble: ["#dd5a1e", "#bd420d"] },
    dark: { accent: "#f08a4b", hover: "#f39d66", soft: "#3b2618", selected: "#4a2f1d", fg: "#2a1203", bubble: ["#c9622a", "#a14b1d"] },
  },
  {
    id: "green",
    name: () => tr("Зелёный"),
    light: { accent: "#15803d", hover: "#116c33", soft: "#e2f3e7", selected: "#d9eedf", bubble: ["#21964b", "#157a39"] },
    dark: { accent: "#4cc276", hover: "#65cd89", soft: "#1b3324", selected: "#213e2b", fg: "#04200d", bubble: ["#2a8a4c", "#1f6b3a"] },
  },
  {
    id: "graphite",
    name: () => tr("Графит"),
    light: { accent: "#3f4b59", hover: "#323c48", soft: "#e8ebef", selected: "#e1e5ea", bubble: ["#55626f", "#3d4855"] },
    dark: { accent: "#a9b4c0", hover: "#bcc5cf", soft: "#262c33", selected: "#2e353d", fg: "#11161b", bubble: ["#46515d", "#353e48"] },
  },
];

/** Масштабы интерфейса для настроек. */
export const ZOOMS = [0.9, 1, 1.1, 1.2, 1.3];

function accentCss(a: Accent): string {
  const l = a.light;
  const d = a.dark;
  const light = `--accent:${l.accent};--accent-hover:${l.hover};--accent-soft:${l.soft};--selected:${l.selected};--accent-fg:#fff;--bubble-mine:linear-gradient(160deg,${l.bubble[0]} 0%,${l.bubble[1]} 100%);--bubble-tail:${l.bubble[1]};`;
  const dark = `--accent:${d.accent};--accent-hover:${d.hover};--accent-soft:${d.soft};--selected:${d.selected};--accent-fg:${d.fg};--bubble-mine:linear-gradient(160deg,${d.bubble[0]} 0%,${d.bubble[1]} 100%);--bubble-tail:${d.bubble[1]};`;
  // те же селекторы, что у тёмной темы в styles.css: по системе, если тема не выбрана явно, или явно
  return (
    `:root{${light}}` +
    `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}` +
    `:root[data-theme="dark"]{${dark}}`
  );
}

let lastZoom = 1;
async function applyZoom(z: number) {
  if (z === lastZoom) return;
  lastZoom = z;
  // по возможности — масштаб самого окна (как Ctrl +/−): раскладка не ломается
  const el = electron();
  if (el?.setZoom) return el.setZoom(z);
  if ((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      await getCurrentWebview().setZoom(z);
      return;
    } catch {
      /* на телефоне не поддерживается — масштабируем текст */
    }
  }
  document.documentElement.style.setProperty("--ui-zoom", String(z));
  document.documentElement.classList.toggle("zoomed", z !== 1);
}

export function applyAppearance() {
  const p = getPrefs();
  const root = document.documentElement;
  if (p.theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", p.theme);
  root.style.colorScheme = p.theme === "system" ? "light dark" : p.theme;
  root.classList.toggle("density-compact", p.density === "compact");

  let style = document.getElementById("jsm-accent") as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = "jsm-accent";
    document.head.appendChild(style);
  }
  const accent = ACCENTS.find((a) => a.id === p.accent) ?? ACCENTS[0];
  style.textContent = accent.id === "teal" ? "" : accentCss(accent);

  void applyZoom(p.zoom || 1);
}

let started = false;
/** Вызвать один раз при запуске. */
export function startAppearance() {
  if (started) return;
  started = true;
  applyAppearance();
  onPrefs(applyAppearance);
}
