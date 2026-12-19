import { createDeepAgent } from "deepagents";
import { tool } from "@langchain/core/tools";
import { AIMessage } from "@langchain/core/messages";
import { Command, interrupt, isGraphInterrupt } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { z } from "zod";
import fs from "node:fs";
import { ScriptedModel } from "../tests/support/scripted-model";

const dbPath = "data/spike-checkpoints.db";
fs.mkdirSync("data", { recursive: true });
for (const f of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) fs.rmSync(f, { force: true });

const seen: string[] = [];
const sendTool = tool(
  async (args: { to: string }, config) => {
    seen.push(`toolCallId=${(config as any)?.toolCall?.id ?? "MISSING"}`);
    const decision = interrupt({ kind: "approval", to: args.to });
    return `decision:${JSON.stringify(decision)}`;
  },
  { name: "send_message", description: "send", schema: z.object({ to: z.string() }) },
);

function makeAgent(skip = 0) {
  const model = new ScriptedModel([
    new AIMessage({ content: "", tool_calls: [{ id: "call_1", name: "send_message", args: { to: "a@b.c" } }] }),
    new AIMessage({ content: "Done." }),
  ].slice(skip));
  return createDeepAgent({
    model,
    tools: [sendTool],
    systemPrompt: "test",
    checkpointer: SqliteSaver.fromConnString(dbPath),
  });
}

const config = { configurable: { thread_id: "spike-1" }, recursionLimit: 14 };

async function main() {
  let agent: any = makeAgent();
  let last: any;
  for await (const chunk of await agent.stream({ messages: [{ role: "user", content: "go" }] }, { ...config, streamMode: "values" })) {
    last = chunk;
  }
  console.log("values chunk keys:", Object.keys(last ?? {}));
  let state = await agent.getState(config);
  const pending = state.tasks.flatMap((t: any) => t.interrupts ?? []);
  console.log("pending interrupts:", JSON.stringify(pending));
  if (!pending.length) throw new Error("FAIL: no pending interrupt after stream");

  agent = makeAgent(1); // fresh model continues after the tool call, as the real model would
  state = await agent.getState(config);
  const pending2 = state.tasks.flatMap((t: any) => t.interrupts ?? []);
  if (!pending2.length) throw new Error("FAIL: interrupt lost after restart");
  console.log("PASS restart keeps pending interrupt");

  const id = pending2[0].id as string | undefined;
  console.log("interrupt id:", id ?? "ABSENT");
  const resume = id ? { [id]: { decision: "approve" } } : { decision: "approve" };
  const texts: string[] = [];
  for await (const chunk of await agent.stream(new Command({ resume }), { ...config, streamMode: "values" })) {
    const m = chunk.messages?.at(-1);
    if (m) texts.push(`${m._getType?.() ?? m.type}:${String(m.content).slice(0, 40)}`);
  }
  console.log("after resume:", texts.at(-1));
  console.log(seen.join(" "));
  const finalState = await agent.getState(config);
  console.log("PASS resume completes:", finalState.tasks.every((t: any) => !t.interrupts?.length));
}
main().catch((e) => {
  if (isGraphInterrupt(e)) console.log("graph interrupt thrown out of stream");
  console.error(e);
  process.exit(1);
});
