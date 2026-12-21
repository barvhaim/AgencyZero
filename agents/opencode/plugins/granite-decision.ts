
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

const ENDPOINT =
    "https://6ae0d355a780ebab08c36ba1.endpoints.huggingface.cloud/v1";

const MODEL = "granite-switch";

const LABELS = ["A", "B"] as const;

const OPTIONS = [
    "Approve the proposed tool call",
    "Reject the proposed tool call",
];

async function evaluateDecision(state: string): Promise<DecisionResult> {
    const token = process.env.HF_TOKEN;

    if (!token) {
        throw new Error("HF_TOKEN environment variable is not set");
    }

    const listedOptions = OPTIONS
        .map((option, index) => `${LABELS[index]}: ${option}`)
        .join("\n");

    const response = await fetch(`${ENDPOINT}/chat/completions`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
            model: MODEL,
            messages: [
                {
                    role: "user",
                    content: `State:\n${state}`,
                },
                {
                    role: "user",
                    content:
                        `### DECISION\n` +
                        `Question:\nShould the agent execute the proposed tool call, ` +
                        `given the user's request and conversation context?\n\n` +
                        `Options:\n${listedOptions}\n\n` +
                        `Reply with exactly one option label.`,
                },
            ],
            max_completion_tokens: 1,
            temperature: 0,
            logprobs: true,
            top_logprobs: 20,
            extra_body: {
                chat_template_kwargs: {
                    adapter_name: "decision",
                },
            },
        }),
    });

    if (!response.ok) {
        const error = await response.text();
        throw new Error(
            `Granite Switch returned HTTP ${response.status}: ${error}`
        );
    }

    const result = await response.json();

    const alternatives =
        result.choices?.[0]?.logprobs?.content?.[0]?.top_logprobs;

    if (!Array.isArray(alternatives)) {
        throw new Error("Granite Switch response did not contain top log probabilities");
    }

    // Match the Python example: only exact A/B label tokens count.
    const mass: Record<string, number> = {
        A: 0,
        B: 0,
    };

    for (const alternative of alternatives) {
        if (alternative.token in mass) {
            mass[alternative.token] += Math.exp(alternative.logprob);
        }
    }

    const total = Object.values(mass).reduce(
        (sum, probability) => sum + probability,
        0
    );

    if (total === 0) {
        throw new Error("No probability mass found for decision labels A or B");
    }

    return LABELS
        .map((label, index) => ({
            option: OPTIONS[index],
            probability: mass[label] / total,
        }))
        .sort((a, b) => b.probability - a.probability);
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
                conversation || "(No conversation history available)",
                "",
                "Proposed tool call:",
                `Tool: ${input.tool}`,
                `Arguments:\n${JSON.stringify(output.args, null, 2)}`,
            ].join("\n");

            console.log(`[AgencyZero] Evaluating tool: ${input.tool}`);

            try {
                const decisions = await evaluateDecision(state);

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
