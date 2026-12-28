import assert from 'node:assert/strict';import{test,reportTestContext}from'../testing/node-test.mjs';import{validateTestSource}from'./check-test-diagnostics.mjs';
test('new Node tests must use the shared adapter',t=>{
 reportTestContext(t,{initialState:{contract:'node-test'},inputData:{validAdapter:'node-test.mjs',invalidAdapter:'node:test'},expected:{validIssues:0,invalidIssues:1}});
 assert.deepEqual(validateTestSource('quality/example.test.mjs',"import {test} from '../testing/node-test.mjs';"),[]);
 assert.ok(validateTestSource('quality/example.test.mjs',"import{test}from'node:test';").length>0);
});
test('Python test files must emit context and use the shared runner',t=>{
 reportTestContext(t,{initialState:{contract:'python-unittest'},inputData:{validAdapter:'diagnostic_unittest_main',invalidAdapter:'unittest.main'},expected:{validIssues:0,invalidIssues:1}});
 const good='from unittest_diagnostics import report_test_context, diagnostic_unittest_main\\nreport_test_context(self)\\ndiagnostic_unittest_main()';
 assert.deepEqual(validateTestSource('quality/dast/test_example.py',good),[]);
 assert.ok(validateTestSource('quality/dast/test_example.py','import unittest\\nunittest.main()').length>0);
});
test('Jest and Bun suites select their native adapters',t=>{
 reportTestContext(t,{initialState:{contract:'framework-adapters'},inputData:{runners:['jest','bun']},expected:{validIssues:0}});
 assert.deepEqual(validateTestSource('packages/api/src/example/__tests__/example.unit.spec.ts',"import {test} from 'quality/testing/jest-test.mjs';"),[]);
 assert.deepEqual(validateTestSource('apps/storefront/src/example/example.test.tsx',"import {test} from 'quality/testing/bun-test.mjs';"),[]);
});
