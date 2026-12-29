/* eslint-disable @typescript-eslint/no-explicit-any */
import vm from "node:vm"
import { organizationConsoleHtml, personalConsoleHtml, platformConsoleHtml } from "../../../shared/composition/html"
import { organizationConsoleScripts, scriptApiClient, scriptVehicles } from "../../../shared/composition/scripts"

type DiagnosticScenarioDetails = Record<string, unknown>;
const reportTestContext = (details: DiagnosticScenarioDetails): void => {
  const diagnostics = (globalThis as typeof globalThis & { __DA_TEST_DIAGNOSTICS__?: { reportTestContext: (testContext: unknown, details: DiagnosticScenarioDetails) => unknown } }).__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") throw new Error("Shared test diagnostics adapter is not installed.");
  diagnostics.reportTestContext(null, details);
};
describe("Organization Console — Company Vehicles Panel & Detail Card (#631, #482)", () => {
  it("renders vehicle panel ONLY in organizationConsoleHtml, never in personal or platform", () => {
    const observed = {
      organizationPanel: organizationConsoleHtml.includes('id="company-vehicles-panel"'),
      searchControl: organizationConsoleHtml.includes('id="company-vehicles-search"'),
      vehicleList: organizationConsoleHtml.includes('id="company-vehicles-list"'),
      detailCard: organizationConsoleHtml.includes('id="company-vehicle-detail-card"'),
      vehicleForm: organizationConsoleHtml.includes('id="company-vehicle-form"'),
      scriptLoader: organizationConsoleScripts.includes("loadCompanyVehicles"),
      personalPanelAbsent: !personalConsoleHtml.includes('id="company-vehicles-panel"'),
      platformPanelAbsent: !platformConsoleHtml.includes('id="company-vehicles-panel"'),
    };
    reportTestContext({
      scenario: { name: "Company vehicle panel exists only in organization console", contract: "workspace access boundary" },
      initialState: { companyVehiclePanelIsOrganizationOnly: true },
      inputData: { requiredOrganizationMarkers: ['id="company-vehicles-panel"', 'id="company-vehicles-search"', 'id="company-vehicles-list"', 'id="company-vehicle-detail-card"', 'id="company-vehicle-form"'], forbiddenPersonalAndPlatformMarker: 'id="company-vehicles-panel"' },
      intermediateGateResults: Object.entries(observed).map(([gate, actual]) => ({ gate, expected: true, actual, status: actual ? "PASS" : "FAIL" })),
      expected: { organizationPanel: true, searchControl: true, vehicleList: true, detailCard: true, vehicleForm: true, scriptLoader: true, personalPanelAbsent: true, platformPanelAbsent: true },
      actual: observed,
    });

    expect(organizationConsoleHtml).toContain('id="company-vehicles-panel"')
    expect(organizationConsoleHtml).toContain('id="company-vehicles-search"')
    expect(organizationConsoleHtml).toContain('id="company-vehicles-list"')
    expect(organizationConsoleHtml).toContain('id="company-vehicle-detail-card"')
    expect(organizationConsoleHtml).toContain('id="company-vehicle-form"')
    expect(organizationConsoleScripts).toContain("loadCompanyVehicles")
    expect(personalConsoleHtml).not.toContain('id="company-vehicles-panel"')
    expect(platformConsoleHtml).not.toContain('id="company-vehicles-panel"')
  })

  it("uses server-authorized archive capability and clears state on org switch", async () => {
    const elements = new Map<string, any>()
    const makeEl = (id = "") => {
      const node: any = {
        id,
        hidden: false,
        disabled: false,
        value: "",
        textContent: "",
        children: [] as any[],
        style: {},
        className: "",
        ariaBusy: "",
        replaceChildren(...args: any[]) {
          this.children = args
        },
        append(...args: any[]) {
          this.children.push(...args)
        },
        reset() {
          this.value = ""
        },
        focus() {},
      }
      return node
    }
    const getEl = (id: string) => {
      if (!elements.has(id)) elements.set(id, makeEl(id))
      return elements.get(id)
    }

    let currentOrg = "daorg_1"
    let organizationRequest = 1
    const apiCalls: Array<{ path: string; method?: string }> = []
    let createAllowed = false
    let updateAllowed = false
    let deleteAllowed = false
    const vehiclesByOrg: Record<string, any[]> = {
      daorg_1: [
        {
          id: "daveh_1",
          organization_id: "daorg_1",
          plate: "34-ABC-123",
          plate_key: "34ABC123",
          vin: "WVWZZZ1JZXW000001",
          vin_key: "WVWZZZ1JZXW000001",
          make: "VW",
          model: "Caddy",
          model_year: 2022,
          label: "Filo 1",
          created_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      daorg_2: [],
    }

    const context: Record<string, any> = {
      el: getEl,
      document: {
        hidden: false,
        getElementById: getEl,
        createElement: (tag: string) => makeEl(tag),
      },
      viewEpoch: 1,
      get currentOrg() {
        return currentOrg
      },
      set currentOrg(v: string) {
        currentOrg = v
      },
      get organizationRequest() {
        return organizationRequest
      },
      set organizationRequest(v: number) {
        organizationRequest = v
      },
      api: async (path: string, opts?: any) => {
        apiCalls.push({ path, method: opts?.method })
        if (path.startsWith("/organization/vehicles?organization=")) {
          const orgId = decodeURIComponent(path.split("=")[1])
          return {
            vehicles: vehiclesByOrg[orgId] || [],
            permissions: {
              vehicle_create: createAllowed,
              vehicle_update: updateAllowed,
              vehicle_delete: deleteAllowed,
            },
          }
        }
        return {}
      },
      clearCompanyLauncher: () => {},
      clearNotifications: () => {},
      clearPendingInvitations: () => {},
      clearMemberships: () => {},
      clearOrganizationStores: () => {},
      clearPrivateClosingEmailLink: () => {},
      status: () => {},
    }

    // Run scriptVehicles in the prepared context
    const vmCtx = vm.createContext(context)
    vm.runInContext(
      `${scriptVehicles}\nthis.__test = { loadCompanyVehicles, clearCompanyVehicles, openVehicleDetail, openVehicleForm, renderCompanyVehicles, syncVehicleCapabilityUi, vehicleItems: () => vehicleItems };`,
      vmCtx
    )

    await vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "member")
    expect(apiCalls[0].path).toBe("/organization/vehicles?organization=daorg_1")
    expect(getEl("company-vehicles-list").children).toHaveLength(1)

    // A separator-only query must not match the punctuation in the display plate.
    getEl("company-vehicles-search").value = "-"
    vmCtx.__test.renderCompanyVehicles()
    expect(getEl("company-vehicles-list").children[0].textContent).toBe("Aramaya uygun araç bulunamadı.")
    getEl("company-vehicles-search").value = "34-ABC"
    vmCtx.__test.renderCompanyVehicles()
    expect(getEl("company-vehicles-list").children).toHaveLength(1)
    getEl("company-vehicles-search").value = ""

    // An Owner role label alone is not the delete decision.
    vmCtx.__test.openVehicleDetail(vehiclesByOrg.daorg_1[0])
    expect(getEl("company-vehicle-detail-card").hidden).toBe(false)
    expect(getEl("company-vehicle-detail-delete").hidden).toBe(true)

    // Server capability projections independently drive create, edit and archive.
    createAllowed = true
    updateAllowed = true
    deleteAllowed = true
    await vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "member")
    vmCtx.__test.openVehicleDetail(vehiclesByOrg.daorg_1[0])
    expect(getEl("company-vehicle-detail-edit").hidden).toBe(false)
    expect(getEl("company-vehicle-detail-delete").hidden).toBe(false)

    // Refresh immediately removes stale mutation capabilities while its
    // response is pending, including the open detail card and list actions.
    let resolveFirstRefresh: ((value: any) => void) | undefined
    context.api = async () => await new Promise((resolve) => { resolveFirstRefresh = resolve })
    const firstRefresh = vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "member")
    expect(getEl("company-vehicles-create-open").hidden).toBe(true)
    expect(getEl("company-vehicle-detail-edit").hidden).toBe(true)
    expect(getEl("company-vehicle-detail-delete").hidden).toBe(true)
    expect(getEl("company-vehicles-list").children[0].children[0].children[1].children).toHaveLength(1)
    resolveFirstRefresh!({
      vehicles: vehiclesByOrg.daorg_1,
      permissions: { vehicle_create: true, vehicle_update: true, vehicle_delete: true },
    })
    await firstRefresh
    expect(getEl("company-vehicle-detail-edit").hidden).toBe(false)
    expect(getEl("company-vehicle-detail-delete").hidden).toBe(false)

    // A form already open during permission refresh cannot submit with stale
    // authority; a denied projection keeps the submit button disabled.
    vmCtx.__test.openVehicleForm(vehiclesByOrg.daorg_1[0])
    expect(getEl("company-vehicle-submit").disabled).toBe(false)
    let resolveSecondRefresh: ((value: any) => void) | undefined
    context.api = async () => await new Promise((resolve) => { resolveSecondRefresh = resolve })
    const secondRefresh = vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "member")
    expect(getEl("company-vehicle-submit").disabled).toBe(true)
    resolveSecondRefresh!({
      vehicles: vehiclesByOrg.daorg_1,
      permissions: { vehicle_create: true, vehicle_update: false, vehicle_delete: false },
    })
    await secondRefresh
    expect(getEl("company-vehicle-submit").disabled).toBe(true)

    // Switching org clears previous vehicle list and detail card immediately
    vmCtx.__test.clearCompanyVehicles()
    expect(getEl("company-vehicles-list").children).toHaveLength(0)
    expect(getEl("company-vehicle-detail-card").hidden).toBe(true)
    expect(vmCtx.__test.vehicleItems()).toHaveLength(0)

    // 403 / denied reload closes open detail card and form (fail-closed)
    vmCtx.__test.openVehicleDetail(vehiclesByOrg.daorg_1[0])
    expect(getEl("company-vehicle-detail-card").hidden).toBe(false)
    context.api = async () => {
      const err: any = new Error("Forbidden")
      err.httpStatus = 403
      throw err
    }
    await vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "owner")
    expect(getEl("company-vehicle-detail-card").hidden).toBe(true)
    expect(getEl("company-vehicle-form").hidden).toBe(true)
    expect(getEl("company-vehicles-status").textContent).toBe("Bu kuruluşun araçlarını görme yetkiniz yok.")
    expect(getEl("company-vehicles-list").children).toHaveLength(0)
  })

  it("handles HTTP 204 empty-body DELETE via api() and guards form submission races (#631 F-01/F-02)", async () => {
    const elements = new Map<string, any>()
    const makeEl = (id = "") => ({
      id,
      hidden: false,
      disabled: false,
      value: "",
      textContent: "",
      children: [] as any[],
      style: {},
      className: "",
      replaceChildren(...args: any[]) {
        this.children = args
      },
      append(...args: any[]) {
        this.children.push(...args)
      },
      reset() {
        this.value = ""
      },
      focus() {},
      setAttribute() {},
    })
    const getEl = (id: string) => {
      if (!elements.has(id)) elements.set(id, makeEl(id))
      return elements.get(id)
    }

    let deleteFetchCalled = false
    const context: Record<string, any> = {
      el: getEl,
      document: {
        hidden: false,
        getElementById: getEl,
        createElement: (tag: string) => makeEl(tag),
      },
      location: { pathname: "/personal", search: "", hash: "" },
      history: { replaceState: () => {} },
      confirm: () => true,
      fetch: async (url: string, opts: any) => {
        if (opts?.method === "DELETE" && url.startsWith("/organization/vehicles")) {
          deleteFetchCalled = true
          return {
            ok: true,
            status: 204,
            json: async () => {
              throw new SyntaxError("Unexpected end of JSON input")
            },
          }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ vehicles: [] }),
        }
      },
      currentOrg: "daorg_1",
      organizationRequest: 1,
    }

    const vmCtx = vm.createContext(context)
    vm.runInContext(
      `${scriptApiClient}\n${scriptVehicles}\nthis.__test = { archiveCompanyVehicle, openVehicleForm, setSubmitting: (v) => { vehicleSubmitting = v }, setPermissions: (v) => { vehicleCanCreate = v.create === true; vehicleCanUpdate = v.update === true; vehicleCanDelete = v.delete === true; } };`,
      vmCtx
    )

    vmCtx.__test.setPermissions({ create: true, update: true, delete: true })

    // F-01: 204 No Content empty body must NOT throw JSON SyntaxError
    await vmCtx.__test.archiveCompanyVehicle({ id: "daveh_1", plate: "34 ABC 123" })
    expect(deleteFetchCalled).toBe(true)
    expect(getEl("company-vehicles-status").textContent).toBe("Toplam 0 araç kayıtlı.")
    expect(getEl("company-vehicle-detail-card").hidden).toBe(true)

    // F-02: openVehicleForm must be ignored while vehicleSubmitting is true
    vmCtx.__test.openVehicleForm(null)
    expect(getEl("company-vehicle-form").hidden).toBe(false)
    vmCtx.__test.setSubmitting(true)
    vmCtx.__test.openVehicleForm({ id: "daveh_2", plate: "06 XYZ 99" })
    expect(getEl("company-vehicle-plate").value).toBe("")
  })

  it("F23: clears contact/order detail state on close/conceal and keeps forms disabled until authorized load completes", async () => {
    const elements = new Map<string, any>()
    const makeEl = (id = "") => ({
      id,
      hidden: false,
      disabled: false,
      value: "",
      textContent: "",
      children: [] as any[],
      style: {},
      className: "",
      replaceChildren(...args: any[]) {
        this.children = args
      },
      append(...args: any[]) {
        this.children.push(...args)
      },
      reset() {
        this.value = ""
      },
      focus() {},
      setAttribute() {},
      querySelectorAll() {
        return []
      },
    })
    const getEl = (id: string) => {
      if (!elements.has(id)) elements.set(id, makeEl(id))
      return elements.get(id)
    }

    let currentOrg = "daorg_1"
    let organizationRequest = 1
    let viewEpoch = 1
    let resolveContacts: ((v: any) => void) | null = null
    let failOrders = false

    const context: Record<string, any> = {
      el: getEl,
      document: {
        hidden: false,
        getElementById: getEl,
        createElement: (tag: string) => makeEl(tag),
      },
      get viewEpoch() {
        return viewEpoch
      },
      set viewEpoch(v: number) {
        viewEpoch = v
      },
      get currentOrg() {
        return currentOrg
      },
      set currentOrg(v: string) {
        currentOrg = v
      },
      get organizationRequest() {
        return organizationRequest
      },
      set organizationRequest(v: number) {
        organizationRequest = v
      },
      api: async (path: string) => {
        if (path.startsWith("/organization/vehicles/contacts")) {
          return await new Promise((resolve) => {
            resolveContacts = resolve
          })
        }
        if (path.startsWith("/organization/contacts")) {
          return { contacts: [{ id: "dacnt_1", display_name: "Ali Kaya", contact_type: "person", status: "active" }], page: { limit: 100, has_more: false, next_cursor: null } }
        }
        if (path.startsWith("/organization/vehicles/orders")) {
          if (failOrders) {
            const err: any = new Error("Access denied")
            err.httpStatus = 403
            throw err
          }
          return { assignments: [{ id: "davoa_1", order_id: "order_1", item_title_snapshot: "Balata", quantity: 1 }], available_items: [] }
        }
        return {}
      },
    }

    const vmCtx = vm.createContext(context)
    vm.runInContext(
      `${scriptVehicles}\nthis.__test = { openVehicleDetail, closeVehicleDetail, clearCompanyVehicles };`,
      vmCtx
    )

    // 1. Before authorized data arrives, forms must be disabled & hidden
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    expect(getEl("company-vehicle-contact-link-form").disabled).toBe(true)
    expect(getEl("company-vehicle-contact-link-form").hidden).toBe(true)
    expect(getEl("company-vehicle-order-assign-form").disabled).toBe(true)
    expect(getEl("company-vehicle-order-assign-form").hidden).toBe(true)

    // 2. Context switch while contacts request is in-flight must discard stale response and wipe DOM
    currentOrg = "daorg_2"
    organizationRequest = 2
    vmCtx.__test.clearCompanyVehicles()
    resolveContacts!({ contacts: [{ id: "davcl_1", contact_id: "dacnt_1", role_label: "driver", contact: { display_name: "Ali Kaya", status: "active" } }] })
    await Promise.resolve()
    await Promise.resolve()
    expect(getEl("company-vehicle-contacts-list").children).toHaveLength(0)
    expect(getEl("company-vehicle-contact-link-form").disabled).toBe(true)
    expect(getEl("company-vehicle-order-assign-form").disabled).toBe(true)

    // 3. 403 on orders keeps order assign form disabled & clears order list
    failOrders = true
    vmCtx.__test.openVehicleDetail({ id: "daveh_2", plate: "06 XYZ 99" })
    await Promise.resolve()
    await Promise.resolve()
    expect(getEl("company-vehicle-orders-list").children).toHaveLength(0)
    expect(getEl("company-vehicle-order-assign-form").disabled).toBe(true)
    expect(getEl("company-vehicle-order-assign-form").hidden).toBe(true)

    // 4. concealPrivateView in lifecycle.ts must invoke clearCompanyVehicles
    expect(organizationConsoleScripts).toContain("clearCompanyVehicles")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { scriptLifecycle } = require("../../../shared/runtime/lifecycle")
    expect(scriptLifecycle).toContain("clearCompanyVehicles()")
  })

  it("F25: keeps contact and order history readable but gates every write control by its own permission", async () => {
    const elements = new Map<string, any>()
    const makeEl = (id = "") => ({
      id,
      hidden: false,
      disabled: false,
      value: "",
      textContent: "",
      children: [] as any[],
      style: {},
      onclick: null as any,
      onchange: null as any,
      onsubmit: null as any,
      replaceChildren(...args: any[]) { this.children = args },
      append(...args: any[]) { this.children.push(...args) },
      reset() { this.value = "" },
      focus() {},
      setAttribute() {},
      querySelectorAll() { return [] },
      querySelector() { return null },
    })
    const getEl = (id: string) => {
      if (!elements.has(id)) elements.set(id, makeEl(id))
      return elements.get(id)
    }

    let contactsUpdateAllowed = false
    let availabilityUnavailable = false
    const context: Record<string, any> = {
      el: getEl,
      document: {
        hidden: false,
        getElementById: getEl,
        createElement: (tag: string) => makeEl(tag),
      },
      currentOrg: "daorg_1",
      viewEpoch: 1,
      organizationRequest: 1,
      api: async (path: string) => {
        if (path.startsWith("/organization/vehicles/contacts")) {
          return {
            contacts: [{
              link_id: "davcl_1",
              vehicle_id: "daveh_1",
              contact_id: "dacnt_1",
              role_label: "driver",
              unlinked_at: null,
              contact: { display_name: "Ali Kaya", contact_type: "person", status: "active" },
            }],
            permissions: { contacts_update: contactsUpdateAllowed },
          }
        }
        if (path.startsWith("/organization/contacts")) {
          return { contacts: [{ id: "dacnt_1", display_name: "Ali Kaya", contact_type: "person", status: "active" }], page: { limit: 100, has_more: false, next_cursor: null } }
        }
        if (path.startsWith("/organization/vehicles/orders")) {
          return {
            assignments: [{
              id: "davoa_1",
              order_item_id: "oi_1",
              order_id: "order_1",
              item_title_snapshot: "Balata",
              quantity: 1,
              unassigned_at: null,
            }],
            available_items: availabilityUnavailable ? [] : [{
              order_group_id: "og_1",
              order_id: "order_1",
              order_item_id: "oi_1",
              item_title: "Balata",
              order_display_id: 42,
              remaining_quantity: 1,
              total_quantity: 1,
            }],
            available_items_unavailable: availabilityUnavailable,
          }
        }
        return {}
      },
    }
    const vmCtx = vm.createContext(context)
    vm.runInContext(
      `${scriptVehicles}\nthis.__test = {
        setVehicleUpdate: (allowed) => {
          vehicleCanUpdate = allowed
          detailVehicleId = "daveh_1"
          detailVehicleArchived = false
        },
        loadVehicleContacts,
        loadVehicleOrders,
      };`,
      vmCtx,
    )

    // Read permissions alone retain the history but expose no mutation controls.
    vmCtx.__test.setVehicleUpdate(false)
    await vmCtx.__test.loadVehicleContacts("daveh_1")
    await vmCtx.__test.loadVehicleOrders("daveh_1")
    expect(getEl("company-vehicle-contacts-list").children[0].children).toHaveLength(1)
    expect(getEl("company-vehicle-contact-link-form").hidden).toBe(true)
    expect(getEl("company-vehicle-contact-link-form").disabled).toBe(true)
    expect(getEl("company-vehicle-orders-list").children[0].children).toHaveLength(1)
    expect(getEl("company-vehicle-order-assign-form").hidden).toBe(true)
    expect(getEl("company-vehicle-order-assign-form").disabled).toBe(true)

    // An unavailable order source must not be presented as a verified empty list.
    availabilityUnavailable = true
    await vmCtx.__test.loadVehicleOrders("daveh_1")
    expect(getEl("company-vehicle-order-item-select").children[0].textContent).toBe("Sipariş kalemleri okunamadı; yeniden deneyin")
    expect(getEl("company-vehicle-orders-status").textContent).toContain("Sipariş kalemleri okunamadı")
    availabilityUnavailable = false

    // Vehicle.update alone does not authorize Rehber contact changes.
    vmCtx.__test.setVehicleUpdate(true)
    contactsUpdateAllowed = false
    await vmCtx.__test.loadVehicleContacts("daveh_1")
    expect(getEl("company-vehicle-contacts-list").children[0].children).toHaveLength(1)
    expect(getEl("company-vehicle-contact-link-form").hidden).toBe(true)

    // Both Vehicle.update and the actor-matched contacts.update projection are required.
    contactsUpdateAllowed = true
    await vmCtx.__test.loadVehicleContacts("daveh_1")
    expect(getEl("company-vehicle-contacts-list").children[0].children).toHaveLength(2)
    expect(getEl("company-vehicle-contact-link-form").hidden).toBe(false)
    await vmCtx.__test.loadVehicleOrders("daveh_1")
    expect(getEl("company-vehicle-orders-list").children[0].children).toHaveLength(2)
    expect(getEl("company-vehicle-order-assign-form").hidden).toBe(false)
  })

  it("F23/F24: separates Rehber GET failure from empty result, discards stale same-vehicle reopen, clears handlers, and preserves uncertain mutation message", async () => {
    const elements = new Map<string, any>()
    const makeEl = (id = "") => ({
      id,
      hidden: false,
      disabled: false,
      value: "",
      textContent: "",
      children: [] as any[],
      style: {},
      className: "",
      onclick: null as any,
      onchange: null as any,
      onsubmit: null as any,
      replaceChildren(...args: any[]) {
        this.children = args
      },
      append(...args: any[]) {
        this.children.push(...args)
      },
      reset() {
        this.value = ""
      },
      focus() {},
      setAttribute() {},
      querySelectorAll() {
        return []
      },
      querySelector() {
        return null
      },
    })
    const getEl = (id: string) => {
      if (!elements.has(id)) elements.set(id, makeEl(id))
      return elements.get(id)
    }

    let failRehber = true
    let postContactsCount = 0
    const pendingLinksResolvers: Array<(v: any) => void> = []

    const context: Record<string, any> = {
      el: getEl,
      document: {
        hidden: false,
        getElementById: getEl,
        createElement: (tag: string) => makeEl(tag),
      },
      FormData: class {
        constructor(private form: any) {}
        get(k: string) {
          return this.form._vals?.[k] ?? ""
        }
      },
      viewEpoch: 1,
      currentOrg: "daorg_1",
      organizationRequest: 1,
      api: async (path: string, opts?: any) => {
        if (path.startsWith("/organization/vehicles/contacts") && opts?.method === "POST") {
          postContactsCount++
          const err: any = new Error("Telafi doğrulanamadı")
          err.httpStatus = 500
          err.uncertain = true
          err.data = { compensated: false, compensation_status: "failed" }
          throw err
        }
        if (path.startsWith("/organization/vehicles/contacts")) {
          return await new Promise((resolve) => pendingLinksResolvers.push(resolve))
        }
        if (path.startsWith("/organization/contacts")) {
          if (failRehber) {
            const err: any = new Error("Rehber erişim reddedildi")
            err.httpStatus = 403
            throw err
          }
          return { contacts: [{ id: "dacnt_1", display_name: "Ali Kaya", contact_type: "person", status: "active" }], page: { limit: 100, has_more: false, next_cursor: null } }
        }
        if (path.startsWith("/organization/vehicles/orders")) {
          return { assignments: [], available_items: [] }
        }
        return {}
      },
    }

    const vmCtx = vm.createContext(context)
    vm.runInContext(
      `${scriptVehicles}\nthis.__test = {
        openVehicleDetail,
        closeVehicleDetail,
        setVehiclePermissions: () => { vehicleCanUpdate = true },
      };`,
      vmCtx
    )

    // Simulate an actor who has Vehicle.update and contacts.update; the API
    // explicitly projects the Rehber permission in each successful GET response.
    vmCtx.__test.setVehiclePermissions()

    // A. Rehber GET 403 error must NOT be treated as empty contacts; form stays disabled & error is shown
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    pendingLinksResolvers.shift()!({ contacts: [], permissions: { contacts_update: true } })
    await new Promise((r) => setTimeout(r, 0))
    expect(getEl("company-vehicle-contact-link-form").disabled).toBe(true)
    expect(getEl("company-vehicle-contacts-status").textContent).toBe("Rehber erişim reddedildi")

    // B. Reopening the SAME vehicle invalidates earlier in-flight response
    failRehber = false
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    const staleResolver = pendingLinksResolvers.shift()!
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    const freshResolver = pendingLinksResolvers.shift()!
    staleResolver({
      contacts: [{ link_id: "stale", contact_id: "dacnt_stale", role_label: "driver", contact: { display_name: "Eski Kişi", status: "active" } }],
      permissions: { contacts_update: true },
    })
    await new Promise((r) => setTimeout(r, 0))
    expect(getEl("company-vehicle-contacts-list").children).toHaveLength(0)

    freshResolver({ contacts: [], permissions: { contacts_update: true } })
    await new Promise((r) => setTimeout(r, 0))
    expect(getEl("company-vehicle-contact-link-form").disabled).toBe(false)

    // C. Uncertain 500 mutation triggers single readback and preserves uncertain message without blind retry
    const linkForm = getEl("company-vehicle-contact-link-form")
    linkForm._vals = { contact_id: "dacnt_1", role_label: "driver" }
    const submitPromise = linkForm.onsubmit({ preventDefault() {}, target: linkForm })
    await new Promise((r) => setTimeout(r, 0))
    pendingLinksResolvers.shift()!({ contacts: [] })
    await submitPromise
    expect(postContactsCount).toBe(1)
    expect(getEl("company-vehicle-contacts-status").textContent).toBe("Telafi doğrulanamadı")

    // D. closeVehicleDetail clears onclick & onchange handlers
    vmCtx.__test.closeVehicleDetail()
    expect(getEl("company-vehicle-detail-edit").onclick).toBeNull()
    expect(getEl("company-vehicle-detail-delete").onclick).toBeNull()
    expect(getEl("company-vehicle-order-item-select").onchange).toBeNull()
  })


  it("loads every active Rehber cursor page before enabling the vehicle contact selector", async () => {
    const elements = new Map<string, any>()
    const makeEl = (id = "") => ({
      id,
      hidden: false,
      disabled: false,
      value: "",
      textContent: "",
      children: [] as any[],
      style: {},
      className: "",
      onclick: null as any,
      onchange: null as any,
      onsubmit: null as any,
      replaceChildren(...args: any[]) {
        this.children = args
      },
      append(...args: any[]) {
        this.children.push(...args)
      },
      reset() {
        this.value = ""
      },
      focus() {},
      setAttribute() {},
      querySelectorAll() {
        return []
      },
      querySelector() {
        return null
      },
    })
    const getEl = (id: string) => {
      if (!elements.has(id)) elements.set(id, makeEl(id))
      return elements.get(id)
    }

    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: "dacnt_vehicle_page_" + index,
      display_name: "Rehber Kişi " + index,
      contact_type: "customer",
      status: "active",
    }))
    const target = {
      id: "dacnt_vehicle_page_two",
      display_name: "Ahmet Filo E2E",
      contact_type: "customer",
      status: "active",
    }
    const pageRequests: string[] = []
    const context: Record<string, any> = {
      el: getEl,
      document: {
        hidden: false,
        getElementById: getEl,
        createElement: (tag: string) => makeEl(tag),
      },
      viewEpoch: 1,
      currentOrg: "daorg_1",
      organizationRequest: 1,
      api: async (path: string) => {
        if (path.startsWith("/organization/vehicles/contacts")) {
          return { contacts: [], permissions: { contacts_update: true } }
        }
        if (path.startsWith("/organization/vehicles/orders")) {
          return { assignments: [], available_items: [] }
        }
        if (path.startsWith("/organization/contacts")) {
          pageRequests.push(path)
          if (path.includes("cursor=vehicle-page-2")) {
            return {
              contacts: [target, ...Array.from({ length: 5 }, (_, index) => ({
                id: "dacnt_vehicle_late_" + index,
                display_name: "Geç Sayfa " + index,
                contact_type: "customer",
                status: "active",
              }))],
              page: { limit: 100, has_more: false, next_cursor: null },
            }
          }
          return {
            contacts: firstPage,
            page: { limit: 100, has_more: true, next_cursor: "vehicle-page-2" },
          }
        }
        return {}
      },
    }

    const vmCtx = vm.createContext(context)
    vm.runInContext(
      `${scriptVehicles}\nthis.__test = { openVehicleDetail, setVehicleUpdate: () => { vehicleCanUpdate = true } };`,
      vmCtx
    )

    vmCtx.__test.setVehicleUpdate()
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(pageRequests).toHaveLength(2)
    expect(pageRequests[0]).toContain("status=active&limit=100")
    expect(pageRequests[1]).toContain("cursor=vehicle-page-2")
    const selector = getEl("company-vehicle-contact-select")
    expect(selector.children).toHaveLength(106)
    expect(selector.children.some((option: any) => option.value === target.id)).toBe(true)
    expect(getEl("company-vehicle-contact-link-form").hidden).toBe(false)
    expect(getEl("company-vehicle-contact-link-form").disabled).toBe(false)
  })

  it("compiles full organizationConsoleScripts cleanly in JS syntax check", () => {
    let syntaxError: string | null = null;
    try { new vm.Script(organizationConsoleScripts); }
    catch (error) { syntaxError = error instanceof Error ? error.message : String(error); }
    reportTestContext({
      scenario: { name: "Organization console vehicle script passes JavaScript syntax compilation", contract: "generated browser bundle syntax" },
      initialState: { bundleMustCompileBeforeBrowserExecution: true },
      inputData: { sourceBinding: "organizationConsoleScripts", parser: "node:vm.Script", sourceLength: organizationConsoleScripts.length },
      intermediateGateResults: [{ gate: "javascript-syntax", expected: null, actual: syntaxError, status: syntaxError === null ? "PASS" : "FAIL" }],
      expected: { syntaxError: null },
      actual: { syntaxError, sourceLength: organizationConsoleScripts.length },
    });

    expect(() => new vm.Script(organizationConsoleScripts)).not.toThrow()
  })
})
