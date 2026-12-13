import { Module } from "@medusajs/framework/utils"
import HrModuleService from "./service"
import { DOGRUADRES_HR_MODULE } from "./constants"

export { DOGRUADRES_HR_MODULE }
export default Module(DOGRUADRES_HR_MODULE, { service: HrModuleService })
