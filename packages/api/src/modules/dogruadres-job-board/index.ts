import { Module } from "@medusajs/framework/utils"
import JobBoardModuleService from "./service"
import { DOGRUADRES_JOB_BOARD_MODULE } from "./constants"

export { DOGRUADRES_JOB_BOARD_MODULE }
export default Module(DOGRUADRES_JOB_BOARD_MODULE, { service: JobBoardModuleService })
