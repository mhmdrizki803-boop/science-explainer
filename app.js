(function () {
    const el = (id) => document.getElementById(id);
    const polli = window.PolliClient;
    // parseJson/normalize/SHAPES/applyObservation live in lab.js so they can be
    // tested in Node without a browser.
    const { normalize, parseJson, applyObservation, initialState, SHAPES } =
        window.ScienceLab;

    function getKey() {
        const c = document.querySelector("polli-connect");
        return (c && c.apiKey) || sessionStorage.getItem("polli_byop_key") || "";
    }
    function setStatus(text, cls) {
        const s = el("status");
        s.textContent = text || "";
        s.className = cls || "";
    }

    // v2 asks for a small machine-readable structure rather than a page of
    // prose: rival explanations, each with a prediction, plus observations that
    // separate them. The reader's job is to falsify, not to admire.
    const SYSTEM = [
        "You design a falsification exercise about a science topic.",
        "",
        "Return ONE JSON object, no markdown fence, no commentary, with this shape:",
        "{",
        '  "title": "short title, max 60 chars",',
        '  "framing": "1-2 sentences naming the question being tested",',
        '  "hypotheses": [',
        '    {"id":"h1","name":"3-5 word name","explanation":"one sentence, the mechanism",',
        '     "prediction":"what this mechanism predicts an observer would see","shape":"rising|falling|peak|flat|step|noise"}',
        "  ],",
        '  "experiments": [',
        '    {"observation":"what an observer actually measured, one sentence, concrete numbers where possible",',
        '     "consistent":["h1"],',
        '     "explanation":"one sentence on why that observation separates the explanations"}',
        "  ]",
        "}",
        "",
        "Rules:",
        "- 3 hypotheses. At least two must be genuinely plausible to a beginner; do not make the wrong ones strawmen.",
        "- Exactly 3 experiments. Each names the hypotheses whose prediction the observation MATCHES (the `consistent` list).",
        "- Every id in `consistent` must exist in `hypotheses`, and each list needs at least one id.",
        "- At least one experiment must contradict at least one hypothesis, or the exercise tests nothing.",
        "- The observations must be real, checkable physics/biology/chemistry, not invented numbers that look precise.",
        "- No text before { and none after }.",
    ].join("\n");

    const IDEAS = [
        "Why is the sky blue",
        "Why ice floats on water",
        "Why tides come in twice a day",
        "How a neuron fires an action potential",
        "Why leaves are green",
        "Why the greenhouse effect warms the surface",
    ];

    // A hand-written lab so a first-time visitor can play before connecting a
    // key. It is validated by the same normalize() as model output, so the demo
    // cannot drift from the rules the real labs follow.
    const DEMO = {
        title: "Why the sky is blue",
        framing: "Three rival explanations for the daytime sky's color. Test them against what observers actually see.",
        hypotheses: [
            { id: "h1", name: "Rayleigh scattering", explanation: "Air molecules scatter shorter wavelengths much more strongly than longer ones.", prediction: "Blue dominates overhead, and the effect depends on air, not water.", shape: "falling" },
            { id: "h2", name: "Ocean reflection", explanation: "The sky mirrors the blue of the sea.", prediction: "Blue tracks the presence of water below.", shape: "flat" },
            { id: "h3", name: "Oxygen glow", explanation: "Oxygen in the air re-emits blue light.", prediction: "Blue tracks oxygen concentration.", shape: "peak" },
        ],
        experiments: [
            { observation: "At 40 km altitude at noon, the sky is black.", consistent: ["h1", "h3"], explanation: "Both need air; the ocean is irrelevant at that height." },
            { observation: "The sky over a dry desert is still blue.", consistent: ["h1", "h3"], explanation: "Water below is not required." },
            { observation: "At sunset, the zenith stays blue while the horizon turns red.", consistent: ["h1"], explanation: "Long paths remove blue; an oxygen glow would not produce that gradient." },
        ],
    };

    function renderChips() {
        const box = el("chips");
        box.innerHTML = "";
        for (const idea of IDEAS) {
            const chip = document.createElement("div");
            chip.className = "chip";
            chip.textContent = idea;
            chip.addEventListener("click", () => { el("topic").value = idea; });
            box.appendChild(chip);
        }
        const surprise = document.createElement("div");
        surprise.className = "chip";
        surprise.textContent = "Surprise me";
        surprise.addEventListener("click", () => {
            el("topic").value = IDEAS[Math.floor(Math.random() * IDEAS.length)];
            el("topic").focus();
        });
        box.appendChild(surprise);
    }

    function sparkline(shape) {
        const pts = SHAPES[shape] || SHAPES.flat;
        const w = 240;
        const h = 56;
        const step = w / (pts.length - 1);
        const path = pts
            .map((v, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(h - v).toFixed(1)}`)
            .join(" ");
        return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
            <line x1="0" y1="${h - 1}" x2="${w}" y2="${h - 1}" stroke="#232842" stroke-width="1"/>
            <path d="${path}" fill="none" stroke="#6ee7ff" stroke-width="2" stroke-linejoin="round"/>
        </svg>`;
    }

    let lab = null;
    let isDemo = false;
    let state = null;
    // Per-question picks, indexed by experiment, so a later answer can prune the
    // choices picked before an earlier observation falsified them.
    let pickedBySection = [];

    function renderHypotheses() {
        const box = el("hyps");
        box.innerHTML = "";
        for (const h of lab.hypotheses) {
            const card = document.createElement("div");
            card.className = "hyp";
            card.dataset.id = h.id;
            card.innerHTML = `
                <h3></h3>
                ${sparkline(h.shape)}
                <p class="why"></p>
                <p class="pred"></p>
                <span class="tag">untested</span>`;
            card.querySelector("h3").textContent = h.name;
            card.querySelector(".why").textContent = h.explanation;
            card.querySelector(".pred").textContent = "Predicts: " + h.prediction;
            box.appendChild(card);
        }
    }

    function paintHypotheses() {
        for (const card of document.querySelectorAll(".hyp")) {
            const id = card.dataset.id;
            const tag = card.querySelector(".tag");
            if (state.dead.has(id)) {
                card.classList.add("dead");
                card.classList.remove("survivor");
                tag.className = "tag dead";
                tag.textContent = "falsified";
            } else {
                card.classList.remove("dead");
                tag.className = "tag ok";
                tag.textContent = "not ruled out yet";
            }
            if (state.dead.size && !state.dead.has(id)) card.classList.add("survivor");
        }
    }

    function updateScore(answered) {
        const survivors = lab.hypotheses.filter((h) => !state.dead.has(h.id));
        el("score").innerHTML = "";
        const bits = [
            `Observations answered: <b>${answered}/${lab.experiments.length}</b>`,
            `Exact: <b>${state.solved}</b>`,
            `Still standing: <b>${survivors.length}</b>`,
        ];
        for (const bit of bits) {
            const span = document.createElement("span");
            span.innerHTML = bit;
            el("score").appendChild(span);
        }
        if (answered < lab.experiments.length) return;

        const verdict = el("verdict");
        verdict.className = "verdict good";
        verdict.textContent = survivors.length
            ? `Done. ${survivors.map((h) => h.name).join(", ")} survived every observation. Surviving is not proof — it means these explanations have not failed yet.`
            : "Done. Every explanation here was falsified. That is a real result, and a reason to look for one you were not offered.";
    }

    function renderExperiments() {
        const box = el("exps");
        box.innerHTML = "";
        let answered = 0;
        pickedBySection = [];

        lab.experiments.forEach((exp, index) => {
            const section = document.createElement("section");
            section.className = "exp";

            const q = document.createElement("p");
            q.className = "q";
            q.textContent = `Observation ${index + 1}: ${exp.observation}`;

            const setup = document.createElement("p");
            setup.className = "setup";
            setup.textContent = "Which explanations predict this observation?";

            const choices = document.createElement("div");
            choices.className = "choices";

            // Only explanations still alive are selectable, so a falsified one
            // cannot be picked back into the game.
            const picked = new Set();
            pickedBySection[index] = picked;
            const live = lab.hypotheses.filter((h) => !state.dead.has(h.id));
            for (const h of live) {
                const b = document.createElement("button");
                b.type = "button";
                b.className = "choice";
                b.dataset.id = h.id;
                b.textContent = h.name;
                b.addEventListener("click", () => {
                    if (b.disabled) return;
                    if (picked.has(h.id)) {
                        picked.delete(h.id);
                        b.style.outline = "";
                    } else {
                        picked.add(h.id);
                        b.style.outline = "2px solid #6366f1";
                    }
                });
                choices.appendChild(b);
            }

            const submit = document.createElement("button");
            submit.type = "button";
            submit.className = "ghost";
            submit.textContent = "Record observation";
            submit.style.marginTop = "10px";

            const verdict = document.createElement("div");
            verdict.className = "verdict";

            submit.addEventListener("click", () => {
                const result = applyObservation(
                    { ...state, picked },
                    exp,
                );
                state = { ...state, dead: result.dead, solved: state.solved + (result.exact ? 1 : 0) };
                answered++;

                for (const b of choices.querySelectorAll("button")) {
                    const id = b.dataset.id;
                    b.disabled = true;
                    b.style.outline = "";
                    if (exp.consistent.includes(id)) b.classList.add("picked-right");
                    else if (picked.has(id)) b.classList.add("picked-wrong");
                }
                submit.disabled = true;

                verdict.className = "verdict " + (result.exact ? "good" : "bad");
                verdict.textContent = (result.exact ? "Exact. " : "Not quite. ") + exp.explanation;

                paintHypotheses();
                updateScore(answered);

                if (answered < lab.experiments.length) {
                    // Hide falsified choices from the questions not answered yet.
                    rebuildRemaining();
                }
            });

            section.append(q, setup, choices, submit, verdict);
            box.appendChild(section);
        });
    }

    /** After an observation lands, hide dead explanations from later questions. */
    function rebuildRemaining() {
        const sections = [...el("exps").querySelectorAll(".exp")];
        sections.forEach((section, index) => {
            // Observations can be answered in any order, so identify a settled
            // question by its disabled button rather than by position.
            const settled = section.querySelector("button.ghost")?.disabled;
            if (settled) return;
            for (const b of section.querySelectorAll(".choice")) {
                if (!state.dead.has(b.dataset.id)) continue;
                pickedBySection[index]?.delete(b.dataset.id);
                b.remove();
            }
        });
    }

    function renderLab() {
        el("labTitle").textContent = lab.title;
        el("labLede").textContent = lab.framing;
        state = initialState(lab);
        el("verdict").textContent = "";
        el("verdict").className = "verdict";
        el("out").style.display = "block";
        el("again").style.display = "inline-block";
        el("share").style.display = "inline-block";
        renderHypotheses();
        renderExperiments();
        updateScore(0);
    }

    async function build() {
        const apiKey = getKey();
        const topic = el("topic").value.trim();
        const level = el("level").value;
        if (!apiKey) { setStatus("Approve a Pollinations key first — press Connect below.", "err"); return; }
        if (topic.length < 4) { setStatus("Name a topic first.", "err"); return; }

        const busy = ["go", "m-go", "demo", "m-demo", "again"]
            .map(el)
            .filter(Boolean);
        busy.forEach((b) => { b.disabled = true; });
        setStatus("The model is writing rival explanations and the observations that separate them…");
        try {
            const raw = await polli.chatCompletion(
                [
                    { role: "system", content: SYSTEM },
                    { role: "user", content: `Topic: ${topic}\nReader level: ${level}.` },
                ],
                // gpt-5-nano spends its budget reasoning before it writes.
                // Measured on this prompt: a 6k cap failed on 2 of 4 topics,
                // and `low` effort finished all four in 7-16s instead of 36-64s.
                { apiKey, model: "openai/gpt-5-nano", maxTokens: 12000, reasoningEffort: "low" },
            );
            lab = normalize(parseJson(raw));
            isDemo = false;
            renderLab();
            setStatus("Built — one Pollinations request, billed to your Pollen.", "ok");
            // Not every embedding context has layout (and jsdom has none),
            // so a failed scroll must not turn a successful build into an error.
            el("out").scrollIntoView?.({ behavior: "smooth", block: "start" });
        } catch (err) {
            setStatus(err.message, "err");
        } finally {
            busy.forEach((b) => { b.disabled = false; });
        }
    }

    function showDemo() {
        lab = normalize(DEMO);
        isDemo = true;
        renderLab();
        setStatus("Demo lab — no Pollen spent. Connect and build your own topic when you're ready.", "ok");
        el("out").scrollIntoView?.({ behavior: "smooth", block: "start" });
    }

    function shareLab() {
        const url = new URL(location.href);
        url.search = "";
        if (isDemo) {
            url.searchParams.set("demo", "1");
        } else if (lab) {
            url.searchParams.set("lab", JSON.stringify(lab));
        } else {
            url.searchParams.set("topic", el("topic").value.trim());
        }
        const link = url.toString();
        const done = () => setStatus("Link copied — it opens this lab without spending Pollen.", "ok");
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(link).then(done).catch(() => prompt("Copy this link:", link));
        } else {
            prompt("Copy this link:", link);
        }
    }

    el("go").addEventListener("click", build);
    el("again").addEventListener("click", build);
    el("demo").addEventListener("click", showDemo);
    el("share").addEventListener("click", shareLab);
    el("m-go").addEventListener("click", build);
    el("m-demo").addEventListener("click", showDemo);
    renderChips();

    const connect = document.querySelector("polli-connect");
    if (connect) {
        connect.addEventListener("change", () => {
            if (connect.apiKey) setStatus("Connected — press Build the lab.", "ok");
        });
    }

    const params = new URLSearchParams(location.search);
    const shared = params.get("lab");
    const topicParam = params.get("topic");
    const err = params.get("error");
    const errDesc = params.get("error_description");
    if (err) {
        setStatus("Pollinations sign-in failed: " + (errDesc || err) + ". If this is a redirect mismatch, the app key must allow this page's URL.", "err");
    }
    if (topicParam) el("topic").value = topicParam.slice(0, 200);
    if (shared) {
        try {
            lab = normalize(JSON.parse(shared));
            isDemo = false;
            renderLab();
            setStatus("Shared lab loaded — no Pollen spent. Build your own to test a new topic.", "ok");
        } catch (_e) {
            setStatus("That shared lab link is not valid. Build a new one below.", "err");
        }
    } else if (params.get("demo") === "1") {
        showDemo();
    }
})();
