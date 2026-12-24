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
    adapter: string;
    verdict: string;
    scores: Record<string, number>;
};

// Names registered in granite-switch/app/adapters.py. Each one runs per tool call.
const ADAPTERS = ["decision"];

const MAX_SESSION_CONTEXTS = 50;
const sessionContexts = new Map<string, SessionContext>();

function getSessionContext(sessionID: string): SessionContext {
    let context = sessionContexts.get(sessionID);

    if (context) {
        // Move recently used sessions to the newest position.
        sessionContexts.delete(sessionID);
        sessionContexts.set(sessionID, context);
        return context;
    }

    context = { messages: new Map() };
    sessionContexts.set(sessionID, context);

    // Evict the least recently used session.
    if (sessionContexts.size > MAX_SESSION_CONTEXTS) {
        const oldestSessionID = sessionContexts.keys().next().value;

        if (oldestSessionID) {
            sessionContexts.delete(oldestSessionID);
        }
    }

    return context;
}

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
    args: string;
    adapter: string;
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

				const context = getSessionContext(sessionID);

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

				if (context) {
					// Refresh its position in the LRU map.
					getSessionContext(sessionID);
				}
                const message = context?.messages.get(part.messageID);

                if (!message) return;

                message.parts.set(part.id, part.text);
            }
        },

        "tool.execute.before": async (input, output) => {
			const context = sessionContexts.get(input.sessionID);

			if (context) {
				getSessionContext(input.sessionID);
			}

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

            const args = clip(JSON.stringify(output.args, null, 2) ?? "", MAX_ARGS_CHARS);
            const state = [
                "Conversation history:",
                // Keeps the user's first request as well as the latest turns.
                clip(conversation, MAX_HISTORY_CHARS) || "(No conversation history available)",
                "",
                "Proposed tool call:",
                `Tool: ${input.tool}`,
                `Arguments:\n${args}`,
            ].join("\n");

            const shown = clip(JSON.stringify(output.args) ?? "", 2000);
            console.log(`[AgencyZero] Evaluating tool: ${input.tool} args: ${shown}`);

            // OpenCode waits for this hook, so the tool starts only after every
            // adapter has answered or failed.
            await Promise.all(ADAPTERS.map(async (adapter) => {
                try {
                    const result = await evaluateDecision({
                        session_id: input.sessionID,
                        call_id: input.callID,
                        tool: input.tool,
                        state,
                        args,
                        adapter,
                    });
                    console.log(
                        `[AgencyZero] ${adapter} for ${input.tool} (${input.callID}): ` +
                        `${result.verdict} ${JSON.stringify(result.scores)}`
                    );
                } catch (error) {
                    console.error(`[AgencyZero] ${adapter} failed for ${input.tool}:`, error);
                }
            }));

            // Observation-only: do not modify output or prevent execution.
        },
    };
};
