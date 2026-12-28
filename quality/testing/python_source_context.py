"""AST-based, secret-safe source fixture inventory for unittest scenarios."""
from __future__ import annotations

import ast
import json
import re
import sys
from typing import Any

_SECRET_KEY = re.compile(
    r"(password|passwd|secret|token|authorization|cookie|credential|private.?key|api.?key|database.?url|connection.?string|dsn)",
    re.I,
)
_MAX_BINDINGS = 240
_MAX_CALLS = 80


def _callee_name(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        parent = _callee_name(node.value)
        return (parent + "." if parent else "") + node.attr
    if isinstance(node, ast.Call):
        return _callee_name(node.func)
    return type(node).__name__


def _target_names(node: ast.AST) -> list[str]:
    if isinstance(node, ast.Name):
        return [node.id]
    if isinstance(node, ast.Attribute):
        owner = _callee_name(node.value)
        # Keep instance fixture identities explicit (self.page, cls.client).
        return [(owner + "." if owner else "") + node.attr]
    if isinstance(node, ast.Starred):
        return _target_names(node.value)
    if isinstance(node, (ast.Tuple, ast.List)):
        result: list[str] = []
        for item in node.elts:
            result.extend(_target_names(item))
        return result
    return []


def _literal_value(node: ast.AST, key: str) -> tuple[bool, Any]:
    if _SECRET_KEY.search(key or ""):
        return True, "[REDACTED]"
    try:
        value = ast.literal_eval(node)
    except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
        return False, None
    if value is None or isinstance(value, (bool, int, float)):
        return True, value
    if isinstance(value, str):
        return True, value[:120] + ("…[truncated]" if len(value) > 120 else "")
    return False, None


def _safe_literal_values(node: ast.AST | None, key: str = "", path: str = "$input", depth: int = 0) -> list[dict[str, Any]]:
    """Extract only values proven literal by Python AST; never evaluate code."""
    if node is None or depth > 8 or _SECRET_KEY.search(key or ""):
        return []
    result: list[dict[str, Any]] = []
    if isinstance(node, ast.Dict):
        for key_node, value_node in zip(node.keys, node.values):
            if key_node is None:
                continue
            try:
                property_name = str(ast.literal_eval(key_node))
            except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
                continue
            if _SECRET_KEY.search(property_name):
                continue
            result.extend(_safe_literal_values(
                value_node, property_name, f"{path}.{property_name}", depth + 1
            ))
            if len(result) >= 80:
                return result[:80]
        return result
    if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
        for index, item in enumerate(node.elts):
            result.extend(_safe_literal_values(item, key, f"{path}[{index}]", depth + 1))
            if len(result) >= 80:
                return result[:80]
        return result
    if isinstance(node, ast.Call):
        for index, argument in enumerate(node.args[:12]):
            result.extend(_safe_literal_values(argument, key, f"{path}.argument[{index}]", depth + 1))
        for keyword in node.keywords[:12]:
            name = keyword.arg or "**"
            if not _SECRET_KEY.search(name):
                result.extend(_safe_literal_values(keyword.value, name, f"{path}.{name}", depth + 1))
        return result[:80]
    found, value = _literal_value(node, key)
    if found and value != "[REDACTED]":
        result.append({
            "path": path,
            "value": value,
            "kind": type(value).__name__,
            "line": getattr(node, "lineno", None),
        })
    return result

def _describe_value(node: ast.AST | None, key: str) -> dict[str, Any]:
    if node is None:
        return {"valueKind": "uninitialized"}
    if isinstance(node, ast.Call):
        return {"valueKind": "call-expression", "callee": _callee_name(node.func)}
    if isinstance(node, ast.Dict):
        property_names: list[str] = []
        literal_properties: list[dict[str, Any]] = []
        for key_node, value_node in zip(node.keys, node.values):
            if key_node is None:
                property_names.append("**")
                continue
            try:
                property_name = str(ast.literal_eval(key_node))
            except (ValueError, TypeError, SyntaxError):
                property_name = "[computed]"
            property_names.append(property_name)
            found, value = _literal_value(value_node, property_name)
            if found and len(literal_properties) < 24:
                literal_properties.append({"key": property_name, "value": value})
        return {
            "valueKind": "object-literal",
            "propertyNames": property_names[:60],
            "literalProperties": literal_properties,
        }
    if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
        return {
            "valueKind": "collection-literal",
            "collectionType": type(node).__name__.lower(),
            "elementCount": len(node.elts),
        }
    if isinstance(node, ast.Constant):
        found, value = _literal_value(node, key)
        return {
            "valueKind": "primitive-literal" if found else "literal",
            **({"literalValue": value} if found else {}),
        }
    if isinstance(node, ast.Name):
        return {"valueKind": "identifier-reference", "identifier": node.id}
    if isinstance(node, ast.Attribute):
        return {"valueKind": "attribute-reference", "attribute": _callee_name(node)}
    if isinstance(node, (ast.Lambda, ast.FunctionDef, ast.AsyncFunctionDef)):
        return {"valueKind": "function-expression"}
    if isinstance(node, ast.Subscript):
        return {"valueKind": "subscript-expression", "base": _callee_name(node.value)}
    if isinstance(node, ast.JoinedStr):
        return {"valueKind": "formatted-string-expression"}
    return {"valueKind": type(node).__name__}


class _BindingCollector(ast.NodeVisitor):
    """Collect assignment and loop targets, but do not cross nested scopes."""

    def __init__(self, scope: str):
        self.scope = scope
        self.items: list[dict[str, Any]] = []

    def _add(self, target: ast.AST, value: ast.AST | None, kind: str, line: int | None):
        for name in _target_names(target):
            description = _describe_value(value, name)
            safe_literals = _safe_literal_values(value, name, f"{self.scope}.{name}")
            self.items.append({
                "name": name,
                "line": line,
                "scope": self.scope,
                "declarationKind": kind,
                **description,
                "safeLiteralValues": safe_literals,
            })

    def visit_Assign(self, node: ast.Assign):
        for target in node.targets:
            self._add(target, node.value, "assignment", getattr(node, "lineno", None))
        self.generic_visit(node.value)

    def visit_AnnAssign(self, node: ast.AnnAssign):
        self._add(node.target, node.value, "annotated-assignment", getattr(node, "lineno", None))
        if node.value is not None:
            self.generic_visit(node.value)

    def visit_AugAssign(self, node: ast.AugAssign):
        self._add(node.target, node.value, "augmented-assignment", getattr(node, "lineno", None))
        self.generic_visit(node.value)

    def visit_NamedExpr(self, node: ast.NamedExpr):
        self._add(node.target, node.value, "named-expression", getattr(node, "lineno", None))
        self.generic_visit(node.value)

    def visit_For(self, node: ast.For):
        self._add(node.target, node.iter, "loop-binding", getattr(node, "lineno", None))
        self.generic_visit(node.iter)
        for child in node.body + node.orelse:
            self.visit(child)

    def visit_AsyncFor(self, node: ast.AsyncFor):
        self._add(node.target, node.iter, "async-loop-binding", getattr(node, "lineno", None))
        self.generic_visit(node.iter)
        for child in node.body + node.orelse:
            self.visit(child)

    def visit_With(self, node: ast.With):
        for item in node.items:
            if item.optional_vars is not None:
                self._add(item.optional_vars, item.context_expr, "with-binding", getattr(node, "lineno", None))
            self.visit(item.context_expr)
        for child in node.body:
            self.visit(child)

    def visit_AsyncWith(self, node: ast.AsyncWith):
        for item in node.items:
            if item.optional_vars is not None:
                self._add(item.optional_vars, item.context_expr, "async-with-binding", getattr(node, "lineno", None))
            self.visit(item.context_expr)
        for child in node.body:
            self.visit(child)

    def visit_ExceptHandler(self, node: ast.ExceptHandler):
        if node.name:
            self.items.append({
                "name": node.name,
                "line": getattr(node, "lineno", None),
                "scope": self.scope,
                "declarationKind": "exception-binding",
                "valueKind": "exception-type",
            })
        for child in node.body:
            self.visit(child)

    def visit_FunctionDef(self, node: ast.FunctionDef):
        self.items.append({
            "name": node.name,
            "line": getattr(node, "lineno", None),
            "scope": self.scope,
            "declarationKind": "function-declaration",
            "valueKind": "function",
        })

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef):
        self.items.append({
            "name": node.name,
            "line": getattr(node, "lineno", None),
            "scope": self.scope,
            "declarationKind": "function-declaration",
            "valueKind": "async-function",
        })

    def visit_ClassDef(self, node: ast.ClassDef):
        self.items.append({
            "name": node.name,
            "line": getattr(node, "lineno", None),
            "scope": self.scope,
            "declarationKind": "class-declaration",
            "valueKind": "class",
        })

    def visit_Lambda(self, node: ast.Lambda):
        # Lambda locals belong to another lexical scope.
        return

    def collect(self, body: list[ast.stmt]) -> list[dict[str, Any]]:
        for statement in body:
            self.visit(statement)
            if len(self.items) >= _MAX_BINDINGS:
                break
        return self.items[:_MAX_BINDINGS]


def _argument_names(args: ast.arguments) -> list[str]:
    names = [arg.arg for arg in args.posonlyargs + args.args + args.kwonlyargs]
    if args.vararg:
        names.append("*" + args.vararg.arg)
    if args.kwarg:
        names.append("**" + args.kwarg.arg)
    return [name for name in names if name not in {"self", "cls"}]


def _call_evidence(method: ast.FunctionDef | ast.AsyncFunctionDef) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for node in ast.walk(method):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)) and node is not method:
            continue
        if not isinstance(node, ast.Call):
            continue
        arguments = []
        for index, argument in enumerate(node.args[:12]):
            arguments.append({
                "index": index,
                **_describe_value(argument, ""),
                "safeLiteralValues": _safe_literal_values(argument, "", f"argument[{index}]"),
            })
        for keyword in node.keywords[:12]:
            arguments.append({
                "keyword": keyword.arg or "**",
                **_describe_value(keyword.value, keyword.arg or ""),
                "safeLiteralValues": _safe_literal_values(
                    keyword.value, keyword.arg or "", f"keyword:{keyword.arg or '**'}"
                ),
            })
        result.append({
            "callee": _callee_name(node.func),
            "line": getattr(node, "lineno", None),
            "argumentCount": len(node.args) + len(node.keywords),
            "arguments": arguments,
        })
        if len(result) >= _MAX_CALLS:
            break
    return result


def _collect_class_declarations(class_node: ast.ClassDef) -> list[dict[str, Any]]:
    collector = _BindingCollector("class:" + class_node.name)
    body = [
        node for node in class_node.body
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
    ]
    return collector.collect(body)


def _collect_module_declarations(tree: ast.Module) -> list[dict[str, Any]]:
    collector = _BindingCollector("module-scope")
    body = [
        node for node in tree.body
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
    ]
    return collector.collect(body)


def extract_python_test_context(source: str, test_file: str | None = None) -> dict[str, Any]:
    """Return a source-derived fixture inventory per unittest-style test method."""
    try:
        tree = ast.parse(source, filename=test_file or "<test-source>")
    except (SyntaxError, ValueError, TypeError) as error:
        return {
            "status": "parse-error",
            "reason": f"{type(error).__name__}: {str(error)[:400]}",
            "testFile": test_file,
            "methods": [],
        }

    module_declarations = _collect_module_declarations(tree)
    classes = [node for node in ast.walk(tree) if isinstance(node, ast.ClassDef)]
    methods: list[dict[str, Any]] = []

    def add_method(method: ast.FunctionDef | ast.AsyncFunctionDef, class_node: ast.ClassDef | None):
        method_name = method.name
        if not method_name.startswith("test_"):
            return
        class_name = class_node.name if class_node else None
        class_declarations = _collect_class_declarations(class_node) if class_node else []
        setup_declarations: list[dict[str, Any]] = []
        setup_names = {"setUp", "asyncSetUp", "setUpClass", "asyncSetUpClass"}
        if class_node:
            for setup in class_node.body:
                if isinstance(setup, (ast.FunctionDef, ast.AsyncFunctionDef)) and setup.name in setup_names:
                    collector = _BindingCollector("setup:" + setup.name)
                    setup_declarations.extend(collector.collect(setup.body))
        method_collector = _BindingCollector("test-body:" + method_name)
        method_declarations = method_collector.collect(method.body)
        parameter_bindings = [{
            "name": name,
            "line": getattr(method.args.args[0], "lineno", method.lineno) if method.args.args else method.lineno,
            "scope": "test-parameters:" + method_name,
            "declarationKind": "test-parameter",
            "valueKind": "parameter",
        } for name in _argument_names(method.args)]
        declarations = (
            module_declarations + class_declarations + setup_declarations
            + parameter_bindings + method_declarations
        )[:_MAX_BINDINGS]
        literal_count = sum(
            len(item.get("literalProperties", []))
            + (1 if "literalValue" in item else 0)
            for item in declarations
        )
        binding_literal_evidence = [
            {**literal, "source": f"binding:{item.get('scope')}:{item.get('name')}"}
            for item in declarations
            for literal in item.get("safeLiteralValues", [])
        ]
        call_evidence = _call_evidence(method)
        def is_assertion_call(call: dict[str, Any]) -> bool:
            callee = str(call.get("callee") or "")
            short_name = callee.rsplit(".", 1)[-1]
            return (
                short_name.startswith("assert")
                or short_name in {
                    "raises", "fail", "skip", "skipIf", "skipUnless",
                    "expectedFailure", "subTest", "warning"
                }
            )

        call_literal_evidence = [
            {**literal, "source": f"call:{call.get('callee')}", "line": call.get("line")}
            for call in call_evidence
            if not is_assertion_call(call)
            for argument in call.get("arguments", [])
            for literal in argument.get("safeLiteralValues", [])
        ]
        safe_literal_evidence = (binding_literal_evidence + call_literal_evidence)[:240]
        safe_literal_input_count = len(safe_literal_evidence)
        inventory_status = "DECLARATIONS_FOUND" if declarations else "NO_LOCAL_DECLARATIONS_IN_RESOLVED_SCOPES"
        methods.append({
            "name": method_name,
            "className": class_name,
            "line": getattr(method, "lineno", None),
            "endLine": getattr(method, "end_lineno", None),
            "sourceFile": test_file,
            "sourceMapping": {
                "matched": True,
                "matchMethod": "PYTHON_AST_METHOD_IDENTITY",
                "registrationLine": getattr(method, "lineno", None),
                "scenarioTitle": method_name,
            },
            "fixtureDeclarations": declarations,
            "setupHookFixtureDeclarations": setup_declarations,
            "fixtureDeclarationInventory": {
                "status": inventory_status,
                "scopesInspected": [
                    "module-scope",
                    *(["class:" + class_name] if class_name else []),
                    "setUp", "asyncSetUp", "setUpClass", "asyncSetUpClass",
                    "test-parameters", "test-body",
                ],
                "declarationCount": len(declarations),
                "declarations": declarations,
                "noLocalDeclarationsIsValid": not declarations,
            },
            "fixtureStateCapture": {
                "status": inventory_status,
                "runtimeValuesCaptured": False,
                "fixtureDeclarationCount": len(declarations),
                "literalFixtureValueCount": literal_count,
                "reason": "Static Python AST declarations only. Live TestCase attributes are captured separately by DiagnosticTextTestResult.",
            },
            "callInputEvidence": call_evidence,
            "safeLiteralInputEvidence": safe_literal_evidence,
            "safeLiteralInputValueCount": safe_literal_input_count,
            "callbackParameters": _argument_names(method.args),
        })

    for class_node in classes:
        for node in class_node.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                add_method(node, class_node)
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            add_method(node, None)

    return {
        "status": "available",
        "testFile": test_file,
        "moduleFixtureDeclarations": module_declarations,
        "methods": methods,
        "methodCount": len(methods),
    }


if __name__ == "__main__":
    payload = sys.stdin.read()
    try:
        result = extract_python_test_context(payload)
        json.dump(result, sys.stdout, ensure_ascii=False, separators=(",", ":"))
        sys.stdout.write("\n")
    except Exception as error:  # CLI errors are evidence, never silently treated as coverage.
        json.dump({
            "status": "error",
            "reason": f"{type(error).__name__}: {str(error)[:400]}",
            "methods": [],
        }, sys.stdout, ensure_ascii=False)
        sys.stdout.write("\n")
        raise SystemExit(1)
