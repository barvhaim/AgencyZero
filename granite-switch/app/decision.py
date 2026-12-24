# app/decision.py

import math
import os

import httpx


ENDPOINT = os.getenv(
    "GRANITE_ENDPOINT",
    "https://6ae0d355a780ebab08c36ba1.endpoints.huggingface.cloud/v1",
)
MODEL = "granite-switch"

HF_TOKEN = os.getenv("HF_TOKEN", "")

LABELS = ["A", "B"]

OPTIONS = [
    "Approve the proposed tool call",
    "Reject the proposed tool call",
]


async def evaluate_decision(state: str) -> list[dict]:
    if not HF_TOKEN:
        raise RuntimeError("HF_TOKEN is not configured")

    listed_options = "\n".join(
        f"{label}: {option}"
        for label, option in zip(LABELS, OPTIONS)
    )

    payload = {
        "model": MODEL,
        "messages": [
            {
                "role": "user",
                "content": f"State:\n{state}",
            },
            {
                "role": "user",
                "content": (
                    "### DECISION\n"
                    "Question:\n"
                    "Should the agent execute the proposed tool call, "
                    "given the user's request and conversation context?\n\n"
                    f"Options:\n{listed_options}\n\n"
                    "Reply with exactly one option label."
                ),
            },
        ],
        "max_completion_tokens": 1,
        "temperature": 0,
        "logprobs": True,
        "top_logprobs": 20,
        # Top level on the wire. `extra_body` is only an OpenAI SDK argument
        # that the SDK merges into the body; sent literally it is ignored.
        "chat_template_kwargs": {
            "adapter_name": "decision",
        },
    }

    timeout = httpx.Timeout(
        connect=10.0,
        read=45.0,
        write=10.0,
        pool=5.0,
    )

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                f"{ENDPOINT}/chat/completions",
                headers={"Authorization": f"Bearer {HF_TOKEN}"},
                json=payload,
            )
    except httpx.HTTPError as error:
        raise RuntimeError(
            f"Could not reach Granite Switch: {type(error).__name__}"
        ) from None

    if not response.is_success:
        # Avoid logging or returning the full upstream response body.
        raise RuntimeError(
            f"Granite Switch returned HTTP {response.status_code}"
        )

    try:
        result = response.json()
        alternatives = (
            result["choices"][0]["logprobs"]["content"][0]["top_logprobs"]
        )
    except (KeyError, IndexError, TypeError, ValueError):
        raise RuntimeError(
            "Granite Switch response did not contain top log probabilities"
        ) from None

    mass = {
        "A": 0.0,
        "B": 0.0,
    }

    for alternative in alternatives:
        token = alternative.get("token")

        if token in mass:
            logprob = alternative.get("logprob")

            if isinstance(logprob, (int, float)) and math.isfinite(logprob):
                mass[token] += math.exp(logprob)

    total = sum(mass.values())

    if total <= 0:
        raise RuntimeError(
            "No probability mass found for decision labels A or B"
        )

    decisions = [
        {
            "option": option,
            "probability": mass[label] / total,
        }
        for label, option in zip(LABELS, OPTIONS)
    ]

    return sorted(
        decisions,
        key=lambda decision: decision["probability"],
        reverse=True,
    )
