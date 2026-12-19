import { createDeepAgent } from "deepagents";
import { ChatAnthropic } from "@langchain/anthropic";
import { tool } from "@langchain/core/tools";
import { z } from "zod";

let pings = 0;
const ping = tool(async () => { pings++; return "pong"; }, { name: "ping", description: "Returns pong. Call it exactly once.", schema: z.object({}) });
const agent = createDeepAgent({
  model: new ChatAnthropic({ model: process.env.LOKI_MODEL ?? "claude-sonnet-5-5", maxTokens: 1024 }),
  tools: [ping],
  systemPrompt: "Call the ping tool exactly once, then reply with the single word done.",
});
const res = await agent.invoke({ messages: [{ role: "user", content: "go" }] });
const last = res.messages.at(-1);
console.log("pings:", pings, "| last:", String(last?.content).slice(0, 60));
