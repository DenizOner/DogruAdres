import { Module } from "@medusajs/framework/utils"
import { DOGRUADRES_QUOTE_MODULE } from "./constants"
import QuoteModuleService from "./service"

export default Module(DOGRUADRES_QUOTE_MODULE, {
  service: QuoteModuleService,
})

export { DOGRUADRES_QUOTE_MODULE, QUOTE_SOURCE } from "./constants"
export {
  renderQuotePdf,
  renderQuoteJpg,
  shouldRenderDraftWatermark,
} from "./document-renderer"
export { addBusinessDaysIstanbul, isQuoteExpired } from "./business-days"
export { addBusinessDays } from "./document-renderer"
export { validateQuoteEnvelope, projectQuoteAudit } from "./audit-envelope"
