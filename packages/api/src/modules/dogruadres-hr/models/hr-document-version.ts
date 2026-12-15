import { model } from "@medusajs/framework/utils"

export const HrDocumentVersion = model
  .define("da_hr_document_version", {
    id: model.id({ prefix: "dahdv" }).primaryKey(),
    organization_id: model.text(),
    document_id: model.text(),
    version_number: model.number(),
    storage_key: model.text().nullable(),
    content_type: model.text().nullable(),
    size_bytes: model.number().nullable(),
    sha256: model.text().nullable(),
    scanned_clamav_identity: model.text().nullable(),
    compression: model.text().nullable(),
    stored_byte_length: model.number().nullable(),
    uploaded_by_person_id: model.text(),
  })
  .indexes([
    {
      name: "IDX_da_hr_doc_version_doc_number_unique",
      on: ["document_id", "version_number"],
      unique: true,
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "da_hr_doc_version_number_positive",
      expression: '"version_number" > 0',
    },
    {
      name: "da_hr_doc_version_sha_shape",
      expression: '("sha256" IS NULL OR "sha256" ~ \'^[a-f0-9]{64}$\')',
    },
  ])
