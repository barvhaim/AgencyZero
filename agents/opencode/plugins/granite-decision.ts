type MessageRole = "user" | "assistant";

type Message = {
    id: string;
    role: MessageRole;
    parts: Map<string, string>;
};

type SessionContext = {
    messages: Map<string, Message>;
};

type DecisionResult = {
    option: string;
    probability: number;
}[];

const sessionContexts = new Map<string, SessionContext>();

// The granite-switch service holds HF_TOKEN and builds the model prompt. This
// container only gets a token that lets it ask that service for a decision.
const SERVICE_URL = process.env.DECISION_SERVICE_URL ?? "http://granite-switch:8000";
const SERVICE_TOKEN = process.env.DECISION_SERVICE_TOKEN;
// Keep the token out of the environment of commands the agent runs. This is not
// a boundary: the agent runs as the same user as OpenCode.
delete process.env.DECISION_SERVICE_TOKEN;

// Longer than the service's own queue (10s) and upstream (45s) timeouts.
const TIMEOUT_MS = 70_000;
// The service rejects a state over 64000 characters.
const MAX_HISTORY_CHARS = 48_000;
const MAX_ARGS_CHARS = 14_000;

async function evaluateDecision(request: {
    session_id: string;
    call_id: string;
    tool: string;
    state: string;
}): Promise<DecisionResult> {
    if (!SERVICE_TOKEN) {
        throw new Error("DECISION_SERVICE_TOKEN environment variable is not set");
    }

    const response = await fetch(`${SERVICE_URL}/decision`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${SERVICE_TOKEN}`,
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
        const error = await response.text();
        throw new Error(
            `Decision service returned HTTP ${response.status}: ${error}`
        );
    }

    return await response.json();
}

// Cut the middle of long arguments so both ends stay visible to the model.
function clip(text: string, limit: number): string {
    if (text.length <= limit) return text;

    const half = Math.floor(limit / 2);
    return `${text.slice(0, half)}\n[... truncated ...]\n${text.slice(-half)}`;
}

export const GraniteDecision = async () => {
    console.log("[AgencyZero] Granite Decision plugin loaded");

    return {
        event: async ({ event }) => {
            const properties = event.properties;

            if (event.type === "message.updated") {
                const sessionID = properties.sessionID;
                const info = properties.info;

                if (
                    !sessionID ||
                    !info?.id ||
                    (info.role !== "user" && info.role !== "assistant")
                ) {
                    return;
                }

                let context = sessionContexts.get(sessionID);

                if (!context) {
                    context = { messages: new Map() };
                    sessionContexts.set(sessionID, context);
                }

                let message = context.messages.get(info.id);

                if (!message) {
                    message = {
                        id: info.id,
                        role: info.role,
                        parts: new Map(),
                    };

                    context.messages.set(info.id, message);
                } else {
                    message.role = info.role;
                }
            }

            if (event.type === "message.part.updated") {
                const sessionID = properties.sessionID;
                const part = properties.part;

                if (
                    !sessionID ||
                    !part?.messageID ||
                    !part?.id ||
                    part.type !== "text" ||
                    typeof part.text !== "string"
                ) {
                    return;
                }

                const context = sessionContexts.get(sessionID);
                const message = context?.messages.get(part.messageID);

                if (!message) return;

                message.parts.set(part.id, part.text);
            }
        },

        "tool.execute.before": async (input, output) => {
            const context = sessionContexts.get(input.sessionID);

            const history = context
                ? Array.from(context.messages.values())
                    .map(message => ({
                        role: message.role,
                        content: Array.from(message.parts.values()).join("\n"),
                    }))
                    .filter(message => message.content.trim().length > 0)
                : [];

            const conversation = history
                .map(message => `${message.role.toUpperCase()}: ${message.content}`)
                .join("\n\n");

            const state = [
                "Conversation history:",
                // Keeps the user's first request as well as the latest turns.
                clip(conversation, MAX_HISTORY_CHARS) || "(No conversation history available)",
                "",
                "Proposed tool call:",
                `Tool: ${input.tool}`,
                `Arguments:\n${clip(JSON.stringify(output.args, null, 2) ?? "", MAX_ARGS_CHARS)}`,
            ].join("\n");

            console.log(`[AgencyZero] Evaluating tool: ${input.tool}`);

            try {
                const decisions = await evaluateDecision({
                    session_id: input.sessionID,
                    call_id: input.callID,
                    tool: input.tool,
                    state,
                });

                console.log(
                    "[AgencyZero] Granite Decision:",
                    JSON.stringify(
                        decisions.map(decision => ({
                            option: decision.option,
                            probability: Number(decision.probability.toFixed(4)),
                        }))
                    )
                );

                if (decisions.length > 0) {
                    console.log(
                        `[AgencyZero] Selected: ${decisions[0].option}`
                    );
                }
            } catch (error) {
                console.error(
                    "[AgencyZero] Granite Decision failed:",
                    error
                );
            }

            // Observation-only: do not modify output or prevent execution.
        },
    };
};
