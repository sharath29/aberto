import { ProviderError } from "./crustdata";
import type { SequenceNode } from "@/linkedin/sequences";

export interface HeyReachAccount {
  id: number;
  name: string;
  connected: boolean | null;
}

export interface HeyReachLead {
  firstName: string;
  lastName: string;
  profileUrl: string;
  companyName?: string;
  customFields: Record<string, string>;
}

export interface HeyReachSchedule {
  dailyStartTime: string;
  dailyEndTime: string;
  timeZoneId: string;
  enabledMonday: boolean;
  enabledTuesday: boolean;
  enabledWednesday: boolean;
  enabledThursday: boolean;
  enabledFriday: boolean;
  enabledSaturday: boolean;
  enabledSunday: boolean;
}

export interface HeyReachClient {
  listAccounts(): Promise<HeyReachAccount[]>;
  createList(name: string): Promise<number>;
  addLeadToList(listId: number, lead: HeyReachLead): Promise<void>;
  createCampaign(input: { name: string; listId: number; accountIds: number[]; schedule: HeyReachSchedule; sequence: SequenceNode }): Promise<number>;
  startCampaign(campaignId: number): Promise<void>;
  registerWebhooks(url: string): Promise<string[]>;
  getCampaignSequence(campaignId: number): Promise<unknown | null>;
}

export const heyreachReady = () => !!process.env.HEYREACH_API_KEY;

const base = () => process.env.HEYREACH_BASE_URL ?? "https://api.heyreach.io/api/public";

const WEBHOOK_EVENTS: [string, string][] = [
  ["MESSAGE_SENT", "loki-msg-sent"],
  ["MESSAGE_REPLY_RECEIVED", "loki-msg-reply"],
  ["CONNECTION_REQUEST_SENT", "loki-conn-sent"],
  ["CONNECTION_REQUEST_ACCEPTED", "loki-conn-accepted"],
];

/** Each of these has started a draft campaign for someone; which one HeyReach honours is confirmed by scripts/heyreach-spike.ts. */
const START_CALLS = ["/campaign/Resume", "/campaign/Start", "/campaign/StartCampaign"];
const RUNNING = new Set(["IN_PROGRESS", "SCHEDULED", "ACTIVE"]);

export function createHeyReachClient(options: { fetchImpl?: typeof fetch } = {}): HeyReachClient {
  const fetchImpl = options.fetchImpl ?? fetch;

  async function call(method: "GET" | "POST", path: string, opts: { query?: Record<string, string | number>; body?: unknown } = {}): Promise<any> {
    if (!heyreachReady()) throw new ProviderError("heyreach", "not configured");
    const query = opts.query ? `?${new URLSearchParams(Object.entries(opts.query).map(([key, value]) => [key, String(value)]))}` : "";
    const res = await fetchImpl(`${base()}${path}${query}`, {
      method,
      headers: { "X-API-KEY": process.env.HEYREACH_API_KEY ?? "", "Content-Type": "application/json", Accept: "application/json" },
      body: method === "POST" ? JSON.stringify(opts.body ?? {}) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new ProviderError("heyreach", `HTTP ${res.status} on ${path}`, res.status);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  const idFrom = (json: any, keys: string[]): number | null => {
    for (const source of [json, json?.data]) {
      for (const key of keys) {
        const value = source?.[key];
        if (value !== undefined && value !== null && Number.isFinite(Number(value))) return Number(value);
      }
    }
    return null;
  };

  const campaignStatus = async (campaignId: number): Promise<string | null> => {
    const json = await call("GET", "/campaign/GetById", { query: { campaignId } });
    return typeof json?.status === "string" ? json.status.toUpperCase() : null;
  };

  return {
    async listAccounts() {
      const accounts: HeyReachAccount[] = [];
      for (let offset = 0; ; offset += 100) {
        const json = await call("POST", "/li_account/GetAll", { body: { offset, limit: 100 } });
        const items: any[] = json?.items ?? [];
        for (const item of items) {
          const name = [item.firstName, item.lastName].filter(Boolean).join(" ").trim() || item.emailAddress || String(item.id);
          accounts.push({ id: Number(item.id), name, connected: typeof item.isConnected === "boolean" ? item.isConnected : null });
        }
        if (items.length < 100) return accounts;
      }
    },

    async createList(name) {
      const json = await call("POST", "/list/CreateEmptyList", { body: { name, listType: "USER_LIST" } });
      const id = idFrom(json, ["id", "listId"]);
      if (id === null) throw new ProviderError("heyreach", "the list was created but no id came back");
      return id;
    },

    async addLeadToList(listId, lead) {
      const json = await call("POST", "/list/AddLeadsToListV2", {
        body: {
          listId,
          leads: [
            {
              firstName: lead.firstName,
              lastName: lead.lastName,
              profileUrl: lead.profileUrl,
              companyName: lead.companyName ?? "",
              emailAddress: "",
              customUserFields: Object.entries(lead.customFields).map(([name, value]) => ({ name, value })),
            },
          ],
        },
      });
      if (!(json?.addedLeads ?? []).length) throw new Error("The lead was not added: HeyReach skipped it, usually because that profile is already in the list.");
    },

    async createCampaign({ name, listId, accountIds, schedule, sequence }) {
      const json = await call("POST", "/campaign/Create", { body: { name, linkedInUserListId: listId, linkedInAccountIds: accountIds, schedule, sequence } });
      const id = idFrom(json, ["campaignId", "id"]);
      if (id === null) throw new ProviderError("heyreach", "the campaign was created but no id came back");
      return id;
    },

    async startCampaign(campaignId) {
      for (const path of START_CALLS) {
        try {
          await call("POST", path, { query: { campaignId }, body: {} });
          const status = await campaignStatus(campaignId);
          if (status && RUNNING.has(status)) return;
        } catch {
          /* try the next call */
        }
      }
      throw new ProviderError("heyreach", "LinkedIn sending could not be started");
    },

    async registerWebhooks(url) {
      const ids: string[] = [];
      for (const [eventType, webhookName] of WEBHOOK_EVENTS) {
        const json = await call("POST", "/webhooks/CreateWebhook", { body: { webhookName, webhookUrl: url, eventType, campaignIds: [] } });
        if (json?.id !== undefined) ids.push(String(json.id));
      }
      return ids;
    },

    async getCampaignSequence(campaignId) {
      try {
        return await call("GET", "/campaign/GetCampaignSequence", { query: { campaignId } });
      } catch {
        return null;
      }
    },
  };
}

