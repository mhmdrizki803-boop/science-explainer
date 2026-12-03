/**
 * pollinations-client.js — Pollinations text chat (BYOP).
 *
 * The model returns a small JSON structure of rival explanations and the
 * observations that separate them; the page owns the interaction. The visitor
 * approves a scoped key with the official <polli-connect> widget, so every
 * call bills their own Pollen and no secret key is ever pasted into the page.
 *
 * Reference: https://github.com/pollinations/pollinations/blob/main/BRING_YOUR_OWN_POLLEN.md
 */
(function (root) {
    const API_URL = "https://gen.pollinations.ai/v1/chat/completions";
    const DEFAULT_MODEL = "deepseek/deepseek-v4-flash";

    async function chatCompletion(messages, opts) {
        const { apiKey, model = DEFAULT_MODEL, maxTokens = 3000, temperature, reasoningEffort } = opts || {};
        if (!apiKey) {
            throw new Error("Missing Pollinations key — approve one with the Connect button first.");
        }
        const body = {
            model,
            messages: messages.map((m) => ({
                role: m.role,
                content: String(m.content).slice(0, 12000),
            })),
            max_tokens: maxTokens,
        };
        if (typeof temperature === "number") body.temperature = temperature;
        // Reasoning models spend the output budget thinking before they write;
        // lowering effort is what stops a correct prompt from returning 400.
        if (typeof reasoningEffort === "string") body.reasoning_effort = reasoningEffort;

        const res = await fetch(API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
            body: JSON.stringify(body),
        });
        if (!res.ok) {
            let detail = "";
            try {
                const j = await res.json();
                detail = (j.error && (j.error.message || j.error)) || "";
            } catch (_err) { /* not JSON */ }
            throw new Error("Pollinations API error " + res.status + (detail ? " — " + detail : ""));
        }
        const data = await res.json();
        const choice = (data.choices && data.choices[0]) || {};
        const text = choice.message && choice.message.content;
        if (text === undefined || text === null || text === "") {
            throw new Error("Pollinations returned an empty reply.");
        }
        return String(text).trim();
    }

    root.PolliClient = { API_URL, DEFAULT_MODEL, chatCompletion };
})(typeof self !== "undefined" ? self : globalThis);
