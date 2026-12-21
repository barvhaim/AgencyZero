
export const GraniteDecision = async () => {
    console.log("[AgencyZero] Granite Decision plugin loaded");

    return {
        "tool.execute.before": async (input, output) => {
            console.log(
                `[AgencyZero] Pre-tool hook: ${input.tool}`
            );
        },
    };
};
