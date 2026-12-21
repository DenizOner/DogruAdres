import { access, csrf, enabled, sessionToken } from "../../../../infrastructure/http/security"
import { GET, POST } from "../../../../api/organization/memberships/route"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createContext, runInContext } from "node:vm"
import { renderOrganizationConsole } from "../../../shared/composition/console-view"

jest.mock("../../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(),
  enabled: jest.fn(),
  sessionToken: jest.fn(),
}))

describe("personal memberships route", () => {
  const token = "da_test_session_token_12345678901234567890123"
  const orgId = "daorg_01M0TESTORGANIZATION123456"
  const memberId = "daomem_01M0TESTMEMBERSHIP12345"

  let mockService: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.resetAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)

    mockService = {
      personalMemberships: jest.fn().mockResolvedValue([
        { id: "daomem_owner", person_id: "daprs_owner", role: "owner", status: "active", protected_owner: true },
        { id: memberId, person_id: "daprs_member", role: "member", status: "active", protected_owner: false },
      ]),
      // KM-06 (#780): GET now delegates to the paged projection.
      personalMembershipsPage: jest.fn().mockResolvedValue({
        memberships: [
          { id: "daomem_owner", person_id: "daprs_owner", role: "owner", status: "active", protected_owner: true, display_name: "Sahip", mobile_phone: null, invitation_email: null, current_verified_email: null, contact_display_name: null, contact_business_email: null, contact_business_phone: null, contact_status: null },
          { id: memberId, person_id: "daprs_member", role: "member", status: "active", protected_owner: false, display_name: "Üye", mobile_phone: null, invitation_email: null, current_verified_email: null, contact_display_name: null, contact_business_email: null, contact_business_phone: null, contact_status: null },
        ],
        total: 2, limit: 50, offset: 0, has_more: false,
      }),
      personalRevokeMembership: jest.fn().mockResolvedValue({ id: memberId, status: "revoked" }),
      personalChangeMembershipRole: jest.fn().mockResolvedValue({ id: memberId, role: "admin", status: "active" }),
      personalManageProtectedOwner: jest.fn().mockResolvedValue({ id: memberId, role: "owner", status: "active", protected_owner: true }),
      personalSession: jest.fn().mockResolvedValue({ person_id: "daprs_owner" }),
    }
    ;(access as jest.Mock).mockReturnValue(mockService)

    req = {
      headers: {
        host: "127.0.0.1:19102",
        cookie: `da_session=${token}`,
        "x-csrf-token": "valid-csrf-token",
      },
      query: {},
      body: {},
      scope: {
        resolve: jest.fn((key: string) => {
          if (key === "dogruadresAccess") return mockService
          throw new Error(`Unexpected resolve: ${key}`)
        }),
      },
    }

    res = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    }
  })

  describe("GET /personal/memberships", () => {
    it("returns membership list for authorized Owner with valid organization query", async () => {
      req.query = { organization: orgId }
      await GET(req, res)
      expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store")
      expect(mockService.personalMembershipsPage).toHaveBeenCalledWith(token, orgId, expect.objectContaining({ limit: 50, offset: 0, status: "active" }))
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        total: 2,
        memberships: expect.arrayContaining([
          expect.objectContaining({ id: "daomem_owner", person_id: "daprs_owner", role: "owner", status: "active", protected_owner: true }),
          expect.objectContaining({ id: memberId, person_id: "daprs_member", role: "member", status: "active", protected_owner: false }),
        ]),
      }))
    })

    it("does not serialize implicit ORM relations or unrelated fields", async () => {
      req.query = { organization: orgId }
      mockService.personalMembershipsPage.mockResolvedValueOnce({ memberships: [{ id: memberId, person_id: 'p', role: 'member', status: 'active', protected_owner: false, person: { id: 'p', email: 'private@example.invalid' }, secret: 'must-not-serialize' }], total: 1, limit: 50, offset: 0, has_more: false })
      await GET(req, res)
      const body = (res.json as jest.Mock).mock.calls.at(-1)[0]
      expect(body.memberships).toEqual([{ id: memberId, person_id: 'p', role: 'member', status: 'active', protected_owner: false, display_name: null, mobile_phone: null, invitation_email: null, current_verified_email: null, contact_display_name: null, contact_business_email: null, contact_business_phone: null, contact_status: null }])
      expect(JSON.stringify(body)).not.toContain("private@example.invalid")
      expect(JSON.stringify(body)).not.toContain("must-not-serialize")
    })

    it("rejects invalid or malformed organization ID", async () => {
      req.query = { organization: "invalid_org" }
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Invalid input" })
    })

    it("rejects extraneous query parameters", async () => {
      req.query = { organization: orgId, extra: "param" }
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Invalid input" })
    })

    it("returns 503 when service is disabled", async () => {
      ;(enabled as jest.Mock).mockReturnValue(false)
      req.query = { organization: orgId }
      await GET(req, res)
      expect(res.status).toHaveBeenCalledWith(503)
      expect(res.json).toHaveBeenCalledWith({ message: "Unavailable" })
    })
  })

  describe("POST /personal/memberships", () => {
    it("rejects retired Organization Admin assignment before service mutation", async () => {
      for(const action of [undefined,"role"]){
        req.body={organization_id:orgId,membership_id:memberId,role:"admin",...(action?{action}:{})}
        await POST(req,res)
        expect(res.status).toHaveBeenLastCalledWith(400)
        expect(res.json).toHaveBeenLastCalledWith({message:"Invalid input"})
      }
      expect(mockService.personalChangeMembershipRole).not.toHaveBeenCalled()
    })

    it("changes active admin role to member when role='member' is supplied", async () => {
      mockService.personalChangeMembershipRole.mockResolvedValueOnce({ id: memberId, role: "member", status: "active" })
      req.body = { organization_id: orgId, membership_id: memberId, role: "member" }
      await POST(req, res)
      expect(mockService.personalChangeMembershipRole).toHaveBeenCalledWith(token, orgId, memberId, "member")
      expect(res.json).toHaveBeenCalledWith({
        membership: { id: memberId, role: "member", status: "active" },
      })
    })

    it("accepts optional role action only for legacy Admin -> Member reduction", async () => {
      mockService.personalChangeMembershipRole.mockResolvedValueOnce({id:memberId,role:"member",status:"active"})
      req.body={action:"role",organization_id:orgId,membership_id:memberId,role:"member"}
      await POST(req,res)
      expect(mockService.personalChangeMembershipRole).toHaveBeenCalledWith(token,orgId,memberId,"member")
      expect(res.json).toHaveBeenCalledWith({membership:{id:memberId,role:"member",status:"active"}})
    })

    it("preserves backward-compatible revoke when role is omitted", async () => {
      req.body = { organization_id: orgId, membership_id: memberId }
      await POST(req, res)
      expect(mockService.personalRevokeMembership).toHaveBeenCalledWith(token, orgId, memberId)
      expect(res.json).toHaveBeenCalledWith({
        membership: { id: memberId, status: "revoked" },
      })
    })

    it("preserves backward-compatible revoke when action='revoke' is explicit", async () => {
      req.body = { action: "revoke", organization_id: orgId, membership_id: memberId }
      await POST(req, res)
      expect(mockService.personalRevokeMembership).toHaveBeenCalledWith(token, orgId, memberId)
      expect(res.json).toHaveBeenCalledWith({
        membership: { id: memberId, status: "revoked" },
      })
    })

    it("uses a separate explicit action for promotion to protected Owner", async () => {
      req.body = { action: "protected_owner", organization_id: orgId, membership_id: memberId, role: "owner" }
      await POST(req, res)
      expect(mockService.personalManageProtectedOwner).toHaveBeenCalledWith(token, orgId, memberId, "owner")
      expect(mockService.personalChangeMembershipRole).not.toHaveBeenCalled()
      expect(res.json).toHaveBeenCalledWith({
        membership: { id: memberId, role: "owner", status: "active", protected_owner: true },
      })
    })

    it("rejects forged Owner action with extra actor or status fields", async () => {
      req.body = { action: "protected_owner", organization_id: orgId, membership_id: memberId,
        role: "owner", actor_person_id: "forged" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(mockService.personalManageProtectedOwner).not.toHaveBeenCalled()
      req.body = { action: "protected_owner", organization_id: orgId, membership_id: memberId,
        role: "owner", status: "revoked" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(mockService.personalManageProtectedOwner).not.toHaveBeenCalled()
    })

    it("checks CSRF before any protected Owner operation", async () => {
      ;(csrf as jest.Mock).mockResolvedValue(false)
      req.body = { action: "protected_owner", organization_id: orgId, membership_id: memberId, role: "admin" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(403)
      expect(mockService.personalManageProtectedOwner).not.toHaveBeenCalled()
    })

    it("rejects unauthorized role value 'owner'", async () => {
      req.body = { organization_id: orgId, membership_id: memberId, role: "owner" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Invalid input" })
      expect(mockService.personalChangeMembershipRole).not.toHaveBeenCalled()
    })

    it("rejects arbitrary invalid role string", async () => {
      req.body = { organization_id: orgId, membership_id: memberId, role: "superadmin" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Invalid input" })
    })

    it("rejects injected identity fields due to strict schema", async () => {
      req.body = {
        organization_id: orgId,
        membership_id: memberId,
        role: "admin",
        actor_person_id: "daprs_injected",
      }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Invalid input" })
      expect(mockService.personalChangeMembershipRole).not.toHaveBeenCalled()
    })

    it("rejects malformed organization_id format", async () => {
      req.body = { organization_id: "not_daorg_prefix", membership_id: memberId, role: "admin" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(400)
      expect(res.json).toHaveBeenCalledWith({ message: "Invalid input" })
    })

    it("rejects request with missing or invalid CSRF token", async () => {
      ;(csrf as jest.Mock).mockResolvedValue(false)
      req.body = { organization_id: orgId, membership_id: memberId, role: "admin" }
      await POST(req, res)
      expect(res.status).toHaveBeenCalledWith(403)
      expect(res.json).toHaveBeenCalledWith({ message: "Access denied" })
      expect(mockService.personalChangeMembershipRole).not.toHaveBeenCalled()
    })
  })

  describe("UI role-control rendering (DOM harness)", () => {
    function createUiHarness() {
      const source = renderOrganizationConsole("${nonce}")
      const begin = source.indexOf("let currentOrg=''")
      const end = source.indexOf("  async function load()", begin)
      const nodes = new Map<string, any>()
      const el = (id: string) => {
        if (!nodes.has(id)) {
          // The restored Organization appeal handlers clear real HTML forms.
          // Model those two forms without fabricating controls for other fixtures.
          const appealButton={disabled:false}
          nodes.set(id, {
            ...(["store-platform-appeal-form","store-platform-final-review-form"].includes(id)
              ? {value:"", reset(){this.value=""}, querySelector(selector:string){return selector==="button"?appealButton:null}}
              : {}),
            textContent: "",
            hidden: id === "memberships-refresh",
            disabled: id === "memberships-refresh",
            children: [] as any[],
            replaceChildren() { this.textContent = ""; this.children = [] },
            append(...xs: any[]) { this.children.push(...xs) },
          })
        }
        return nodes.get(id)
      }
      const pending: Array<{ path: string; options?: any; resolve: (x: any) => void; reject: (e: Error) => void }> = []
      const state = { status: "", url: "/personal", pending, el }
      const doc = {
        // The Organization selection flow also starts the Store Applications
        // workspace. Model the iterable status NodeList and closest('[hidden]')
        // contract used by the shipped storeApplications() implementation.
        querySelectorAll: (selector: string) => {
          if (selector !== '[id$="-status"]') return []
          return [...nodes.entries()]
            .filter(([id]) => id.endsWith("-status"))
            .map(([id, node]) => {
              node.id = id
              node.closest = (ancestor: string) => {
                if (ancestor !== "[hidden]") return null
                let current: any = node
                while (current) {
                  if (current.hidden) return current
                  current = current.parentElement ?? null
                }
                return null
              }
              return node
            })
        },
        createElement: (tag: string) => {
          const element: any = { tag, textContent: "", children: [] as any[], disabled: false, style: {}, append(...xs: any[]) { this.children.push(...xs) }, focus() {} }
          if (tag === "select") {
            element.value = ""
            element.append = (...opts: any[]) => {
              element.children.push(...opts)
              const selected = opts.find((o: any) => o.selected)
              if (selected) element.value = selected.value
              else if (opts.length > 0 && !element.value) element.value = opts[0].value
            }
          }
          if (tag === "option") {
            element.value = ""
            element.selected = false
          }
          return element
        },
      }
      const context = createContext({
        el,
        // DR-01 owner-removal guards read the workspace epoch; the real
        // page defines it in lifecycle head (outside this harness slice).
        viewEpoch: 0,
        // Notification transport has its own real-browser coverage; this VM
        // isolates membership response ordering and must provide its boundary.
        clearNotifications: () => { el('notification-list').replaceChildren(); el('notification-bell').hidden = true },
        notifications: async () => {},
        status: (s: string) => { state.status = s },
        history: { replaceState: (_: unknown, __: unknown, url: string) => { state.url = url } },
        document: doc,
        api: (path: string, options?: any) => new Promise((resolve, reject) => pending.push({ path, options, resolve, reject })),
      })
      // Use the shipped private email-link cleanup, not a permissive stub.
      // This VM deliberately slices out earlier page definitions.
      const privateStart=source.indexOf("  function clearPrivateClosingEmailLink(")
      const privateEnd=privateStart>=0?source.indexOf("  const hashMatch",privateStart):-1
      if(privateStart>=0&&privateEnd>privateStart){
        runInContext("let platformMailLinkToken='',platformMailLinkRequest=0,platformMailLinkOpened=false,platformMailLinkPreservedPerson='';\n"+
          source.slice(privateStart,privateEnd),context)
      }
      runInContext(source.slice(begin, end), context)
      return {
        state,
        el,
        context,
        select: (id: string) => runInContext(`selectOrg(${JSON.stringify(id)})`, context),
      }
    }

    const settle = () => new Promise<void>(resolve => setImmediate(resolve))

    // #778 Slice 5: protected-Owner memberships() also loads the employees
    // panel; owner-flow tests must drain that pending call (empty page).
    // DR-01: the same flow now also loads owner-removals; drain those too.
    const makeDrainEmployees = (h: ReturnType<typeof createUiHarness>) => {
      const seen = new Set<any>()
      return async () => {
        for (;;) {
          const emp = h.state.pending.find(x => x.path.includes("mode=employees") && !seen.has(x))
          if (emp) {
            seen.add(emp)
            emp.resolve({ employees: [], has_more: false, next_cursor: null })
            await settle()
            continue
          }
          const rem = h.state.pending.find(x => x.path.startsWith("/organization/owner-removals") && !seen.has(x))
          if (rem) {
            seen.add(rem)
            rem.resolve({ removals: [] })
            await settle()
            continue
          }
          return
        }
      }
    }

    const ordinary = { id: "mem_ordinary", person_id: "p_ordinary", role: "member", status: "active", protected_owner: false, display_name: "Olağan Üye" }
    async function selection(h: ReturnType<typeof createUiHarness>, id = orgId, role = "owner") {
      const done = h.select(id)
      h.state.pending.filter(p => p.path === `organizations?id=${id}`).at(-1)!.resolve({ organizations: [{ id, name: "Test Org", role }] })
      await settle()
      return { done, read: h.state.pending.filter(p => p.path === `/organization/memberships?organization=${id}`).at(-1)! }
    }

    it("clears only visible loading statuses during Organization Store Applications initialization", async () => {
      const h = createUiHarness()
      h.el("memberships-status").textContent = "Üyelikler yükleniyor…"
      const hidden = h.el("private-hidden-status")
      hidden.hidden = true
      hidden.textContent = "Gizli alan yükleniyor…"
      h.el("completed-status").textContent = "Tamamlandı."

      const { done, read } = await selection(h, orgId, "owner")
      read.resolve({ memberships: [] })
      await settle()

      const storeRead = h.state.pending.find(
        p => p.path === "/organization/store-applications?organization_id=" + orgId,
      )
      storeRead?.resolve({
        store_application_enabled: false,
        drafts: [],
        has_more_drafts: false,
        draft_role: "owner",
        applications: [],
      })
      await done

      expect(h.el("memberships-status").textContent).toBe("Gösterilecek üyelik bulunmuyor.")
      expect(hidden.textContent).toBe("Gizli alan yükleniyor…")
      expect(h.el("completed-status").textContent).toBe("Tamamlandı.")
    })

    it("only shows protected Owner controls to the active protected Owner and submits the explicit action", async () => {
      const h = createUiHarness()
      runInContext("currentPersonId='p_owner'", h.context)
      const { done, read } = await selection(h, orgId, "owner")
      read.resolve({ memberships: [
        { id: "mem_owner", person_id: "p_owner", role: "owner", status: "active", protected_owner: true },
        ordinary,
      ] })
      await settle(); await makeDrainEmployees(h)()
      await done
      const controls=h.el("memberships").children
      expect(controls.some((x:any)=>x.textContent==="Owner rolünü Admin yap mem_owner")).toBe(false)
      expect(controls.some((x:any)=>x.textContent==="Üyeliği iptal et mem_owner")).toBe(false)
      expect(controls.some((x:any)=>x.textContent.includes("Korunan Owner: kaldırma veya rol düşürme"))).toBe(true)
      // DR-01: panel visible for protected Owner, initiate button absent for self.
      expect(h.el("owner-removals-panel").hidden).toBe(false)
      expect(h.el("owner-removals").children.some((x:any)=>x.textContent?.includes("yürüyen kaldırma süreci yok"))).toBe(true)
      const promote = h.el("memberships").children.find((x: any) => x.textContent === "Korumalı Owner yap mem_ordinary")
      expect(promote).toBeDefined()
      const click = promote.onclick()
      await settle()
      const post = h.state.pending.find(p => p.path === "/organization/memberships" && p.options?.method === "POST")
      expect(JSON.parse(post!.options!.body)).toEqual({
        action: "protected_owner", organization_id: orgId, membership_id: "mem_ordinary", role: "owner",
      })
      post!.reject(Object.assign(new Error("Access denied"), { httpStatus: 403 }))
      await click
      expect(promote.disabled).toBe(false)

      const denied = createUiHarness()
      runInContext("currentPersonId='p_admin'", denied.context)
      const adminSelection=denied.select(orgId)
      denied.state.pending.find(p=>p.path===`organizations?id=${orgId}`)!.resolve({
        organizations:[{id:orgId,name:"Test Org",role:"admin"}],
      })
      await adminSelection
      expect(denied.state.pending.filter(p=>p.path===`/organization/memberships?organization=${orgId}`)).toHaveLength(0)
      expect(denied.el("memberships").children).toHaveLength(0)
      expect(denied.el("invite-member").hidden).toBe(true)
      expect(denied.el("audit-timeline-section").hidden).toBe(true)
    })

    it("announces pending, populated and genuinely empty results separately", async () => {
      const h = createUiHarness()
      const { done, read } = await selection(h)
      expect(h.el("memberships-status").textContent).toBe("Üyelikler yükleniyor…")
      expect(h.el("memberships").ariaBusy).toBe("true")
      expect(h.el("memberships-refresh").disabled).toBe(true)
      read.resolve({ memberships: [ordinary] }); await done
      expect(h.el("memberships-status").textContent).toBe("Üyelik listesi güncellendi.")
      // #778 Slice 5: human-readable label; raw Person ID must not leak into UI text.
      expect(h.el("memberships").children.some((x: any) => x.textContent.includes("Olağan Üye"))).toBe(true)
      expect(h.el("memberships").children.some((x: any) => x.textContent.includes("p_ordinary"))).toBe(false)
      expect(h.el("memberships").ariaBusy).toBe("false")
      const empty = await selection(h)
      expect(h.el("memberships").children).toHaveLength(0)
      empty.read.resolve({ memberships: [] }); await empty.done
      expect(h.el("memberships-status").textContent).toBe("Gösterilecek üyelik bulunmuyor.")
      expect(h.el("memberships-refresh").disabled).toBe(false)
    })

    it.each([401, 403, 404, 503, undefined])("shows safe denial/error after HTTP %s or network failure without stale rows", async httpStatus => {
      const h = createUiHarness(), first = await selection(h)
      first.read.resolve({ memberships: [ordinary] }); await first.done
      const next = await selection(h, orgId, "owner")
      expect(h.el("memberships").children).toHaveLength(0)
      next.read.reject(Object.assign(new Error("private upstream diagnostic"), { httpStatus })); await next.done
      expect(h.el("memberships-status").textContent).toBe([401, 403, 404].includes(httpStatus as number)
        ? "Üyelik listesini görüntüleme izniniz yok." : "Üyelik listesi yüklenemedi. Yeniden deneyin.")
      expect(h.el("memberships").children).toHaveLength(0)
      expect(h.el("memberships").ariaBusy).toBe("false")
      expect(h.el("memberships-refresh").hidden).toBe(false)
    })

    it("refreshes using the current Organization with fresh scope authorization before listing", async () => {
      const h = createUiHarness(), first = await selection(h)
      first.read.resolve({ memberships: [ordinary] }); await first.done
      const done = h.el("memberships-refresh").onclick()
      expect(h.el("memberships").children).toHaveLength(0)
      expect(h.el("memberships-status").textContent).toBe("Üyelikler yükleniyor…")
      expect(h.el("memberships").ariaBusy).toBe("true")
      expect(h.state.pending.at(-1)!.path).toBe(`organizations?id=${orgId}`)
      h.state.pending.at(-1)!.resolve({ organizations: [{ id: orgId, role: "owner" }] }); await settle()
      expect(h.state.pending.at(-1)!.path).toBe(`/organization/memberships?organization=${orgId}`)
      h.state.pending.at(-1)!.resolve({ memberships: [] }); await done
      expect(h.el("memberships-status").textContent).toBe("Gösterilecek üyelik bulunmuyor.")
      expect(h.state.pending.every(p => !p.options?.method || p.options.method === "GET")).toBe(true)
    })

    it.each(["success", "error"])("ignores a late same-Organization refresh %s", async result => {
      const h = createUiHarness(), old = await selection(h), latest = await selection(h)
      latest.read.resolve({ memberships: [] }); await latest.done
      if (result === "success") old.read.resolve({ memberships: [ordinary] })
      else old.read.reject(Object.assign(new Error("old denied"), { httpStatus: 403 }))
      await old.done
      expect(h.el("memberships").children).toHaveLength(0)
      expect(h.el("memberships-status").textContent).toBe("Gösterilecek üyelik bulunmuyor.")
      expect(h.el("memberships-refresh").disabled).toBe(false)
    })

    it("clears the old list while refresh scope revalidation is denied and ignores old pending data", async () => {
      const h = createUiHarness(), old = await selection(h)
      const denied = h.el("memberships-refresh").onclick()
      h.state.pending.at(-1)!.reject(Object.assign(new Error("private foreign diagnostic"), { httpStatus: 403 })); await denied
      old.read.resolve({ memberships: [ordinary] }); await old.done
      expect(h.el("memberships").children).toHaveLength(0)
      expect(h.el("memberships-status").textContent).toBe("Üyelik listesini görüntüleme izniniz yok.")
      expect(h.el("memberships").ariaBusy).toBe("false")
      expect(h.el("memberships-refresh").hidden).toBe(true)
      expect(h.state.url).toBe("/organization")
    })

    it("does not let a late foreign-scope error replace a newer list state", async () => {
      const h = createUiHarness(), old = await selection(h), latest = await selection(h, "daorg_other")
      latest.read.resolve({ memberships: [] }); await latest.done
      old.read.reject(Object.assign(new Error("private old error"), { httpStatus: 403 })); await old.done
      expect(h.state.url).toBe("/organization/daorg_other")
      expect(h.el("memberships-status").textContent).toBe("Gösterilecek üyelik bulunmuyor.")
      expect(h.el("memberships").children).toHaveLength(0)
    })

    it("treats malformed successful data as an error rather than empty or partial information", async () => {
      const h = createUiHarness(), s = await selection(h)
      s.read.resolve({ memberships: [ordinary, null] }); await s.done
      expect(h.el("memberships").children).toHaveLength(0)
      expect(h.el("memberships-status").textContent).toBe("Üyelik listesi yüklenemedi. Yeniden deneyin.")
      const invalid = await selection(h)
      invalid.read.resolve({}); await invalid.done
      expect(h.el("memberships-status").textContent).toBe("Üyelik listesi yüklenemedi. Yeniden deneyin.")
    })

    it("preserves HTTP status from the shipped api helper for safe UI classification", async () => {
      const source = renderOrganizationConsole("${nonce}")
      const apiSource = source.slice(source.indexOf("  async function api("), source.indexOf("  function clearNotifications()"))
      for (const httpStatus of [401, 403, 404, 503]) {
        const context = createContext({ viewEpoch: 0, csrf: "synthetic", fetch: async () => ({ ok: false, status: httpStatus, json: async () => ({ message: "private diagnostic" }) }) })
        runInContext(apiSource, context)
        await expect(runInContext("api('memberships?organization=daorg_test')", context)).rejects.toHaveProperty("httpStatus", httpStatus)
      }
      expect(source).toContain('id="memberships-status" role="status" aria-live="polite" aria-atomic="true"')
      expect(source).toContain('id="memberships" aria-describedby="memberships-status" aria-busy="false"')
    })

    it("shows only the protected Owner a legacy Admin to Member reduction", async () => {
      const h=createUiHarness()
      runInContext("currentPersonId='p_owner'",h.context)
      const select=h.select(orgId)
      h.state.pending[0].resolve({organizations:[{id:orgId,name:"Test Org",role:"owner"}]})
      await settle()
      const members=[
        {id:"mem_owner",person_id:"p_owner",role:"owner",status:"active",protected_owner:true},
        {id:"mem_ordinary",person_id:"p_ordinary",role:"member",status:"active",protected_owner:false},
        {id:"mem_legacy",person_id:"p_legacy",role:"admin",status:"active",protected_owner:false}
      ]
      h.state.pending.find(p=>p.path===`/organization/memberships?organization=${orgId}`)!.resolve({memberships:members})
      await settle(); await makeDrainEmployees(h)()
      await select
      await settle()
      const elements=h.el("memberships").children
      expect(elements.filter((e:any)=>e.tag==="select")).toHaveLength(0)
      expect(elements.some((e:any)=>e.textContent?.includes("Rolü kaydet mem_ordinary"))).toBe(false)
      const button=elements.find((e:any)=>e.tag==="button"&&e.textContent==="Eski şirket Admin kaydını Üye yap mem_legacy")
      expect(button).toBeDefined()
      const change=button.onclick()
      const post=h.state.pending.find(p=>p.path==="/organization/memberships"&&p.options?.method==="POST")
      expect(JSON.parse(post!.options.body)).toEqual({
        organization_id:orgId,membership_id:"mem_legacy",role:"member"
      })
      post!.resolve({membership:{id:"mem_legacy",role:"member",status:"active"}})
      await settle()
      const orgRefresh=h.state.pending.filter(p=>p.path===`organizations?id=${orgId}`).at(-1)!
      orgRefresh.resolve({organizations:[{id:orgId,name:"Test Org",role:"owner"}]})
      await settle()
      const memRefresh=h.state.pending.filter(p=>p.path===`/organization/memberships?organization=${orgId}`).at(-1)!
      memRefresh.resolve({memberships:members.map(m=>m.id==="mem_legacy"?{...m,role:"member"}:m)})
      await settle(); await makeDrainEmployees(h)()
      await change
      expect(h.state.status).toBe("Eski Admin kaydı Üye olarak güncellendi")
      expect(h.el("memberships").children.some((e:any)=>e.textContent?.includes("Eski şirket Admin kaydını Üye yap"))).toBe(false)
    })

    it("employees pagination: next fetches page 2 and prev returns to page 1 (#778 GAP F2)", async () => {
      const h = createUiHarness()
      runInContext("currentPersonId='p_owner'", h.context)
      const select = h.select(orgId)
      h.state.pending[0].resolve({ organizations: [{ id: orgId, name: "Test Org", role: "owner" }] })
      await settle()
      const ownerRow = { id: "mem_owner", person_id: "p_owner", role: "owner", status: "active", protected_owner: true }
      h.state.pending.find(p => p.path === `/organization/memberships?organization=${orgId}`)!.resolve({ memberships: [ownerRow] })
      await settle()
      const empCall = () => h.state.pending.filter(p => p.path.includes("mode=employees")).at(-1)!
      const emp1 = { membership_id: "mem_e1", person_id: "p_e1", role: "member", status: "active", protected_owner: false, display_name: "Birinci Çalışan", mobile_phone: null, company_alias: null, invitation_email: null, actor_type: null, actor_id: null }
      const emp2 = { ...emp1, membership_id: "mem_e2", display_name: "İkinci Çalışan" }
      // Page 1 loads automatically for the protected Owner.
      expect(h.state.pending.map(p => p.path).join("\n")).toContain("mode=employees")
      expect(empCall().path).not.toContain("cursor=")
      empCall().resolve({ employees: [emp1], has_more: true, next_cursor: "mem_e1" })
      await settle()
      // DR-01: drain the additive owner-removals fetch spawned after
      // employees so it cannot stall the pagination assertions.
      await makeDrainEmployees(h)()
      expect(h.el("employees").children).toHaveLength(1)
      // Next: fetches with page-1 last-row cursor.
      const nextDone = h.el("employees-next").onclick()
      await settle()
      expect(empCall().path).toContain("cursor=mem_e1")
      empCall().resolve({ employees: [emp2], has_more: false, next_cursor: null })
      await nextDone
      await settle()
      // Prev: must refetch page 1 (no cursor), not re-render page 2.
      const prevDone = h.el("employees-prev").onclick()
      await settle()
      expect(empCall().path).not.toContain("cursor=")
      empCall().resolve({ employees: [emp1], has_more: true, next_cursor: "mem_e1" })
      await prevDone
      await select
    })

    it("DR-01: demoted target member reaches panel + review button via memberships() (FND-A2-UI)", async () => {
      const h = createUiHarness()
      runInContext("currentPersonId='p_target';currentOrg='" + orgId + "';organizationRequest=1", h.context)
      const reply = (path: string, data: any) => h.state.pending.filter(p => p.path === path).at(-1)!.resolve(data)
      const flow = runInContext(`memberships(${JSON.stringify(orgId)}, organizationRequest)`, h.context)
      await settle()
      reply(`/organization/memberships?organization=${orgId}`, { memberships: [
        { id: "mem_owner", person_id: "p_owner", role: "owner", status: "active", protected_owner: true, display_name: "Sahip", mobile_phone: null, invitation_email: null, current_verified_email: null, contact_display_name: null, contact_business_email: null, contact_business_phone: null, contact_status: null },
        { id: "mem_target", person_id: "p_target", role: "member", status: "active", protected_owner: false, display_name: "Hedef", mobile_phone: null, invitation_email: null, current_verified_email: null, contact_display_name: null, contact_business_email: null, contact_business_phone: null, contact_status: null },
      ] })
      await settle()
      const remGet = h.state.pending.find(p => p.path.startsWith("/organization/owner-removals"))!
      expect(remGet).toBeDefined()
      remGet.resolve({ removals: [
        { id: "rem_executed", state: "executed", target_person_id: "p_target", reason: null, notice_at: null },
      ] })
      await flow
      await settle()
      expect(h.el("owner-removals-panel").hidden).toBe(false)
      const flat = h.el("owner-removals").children.flatMap((r: any) => r.children.map((c: any) => c.textContent))
      expect(flat).toContain("İnceleme iste")
      expect(flat).not.toContain("İtiraz et")
    })

    it("DR-01: canonical states render object/execute/review buttons only where allowed", async () => {
      const h = createUiHarness()
      runInContext("currentPersonId='p_target'", h.context)
      const done = h.select(orgId)
      h.state.pending[0].resolve({ organizations: [{ id: orgId, name: "Test Org", role: "member" }] })
      await settle()
      const call = runInContext(`loadOwnerRemovals(${JSON.stringify(orgId)}, organizationRequest)`, h.context)
      await settle()
      const get = h.state.pending.find(p => p.path.startsWith("/organization/owner-removals") && p.options?.method !== "POST")!
      expect(get).toBeDefined()
      get.resolve({ removals: [
        { id: "rem_pending", state: "pending_objection", target_person_id: "p_target", reason: "güven", notice_at: null },
        { id: "rem_executed", state: "executed", target_person_id: "p_target", reason: null, notice_at: null },
        { id: "rem_other_pending", state: "pending_objection", target_person_id: "p_other", reason: null, notice_at: null },
      ] })
      await call
      await settle()
      const rows = h.el("owner-removals").children
      const texts = rows.map((r: any) => JSON.stringify(r.children.map((c: any) => c.textContent)))
      expect(texts.some(t => t.includes("İtiraz et"))).toBe(true)
      expect(texts.some(t => t.includes("Yürüt (10. gün)"))).toBe(true)
      expect(texts.some(t => t.includes("İnceleme iste"))).toBe(true)
      const flat = rows.flatMap((r: any) => r.children.map((c: any) => c.textContent))
      expect(flat.filter((t: string) => t === "İtiraz et")).toHaveLength(1)
      expect(flat.filter((t: string) => t === "İnceleme iste")).toHaveLength(1)
      void done
    })
  })
})
