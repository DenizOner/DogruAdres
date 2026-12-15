import { GET, POST } from "../hr/route"
import { access, csrf, enabled } from "../../../infrastructure/http/security"
import { verifyTaxCertificateWithClamd, TaxCertificateScannerUnavailable } from "../../../modules/dogruadres-access/organizations/documents/tax-certificate-scanner"
import { writePrivateTaxCertificate, readPrivateTaxCertificate } from "../../../modules/dogruadres-access/organizations/documents/private-tax-certificate-store"
import { DOGRUADRES_HR_MODULE } from "../../../modules/dogruadres-hr"

jest.mock("../../../infrastructure/http/security", () => ({
  access: jest.fn(),
  csrf: jest.fn(async () => true),
  enabled: jest.fn(() => true),
  sessionToken: jest.fn(() => "synthetic-token"),
}))

jest.mock("../../../modules/dogruadres-access/organizations/documents/tax-certificate-scanner", () => {
  class TaxCertificateScannerUnavailable extends Error {
    constructor() { super("scanner unavailable") }
  }
  return {
    TaxCertificateScannerUnavailable,
    verifyTaxCertificateWithClamd: jest.fn(async () => "clamav/28001/1700000000000"),
  }
})

jest.mock("../../../modules/dogruadres-access/organizations/documents/tax-certificate-policy", () => {
  class InvalidTaxCertificate extends Error {
    constructor() { super("invalid document") }
  }
  return {
    InvalidTaxCertificate,
    TAX_CERTIFICATE_MAX_BYTES: 10485760,
    prepareTaxCertificate: jest.fn(() => ({
      internalName: "11111111-2222-4333-8444-555555555555.pdf",
      mimeType: "application/pdf",
      compression: "none",
      originalByteLength: 9,
      originalSha256: "a".repeat(64),
      storedBytes: Buffer.from("pdf-bytes"),
    })),
  }
})

jest.mock("../../../modules/dogruadres-access/organizations/documents/private-tax-certificate-store", () => ({
  writePrivateTaxCertificate: jest.fn(async () => ({
    storageKey: "11111111-2222-4333-8444-555555555555",
    internalName: "11111111-2222-4333-8444-555555555555.pdf",
    mimeType: "application/pdf",
    compression: "none",
    originalByteLength: 9,
    originalSha256: "a".repeat(64),
    storedByteLength: 9,
  })),
  readPrivateTaxCertificate: jest.fn(async () => Buffer.from("pdf-bytes")),
}))

/** HR-REM-04 route contract: uploads are authorized BEFORE scanning, the
 * scanner/store are platform primitives, and only server-computed scan
 * metadata reaches the HR service. Scanner/store failures fail closed
 * (503) without persisting a version. */
describe("HR document upload/download route contract (mocked scanner/store)", () => {
  const org = "daorg_testorg"
  const employeeId = "dahem_emp1"
  let hrService: any
  let accessService: any
  let req: any
  let res: any

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.DOGRUADRES_TAX_CERTIFICATE_DIR = "/tmp/hr-test-private-store"
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(verifyTaxCertificateWithClamd as jest.Mock).mockResolvedValue("clamav/28001/1700000000000")
    ;(writePrivateTaxCertificate as jest.Mock).mockResolvedValue({
      storageKey: "11111111-2222-4333-8444-555555555555",
      internalName: "11111111-2222-4333-8444-555555555555.pdf",
      mimeType: "application/pdf", compression: "none",
      originalByteLength: 9, originalSha256: "a".repeat(64), storedByteLength: 9,
    })
    ;(readPrivateTaxCertificate as jest.Mock).mockResolvedValue(Buffer.from("pdf-bytes"))
    accessService = {
      personalAuthorizedHrDecision: jest.fn(async () => ({
        organization_id: org, person_id: "daprs_owner", actor_type: "user",
        actor_id: "user_owner", role: "owner",
      })),
    }
    ;(access as jest.Mock).mockReturnValue(accessService)
    hrService = {
      createDocument: jest.fn(async (_o: string, _e: string, input: any) => ({ id: "dahdc_doc1", employee_id: employeeId, category: "contract", title: input.title, status: "active", current_version_number: 1, valid_from: null, valid_to: null })),
      addDocumentVersion: jest.fn(async () => ({ id: "dahdv_v2", document_id: "dahdc_doc1", version_number: 2, content_type: "application/pdf", size_bytes: 9 })),
      getDocumentContent: jest.fn(async () => ({
        document_id: "dahdc_doc1", employee_id: employeeId, title: "Sozlesme", version_number: 1,
        record: {
          storageKey: "11111111-2222-4333-8444-555555555555",
          internalName: "11111111-2222-4333-8444-555555555555.pdf",
          mimeType: "application/pdf", compression: "none",
          originalByteLength: 9, originalSha256: "a".repeat(64), storedByteLength: 9,
        },
      })),
    }
    req = {
      query: {}, body: {}, headers: {},
      scope: { resolve: jest.fn((key: string) => (key === DOGRUADRES_HR_MODULE ? hrService : accessService)) },
    }
    res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() }
  })

  afterAll(() => { delete process.env.DOGRUADRES_TAX_CERTIFICATE_DIR })

  it("POST create_document scans, stores privately and delegates server-computed metadata", async () => {
    req.body = {
      action: "create_document", organization_id: org, employee_id: employeeId,
      title: "Sozlesme", category: "contract",
      filename: "sozlesme.pdf", file_base64: Buffer.alloc(100, 7).toString("base64"),
    }
    await POST(req, res)
    expect(verifyTaxCertificateWithClamd).toHaveBeenCalled()
    expect(writePrivateTaxCertificate).toHaveBeenCalled()
    expect(hrService.createDocument).toHaveBeenCalledTimes(1)
    const delegated = hrService.createDocument.mock.calls[0][2]
    expect(delegated.storage_key).toBe("11111111-2222-4333-8444-555555555555")
    expect(delegated.scanned_clamav_identity).toBe("clamav/28001/1700000000000")
    expect(delegated.sha256).toBe("a".repeat(64))
    expect(delegated.content_type).toBe("application/pdf")
  })

  it("POST create_document fails closed (503) when the scanner is unavailable; nothing persisted", async () => {
    ;(verifyTaxCertificateWithClamd as jest.Mock).mockRejectedValue(new TaxCertificateScannerUnavailable())
    req.body = {
      action: "create_document", organization_id: org, employee_id: employeeId,
      title: "Sozlesme", filename: "sozlesme.pdf",
      file_base64: Buffer.alloc(100, 7).toString("base64"),
    }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(writePrivateTaxCertificate).not.toHaveBeenCalled()
    expect(hrService.createDocument).not.toHaveBeenCalled()
  })

  it("POST create_document denies (403) before scanning when the caller lacks documents.manage", async () => {
    accessService.personalAuthorizedHrDecision.mockResolvedValue(null)
    req.body = {
      action: "create_document", organization_id: org, employee_id: employeeId,
      title: "Sozlesme", filename: "sozlesme.pdf",
      file_base64: Buffer.alloc(100, 7).toString("base64"),
    }
    await POST(req, res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(verifyTaxCertificateWithClamd).not.toHaveBeenCalled()
    expect(hrService.createDocument).not.toHaveBeenCalled()
  })

  it("POST add_document_version delegates scanned metadata", async () => {
    req.body = {
      action: "add_document_version", organization_id: org, document_id: "dahdc_doc1",
      filename: "sozlesme-v2.pdf", file_base64: Buffer.alloc(100, 7).toString("base64"),
    }
    await POST(req, res)
    expect(hrService.addDocumentVersion).toHaveBeenCalledTimes(1)
    expect(hrService.addDocumentVersion.mock.calls[0][2].scanned_clamav_identity).toBe("clamav/28001/1700000000000")
  })

  it("GET mode=document reads the private store and returns base64 bytes", async () => {
    req.query = { organization: org, mode: "document", document_id: "dahdc_doc1", version: "1" }
    await GET(req, res)
    expect(hrService.getDocumentContent).toHaveBeenCalledWith(org, "dahdc_doc1", 1, expect.any(Function))
    expect(readPrivateTaxCertificate).toHaveBeenCalled()
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      document_id: "dahdc_doc1", version_number: 1, mime_type: "application/pdf",
      content_base64: Buffer.from("pdf-bytes").toString("base64"),
    }))
  })

  it("GET mode=document returns 503 when the private store read fails", async () => {
    ;(readPrivateTaxCertificate as jest.Mock).mockRejectedValue(new Error("store corrupt"))
    req.query = { organization: org, mode: "document", document_id: "dahdc_doc1" }
    await GET(req, res)
    expect(res.status).toHaveBeenCalledWith(503)
  })
})
