// Chromium WCAG 2.2 AA & keyboard regression bundle for the ACTUAL Admin
// Organizations and Stores management React pages (#242, #373).
// Only @medusajs/ui, @medusajs/icons, and HTTP fetches are mocked.
// Not full authenticated Admin server, DB, or AT acceptance.
import { build } from "esbuild";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.RUNNER_TEMP) {
  throw new Error("A task-isolated GitHub Actions RUNNER_TEMP is required");
}

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const admin = join(repo, "apps", "admin");
const output = join(process.env.RUNNER_TEMP, "da-admin-org-stores-wcag-browser.js");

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
  'import OrganizationsPage from "./src/routes/organizations/page";',
  'import StoresPage from "./src/routes/stores/page";',
  'const mount = document.getElementById("admin-org-stores-wcag-root");',
  'if (!mount) throw new Error("Mount #admin-org-stores-wcag-root not found");',
  'const root = createRoot(mount);',
  'window.__daRenderAdminOrgs = () => root.render(React.createElement(OrganizationsPage));',
  'window.__daRenderAdminStores = () => root.render(React.createElement(StoresPage));',
].join("\n");

const uiShell = `
import React from "react";
const simple = (tag) => ({ children, className, role, "aria-live": ariaLive }) =>
  React.createElement(tag, { className, role, "aria-live": ariaLive }, children);
export const Container = simple("section");
export const Text = simple("span");
export const Badge = simple("span");
export const Alert = ({ children, className, role = "alert", variant }) =>
  React.createElement("div", { className, role, "data-variant": variant }, children);
export const Heading = ({ children, level = "h2", className, id }) =>
  React.createElement(level, { className, id }, children);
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
export const Buildings = icon("buildings");
export const BuildingStorefront = icon("building-storefront");
export const CheckCircle = icon("check-circle");
export const XCircle = icon("x-circle");
export const ArrowPath = icon("arrow-path");
export const Eye = icon("eye");
export const ExclamationCircle = icon("exclamation-circle");
`;

const isolatedPresentation = {
  name: "admin-org-stores-wcag-synthetic-ui",
  setup(plugin) {
    plugin.onResolve({ filter: /^@medusajs\/ui$/ }, () => ({
      path: "isolated-admin-ui",
      namespace: "admin-org-stores-ui",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "admin-org-stores-ui" }, () => ({
      contents: uiShell,
      loader: "tsx",
      resolveDir: admin,
    }));
    plugin.onResolve({ filter: /^@medusajs\/icons$/ }, () => ({
      path: "isolated-admin-icons",
      namespace: "admin-org-stores-icons",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "admin-org-stores-icons" }, () => ({
      contents: iconsShell,
      loader: "tsx",
      resolveDir: admin,
    }));
  },
};

await build({
  absWorkingDir: admin,
  stdin: {
    contents: entry,
    resolveDir: admin,
    sourcefile: "admin-org-stores-wcag-browser-entry.tsx",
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
