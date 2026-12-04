/**
 * Light / dark theme. Light is the default; dark is an explicit choice kept in
 * this browser (localStorage) and shown as data-theme="dark" on <html>. It is
 * a per-device convenience, so it is not stored on the server.
 */
export type Theme = "light" | "dark";

export const LIGHT_THEME_COLOR = "#FCFBF8";
export const DARK_THEME_COLOR = "#0B1A15";

const STORAGE_KEY = "kolekto-theme";
const CHANGE_EVENT = "kolekto-theme-change";

/** Runs in <head> before the first paint (see app/layout.tsx). */
export const THEME_INIT_SCRIPT = `try{if(localStorage.getItem("${STORAGE_KEY}")==="dark"){document.documentElement.setAttribute("data-theme","dark");addEventListener("DOMContentLoaded",function(){var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content","${DARK_THEME_COLOR}")})}}catch(e){}`;

export function currentTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

function paint(theme: Theme): void {
  if (theme === "dark") document.documentElement.setAttribute("data-theme", "dark");
  else document.documentElement.removeAttribute("data-theme");
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function setTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Private window or blocked storage: the choice lasts until the page reloads.
  }
  paint(theme);
}

/** For useSyncExternalStore: follows changes made here and in other tabs. */
export function subscribeToTheme(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) paint(event.newValue === "dark" ? "dark" : "light");
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
