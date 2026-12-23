import logo from "./assets/lingtu-search.png";
import "./brand.css";

/** One shared product mark for the desktop, team workspace and share pages. */
export function AppLogo({ size = 40 }: { size?: number }) {
  return (
    <img
      className="app-logo"
      src={logo}
      width={size}
      height={size}
      alt="快速找界面 · 灵兔"
      title="快速找界面 · 灵兔"
      draggable={false}
    />
  );
}
