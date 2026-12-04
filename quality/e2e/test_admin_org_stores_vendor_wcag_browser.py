"""Chromium WCAG 2.2 AA & keyboard regression tests for the ACTUAL Admin
Organizations/Stores pages and Vendor Notification Preferences page (#242, #373).

The @medusajs/ui / @medusajs/icons shells and HTTP fetches are mocked.
Not full Admin/Vendor server, DB, or live screen-reader AT acceptance.
"""
import os
import re
import subprocess
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class AdminOrgStoresAndVendorWcagChromiumTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        runner_temp = os.environ.get("RUNNER_TEMP")
        if not runner_temp:
            raise AssertionError("Isolated GitHub Actions RUNNER_TEMP is required")
        cls.admin_bundle = Path(runner_temp) / "da-admin-org-stores-wcag-browser.js"
        cls.vendor_bundle = Path(runner_temp) / "da-vendor-notifications-wcag-browser.js"
        repo = Path(__file__).resolve().parents[2]
        for builder, target in [
            (repo / "quality/e2e/build_admin_org_stores_wcag_browser.mjs", cls.admin_bundle),
            (repo / "quality/e2e/build_vendor_notifications_wcag_browser.mjs", cls.vendor_bundle),
        ]:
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
                    f"Building {builder.name} failed: "
                    + (result.stderr or result.stdout)[-1300:]
                )
            if not target.is_file():
                raise AssertionError(f"Bundle missing after build: {target}")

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
                '<div id="admin-org-stores-wcag-root"></div>'
                '<div id="vendor-wcag-root"></div>'
                '</body></html>'
            )
            self.page.evaluate("""() => {
              window.__daVendorUnauthorized = false;
              window.__daVendorPosts = 0;
              window.__daOrgQueueRequests = [];
              window.__daOrgQueueResponses = [];
              window.__daOrgMixedProcessedFixture = false;
              window.fetch = async (url, options = {}) => {
                const path = String(url).split("?")[0];
                const method = (options.method || "GET").toUpperCase();
                if (path === "/personal/session" && method === "GET") {
                  if (window.__daVendorUnauthorized) {
                    return { ok: false, status: 401, json: async () => ({}) };
                  }
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({ csrf_token: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }),
                  };
                }
                if (path === "/platform/organization-applications" && method === "GET") {
                  const params = new URL(String(url), "https://synthetic.invalid").searchParams;
                  const action = params.get("action");
                  const tab = params.get("tab");
                  window.__daOrgQueueRequests.push({ action, tab });
                  if (action !== "review_queue" || (tab !== null && tab !== "processed")
                      || params.getAll("action").length !== 1 || params.getAll("tab").length > 1
                      || [...params.keys()].some((key) => key !== "action" && key !== "tab")) {
                    throw new Error("Unexpected organization queue query: " + params.toString());
                  }
                  const application = (id, legal_name, status) => ({
                    id,
                    applicant_person_id: "person-" + id,
                    business_kind: "legal_company",
                    legal_name,
                    landline_phone: "+902120000000",
                    tax_identifier: "1234567890",
                    declared_activities: ["wholesaler"],
                    primary_activity: "wholesaler",
                    status,
                    version: 1,
                    duplicate_review_required: false,
                    created_at: "2026-11-28T10:00:00Z",
                    updated_at: "2026-11-28T10:00:00Z",
                    has_document: false,
                  });
                  // Model the two approved #556 queues, not a real backend or DB.
                  const processedApplications = [
                    application("org-app-3", "Onaylanan Örnek A.Ş.", "approved"),
                    application("org-app-4", "Reddedilen Örnek A.Ş.", "rejected"),
                    application("org-app-5", "Geri Çekilen Örnek A.Ş.", "withdrawn"),
                    application("org-app-6", "Düzeltme Bekleyen Örnek A.Ş.", "correction_requested"),
                  ];
                  const activeApplications = [
                    application("org-app-1", "Örnek Otomotiv A.Ş.", "submitted"),
                    application("org-app-2", "İncelenen Örnek A.Ş.", "in_review"),
                  ];
                  // Only the dedicated negative test injects an anomalous mixed
                  // response. The normal test still models the real #556 API.
                  const applications = tab === "processed"
                    ? (window.__daOrgMixedProcessedFixture
                        ? [...processedApplications, ...activeApplications]
                        : processedApplications)
                    : activeApplications;
                  return {
                    ok: true,
                    status: 200,
                    json: async () => {
                      window.__daOrgQueueResponses.push({
                        tab, statuses: applications.map((app) => app.status),
                      });
                      return { applications, next_cursor: null };
                    },
                  };
                }
                if (path === "/platform/stores" && method === "GET") {
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                      pending: [
                        {
                          application_id: "store-app-1",
                          seller_id: "seller-1",
                          organization_id: "org-1",
                          organization_name: "Örnek Otomotiv A.Ş.",
                          name: "Örnek Parça",
                          on_hold: false,
                        },
                      ],
                      suspended: [],
                      reconciliation: [],
                      release_pending: [],
                      page: 0,
                      has_more: false,
                    }),
                  };
                }
                if (path === "/platform/store-renames" && method === "GET") {
                  return { ok: true, status: 200, json: async () => ({ pending: [], page: 0, has_more: false }) };
                }
                if (path === "/platform/store-closing-reviews" && method === "GET") {
                  return { ok: true, status: 200, json: async () => ({ candidates: [], page: 0, has_more: false }) };
                }
                if (path === "/platform/store-closings" && method === "GET") {
                  return { ok: true, status: 200, json: async () => ({ candidates: [], page: 0, has_more: false }) };
                }
                if (path === "/personal/notification-preferences" && method === "GET") {
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                      version: 1,
                      mobile_channel: { supported: false, permission_granted: false, reason: "unsupported" },
                      categories: [
                        { id: "security_account", critical: true },
                        { id: "marketing_promotions", critical: false },
                      ],
                      preferences: {
                        security_account: { platform: true, email: "immediate", mobile: false },
                        marketing_promotions: { platform: false, email: "off", mobile: false },
                      },
                    }),
                  };
                }
                if (path === "/personal/notification-preferences" && method === "POST") {
                  window.__daVendorPosts++;
                  return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                      version: 2,
                      mobile_channel: { supported: false, permission_granted: false, reason: "unsupported" },
                      categories: [
                        { id: "security_account", critical: true },
                        { id: "marketing_promotions", critical: false },
                      ],
                      preferences: {
                        security_account: { platform: true, email: "immediate", mobile: false },
                        marketing_promotions: { platform: true, email: "off", mobile: false },
                      },
                    }),
                  };
                }
                throw new Error("Unexpected synthetic fetch: " + method + " " + path);
              };
            }""")
            self.page.add_script_tag(path=str(self.admin_bundle))
            self.page.add_script_tag(path=str(self.vendor_bundle))
        except Exception as error:
            if self.page is not None:
                self.page.close()
            if self.browser is not None:
                self.browser.close()
            self.pw.stop()
            raise AssertionError(
                "Bundle load failed: " + str(error) + "; page errors: " + repr(self.errors)
            ) from error

    def tearDown(self):
        try:
            if self.page is not None:
                self.page.close()
            if self.browser is not None:
                self.browser.close()
        finally:
            self.pw.stop()

    def test_admin_organizations_tablist_and_modal_escape_focus(self):
        self.page.evaluate("window.__daRenderAdminOrgs()")
        self.page.locator('table[aria-label]').wait_for(state="visible", timeout=5000)

        tablist = self.page.locator('[role="tablist"]')
        expect(tablist).to_have_count(1)
        expect(tablist).to_have_accessible_name("Başvuru durum filtreleri")
        tabs = tablist.get_by_role("tab")
        expect(tabs).to_have_count(4)
        names = ("Tüm Başvurular", "Onay Bekleyenler", "İncelemedekiler", "Sonuçlananlar")
        for index, name in enumerate(names):
            # The visible numeric badge is included in the accessible name.
            expect(tabs.nth(index)).to_have_accessible_name(
                re.compile(r"^" + re.escape(name) + r"\s*\d+$")
            )

        rows = self.page.locator("table tbody tr")
        active = ("Örnek Otomotiv A.Ş.", "İncelenen Örnek A.Ş.")
        processed = (
            "Onaylanan Örnek A.Ş.", "Reddedilen Örnek A.Ş.",
            "Geri Çekilen Örnek A.Ş.", "Düzeltme Bekleyen Örnek A.Ş.",
        )

        def assert_selected(index):
            for position in range(4):
                expect(tabs.nth(position)).to_have_attribute(
                    "aria-selected", "true" if position == index else "false"
                )

        def assert_rows(visible, absent):
            expect(rows).to_have_count(len(visible))
            for name in visible:
                expect(rows.get_by_text(name, exact=True)).to_be_visible()
            for name in absent:
                expect(rows.get_by_text(name, exact=True)).to_have_count(0)

        def assert_requests(*expected_tabs):
            self.assertEqual(
                self.page.evaluate("window.__daOrgQueueRequests"),
                [{"action": "review_queue", "tab": tab} for tab in expected_tabs],
            )

        assert_selected(0)
        assert_rows(active, processed)
        assert_requests(None)

        tabs.nth(1).click()
        assert_selected(1)
        assert_rows(active[:1], active[1:] + processed)
        assert_requests(None)

        tabs.nth(2).focus()
        tabs.nth(2).press("Enter")
        assert_selected(2)
        assert_rows(active[1:], active[:1] + processed)
        assert_requests(None)

        tabs.nth(3).focus()
        tabs.nth(3).press("Enter")
        assert_selected(3)
        assert_rows(processed, active)
        assert_requests(None, "processed")

        tabs.nth(0).click()
        assert_selected(0)
        assert_rows(active, processed)
        assert_requests(None, "processed", None)

        review_btn = rows.filter(has_text=active[0]).get_by_role("button")
        review_btn.focus()
        review_btn.click()

        dialog = self.page.locator('[role="dialog"][aria-modal="true"]')
        dialog.wait_for(state="visible", timeout=5000)
        self.assertEqual(dialog.get_attribute("aria-labelledby"), "review-modal-title")
        expect(dialog).to_have_accessible_name(active[0])
        self.page.wait_for_function(
            '() => { const d = document.querySelector(\'[role="dialog"]\'); return !!d && d.contains(document.activeElement); }'
        )

        self.page.keyboard.press("Escape")
        dialog.wait_for(state="hidden", timeout=5000)
        expect(review_btn).to_be_focused()
        self.assertEqual(self.errors, [])

    def test_admin_organizations_processed_filter_rejects_mixed_response(self):
        # Deliberately violate the backend queue contract in this negative
        # scenario to exercise the real frontend filter independently of it.
        self.page.evaluate("window.__daOrgMixedProcessedFixture = true")
        self.page.evaluate("window.__daRenderAdminOrgs()")
        rows = self.page.locator("table tbody tr")
        expect(rows).to_have_count(2)
        expect(rows.get_by_text("Örnek Otomotiv A.Ş.", exact=True)).to_be_visible()
        expect(rows.get_by_text("İncelenen Örnek A.Ş.", exact=True)).to_be_visible()

        processed_tab = self.page.get_by_role(
            "tab", name=re.compile(r"^Sonuçlananlar\s*\d+$")
        )
        processed_tab.click()
        expect(processed_tab).to_have_attribute("aria-selected", "true")
        expect(rows).to_have_count(4)
        for name in (
            "Onaylanan Örnek A.Ş.", "Reddedilen Örnek A.Ş.",
            "Geri Çekilen Örnek A.Ş.", "Düzeltme Bekleyen Örnek A.Ş.",
        ):
            expect(rows.get_by_text(name, exact=True)).to_be_visible()
        for name in ("Örnek Otomotiv A.Ş.", "İncelenen Örnek A.Ş."):
            expect(rows.get_by_text(name, exact=True)).to_have_count(0)

        self.assertEqual(
            self.page.evaluate("window.__daOrgQueueRequests"),
            [{"action": "review_queue", "tab": None},
             {"action": "review_queue", "tab": "processed"}],
        )
        # Prove the real application consumed a deliberately mixed response,
        # not just a backend-filtered response that could mask a missing UI filter.
        self.assertEqual(
            self.page.evaluate("window.__daOrgQueueResponses"),
            [{"tab": None, "statuses": ["submitted", "in_review"]},
             {"tab": "processed", "statuses": [
                 "approved", "rejected", "withdrawn", "correction_requested",
                 "submitted", "in_review",
             ]}],
        )
        self.assertEqual(self.errors, [])

    def test_admin_stores_tablist_and_accessible_tables(self):
        self.page.evaluate("window.__daRenderAdminStores()")
        self.page.locator('table[aria-label]').first.wait_for(state="visible", timeout=5000)

        tabs = self.page.locator('[role="tab"]')
        self.assertEqual(tabs.count(), 4)
        self.assertEqual(tabs.nth(0).get_attribute("aria-selected"), "true")

        tabs.nth(2).click()
        self.assertEqual(tabs.nth(2).get_attribute("aria-selected"), "true")
        tabs.nth(3).click()
        self.assertEqual(tabs.nth(3).get_attribute("aria-selected"), "true")
        self.assertEqual(self.errors, [])

    def test_vendor_notifications_wcag_table_and_unauthorized_fail_closed(self):
        self.page.evaluate("window.__daRenderVendorNotifications()")
        self.page.locator("table").wait_for(state="visible", timeout=5000)

        self.assertEqual(self.page.locator("h1").count(), 1)
        checkboxes = self.page.locator('table input[type="checkbox"]')
        self.assertGreaterEqual(checkboxes.count(), 4)
        self.assertTrue(checkboxes.nth(0).is_disabled())

        marketing_cb = checkboxes.nth(2)
        self.assertFalse(marketing_cb.is_disabled())
        marketing_cb.focus()
        self.page.keyboard.press("Space")
        self.assertTrue(marketing_cb.is_checked())

        self.page.locator("#vendor-wcag-root button").first.click()
        self.page.locator('[role="status"]').wait_for(state="visible", timeout=5000)
        self.assertEqual(self.page.evaluate("window.__daVendorPosts"), 1)
        self.assertEqual(self.errors, [])
