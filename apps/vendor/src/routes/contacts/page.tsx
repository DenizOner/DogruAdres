import React, { useCallback, useEffect, useRef, useState } from "react"
import { defineRouteConfig } from "@mercurjs/dashboard-sdk"
import {
  Alert,
  Badge,
  Button,
  Container,
  Heading,
  Input,
  Label,
  Select,
  Table,
  Text,
  Textarea,
} from "@medusajs/ui"
import { PencilSquare, Plus, Trash, Users } from "@medusajs/icons"

export const config = defineRouteConfig({
  label: "Rehber",
  icon: Users,
  rank: 16,
})

type ContactType = "customer" | "supplier" | "employee" | "other"
type CardKind = "person" | "company" | "unknown"

type OrgInfo = {
  id: string
  name: string
  role: string
}

type ContactItem = {
  id: string
  organization_id: string
  person_id: string | null
  linked_membership_id?: string | null
  canonical_display_name?: string | null
  card_kind: CardKind
  first_name: string | null
  last_name: string | null
  legal_name: string | null
  company_alias?: string | null
  needs_reconciliation: boolean
  contact_type: ContactType
  display_name: string
  business_email: string | null
  business_phone: string | null
  tax_office: string | null
  tax_number: string | null
  notes: string | null
  status: "active" | "archived"
  departed_at: string | null
  active_relationship_types?: string[] | null
  employee_relationship_ended?: boolean | null
}

type RelationshipType = "customer" | "supplier" | "employee" | "representative" | "other"
type ChannelKind = "phone" | "email" | "address"
type ChannelPurpose = "general" | "billing" | "shipping" | "warehouse" | "headquarters"

type RelationshipItem = {
  id?: string
  relationship_type: RelationshipType
  related_contact_id?: string | null
  role_label?: string | null
  starts_at?: string | null
  ends_at?: string | null
  notes?: string | null
}

type ChannelItem = {
  id?: string
  channel_kind: ChannelKind
  label?: string | null
  purpose: ChannelPurpose
  value: string
  is_default?: boolean
}

type FormState = {
  display_name: string
  card_kind: CardKind
  first_name: string
  last_name: string
  legal_name: string
  company_alias: string
  contact_type: ContactType
  business_email: string
  business_phone: string
  tax_office: string
  tax_number: string
  notes: string
  relationships: RelationshipItem[]
  channels: ChannelItem[]
}

const EMPTY_FORM: FormState = {
  display_name: "",
  card_kind: "person",
  first_name: "",
  last_name: "",
  legal_name: "",
  company_alias: "",
  contact_type: "other",
  business_email: "",
  business_phone: "",
  tax_office: "",
  tax_number: "",
  notes: "",
  relationships: [],
  channels: [],
}

type DetailState = {
  contact: ContactItem
  relationships: RelationshipItem[]
  channels: ChannelItem[]
  vehicleLinks: Array<{ id?: string; plate?: string; label?: string; vin?: string }>
} | null

type ImportField = {
  key: string
  label: string
}

const IMPORT_FIELDS: ImportField[] = [
  { key: "display_name", label: "Görünen ad" },
  { key: "first_name", label: "Ad" },
  { key: "last_name", label: "Soyad" },
  { key: "legal_name", label: "Ticari unvan" },
  { key: "contact_type", label: "Tür" },
  { key: "business_email", label: "E-posta" },
  { key: "business_phone", label: "Telefon" },
  { key: "company_alias", label: "Şirket takma adı" },
  { key: "tax_office", label: "Vergi dairesi" },
  { key: "tax_number", label: "Vergi no" },
  { key: "notes", label: "Not" },
]

const TYPE_LABELS: Record<ContactType, string> = {
  customer: "Müşteri",
  supplier: "Tedarikçi",
  employee: "Çalışan",
  other: "Diğer",
}

export default function ContactsPage() {
  const [organizations, setOrganizations] = useState<OrgInfo[]>([])
  const [activeOrg, setActiveOrg] = useState<OrgInfo | null>(null)
  const [contacts, setContacts] = useState<ContactItem[]>([])
  const [loadingOrgs, setLoadingOrgs] = useState(true)
  const [loadingContacts, setLoadingContacts] = useState(false)
  const [csrfToken, setCsrfToken] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [typeFilter, setTypeFilter] = useState<string>("all")
  const [pageNextCursor, setPageNextCursor] = useState<string | null>(null)
  const [pageHasMore, setPageHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [detail, setDetail] = useState<DetailState>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailPersonId, setDetailPersonId] = useState("")
  const [newRelType, setNewRelType] = useState<RelationshipType>("customer")
  const [newRelRole, setNewRelRole] = useState("")
  const [newRelRelated, setNewRelRelated] = useState("")
  const [newChKind, setNewChKind] = useState<ChannelKind>("phone")
  const [newChPurpose, setNewChPurpose] = useState<ChannelPurpose>("general")
  const [newChValue, setNewChValue] = useState("")
  const [newChDefault, setNewChDefault] = useState(false)
  const [editChildrenLoading, setEditChildrenLoading] = useState(false)
  const [editChildrenFailed, setEditChildrenFailed] = useState(false)
  const [relatedOptions, setRelatedOptions] = useState<ContactItem[]>([])
  const [relatedQuery, setRelatedQuery] = useState("")
  const [orgMembers, setOrgMembers] = useState<Array<{ id: string; person_id: string; label: string }>>([])
  const [importState, setImportState] = useState<{
    format: "csv" | "xlsx"
    base64: string | null
    text: string | null
    columnMap: Record<string, string>
    headers: string[]
    contentHash: string | null
    summary: string
    importId: string
  } | null>(null)
  const [importBusy, setImportBusy] = useState(false)
  const [duplicateGroups, setDuplicateGroups] = useState<ContactItem[][]>([])
  const searchQueryRef = useRef("")
  const typeFilterRef = useRef("all")

  const [modalMode, setModalMode] = useState<"none" | "create" | "edit">("none")
  const [selectedContact, setSelectedContact] = useState<ContactItem | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")
  const [statusMessage, setStatusMessage] = useState("")
  const activeOrgFetchRef = useRef<string>("")
  const abortControllerRef = useRef<AbortController | null>(null)
  const modalRef = useRef<HTMLDivElement | null>(null)
  const firstInputRef = useRef<HTMLInputElement | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (modalMode !== "none") {
      triggerRef.current = document.activeElement as HTMLElement | null
      const timer = setTimeout(() => {
        firstInputRef.current?.focus()
      }, 20)
      return () => clearTimeout(timer)
    } else if (triggerRef.current) {
      triggerRef.current.focus()
      triggerRef.current = null
    }
  }, [modalMode])

  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault()
      setModalMode("none")
      return
    }
    if (e.key === "Tab" && modalRef.current) {
      const focusable = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  useEffect(() => {
    fetch("/personal/session", { credentials: "include", headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (typeof data?.csrf_token === "string") setCsrfToken(data.csrf_token)
      })
      .catch(() => {})
  }, [])

  const fetchOrganizations = useCallback(async () => {
    setLoadingOrgs(true)
    setErrorMessage("")
    try {
      const res = await fetch("/personal/organizations", {
        credentials: "include",
        headers: { Accept: "application/json" },
      })
      if (!res.ok) throw new Error("Kuruluş bilgileri alınamadı.")
      const data = await res.json()
      const orgs: OrgInfo[] = Array.isArray(data?.organizations) ? data.organizations : []
      setOrganizations(orgs)
      if (orgs.length > 0) setActiveOrg(orgs[0])
    } catch (err: any) {
      setErrorMessage(err?.message || "Kuruluşlar yüklenirken hata oluştu.")
    } finally {
      setLoadingOrgs(false)
    }
  }, [])

  useEffect(() => {
    fetchOrganizations()
  }, [fetchOrganizations])

  // S6b/REH-049: server-side search + keyset pagination (no client-side
  // whole-list filtering; the GET contract is now page-bounded).
  const fetchContacts = useCallback(async (orgId: string, cursor: string | null = null, append = false) => {
    if (!append) {
      abortControllerRef.current?.abort()
      setContacts([])
      setPageNextCursor(null)
      setPageHasMore(false)
      setLoadingContacts(true)
    }
    const controller = new AbortController()
    abortControllerRef.current = controller
    activeOrgFetchRef.current = orgId
    setErrorMessage("")
    if (append) setLoadingMore(true)
    try {
      const params = new URLSearchParams({ organization_id: orgId, limit: "50" })
      const q = searchQueryRef.current.trim()
      if (q) params.set("q", q)
      if (typeFilterRef.current !== "all") params.set("contact_type", typeFilterRef.current)
      if (cursor) params.set("cursor", cursor)
      const res = await fetch(`/organization/contacts?${params.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      })
      if (!res.ok) throw new Error("Rehber kayıtları alınamadı.")
      const data = await res.json()
      if (activeOrgFetchRef.current !== orgId) return
      const items: ContactItem[] = Array.isArray(data?.contacts) ? data.contacts : []
      setContacts((prev) => (append ? [...prev, ...items] : items))
      setPageHasMore(Boolean(data?.page?.has_more))
      setPageNextCursor(typeof data?.page?.next_cursor === "string" ? data.page.next_cursor : null)
    } catch (err: any) {
      if (err?.name === "AbortError" || activeOrgFetchRef.current !== orgId) return
      if (!append) setContacts([])
      setErrorMessage(err?.message || "Kişiler yüklenirken hata oluştu.")
    } finally {
      if (activeOrgFetchRef.current === orgId) {
        setLoadingContacts(false)
        setLoadingMore(false)
      }
    }
  }, [])

  useEffect(() => {
    searchQueryRef.current = searchQuery
    typeFilterRef.current = typeFilter
  }, [searchQuery, typeFilter])

  useEffect(() => {
    if (activeOrg) {
      setDetail(null)
      setDuplicateGroups([])
      setImportState(null)
      const t = setTimeout(() => fetchContacts(activeOrg.id), 300)
      return () => clearTimeout(t)
    } else {
      abortControllerRef.current?.abort()
      setContacts([])
      return () => abortControllerRef.current?.abort()
    }
  }, [activeOrg, searchQuery, typeFilter, fetchContacts])

  const filteredContacts = contacts

  const openCreate = () => {
    setSelectedContact(null)
    setForm(EMPTY_FORM)
    setErrorMessage("")
    setModalMode("create")
  }

  const openEdit = async (c: ContactItem) => {
    setSelectedContact(c)
    setForm({
      display_name: c.display_name,
      card_kind: c.card_kind,
      first_name: c.first_name ?? "",
      last_name: c.last_name ?? "",
      legal_name: c.legal_name ?? "",
      company_alias: c.company_alias ?? "",
      contact_type: c.contact_type,
      business_email: c.business_email ?? "",
      business_phone: c.business_phone ?? "",
      tax_office: c.tax_office ?? "",
      tax_number: c.tax_number ?? "",
      notes: c.notes ?? "",
      relationships: [],
      channels: [],
    })
    setErrorMessage("")
    setModalMode("edit")
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    setEditChildrenLoading(true)
    setEditChildrenFailed(false)
    try {
      const headers = { Accept: "application/json" }
      const [relRes, chRes] = await Promise.all([
        fetch(`/organization/contacts/${encodeURIComponent(c.id)}?organization_id=${encodeURIComponent(orgSnapshot)}&subresource=relationships`, { credentials: "include", headers }),
        fetch(`/organization/contacts/${encodeURIComponent(c.id)}?organization_id=${encodeURIComponent(orgSnapshot)}&subresource=channels`, { credentials: "include", headers }),
      ])
      if (activeOrgFetchRef.current !== orgSnapshot) return
      const relData = relRes.ok ? await relRes.json().catch(() => ({})) : {}
      const chData = chRes.ok ? await chRes.json().catch(() => ({})) : {}
      if (activeOrgFetchRef.current !== orgSnapshot) return
      if (!relRes.ok || !chRes.ok) {
        setEditChildrenFailed(true)
        setErrorMessage("İlişki ve kanal kayıtları yüklenemedi; düzenleme bu hâliyle kaydedilemez.")
        return
      }
      setForm((prev) => ({
        ...prev,
        relationships: Array.isArray(relData?.relationships) ? relData.relationships : [],
        channels: Array.isArray(chData?.channels) ? chData.channels : [],
      }))
    } catch {
      setEditChildrenFailed(true)
      setErrorMessage("İlişki ve kanal kayıtları yüklenemedi; düzenleme bu hâliyle kaydedilemez.")
    } finally {
      setEditChildrenLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    if (modalMode === "edit" && (editChildrenLoading || editChildrenFailed)) {
      setErrorMessage("İlişki/kanal kayıtları hazır olmadan kart kaydedilemez.")
      return
    }
    let partialNote = ""
    if (form.card_kind === "person" && (!form.first_name.trim() || !form.last_name.trim())) {
      setErrorMessage("Gerçek kişi kartında ad ve soyad zorunludur.")
      return
    }
    if (form.card_kind === "company" && !form.legal_name.trim()) {
      setErrorMessage("Şirket kartında ticari unvan zorunludur.")
      return
    }
    if (form.card_kind === "unknown" && !form.display_name.trim()) {
      setErrorMessage("Görünen ad zorunludur.")
      return
    }
    setSubmitting(true)
    setErrorMessage("")
    setStatusMessage("")
    try {
      const url =
        modalMode === "edit" && selectedContact
          ? `/organization/contacts/${encodeURIComponent(selectedContact.id)}`
          : "/organization/contacts"
      const res = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
        },
        body: JSON.stringify({
          organization_id: orgSnapshot,
          ...(modalMode === "edit" ? { action: "update" } : {}),
          display_name: form.display_name || undefined,
          card_kind: form.card_kind,
          first_name: form.first_name || null,
          last_name: form.last_name || null,
          legal_name: form.legal_name || null,
          company_alias: form.company_alias || null,
          contact_type: form.contact_type,
          business_email: form.business_email || null,
          business_phone: form.business_phone || null,
          tax_office: form.tax_office || null,
          tax_number: form.tax_number || null,
          notes: form.notes || null,
          ...(modalMode === "create"
            ? {
                client_mutation_id: `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
                relationships: form.relationships.map((r) => ({
                  relationship_type: r.relationship_type,
                  related_contact_id: r.related_contact_id || null,
                  role_label: r.role_label || null,
                })),
                channels: form.channels.map((ch) => ({
                  channel_kind: ch.channel_kind,
                  label: ch.label || null,
                  purpose: ch.purpose,
                  value: ch.value,
                  is_default: Boolean(ch.is_default),
                })),
              }
            : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message || "Kayıt işlemi başarısız oldu.")
      partialNote = "Kart alanları kaydedildi ancak "
      if (modalMode === "edit" && selectedContact) {
        // Multi-relationship/channel sets replace via subresource writes.
        const relRes = await fetch(`/organization/contacts/${encodeURIComponent(selectedContact.id)}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
          body: JSON.stringify({
            organization_id: orgSnapshot,
            subresource: "relationships",
            relationships: form.relationships.map((r) => ({
              relationship_type: r.relationship_type,
              related_contact_id: r.related_contact_id || null,
              role_label: r.role_label || null,
              starts_at: r.starts_at || null,
              ends_at: r.ends_at || null,
              notes: r.notes || null,
            })),
          }),
        })
        if (!relRes.ok) throw new Error(`${partialNote}ilişkiler kaydedilemedi.`)
        partialNote = "Kart alanları ve ilişkiler kaydedildi ancak "
        const chRes = await fetch(`/organization/contacts/${encodeURIComponent(selectedContact.id)}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
          body: JSON.stringify({
            organization_id: orgSnapshot,
            subresource: "channels",
            channels: form.channels.map((ch) => ({
              channel_kind: ch.channel_kind,
              label: ch.label || null,
              purpose: ch.purpose,
              value: ch.value,
              is_default: Boolean(ch.is_default),
            })),
          }),
        })
        if (!chRes.ok) throw new Error(`${partialNote}iletişim kanalları kaydedilemedi.`)
        partialNote = ""
      }
      // Org may have changed while the request was in flight; never refetch
      // or mutate UI state for a stale organization context.
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setModalMode("none")
      setStatusMessage(modalMode === "edit" ? "Kart güncellendi." : "Yeni kart eklendi.")
      await fetchContacts(orgSnapshot)
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "İşlem sırasında hata oluştu.")
      if (partialNote) void fetchContacts(orgSnapshot)
    } finally {
      setSubmitting(false)
    }
  }

  const handleDepart = async (c: ContactItem) => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    if (!window.confirm(`${c.display_name} için çalışan ayrılışı işaretlensin mi? Kart ve geçmiş kayıtlar korunur.`)) return
    setSubmitting(true)
    setErrorMessage("")
    try {
      const res = await fetch(`/organization/contacts/${encodeURIComponent(c.id)}`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
        },
        body: JSON.stringify({ organization_id: orgSnapshot, action: "depart" }),
      })
      if (!res.ok) throw new Error("Ayrılma kaydı işlenemedi.")
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage("Çalışan ayrılma durumu kaydedildi; iş geçmişi korundu.")
      await fetchContacts(orgSnapshot)
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Hata oluştu.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleArchiveToggle = async (c: ContactItem) => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    const action = c.status === "archived" ? "restore" : "archive"
    const label = action === "archive" ? "arşivlensin" : "yeniden etkinleştirilsin"
    if (!window.confirm(`${c.display_name} kartı ${label} mi?`)) return
    setSubmitting(true)
    setErrorMessage("")
    try {
      const res = await fetch(`/organization/contacts/${encodeURIComponent(c.id)}`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
        },
        body: JSON.stringify({ organization_id: orgSnapshot, action }),
      })
      if (!res.ok) throw new Error("Kart durumu güncellenemedi.")
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage(action === "archive" ? "Kart arşivlendi." : "Kart yeniden etkinleştirildi.")
      await fetchContacts(orgSnapshot)
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Hata oluştu.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (c: ContactItem) => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    if (!window.confirm(`${c.display_name} kartı silinsin mi? İlişkili iş kaydı olan kart silinemez.`)) return
    setSubmitting(true)
    setErrorMessage("")
    try {
      const res = await fetch(
        `/organization/contacts/${encodeURIComponent(c.id)}?organization_id=${encodeURIComponent(orgSnapshot)}`,
        {
          method: "DELETE",
          credentials: "include",
          headers: { ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
        }
      )
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message || "Kayıt silinemedi.")
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage("Kart silindi.")
      await fetchContacts(orgSnapshot)
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Silme sırasında hata oluştu.")
    } finally {
      setSubmitting(false)
    }
  }

  // A4: representative target lookup by server search (not the loaded page).
  const loadRelatedOptions = async (query: string) => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    try {
      const params = new URLSearchParams({ organization_id: orgSnapshot, limit: "50" })
      if (query.trim()) params.set("q", query.trim())
      const res = await fetch(`/organization/contacts?${params.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      })
      if (!res.ok) throw new Error("Kartlar bulunamadı.")
      const data = await res.json().catch(() => ({}))
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setRelatedOptions(Array.isArray(data?.contacts) ? data.contacts : [])
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Kartlar bulunamadı.")
    }
  }

  const postContactAction = async (contactId: string, body: Record<string, unknown>) => {
    const res = await fetch(`/organization/contacts/${encodeURIComponent(contactId)}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.message || "İşlem başarısız oldu.")
    return data
  }

  const loadDetail = async (c: ContactItem) => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    setDetailLoading(true)
    setErrorMessage("")
    try {
      const headers = { Accept: "application/json" }
      const [detailRes, relRes, chRes, memRes] = await Promise.all([
        fetch(`/organization/contacts/${encodeURIComponent(c.id)}/detail?organization=${encodeURIComponent(orgSnapshot)}&limit=1`, { credentials: "include", headers }),
        fetch(`/organization/contacts/${encodeURIComponent(c.id)}?organization_id=${encodeURIComponent(orgSnapshot)}&subresource=relationships`, { credentials: "include", headers }),
        fetch(`/organization/contacts/${encodeURIComponent(c.id)}?organization_id=${encodeURIComponent(orgSnapshot)}&subresource=channels`, { credentials: "include", headers }),
        fetch(`/organization/memberships?organization=${encodeURIComponent(orgSnapshot)}`, { credentials: "include", headers }).catch(() => null),
      ])
      if (activeOrgFetchRef.current !== orgSnapshot) return
      if (!detailRes.ok) throw new Error("Kart ayrıntısı alınamadı.")
      const detailData = await detailRes.json().catch(() => ({}))
      const relData = relRes.ok ? await relRes.json().catch(() => ({})) : {}
      const chData = chRes.ok ? await chRes.json().catch(() => ({})) : {}
      if (memRes && memRes.ok) {
        const memData = await memRes.json().catch(() => ({}))
        const members = Array.isArray(memData?.memberships) ? memData.memberships : Array.isArray(memData?.members) ? memData.members : []
        setOrgMembers(
          members
            .filter((m: { person_id?: string }) => m?.person_id)
            .map((m: { id: string; person_id: string; display_name?: string; person_name?: string; name?: string }) => ({ id: m.id, person_id: m.person_id, label: m.display_name || m.person_name || m.name || m.person_id }))
        )
      }
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setDetail({
        contact: detailData?.contact ?? c,
        relationships: Array.isArray(relData?.relationships) ? relData.relationships : [],
        channels: Array.isArray(chData?.channels) ? chData.channels : [],
        vehicleLinks: Array.isArray(detailData?.vehicle_links) ? detailData.vehicle_links : [],
      })
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Kart ayrıntısı alınamadı.")
    } finally {
      if (activeOrgFetchRef.current === orgSnapshot) setDetailLoading(false)
    }
  }

  const handleLinkPerson = async (personId: string, membershipId: string | null) => {
    if (!activeOrg || !detail) return
    const orgSnapshot = activeOrg.id
    try {
      await postContactAction(detail.contact.id, {
        organization_id: orgSnapshot,
        action: "link_person",
        person_id: personId,
        linked_membership_id: membershipId,
      })
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage("Kullanıcı karta bağlandı.")
      await fetchContacts(orgSnapshot)
      await loadDetail({ ...detail.contact })
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Person bağlanamadı.")
    }
  }

  const handleUnlinkPerson = async () => {
    if (!activeOrg || !detail) return
    const orgSnapshot = activeOrg.id
    if (!window.confirm("Kartın kullanıcı bağlantısı kaldırılsın mı?")) return
    try {
      await postContactAction(detail.contact.id, { organization_id: orgSnapshot, action: "unlink_person" })
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage("Kullanıcı bağlantısı kaldırıldı.")
      await fetchContacts(orgSnapshot)
      await loadDetail({ ...detail.contact })
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Bağlantı kaldırılamadı.")
    }
  }

  const handleSaveDetailChildren = async (relationships: RelationshipItem[], channels: ChannelItem[]) => {
    if (!activeOrg || !detail) return
    const orgSnapshot = activeOrg.id
    // A1: strip server objects to strict-schema field pickers before writes.
    const relPayload = relationships.map((x) => ({
      relationship_type: x.relationship_type,
      related_contact_id: x.related_contact_id || null,
      role_label: x.role_label || null,
      starts_at: x.starts_at || null,
      ends_at: x.ends_at || null,
      notes: x.notes || null,
    }))
    const chPayload = channels.map((x) => ({
      channel_kind: x.channel_kind,
      label: x.label || null,
      purpose: x.purpose,
      value: x.value,
      is_default: Boolean(x.is_default),
    }))
    let relCommitted = false
    try {
      await postContactAction(detail.contact.id, {
        organization_id: orgSnapshot,
        subresource: "relationships",
        relationships: relPayload,
      })
      relCommitted = true
      await postContactAction(detail.contact.id, {
        organization_id: orgSnapshot,
        subresource: "channels",
        channels: chPayload,
      })
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage("Kart ayrıntıları güncellendi.")
      await loadDetail({ ...detail.contact })
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(
        relCommitted
          ? "İlişkiler kaydedildi ancak iletişim kanalları kaydedilemedi. Sayfa yenilendi; eksik kısmı tekrar deneyin."
          : err?.message || "Ayrıntılar güncellenemedi."
      )
      await loadDetail({ ...detail.contact })
    }
  }

  const handleImportFile = async (file: File) => {
    if (!activeOrg) return
    const isXlsx = /\.xlsx$/i.test(file.name)
    const buf = new Uint8Array(await file.arrayBuffer())
    let binary = ""
    for (let i = 0; i < buf.length; i += 0x8000) {
      binary += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    }
    const state = {
      format: isXlsx ? "xlsx" as const : "csv" as const,
      base64: btoa(binary),
      text: isXlsx ? null : await file.text(),
      columnMap: {} as Record<string, string>,
      headers: [] as string[],
      contentHash: null as string | null,
      summary: "",
      importId: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    }
    setImportState(state)
    void runImportPreviewWith(state, {})
  }

  const runImportPreviewWith = async (
    state: NonNullable<typeof importState>,
    columnMap: Record<string, string>
  ) => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    setImportBusy(true)
    try {
      const body: Record<string, unknown> = { organization_id: orgSnapshot, format: state.format, column_map: columnMap }
      if (state.format === "xlsx") body.content_base64 = state.base64
      else body.content_text = state.text
      const res = await fetch("/organization/contacts/import", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message || "Önizleme oluşturulamadı.")
      if (activeOrgFetchRef.current !== orgSnapshot) return
      const rows = Array.isArray(data?.rows) ? data.rows : []
      const counts: Record<string, number> = {}
      for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1
      const headers: string[] = Array.isArray(data?.headers) ? data.headers : []
      const probes: Record<string, string[]> = {
        display_name: ["ad", "name", "unvan", "firma"],
        first_name: ["ad", "first"],
        last_name: ["soyad", "last"],
        legal_name: ["unvan", "legal", "firma"],
        contact_type: ["tür", "tur", "type"],
        business_email: ["eposta", "mail"],
        business_phone: ["telefon", "phone"],
        company_alias: ["takma", "alias"],
        tax_office: ["vergi daire"],
        tax_number: ["vergi no", "vkn"],
        notes: ["not", "note"],
      }
      const nextMap: Record<string, string> = { ...columnMap }
      for (const f of IMPORT_FIELDS) {
        if (!nextMap[f.key]) {
          const words = probes[f.key] ?? []
          const found = headers.find((h) => words.some((w) => h.toLocaleLowerCase("tr-TR").includes(w)))
          if (found) nextMap[f.key] = found
        }
      }
      // A6: first preview probed headers with an empty map; re-preview with
      // the guessed map so the bound hash always covers the approved map.
      if (Object.keys(columnMap).length === 0 && Object.keys(nextMap).length > 0) {
        void runImportPreviewWith(state, nextMap)
        return
      }
      setImportState({
        ...state,
        columnMap: nextMap,
        headers,
        contentHash: typeof data?.content_hash === "string" ? data.content_hash : null,
        summary: `Önizleme: ${rows.length} satır — ${Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(", ")}`,
      })
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Önizleme oluşturulamadı.")
    } finally {
      setImportBusy(false)
    }
  }

  const handleImportConfirm = async () => {
    if (!activeOrg || !importState?.contentHash) return
    const orgSnapshot = activeOrg.id
    if (!window.confirm("İçe aktarma onaylansın mı?")) return
    setImportBusy(true)
    try {
      const body: Record<string, unknown> = {
        action: "confirm",
        organization_id: orgSnapshot,
        format: importState.format,
        column_map: importState.columnMap,
        import_id: importState.importId,
        content_hash: importState.contentHash,
      }
      if (importState.format === "xlsx") body.content_base64 = importState.base64
      else body.content_text = importState.text
      const res = await fetch("/organization/contacts/import", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message || "İçe aktarma başarısız oldu.")
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage(`İçe aktarma tamam: oluşturuldu ${Array.isArray(data?.created) ? data.created.length : 0}, atlandı ${Array.isArray(data?.skipped) ? data.skipped.length : 0}.`)
      await fetchContacts(orgSnapshot)
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "İçe aktarma başarısız oldu.")
    } finally {
      setImportBusy(false)
    }
  }

  const loadDuplicates = async () => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    setErrorMessage("")
    try {
      const res = await fetch(`/organization/contacts/candidates?organization_id=${encodeURIComponent(orgSnapshot)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      })
      if (!res.ok) throw new Error("Tekrarlayanlar alınamadı.")
      const data = await res.json().catch(() => ({}))
      if (activeOrgFetchRef.current !== orgSnapshot) return
      const groups = Array.isArray(data?.candidates)
        ? data.candidates.map((g: any) => (Array.isArray(g?.contacts) ? g.contacts : [])).filter((g: ContactItem[]) => g.length >= 2)
        : []
      setDuplicateGroups(groups)
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Tekrarlayanlar alınamadı.")
    }
  }

  const handleMergeDuplicates = async (canonical: ContactItem, source: ContactItem) => {
    if (!activeOrg) return
    const orgSnapshot = activeOrg.id
    if (!window.confirm(`${source.display_name} kartı ${canonical.display_name} kartıyla birleştirilsin mi?`)) return
    try {
      const res = await fetch("/organization/contacts/merge", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
        body: JSON.stringify({
          action: "merge",
          organization_id: orgSnapshot,
          canonical_contact_id: canonical.id,
          source_contact_id: source.id,
          preserved_fields: {},
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message || "Birleştirme başarısız oldu.")
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setStatusMessage("Kartlar birleştirildi.")
      await fetchContacts(orgSnapshot)
      await loadDuplicates()
    } catch (err: any) {
      if (activeOrgFetchRef.current !== orgSnapshot) return
      setErrorMessage(err?.message || "Birleştirme başarısız oldu.")
    }
  }

  return (
    <Container className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Heading level="h1">Kuruluş Rehberi</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            Kuruluşunuza özel müşteri, tedarikçi ve çalışan kişi kartlarını yönetin.
          </Text>
        </div>
        <div className="flex items-center gap-3">
          {organizations.length > 1 && (
            <Select
              value={activeOrg?.id ?? ""}
              onValueChange={(val) => {
                const found = organizations.find((o) => o.id === val) ?? null
                setActiveOrg(found)
              }}
            >
              <Select.Trigger aria-label="Kuruluş seçimi">
                <Select.Value placeholder="Kuruluş seçin" />
              </Select.Trigger>
              <Select.Content>
                {organizations.map((org) => (
                  <Select.Item key={org.id} value={org.id}>
                    {org.name}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          )}
          <Button onClick={openCreate} disabled={!activeOrg || loadingOrgs}>
            <Plus /> Yeni Kişi Ekle
          </Button>
        </div>
      </div>

      {errorMessage && (
        <Alert variant="error" role="alert">
          {errorMessage}
        </Alert>
      )}
      {statusMessage && (
        <Alert variant="success" aria-live="polite">
          {statusMessage}
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="w-64">
          <Input
            aria-label="Rehberde ara"
            placeholder="Ad, e-posta veya telefon ara..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="w-48">
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <Select.Trigger aria-label="Kişi türü filtresi">
              <Select.Value placeholder="Tür" />
            </Select.Trigger>
            <Select.Content>
              <Select.Item value="all">Tüm Türler</Select.Item>
              <Select.Item value="customer">Müşteri</Select.Item>
              <Select.Item value="supplier">Tedarikçi</Select.Item>
              <Select.Item value="employee">Çalışan</Select.Item>
              <Select.Item value="other">Diğer</Select.Item>
            </Select.Content>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div>
          <Label htmlFor="vendor-contact-import-file">CSV / Excel İçe Aktar</Label>
          <Input
            id="vendor-contact-import-file"
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={!activeOrg || importBusy}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleImportFile(f)
              e.target.value = ""
            }}
          />
        </div>
        <Button variant="secondary" disabled={!activeOrg} onClick={() => void loadDuplicates()}>
          Tekrarlayanları Bul
        </Button>
      </div>

      {importState && (
        <Container className="flex flex-col gap-3 p-4">
          <Heading level="h3">İçe Aktarma</Heading>
          <Text size="small">Sütun eşlemesini kontrol edip önizlemeyi yenileyin; onay, önizlenen dosya içeriğiyle sınırlıdır.</Text>
          {importState.headers.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {IMPORT_FIELDS.map((f) => (
                <div key={f.key}>
                  <Label htmlFor={`import-map-${f.key}`}>{f.label}</Label>
                  <Select
                    value={(importState.columnMap[f.key] ?? "") as string}
                    onValueChange={(val) =>
                      setImportState({
                        ...importState,
                        columnMap: { ...importState.columnMap, [f.key]: val },
                        contentHash: null,
                        summary: "Eşleme değişti; onaylamadan önce önizlemeyi yenileyin.",
                      })
                    }
                  >
                    <Select.Trigger id={`import-map-${f.key}`}>
                      <Select.Value placeholder="— yok —" />
                    </Select.Trigger>
                    <Select.Content>
                      <Select.Item value="">— yok —</Select.Item>
                      {importState.headers.map((h) => (
                        <Select.Item key={h} value={h}>
                          {h}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select>
                </div>
              ))}
            </div>
          )}
          {importState.summary && <Text size="small">{importState.summary}</Text>}
          <div className="flex gap-2">
            <Button variant="secondary" disabled={importBusy} onClick={() => void runImportPreviewWith(importState, importState.columnMap)}>
              Önizlemeyi Yenile
            </Button>
            <Button disabled={importBusy || !importState.contentHash} onClick={() => void handleImportConfirm()}>
              Onayla ve İçe Aktar
            </Button>
          </div>
        </Container>
      )}

      {duplicateGroups.length > 0 && (
        <Container className="flex flex-col gap-3 p-4">
          <Heading level="h3">Tekrarlayan Aday Grupları</Heading>
          {duplicateGroups.map((group, gi) => (
            <div key={gi} className="flex flex-wrap items-center gap-2">
              <Text size="small">{group.map((x) => x.display_name).join(" / ")}</Text>
              {group.slice(1).map((src) => (
                <Button key={src.id} size="small" variant="secondary" onClick={() => void handleMergeDuplicates(group[0], src)}>
                  “{src.display_name}” kartını ilk karta birleştir
                </Button>
              ))}
            </div>
          ))}
          <Text size="small" className="text-ui-fg-subtle">
            Birleştirmeyi geri almak için Kuruluş Rehberi panelindeki ayırma işlemini kullanın.
          </Text>
        </Container>
      )}

      {detail && (
        <Container className="flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between">
            <Heading level="h3">Kart Ayrıntısı: {detail.contact.display_name}</Heading>
            <Button size="small" variant="secondary" onClick={() => setDetail(null)}>
              Kapat
            </Button>
          </div>
          <Text size="small">
            {detail.contact.card_kind === "company" ? "Şirket" : detail.contact.card_kind === "person" ? "Gerçek kişi" : "Bilinmiyor"} ·{" "}
            {TYPE_LABELS[detail.contact.contact_type]} · {detail.contact.status === "archived" ? "Arşivli" : "Aktif"}
            {detail.contact.company_alias ? ` · ${detail.contact.company_alias}` : ""}
          </Text>
          <div>
            <Text size="small" weight="plus">Bağlı Kullanıcı</Text>
            {detail.contact.person_id ? (
              <div className="flex items-center gap-2">
                <Text size="small">{detail.contact.canonical_display_name || "bağlı"}</Text>
                <Button size="small" variant="secondary" onClick={() => void handleUnlinkPerson()}>
                  Bağlantıyı Kaldır
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Select value={detailPersonId} onValueChange={setDetailPersonId}>
                  <Select.Trigger aria-label="Bağlanacak kullanıcı">
                    <Select.Value placeholder="Kullanıcı seç…" />
                  </Select.Trigger>
                  <Select.Content>
                    {orgMembers.map((m) => (
                      <Select.Item key={m.id} value={m.person_id}>
                        {m.label}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={!detailPersonId}
                  onClick={() => {
                    const member = orgMembers.find((m) => m.person_id === detailPersonId)
                    void handleLinkPerson(detailPersonId, member?.id ?? null)
                  }}
                >
                  Person Bağla
                </Button>
              </div>
            )}
          </div>
          <div>
            <Text size="small" weight="plus">İlişkiler</Text>
            {detail.relationships.length === 0 && <Text size="small">İlişki kaydı yok.</Text>}
            {detail.relationships.map((r, ri) => (
              <div key={r.id ?? ri} className="flex items-center gap-2">
                <Text size="small">
                  {r.relationship_type}
                  {r.role_label ? ` (${r.role_label})` : ""} — {r.ends_at ? "bitti" : "aktif"}
                </Text>
                {!r.ends_at && (
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                      void handleSaveDetailChildren(
                        detail.relationships.map((x, xi) =>
                          xi === ri ? { ...x, ends_at: new Date().toISOString() } : x
                        ),
                        detail.channels
                      )
                    }
                  >
                    İlişkiyi Bitir
                  </Button>
                )}
              </div>
            ))}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Select value={newRelType} onValueChange={(v) => setNewRelType(v as RelationshipType)}>
                <Select.Trigger aria-label="İlişki türü">
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  {(["customer", "supplier", "employee", "representative", "other"] as RelationshipType[]).map((t) => (
                    <Select.Item key={t} value={t}>
                      {t}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
              <Input aria-label="İlişki rolü" placeholder="Rol (isteğe bağlı)" value={newRelRole} onChange={(e) => setNewRelRole(e.target.value)} />
              {newRelType === "representative" && (
                <>
                  <Input
                    aria-label="Temsil edilen kart ara"
                    placeholder="Kart adıyla ara"
                    value={relatedQuery}
                    onChange={(e) => setRelatedQuery(e.target.value)}
                  />
                  <Button type="button" size="small" variant="secondary" onClick={() => void loadRelatedOptions(relatedQuery)}>
                    Kart Bul
                  </Button>
                  <Select value={newRelRelated} onValueChange={setNewRelRelated}>
                    <Select.Trigger aria-label="Temsil edilen kart">
                      <Select.Value placeholder="Temsil edilen kart…" />
                    </Select.Trigger>
                    <Select.Content>
                      {relatedOptions
                        .filter((x) => x.id !== detail.contact.id)
                        .map((x) => (
                          <Select.Item key={x.id} value={x.id}>
                            {x.display_name}
                          </Select.Item>
                        ))}
                    </Select.Content>
                  </Select>
                </>
              )}
              <Button
                size="small"
                variant="secondary"
                onClick={() => {
                  if (newRelType === "representative" && !newRelRelated) {
                    setErrorMessage("Temsilcilik ilişkisinde temsil edilen kart seçilmelidir.")
                    return
                  }
                  void handleSaveDetailChildren(
                    [
                      ...detail.relationships.map((x) => ({
                        relationship_type: x.relationship_type,
                        related_contact_id: x.related_contact_id || null,
                        role_label: x.role_label || null,
                        starts_at: x.starts_at || null,
                        ends_at: x.ends_at || null,
                        notes: x.notes || null,
                      })),
                      {
                        relationship_type: newRelType,
                        related_contact_id: newRelType === "representative" ? newRelRelated : null,
                        role_label: newRelRole.trim() || null,
                      },
                    ],
                    detail.channels
                  )
                }}
              >
                İlişki Ekle
              </Button>
            </div>
          </div>
          <div>
            <Text size="small" weight="plus">İletişim Kanalları</Text>
            {detail.channels.length === 0 && <Text size="small">Kanal kaydı yok.</Text>}
            {detail.channels.map((ch, ci) => (
              <Text key={ch.id ?? ci} size="small">
                {ch.channel_kind}/{ch.purpose}: {ch.value}
                {ch.is_default ? " (varsayılan)" : ""}
                {ch.label ? ` — ${ch.label}` : ""}
              </Text>
            ))}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Select value={newChKind} onValueChange={(v) => setNewChKind(v as ChannelKind)}>
                <Select.Trigger aria-label="Kanal türü">
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  {(["phone", "email", "address"] as ChannelKind[]).map((t) => (
                    <Select.Item key={t} value={t}>
                      {t}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
              <Select value={newChPurpose} onValueChange={(v) => setNewChPurpose(v as ChannelPurpose)}>
                <Select.Trigger aria-label="Kullanım amacı">
                  <Select.Value />
                </Select.Trigger>
                <Select.Content>
                  {(["general", "billing", "shipping", "warehouse", "headquarters"] as ChannelPurpose[]).map((t) => (
                    <Select.Item key={t} value={t}>
                      {t}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select>
              <Input aria-label="Kanal değeri" placeholder="Değer" value={newChValue} onChange={(e) => setNewChValue(e.target.value)} />
              <label className="flex items-center gap-1 text-ui-fg-subtle">
                <input type="checkbox" checked={newChDefault} onChange={(e) => setNewChDefault(e.target.checked)} aria-label="Varsayılan kanal" />
                Varsayılan
              </label>
              <Button
                size="small"
                variant="secondary"
                onClick={() => {
                  if (!newChValue.trim()) {
                    setErrorMessage("Kanal değeri zorunludur.")
                    return
                  }
                  void handleSaveDetailChildren(detail.relationships, [
                    ...detail.channels.map((x) => ({
                      channel_kind: x.channel_kind,
                      label: x.label || null,
                      purpose: x.purpose,
                      value: x.value,
                      is_default: newChDefault && x.channel_kind === newChKind && x.purpose === newChPurpose ? false : Boolean(x.is_default),
                    })),
                    { channel_kind: newChKind, purpose: newChPurpose, value: newChValue.trim(), is_default: newChDefault },
                  ])
                }}
              >
                Kanal Ekle
              </Button>
            </div>
          </div>
          {detail.vehicleLinks.length > 0 && (
            <div>
              <Text size="small" weight="plus">Bağlı Araçlar</Text>
              {detail.vehicleLinks.map((v, vi) => (
                <Text key={vi} size="small">
                  {String(v.plate || v.label || v.vin || v.id || "araç")}
                </Text>
              ))}
            </div>
          )}
        </Container>
      )}

      {loadingOrgs || loadingContacts ? (
        <Text size="small">Yükleniyor...</Text>
      ) : filteredContacts.length === 0 ? (
        <div className="rounded-lg border border-ui-border-base p-8 text-center">
          <Text className="text-ui-fg-subtle">
            Henüz kayıtlı kişi bulunmuyor. "Yeni Kişi Ekle" ile ilk kartı oluşturabilirsiniz.
          </Text>
        </div>
      ) : (
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Ad / Ünvan</Table.HeaderCell>
              <Table.HeaderCell>Kart Türü</Table.HeaderCell>
              <Table.HeaderCell>İlişki</Table.HeaderCell>
              <Table.HeaderCell>İş E-postası</Table.HeaderCell>
              <Table.HeaderCell>İş Telefonu</Table.HeaderCell>
              <Table.HeaderCell>Durum</Table.HeaderCell>
              <Table.HeaderCell>İşlemler</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {filteredContacts.map((c) => (
              <Table.Row key={c.id}>
                <Table.Cell>
                  {c.display_name}
                  {c.needs_reconciliation && (
                    <Badge color="orange">Sınıflandırma gerekli</Badge>
                  )}
                </Table.Cell>
                <Table.Cell>
                  <Badge color={c.card_kind === "company" ? "blue" : c.card_kind === "person" ? "grey" : "orange"}>
                    {c.card_kind === "company" ? "Şirket" : c.card_kind === "person" ? "Gerçek kişi" : "Bilinmiyor"}
                  </Badge>
                </Table.Cell>
                <Table.Cell>
                  <Badge color="grey">{TYPE_LABELS[c.contact_type]}</Badge>
                </Table.Cell>
                <Table.Cell>{c.business_email || "—"}</Table.Cell>
                <Table.Cell>{c.business_phone || "—"}</Table.Cell>
                <Table.Cell>
                  {(c.employee_relationship_ended ?? (Array.isArray(c.active_relationship_types) ? false : Boolean(c.departed_at))) ? (
                    <Badge color="orange">Ayrıldı</Badge>
                  ) : c.status === "archived" ? (
                    <Badge color="grey">Arşivli</Badge>
                  ) : (
                    <Badge color="green">Aktif</Badge>
                  )}
                </Table.Cell>
                <Table.Cell>
                  <div className="flex items-center gap-2">
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={detailLoading}
                      onClick={() => void loadDetail(c)}
                      aria-label={`${c.display_name} ayrıntısı`}
                    >
                      Detay
                    </Button>
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => void openEdit(c)}
                      aria-label={`${c.display_name} düzenle`}
                    >
                      <PencilSquare /> Düzenle
                    </Button>
                    {(Array.isArray(c.active_relationship_types)
                      ? c.active_relationship_types.includes("employee")
                      : c.contact_type === "employee" && !c.departed_at) && (
                      <Button
                        size="small"
                        variant="secondary"
                        disabled={submitting}
                        onClick={() => handleDepart(c)}
                      >
                        Ayrıldı İşaretle
                      </Button>
                    )}
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={submitting}
                      onClick={() => handleArchiveToggle(c)}
                    >
                      {c.status === "archived" ? "Geri Aç" : "Arşivle"}
                    </Button>
                    <Button
                      size="small"
                      variant="danger"
                      disabled={submitting}
                      onClick={() => handleDelete(c)}
                      aria-label={`${c.display_name} sil`}
                    >
                      <Trash />
                    </Button>
                  </div>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      )}

      {pageHasMore && pageNextCursor && activeOrg && (
        <div>
          <Button
            variant="secondary"
            disabled={loadingMore}
            onClick={() => void fetchContacts(activeOrg.id, pageNextCursor, true)}
          >
            {loadingMore ? "Yükleniyor..." : "Devamını Yükle"}
          </Button>
        </div>
      )}

      {modalMode !== "none" && (
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="contact-modal-title"
          onKeyDown={handleDialogKeyDown}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Container className="w-full max-w-lg p-6">
            <Heading id="contact-modal-title" level="h2" className="mb-4">
              {modalMode === "edit" ? "Kişi Kartını Düzenle" : "Yeni Kişi Kartı"}
            </Heading>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              <div>
                <Label htmlFor="contact-card-kind">Kart Türü</Label>
                <Select
                  value={form.card_kind}
                  onValueChange={(val) => setForm({ ...form, card_kind: val as CardKind })}
                >
                  <Select.Trigger id="contact-card-kind">
                    <Select.Value />
                  </Select.Trigger>
                  <Select.Content>
                    <Select.Item value="person">Gerçek kişi</Select.Item>
                    <Select.Item value="company">Şirket / İşletme</Select.Item>
                    <Select.Item value="unknown">Sınıflandırılmamış</Select.Item>
                  </Select.Content>
                </Select>
              </div>
              {form.card_kind === "person" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="contact-first-name">Ad *</Label>
                    <Input
                      ref={firstInputRef}
                      id="contact-first-name"
                      required
                      value={form.first_name}
                      onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="contact-last-name">Soyad *</Label>
                    <Input
                      id="contact-last-name"
                      required
                      value={form.last_name}
                      onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                    />
                  </div>
                </div>
              )}
              {form.card_kind === "company" && (
                <div>
                  <Label htmlFor="contact-legal-name">Ticari Unvan *</Label>
                  <Input
                    ref={firstInputRef}
                    id="contact-legal-name"
                    required
                    value={form.legal_name}
                    onChange={(e) => setForm({ ...form, legal_name: e.target.value })}
                  />
                </div>
              )}
              <div>
                <Label htmlFor="contact-display-name">Görünen Ad / Ünvan</Label>
                <Input
                  ref={form.card_kind === "unknown" ? firstInputRef : undefined}
                  id="contact-display-name"
                  value={form.display_name}
                  onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="contact-company-alias">Şirket Takma Adı</Label>
                <Input
                  id="contact-company-alias"
                  value={form.company_alias}
                  onChange={(e) => setForm({ ...form, company_alias: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="contact-type">Kişi Türü</Label>
                <Select
                  value={form.contact_type}
                  onValueChange={(val) => setForm({ ...form, contact_type: val as ContactType })}
                >
                  <Select.Trigger id="contact-type">
                    <Select.Value />
                  </Select.Trigger>
                  <Select.Content>
                    <Select.Item value="customer">Müşteri</Select.Item>
                    <Select.Item value="supplier">Tedarikçi</Select.Item>
                    <Select.Item value="employee">Çalışan</Select.Item>
                    <Select.Item value="other">Diğer</Select.Item>
                  </Select.Content>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="contact-email">İş E-postası</Label>
                  <Input
                    id="contact-email"
                    type="email"
                    value={form.business_email}
                    onChange={(e) => setForm({ ...form, business_email: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="contact-phone">İş Telefonu</Label>
                  <Input
                    id="contact-phone"
                    value={form.business_phone}
                    onChange={(e) => setForm({ ...form, business_phone: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label>İlişkiler</Label>
                {form.relationships.map((r, ri) => (
                  <div key={ri} className="flex flex-wrap items-center gap-2">
                    <Select
                      value={r.relationship_type}
                      onValueChange={(val) =>
                        setForm({ ...form, relationships: form.relationships.map((x, xi) => (xi === ri ? { ...x, relationship_type: val as RelationshipType } : x)) })
                      }
                    >
                      <Select.Trigger aria-label={`İlişki ${ri + 1} türü`}>
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        {(["customer", "supplier", "employee", "representative", "other"] as RelationshipType[]).map((t) => (
                          <Select.Item key={t} value={t}>
                            {t}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select>
                    <Input
                      aria-label={`İlişki ${ri + 1} rolü`}
                      placeholder="Rol (isteğe bağlı)"
                      value={r.role_label ?? ""}
                      onChange={(e) =>
                        setForm({ ...form, relationships: form.relationships.map((x, xi) => (xi === ri ? { ...x, role_label: e.target.value } : x)) })
                      }
                    />
                    {r.relationship_type === "representative" && (
                      <>
                        <Input
                          aria-label="Temsil edilen kart ara"
                          placeholder="Kart adıyla ara"
                          value={relatedQuery}
                          onChange={(e) => setRelatedQuery(e.target.value)}
                        />
                        <Button type="button" size="small" variant="secondary" onClick={() => void loadRelatedOptions(relatedQuery)}>
                          Kart Bul
                        </Button>
                        <Select
                          value={r.related_contact_id ?? ""}
                          onValueChange={(val) =>
                            setForm({ ...form, relationships: form.relationships.map((x, xi) => (xi === ri ? { ...x, related_contact_id: val } : x)) })
                          }
                        >
                          <Select.Trigger aria-label={`İlişki ${ri + 1} temsil edilen kart`}>
                            <Select.Value placeholder="Temsil edilen kart…" />
                          </Select.Trigger>
                          <Select.Content>
                            {r.related_contact_id &&
                              !relatedOptions.some((x) => x.id === r.related_contact_id) && (
                                <Select.Item value={r.related_contact_id}>{r.related_contact_id}</Select.Item>
                              )}
                            {relatedOptions
                              .filter((x) => x.id !== selectedContact?.id)
                              .map((x) => (
                                <Select.Item key={x.id} value={x.id}>
                                  {x.display_name}
                                </Select.Item>
                              ))}
                          </Select.Content>
                        </Select>
                      </>
                    )}
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      aria-label={`İlişki ${ri + 1} kaldır`}
                      onClick={() => setForm({ ...form, relationships: form.relationships.filter((_, xi) => xi !== ri) })}
                    >
                      Kaldır
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  onClick={() => setForm({ ...form, relationships: [...form.relationships, { relationship_type: "customer" }] })}
                >
                  İlişki Ekle
                </Button>
              </div>
              <div>
                <Label>İletişim Kanalları</Label>
                {form.channels.map((ch, ci) => (
                  <div key={ci} className="flex flex-wrap items-center gap-2">
                    <Select
                      value={ch.channel_kind}
                      onValueChange={(val) =>
                        setForm({ ...form, channels: form.channels.map((x, xi) => (xi === ci ? { ...x, channel_kind: val as ChannelKind } : x)) })
                      }
                    >
                      <Select.Trigger aria-label={`Kanal ${ci + 1} türü`}>
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        {(["phone", "email", "address"] as ChannelKind[]).map((t) => (
                          <Select.Item key={t} value={t}>
                            {t}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select>
                    <Select
                      value={ch.purpose}
                      onValueChange={(val) =>
                        setForm({ ...form, channels: form.channels.map((x, xi) => (xi === ci ? { ...x, purpose: val as ChannelPurpose } : x)) })
                      }
                    >
                      <Select.Trigger aria-label={`Kanal ${ci + 1} amacı`}>
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        {(["general", "billing", "shipping", "warehouse", "headquarters"] as ChannelPurpose[]).map((t) => (
                          <Select.Item key={t} value={t}>
                            {t}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select>
                    <Input
                      aria-label={`Kanal ${ci + 1} değeri`}
                      placeholder="Değer"
                      value={ch.value}
                      onChange={(e) => setForm({ ...form, channels: form.channels.map((x, xi) => (xi === ci ? { ...x, value: e.target.value } : x)) })}
                    />
                    <label className="flex items-center gap-1 text-ui-fg-subtle">
                      <input
                        type="checkbox"
                        aria-label={`Kanal ${ci + 1} varsayılan`}
                        checked={Boolean(ch.is_default)}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            channels: form.channels.map((x, xi) =>
                              xi === ci
                                ? { ...x, is_default: e.target.checked }
                                : e.target.checked && x.channel_kind === ch.channel_kind && x.purpose === ch.purpose
                                  ? { ...x, is_default: false }
                                  : x
                            ),
                          })
                        }
                      />
                      Varsayılan
                    </label>
                    <Button
                      type="button"
                      size="small"
                      variant="secondary"
                      aria-label={`Kanal ${ci + 1} kaldır`}
                      onClick={() => setForm({ ...form, channels: form.channels.filter((_, xi) => xi !== ci) })}
                    >
                      Kaldır
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  onClick={() =>
                    setForm({ ...form, channels: [...form.channels, { channel_kind: "phone", purpose: "general", value: "", is_default: false }] })
                  }
                >
                  Kanal Ekle
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="contact-tax-office">Vergi Dairesi</Label>
                  <Input
                    id="contact-tax-office"
                    value={form.tax_office}
                    onChange={(e) => setForm({ ...form, tax_office: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="contact-tax-number">VKN / TCKN</Label>
                  <Input
                    id="contact-tax-number"
                    value={form.tax_number}
                    onChange={(e) => setForm({ ...form, tax_number: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="contact-notes">Kuruluş İçi Notlar</Label>
                <Textarea
                  id="contact-notes"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setModalMode("none")}>
                  Vazgeç
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || (modalMode === "edit" && (editChildrenLoading || editChildrenFailed))}
                >
                  {submitting ? "Kaydediliyor..." : editChildrenLoading && modalMode === "edit" ? "Yükleniyor..." : "Kaydet"}
                </Button>
              </div>
            </form>
          </Container>
        </div>
      )}
    </Container>
  )
}
