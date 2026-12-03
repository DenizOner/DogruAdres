import { Module } from "@medusajs/framework/utils"
import CatalogMergeModuleService from "./service"
import { DOGRUADRES_CATALOG_MERGE_MODULE } from "./constants"

export { DOGRUADRES_CATALOG_MERGE_MODULE }
export default Module(DOGRUADRES_CATALOG_MERGE_MODULE, {
  service: CatalogMergeModuleService,
})
