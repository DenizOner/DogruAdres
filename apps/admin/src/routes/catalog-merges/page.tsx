import { useCallback, useEffect, useRef, useState } from "react"
import {
  Alert,
  Badge,
  Button,
  Container,
  Heading,
  Input,
  Label,
  Table,
  Text,
  Textarea,
} from "@medusajs/ui"
import { ArrowPath, Link } from "@medusajs/icons"
import { apiGet, apiPost } from "../../lib/api"

export const config = {
  public: true,
  label: "Kanonik Ürün Eşleme",
  icon: Link,
  rank: 6,
}

type MappingItem = {
  id: string
  source_product_id: string
  canonical_product_id: string
  status: "active" | "unmerged"
  merge_reason: string
  unmerge_reason: string | null
  merged_at: string
  unmerged_at: string | null
}

type DuplicateSuggestion = {
  product_a_id: string
  product_b_id: string
  title_a: string
  title_b: string
  reason: string
}

export default function CatalogMergesPage() {
  const [mappings, setMappings] = useState<MappingItem[]>([])
  const [suggestions, setSuggestions] = useState<DuplicateSuggestion[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const [sourceId, setSourceId] = useState("")
  const [canonicalId, setCanonicalId] = useState("")
  const [mergeReason, setMergeReason] = useState("")
  const [submitting, setSubmitting] = useState(false)

  const [unmergeTarget, setUnmergeTarget] = useState<MappingItem | null>(null)
  const [unmergeReason, setUnmergeReason] = useState("")
  const unmergeModalRef = useRef<HTMLDivElement | null>(null)
  const unmergeReasonRef = useRef<HTMLTextAreaElement | null>(null)
  const unmergeTriggerRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (unmergeTarget) {
      unmergeTriggerRef.current = document.activeElement as HTMLElement | null
      const timer = setTimeout(() => {
        unmergeReasonRef.current?.focus()
      }, 20)
      return () => clearTimeout(timer)
    } else if (unmergeTriggerRef.current) {
      unmergeTriggerRef.current.focus()
      unmergeTriggerRef.current = null
    }
  }, [unmergeTarget])

  const handleUnmergeDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault()
      setUnmergeTarget(null)
      return
    }
    if (e.key === "Tab" && unmergeModalRef.current) {
      const focusable = Array.from(
        unmergeModalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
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

  const loadData = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const data = await apiGet<{
        mappings: MappingItem[]
        suggestions?: DuplicateSuggestion[]
      }>("/platform/catalog-merges?include_suggestions=true")
      setMappings(Array.isArray(data.mappings) ? data.mappings : [])
      setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : [])
    } catch (err: any) {
      setErrorMsg(err?.message || "Katalog eşlemeleri yüklenemedi.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const handleMerge = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      await apiPost("/platform/catalog-merges", {
        source_product_id: sourceId.trim(),
        canonical_product_id: canonicalId.trim(),
        reason: mergeReason.trim(),
      })
      setSuccessMsg("Ürünler kanonik kart altında birleştirildi.")
      setSourceId("")
      setCanonicalId("")
      setMergeReason("")
      await loadData()
    } catch (err: any) {
      setErrorMsg(err?.message || "Birleştirme işlemi başarısız oldu.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleUnmerge = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!unmergeTarget) return
    setSubmitting(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      await apiPost(`/platform/catalog-merges/${encodeURIComponent(unmergeTarget.id)}/unmerge`, {
        reason: unmergeReason.trim(),
      })
      setSuccessMsg("Ürün eşlemesi geri alındı.")
      setUnmergeTarget(null)
      setUnmergeReason("")
      await loadData()
    } catch (err: any) {
      setErrorMsg(err?.message || "Ayırma işlemi başarısız oldu.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Container className="flex flex-col gap-6 p-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <Heading level="h1">Kanonik Ürün Eşleme (Yönetici Onaylı)</Heading>
          <Text size="small" className="text-ui-fg-subtle">
            Benzer ürünleri otomatik birleştirmeden, gerekçeli yönetici kararıyla kanonik kart altında birleştirin veya ayırın.
          </Text>
        </div>
        <Button variant="secondary" onClick={loadData} disabled={loading}>
          <ArrowPath /> Yenile
        </Button>
      </div>

      {errorMsg && (
        <Alert variant="error" role="alert">
          {errorMsg}
        </Alert>
      )}
      {successMsg && (
        <Alert variant="success" aria-live="polite">
          {successMsg}
        </Alert>
      )}

      <Container className="p-4">
        <Heading level="h2" className="mb-3">
          Yeni Kanonik Birleştirme
        </Heading>
        <form onSubmit={handleMerge} className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <Label htmlFor="merge-source-id">Birleştirilecek Ürün (Y) *</Label>
            <Input
              id="merge-source-id"
              placeholder="prod_..."
              required
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="merge-canonical-id">Kanonik Görünür Ürün (X) *</Label>
            <Input
              id="merge-canonical-id"
              placeholder="prod_..."
              required
              value={canonicalId}
              onChange={(e) => setCanonicalId(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="merge-reason">Yönetici Gerekçesi *</Label>
            <Input
              id="merge-reason"
              placeholder="Aynı fiziksel ve ticari ürün..."
              required
              value={mergeReason}
              onChange={(e) => setMergeReason(e.target.value)}
            />
          </div>
          <div className="md:col-span-3 flex justify-end">
            <Button type="submit" disabled={submitting}>
              {submitting ? "İşleniyor..." : "Kanonik Kartta Birleştir"}
            </Button>
          </div>
        </form>
      </Container>

      {suggestions.length > 0 && (
        <Container className="p-4">
          <Heading level="h2" className="mb-2">
            Olası Tekrar Önerileri (Yalnızca Öneri)
          </Heading>
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>Ürün A</Table.HeaderCell>
                <Table.HeaderCell>Ürün B</Table.HeaderCell>
                <Table.HeaderCell>Not</Table.HeaderCell>
                <Table.HeaderCell>Hızlı Seçim</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {suggestions.map((s) => (
                <Table.Row key={`${s.product_a_id}-${s.product_b_id}`}>
                  <Table.Cell>{s.title_a}</Table.Cell>
                  <Table.Cell>{s.title_b}</Table.Cell>
                  <Table.Cell>{s.reason}</Table.Cell>
                  <Table.Cell>
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => {
                        setCanonicalId(s.product_a_id)
                        setSourceId(s.product_b_id)
                      }}
                    >
                      Forma Aktar
                    </Button>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </Container>
      )}

      <Container className="p-4">
        <Heading level="h2" className="mb-3">
          Eşleme Geçmişi
        </Heading>
        {loading ? (
          <Text size="small">Yükleniyor...</Text>
        ) : mappings.length === 0 ? (
          <Text size="small" className="text-ui-fg-subtle">
            Henüz kayıtlı kanonik ürün eşlemesi yok.
          </Text>
        ) : (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>Kaynak Ürün (Y)</Table.HeaderCell>
                <Table.HeaderCell>Kanonik Ürün (X)</Table.HeaderCell>
                <Table.HeaderCell>Gerekçe</Table.HeaderCell>
                <Table.HeaderCell>Durum</Table.HeaderCell>
                <Table.HeaderCell>İşlem</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {mappings.map((m) => (
                <Table.Row key={m.id}>
                  <Table.Cell>{m.source_product_id}</Table.Cell>
                  <Table.Cell>{m.canonical_product_id}</Table.Cell>
                  <Table.Cell>{m.merge_reason}</Table.Cell>
                  <Table.Cell>
                    {m.status === "active" ? (
                      <Badge color="green">Aktif</Badge>
                    ) : (
                      <Badge color="grey">Ayrıldı</Badge>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    {m.status === "active" && (
                      <Button
                        size="small"
                        variant="danger"
                        onClick={() => {
                          setUnmergeTarget(m)
                          setUnmergeReason("")
                        }}
                      >
                        Ayır
                      </Button>
                    )}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        )}
      </Container>

      {unmergeTarget && (
        <div
          ref={unmergeModalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="unmerge-modal-title"
          onKeyDown={handleUnmergeDialogKeyDown}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <Container className="w-full max-w-md p-6">
            <Heading id="unmerge-modal-title" level="h2" className="mb-3">
              Eşlemeyi Geri Al
            </Heading>
            <form onSubmit={handleUnmerge} className="flex flex-col gap-4">
              <div>
                <Label htmlFor="unmerge-reason">Ayırma Gerekçesi *</Label>
                <Textarea
                  ref={unmergeReasonRef}
                  id="unmerge-reason"
                  required
                  value={unmergeReason}
                  onChange={(e) => setUnmergeReason(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setUnmergeTarget(null)}>
                  Vazgeç
                </Button>
                <Button type="submit" variant="danger" disabled={submitting}>
                  {submitting ? "Ayrılıyor..." : "Onayla ve Ayır"}
                </Button>
              </div>
            </form>
          </Container>
        </div>
      )}
    </Container>
  )
}
