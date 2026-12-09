// Темы оформления: свои цвета (переменные CSS) для светлой и тёмной темы плюс, по желанию, свой CSS.
// Устанавливаются из файла .json/.css или по ссылке; хранятся на этом устройстве.
//
// Формат темы (JSON):
// {
//   "name": "Моя тема",
//   "author": "я",
//   "light": { "--bg": "#ffffff", "--accent": "#0f766e" },
//   "dark":  { "--bg": "#000000", "--accent": "#2db3a3" },
//   "css": "...любой CSS..."
// }
// Можно и просто файл .css — тогда он подключается как есть.
import { getPrefs, onPrefs, setPref } from "./prefs";
import { tr } from "./i18n";

export interface Theme {
  id: string;
  name: string;
  author?: string;
  light?: Record<string, string>;
  dark?: Record<string, string>;
  css?: string;
  builtin?: boolean;
}

const KEY = "jsm.themes";
const MAX_CSS = 200_000;

/** Встроенные примеры — заодно образец для своих тем. */
export const BUILTIN_THEMES: Theme[] = [
  {
    id: "builtin:oled",
    name: "OLED",
    builtin: true,
    dark: {
      "--bg": "#000000",
      "--side": "#050607",
      "--raised": "#0d0f11",
      "--line": "#1a1d21",
      "--chat-bg": "#000000",
      "--chat-pattern": "none",
      "--bubble": "#14171a",
    },
  },
  {
    id: "builtin:paper",
    name: "Paper",
    builtin: true,
    light: {
      "--bg": "#fbf7ef",
      "--side": "#f3ede1",
      "--raised": "#fffdf8",
      "--line": "#e6dccb",
      "--text": "#2b2620",
      "--text-2": "#6b6152",
      "--hover": "rgba(60, 45, 20, 0.06)",
      "--chat-bg": "#f6f0e4",
      "--chat-pattern": "none",
      "--bubble": "#fffdf8",
    },
  },
];

function loadUser(): Theme[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Theme[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function storeUser(list: Theme[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export const listThemes = (): Theme[] => [...BUILTIN_THEMES, ...loadUser()];

/**
 * Обезвредить CSS темы: без внешних загрузок (@import, url(http…)) — иначе тема могла бы следить,
 * когда вы открываете приложение. Картинки — только встроенные (data:).
 */
export function cleanCss(css: string): string {
  return css
    .slice(0, MAX_CSS)
    .replace(/@import[^;]*;?/gi, "")
    .replace(/url\((?!\s*['"]?data:)[^)]*\)/gi, "none")
    .replace(/image-set\([^)]*\)/gi, "none")
    .replace(/expression\s*\(/gi, "(")
    .replace(/<\/?style[^>]*>/gi, "");
}

const VAR_NAME = /^--[a-z0-9-]{1,40}$/i;
const cleanValue = (v: string) => cleanCss(String(v)).replace(/[;{}]/g, "").slice(0, 400);

function varsCss(vars?: Record<string, string>): string {
  if (!vars) return "";
  return Object.entries(vars)
    .filter(([k]) => VAR_NAME.test(k))
    .map(([k, v]) => `${k}:${cleanValue(v)};`)
    .join("");
}

export function themeCss(t: Theme): string {
  const light = varsCss(t.light);
  const dark = varsCss(t.dark);
  let out = "";
  if (light) out += `:root{${light}}`;
  if (dark) out += `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}:root[data-theme="dark"]{${dark}}`;
  if (t.css) out += "\n" + cleanCss(t.css);
  return out;
}

/** Разобрать файл темы (.json или .css). */
export function parseTheme(text: string, fileName = ""): Theme {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    let data: Partial<Theme>;
    try {
      data = JSON.parse(trimmed);
    } catch {
      throw new Error(tr("Файл темы повреждён: это не JSON"));
    }
    if (!data.light && !data.dark && !data.css) throw new Error(tr("В файле темы нет ни цветов, ни CSS"));
    return {
      id: "user:" + Math.random().toString(36).slice(2, 10),
      name: String(data.name || fileName.replace(/\.[^.]+$/, "") || tr("Тема")).slice(0, 60),
      author: data.author ? String(data.author).slice(0, 60) : undefined,
      light: data.light,
      dark: data.dark,
      css: data.css ? String(data.css) : undefined,
    };
  }
  if (!trimmed) throw new Error(tr("Файл пустой"));
  return { id: "user:" + Math.random().toString(36).slice(2, 10), name: fileName.replace(/\.[^.]+$/, "") || tr("Тема"), css: text };
}

export function addTheme(t: Theme): Theme {
  const list = loadUser().filter((x) => x.name !== t.name);
  list.push(t);
  storeUser(list);
  return t;
}

export function removeTheme(id: string) {
  storeUser(loadUser().filter((t) => t.id !== id));
  if (getPrefs().customTheme === id) setPref("customTheme", "");
  else applyTheme();
}

/** Скачать тему по ссылке (https). */
export async function fetchTheme(url: string): Promise<Theme> {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    throw new Error(tr("Неверная ссылка"));
  }
  if (u.protocol !== "https:") throw new Error(tr("Нужна ссылка https://"));
  const res = await fetch(u.toString());
  if (!res.ok) throw new Error(tr("Не удалось скачать тему: HTTP {0}", res.status));
  const text = await res.text();
  if (text.length > MAX_CSS * 2) throw new Error(tr("Файл темы слишком большой"));
  return parseTheme(text, decodeURIComponent(u.pathname.split("/").pop() ?? ""));
}

/** Образец файла темы — для тех, кто хочет сделать свою. */
export function themeTemplate(): string {
  return JSON.stringify(
    {
      name: "My theme",
      author: "",
      light: { "--bg": "#ffffff", "--side": "#f2f4f6", "--text": "#17202b", "--accent": "#0f766e", "--chat-bg": "#eef2f1" },
      dark: { "--bg": "#16191d", "--side": "#1c2025", "--text": "#e7eaee", "--accent": "#2db3a3", "--chat-bg": "#0e1215" },
      css: "/* extra CSS, e.g. .room-name { font-weight: 700; } */",
    },
    null,
    2,
  );
}

export function applyTheme() {
  let style = document.getElementById("jsm-theme") as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement("style");
    style.id = "jsm-theme";
    document.head.appendChild(style);
  }
  const id = getPrefs().customTheme;
  const t = id ? listThemes().find((x) => x.id === id) : undefined;
  style.textContent = t ? themeCss(t) : "";
  // тема — последней: её цвета важнее цвета акцента из настроек
  document.head.appendChild(style);
}

let started = false;
export function startThemes() {
  if (started) return;
  started = true;
  applyTheme();
  let last = getPrefs().customTheme;
  onPrefs(() => {
    if (getPrefs().customTheme !== last) {
      last = getPrefs().customTheme;
      applyTheme();
    }
  });
}
