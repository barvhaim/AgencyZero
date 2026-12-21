"""bob-proxy with only an OpenRouter key: Bob's routes answer 503, OpenRouter's still work."""

import importlib.util
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

try:
    import flask  # noqa: F401
    import requests  # noqa: F401
    HAVE_DEPS = True
except ImportError:
    HAVE_DEPS = False

PROXY = Path(__file__).resolve().parents[1] / "llm/bob-provider/proxy-apikey.py"
KEYS = ("BOB_API_KEY", "BOB_HMAC_SECRET", "BOB_INSTANCE_ID", "BOB_TEAM_ID", "OPENROUTER_API_KEY")


def load_proxy(**env):
    """Import the proxy with exactly these keys set. Empty values also keep a local .env out."""
    values = {k: "" for k in KEYS} | env
    with mock.patch.dict(os.environ, values):
        spec = importlib.util.spec_from_file_location("bob_proxy", PROXY)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


class FakeUpstream:
    status_code = 200
    headers = {"Content-Type": "application/json"}

    def iter_content(self, chunk_size=None):
        yield b'{"data": []}'

    def close(self):
        pass


@unittest.skipUnless(HAVE_DEPS, "needs flask and requests")
class OpenRouterOnly(unittest.TestCase):
    def setUp(self):
        self.proxy = load_proxy(OPENROUTER_API_KEY="or-test")
        self.client = self.proxy.app.test_client()

    def test_bob_routes_answer_503(self):
        r = self.client.post("/v1/chat/completions", json={"model": "premium", "messages": []})
        self.assertEqual(r.status_code, 503)
        self.assertIn("BOB_API_KEY", r.get_json()["error"]["message"])
        self.assertEqual(self.client.get("/v1/models").status_code, 503)

    def test_anthropic_routes_answer_in_anthropic_form(self):
        r = self.client.post("/anthropic/v1/messages", json={"model": "premium", "messages": []})
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.get_json()["type"], "error")

    def test_openrouter_is_forwarded_with_the_real_key(self):
        with mock.patch.object(self.proxy, "_send", return_value=(FakeUpstream(), None)) as send:
            r = self.client.get("/openrouter/v1/models", headers={"Authorization": "Bearer bob-proxy"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(send.call_args.args[2], "https://openrouter.ai/api/v1/models")
        self.assertEqual(send.call_args.kwargs["headers"]["Authorization"], "Bearer or-test")


@unittest.skipUnless(HAVE_DEPS, "needs flask and requests")
class WithBobKeys(unittest.TestCase):
    def test_bob_routes_are_served(self):
        proxy = load_proxy(BOB_API_KEY="k", BOB_HMAC_SECRET="s")
        self.assertEqual(proxy.app.test_client().get("/v1/models").status_code, 200)


@unittest.skipUnless(HAVE_DEPS, "needs flask and requests")
class Startup(unittest.TestCase):
    def start(self, **env):
        values = {k: "" for k in KEYS} | env
        return subprocess.run([sys.executable, str(PROXY)], env=os.environ | values,
                              capture_output=True, text=True, timeout=30)

    def test_refuses_to_start_without_any_backend(self):
        result = self.start()
        self.assertEqual(result.returncode, 1)
        self.assertIn("No model backend configured", result.stdout)

    def test_refuses_half_a_bob_configuration(self):
        result = self.start(BOB_API_KEY="k", OPENROUTER_API_KEY="or-test")
        self.assertEqual(result.returncode, 1)
        self.assertIn("both BOB_API_KEY and BOB_HMAC_SECRET", result.stdout)


if __name__ == "__main__":
    unittest.main()
