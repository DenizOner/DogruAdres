import { Module } from "@medusajs/framework/utils"
import RehberModuleService from "./service"
import { DOGRUADRES_REHBER_MODULE } from "./constants"

export { DOGRUADRES_REHBER_MODULE }
export default Module(DOGRUADRES_REHBER_MODULE, { service: RehberModuleService })
