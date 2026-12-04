import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { splitB06Diagnostic } from './b06-diagnostic-output.mjs'
const prefix='B06 organization-select diagnostic: '
const valid=prefix+'{"documentVisible":true,"workspaceVisible":false,"listPresent":true,"listVisible":false,"buttonsPresent":true,"matchingButton":false,"matchingVisible":false}'
test('validated diagnostic survives a long stdout without losing original error',()=>{
  const result=splitB06Diagnostic('original error\n'+valid+'\n'+'x'.repeat(3000))
  assert.equal(result.diagnostic,valid)
  assert.ok(result.remainder.startsWith('original error\n'))
  assert.equal(result.remainder.slice(-2500),'x'.repeat(2500))
})
test('invalid fields and arbitrary prefixes never enter forwarded diagnostic or remainder',()=>{
  const bad=[valid+' secret',valid.replace('false','"secret"'),valid.slice(0,-1)+',"token":"secret"}','extra '+valid,prefix+'unavailable secret']
  const result=splitB06Diagnostic([valid,...bad,'original failure'].join('\n'))
  assert.equal(result.diagnostic,valid)
  assert.equal(result.remainder,'original failure')
})
test('unavailable and CRLF accepted; only the latest exact record retained',()=>{
  assert.deepEqual(splitB06Diagnostic(valid+'\r\n'+prefix+'unavailable\r\nerror'),{diagnostic:prefix+'unavailable',remainder:'error'})
  assert.deepEqual(splitB06Diagnostic('ordinary error'),{diagnostic:'',remainder:'ordinary error'})
})

test('B06 organization selection transports exact names and roles only as CDP data (source contract)',()=>{
  const source=readFileSync(new URL('./b06-ui-browser.ts',import.meta.url),'utf8')
  const start=source.indexOf('  async select(name:string,role:string){')
  const end=source.indexOf('  async ready(){',start)
  assert.ok(start>=0&&end>start)
  const select=source.slice(start,end)
  assert.doesNotMatch(select,/JSON\.stringify\((?:name|role)|\$\{(?:label|name|role)\}/)
  assert.match(select,/\.some\(b=>b\.textContent===expected\)/)
  assert.match(select,/\.findIndex\(b=>b\.textContent===expected\)/)
  assert.match(select,/location\.pathname!==\x27\/organization\x27/)
  assert.match(select,/d\.role===expectedRole&&d\.name===expectedName/)
  assert.match(select,/role,name\)===true,35000,\x27B06 selected organization document\x27/)
  assert.match(source,/arguments:values\.map\(value=>\(\{value\}\)\)/)
  assert.match(select,/await this\.click\(/)
})


test('B06 re-enters concealed or wrong workspace via one real document navigation (source contract)',()=>{
  const source=readFileSync(new URL('./b06-ui-browser.ts',import.meta.url),'utf8')
  const start=source.indexOf("  async openWorkspace(path:")
  const end=source.indexOf("  async select(name:",start)
  assert.ok(start>=0&&end>start)
  const open=source.slice(start,end)
  assert.match(open,/Page\.bringToFront/)
  assert.match(open,/workspace:not\(\[hidden\]\)/)
  assert.match(open,/if\(await ready\(\)===true\)return/)
  assert.equal(open.split("Page.navigate").length-1,1)
  assert.match(open,/__b06PreviousWorkspace!==true/)
  assert.doesNotMatch(open,/\.hidden\s*=/)
  assert.match(open,/35000,'B06 fresh workspace document'/)
  const select=source.slice(end,source.indexOf("  async ready(){",end))
  assert.match(select,/Page\.bringToFront/)
  assert.match(select,/await this\.openWorkspace\('\/personal'\)/)
})


test('B06 authorized platform panel readiness precedes one real refresh click (source contract)',()=>{
  const source=readFileSync(new URL('./b06-ui-browser.ts',import.meta.url),'utf8')
  const start=source.indexOf('  async clickPlatformControlWhenReady(selector:string){')
  const end=source.indexOf('  async input(',start)
  assert.ok(start>=0&&end>start)
  const method=source.slice(start,end)
  assert.match(method,/await until\(async\(\)=>await this\.callFunction\(/)
  assert.match(method,/location\.pathname==='\/platform'/)
  assert.match(method,/!document\.hidden/)
  assert.match(method,/#workspace:not\(\[hidden\]\)/)
  assert.match(method,/!e\.closest\('\[hidden\]'\)/)
  assert.match(method,/!e\.matches\(':disabled'\)/)
  assert.match(method,/getComputedStyle\(e\)\.visibility==='visible'/)
  assert.match(method,/getClientRects\(\)\)\.some\(r=>r\.width>0&&r\.height>0\)/)
  assert.match(method,/selector\)===true,35000,/)
  assert.match(method,/await this\.click\(selector\)\s*\}/)
  assert.equal((method.match(/this\.click\(/g)??[]).length,1)
  assert.doesNotMatch(method,/\.hidden\s*=|Page\.navigate|Page\.reload|\.click\(\)|catch\s*\(/)
  for(const [file,expected] of [['store-rename-lifecycle.accept.ts',10],['store-draft-lifecycle.accept.ts',2]]){
    const callers=readFileSync(new URL('./'+file,import.meta.url),'utf8')
    assert.equal((callers.match(/reviewer\.clickPlatformControlWhenReady\("#store-(?:rename-review|approval)-refresh"\)/g)??[]).length,expected)
    assert.doesNotMatch(callers,/reviewer\.click\("#store-(?:rename-review|approval)-refresh"\)/)
  }
})
