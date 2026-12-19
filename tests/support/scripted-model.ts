import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage } from "@langchain/core/messages";
import type { ChatResult } from "@langchain/core/outputs";

export class ScriptedModel extends BaseChatModel {
  private i = 0;
  calls = 0;
  constructor(private script: AIMessage[]) {
    super({});
  }
  _llmType() {
    return "scripted";
  }
  bindTools() {
    return this;
  }
  async _generate(): Promise<ChatResult> {
    this.calls++;
    const m = this.script[Math.min(this.i++, this.script.length - 1)];
    return { generations: [{ text: typeof m.content === "string" ? m.content : "", message: m }] };
  }
}
