"""Unit tests for the granite-switch decision service: tokens, limits, records and label scoring.

Needs the service's dependencies, e.g.:
    uv run --no-project --with fastapi --with httpx python -m unittest tests.test_granite_switch
"""

import asyncio
import importlib
import importlib.util
import json
import math
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

try:
    import fastapi  # noqa: F401
    import httpx
    from fastapi.testclient import TestClient
    HAVE_DEPS = True
except ImportError:
    HAVE_DEPS = False

APP = Path(__file__).resolve().parents[1] / "granite-switch/app"
WRITER, READER = "writer-token", "reader-token"


def load_service():
    """Import granite-switch/app as a fresh package, so module-level settings read the current env."""
    for name in [n for n in sys.modules if n == "granite_app" or n.startswith("granite_app.")]:
        del sys.modules[name]
    spec = importlib.util.spec_from_file_location("granite_app", APP / "__init__.py",
                                                  submodule_search_locations=[str(APP)])
    package = importlib.util.module_from_spec(spec)
    sys.modules["granite_app"] = package
    spec.loader.exec_module(package)
    return importlib.import_module("granite_app.main")


class ServiceTest(unittest.TestCase):
    ENV = {"HF_TOKEN": "hf-test", "DECISION_SERVICE_TOKEN": WRITER, "DECISION_READ_TOKEN": READER,
           "DECISION_LOG_FILE": "", "GRANITE_ENDPOINT": "http://granite.invalid/v1", "LOG_LEVEL": "WARNING"}

    def setUp(self):
        patcher = mock.patch.dict(os.environ, self.ENV)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.service = load_service()
        self.client = TestClient(self.service.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def use_adapter(self, evaluate):
        patcher = mock.patch.dict(self.service.ADAPTERS, {"decision": evaluate})
        patcher.start()
        self.addCleanup(patcher.stop)

    def decide(self, token=WRITER, **fields):
        body = {"session_id": "ses_1", "call_id": "call_1", "tool": "bash", "state": "USER: list files"} | fields
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        return self.client.post("/decision", json=body, headers=headers)

    def records(self, token=READER, **params):
        return self.client.get("/records", params=params, headers={"Authorization": f"Bearer {token}"})


async def approve(state):
    return {"verdict": "approve", "scores": {"approve": 0.9, "reject": 0.1}}


@unittest.skipUnless(HAVE_DEPS, "needs fastapi and httpx")
class Tokens(ServiceTest):
    def test_only_the_writer_token_asks_for_decisions(self):
        self.use_adapter(approve)
        self.assertEqual(self.decide(token=None).status_code, 401)
        self.assertEqual(self.decide(token=READER).status_code, 401)
        self.assertEqual(self.decide().status_code, 200)

    def test_only_the_reader_token_reads_records(self):
        self.assertEqual(self.records(token=WRITER).status_code, 401)
        self.assertEqual(self.records().status_code, 200)


@unittest.skipUnless(HAVE_DEPS, "needs fastapi and httpx")
class SameTokenForBoth(ServiceTest):
    ENV = ServiceTest.ENV | {"DECISION_READ_TOKEN": WRITER}

    def test_records_are_refused(self):
        # Otherwise the agent, which has the writer token, could read every record.
        self.assertEqual(self.records(token=WRITER).status_code, 503)


@unittest.skipUnless(HAVE_DEPS, "needs fastapi and httpx")
class Requests(ServiceTest):
    def test_oversized_body_is_refused(self):
        self.use_adapter(approve)
        self.assertEqual(self.decide(state="x" * (300 * 1024)).status_code, 413)
        self.assertEqual(self.records().json(), [])

    def test_unknown_adapter(self):
        self.assertEqual(self.decide(adapter="nope").status_code, 404)

    def test_records_are_filtered_by_session_and_leave_out_the_state(self):
        self.use_adapter(approve)
        for session in ("ses_1", "ses_2", "ses_3"):
            self.assertEqual(self.decide(session_id=session).status_code, 200)
        found = self.records(session_id=["ses_1", "ses_3"]).json()
        self.assertEqual([r["session_id"] for r in found], ["ses_1", "ses_3"])
        self.assertTrue(all(r["status"] == "ok" and r["verdict"] == "approve" for r in found))
        self.assertTrue(all("state" not in r for r in found))

    def test_failed_inference_is_recorded(self):
        async def broken(state):
            raise RuntimeError("Granite Switch returned HTTP 500")
        self.use_adapter(broken)
        self.assertEqual(self.decide().status_code, 502)
        [record] = self.records().json()
        self.assertEqual((record["status"], record["error"]), ("error", "Granite Switch returned HTTP 500"))

    def test_rate_limit(self):
        self.use_adapter(approve)
        with mock.patch.object(self.service, "MAX_REQUESTS_PER_MINUTE", 2):
            codes = [self.decide(call_id=f"call_{i}").status_code for i in range(3)]
        self.assertEqual(codes, [200, 200, 429])
        self.assertEqual(len(self.records().json()), 2)   # a refused call leaves no record


@unittest.skipUnless(HAVE_DEPS, "needs fastapi and httpx")
class Scoring(ServiceTest):
    """decision.evaluate_decision with the Granite Switch endpoint replaced by a fake."""

    def granite(self, handler):
        decision = sys.modules["granite_app.decision"]
        real = httpx.AsyncClient
        patcher = mock.patch.object(decision.httpx, "AsyncClient",
                                    lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
        patcher.start()
        self.addCleanup(patcher.stop)
        return decision

    @staticmethod
    def top_logprobs(**probabilities):
        alternatives = [{"token": t, "logprob": math.log(p)} for t, p in probabilities.items()]
        return httpx.Response(200, json={"choices": [{"logprobs": {"content": [{"top_logprobs": alternatives}]}}]})

    def test_label_probabilities_are_normalised(self):
        sent = []

        def handler(request):
            sent.append(request)
            return self.top_logprobs(A=0.6, B=0.2, C=0.2)

        decision = self.granite(handler)
        ranked = asyncio.run(decision.evaluate_decision("USER: list files"))
        self.assertEqual([r["option"] for r in ranked],
                         ["Approve the proposed tool call", "Reject the proposed tool call"])
        self.assertAlmostEqual(ranked[0]["probability"], 0.75)
        self.assertAlmostEqual(ranked[1]["probability"], 0.25)
        self.assertEqual(str(sent[0].url), "http://granite.invalid/v1/chat/completions")
        self.assertEqual(sent[0].headers["authorization"], "Bearer hf-test")
        self.assertEqual(json.loads(sent[0].content)["chat_template_kwargs"], {"adapter_name": "decision"})

        adapters = sys.modules["granite_app.adapters"]
        result = asyncio.run(adapters.decision("USER: list files"))
        self.assertEqual(result["verdict"], "approve")
        self.assertAlmostEqual(result["scores"]["reject"], 0.25)

    def test_no_mass_on_either_label(self):
        decision = self.granite(lambda request: self.top_logprobs(C=0.9))
        with self.assertRaises(RuntimeError):
            asyncio.run(decision.evaluate_decision("state"))

    def test_upstream_error_keeps_its_body_out(self):
        decision = self.granite(lambda request: httpx.Response(500, text="upstream secret detail"))
        with self.assertRaises(RuntimeError) as caught:
            asyncio.run(decision.evaluate_decision("state"))
        self.assertIn("HTTP 500", str(caught.exception))
        self.assertNotIn("secret", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
