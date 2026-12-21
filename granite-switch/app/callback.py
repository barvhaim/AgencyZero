import logging
import os

import httpx


logger = logging.getLogger("granite-switch.callback")

CONTROLLER_URL = os.getenv("CONTROLLER_URL", "").rstrip("/")
CONTROLLER_CALLBACK_TOKEN = os.getenv(
    "CONTROLLER_CALLBACK_TOKEN",
    "",
)


async def publish_decision(
    *,
    session_id: str,
    call_id: str,
    tool: str,
    decisions: list[dict],
) -> None:
    if not CONTROLLER_URL or not CONTROLLER_CALLBACK_TOKEN:
        return

    if not decisions:
        return

    probabilities = {
        "approve": 0.0,
        "reject": 0.0,
    }

    for decision in decisions:
        option = decision["option"]
        probability = decision["probability"]

        if option == "Approve the proposed tool call":
            probabilities["approve"] = probability
        elif option == "Reject the proposed tool call":
            probabilities["reject"] = probability

    payload = {
        "session_id": session_id,
        "call_id": call_id,
        "tool": tool,
        "decision": decisions[0]["option"],
        "probabilities": probabilities,
    }

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(5.0)
        ) as client:
            response = await client.post(
                f"{CONTROLLER_URL}/internal/decision-results",
                headers={
                    "Authorization": (
                        f"Bearer {CONTROLLER_CALLBACK_TOKEN}"
                    ),
                    "Content-Type": "application/json",
                },
                json=payload,
            )

        response.raise_for_status()

    except Exception:
        # Callback failure must never change the inference result.
        logger.warning(
            "Could not publish decision result for session %s, call %s",
            session_id,
            call_id,
        )