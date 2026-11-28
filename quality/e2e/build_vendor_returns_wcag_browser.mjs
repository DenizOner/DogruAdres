// Chromium WCAG 2.2 AA & keyboard regression bundle for the ACTUAL Vendor
// Returns Management React page & ReturnDetailModal (#242, #374).
// Only @medusajs/ui, @medusajs/icons, @mercurjs/dashboard-sdk, and HTTP fetches are mocked.
// Not full authenticated Vendor server, DB, or live screen-reader AT acceptance.
import { build } from "esbuild";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.RUNNER_TEMP) {
  throw new Error("A task-isolated GitHub Actions RUNNER_TEMP is required");
}

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const vendor = join(repo, "apps", "vendor");
const output = join(process.env.RUNNER_TEMP, "da-vendor-returns-wcag-browser.js");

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
  'import VendorReturnsPage from "./src/routes/returns/page";',
  'const mount = document.getElementById("vendor-returns-wcag-root");',
  'if (!mount) throw new Error("Mount #vendor-returns-wcag-root not found");',
  'const root = createRoot(mount);',
  'window.__daRenderVendorReturns = () => root.render(React.createElement(VendorReturnsPage));',
].join("\n");

const uiShell = `
import React from "react";
const simple = (tag) => ({ children, className, role, "aria-live": ariaLive }) =>
  React.createElement(tag, { className, role, "aria-live": ariaLive }, children);
export const Container = simple("section");
export const Text = simple("span");
export const Badge = simple("span");
export const Alert = ({ children, className, role = "alert", "aria-live": ariaLive, variant }) =>
  React.createElement("div", { className, role, "aria-live": ariaLive, "data-variant": variant }, children);
export const Heading = ({ children, level = "h2", className, id }) =>
  React.createElement(level, { className, id }, children);
export const Label = ({ children, htmlFor, className }) =>
  React.createElement("label", { htmlFor, className }, children);
export const Input = React.forwardRef((props, ref) =>
  React.createElement("input", { ...props, ref })
);
export const Button = React.forwardRef(({ children, type = "button", disabled, onClick, className, "aria-label": ariaLabel, variant, size }, ref) =>
  React.createElement("button", { ref, type, disabled, onClick, className, "aria-label": ariaLabel }, children)
);
`;

const iconsShell = `
import React from "react";
const icon = (name) => ({ className }) =>
  React.createElement("span", { "aria-hidden": "true", "data-icon": name, className });
export const ArrowUturnLeft = icon("arrow-uturn-left");
export const MagnifyingGlass = icon("magnifying-glass");
export const Funnel = icon("funnel");
export const Eye = icon("eye");
export const InformationCircle = icon("information-circle");
export const XMark = icon("x-mark");
export const Check = icon("check");
export const ChatBubble = icon("chat-bubble");
`;

const dashboardSdkShell = `
export const defineRouteConfig = (config) => config;
`;

const isolatedPresentation = {
  name: "vendor-returns-wcag-synthetic-ui",
  setup(plugin) {
    plugin.onResolve({ filter: /^@medusajs\/ui$/ }, () => ({
      path: "isolated-vendor-ui",
      namespace: "vendor-returns-ui",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "vendor-returns-ui" }, () => ({
      contents: uiShell,
      loader: "tsx",
      resolveDir: vendor,
    }));
    plugin.onResolve({ filter: /^@medusajs\/icons$/ }, () => ({
      path: "isolated-vendor-icons",
      namespace: "vendor-returns-icons",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "vendor-returns-icons" }, () => ({
      contents: iconsShell,
      loader: "tsx",
      resolveDir: vendor,
    }));
    plugin.onResolve({ filter: /^@mercurjs\/dashboard-sdk$/ }, () => ({
      path: "isolated-dashboard-sdk",
      namespace: "vendor-returns-sdk",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "vendor-returns-sdk" }, () => ({
      contents: dashboardSdkShell,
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
    sourcefile: "vendor-returns-wcag-browser-entry.tsx",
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
