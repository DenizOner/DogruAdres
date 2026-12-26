import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import type AccessService from "../../modules/dogruadres-access/service"
import type VehicleService from "../../modules/dogruadres-vehicle/service"
import type RehberService from "../../modules/dogruadres-rehber/service"
import type InventoryService from "../../modules/dogruadres-inventory/service"
import type QuoteService from "../../modules/dogruadres-quote/service"
import type CatalogMergeService from "../../modules/dogruadres-catalog-merge/service"
import type HrService from "../../modules/dogruadres-hr/service"
import type JobBoardService from "../../modules/dogruadres-job-board/service"
import type IndexService from "../../modules/dogruadres-audit-index/service"
import { DOGRUADRES_ACCESS_MODULE } from "../../modules/dogruadres-access"
import { DOGRUADRES_VEHICLE_MODULE } from "../../modules/dogruadres-vehicle"
import { DOGRUADRES_REHBER_MODULE } from "../../modules/dogruadres-rehber"
import { DOGRUADRES_INVENTORY_MODULE } from "../../modules/dogruadres-inventory"
import { DOGRUADRES_QUOTE_MODULE } from "../../modules/dogruadres-quote"
import { DOGRUADRES_CATALOG_MERGE_MODULE } from "../../modules/dogruadres-catalog-merge"
import { DOGRUADRES_HR_MODULE } from "../../modules/dogruadres-hr"
import { DOGRUADRES_JOB_BOARD_MODULE } from "../../modules/dogruadres-job-board"
import { DOGRUADRES_AUDIT_INDEX_MODULE } from "../../modules/dogruadres-audit-index"
import { relayOneFoundationAudit, relayOneVehicleAudit, relayOneRehberAudit, relayOneInventoryAudit, relayOneQuoteAudit, relayOneCatalogMergeAudit, relayOneHrAudit, relayOneJobBoardAudit } from "./relay"

// Server-side integration only: no public ingestion input, route or scheduler.
// No compensation deletes canonical evidence/projections or rewinds attempts.
const relayStep = createStep("dogruadres-relay-one-foundation-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<AccessService>(DOGRUADRES_ACCESS_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneFoundationAudit(source, index))
})
export const relayFoundationAuditWorkflow = createWorkflow("dogruadres-relay-foundation-audit", function () {
  return new WorkflowResponse(relayStep())
})

const relayVehicleStep = createStep("dogruadres-relay-one-vehicle-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<VehicleService>(DOGRUADRES_VEHICLE_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneVehicleAudit(source, index))
})
export const relayVehicleAuditWorkflow = createWorkflow("dogruadres-relay-vehicle-audit", function () {
  return new WorkflowResponse(relayVehicleStep())
})

const relayRehberStep = createStep("dogruadres-relay-one-rehber-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<RehberService>(DOGRUADRES_REHBER_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneRehberAudit(source, index))
})
export const relayRehberAuditWorkflow = createWorkflow("dogruadres-relay-rehber-audit", function () {
  return new WorkflowResponse(relayRehberStep())
})

const relayInventoryStep = createStep("dogruadres-relay-one-inventory-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<InventoryService>(DOGRUADRES_INVENTORY_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneInventoryAudit(source, index))
})
export const relayInventoryAuditWorkflow = createWorkflow("dogruadres-relay-inventory-audit", function () {
  return new WorkflowResponse(relayInventoryStep())
})

const relayQuoteStep = createStep("dogruadres-relay-one-quote-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<QuoteService>(DOGRUADRES_QUOTE_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneQuoteAudit(source, index))
})
export const relayQuoteAuditWorkflow = createWorkflow("dogruadres-relay-quote-audit", function () {
  return new WorkflowResponse(relayQuoteStep())
})

const relayCatalogMergeStep = createStep("dogruadres-relay-one-catalog-merge-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<CatalogMergeService>(DOGRUADRES_CATALOG_MERGE_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneCatalogMergeAudit(source, index))
})
export const relayCatalogMergeAuditWorkflow = createWorkflow("dogruadres-relay-catalog-merge-audit", function () {
  return new WorkflowResponse(relayCatalogMergeStep())
})

const relayHrStep = createStep("dogruadres-relay-one-hr-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<HrService>(DOGRUADRES_HR_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneHrAudit(source, index))
})
export const relayHrAuditWorkflow = createWorkflow("dogruadres-relay-hr-audit", function () {
  return new WorkflowResponse(relayHrStep())
})


const relayJobBoardStep = createStep("dogruadres-relay-one-job-board-audit", async (_input: undefined, { container }) => {
  const source = container.resolve<JobBoardService>(DOGRUADRES_JOB_BOARD_MODULE)
  const index = container.resolve<IndexService>(DOGRUADRES_AUDIT_INDEX_MODULE)
  return new StepResponse(await relayOneJobBoardAudit(source, index))
})
export const relayJobBoardAuditWorkflow = createWorkflow("dogruadres-relay-job-board-audit", function () {
  return new WorkflowResponse(relayJobBoardStep())
})
