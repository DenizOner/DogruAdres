import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

export type Sql = {execute(sql: string, params?: unknown[]): Promise<Record<string, any>[]>}
export type Db = { transactional<T>(work: (sql: Sql) => Promise<T>): Promise<T> }
export type Claim = {
  seller_id: string
  person_id: string
  organization_id: string
  claim_id: string
  attempts: number
  link_token: string
}
export const MAX_PER_TICK = 12
// The live Medusa container exposes its registered PostgreSQL Knex pool,
// not a generic "manager" registration. Use the installed PG_CONNECTION and
// its official transaction/raw methods; keep every claim/lease DB-atomic.
export const scope = (container: MedusaContainer):Db => {
  const pg=container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    transaction<T>(work:(trx:{
      raw(sql:string,params:unknown[]):Promise<{rows:Record<string,any>[]}>
    })=>Promise<T>):Promise<T>
  }
  return {transactional:<T>(work:(sql:Sql)=>Promise<T>)=>
    pg.transaction(async trx=>work({
      execute:async (statement:string,params:unknown[]=[])=>{
        const response=await trx.raw(statement,params)
        if(!Array.isArray(response.rows))
          throw new Error("B22 PostgreSQL result is not a row set")
        return response.rows
      }
    }))}
}
