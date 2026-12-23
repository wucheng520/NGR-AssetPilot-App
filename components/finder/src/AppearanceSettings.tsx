import React, { useState } from "react";
import { Check, Moon, Sun } from "lucide-react";
import { setTheme, useTheme, type Theme } from "./theme";
import "./theme.css";

export function AppearanceSettings() {
  const theme = useTheme();
  const [saved, setSaved] = useState(true);
  return <section className="appearance-settings" aria-labelledby="appearance-heading">
    <div className="appearance-heading">
      <h3 id="appearance-heading">外观</h3>
    </div>
    <div className="appearance-choices" role="group" aria-label="界面主题">
      {(["light", "dark"] as Theme[]).map(value => {
        const light = value === "light";
        const Icon = light ? Sun : Moon;
        return <button type="button" key={value} className="appearance-choice"
          aria-label={light ? "浅色主题" : "深色主题"} aria-pressed={theme === value}
          onClick={() => setSaved(setTheme(value))}>
          <span className={`appearance-preview ${value}`} aria-hidden="true">
            <span className="appearance-preview-rail"><i /><i /><i /></span>
            <span className="appearance-preview-main"><i /><span><i /><i /><i /></span></span>
          </span>
          <span className="appearance-choice-title"><Icon size={17} />
            <strong>{light ? "浅色" : "深色"}</strong>
            {theme === value && <Check size={17} aria-hidden="true" />}
          </span>
        </button>;
      })}
    </div>
    {!saved && <p className="appearance-note" role="status">无法保存主题偏好。</p>}
  </section>;
}
