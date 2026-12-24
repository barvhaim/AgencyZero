"""Adapter registry. To add one, write `async def name(state) -> dict` returning
{"verdict": str, "scores": {str: float}}, register it here, and add its name to
ADAPTERS in the OpenCode plugin."""

from .decision import evaluate_decision

VERDICTS = {
    "Approve the proposed tool call": "approve",
    "Reject the proposed tool call": "reject",
}


async def decision(state: str) -> dict:
    ranked = await evaluate_decision(state)

    return {
        "verdict": VERDICTS[ranked[0]["option"]],
        "scores": {VERDICTS[r["option"]]: r["probability"] for r in ranked},
    }


ADAPTERS = {"decision": decision}
