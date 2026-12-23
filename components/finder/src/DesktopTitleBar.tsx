import { useEffect } from "react";
import { useTheme, type Theme } from "./theme";
import "./titlebar.css";

const titleBarAvailable = () =>
  window.quickUI?.windowChrome?.titleBar === true;

/**
 * The native window controls are painted by Electron's titleBarOverlay. This
 * strip only provides the draggable, theme-coloured surface behind them and is
 * intentionally absent in browsers and non-Windows hosts.
 */
export function DesktopTitleBar() {
  const theme = useTheme();
  const available = titleBarAvailable();

  useEffect(() => {
    if (!available) return;
    document.documentElement.classList.add("has-desktop-titlebar");
    return () => document.documentElement.classList.remove("has-desktop-titlebar");
  }, [available]);

  useEffect(() => {
    if (!available) return;
    const update = (value: Theme) =>
      window.quickUI.setWindowTheme?.(value).catch(() => {});
    void update(theme);
  }, [available, theme]);

  if (!available) return null;
  return (
    <div className="desktop-titlebar">
      <span className="desktop-titlebar-name">快速找界面</span>
    </div>
  );
}
