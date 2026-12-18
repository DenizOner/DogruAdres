import {B06Chrome, StoreRenameQuery, assert, suspendSellerWorkflow, verifySuspendedStoreRenameBeforeReopen} from "./helpers"

export async function preparePreviouslyRenamedStoreForTransfer(input:{
  owner:B06Chrome;reviewer:B06Chrome;organizationId:string;
  organizationName:string;sellerId:string;rand:string;container:any;
  q:(sql:string,params?:any[])=>Promise<any[]>
}):Promise<void>{
  const {owner,reviewer,organizationId,organizationName,sellerId,rand,container,q}=input
  await verifySuspendedStoreRenameBeforeReopen(
    owner,reviewer,organizationId,organizationName,sellerId,
    rand+"-prior",container,q,true)
  await suspendSellerWorkflow(container).run({input:{
    seller_id:sellerId,reason:"B22 disposable previously-renamed transfer proof"
  }})
  assert.equal((await q("select status from seller where id=$1",
    [sellerId]))[0].status,"suspended")
}

/** The currently approved but suspended native Seller can receive a distinct
 * Owner-requested, Staff-approved name without being silently activated.
 * A separate, explicit Staff unsuspend is required; all operations use real
 * Chrome/HTTPS/PG16 against the disposable task-owned Store.
 */
