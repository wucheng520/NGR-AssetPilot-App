import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const key = "quick-interface.theme";
const eventName = "quick-interface:theme-change";
const getTheme = (): Theme =>
  document.documentElement.dataset.theme === "dark" ? "dark" : "light";
const subscribe = (notify: () => void) => {
  window.addEventListener(eventName, notify);
  return () => window.removeEventListener(eventName, notify);
};

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  let saved = true;
  try { localStorage.setItem(key, theme); } catch { saved = false; }
  window.dispatchEvent(new Event(eventName));
  return saved;
}

export const useTheme = () => useSyncExternalStore(subscribe, getTheme, () => "light" as Theme);
