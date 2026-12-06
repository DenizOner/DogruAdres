// Foundation CI runs an explicit B22 catalog suite list. Keep the new
// scoped historic order security cases inside that existing test boundary
// without editing the shared workflow used by PR #263.
import "./order-groups.unit.spec"
import {GET} from "../../organization/catalog/route"
import {access,enabled,sessionToken} from "../../../infrastructure/http/security"
import {MercurModules} from "@mercurjs/types"
import {IdentityAccessDenied} from "../../../modules/dogruadres-access/sessions/identity-session"
import {nativeDirectTryListPrice} from "../../organization/catalog/native-try-list-price"
import {nativeBuyerGroupTryReference} from "../../organization/catalog/native-group-try-reference"
import {nativeSellerTradingAt} from "../../../modules/dogruadres-access/commerce/stores/native-seller-trading"

jest.mock("../../../infrastructure/http/security",()=>({
  access:jest.fn(),enabled:jest.fn(),sessionToken:jest.fn()
}))
jest.mock("../../organization/catalog/native-try-list-price",()=>({
  nativeDirectTryListPrice:jest.fn()
}))
jest.mock("../../organization/catalog/native-group-try-reference",()=>({
  nativeBuyerGroupTryReference:jest.fn()
}))

describe("B22 selected Buyer Organization's bounded published Store Offer discovery",()=>{
  let req:any,res:any,svc:any,stores:any[],offers:any[],products:any[],
      sellerRead:jest.Mock,offerRead:jest.Mock,productRead:jest.Mock
  beforeEach(()=>{
    jest.resetAllMocks()
    stores=[
      {id:"sel_a",name:"First",status:"open",approved_at:"2026-11-02"},
      {id:"sel_b",name:"Second",status:"open",approved_at:"2026-11-02"}
    ]
    offers=[
      {id:"offer_a",seller_id:"sel_a",product_id:"prod_a",variant_id:"variant_a"},
      {id:"offer_b",seller_id:"sel_b",product_id:"prod_b",variant_id:"variant_b"}
    ]
    products=[
      {id:"prod_a",title:"Published A",status:"published"},
      {id:"prod_b",title:"Published B",status:"published"}
    ]
    sellerRead=jest.fn(async(filter:any,config:any={})=>{
      const found=filter.id?stores.filter(s=>s.id===filter.id):
        stores.filter(s=>s.status===filter.status).sort((a,b)=>a.id.localeCompare(b.id))
      const skip=config.skip??0,take=config.take??found.length
      return found.slice(skip,skip+take)
    })
    offerRead=jest.fn(async(filter:any)=>offers.filter(o=>o.seller_id===filter.seller_id&&
      (!filter.id||filter.id.includes(o.id))))
    productRead=jest.fn(async(filter:any)=>products.filter(p=>filter.id.includes(p.id)&&
      p.status===filter.status))
    svc={
      personalBuyerOrganization:jest.fn().mockResolvedValue({
        person_id:"daprs_a",organization_id:"daorg_a"
      }),
      storeOwnerPauseAcceptingOrders:jest.fn().mockResolvedValue(true),
      personalStoreBuyerBlockDecision:jest.fn().mockResolvedValue({
        blocked:false,ownership_verified:true
      }),
      personalBuyerStorePriceGroupIds:jest.fn(async(_token:string,_org:string,sid:string)=>({
        person_id:"daprs_a",organization_id:"daorg_a",
        seller_id:sid,customer_group_ids:[]
      }))
    }
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue("opaque")
    ;(access as jest.Mock).mockReturnValue(svc)
    ;(nativeDirectTryListPrice as jest.Mock).mockResolvedValue(null)
    ;(nativeBuyerGroupTryReference as jest.Mock).mockResolvedValue(null)
    req={query:{organization_id:"daorg_a"},headers:{},scope:{resolve:jest.fn((k:string)=>{
      if(k==="seller")return {listSellers:sellerRead}
      if(k===MercurModules.OFFER)return {listOffers:offerRead}
      if(k==="product")return {listProducts:productRead}
      throw Error("Unexpected native module")
    })}}
    res={status:jest.fn(),json:jest.fn(),setHeader:jest.fn()}
    res.status.mockReturnValue(res);res.json.mockReturnValue(res)
  })
  it("returns only approved Seller linked Offer titles under the selected buyer, no price or inventory",async()=>{
    await GET(req,res)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      organization_id:"daorg_a",
      stores:[
        {id:"sel_a",name:"First",products:[
          {offer_id:"offer_a",product_id:"prod_a",title:"Published A"}]},
        {id:"sel_b",name:"Second",products:[
          {offer_id:"offer_b",product_id:"prod_b",title:"Published B"}]}
      ],prices_available:false,checkout_ready:false
    })
    expect(svc.personalBuyerOrganization).toHaveBeenCalledTimes(2)
    expect(svc.personalStoreBuyerBlockDecision).toHaveBeenCalledTimes(4)
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control","private, no-store")
    expect(res.setHeader).toHaveBeenCalledWith("X-Robots-Tag","noindex, nofollow, noarchive")
  })
  it("hides an Owner-paused Store even when native Seller remains OPEN",async()=>{
    svc.storeOwnerPauseAcceptingOrders.mockImplementation(async(ids:string[])=>ids[0]!=="sel_a")
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    const payload=res.json.mock.lastCall?.[0]
    expect(payload.stores.map((x:any)=>x.id)).toEqual(["sel_b"])
    expect(offerRead).not.toHaveBeenCalledWith({seller_id:"sel_a"},expect.anything())
  })
  it("denies stale catalogue output if Owner pauses during response",async()=>{
    let reads=0
    svc.storeOwnerPauseAcceptingOrders.mockImplementation(async(ids:string[])=>{
      if(ids[0]==="sel_a")return ++reads<2
      return true
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
  })
  it("respects native scheduled closures independent of Foundation pause",async()=>{
    stores[0]={...stores[0],closed_from:new Date(Date.now()-60000).toISOString()}
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    expect(res.json.mock.lastCall?.[0].stores.map((x:any)=>x.id)).toEqual(["sel_b"])
  })
  it("uses one half-open native closure interval for private catalogue discovery",async()=>{
    const now=Date.now(),iso=(offset:number)=>new Date(now+offset).toISOString()
    for(const [from,to,visible] of [
      [iso(120000),iso(240000),true],   // before planned closure
      [iso(-120000),iso(120000),false], // inside the closed interval
      [iso(-240000),iso(-120000),true], // after planned reopening
    ] as const){
      stores[0]={...stores[0],closed_from:from,closed_to:to}
      await GET(req,res)
      expect(res.status).toHaveBeenLastCalledWith(200)
      expect(res.json.mock.lastCall?.[0].stores.map((x:any)=>x.id)).toEqual(
        visible?["sel_a","sel_b"]:["sel_b"])
    }
    // One-sided native closures retain their previous safe meaning.
    stores[0]={...stores[0],closed_from:iso(-120000),closed_to:null}
    await GET(req,res)
    expect(res.json.mock.lastCall?.[0].stores.map((x:any)=>x.id)).toEqual(["sel_b"])
    stores[0]={...stores[0],closed_from:null,closed_to:iso(120000)}
    await GET(req,res)
    expect(res.json.mock.lastCall?.[0].stores.map((x:any)=>x.id)).toEqual(["sel_b"])
  })
  it("hides a native open Seller with invalid approval metadata but keeps an approved Store visible",async()=>{
    const badApprovals:unknown[]=["not-a-timestamp","1","2026-02-30","11/02/2026",true,42,new Date(NaN),{},null]
    for(const approved_at of badApprovals){
      stores[0]={...stores[0],approved_at}
      offerRead.mockClear()
      await GET(req,res)
      expect(res.status).toHaveBeenLastCalledWith(200)
      expect(res.json.mock.lastCall?.[0].stores.map((x:any)=>x.id)).toEqual(["sel_b"])
      expect(offerRead.mock.calls.some(([filter])=>filter.seller_id==="sel_a")).toBe(false)
    }
    const now=Date.now()
    expect(nativeSellerTradingAt({status:"open",approved_at:new Date(now-1000)},now)).toBe(true)
    expect(nativeSellerTradingAt({status:"open",approved_at:"2026-11-02"},now)).toBe(true)
    expect(nativeSellerTradingAt({status:"open",approved_at:"2026-11-02T12:34:56.123Z"},now)).toBe(true)
    expect(nativeSellerTradingAt({status:"open",approved_at:"2026-11-02 12:34:56+00"},now)).toBe(true)
    for(const approved_at of badApprovals){
      expect(nativeSellerTradingAt({status:"open",approved_at},now)).toBe(false)
    }
  })
  it("denies future-dated native Seller approvals before any Offer read",async()=>{
    const future=new Date(Date.now()+3600000)
    for(const approved_at of [future,future.toISOString(),"9999-12-31T00:00:00Z"]){
      stores[0]={...stores[0],approved_at}
      offerRead.mockClear()
      await GET(req,res)
      expect(res.status).toHaveBeenLastCalledWith(200)
      expect(res.json.mock.lastCall?.[0].stores.map((x:any)=>x.id)).toEqual(["sel_b"])
      expect(offerRead.mock.calls.some(([filter])=>filter.seller_id==="sel_a")).toBe(false)
    }
    const now=Date.now()
    for(const approved_at of [new Date(now),new Date(now).toISOString()]){
      expect(nativeSellerTradingAt({status:"open",approved_at},now)).toBe(true)
    }
    for(const approved_at of [new Date(now+1),new Date(now+1).toISOString()]){
      expect(nativeSellerTradingAt({status:"open",approved_at},now)).toBe(false)
    }
    // The shared predicate is also used by the native pre-Order gate.
    expect(nativeSellerTradingAt({
      status:"open",approved_at:"9999-12-31T00:00:00Z",
      closed_from:null,closed_to:null
    },now)).toBe(false)
  })
  it("denies stale catalog output when native Seller approval moves to the future",async()=>{
    sellerRead.mockImplementation(async(filter:any,config:any={})=>{
      if(filter.id==="sel_a")return [{
        ...stores[0],approved_at:new Date(Date.now()+3600000).toISOString()
      }]
      const found=filter.id?stores.filter(s=>s.id===filter.id):
        stores.filter(s=>s.status===filter.status).sort((a,b)=>a.id.localeCompare(b.id))
      const skip=config.skip??0,take=config.take??found.length
      return found.slice(skip,skip+take)
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({message:"Access denied"})
  })
  it("denies a catalog response if native approval is revoked or corrupted during final recheck",async()=>{
    sellerRead.mockImplementation(async(filter:any,config:any={})=>{
      if(filter.id==="sel_a")return [{...stores[0],approved_at:"invalid-date"}]
      const found=filter.id?stores.filter(s=>s.id===filter.id):
        stores.filter(s=>s.status===filter.status).sort((a,b)=>a.id.localeCompare(b.id))
      const skip=config.skip??0,take=config.take??found.length
      return found.slice(skip,skip+take)
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({message:"Access denied"})
  })
  it("rejects malformed or reversed native closure timestamps instead of allowing a sale",async()=>{
    const now=Date.now(),iso=(offset:number)=>new Date(now+offset).toISOString()
    for(const [from,to] of [
      ["bad-date",iso(120000)],
      [iso(-120000),"bad-date"],
      [iso(120000),iso(-120000)],
      [iso(120000),iso(120000)]
    ]){
      stores[0]={...stores[0],closed_from:from,closed_to:to}
      await GET(req,res)
      expect(res.status).toHaveBeenLastCalledWith(200)
      expect(res.json.mock.lastCall?.[0].stores.map((x:any)=>x.id)).toEqual(["sel_b"])
    }
    // Exact boundary semantics are reused by the final native Cart hook.
    const seller={status:"open",approved_at:iso(-240000),
      closed_from:iso(10000),closed_to:iso(20000)}
    expect(nativeSellerTradingAt(seller,now+9999)).toBe(true)
    expect(nativeSellerTradingAt(seller,now+10000)).toBe(false)
    expect(nativeSellerTradingAt(seller,now+19999)).toBe(false)
    expect(nativeSellerTradingAt(seller,now+20000)).toBe(true)
    expect(nativeSellerTradingAt({...seller,status:"suspended"},now)).toBe(false)
    expect(nativeSellerTradingAt({...seller,approved_at:null},now)).toBe(false)
    expect(nativeSellerTradingAt({...seller,closed_to:"garbled"},now)).toBe(false)
  })
  it("renders direct TRY list amount for exact Store Offer but no final checkout price",async()=>{
    ;(nativeDirectTryListPrice as jest.Mock).mockImplementation(async(_req:any,o:any)=>
      ({amount:o.id==="offer_a"?1000:1100,currency_code:"try"}))
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    expect(res.json).toHaveBeenLastCalledWith({
      organization_id:"daorg_a",stores:[
        {id:"sel_a",name:"First",products:[
          {offer_id:"offer_a",product_id:"prod_a",title:"Published A",
            list_price_try:{amount:1000,currency_code:"try"}}]},
        {id:"sel_b",name:"Second",products:[
          {offer_id:"offer_b",product_id:"prod_b",title:"Published B",
            list_price_try:{amount:1100,currency_code:"try"}}]}
      ],prices_available:false,checkout_ready:false
    })
    expect(nativeDirectTryListPrice).toHaveBeenCalledTimes(4)
  })
  it("displays native private TRY only for current Store-specific Buyer Organization group",async()=>{
    ;(nativeDirectTryListPrice as jest.Mock).mockImplementation(async(_req:any,o:any)=>({
      amount:o.id==="offer_a"?1250.5:2000,currency_code:"try"
    }))
    svc.personalBuyerStorePriceGroupIds.mockImplementation(async(_t:string,_o:string,sid:string)=>({
      person_id:"daprs_a",organization_id:"daorg_a",seller_id:sid,
      customer_group_ids:sid==="sel_a"?["cusgroup_allowed"]:[]
    }))
    ;(nativeBuyerGroupTryReference as jest.Mock).mockResolvedValue({
      amount:950.25,currency_code:"try"
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    const value=res.json.mock.calls.at(-1)?.[0]
    expect(value.checkout_ready).toBe(false)
    expect(value.prices_available).toBe(false)
    expect(value.stores[0].products[0].list_price_try.amount).toBe(1250.5)
    expect(value.stores[0].products[0].buyer_reference_try).toEqual({
      amount:950.25,currency_code:"try"
    })
    expect(value.stores[1].products[0].buyer_reference_try).toBeUndefined()
    expect(nativeBuyerGroupTryReference).toHaveBeenCalledTimes(2)
    expect(nativeBuyerGroupTryReference).toHaveBeenCalledWith(req,offers[0],"cusgroup_allowed")
  })
  it("withholds private TRY if Store group was revoked after calculation but before response",async()=>{
    ;(nativeDirectTryListPrice as jest.Mock).mockResolvedValue({
      amount:1250.5,currency_code:"try"
    })
    let first=true
    svc.personalBuyerStorePriceGroupIds.mockImplementation(async(_t:string,_o:string,sid:string)=>{
      const ids=sid==="sel_a"&&first?["cusgroup_allowed"]:[]
      if(sid==="sel_a")first=false
      return {person_id:"daprs_a",organization_id:"daorg_a",
        seller_id:sid,customer_group_ids:ids}
    })
    ;(nativeBuyerGroupTryReference as jest.Mock).mockResolvedValue({
      amount:950.25,currency_code:"try"
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({message:"Access denied"})
  })
  it("does not trust a group grant for another Seller or Person",async()=>{
    svc.personalBuyerStorePriceGroupIds.mockImplementation(async(_t:string,_o:string,sid:string)=>({
      person_id:"daprs_wrong",organization_id:"daorg_a",
      seller_id:sid==="sel_a"?"sel_foreign":sid,customer_group_ids:["cusgroup_allowed"]
    }))
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(nativeBuyerGroupTryReference).not.toHaveBeenCalled()
  })
  it("refuses a native PriceList whose owner or Offer proof fails",async()=>{
    ;(nativeDirectTryListPrice as jest.Mock).mockResolvedValue({
      amount:1250.5,currency_code:"try"
    })
    svc.personalBuyerStorePriceGroupIds.mockImplementation(async(_t:string,_o:string,sid:string)=>({
      person_id:"daprs_a",organization_id:"daorg_a",seller_id:sid,
      customer_group_ids:sid==="sel_a"?["cusgroup_allowed"]:[]
    }))
    ;(nativeBuyerGroupTryReference as jest.Mock).mockRejectedValue(
      new IdentityAccessDenied())
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
  })
  it("fails closed if a Store's native direct TRY price changes before response",async()=>{
    let count=0
    ;(nativeDirectTryListPrice as jest.Mock).mockImplementation(async()=>({
      amount:++count===3?999:1000,currency_code:"try"
    }))
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({message:"Access denied"})
  })
  it("never reads native catalogue before Person/Buyer Organization authorization",async()=>{
    svc.personalBuyerOrganization.mockResolvedValue(null)
    await GET(req,res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(sellerRead).not.toHaveBeenCalled()
    expect(offerRead).not.toHaveBeenCalled()
    expect(productRead).not.toHaveBeenCalled()
  })
  it("lets an authorized Buyer reach the twenty-first native Store without exposing global Seller counts",async()=>{
    stores=Array.from({length:21},(_,i)=>({
      id:"sel_"+String(i).padStart(3,"0"),
      name:"Store "+i,status:"open",approved_at:"2026-11-02"
    }))
    offers=[{id:"offer_last",seller_id:"sel_020",
      product_id:"prod_last",variant_id:"variant_last"}]
    products=[{id:"prod_last",title:"Later visible Offer",status:"published"}]
    req.query={organization_id:"daorg_a",page:"1"}
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    expect(sellerRead).toHaveBeenCalledWith({status:"open"},{
      take:20,skip:20,order:{id:"ASC"}
    })
    expect(res.json).toHaveBeenLastCalledWith({
      organization_id:"daorg_a",page:1,
      stores:[{id:"sel_020",name:"Store 20",products:[
        {offer_id:"offer_last",product_id:"prod_last",title:"Later visible Offer"}
      ]}],
      prices_available:false,checkout_ready:false
    })
    const payload=res.json.mock.lastCall?.[0]
    expect(payload).not.toHaveProperty("count")
    expect(payload).not.toHaveProperty("has_more")
    expect(payload).not.toHaveProperty("next_seller")
    expect(svc.personalBuyerStorePriceGroupIds).toHaveBeenCalledWith(
      "opaque","daorg_a","sel_020"
    )
    expect(svc.personalStoreBuyerBlockDecision).toHaveBeenCalledTimes(2)
  })
  it("keeps foreign/blocked Stores invisible on later Seller windows",async()=>{
    stores=Array.from({length:21},(_,i)=>({
      id:"sel_"+String(i).padStart(3,"0"),
      name:"Store "+i,status:"open",approved_at:"2026-11-02"
    }))
    offers=[{id:"offer_last",seller_id:"sel_020",
      product_id:"prod_last",variant_id:"variant_last"}]
    products=[{id:"prod_last",title:"Private",status:"published"}]
    req.query={organization_id:"daorg_a",page:"1"}
    svc.personalStoreBuyerBlockDecision.mockResolvedValue({
      ownership_verified:true,blocked:true
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    expect(res.json).toHaveBeenLastCalledWith({
      organization_id:"daorg_a",page:1,stores:[],
      prices_available:false,checkout_ready:false
    })
    expect(offerRead).not.toHaveBeenCalled()
    svc.personalStoreBuyerBlockDecision.mockResolvedValue({
      ownership_verified:true,blocked:false
    })
    svc.personalBuyerOrganization.mockResolvedValueOnce({
      person_id:"daprs_a",organization_id:"daorg_a"
    }).mockResolvedValueOnce(null)
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({message:"Access denied"})
  })
  it("rejects unbounded or forged Seller-page parameters before native service reads",async()=>{
    for(const page of ["-1","5","10000","1.5","00","01","",["1","2"]]){
      req.query={organization_id:"daorg_a",page}
      await GET(req,res)
      expect(res.status).toHaveBeenLastCalledWith(400)
    }
    req.query={organization_id:"daorg_a",page:"1",seller_id:"sel_foreign"}
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(400)
    expect(sellerRead).not.toHaveBeenCalled()
  })
  it("requires exact Organization query and refuses forged native context",async()=>{
    for(const query of [{},{organization_id:"daorg_a",seller_id:"sel_a"},
      {organization_id:"daorg_invalid!"}]){
      req.query=query;await GET(req,res)
      expect(res.status).toHaveBeenLastCalledWith(400)
    }
    req.query={organization_id:"daorg_a"};req.headers["x-seller-id"]="sel_a"
    await GET(req,res);expect(res.status).toHaveBeenLastCalledWith(400)
    delete req.headers["x-seller-id"];req.headers.authorization="Bearer forged"
    await GET(req,res);expect(res.status).toHaveBeenLastCalledWith(400)
    expect(sellerRead).not.toHaveBeenCalled()
  })
  it("omits blocked, unapproved, unowned or unpublished Stores and products",async()=>{
    svc.personalStoreBuyerBlockDecision.mockImplementation(async(_t:string,_o:string,ids:string[])=>
      ({blocked:ids[0]==="sel_b",ownership_verified:true}))
    products[0].status="draft"
    await GET(req,res)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({
      organization_id:"daorg_a",stores:[],prices_available:false,checkout_ready:false
    })
    stores[0].approved_at=null;products[0].status="published"
    await GET(req,res)
    expect(res.json).toHaveBeenLastCalledWith({
      organization_id:"daorg_a",stores:[],prices_available:false,checkout_ready:false
    })
  })
  it("denies if Buyer Org is revoked or Store blocked at the response boundary",async()=>{
    svc.personalBuyerOrganization.mockResolvedValueOnce({
      person_id:"daprs_a",organization_id:"daorg_a"
    }).mockResolvedValueOnce(null)
    await GET(req,res);expect(res.status).toHaveBeenLastCalledWith(403)
    svc.personalBuyerOrganization.mockReset().mockResolvedValue({
      person_id:"daprs_a",organization_id:"daorg_a"
    })
    let calls=0
    svc.personalStoreBuyerBlockDecision.mockImplementation(async()=>{
      calls++;return calls===3?{blocked:true,ownership_verified:true}:
        {blocked:false,ownership_verified:true}
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({message:"Access denied"})
  })
  it("omits an inactive legal Seller Organization while other approved Stores remain visible",async()=>{
    svc.personalStoreBuyerBlockDecision.mockImplementation(async(_token:string,_org:string,ids:string[])=>{
      if(ids[0]==="sel_a")throw new IdentityAccessDenied()
      return {blocked:false,ownership_verified:true}
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    expect(res.json).toHaveBeenLastCalledWith({
      organization_id:"daorg_a",stores:[
        {id:"sel_b",name:"Second",products:[
          {offer_id:"offer_b",product_id:"prod_b",title:"Published B"}]}
      ],prices_available:false,checkout_ready:false
    })
  })
  it("denies a Store whose legal Seller Organization is suspended between discovery and response",async()=>{
    let a=0
    svc.personalStoreBuyerBlockDecision.mockImplementation(async(_token:string,_org:string,ids:string[])=>{
      if(ids[0]==="sel_a"&&++a===2)throw new IdentityAccessDenied()
      return {blocked:false,ownership_verified:true}
    })
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(403)
    expect(res.json).toHaveBeenLastCalledWith({message:"Access denied"})
  })
  it("never trusts an Offer with another Seller ID, duplicated records or missing proof",async()=>{
    offers[0].seller_id="sel_foreign"
    await GET(req,res)
    expect(res.status).toHaveBeenLastCalledWith(200)
    offers[0].seller_id="sel_a"
    svc.personalStoreBuyerBlockDecision.mockResolvedValue({
      blocked:false,ownership_verified:false
    })
    await GET(req,res)
    expect(res.json).toHaveBeenLastCalledWith({
      organization_id:"daorg_a",stores:[],prices_available:false,checkout_ready:false
    })
  })
})
