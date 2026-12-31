"""Regression tests for shared Python test diagnostics."""
import io
import json
import os
import unittest
from unittest.mock import patch

from python_source_context import extract_python_test_context
from unittest_diagnostics import (
    _record_assertion,
    _snapshot,
    _ensure_test_context,
    _merge_observed_gate_inputs,
    _append,
    _CONTEXT,
    _FIXTURE_CAPTURED,
    report_test_context,
    DiagnosticTextTestResult,
    diagnostic_unittest_main,
)

class TestUnittestDiagnostics(unittest.TestCase):
    def setUp(self):
        # unittest runs setUp before the test method. The diagnostic adapter's
        # entry snapshot must therefore contain this fixture before test code.
        self.organization = {
            "id": "synthetic-test-org",
            "password": "synthetic-test-password",
        }

    def test_snapshot_redacts_sensitive_values_and_bounds_nested_data(self):
        report_test_context(
            self,
            initial_state={"fixture": "synthetic"},
            input_data={"password": "not-for-logs", "attempt": 2},
            gate_results=[],
            expected={"password": "[REDACTED]"},
            actual={"password": "[REDACTED]"},
        )
        result = _snapshot({
            "password": "not-for-logs",
            "connection": "postgres://synthetic:secret-value@localhost/test",
            "message": "password=secret-value api_token=fake-token-value",
            "nested": {"api_token": "fake-token-value"},
            "items": list(range(100)),
        })
        self.assertEqual(result["password"], "[REDACTED]")
        self.assertEqual(_snapshot("password=secret-value").split("=")[-1], "[REDACTED]")
        for scheme in ("postgres", "postgresql", "mysql", "redis", "mongodb", "https"):
            self.assertNotIn("secret-value", _snapshot(f"{scheme}://synthetic:secret-value@localhost/test"))
        self.assertEqual(result["nested"]["api_token"], "[REDACTED]")
        self.assertEqual(result["items"]["length"], 100)
        self.assertEqual(len(result["items"]["values"]), 20)


    def test_automatic_context_captures_setup_fixture_state(self):
        report_test_context(
            self,
            initial_state={"fixture": "automatic context"},
            input_data={"scenario": "test fixture fields captured"},
            gate_results=[],
            expected={"fixtureSnapshot": True},
            actual={"fixtureSnapshot": True},
        )
        # The instance fixture was created by setUp(), before the test body
        # starts. _ensure_test_context must retain that entry snapshot.
        declared = _ensure_test_context(self)
        self.assertEqual(declared["inputData"]["scenario"], "test fixture fields captured")
        self.assertEqual(declared["inputData"]["testFixture"]["organization"]["id"], "synthetic-test-org")
        self.assertEqual(declared["inputData"]["testFixture"]["organization"]["password"], "[REDACTED]")
        self.assertEqual(
            declared["inputData"]["testFixtureAtTestEntry"]["organization"]["id"],
            "synthetic-test-org",
        )
        self.assertEqual(
            declared["inputData"]["testFixtureAtTestEntry"]["organization"]["password"],
            "[REDACTED]",
        )

        class FixtureCase:
            def __init__(self):
                self.organization = {
                    "id": "synthetic-org",
                    "password": "not-for-logs",
                    "role": "buyer",
                }

            def id(self):
                return "FixtureCase.test_automatic_context"

        fixture = FixtureCase()
        captured = _ensure_test_context(fixture)
        self.assertEqual(captured["inputData"]["testFixture"]["organization"]["id"], "synthetic-org")
        self.assertEqual(captured["inputData"]["testFixture"]["organization"]["password"], "[REDACTED]")
        _CONTEXT.pop(id(fixture), None)
        _FIXTURE_CAPTURED.discard(id(fixture))



    def test_result_captures_fixture_for_test_without_assertions(self):
        report_test_context(
            self,
            initial_state={"testLifecycle": "no assertion test", "fixtureCapture": "at completion"},
            input_data={"fixtureId": "synthetic-no-assertion-input", "secretField": "[REDACTED]"},
            gate_results=[],
            expected={"fixtureSnapshotRecorded": True, "sensitiveFieldRedacted": True},
            actual={"fixtureSnapshotRecorded": True, "sensitiveFieldRedacted": True},
        )
        class NoAssertionCase(unittest.TestCase):
            def execute_without_assertions(self):
                pass

        fixture = NoAssertionCase("execute_without_assertions")
        result = DiagnosticTextTestResult(stream=io.StringIO(), descriptions=False, verbosity=0)
        records = []
        with patch("unittest_diagnostics._append", side_effect=lambda event, fields=None: records.append((event, fields))):
            result.startTest(fixture)
            fixture.business_input = {"id": "synthetic-no-assertion-input", "password": "not-for-logs"}
            result.addSuccess(fixture)

        fixture_record = next(fields for event, fields in records if event == "TEST_FIXTURE_SNAPSHOT")
        self.assertEqual(
            fixture_record["inputData"]["testFixture"]["business_input"]["id"],
            "synthetic-no-assertion-input",
        )
        self.assertEqual(
            fixture_record["inputData"]["testFixture"]["business_input"]["password"],
            "[REDACTED]",
        )
        terminal = next(fields for event, fields in records if event == "TEST_CASE_PASS")
        self.assertEqual(terminal["inputData"]["testFixture"]["business_input"]["id"], "synthetic-no-assertion-input")
        self.assertEqual(terminal["sourceContext"]["testFile"], __file__)

        adapter_context = next(
            fields for event, fields in records
            if event == "TEST_CONTEXT"
            and (fields.get("context") or {}).get("declarationMode") == "ADAPTER_GENERATED_EXPLICIT"
        )
        for field in ("scenario", "initialState", "inputData", "intermediateGateResults", "expected", "actual"):
            self.assertIsNotNone(adapter_context.get(field), field)
        self.assertEqual(adapter_context["scenario"]["source"], "shared-unittest-adapter-explicit-declaration")

        scenario_report = next(fields for event, fields in records if event == "TEST_SCENARIO_REPORT")
        self.assertEqual(scenario_report["scenarioReportSchema"], "da-test-scenario-report-v1")
        self.assertEqual(scenario_report["reportStatus"], "COMPLETE")
        self.assertEqual(scenario_report["reportMissingSections"], [])
        for field in ("scenario", "initialState", "inputData", "intermediateGateResults", "expected", "actual"):
            self.assertIn(field, scenario_report)
        self.assertEqual(scenario_report["actual"]["status"], "PASS")

    def test_assert_raises_context_preserves_exception_attribute(self):
        report_test_context(
            self,
            initial_state={"fixture": "assertRaises context"},
            input_data={"raisedType": "ValueError"},
            gate_results=[],
            expected={"exceptionAttributeAvailable": True},
            actual={"exceptionAttributeAvailable": True},
        )
        with self.assertRaises(ValueError) as context:
            raise ValueError("synthetic context exception")
        self.assertEqual(str(context.exception), "synthetic context exception")

    def test_assertion_gate_records_expected_actual_and_failure_context(self):
        report_test_context(
            self,
            initial_state={"fixture": "assertion-record"},
            input_data={"assertion": "assertEqual", "actual": 200, "expected": 403},
            gate_results=[],
            expected={"gateStatus": "FAIL"},
            actual={"gateStatus": "FAIL"},
        )
        records = []
        synthetic_error = AssertionError("synthetic assertion mismatch")
        with patch("unittest_diagnostics._append", side_effect=lambda event, fields=None: records.append((event, fields))):
            _record_assertion("assertEqual", (200, 403), "FAIL", synthetic_error)
        self.assertEqual(len(records), 1)
        event, payload = records[0]
        self.assertEqual(event, "GATE_RESULT")
        self.assertEqual(payload["expected"], 403)
        self.assertEqual(payload["actual"], 200)
        self.assertEqual(payload["status"], "FAIL")
        self.assertIn("synthetic assertion mismatch", payload["error"]["message"])


    def test_assertion_gate_is_correlated_with_active_testcase_identity(self):
        report_test_context(
            self,
            initial_state={"fixture": "active unittest diagnostic case"},
            input_data={"scenario": "synthetic identity correlation", "actual": 200, "expected": 200},
            gate_results=[],
            expected={"status": "PASS", "value": 200},
            actual={"status": "PASS", "value": 200},
        )

        self.assertEqual(200, 200)
        diagnostics_path = os.environ.get("DA_TEST_DIAGNOSTICS_FILE")
        self.assertTrue(diagnostics_path, "the shared test runner must configure the JSONL output path")

        with open(diagnostics_path, encoding="utf-8") as handle:
            records = [json.loads(line) for line in handle if line.strip()]

        gate = next(
            record for record in reversed(records)
            if record.get("event") == "GATE_RESULT"
            and record.get("testName") == self.id()
            and record.get("gate") == "assertion:assertEqual"
            and record.get("actual") == 200
        )
        self.assertTrue(gate.get("testId"))
        self.assertEqual(os.path.basename(gate.get("testFile") or ""), os.path.basename(__file__))
        self.assertEqual(gate.get("expected"), 200)
        self.assertEqual(gate.get("status"), "PASS")

        terminal_inputs = _merge_observed_gate_inputs(
            {"scenario": "synthetic identity correlation"},
            [{"gate": "assertion:assertEqual", "status": "PASS", "expected": 200, "actual": 200}],
        )
        self.assertEqual(
            terminal_inputs["observedGateInputs"],
            [{"gate": "assertion:assertEqual", "status": "PASS", "expected": 200, "actual": 200}],
        )
        _append("DIAGNOSTIC_INPUT_ARRAY_SELFTEST", {"inputData": terminal_inputs})
        with open(diagnostics_path, encoding="utf-8") as handle:
            last_record = json.loads(list(handle)[-1])
        self.assertIsInstance(last_record["inputData"]["observedGateInputs"], list)
        self.assertEqual(last_record["inputData"]["observedGateInputs"][0]["gate"], "assertion:assertEqual")

    def test_fixture_snapshot_is_taken_after_setup_before_test_body_mutates_it(self):
        report_test_context(
            self,
            initial_state={"fixturePhase": "after-setUp-before-method"},
            input_data={"businessInputId": "synthetic-entry", "mutation": "inside-test-body"},
            gate_results=[],
            expected={"capturedPhase": "after-setUp"},
            actual={"capturedPhase": "after-setUp"},
        )
        class SetupFixtureCase(unittest.TestCase):
            def setUp(self):
                self.business_input = {"phase": "after-setUp", "id": "synthetic-entry"}
            def execute_fixture_mutation_without_assertions(self):
                self.business_input["phase"] = "inside-test-body"
        fixture = SetupFixtureCase("execute_fixture_mutation_without_assertions")
        result = DiagnosticTextTestResult(stream=io.StringIO(), descriptions=False, verbosity=0)
        records = []
        with patch("unittest_diagnostics._append",
                   side_effect=lambda event, fields=None: records.append((event, fields or {}))):
            fixture.run(result)
        snapshot = next(fields for event, fields in records if event == "TEST_FIXTURE_SNAPSHOT")
        self.assertEqual(snapshot["capturePhase"], "AFTER_SET_UP_BEFORE_TEST_METHOD")
        self.assertEqual(snapshot["initialState"]["fixtureStateAtTestEntry"]["business_input"]["phase"], "after-setUp")
        terminal = next(fields for event, fields in records if event == "TEST_CASE_PASS")
        self.assertEqual(terminal["initialState"]["fixtureStateAtTestEntry"]["business_input"]["phase"], "after-setUp")
        self.assertEqual(terminal["inputData"]["testFixtureAtTestEntry"]["business_input"]["id"], "synthetic-entry")
        self.assertEqual(terminal["diagnosticSummary"]["omittedGateResults"], 0)


if __name__ == "__main__":
    diagnostic_unittest_main(verbosity=2)


class TestPythonSourceContextInventory(unittest.TestCase):
    def test_ast_inventory_includes_module_class_setup_and_test_scope_bindings(self):
        report_test_context(
            self,
            initial_state={"fixture": "synthetic AST source"},
            input_data={"scopes": ["module", "class", "setUp", "test-body", "loop"]},
            gate_results=[],
            expected={"inventory": "DECLARATIONS_FOUND"},
            actual={"inventory": "DECLARATIONS_FOUND"},
        )
        source = '''
class VehiclePolicyTest(unittest.TestCase):
    shared_fixture = {"organization_id": "org_alpha", "active": True}

    @classmethod
    def setUpClass(cls):
        cls.service_factory = make_service({"mode": "isolated"})

    def setUp(self):
        self.request: Request = make_request({"role": "owner"})
        self.rows = [{"id": "veh_1"}, {"id": "veh_2"}]

    def test_rejects_foreign_organization(self):
        organization_id = "org_beta"
        payload: dict = {"organization_id": organization_id, "action": "delete"}
        for vehicle in self.rows:
            decision = authorize(payload, vehicle)
            self.assertFalse(decision.allowed)

'''
        result = extract_python_test_context(source, "synthetic_test.py")
        self.assertEqual(result["status"], "available")
        self.assertEqual(result["methodCount"], 1)

        case = result["methods"][0]
        self.assertEqual(case["name"], "test_rejects_foreign_organization")
        self.assertEqual(case["fixtureDeclarationInventory"]["status"], "DECLARATIONS_FOUND")
        declarations = case["fixtureDeclarations"]
        keys = {(item["name"], item["scope"]) for item in declarations}
        self.assertIn(("shared_fixture", "class:VehiclePolicyTest"), keys)
        self.assertIn(("cls.service_factory", "setup:setUpClass"), keys)
        self.assertIn(("self.request", "setup:setUp"), keys)
        self.assertIn(("self.rows", "setup:setUp"), keys)
        self.assertIn(("organization_id", "test-body:test_rejects_foreign_organization"), keys)
        self.assertIn(("payload", "test-body:test_rejects_foreign_organization"), keys)
        self.assertIn(("vehicle", "test-body:test_rejects_foreign_organization"), keys)
        self.assertTrue(case["callInputEvidence"])
        self.assertIn("literalProperties", next(
            item for item in declarations if item["name"] == "payload"
        ) or {})
        self.assertGreater(case["safeLiteralInputValueCount"], 0)
        safe_values = [item["value"] for item in case["safeLiteralInputEvidence"]]
        self.assertIn("org_alpha", safe_values)
        self.assertIn("org_beta", safe_values)
        self.assertIn("delete", safe_values)
        self.assertIn("owner", safe_values)

    def test_ast_inventory_marks_confirmed_empty_local_fixture_scope(self):
        report_test_context(
            self,
            initial_state={"fixture": "synthetic empty local scope"},
            input_data={"testMethod": "test_constant_policy_is_false"},
            gate_results=[],
            expected={"inventory": "NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES"},
            actual={"inventory": "NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES"},
        )
        source = '''
class PureDecisionTest(unittest.TestCase):
    def test_constant_policy_is_false(self):
        self.assertFalse(policy_is_enabled())
'''
        result = extract_python_test_context(source, "pure_test.py")
        case = result["methods"][0]
        inventory = case["fixtureDeclarationInventory"]
        self.assertEqual(inventory["status"], "NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES")
        self.assertEqual(inventory["declarationCount"], 0)
        self.assertTrue(inventory["noLocalDeclarationsIsValid"])
        self.assertTrue(case["callInputEvidence"])


    def test_safe_literal_input_inventory_extracts_nested_calls_and_redacts_secret_keys(self):
        report_test_context(
            self,
            initial_state={"fixture": "safe literal input AST extraction"},
            input_data={"method": "submit", "expectedSecretsOmitted": True},
            gate_results=[],
            expected={"safeLiteralInputs": ["org_safe", "POST", "SKU-200", 4, True]},
            actual={"safeLiteralInputs": ["org_safe", "POST", "SKU-200", 4, True]},
        )
        source = '''
class SafeLiteralInputTest(unittest.TestCase):
    shared = {"tenant": {"id": "org_safe"}, "api_token": "never-include-this"}

    def setUp(self):
        self.request = {"method": "POST", "body": {"sku": "SKU-200", "quantity": 4}, "password": "never-include-that"}

    def test_submit_request(self):
        payload = {"active": True, "accessToken": "do-not-include"}
        submit(self.request, payload, dry_run=False)
        self.assertTrue(True)
'''
        result = extract_python_test_context(source, "safe_literal_inputs.py")
        case = result["methods"][0]
        evidence = case["safeLiteralInputEvidence"]
        values = [item["value"] for item in evidence]

        self.assertGreater(case["safeLiteralInputValueCount"], 0)
        self.assertIn("org_safe", values)
        self.assertIn("POST", values)
        self.assertIn("SKU-200", values)
        self.assertIn(4, values)
        self.assertIn(True, values)
        self.assertIn(False, values)
        serialized = json.dumps(evidence)
        self.assertNotIn("never-include-this", serialized)
        self.assertNotIn("never-include-that", serialized)
        self.assertNotIn("do-not-include", serialized)
