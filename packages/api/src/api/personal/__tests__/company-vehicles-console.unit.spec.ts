import vm from "node:vm"
import { consoleHtml } from "../console/html"
import { consoleScripts } from "../console/scripts"

describe("Personal Console — Company Vehicles Panel & Detail Card (#631)", () => {
  it("renders interactive vehicle panel, detail card, and form elements in consoleHtml", () => {
    expect(consoleHtml).toContain('id="company-vehicles-panel"')
    expect(consoleHtml).toContain('id="company-vehicles-search"')
    expect(consoleHtml).toContain('id="company-vehicles-list"')
    expect(consoleHtml).toContain('id="company-vehicle-detail-card"')
    expect(consoleHtml).toContain('id="company-vehicle-form"')
  })

  it("loads org vehicles, enforces role-based archive visibility, and clears state on org switch", async () => {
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
    const vehiclesByOrg: Record<string, any[]> = {
      daorg_1: [
        {
          id: "daveh_1",
          organization_id: "daorg_1",
          plate: "34 abc 123",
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
          return { vehicles: vehiclesByOrg[orgId] || [] }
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

    // Extract only scriptVehicles by running it in the prepared context
    const { scriptVehicles } = await import("../console/scripts/vehicles")
    const vmCtx = vm.createContext(context)
    vm.runInContext(
      `${scriptVehicles}\nthis.__test = { loadCompanyVehicles, clearCompanyVehicles, openVehicleDetail, vehicleItems: () => vehicleItems };`,
      vmCtx
    )

    await vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "member")
    expect(apiCalls[0].path).toBe("/organization/vehicles?organization=daorg_1")
    expect(getEl("company-vehicles-list").children).toHaveLength(1)

    // Member opens detail card -> archive button must remain hidden
    vmCtx.__test.openVehicleDetail(vehiclesByOrg.daorg_1[0])
    expect(getEl("company-vehicle-detail-card").hidden).toBe(false)
    expect(getEl("company-vehicle-detail-delete").hidden).toBe(true)

    // Owner opens detail card -> archive button is visible
    await vmCtx.__test.loadCompanyVehicles("daorg_1", 1, "owner")
    vmCtx.__test.openVehicleDetail(vehiclesByOrg.daorg_1[0])
    expect(getEl("company-vehicle-detail-delete").hidden).toBe(false)

    // Switching org clears previous vehicle list and detail card immediately
    vmCtx.__test.clearCompanyVehicles()
    expect(getEl("company-vehicles-list").children).toHaveLength(0)
    expect(getEl("company-vehicle-detail-card").hidden).toBe(true)
    expect(vmCtx.__test.vehicleItems()).toHaveLength(0)
  })

  it("compiles full consoleScripts cleanly in JS syntax check", () => {
    expect(() => new vm.Script(consoleScripts)).not.toThrow()
  })
})
