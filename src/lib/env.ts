export const env = {
  get model() { return process.env.LOKI_MODEL ?? "claude-sonnet-5-5"; },
  get ruleModel() { return process.env.LOKI_RULE_MODEL ?? "claude-haiku-5-5"; },
  /** Writes the demo scenarios from the play. */
  get demoModel() { return process.env.LOKI_DEMO_MODEL ?? process.env.LOKI_MODEL ?? "claude-sonnet-5-5"; },
  get heartbeatSeconds() { return Number(process.env.LOKI_HEARTBEAT_SECONDS ?? 20); },
  get liveSignals() { return process.env.LOKI_LIVE_SIGNALS === "1"; },
  get dbPath() { return process.env.LOKI_DB_PATH ?? "data/loki.db"; },
  /** One file for the app's tables and the agent's saved conversations. */
  get sharedDb() { return process.env.LOKI_SHARED_DB === "1"; },
  get checkpointPath() { return process.env.LOKI_CHECKPOINT_PATH ?? "data/loki-checkpoints.db"; },
  get testInbox() { return process.env.LOKI_TEST_INBOX ?? ""; },
  get nylasGrant() { return process.env.NYLAS_GRANT_ID ?? ""; },
  get linkedinTestProfile() { return process.env.LOKI_LINKEDIN_TEST_PROFILE ?? ""; },
  get linkedinTz() { return process.env.LOKI_LINKEDIN_TZ ?? "Etc/UTC"; },
  get linkedinAnytime() { return process.env.LOKI_LINKEDIN_ANYTIME === "1"; },
  get linkedinAccountIds() { return (process.env.LOKI_LINKEDIN_ACCOUNT_IDS ?? "").split(",").map((part) => Number(part.trim())).filter((id) => Number.isInteger(id) && id > 0); },
  get publicUrl() { return (process.env.LOKI_PUBLIC_URL ?? "").replace(/\/+$/, ""); },
  get heyreachWebhookSecret() { return process.env.HEYREACH_WEBHOOK_SECRET ?? ""; },
  /** The Graphiti service that holds what Aberto knows about each account. Empty means the knowledge graph is off. */
  get graphitiUrl() { return (process.env.GRAPHITI_URL ?? "").trim().replace(/\/+$/, ""); },
  /** Sent as x-api-key when set; it must match the service's GRAPHITI_API_KEY. */
  get graphitiApiKey() { return (process.env.GRAPHITI_API_KEY ?? "").trim(); },
  get nylasUri() { return process.env.NYLAS_API_URI ?? "https://api.us.nylas.com"; },
};
