"""Shared, secret-safe, machine-readable diagnostics for Python unittest."""
import inspect,json,os,platform,re,sys,time,traceback,uuid,unittest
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
def _merge_observed_gate_inputs(input_data,gate_results):
 base=dict(input_data) if isinstance(input_data,dict) else ({} if input_data is None else {"declaredInput":input_data})
 base["observedGateInputs"]=[{
  "gate":gate.get("gate") or gate.get("method") or "unnamed-gate",
  "status":gate.get("status","UNKNOWN"),
  "expected":gate.get("expected"),
  "actual":gate.get("actual"),
 } for gate in (gate_results or [])[-100:] if "expected" in gate or "actual" in gate]
 return base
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
  if len(original_fields["intermediateGateResults"])>500:
   safe_fields["intermediateGateResultsOmitted"]=len(original_fields["intermediateGateResults"])-500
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
 source_context=_test_source_context(test_case)
 payload={"testName":getattr(test_case,"id",lambda:None)(),"scenario":{"name":getattr(test_case,"id",lambda:None)(),"source":"explicit-unittest-test-context","sourceContext":source_context},
 "sourceContext":source_context,"initialState":initial_state or{"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd(),"sourceContext":source_context},
 "inputData":input_data,"intermediateGateResults":gate_results or[],"expected":expected,"actual":actual,"context":context}
 _CONTEXT[id(test_case)]=payload;_FIXTURE_CAPTURED.discard(id(test_case));_append("TEST_CONTEXT",payload)
def _test_source_context(test_case, test_file=None):
    """Describe the unittest method and fixture lifecycle without recording source values."""
    if test_file is None and _ACTIVE_TEST_KEY == id(test_case):
        test_file = _ACTIVE_TEST_FILE
    method_name = getattr(test_case, "_testMethodName", None)
    method = getattr(test_case, method_name, None) if method_name else None
    try:
        _, method_line = inspect.getsourcelines(method)
    except (TypeError, OSError):
        method_line = None
    test_class = type(test_case)
    return {
        "methodName": method_name,
        "methodLine": method_line,
        "testFile": test_file,
        "setUpDeclared": getattr(test_class, "setUp", None) is not unittest.TestCase.setUp,
        "tearDownDeclared": getattr(test_class, "tearDown", None) is not unittest.TestCase.tearDown,
        "contextLimitations": "Method location and fixture lifecycle are recorded; fixture values are captured from the live TestCase instance."
    }

def _ensure_test_context(test_case, test_file=None):
    """Capture fixture state after setUp or at completion for tests without assertions."""
    key = id(test_case)
    existing = _CONTEXT.get(key)
    if existing is not None:
        if key not in _FIXTURE_CAPTURED:
            declared_input = existing.get("inputData")
            if isinstance(declared_input, dict):
                input_data = declared_input
            else:
                input_data = {"declaredInputData": declared_input}
            fixture_state = _snapshot(getattr(test_case, "__dict__", {}))
            source_context = existing.get("sourceContext") or _test_source_context(test_case, test_file)
            input_data["testFixture"] = fixture_state
            input_data["sourceContext"] = source_context
            existing["inputData"] = input_data
            initial_state = existing.get("initialState")
            if not isinstance(initial_state, dict):
                initial_state = {"declaredInitialState": initial_state}
            initial_state["fixtureStateAfterSetUpOrAtFirstAssertion"] = fixture_state
            initial_state["sourceContext"] = source_context
            existing["initialState"] = initial_state
            existing["sourceContext"] = source_context
            existing.setdefault("scenario", {
                "name": existing.get("testName") or getattr(test_case, "id", lambda: None)(),
                "source": "unittest-method-and-fixture-snapshot",
                "sourceContext": source_context,
            })
            _FIXTURE_CAPTURED.add(key)
            _append("TEST_FIXTURE_SNAPSHOT", {
                "scenario": existing.get("scenario"),
                "sourceContext": source_context,
                "testName": existing.get("testName"),
                "initialState": initial_state,
                "inputData": input_data,
                "intermediateGateResults": existing.get("intermediateGateResults", []),
                "expected": existing.get("expected"),
                "actual": existing.get("actual"),
            })
        return existing
    source_context = _test_source_context(test_case)
    fixture_state = _snapshot(getattr(test_case, "__dict__", {}))
    test_name = getattr(test_case, "id", lambda: None)()
    payload = {
        "testName": test_name,
        "scenario": {
            "name": test_name,
            "source": "unittest-method-and-fixture-snapshot",
            "sourceContext": source_context,
        },
        "sourceContext": source_context,
        "initialState": {
            "python": platform.python_version(),
            "platform": platform.platform(),
            "cwd": os.getcwd(),
            "sourceContext": source_context,
            "fixtureStateAtFirstAssertionOrTestCompletion": fixture_state,
        },
        "inputData": {
            "testFixture": fixture_state,
            "sourceContext": source_context,
        },
        "intermediateGateResults": [],
        "expected": {"status": "PASS"},
        "actual": {"status": "RUNNING"},
    }
    _CONTEXT[key] = payload
    _FIXTURE_CAPTURED.add(key)
    _append("TEST_CONTEXT_AUTO", payload)
    return payload

class DiagnosticTextTestResult(unittest.TextTestResult):
 def startTest(self,test):
  global _ACTIVE_TEST_KEY,_ACTIVE_TEST_ID,_ACTIVE_TEST_NAME,_ACTIVE_TEST_FILE
  super().startTest(test);self._started=time.monotonic();self._id=str(uuid.uuid4());ctx=_CONTEXT.get(id(test),{})
  try:self._test_file=str(Path(inspect.getfile(test.__class__)).resolve())
  except (TypeError,OSError):self._test_file=test.__class__.__module__
  _ACTIVE_TEST_KEY=id(test);_ACTIVE_TEST_ID=self._id;_ACTIVE_TEST_NAME=test.id();_ACTIVE_TEST_FILE=self._test_file
  source_context=_test_source_context(test,self._test_file)
  _append("TEST_CASE_START",{"testId":self._id,"testName":test.id(),"testFile":self._test_file,
   "scenario":{"name":test.id(),"source":"unittest-method-and-fixture-snapshot","sourceContext":source_context},
   "sourceContext":source_context,
   "initialState":{**ctx.get("initialState",{"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd()}),"sourceContext":source_context},
   "inputData":{**(ctx.get("inputData") if isinstance(ctx.get("inputData"),dict) else {"testName":test.id()}),"sourceContext":source_context},
   "intermediateGateResults":ctx.get("intermediateGateResults",[]),"expected":ctx.get("expected") or {"status":"PASS"},"actual":ctx.get("actual") or {"status":"RUNNING"}})
 def _finish(self,test,status,err=None):
  _ensure_test_context(test,getattr(self,"_test_file",None))
  ctx=_CONTEXT.get(id(test),{});source_context=ctx.get("sourceContext") or _test_source_context(test,getattr(self,"_test_file",None));fields={"testId":getattr(self,"_id",None),"testName":test.id(),"testFile":getattr(self,"_test_file",test.__class__.__module__),"status":status,
   "scenario":ctx.get("scenario") or {"name":test.id(),"source":"unittest-method-and-fixture-snapshot","sourceContext":source_context},"sourceContext":source_context,
   "durationMs":round((time.monotonic()-getattr(self,"_started",time.monotonic()))*1000),
   "initialState":ctx.get("initialState") or {"python":platform.python_version(),"platform":platform.platform(),"cwd":os.getcwd()},
   "inputData":_merge_observed_gate_inputs(ctx.get("inputData") or {"testName":test.id()},ctx.get("intermediateGateResults") or []),
   "intermediateGateResults":ctx.get("intermediateGateResults") or [],
   "expected":ctx.get("expected") or {"status":"PASS","assertionCount":len(ctx.get("intermediateGateResults") or [])},
   "actual":ctx.get("actual") or {"status":status,"assertionCount":len(ctx.get("intermediateGateResults") or [])}}
  if err:
   et,ev,tb=err;fields["error"]={"name":getattr(et,"__name__",str(et)),"message":_redact(str(ev)),"traceback":[_redact(x)for x in traceback.format_exception(et,ev,tb)[-30:]]}
  _append("TEST_CASE_"+status,fields);_CONTEXT.pop(id(test),None);_FIXTURE_CAPTURED.discard(id(test))
  global _ACTIVE_TEST_KEY,_ACTIVE_TEST_ID,_ACTIVE_TEST_NAME,_ACTIVE_TEST_FILE
  _ACTIVE_TEST_KEY=None;_ACTIVE_TEST_ID=None;_ACTIVE_TEST_NAME=None;_ACTIVE_TEST_FILE=None
 def addSuccess(self,t):super().addSuccess(t);self._finish(t,"PASS")
 def addFailure(self,t,e):super().addFailure(t,e);self._finish(t,"FAIL",e)
 def addError(self,t,e):super().addError(t,e);self._finish(t,"ERROR",e)
 def addSkip(self,t,r):super().addSkip(t,r);self._finish(t,"SKIP",(Exception,Exception(r),None))
 def addExpectedFailure(self,t,e):super().addExpectedFailure(t,e);self._finish(t,"EXPECTED_FAILURE",e)
 def addUnexpectedSuccess(self,t):super().addUnexpectedSuccess(t);self._finish(t,"UNEXPECTED_SUCCESS")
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
        active.setdefault("intermediateGateResults", []).append(_snapshot(fields))
        active["expected"] = fields.get("expected")
        active["actual"] = fields.get("actual")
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
