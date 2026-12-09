// Включаемые функции: можно выключить то, чем не пользуетесь, — кнопки и пункты меню пропадут.
import { getPrefs, setPref, usePrefs } from "./prefs";
import { tr } from "./i18n";

export type FeatureId = "calls" | "voice" | "videoNotes" | "polls" | "scheduled" | "reactions" | "threads" | "spaces" | "transcribe" | "widgets";

export const FEATURES: Array<{ id: FeatureId; name: () => string; hint: () => string }> = [
  { id: "calls", name: () => tr("Звонки"), hint: () => tr("Кнопки аудио- и видеозвонка в чатах") },
  { id: "voice", name: () => tr("Голосовые сообщения"), hint: () => tr("Кнопка микрофона в поле ввода") },
  { id: "videoNotes", name: () => tr("Видеосообщения"), hint: () => tr("Кружочки в меню «+»") },
  { id: "polls", name: () => tr("Опросы"), hint: () => tr("Создание опросов в меню «+»") },
  { id: "scheduled", name: () => tr("Отложенные сообщения"), hint: () => tr("«Отправить позже» и полоска запланированных") },
  { id: "reactions", name: () => tr("Реакции"), hint: () => tr("Быстрые реакции у сообщений") },
  { id: "threads", name: () => tr("Треды"), hint: () => tr("«Ответить в треде»") },
  { id: "spaces", name: () => tr("Пространства"), hint: () => tr("Колонка пространств слева и вкладка на телефоне") },
  { id: "widgets", name: () => tr("Виджеты"), hint: () => tr("Вкладка «Виджеты» в информации о комнате — сайты, прикреплённые к комнате") },
  { id: "transcribe", name: () => tr("Расшифровка голосовых"), hint: () => tr("Кнопка расшифровки у голосовых (JsMessenger Plus)") },
];

/** Включена ли функция (по умолчанию — всё включено). */
export const feature = (id: FeatureId): boolean => getPrefs().features?.[id] !== false;

export function setFeature(id: FeatureId, on: boolean) {
  setPref("features", { ...getPrefs().features, [id]: on });
}

/** То же в React: перерисует, когда функцию включат или выключат. */
export function useFeature(id: FeatureId): boolean {
  return usePrefs().features?.[id] !== false;
}
