import { z } from "@medusajs/framework/zod"

import { isValidOrganizationSlug } from "../organization-slug"

// The six activity declarations have no verified status, discount, Organization
// or Store entitlement. The customer's submitted profile is only a draft.
export const declaredActivityCodes=[
  "service_repair","retail_store","wholesale_distribution",
  "manufacturing","fleet_operations","insurance_claims"
] as const

// Technical draft hygiene only; not validation of a legal name, a verified
// landline, jurisdiction, tax identifier or official registration document.
export const draftPayload=z.object({
  application_id:z.string().regex(/^daorgapp_[0-9a-f]{32}$/),
  expected_version:z.number().int().min(0).max(2147483646),
  business_kind:z.enum(["individual_business","legal_company"]),
  declared_activities:z.array(z.enum(declaredActivityCodes)).min(1).max(6)
    .refine(items=>new Set(items).size===items.length),
  primary_activity:z.enum(declaredActivityCodes),
  legal_name:z.string().trim().min(2).max(200)
    .refine(s=>!/[\x00-\x1f\x7f]/.test(s)),
  landline_phone:z.string().trim().min(7).max(40)
    .regex(/^[+0-9 ()-]+$/)
    .refine(s=>(s.match(/[0-9]/g)||[]).length>=7),
  tax_identifier:z.preprocess(v=>v===""?undefined:v,z.string().trim().regex(/^[0-9]{10,11}$/).optional()),
  // Optional applicant-chosen workspace short name. Format/reserved-word
  // validity is enforced here; availability is advisory (approval re-resolves
  // under the global slug lock and suffixes when taken).
  requested_slug:z.preprocess(v=>v===""?undefined:v,z.string().trim().min(3).max(60)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .refine(isValidOrganizationSlug,"Invalid organization slug").optional()),
}).strict().superRefine((data,ctx)=>{
  if(!data.declared_activities.includes(data.primary_activity)){
    ctx.addIssue({code:z.ZodIssueCode.custom,message:"Primary activity must be declared",path:["primary_activity"]})
  }
  if(data.tax_identifier!==undefined){
    if(data.business_kind==="legal_company"&&data.tax_identifier.length!==10){
      ctx.addIssue({code:z.ZodIssueCode.custom,message:"Legal company requires 10-digit VKN",path:["tax_identifier"]})
    }
    if(data.business_kind==="individual_business"&&![10,11].includes(data.tax_identifier.length)){
      ctx.addIssue({code:z.ZodIssueCode.custom,message:"Individual business requires 10-digit VKN or 11-digit TCKN",path:["tax_identifier"]})
    }
  }
})
export type DraftPayload=z.infer<typeof draftPayload>

export const withdrawDraftPayload=z.object({
  action:z.literal("withdraw"),
  application_id:z.string().regex(/^daorgapp_[0-9a-f]{32}$/),
  expected_version:z.number().int().min(1).max(2147483646),
}).strict()
export type WithdrawDraftPayload=z.infer<typeof withdrawDraftPayload>

export const uploadDocumentPayload=z.object({
  action:z.literal("upload_document"),
  application_id:z.string().regex(/^daorgapp_[0-9a-f]{32}$/),
  expected_version:z.number().int().min(1).max(2147483646),
  filename:z.string().trim().min(5).max(160),
  file_base64:z.string().min(11),
}).strict()
export type UploadDocumentPayload=z.infer<typeof uploadDocumentPayload>

export const submitApplicationPayload=z.object({
  action:z.literal("submit"),
  application_id:z.string().regex(/^daorgapp_[0-9a-f]{32}$/),
  expected_version:z.number().int().min(1).max(2147483646),
}).strict()
export type SubmitApplicationPayload=z.infer<typeof submitApplicationPayload>

// Cursor is an untrusted position, never an authority or Person selector.
export type OrganizationDraftCursor=Readonly<{updatedAt:string;id:string}>
const cursorTime=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/
const draftId=/^daorgapp_[0-9a-f]{32}$/
export function decodeOrganizationDraftCursor(value:unknown):OrganizationDraftCursor|null {
  if(typeof value!=="string"||value.length<1||value.length>256||
     !/^[A-Za-z0-9_-]+$/.test(value))return null
  try {
    const decoded=Buffer.from(value,"base64url").toString("utf8")
    if(Buffer.from(decoded,"utf8").toString("base64url")!==value)return null
    const item=JSON.parse(decoded)
    if(!item||typeof item!=="object"||Array.isArray(item)||
       Object.keys(item).sort().join(",")!=="id,t"||
       typeof item.t!=="string"||!cursorTime.test(item.t)||
       !Number.isFinite(Date.parse(item.t))||
       typeof item.id!=="string"||!draftId.test(item.id))return null
    return {updatedAt:item.t,id:item.id}
  }catch{return null}
}

