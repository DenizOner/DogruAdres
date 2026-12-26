import vm from "node:vm"
import { organizationConsoleHtml, personalConsoleHtml, platformConsoleHtml } from "../../../shared/composition/html"
import { organizationConsoleScripts, scriptApiClient, scriptVehicles } from "../../../shared/composition/scripts"

describe("Organization Console — Company Vehicles Panel & Detail Card (#631, #482)", () => {
  it("renders vehicle panel ONLY in organizationConsoleHtml, never in personal or platform", () => {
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
          return { vehicles: vehiclesByOrg[orgId] || [], permissions: { vehicle_delete: deleteAllowed } }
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
      `${scriptVehicles}\nthis.__test = { loadCompanyVehicles, clearCompanyVehicles, openVehicleDetail, renderCompanyVehicles, vehicleItems: () => vehicleItems };`,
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

    // A Member with an effective group permission receives the archive affordance.
    deleteAllowed = true
    await vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "member")
    vmCtx.__test.openVehicleDetail(vehiclesByOrg.daorg_1[0])
    expect(getEl("company-vehicle-detail-delete").hidden).toBe(false)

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
      `${scriptApiClient}\n${scriptVehicles}\nthis.__test = { archiveCompanyVehicle, openVehicleForm, setSubmitting: (v) => { vehicleSubmitting = v } };`,
      vmCtx
    )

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
    const { scriptLifecycle } = require("../../../shared/runtime/lifecycle")
    expect(scriptLifecycle).toContain("clearCompanyVehicles()")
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
      `${scriptVehicles}\nthis.__test = { openVehicleDetail, closeVehicleDetail };`,
      vmCtx
    )

    // A. Rehber GET 403 error must NOT be treated as empty contacts; form stays disabled & error is shown
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    pendingLinksResolvers.shift()!({ contacts: [] })
    await new Promise((r) => setTimeout(r, 0))
    expect(getEl("company-vehicle-contact-link-form").disabled).toBe(true)
    expect(getEl("company-vehicle-contacts-status").textContent).toBe("Rehber erişim reddedildi")

    // B. Reopening the SAME vehicle invalidates earlier in-flight response
    failRehber = false
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    const staleResolver = pendingLinksResolvers.shift()!
    vmCtx.__test.openVehicleDetail({ id: "daveh_1", plate: "34 ABC 123" })
    const freshResolver = pendingLinksResolvers.shift()!
    staleResolver({ contacts: [{ link_id: "stale", contact_id: "dacnt_stale", role_label: "driver", contact: { display_name: "Eski Kişi", status: "active" } }] })
    await new Promise((r) => setTimeout(r, 0))
    expect(getEl("company-vehicle-contacts-list").children).toHaveLength(0)

    freshResolver({ contacts: [] })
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
          return { contacts: [] }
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
      `${scriptVehicles}\nthis.__test = { openVehicleDetail };`,
      vmCtx
    )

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
    expect(() => new vm.Script(organizationConsoleScripts)).not.toThrow()
  })
})
