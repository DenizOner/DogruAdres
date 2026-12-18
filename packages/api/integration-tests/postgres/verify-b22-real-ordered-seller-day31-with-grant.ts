import {assert, randomBytes, Db} from "./helpers-platform-closing-appeal";
import {verifyB22RealOrderedSellerDay31} from "./verify-b22-real-ordered-seller-day31";
export async function verifyB22RealOrderedSellerDay31WithGrant(
  input:Parameters<typeof verifyB22RealOrderedSellerDay31>[0] & {
    authorizedStaffPersonId:string
  }
):Promise<void>{
  const {authorizedStaffPersonId,q,...scenario}=input
  assert.notEqual(authorizedStaffPersonId,scenario.ownerPersonId)
  assert.notEqual(authorizedStaffPersonId,scenario.staffPersonId,
    "The reviewer is separate from the platform closing initiator")
  const grantId="da_staff_day31_"+randomBytes(8).toString("hex")
  const reviewGrantId="da_staff_day31_review_"+randomBytes(8).toString("hex")
  await q("insert into da_platform_staff_grant "+
    "(id,person_id,task,resource,granted_by_person_id,reason) "+
    "values ($1,$2,'store.closing.manage','platform',$2,"+
    "'B22 disposable real Order day-31 Staff status probe')",[
      grantId,authorizedStaffPersonId])
  try{
    // Review is a different, explicitly granted task. The Staff browser still
    // must pass native strong-auth and task authorization on every HTTPS call.
    await q("insert into da_platform_staff_grant "+
      "(id,person_id,task,resource,granted_by_person_id,reason) "+
      "values ($1,$2,'store.closing.review','platform',$2,"+
      "'B22 disposable independent day-31 first-appeal review')",[
        reviewGrantId,authorizedStaffPersonId])
    await verifyB22RealOrderedSellerDay31({...scenario,q})
  }finally{
    await q("update da_platform_staff_grant "+
      "set revoked_at=clock_timestamp() "+
      "where id=any($1::text[]) and revoked_at is null",[
        [grantId,reviewGrantId]])
  }
}

/** The ordinary first appeal is already accepted above. This second and
 * independent disposable Seller has NOT appealed during the first ten days.
 * Its synthetic, canonical T0+11d source/clock is historical fixture data;
 * actual Owner/Staff authorization and the request run through real HTTPS,
 * Chrome, Medusa service and PostgreSQL 16.
 */
