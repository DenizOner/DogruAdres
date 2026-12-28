"""Shared, secret-safe, machine-readable diagnostics for Python unittest."""
import inspect,json,os,platform,re,sys,time,traceback,uuid,unittest
from python_source_context import extract_python_test_context
from pathlib import Path
_SECRET_KEY=re.compile(r"(password|passwd|secret|token|authorization|cookie|credential|private.?key|api.?key|database.?url|connection.?string|dsn)",re.I)
_SECRET_VALUE=re.compile(r"(Bearer\s+[A-Za-z0-9._~+/=-]+|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|(?:https?|postgres(?:ql)?|mysql|redis|mongodb)://[^/@\s:]+:[^/@\s]+@|((?:password|passwd|secret|token|api[_-]?key|authorization|database[_-]?url|dsn|connection[_-]?string)\s*[=:]\s*)(\"[^\"]*\"|'[^']*'|[^\s,;]+))",re.I)
_CONTEXT={}
_FIXTURE_CAPTURED=set()
_ACTIVE_TEST_KEY=None
_ACTIVE_TEST_ID=None
_ACTIVE_TEST_NAME=None
_ACTIVE_TEST_FILE=None
def _redact(value):return _SECRET_VALUE.sub(lambda m:(m.group(2)+"[REDACTED]")if m.group(2)else"[REDACTED]",str(value))
def _merge_observed_gate_inputs(input_data,gate_results,omitted=0,total=None):
 base=dict(input_data) if isinstance(input_data,dict) else ({} if input_data is None else {"declaredInput":input_data})
 eligible=[gate for gate in (gate_results or []) if "expected" in gate or "actual" in gate]
 observed=eligible[-100:]
 observed_total=max(int(total or 0),len(eligible)+int(omitted or 0))
 base["observedGateInputs"]=[{"gate":gate.get("gate") or gate.get("method") or "unnamed-gate",
  "status":gate.get("status","UNKNOWN"),"expected":gate.get("expected"),"actual":gate.get("actual")} for gate in observed]
 base["observedGateInputsTotal"]=observed_total
 base["observedGateInputsOmitted"]=max(0,observed_total-len(observed))
 return base

def _summarize_gate_results(gate_results,omitted=0,total=None):
 statuses=[str(gate.get("status","UNKNOWN")).upper() for gate in (gate_results or [])]
 passed=sum(status=="PASS" for status in statuses);failed=sum(status=="FAIL" for status in statuses)
 skipped=sum(status in {"SKIP","SKIPPED"} for status in statuses);unclassified=len(statuses)-passed-failed-skipped
 omitted=max(0,int(omitted or 0));total_count=max(int(total or 0),len(statuses)+omitted)
 outcome="FAIL" if failed else "INCOMPLETE" if omitted else "UNCLASSIFIED" if unclassified else "PASS" if total_count else "NO_ASSERTION_GATES"
 return {"total":total_count,"recorded":len(statuses),"omitted":max(0,total_count-len(statuses)),
  "passed":passed,"failed":failed,"skipped":skipped,"unclassified":unclassified,"outcome":outcome}
def _snapshot(value,key="",depth=0,seen=None):
 if _SECRET_KEY.search(str(key)):return"[REDACTED]"
 if value is None or isinstance(value,(bool,int,float)):return value
 if isinstance(value,str):
  out=_redact(value);return out[:4000]+"…[truncated]"if len(out)>4000 else out
 if depth>=5:return"[Max diagnostic depth]"
 if seen is None:seen=set()
 if id(value)in seen:return"[Circular]"
 seen.add(id(value))
 if isinstance(value,dict):
  out={}
  for i,(name,item)in enumerate(value.items()):
   if i>=40:out["__omittedPropertyCount"]=len(value)-40;break
   out[str(name)]=_snapshot(item,str(name),depth+1,seen)
  seen.remove(id(value))
  return out
 if isinstance(value,(list,tuple,set)):
  items=list(value);result={"type":type(value).__name__,"length":len(items),"values":[_snapshot(x,depth=depth+1,seen=seen)for x in items[:20]],**({"omitted":len(items)-20}if len(items)>20 else{})}
  seen.remove(id(value))
  return result
 return _redact(repr(value))
def _append(event,fields=None):
 safe_fields=_snapshot(fields or{})
 original_fields=fields or{}
 # Keep the shared machine-readable gate lists as JSON arrays. Other nested
 # collections remain bounded snapshot summaries to cap diagnostic size.
 if isinstance(original_fields.get("intermediateGateResults"),list):
  safe_fields["intermediateGateResults"]=[_snapshot(item) for item in original_fields["intermediateGateResults"][:500]]
  omitted=max(0,len(original_fields["intermediateGateResults"])-500)+int(original_fields.get("intermediateGateResultsOmitted",0) or 0)
  if omitted:safe_fields["intermediateGateResultsOmitted"]=omitted
 input_data=original_fields.get("inputData")
 if isinstance(input_data,dict) and isinstance(input_data.get("observedGateInputs"),list):
  safe_fields.setdefault("inputData",{})["observedGateInputs"]=[_snapshot(item) for item in input_data["observedGateInputs"][:100]]
  if len(input_data["observedGateInputs"])>100:
   safe_fields["inputData"]["observedGateInputsOmitted"]=len(input_data["observedGateInputs"])-100
 record={"schema":"da-test-diagnostic-v1","recordId":str(uuid.uuid4()),"runId":os.environ.get("DA_TEST_RUN_ID")or os.environ.get("GITHUB_RUN_ID")or"local-python",
 "timestamp":time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime()),"runner":"python:unittest","event":event,**safe_fields}
 line=json.dumps(record,ensure_ascii=False,separators=(",",":"))+"\n";target=os.environ.get("DA_TEST_DIAGNOSTICS_FILE")
 if target:
  Path(target).parent.mkdir(parents=True,exist_ok=True)
  with open(target,"a",encoding="utf-8")as f:f.write(line)
 else:sys.stderr.write("[DA_TEST_DIAG] "+line)
 return record
def report_test_context(test_case,*,initial_state=None,input_data=None,gate_results=None,expected=None,actual=None,context=None):
 key=id(test_case);previous=_CONTEXT.get(key,{})
 previous_initial=previous.get("initialState") if isinstance(previous.get("initialState"),dict) else {}
 previous_input=previous.get("inputData") if isinstance(previous.get("inputData"),dict) else {}
 source_context=_test_source_context(test_case)
 initial_payload=dict(initial_state) if isinstance(initial_state,dict) else {"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd()}
 input_payload=dict(input_data) if isinstance(input_data,dict) else ({"declaredInputData":input_data} if input_data is not None else {})
 entry_fixture=previous_initial.get("fixtureStateAtTestEntry")
 if entry_fixture is not None:
  initial_payload.setdefault("fixtureStateAtTestEntry",entry_fixture)
  initial_payload.setdefault("fixtureCapturePhase",previous_initial.get("fixtureCapturePhase","AFTER_SET_UP_BEFORE_TEST_METHOD"))
  input_payload.setdefault("testFixtureAtTestEntry",entry_fixture);_FIXTURE_CAPTURED.add(key)
 else:_FIXTURE_CAPTURED.discard(key)
 for name,value in previous_input.items():
  if name not in input_payload and name not in {"observedGateInputs","observedGateInputsTotal","observedGateInputsOmitted"}:input_payload[name]=value
 payload={"testName":getattr(test_case,"id",lambda:None)(),
  "scenario":{"name":getattr(test_case,"id",lambda:None)(),"source":(context or {}).get("captureSource","explicit-unittest-test-context"),"declarationMode":(context or {}).get("declarationMode"),"sourceContext":source_context},
  "sourceContext":source_context,"initialState":{**previous_initial,**initial_payload,"sourceContext":source_context},
  "inputData":input_payload,"intermediateGateResults":gate_results or previous.get("intermediateGateResults") or[],
  "expected":expected,"actual":actual,"context":context,
  "expectedDeclared":expected is not None,"actualDeclared":actual is not None,
  "initialStateDeclared":initial_state is not None,"inputDataDeclared":input_data is not None}
 _CONTEXT[key]=payload;_append("TEST_CONTEXT",payload)
def _test_source_context(test_case, test_file=None):
    """Describe this unittest method and its statically declared fixture/input inventory."""
    if test_file is None and _ACTIVE_TEST_KEY == id(test_case):
        test_file = _ACTIVE_TEST_FILE
    method_name = getattr(test_case, "_testMethodName", None)
    method = getattr(test_case, method_name, None) if method_name else None
    try:
        _, method_line = inspect.getsourcelines(method)
    except (TypeError, OSError):
        method_line = None
    test_class = type(test_case)
    parsed = {"status": "unavailable", "methods": []}
    if test_file:
        try:
            with open(test_file, "r", encoding="utf-8") as source_file:
                parsed = extract_python_test_context(source_file.read(), str(test_file))
        except (OSError, UnicodeError, ValueError, TypeError):
            parsed = {"status": "source-read-error", "methods": []}
    candidates = [
        item for item in parsed.get("methods", [])
        if item.get("name") == method_name
        and (item.get("className") in (None, test_class.__name__))
    ]
    ast_context = next(
        (item for item in candidates if item.get("line") == method_line),
        candidates[0] if candidates else None,
    )
    fixture_inventory = (
        ast_context.get("fixtureDeclarationInventory")
        if ast_context else {
            "status": "UNRESOLVED",
            "scopesInspected": [],
            "declarationCount": 0,
            "declarations": [],
            "noLocalDeclarationsIsValid": False,
        }
    )
    return {
        "methodName": method_name,
        "methodLine": method_line,
        "testFile": test_file,
        "className": test_class.__name__,
        "setUpDeclared": getattr(test_class, "setUp", None) is not unittest.TestCase.setUp,
        "tearDownDeclared": getattr(test_class, "tearDown", None) is not unittest.TestCase.tearDown,
        "fixtureDeclarations": ast_context.get("fixtureDeclarations", []) if ast_context else [],
        "setupHookFixtureDeclarations": ast_context.get("setupHookFixtureDeclarations", []) if ast_context else [],
        "fixtureDeclarationInventory": fixture_inventory,
        "fixtureStateCapture": ast_context.get("fixtureStateCapture", {}) if ast_context else {
            "status": "UNRESOLVED",
            "runtimeValuesCaptured": False,
            "reason": parsed.get("reason", "Python source AST could not map this test method."),
        },
        "callInputEvidence": ast_context.get("callInputEvidence", []) if ast_context else [],
        "safeLiteralInputEvidence": ast_context.get("safeLiteralInputEvidence", []) if ast_context else [],
        "safeLiteralInputValueCount": ast_context.get("safeLiteralInputValueCount", 0) if ast_context else 0,
        "callbackParameters": ast_context.get("callbackParameters", []) if ast_context else [],
        "sourceMapping": ast_context.get("sourceMapping", {
            "matched": False,
            "matchMethod": "PYTHON_METHOD_NOT_MAPPED",
            "registrationLine": method_line,
        }) if ast_context else {
            "matched": False,
            "matchMethod": "PYTHON_METHOD_NOT_MAPPED",
            "registrationLine": method_line,
        },
        "contextLimitations": "Static Python AST declarations are separate from the live TestCase instance snapshot captured at setUp/test entry.",
    }

def _ensure_test_context(test_case, test_file=None, capture_phase="FIRST_ASSERTION_OR_TEST_COMPLETION"):
    """Capture live fixture values at the runner lifecycle boundary."""
    key=id(test_case);existing=_CONTEXT.get(key)
    if key in _FIXTURE_CAPTURED:return existing
    fixture_state=_snapshot(getattr(test_case,"__dict__",{}))
    source_context=(existing or {}).get("sourceContext") or _test_source_context(test_case,test_file)
    test_name=getattr(test_case,"id",lambda:None)()
    if existing is None:
        existing={"testName":test_name,"scenario":{"name":test_name,"source":"unittest-method-and-fixture-snapshot","sourceContext":source_context},
         "sourceContext":source_context,"initialState":{"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd()},
         "inputData":{"testName":test_name},"intermediateGateResults":[],"expected":{"status":"PASS"},"actual":{"status":"RUNNING"},
         "expectedDeclared":False,"actualDeclared":False}
        _CONTEXT[key]=existing
    input_data=existing.get("inputData")
    if not isinstance(input_data,dict):input_data={"declaredInputData":input_data}
    input_data["testFixtureAtTestEntry"]=fixture_state;input_data["testFixture"]=fixture_state;input_data["sourceContext"]=source_context
    input_data["fixtureDeclarationInventory"]=source_context.get("fixtureDeclarationInventory",{})
    input_data["fixtureDeclarations"]=source_context.get("fixtureDeclarations",[])
    input_data["callInputEvidence"]=source_context.get("callInputEvidence",[])
    input_data["safeLiteralInputEvidence"]=source_context.get("safeLiteralInputEvidence",[])
    input_data["safeLiteralInputValueCount"]=source_context.get("safeLiteralInputValueCount",0)
    existing["inputData"]=input_data
    initial_state=existing.get("initialState")
    if not isinstance(initial_state,dict):initial_state={"declaredInitialState":initial_state}
    initial_state["fixtureStateAtTestEntry"]=fixture_state;initial_state["fixtureCapturePhase"]=capture_phase;initial_state["sourceContext"]=source_context
    existing["initialState"]=initial_state;existing["sourceContext"]=source_context
    existing.setdefault("scenario",{"name":existing.get("testName") or test_name,"source":"unittest-method-and-fixture-snapshot","sourceContext":source_context})
    _FIXTURE_CAPTURED.add(key)
    _append("TEST_FIXTURE_SNAPSHOT",{"scenario":existing.get("scenario"),"sourceContext":source_context,"testName":existing.get("testName"),
     "capturePhase":capture_phase,"initialState":initial_state,"inputData":input_data,
     "intermediateGateResults":existing.get("intermediateGateResults",[]),"expected":existing.get("expected"),"actual":existing.get("actual")})
    if not existing.get("adapterContextDeclared"):
        report_test_context(
            test_case,
            initial_state=initial_state,
            input_data={
                **input_data,
                "scenarioDeclaration": {
                    "mode": "ADAPTER_GENERATED_EXPLICIT",
                    "capturePhase": capture_phase,
                },
            },
            gate_results=existing.get("intermediateGateResults") or [],
            expected={"status": "PASS", "source": "unittest-test-completion-contract"},
            actual={"status": "RUNNING", "phase": capture_phase},
            context={
                "declarationMode": "ADAPTER_GENERATED_EXPLICIT",
                "captureSource": "shared-unittest-adapter-explicit-declaration",
                "capturePhase": capture_phase,
            },
        )
        existing = _CONTEXT.get(key) or existing
        existing["adapterContextDeclared"] = True
        # Preserve this entry snapshot but allow terminal status aggregation later.
        existing["expectedDeclared"] = False
        existing["actualDeclared"] = False
    return existing

def _build_scenario_report(fields):
    """Build the complete terminal scenario report for one unittest case."""
    scenario = fields.get("scenario") or {
        "name": fields.get("testName") or "unnamed unittest scenario",
        "source": "python-unittest-terminal-report",
        "file": fields.get("testFile"),
    }
    initial_state = fields.get("initialState")
    if not isinstance(initial_state, dict):
        initial_state = {"capturedInitialState": initial_state}
    input_data = fields.get("inputData")
    if not isinstance(input_data, dict):
        input_data = {"capturedInputData": input_data}
    gates = fields.get("intermediateGateResults")
    if not isinstance(gates, list):
        gates = []
    expected = fields.get("expected")
    if expected is None:
        expected = {"status": "PASS", "source": "python-unittest-terminal-contract"}
    actual = fields.get("actual")
    if actual is None:
        actual = {"status": fields.get("status", "COMPLETED")}
    sections = {
        "scenario": isinstance(scenario, dict) and bool(scenario.get("name")),
        "initialState": isinstance(initial_state, dict) and bool(initial_state),
        "inputData": isinstance(input_data, dict) and bool(input_data),
        "intermediateGateResults": isinstance(gates, list),
        "expected": expected is not None,
        "actual": actual is not None,
    }
    missing = [name for name, complete in sections.items() if not complete]
    return {
        "scenarioReportSchema": "da-test-scenario-report-v1",
        "reportStatus": "INCOMPLETE" if missing else "COMPLETE",
        "reportMissingSections": missing,
        "testId": fields.get("testId"),
        "testName": fields.get("testName"),
        "testFile": fields.get("testFile"),
        "status": actual.get("status") if isinstance(actual, dict) else fields.get("status"),
        "scenario": scenario,
        "initialState": initial_state,
        "inputData": input_data,
        "intermediateGateResults": gates,
        "expected": expected,
        "actual": actual,
        "scenarioContextCompleteness": fields.get("scenarioContextCompleteness"),
        "diagnosticSummary": fields.get("diagnosticSummary"),
    }


class DiagnosticTextTestResult(unittest.TextTestResult):
 def startTest(self,test):
  global _ACTIVE_TEST_KEY,_ACTIVE_TEST_ID,_ACTIVE_TEST_NAME,_ACTIVE_TEST_FILE
  super().startTest(test);self._started=time.monotonic();self._id=str(uuid.uuid4());ctx=_CONTEXT.get(id(test),{})
  try:self._test_file=str(Path(inspect.getfile(test.__class__)).resolve())
  except (TypeError,OSError):self._test_file=test.__class__.__module__
  _ACTIVE_TEST_KEY=id(test);_ACTIVE_TEST_ID=self._id;_ACTIVE_TEST_NAME=test.id();_ACTIVE_TEST_FILE=self._test_file
  source_context=_test_source_context(test,self._test_file)
  _append("TEST_CASE_START",{"testId":self._id,"testName":test.id(),"testFile":self._test_file,
   "scenario":{"name":test.id(),"source":"unittest-method-and-fixture-snapshot","sourceContext":source_context},"sourceContext":source_context,
   "initialState":{**ctx.get("initialState",{"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd()}),"sourceContext":source_context},
   "inputData":{**(ctx.get("inputData") if isinstance(ctx.get("inputData"),dict) else {"testName":test.id()}),"sourceContext":source_context},
   "intermediateGateResults":ctx.get("intermediateGateResults",[]),"expected":ctx.get("expected") or {"status":"PASS"},"actual":ctx.get("actual") or {"status":"RUNNING"}})
 def _finish(self,test,status,err=None):
  _ensure_test_context(test,getattr(self,"_test_file",None),"TEST_COMPLETION_FALLBACK")
  ctx=_CONTEXT.get(id(test),{});source_context=ctx.get("sourceContext") or _test_source_context(test,getattr(self,"_test_file",None))
  gates=ctx.get("intermediateGateResults") or []
  summary=_summarize_gate_results(gates,ctx.get("gateResultsOmitted",0),ctx.get("gateResultsTotal",len(gates)+ctx.get("gateResultsOmitted",0)))
  expected=ctx.get("expected") if ctx.get("expectedDeclared") else {"status":"PASS","allRecordedGates":"PASS","source":"unittest-terminal-contract"}
  actual=ctx.get("actual") if ctx.get("actualDeclared") else {"status":status,"gateSummary":summary}
  initial_state=ctx.get("initialState") or {"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd()}
  input_data=ctx.get("inputData") or {"testName":test.id()}
  fields={"testId":getattr(self,"_id",None),"testName":test.id(),"testFile":getattr(self,"_test_file",test.__class__.__module__),"status":status,
   "scenario":ctx.get("scenario") or {"name":test.id(),"source":"unittest-method-and-fixture-snapshot","sourceContext":source_context},
   "sourceContext":source_context,"durationMs":round((time.monotonic()-getattr(self,"_started",time.monotonic()))*1000),
   "initialState":initial_state,"inputData":_merge_observed_gate_inputs(input_data,gates,ctx.get("gateResultsOmitted",0),summary["total"]),
   "intermediateGateResults":gates,"intermediateGateResultsOmitted":summary["omitted"],"expected":expected,"actual":actual,
   "scenarioContextCompleteness":{"initialState":"RUNTIME_FIXTURE_SNAPSHOT_AFTER_SET_UP" if initial_state.get("fixtureStateAtTestEntry") is not None else "INCOMPLETE",
    "inputData":"EXPLICIT_PLUS_RUNTIME_FIXTURE_VALUES" if isinstance(input_data,dict) and input_data.get("testFixtureAtTestEntry") is not None else "INCOMPLETE",
    "intermediateGateResults":"BOUNDED_WITH_OMISSIONS" if summary["omitted"] else ("CAPTURED" if summary["total"] else "NO_ASSERTION_GATES"),
    "expectedActual":"EXPLICIT" if ctx.get("expectedDeclared") and ctx.get("actualDeclared") else "AGGREGATED_TEST_RESULT_AND_GATE_SUMMARY"},
   "diagnosticSummary":{"assertionCount":summary["total"],"recordedAssertionCount":summary["recorded"],"omittedGateResults":summary["omitted"],
    "passedAssertions":summary["passed"],"failedAssertions":summary["failed"],"skippedAssertions":summary["skipped"],
    "unclassifiedAssertions":summary["unclassified"],"gateOutcome":summary["outcome"]}}
  if err:
   et,ev,tb=err;fields["error"]={"name":getattr(et,"__name__",str(et)),"message":_redact(str(ev)),"traceback":[_redact(x)for x in traceback.format_exception(et,ev,tb)[-30:]]}
   if isinstance(actual,dict) and not ctx.get("actualDeclared"):actual["error"]=fields["error"]
  _append("TEST_CASE_"+status,fields)
  _append("TEST_SCENARIO_REPORT",_build_scenario_report(fields))
  _CONTEXT.pop(id(test),None);_FIXTURE_CAPTURED.discard(id(test))
  global _ACTIVE_TEST_KEY,_ACTIVE_TEST_ID,_ACTIVE_TEST_NAME,_ACTIVE_TEST_FILE
  _ACTIVE_TEST_KEY=None;_ACTIVE_TEST_ID=None;_ACTIVE_TEST_NAME=None;_ACTIVE_TEST_FILE=None
 def addSuccess(self,t):super().addSuccess(t);self._finish(t,"PASS")
 def addFailure(self,t,e):super().addFailure(t,e);self._finish(t,"FAIL",e)
 def addError(self,t,e):super().addError(t,e);self._finish(t,"ERROR",e)
 def addSkip(self,t,r):super().addSkip(t,r);self._finish(t,"SKIP",(Exception,Exception(r),None))
 def addExpectedFailure(self,t,e):super().addExpectedFailure(t,e);self._finish(t,"EXPECTED_FAILURE",e)
 def addUnexpectedSuccess(self,t):super().addUnexpectedSuccess(t);self._finish(t,"UNEXPECTED_SUCCESS")
# Capture fixtures after setUp and before the test method mutates scenario state.
if not getattr(unittest.TestCase._callSetUp,"_da_diagnostic_wrapped",False):
 _ORIGINAL_TESTCASE_CALL_SETUP=unittest.TestCase._callSetUp
 def _diagnostic_call_setup(self):
  try:result=_ORIGINAL_TESTCASE_CALL_SETUP(self)
  except BaseException:
   if _ACTIVE_TEST_KEY==id(self):_ensure_test_context(self,_ACTIVE_TEST_FILE,"SET_UP_FAILED")
   raise
  if _ACTIVE_TEST_KEY==id(self):_ensure_test_context(self,_ACTIVE_TEST_FILE,"AFTER_SET_UP_BEFORE_TEST_METHOD")
  return result
 _diagnostic_call_setup._da_diagnostic_wrapped=True
 unittest.TestCase._callSetUp=_diagnostic_call_setup

class DiagnosticTextTestRunner(unittest.TextTestRunner):
 resultclass=DiagnosticTextTestResult
 def run(self,test):
  _append("RUN_START",{"initialState":{"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd(),
   "environmentNames":sorted(k for k in os.environ if k in{"CI","GITHUB_ACTIONS","GITHUB_JOB","GITHUB_RUN_ID","GITHUB_RUN_ATTEMPT","GITHUB_SHA"})},"inputData":{"suite":str(test)}})
  started=time.monotonic();result=super().run(test)
  _append("RUN_FINISH",{"status":"PASS"if result.wasSuccessful()else"FAIL","durationMs":round((time.monotonic()-started)*1000),
   "actual":{"testsRun":result.testsRun,"failures":len(result.failures),"errors":len(result.errors),"skipped":len(result.skipped)},"expected":{"failures":0,"errors":0}})
  return result

_PATCHED_ASSERTIONS = False

def _record_assertion(method, args, status, error=None):
    actual = args[0] if args else None
    expected = args[1] if len(args) > 1 and method in {
        "assertEqual", "assertNotEqual", "assertAlmostEqual", "assertNotAlmostEqual",
        "assertSequenceEqual", "assertListEqual", "assertTupleEqual",
        "assertSetEqual", "assertDictEqual", "assertMultiLineEqual",
        "assertCountEqual", "assertIn", "assertNotIn", "assertRegex", "assertNotRegex",
    } else None
    if method in {"assertTrue", "assertIsNotNone"}:
        expected = True
    elif method in {"assertFalse", "assertIsNone"}:
        expected = False if method == "assertFalse" else None
    fields = {
        "gate": "assertion:" + method,
        "status": status,
        "expected": expected if error is None else getattr(error, "expected", expected),
        "actual": actual if error is None else getattr(error, "actual", actual),
    }
    if error is not None:
        fields["error"] = {
            "name": type(error).__name__,
            "message": _redact(str(error)),
        }
    active = _CONTEXT.get(_ACTIVE_TEST_KEY) if _ACTIVE_TEST_KEY is not None else None
    if active is not None:
        active["gateResultsTotal"] = active.get("gateResultsTotal", 0) + 1
        gate_ledger = active.setdefault("intermediateGateResults", [])
        if len(gate_ledger) < 500: gate_ledger.append(_snapshot(fields))
        else: active["gateResultsOmitted"] = active.get("gateResultsOmitted", 0) + 1
        fields.update({
            "testId": _ACTIVE_TEST_ID,
            "testName": _ACTIVE_TEST_NAME,
            "testFile": _ACTIVE_TEST_FILE,
        })
    _append("GATE_RESULT", fields)

class _DiagnosticContextManager:
    def __init__(self, method, delegate, args):
        self._method = method
        self._delegate = delegate
        self._args = args

    def __enter__(self):
        try:
            return self._delegate.__enter__()
        except Exception as error:
            _record_assertion(self._method, self._args, "FAIL", error)
            raise

    def __getattr__(self, name):
        # Preserve assertRaises/assertWarns context attributes for existing tests.
        return getattr(self._delegate, name)

    def __exit__(self, exc_type, exc_value, tb):
        try:
            result = self._delegate.__exit__(exc_type, exc_value, tb)
            if exc_type is not None and result:
                _record_assertion(self._method, self._args, "PASS")
            elif exc_type is not None:
                _record_assertion(self._method, self._args, "FAIL", exc_value)
            else:
                _record_assertion(self._method, self._args, "PASS")
            return result
        except Exception as error:
            _record_assertion(self._method, self._args, "FAIL", error)
            raise

def install_unittest_assertion_diagnostics():
    """Instrument the built-in TestCase assertion API exactly once."""
    global _PATCHED_ASSERTIONS
    if _PATCHED_ASSERTIONS:
        return
    _PATCHED_ASSERTIONS = True

    for name in dir(unittest.TestCase):
        if not name.startswith("assert") and name != "fail":
            continue
        original = getattr(unittest.TestCase, name)
        if not callable(original):
            continue

        def make_wrapper(method_name, implementation):
            def wrapped(self, *args, **kwargs):
                started = time.monotonic()
                _ensure_test_context(self)
                _append("ASSERTION_BEGIN", {
                    "method": method_name,
                    "testName": getattr(self, "id", lambda: None)(),
                    "inputData": {"arguments": args, "keywordNames": sorted(kwargs)},
                })
                try:
                    value = implementation(self, *args, **kwargs)
                    if hasattr(value, "__enter__") and hasattr(value, "__exit__"):
                        return _DiagnosticContextManager(method_name, value, args)
                    _record_assertion(method_name, args, "PASS")
                    return value
                except Exception as error:
                    _record_assertion(method_name, args, "FAIL", error)
                    raise
            return wrapped
        setattr(unittest.TestCase, name, make_wrapper(name, original))

install_unittest_assertion_diagnostics()

def diagnostic_unittest_main(*,module="__main__",**kwargs):
 kwargs.setdefault("testRunner",DiagnosticTextTestRunner);return unittest.main(module=module,**kwargs)
