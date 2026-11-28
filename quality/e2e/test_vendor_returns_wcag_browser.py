"""Chromium WCAG 2.2 AA & keyboard regression tests for the ACTUAL Vendor
Returns Management page & ReturnDetailModal (#242, #374).

Only @medusajs/ui, @medusajs/icons, @mercurjs/dashboard-sdk, and HTTP fetches are mocked.
Not full Vendor server, DB, or live screen-reader AT acceptance.
"""
import os
import subprocess
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright


class VendorReturnsWcagChromiumTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runner_temp = os.environ.get("RUNNER_TEMP")
        if not runner_temp:
            raise AssertionError("Isolated GitHub Actions RUNNER_TEMP is required")
        cls.bundle = Path(runner_temp) / "da-vendor-returns-wcag-browser.js"
        repo = Path(__file__).resolve().parents[2]
        builder = repo / "quality/e2e/build_vendor_returns_wcag_browser.mjs"
        result = subprocess.run(
            ["node", str(builder)],
            cwd=repo,
            env=os.environ.copy(),
            text=True,
            capture_output=True,
            timeout=90,
            check=False,
        )
        if result.returncode != 0:
            raise AssertionError(
                "Building Vendor returns WCAG bundle failed: "
                + (result.stderr or result.stdout)[-1300:]
            )
        if not cls.bundle.is_file():
            raise AssertionError("Vendor returns WCAG bundle missing after build")

    def setUp(self):
        self.pw = sync_playwright().start()
        self.browser = None
        self.page = None
        self.errors = []
        try:
            self.browser = self.pw.chromium.launch(headless=True)
            self.page = self.browser.new_page(locale="tr-TR")
            self.page.on("pageerror", lambda err: self.errors.append(str(err)))
            self.page.route("**/*", lambda route: route.abort())
            self.page.set_content(
                '<!doctype html><html lang="tr"><body>'
                '<div id="vendor-returns-wcag-root"></div>'
                '</body></html>'
            )
            self.page.evaluate("""() => {
              window.__daUnauthorized = false;
              window.fetch = async (url, options = {}) => {
                const path = String(url).split("?")[0];
                const method = (options.method || "GET").toUpperCase();
                if (path === "/personal/session" && method === "GET") {
                  if (window.__daUnauthorized) {
                    return { ok: false, status: 401, json: async () => ({}) };
                  }
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({ csrf_token: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
                  };
                }
                if (path === "/personal/organizations" && method === "GET") {
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                      organizations: [{ id: "org-1", name: "Örnek Otomotiv A.Ş.", role: "owner", status: "approved" }],
                    }),
                  };
                }
                if (path === "/organization/stores" && method === "GET") {
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                      stores: [{ id: "seller-1", name: "Örnek Parça" }],
                    }),
                  };
                }
                if (path === "/organization/return-requests" && method === "GET") {
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                      return_requests: [
                        {
                          id: "ret-1",
                          order_id: "ord-1",
                          order_display_id: "ORD-1001",
                          buyer_organization_id: "buyer-org-1",
                          buyer_organization_name: "Alıcı Filo A.Ş.",
                          status: "requested",
                          created_at: "2026-11-28T10:00:00Z",
                          updated_at: "2026-11-28T10:00:00Z",
                          total_refund_amount: 125000,
                          currency_code: "TRY",
                          items: [
                            {
                              id: "item-1",
                              title: "Fren Balatası Seti",
                              quantity: 2,
                              reason_id: "defective",
                              unit_price: 62500,
                            },
                          ],
                          review_notes: [],
                        },
                      ],
                    }),
                  };
                }
                throw new Error("Unexpected synthetic fetch: " + method + " " + path);
              };
            }""")
            self.page.add_script_tag(path=str(self.bundle))
        except Exception as error:
            if self.page is not None:
                self.page.close()
            if self.browser is not None:
                self.browser.close()
            self.pw.stop()
            raise AssertionError(
                "Vendor returns WCAG bundle failed: " + str(error) + "; page errors: " + repr(self.errors)
            ) from error

    def tearDown(self):
        try:
            if self.page is not None:
                self.page.close()
            if self.browser is not None:
                self.browser.close()
        finally:
            self.pw.stop()

    def test_returns_table_and_modal_focus_trap_escape(self):
        self.page.evaluate("window.__daRenderVendorReturns()")
        self.page.locator('table[role="table"]').wait_for(state="visible", timeout=5000)

        detail_btn = self.page.locator('table[role="table"] tbody button').first
        detail_btn.focus()
        detail_btn.click()

        dialog = self.page.locator('[role="dialog"][aria-modal="true"]')
        dialog.wait_for(state="visible", timeout=5000)
        self.assertEqual(dialog.get_attribute("aria-labelledby"), "return-modal-title")

        self.page.wait_for_function(
            '() => { const d = document.querySelector(\'[role="dialog"]\'); return !!d && d.contains(document.activeElement); }'
        )

        self.page.keyboard.press("Escape")
        dialog.wait_for(state="hidden", timeout=5000)
        self.assertEqual(self.errors, [])

    def test_returns_unauthorized_fails_closed(self):
        self.page.evaluate("() => { window.__daUnauthorized = true; window.__daRenderVendorReturns(); }")
        self.page.locator('[role="alert"]').wait_for(state="visible", timeout=5000)
        self.assertEqual(self.page.locator('table[role="table"]').count(), 0)
        self.assertEqual(self.errors, [])
