import { Module } from "@medusajs/framework/utils"
import InventoryModuleService from "./service"
import { DOGRUADRES_INVENTORY_MODULE } from "./constants"

export { DOGRUADRES_INVENTORY_MODULE }
export default Module(DOGRUADRES_INVENTORY_MODULE, { service: InventoryModuleService })
