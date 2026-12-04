import assert from 'node:assert/strict'
import { test } from 'node:test'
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
  const bad=[valid+' secret',valid.replace('false','"secret"'),valid.replace('}',',"token":"secret"}'),'extra '+valid,prefix+'unavailable secret']
  const result=splitB06Diagnostic([valid,...bad,'original failure'].join('\n'))
  assert.equal(result.diagnostic,valid)
  assert.equal(result.remainder,'original failure')
})
test('unavailable and CRLF accepted; only the latest exact record retained',()=>{
  assert.deepEqual(splitB06Diagnostic(valid+'\r\n'+prefix+'unavailable\r\nerror'),{diagnostic:prefix+'unavailable',remainder:'error'})
  assert.deepEqual(splitB06Diagnostic('ordinary error'),{diagnostic:'',remainder:'ordinary error'})
})
