import { GET as getPreview } from "../jobs/route"
import { GET as getDetail, POST as postApplication } from "../jobs/[id]/route"
import { access, enabled, sessionToken } from "../../../infrastructure/http/security"
import { verifiedEmailForActorContext } from "../../../modules/dogruadres-access/authorization/actor-email"
import JobBoardModuleService, { JobBoardError } from "../../../modules/dogruadres-job-board/service"

jest.mock("../../../infrastructure/http/security",()=>({
  access:jest.fn(),enabled:jest.fn(),sessionToken:jest.fn(),
}))
jest.mock("../../../modules/dogruadres-access/authorization/actor-email",()=>({
  verifiedEmailForActorContext:jest.fn(),
}))

const token="job-candidate-preview-token"
const session={
  person_id:"daprs_candidate",actor_type:"user",actor_id:"user_candidate",
  auth_identity_id:"auth_candidate",
}
const moduleService={
  candidatePreviews:jest.fn(),
  fullListing:jest.fn(),
}
const request=(query:unknown={},params:unknown={})=>({
  query,params,headers:{},body:{},scope:{resolve:jest.fn(()=>moduleService)},
}) as any
const response=()=>{
  const res:any={}
  res.setHeader=jest.fn().mockReturnValue(res)
  res.status=jest.fn().mockReturnValue(res)
  res.json=jest.fn().mockReturnValue(res)
  return res
}
const accessService={personalSession:jest.fn()}

describe("DA-JOB candidate disclosure gates",()=>{
  beforeEach(()=>{
    jest.clearAllMocks()
    ;(enabled as jest.Mock).mockReturnValue(true)
    ;(sessionToken as jest.Mock).mockReturnValue(token)
    ;(access as jest.Mock).mockReturnValue(accessService)
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(true)
    accessService.personalSession.mockResolvedValue(session)
    moduleService.candidatePreviews.mockResolvedValue([{
      id:"dajob_listing",title:"Teknisyen",summary:"Otomotiv servis teknisyeni",
      employment_type:"full_time",workplace_type:"on_site",location:"İstanbul",
    }])
    moduleService.fullListing.mockRejectedValue(new JobBoardError("REAL_PERSON_IDENTITY_REQUIRED"))
  })

  it("returns only the preview DTO to a verified email session",async()=>{
    const res=response()
    await getPreview(request({q:"Teknisyen"}),res)
    expect(verifiedEmailForActorContext).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({
      actor_type:"user",actor_id:"user_candidate",auth_identity_id:"auth_candidate",
    }))
    expect(moduleService.candidatePreviews).toHaveBeenCalledWith("daprs_candidate","Teknisyen")
    expect(res.status).toHaveBeenCalledWith(200)
    const payload=res.json.mock.calls[0][0]
    expect(payload.access_level).toBe("preview")
    expect(payload.listings[0]).not.toHaveProperty("description")
  })

  it("denies listing previews when native email proof is absent",async()=>{
    ;(verifiedEmailForActorContext as jest.Mock).mockResolvedValue(false)
    const res=response()
    await getPreview(request(),res)
    expect(res.status).toHaveBeenCalledWith(403)
    expect(moduleService.candidatePreviews).not.toHaveBeenCalled()
  })

  it("requires real-person proof for full listing content even after email verification",async()=>{
    const res=response()
    await getDetail(request({}, {id:"dajob_listing"}),res)
    expect(moduleService.fullListing).toHaveBeenCalledWith("daprs_candidate","dajob_listing")
    expect(res.status).toHaveBeenCalledWith(403)
    expect(res.json).toHaveBeenCalledWith({message:"Gerçek kişi kimliği doğrulanmadan tam ilan içeriği açılamaz."})
  })

  it("keeps application writes disabled until both identity and retention gates are available",async()=>{
    const res=response()
    await postApplication(request({}, {id:"dajob_listing"}),res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code:"JOB_APPLICATION_RETENTION_POLICY_REQUIRED",
    }))
  })
})
