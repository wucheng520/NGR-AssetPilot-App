import { _electron as electron, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "quick-native-theme-"));
const env = { ...process.env, QUICK_UI_USER_DATA: root };
delete env.ELECTRON_RUN_AS_NODE;
delete env.QUICK_UI_LIBRARY_PATH;
delete env.QUICK_UI_MODEL_PATH;
const app = await electron.launch({
  ...(process.env.QUICK_TEST_EXE
    ? { executablePath: process.env.QUICK_TEST_EXE }
    : { args: [path.resolve(".")] }),
  env,
});
try {
  const page = await app.firstWindow();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.evaluate(() => localStorage.setItem("quick-interface.theme", "dark"));
  await page.reload();
  await page.locator(".seek-search").waitFor();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light", { timeout: 2500 });
  await expect(page.locator(".seek-work")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const setup = page.getByRole("dialog", { name: "选择资料库" });
  if (await setup.isVisible()) await setup.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByTitle("设置", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "设置与本地 AI" });
  await expect(settings).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(settings.getByRole("heading", { name: "外观", exact: true })).toHaveCount(0);
  console.log("Desktop starts in the light palette even with an older dark preference.");
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close();
}
