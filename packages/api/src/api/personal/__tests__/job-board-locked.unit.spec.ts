import { GET as getProfile, POST as postProfile } from "../job-profile/route"
import { POST as postApplication } from "../jobs/[id]/route"

function response(){
  const res:any={}
  res.setHeader=jest.fn().mockReturnValue(res)
  res.status=jest.fn().mockReturnValue(res)
  res.json=jest.fn().mockReturnValue(res)
  return res
}

describe("DA-JOB candidate personal-data write gates",()=>{
  it("never reads or stores candidate employment history while retention policy is not active",async()=>{
    const get=response(),post=response()
    await getProfile({} as any,get)
    await postProfile({body:{summary:"should not be stored"}} as any,post)
    expect(get.status).toHaveBeenCalledWith(503)
    expect(post.status).toHaveBeenCalledWith(503)
    expect(get.json).toHaveBeenCalledWith(expect.objectContaining({
      code:"JOB_CANDIDATE_RETENTION_POLICY_REQUIRED",
    }))
    expect(post.json).toHaveBeenCalledWith(expect.objectContaining({
      code:"JOB_CANDIDATE_RETENTION_POLICY_REQUIRED",
    }))
  })

  it("does not create applications even when a client calls the endpoint directly",async()=>{
    const res=response()
    await postApplication({
      params:{id:"dajob_listing"},
      query:{},
      body:{},
    } as any,res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code:"JOB_APPLICATION_RETENTION_POLICY_REQUIRED",
    }))
  })
})
