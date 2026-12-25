import { GET, POST } from "../jobs/route"
import { access, csrf, enabled, sessionToken } from "../../../infrastructure/http/security"

jest.mock("../../../infrastructure/http/security",()=>({
  access:jest.fn(),csrf:jest.fn(),enabled:jest.fn(),sessionToken:jest.fn(),
}))

const token="job-moderator-test-token"
const listing="dajob_listing"
const moduleService={
  moderationQueue:jest.fn(),
  moderateListing:jest.fn(),
}
const request=(query:unknown={},body:unknown={})=>({
  query,body,headers:{},scope:{resolve:jest.fn(()=>moduleService)},
}) as any
const response=()=>{
  const res:any={}
  res.setHeader=jest.fn().mockReturnValue(res)
  res.status=jest.fn().mockReturnValue(res)
  res.json=jest.fn().mockReturnValue(res)
  return res
}
const accessService={
  personalStaff:jest.fn(),
  personalSession:jest.fn(),
}

describe("Platform Job Board moderation API",()=>{
  beforeEach(()=>{
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(csrf as jest.Mock).mockResolvedValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)
    ;(access as jest.Mock).mockReturnValue(accessService)
    accessService.personalStaff.mockResolvedValue(null)
    accessService.personalSession.mockResolvedValue({
      person_id:"daprs_moderator",actor_type:"user",actor_id:"user_moderator",
    })
    moduleService.moderationQueue.mockResolvedValue([{id:listing,status:"pending_review"}])
    moduleService.moderateListing.mockResolvedValue({id:listing,status:"published",version:2})
  })

  it("denies the queue without the exact platform moderator task",async()=>{
    const res=response()
    await GET(request(),res)
    expect(accessService.personalStaff).toHaveBeenCalledWith(token,"job.moderate","platform")
    expect(moduleService.moderationQueue).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(403)
  })

  it("returns the moderation queue only after the service confirms the exact task",async()=>{
    accessService.personalStaff.mockResolvedValue({person_id:"daprs_moderator"})
    const res=response()
    await GET(request(),res)
    expect(accessService.personalSession).toHaveBeenCalledWith(token)
    expect(moduleService.moderationQueue).toHaveBeenCalledWith(expect.objectContaining({
      personId:"daprs_moderator",role:"platform_staff",
    }))
    expect(res.status).toHaveBeenCalledWith(200)
    expect(res.json).toHaveBeenCalledWith({listings:[{id:listing,status:"pending_review"}]})
  })

  it("requires CSRF before any moderation mutation",async()=>{
    ;(csrf as jest.Mock).mockResolvedValue(false)
    const res=response()
    await POST(request(),res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(accessService.personalStaff).not.toHaveBeenCalled()
    expect(moduleService.moderateListing).not.toHaveBeenCalled()
  })

  it("uses optimistic listing version and canonical actor for a decision",async()=>{
    accessService.personalStaff.mockResolvedValue({person_id:"daprs_moderator"})
    const res=response()
    await POST(request(),res)
    // A missing request body is rejected before actor/service access.
    expect(res.status).toHaveBeenCalledWith(400)
    expect(moduleService.moderateListing).not.toHaveBeenCalled()
    const valid=response()
    await POST(request({},{
      action:"approve",listing_id:listing,expected_version:1,reason:null,
    }),valid)
    expect(moduleService.moderateListing).toHaveBeenCalledWith(
      expect.objectContaining({personId:"daprs_moderator",role:"platform_staff"}),
      listing,"approve",1,null,
    )
    expect(valid.status).toHaveBeenCalledWith(200)
  })
})
