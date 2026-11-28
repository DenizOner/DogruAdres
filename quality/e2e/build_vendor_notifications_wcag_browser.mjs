// Chromium WCAG 2.2 AA & keyboard regression bundle for the ACTUAL Vendor
// Notification Preferences React page (#242, #373).
// Only @medusajs/ui and HTTP fetches are mocked.
// Not full authenticated Vendor server, DB, or AT acceptance.
import { build } from "esbuild";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.RUNNER_TEMP) {
  throw new Error("A task-isolated GitHub Actions RUNNER_TEMP is required");
}

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const vendor = join(repo, "apps", "vendor");
const output = join(process.env.RUNNER_TEMP, "da-vendor-notifications-wcag-browser.js");

const entry = [
  'import React from "react";',
  'import { createRoot } from "react-dom/client";',
  'import i18next from "i18next";',
  'import { initReactI18next } from "react-i18next";',
  'import tr from "./src/i18n/tr.json";',
  'i18next.use(initReactI18next).init({',
  '  lng: "tr",',
  '  fallbackLng: "tr",',
  '  resources: { tr: { translation: tr } },',
  '  interpolation: { escapeValue: false },',
  '  initImmediate: false,',
  '});',
  'import VendorNotificationPreferencesSettingsPage from "./src/routes/settings/notifications/page";',
  'const mount = document.getElementById("vendor-wcag-root");',
  'if (!mount) throw new Error("Mount #vendor-wcag-root not found");',
  'const root = createRoot(mount);',
  'window.__daRenderVendorNotifications = () => root.render(React.createElement(VendorNotificationPreferencesSettingsPage));',
].join("\n");

const uiShell = `
import React from "react";
const simple = (tag) => ({ children, className, role, "aria-live": ariaLive }) =>
  React.createElement(tag, { className, role, "aria-live": ariaLive }, children);
export const Container = simple("section");
export const Text = simple("span");
export const Badge = simple("span");
export const Heading = ({ children, level = "h2", className }) =>
  React.createElement(level, { className }, children);
export const Button = ({ children, type = "button", disabled, onClick, className }) =>
  React.createElement("button", { type, disabled, onClick, className }, children);
`;

const isolatedPresentation = {
  name: "vendor-notifications-wcag-synthetic-ui",
  setup(plugin) {
    plugin.onResolve({ filter: /^@medusajs\/ui$/ }, () => ({
      path: "isolated-vendor-ui",
      namespace: "vendor-notifications-ui",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "vendor-notifications-ui" }, () => ({
      contents: uiShell,
      loader: "tsx",
      resolveDir: vendor,
    }));
  },
};

await build({
  absWorkingDir: vendor,
  stdin: {
    contents: entry,
    resolveDir: vendor,
    sourcefile: "vendor-notifications-wcag-browser-entry.tsx",
    loader: "tsx",
  },
  outfile: output,
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "chrome120",
  jsx: "automatic",
  define: { "process.env": JSON.stringify({ NODE_ENV: "test" }) },
  plugins: [isolatedPresentation],
});
