import fs from "node:fs";
import path from "node:path";
import { createDeepAgent, registerHarnessProfile } from "deepagents";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { env } from "@/lib/env";
import { getDb } from "@/store/db";

/**
 * The framework gives every agent file tools and a sub-agent tool. Aberto has no files and no sub-agents: its work is its own tools,
 * so the model is shown only those and the framework's are refused if it asks for one.
 */
const FRAMEWORK_TOOLS = ["ls", "read_file", "write_file", "edit_file", "delete", "glob", "grep", "task"];
registerHarnessProfile("anthropic", { excludedTools: FRAMEWORK_TOOLS, generalPurposeSubagent: { enabled: false } });

const g = globalThis as unknown as { __lokiSaver?: SqliteSaver };

export function getCheckpointer(): SqliteSaver {
  if (!g.__lokiSaver) {
    if (env.sharedDb) {
      // One hosted database holds both the app's tables and the agent's checkpoints.
      g.__lokiSaver = new SqliteSaver(getDb() as any);
    } else {
      if (env.checkpointPath !== ":memory:") fs.mkdirSync(path.dirname(env.checkpointPath), { recursive: true });
      g.__lokiSaver = SqliteSaver.fromConnString(env.checkpointPath);
    }
  }
  return g.__lokiSaver;
}

export function resetCheckpointerForTests(): void {
  g.__lokiSaver = undefined;
}

export function createMissionAgent(i: { model: any; tools: any[]; systemPrompt: string }) {
  return createDeepAgent({ model: i.model, tools: i.tools, systemPrompt: i.systemPrompt, checkpointer: getCheckpointer() });
}
