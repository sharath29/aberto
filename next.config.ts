import type { NextConfig } from "next";

const config: NextConfig = {
  // The dev server only answers its own host. A Cloudflare quick tunnel gets a new name each time, so allow them all.
  allowedDevOrigins: ["*.trycloudflare.com"],
  serverExternalPackages: [
    "better-sqlite3",
    "@langchain/langgraph-checkpoint-sqlite",
    "deepagents",
    "@langchain/anthropic",
    "@langchain/langgraph",
    "@langchain/core",
  ],
};
export default config;
