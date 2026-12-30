import { CanvasError, createCanvas, joinSession } from "@github/copilot-sdk/extension";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const installed = new URL("./command-center/console-service.mjs", import.meta.url);
const centre = existsSync(installed) ? new URL("./command-center/", import.meta.url).href : new URL("../../command-center/", import.meta.url).href;
const { createConsoleService } = await import(centre + "console-service.mjs");
const { createInAppWatch } = await import(centre + "in-app.mjs");

const seconds = (name, fallback) => (process.env[name] === undefined ? fallback : Number(process.env[name]));
let watch;
const stallMs = seconds("AI_SDLC_STALL_MINUTES", 30) * 60000;
const home = process.env.AI_SDLC_HOME || join(homedir(), ".ai-sdlc");

const service = createConsoleService({    dbPath: process.env.AI_SDLC_CONSOLE_DB || undefined,
    modelPlan: () => ({ codeNotice: watch?.warning() }),
    annotate: (story) => {
        const waiting = watch?.waiting(story);
        return waiting ? { waitingOnJarvis: waiting } : {};
    },
    onDecision: decision => watch.decision(decision),
    onDecisionRecorded: recorded => watch?.queued(recorded),
});
watch = createInAppWatch({
    service,
    notifyDecision: ({ story, seqs, types }) => session.send({
        prompt: `[Mission Console event] the owner recorded ${types.join(", ")} on story ${story} (event seq ${seqs.join(", ")}). ` +
            "Read the story's handover now, then forward these events with send_session_message (delivery_mode immediate) to the worker session assigned then, telling it to read the console, act on these events, ack them and continue. If no worker is assigned, start or resume the story worker per the ai-sdlc Copilot app harness runbook. Do not do the phase work yourself.",
    }),
    wake: ({ text }) => session.send({ prompt: `[Mission Console event] ${text} Do not do the phase work yourself.` }),
    watchSeconds: seconds("AI_SDLC_WATCH_SECONDS", 30),
    pollMs: seconds("AI_SDLC_POLL_SECONDS", 5) * 1000,
    quietMs: seconds("AI_SDLC_QUIET_SECONDS", 60) * 1000,
    askMs: seconds("AI_SDLC_ASK_SECONDS", 300) * 1000,
    stallMs,
    file: join(home, "in-app-wakes.json"),
});
const servers = new Map();
let shared;
let session;
let stopWatch;

const guard = (fn) => async (ctx) => {
    try {
        return fn(ctx.input ?? {});
    } catch (error) {
        throw new CanvasError(
            error?.status === 409 ? "story_changed" : "input_invalid",
            error instanceof Error ? error.message : String(error),
        );
    }
};

const object = (properties, required = []) => ({
    type: "object",
    additionalProperties: false,
    required,
    properties,
});

session = await joinSession({
    canvases: [
        createCanvas({
            id: "ai-sdlc-console",
            displayName: "AI SDLC Command Center",
            description:
                "Live view of every AI SDLC story: phase, questions, plan approvals, workers, evidence and PRs. Stories originate from the Jarvis chat.",
            inputSchema: object({}),
            actions: [
                {
                    name: "get_snapshot",
                    description: "Return all stories and their current phase, open decisions and activity.",
                    inputSchema: object({ harness: { type: "string" } }),
                    handler: guard((input) => service.snapshot(input.harness)),
                },
                {
                    name: "create_story",
                    description: "Create a story in planning. Every AI SDLC story originates here.",
                    inputSchema: object(
                        {
                            story: { type: "string", minLength: 1 },
                            title: { type: "string", minLength: 1 },
                            detail: { type: "string" },
                            branch: { type: "string" },
                            worktree: { type: "string" },
                            harness: { type: "string", minLength: 1 },
                            repo: { type: "string", minLength: 1 },
                            mode: { type: "string", enum: ["fast", "standard", "strict"] },
                        },
                        ["story", "title", "harness"],
                    ),
                    handler: guard((input) => service.createStory(input)),
                },
                {
                    name: "record_event",
                    description:
                        "Record a Mission Console event (question, answer, plan, approve, activity, handoff, pr-opened...). Key and revision are filled in when omitted.",
                    inputSchema: {
                        type: "object",
                        required: ["story", "type"],
                        properties: { story: { type: "string" }, type: { type: "string" } },
                    },
                    handler: guard((input) => service.recordEvent(input)),
                },
                {
                    name: "pending",
                    description: "Return human decisions not yet acknowledged by Jarvis.",
                    handler: guard(() => service.pending()),
                },
                {
                    name: "ack",
                    description: "Acknowledge a decision once Jarvis has acted on it.",
                    inputSchema: object({ seq: { type: "integer" } }, ["seq"]),
                    handler: guard((input) => service.ack(input.seq)),
                },
                {
                    name: "handover",
                    description: "Return the full handover record for one story.",
                    inputSchema: object({ story: { type: "string" } }, ["story"]),
                    handler: guard((input) => service.handover(input.story)),
                },
                {
                    name: "attachments",
                    description: "List screenshots the owner attached to a story in the console (absolute paths).",
                    inputSchema: object({ story: { type: "string" } }, ["story"]),
                    handler: guard((input) => service.listAttachments(input.story)),
                },
            ],
            open: async (ctx) => {
                shared ??= await service.startServer(0);
                stopWatch ??= watch.start();
                servers.set(ctx.instanceId, shared);
                return {
                    title: "AI SDLC Command Center",
                    status: "Live stories",
                    url: shared.url,
                };
            },
            onClose: async (ctx) => {
                servers.delete(ctx.instanceId);
                if (servers.size === 0 && shared) {
                    await stopWatch?.();
                    stopWatch = undefined;
                    await shared.close();
                    shared = undefined;
                }
            },
        }),
    ],
});

session?.on?.("assistant.turn_start", () => watch.turnStarted());
session?.on?.("session.idle", () => {
    if (stopWatch) watch.idle();
    else watch.chatIdle();
});

try {
    const listed = await session?.rpc?.model?.list?.();
    const models = (Array.isArray(listed) ? listed : listed?.models)?.map((model) => (typeof model === "string" ? model : model?.id)).filter(Boolean);
    if (models?.length) {
        mkdirSync(home, { recursive: true });
        writeFileSync(join(home, "copilot-models.json"), JSON.stringify({ models }));
    }
} catch {}
