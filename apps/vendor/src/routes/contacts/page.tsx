import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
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

type OrgInfo = {
  id: string
  name: string
  role: string
}

type ContactItem = {
  id: string
  organization_id: string
  person_id: string | null
  contact_type: ContactType
  display_name: string
  business_email: string | null
  business_phone: string | null
  tax_office: string | null
  tax_number: string | null
  notes: string | null
  status: "active" | "archived"
  departed_at: string | null
}

type FormState = {
  display_name: string
  contact_type: ContactType
  business_email: string
  business_phone: string
  tax_office: string
  tax_number: string
  notes: string
}

const EMPTY_FORM: FormState = {
  display_name: "",
  contact_type: "other",
  business_email: "",
  business_phone: "",
  tax_office: "",
  tax_number: "",
  notes: "",
}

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

  const fetchContacts = useCallback(async (orgId: string) => {
    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    activeOrgFetchRef.current = orgId
    setContacts([])
    setLoadingContacts(true)
    setErrorMessage("")
    try {
      const res = await fetch(
        `/organization/contacts?organization_id=${encodeURIComponent(orgId)}`,
        {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        }
      )
      if (!res.ok) throw new Error("Rehber kayıtları alınamadı.")
      const data = await res.json()
      if (activeOrgFetchRef.current !== orgId) return
      setContacts(Array.isArray(data?.contacts) ? data.contacts : [])
    } catch (err: any) {
      if (err?.name === "AbortError" || activeOrgFetchRef.current !== orgId) return
      setContacts([])
      setErrorMessage(err?.message || "Kişiler yüklenirken hata oluştu.")
    } finally {
      if (activeOrgFetchRef.current === orgId) {
        setLoadingContacts(false)
      }
    }
  }, [])

  useEffect(() => {
    if (activeOrg) {
      fetchContacts(activeOrg.id)
    } else {
      abortControllerRef.current?.abort()
      setContacts([])
    }
    return () => abortControllerRef.current?.abort()
  }, [activeOrg, fetchContacts])

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return contacts.filter((c) => {
      if (typeFilter !== "all" && c.contact_type !== typeFilter) return false
      if (!q) return true
      return (
        c.display_name.toLowerCase().includes(q) ||
        (c.business_email ?? "").toLowerCase().includes(q) ||
        (c.business_phone ?? "").toLowerCase().includes(q)
      )
    })
  }, [contacts, searchQuery, typeFilter])

  const openCreate = () => {
    setSelectedContact(null)
    setForm(EMPTY_FORM)
    setErrorMessage("")
    setModalMode("create")
  }

  const openEdit = (c: ContactItem) => {
    setSelectedContact(c)
    setForm({
      display_name: c.display_name,
      contact_type: c.contact_type,
      business_email: c.business_email ?? "",
      business_phone: c.business_phone ?? "",
      tax_office: c.tax_office ?? "",
      tax_number: c.tax_number ?? "",
      notes: c.notes ?? "",
    })
    setErrorMessage("")
    setModalMode("edit")
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeOrg) return
    if (!form.display_name.trim()) {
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
          organization_id: activeOrg.id,
          display_name: form.display_name,
          contact_type: form.contact_type,
          business_email: form.business_email || null,
          business_phone: form.business_phone || null,
          tax_office: form.tax_office || null,
          tax_number: form.tax_number || null,
          notes: form.notes || null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.message || "Kayıt işlemi başarısız oldu.")
      setModalMode("none")
      setStatusMessage(modalMode === "edit" ? "Kişi kartı güncellendi." : "Yeni kişi kartı eklendi.")
      await fetchContacts(activeOrg.id)
    } catch (err: any) {
      setErrorMessage(err?.message || "İşlem sırasında hata oluştu.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleDepart = async (c: ContactItem) => {
    if (!activeOrg) return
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
        body: JSON.stringify({ organization_id: activeOrg.id, action: "depart" }),
      })
      if (!res.ok) throw new Error("Ayrılma kaydı işlenemedi.")
      setStatusMessage("Çalışan ayrılma durumu kaydedildi; iş geçmişi korundu.")
      await fetchContacts(activeOrg.id)
    } catch (err: any) {
      setErrorMessage(err?.message || "Hata oluştu.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (c: ContactItem) => {
    if (!activeOrg) return
    setSubmitting(true)
    setErrorMessage("")
    try {
      const res = await fetch(
        `/organization/contacts/${encodeURIComponent(c.id)}?organization_id=${encodeURIComponent(activeOrg.id)}`,
        {
          method: "DELETE",
          credentials: "include",
          headers: { ...(csrfToken ? { "x-csrf-token": csrfToken } : {}) },
        }
      )
      if (!res.ok) throw new Error("Kayıt silinemedi.")
      setStatusMessage("Kişi kartı silindi.")
      await fetchContacts(activeOrg.id)
    } catch (err: any) {
      setErrorMessage(err?.message || "Silme sırasında hata oluştu.")
    } finally {
      setSubmitting(false)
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
              <Table.HeaderCell>Tür</Table.HeaderCell>
              <Table.HeaderCell>İş E-postası</Table.HeaderCell>
              <Table.HeaderCell>İş Telefonu</Table.HeaderCell>
              <Table.HeaderCell>Durum</Table.HeaderCell>
              <Table.HeaderCell>İşlemler</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {filteredContacts.map((c) => (
              <Table.Row key={c.id}>
                <Table.Cell>{c.display_name}</Table.Cell>
                <Table.Cell>
                  <Badge color="grey">{TYPE_LABELS[c.contact_type]}</Badge>
                </Table.Cell>
                <Table.Cell>{c.business_email || "—"}</Table.Cell>
                <Table.Cell>{c.business_phone || "—"}</Table.Cell>
                <Table.Cell>
                  {c.departed_at ? (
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
                      onClick={() => openEdit(c)}
                      aria-label={`${c.display_name} düzenle`}
                    >
                      <PencilSquare /> Düzenle
                    </Button>
                    {c.contact_type === "employee" && !c.departed_at && (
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
                <Label htmlFor="contact-display-name">Görünen Ad / Ünvan *</Label>
                <Input
                  ref={firstInputRef}
                  id="contact-display-name"
                  required
                  value={form.display_name}
                  onChange={(e) => setForm({ ...form, display_name: e.target.value })}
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
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Kaydediliyor..." : "Kaydet"}
                </Button>
              </div>
            </form>
          </Container>
        </div>
      )}
    </Container>
  )
}
