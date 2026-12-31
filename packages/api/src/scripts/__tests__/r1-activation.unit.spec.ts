import {commissionR1SignerScope,R1_SIGNER_SCOPE_REVIEW} from '../r1-signer-scope'
import {verifyR1ActivationInput} from '../r1-activation'
import {R1_ANCESTOR_MUTATION_MASK} from '../r1-native-custody'
import {readFileSync} from 'node:fs'
import path from 'node:path'
type DiagnosticScenarioDetails = Record<string, unknown>;
const reportTestContext = (details: DiagnosticScenarioDetails): void => {
  const diagnostics = (globalThis as typeof globalThis & { __DA_TEST_DIAGNOSTICS__?: { reportTestContext: (testContext: unknown, details: DiagnosticScenarioDetails) => unknown } }).__DA_TEST_DIAGNOSTICS__;
  if (typeof diagnostics?.reportTestContext !== "function") throw new Error("Shared test diagnostics adapter is not installed.");
  diagnostics.reportTestContext(null, details);
};
describe('R1 source scope cannot silently inherit prior approval',()=>{
 it.each(['0'.repeat(40),'a'.repeat(40)])('rejects unreviewed source %s',sha=>expect(()=>commissionR1SignerScope({manifest:{targetCommitSha:R1_SIGNER_SCOPE_REVIEW.reviewedSourceSha}} as any,{sourceSha:sha,windowsSid:'S-1-5-21-1-2-3-4'})).toThrow(/source SHA mismatch/))
 it('pins only the actual reviewed source, resources and decision',()=>{
  const observed = { reference: R1_SIGNER_SCOPE_REVIEW.reference, reviewedSourceSha: R1_SIGNER_SCOPE_REVIEW.reviewedSourceSha, resourcesDigest: R1_SIGNER_SCOPE_REVIEW.resourcesDigest }
  reportTestContext({
    scenario: { name: "R1 signer scope is pinned to reviewed source evidence", contract: "reviewed source and resources provenance" },
    initialState: { signerScopeMustBeExplicitlyReviewed: true, inheritedApprovalForbidden: true },
    inputData: { expectedReferenceFragment: "6366377036", expectedSourceSha: "96bba32e4a1b347012a7c73032603977cd9c5860", expectedResourcesDigest: "2efba2064437bf364f99ec293bc36a9a7d7db27d266419f6871e8776b9721292" },
    intermediateGateResults: [
      { gate: "review-reference", expected: "6366377036", actual: observed.reference.includes("6366377036"), status: observed.reference.includes("6366377036") ? "PASS" : "FAIL" },
      { gate: "reviewed-source-sha", expected: "96bba32e4a1b347012a7c73032603977cd9c5860", actual: observed.reviewedSourceSha, status: observed.reviewedSourceSha === "96bba32e4a1b347012a7c73032603977cd9c5860" ? "PASS" : "FAIL" },
      { gate: "resources-digest", expected: "2efba2064437bf364f99ec293bc36a9a7d7db27d266419f6871e8776b9721292", actual: observed.resourcesDigest, status: observed.resourcesDigest === "2efba2064437bf364f99ec293bc36a9a7d7db27d266419f6871e8776b9721292" ? "PASS" : "FAIL" },
    ],
    expected: { reviewedSourceSha: "96bba32e4a1b347012a7c73032603977cd9c5860", resourcesDigest: "2efba2064437bf364f99ec293bc36a9a7d7db27d266419f6871e8776b9721292" },
    actual: observed,
  })
  expect(R1_SIGNER_SCOPE_REVIEW.reference).toContain('6366377036');expect(R1_SIGNER_SCOPE_REVIEW.reviewedSourceSha).toBe('96bba32e4a1b347012a7c73032603977cd9c5860');expect(R1_SIGNER_SCOPE_REVIEW.resourcesDigest).toBe('2efba2064437bf364f99ec293bc36a9a7d7db27d266419f6871e8776b9721292')
 })
 it('rejects unsigned authority before connection',()=>expect(()=>verifyR1ActivationInput({manifest:{manifest:{},signerKeyFingerprint:'0'.repeat(64)},registry:{getApprovedSignerPublicKey:()=>null}} as any,{})).toThrow())
 it('rejects local candidates even at historically reviewed source',()=>{const sha=R1_SIGNER_SCOPE_REVIEW.reviewedSourceSha;expect(()=>commissionR1SignerScope({manifest:{targetCommitSha:sha,candidateOnly:true,authorizedOperator:{}}} as any,{sourceSha:sha,windowsSid:'S-1-5-21-1-2-3-4'})).toThrow(/scope mismatch/)})
})

describe('R1 protected evidence ancestor ACL mutation denial',()=>{
 it('covers create, modify, delete and ACL takeover rights, not ordinary read',()=>{
  const rights=[0x0002,0x0004,0x0010,0x0040,0x0100,0x10000,0x40000,0x80000]
  for(const right of rights)expect(R1_ANCESTOR_MUTATION_MASK & right).toBe(right)
  expect(R1_ANCESTOR_MUTATION_MASK & 0x0001).toBe(0)
  expect(R1_ANCESTOR_MUTATION_MASK).toBe(0xD0156)
 })
})

// These are SOURCE-ONLY safeguards. Linux Jest does not compile C# or execute Windows Authz.
describe('native Authz unsafe SID path remains fail closed at source level',()=>{
 const source=readFileSync(path.join(__dirname,'..','r1-authz.cs'),'utf8')
 const check=source.slice(source.indexOf('public static uint Check(byte[] descriptor, string alternate)'))
 it('refuses a reconstructed sandbox SID before native API invocation',()=>{
  expect(check).toContain('if (!String.IsNullOrEmpty(alternate))')
  expect(check).toContain('BLOCKED: actual sandbox reader token is not commissioned')
  expect(check.indexOf('if (!String.IsNullOrEmpty(alternate))')).toBeLessThan(check.indexOf('if (!AuthzInitializeResourceManager('))
  expect(source).not.toContain('AuthzInitializeContextFromSid(')
 })
 it('allocates and frees all three Authz result buffers',()=>{
  expect(check).toContain('granted = Marshal.AllocHGlobal(sizeof(int))')
  expect(check).toContain('sacl = Marshal.AllocHGlobal(sizeof(int))')
  expect(check).toContain('error = Marshal.AllocHGlobal(sizeof(int))')
  expect(check).toContain('Mask = granted, Sacl = sacl, Error = error')
  expect(check).toContain('Marshal.FreeHGlobal(sacl)')
 })
})


describe('R1 Windows reader process-token acquisition (source-only)',()=>{
 const source=readFileSync(path.join(__dirname,'..','r1-authz.cs'),'utf8')
 expect(source).not.toContain('public static uint CheckVerifiedReaderProcess(')
 const probe=source.slice(source.indexOf('private static uint CheckVerifiedReaderProcess('),source.indexOf('public static uint Check(byte[] descriptor, string alternate)'))
 it('binds native token access to a live process ID, start time, image and SID',()=>{
  expect(probe).toContain('UInt64.TryParse(expectedCreationFileTimeUtc')
  expect(probe).toContain('OpenProcess(0x00101000, false')
  expect(probe).toContain('GetProcessTimes(process, out created')
  expect(probe).toContain('actualCreated != expectedCreated')
  expect(probe).toContain('QueryFullProcessImageName(process, 0')
  expect(probe).toContain('String.Equals(actualImage, expectedImage')
  expect(probe).toContain('OpenProcessToken(process, 0x0008, out token)')
  expect(probe).toContain('identity.User.Value, pinnedSid')
  expect(probe).toContain('CheckUsingToken(descriptor, token)')
  expect(probe.match(/WaitForSingleObject\(process, 0\) != 258/g)).toHaveLength(2)
 })
 it('does not activate the process-token route from the uncommissioned R1 caller',()=>{
  const custody=readFileSync(path.join(__dirname,'..','r1-native-custody.ts'),'utf8')
  expect(custody).toContain('R1AclProbe]::Check($sd,$reader)')
  const guard=source.slice(source.indexOf('public static uint Check(byte[] descriptor, string alternate)'))
  expect(guard.indexOf('if (!String.IsNullOrEmpty(alternate))')).toBeLessThan(guard.indexOf('return CheckUsingToken(descriptor, identity.Token)'))
  expect(source).not.toContain('AuthzInitializeContextFromSid(')
 })
 it('closes both borrowed process and token handles',()=>{
  expect(probe).toContain('finally')
  expect(probe).toContain('CloseHandle(token)')
  expect(probe).toContain('CloseHandle(process)')
 })
})
