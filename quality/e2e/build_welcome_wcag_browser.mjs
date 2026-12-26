// Chromium WCAG/RTL/keyboard regression bundle for the ACTUAL DoğruAdres
// WelcomePage sections, Footer, and HtmlLangSetter React components (#242, #375).
// Only next/link and next/navigation are isolated for browser mounting.
// This is a component accessibility regression, not full Next.js SSR or AT acceptance.
import { build } from "esbuild";
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.RUNNER_TEMP) {
  throw new Error("A task-isolated GitHub Actions RUNNER_TEMP is required");
}

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const storefront = join(repo, "apps", "storefront");
const output = join(process.env.RUNNER_TEMP, "da-welcome-wcag-browser.js");

const entry = [
  'import React from "react";',
  'import { createRoot } from "react-dom/client";',
  'import { HtmlLangSetter } from "./src/components/atoms/HtmlLangSetter/HtmlLangSetter";',
  'import { SkipToMainContent, MainContentTarget } from "./src/components/atoms/SkipToMainContent/SkipToMainContent";',
  'import { WelcomeHero, TargetAudienceSection, IntegratedSolutionsSection, HowItWorksSection, TrustAndFaqSection } from "./src/components/sections/WelcomePage";',
  'import { Footer } from "./src/components/organisms/Footer/Footer";',
  'import { LoginClient } from "./src/app/[locale]/(auth)/login/LoginClient";',
  'import { RegisterClient } from "./src/app/[locale]/(auth)/register/RegisterClient";',
  'import VerifyEmailPage from "./src/app/[locale]/auth/verify-email/page";',
  'import { ForgotPasswordForm } from "./src/components/molecules/ForgotPasswordForm/ForgotPasswordForm";',
  'import { __setMockPath } from "next/navigation";',
  'const mount = document.getElementById("welcome-test-root");',
  'if (!mount) throw new Error("Test mount #welcome-test-root not found");',
  'const root = createRoot(mount);',
  'function App() {',
  '  return React.createElement(React.Fragment, null,',
  '    React.createElement(SkipToMainContent, null),',
  '    React.createElement(HtmlLangSetter, null),',
  '    React.createElement(MainContentTarget, null,',
  '      React.createElement("main", { "data-testid": "welcome-page-main" },',
  '        React.createElement(WelcomeHero, null),',
  '        React.createElement(TargetAudienceSection, null),',
  '        React.createElement(IntegratedSolutionsSection, null),',
  '        React.createElement(HowItWorksSection, null),',
  '        React.createElement(TrustAndFaqSection, null)',
  '      )',
  '    ),',
  '    React.createElement(Footer, null)',
  '  );',
  '}',
  'window.__daRenderWelcome = (path = "/tr") => {',
  '  __setMockPath(path);',
  '  root.render(React.createElement(App));',
  '};',
  'window.__daRenderWelcome("/tr");',
  'const authViews = { login: LoginClient, register: RegisterClient, verify: VerifyEmailPage, forgot: ForgotPasswordForm };',
  'window.__daRenderAuth = (path, view) => { __setMockPath(path); const Component = authViews[view]; if (!Component) throw new Error("Unknown auth test view: " + view); root.render(React.createElement(Component)); };',
  'window.fetch = async (input, init = {}) => {',
  '  const url = new URL(String(input), window.location.origin);',
  '  const method = String(init.method || "GET").toUpperCase();',
  '  if (url.pathname === "/personal/session" && method === "GET") return new Response("{}", { status: 401, headers: { "content-type": "application/json" } });',
  '  if (url.pathname === "/personal/lock" && method === "GET") return new Response("{}", { status: 401, headers: { "content-type": "application/json" } });',
  '  if (url.pathname === "/auth/verify-email" && method === "GET") return new Response(JSON.stringify({ ok: true, status: "pending" }), { status: 200, headers: { "content-type": "application/json" } });',
  '  if (url.pathname === "/auth/verify-email" && method === "POST") return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });',
  '  return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });',
  '};',
].join("\n");

const nextNavigationStub = `
let currentPath = "/tr";
const listeners = new Set();
export function __setMockPath(p) {
  currentPath = p;
  for (const fn of listeners) fn();
}
import { useEffect, useState } from "react";
export function usePathname() {
  const [p, setP] = useState(currentPath);
  useEffect(() => {
    const update = () => setP(currentPath);
    listeners.add(update);
    update();
    return () => listeners.delete(update);
  }, []);
  return p;
}
export function useSearchParams() { return { get: (name) => name === "token" ? "synthetic-verification-token" : null }; }
export function useParams() {
  const m = currentPath.match(/^\\/([a-z]{2})(?:\\/|$)/i);
  return { locale: m ? m[1] : "tr" };
}
export function useRouter() { return { push: () => {}, replace: () => {} }; }
export function redirect() {}
`;

const nextLinkStub = `
import React from "react";
export default function Link({ href, children, ...props }) {
  return React.createElement("a", { href, ...props }, children);
}
`;

const isolatedNext = {
  name: "welcome-wcag-next-isolation",
  setup(plugin) {
    plugin.onResolve({ filter: /customer-password-reset/ }, () => ({
      path: "password-reset-stub",
      namespace: "welcome-password-reset-stub",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "welcome-password-reset-stub" }, () => ({
      contents: 'export async function sendResetPasswordEmail() { return { success: true, error: null }; }',
      loader: "js",
      resolveDir: storefront,
    }));
    plugin.onResolve({ filter: /^@\// }, (args) => {
      // Plugin onResolve results are final paths; esbuild does not apply its
      // normal extension/index probing after this callback. Resolve the same
      // TypeScript candidates the application import convention expects.
      const target = resolve(storefront, "src", args.path.slice(2));
      const extensions = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".json"];
      const candidates = [
        target,
        ...extensions.map((extension) => target + extension),
        ...extensions.map((extension) => join(target, "index" + extension)),
      ];
      const isFile = (candidate) => {
        try {
          return statSync(candidate).isFile();
        } catch {
          return false;
        }
      };
      const resolvedPath = candidates.find(isFile);
      if (!resolvedPath) {
        return { errors: [{ text: "Unable to resolve Storefront alias: " + args.path }] };
      }
      return { path: resolvedPath };
    });
    plugin.onResolve({ filter: /^next\/navigation$/ }, () => ({
      path: "next-navigation-stub",
      namespace: "welcome-next-stub",
    }));
    plugin.onResolve({ filter: /^next\/link$/ }, () => ({
      path: "next-link-stub",
      namespace: "welcome-next-stub",
    }));
    plugin.onLoad({ filter: /.*/, namespace: "welcome-next-stub" }, (args) => ({
      contents: args.path === "next-navigation-stub" ? nextNavigationStub : nextLinkStub,
      loader: "js",
      resolveDir: storefront,
    }));
  },
};

await build({
  absWorkingDir: storefront,
  stdin: {
    contents: entry,
    resolveDir: storefront,
    sourcefile: "welcome-wcag-browser-entry.tsx",
    loader: "tsx",
  },
  outfile: output,
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "chrome120",
  jsx: "automatic",
  define: {
    "process.env": JSON.stringify({ NODE_ENV: "test", NEXT_PUBLIC_MEDUSA_BACKEND_URL: "https://api.example.invalid", NEXT_PUBLIC_BASE_URL: "https://store.example.invalid" }),
  },
  plugins: [isolatedNext],
  logLevel: "warning",
});

console.log("BROWSER BUNDLE: " + output);
console.log("SCOPE: Real WelcomePage + Footer + HtmlLangSetter in Chromium; mocked next/navigation & next/link.");
