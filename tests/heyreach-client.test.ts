import { describe, expect, it } from "vitest";
import { createHeyReachClient, heyreachReady } from "@/providers/heyreach";
import { ProviderError } from "@/providers/crustdata";

process.env.HEYREACH_API_KEY = "key-123";

type Call = { url: string; init: any };
/** Replays one response per call, in order, and records every request. */
function fake(...replies: Array<{ status?: number; body?: unknown }>) {
  const calls: Call[] = [];
  let index = 0;
  const fetchImpl = (async (url: string, init: any) => {
    calls.push({ url, init });
    const reply = replies[Math.min(index++, replies.length - 1)] ?? {};
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const body = (call: Call) => JSON.parse(call.init.body);

describe("heyreachReady", () => {
  it("needs the API key", () => {
    delete process.env.HEYREACH_API_KEY;
    expect(heyreachReady()).toBe(false);
    process.env.HEYREACH_API_KEY = "key-123";
    expect(heyreachReady()).toBe(true);
  });
});

describe("HeyReach client", () => {
  it("lists sender accounts with the API key header", async () => {
    const { fetchImpl, calls } = fake({ body: { items: [{ id: 7, firstName: "Sam", lastName: "Lee", isConnected: true }, { id: 8, emailAddress: "x@y.com", isConnected: false }] } });
    const accounts = await createHeyReachClient({ fetchImpl }).listAccounts();
    expect(accounts).toEqual([{ id: 7, name: "Sam Lee", connected: true }, { id: 8, name: "x@y.com", connected: false }]);
    expect(calls[0].url).toBe("https://api.heyreach.io/api/public/li_account/GetAll");
    expect(calls[0].init.headers["X-API-KEY"]).toBe("key-123");
  });

  it.each([[{ id: 5 }], [{ listId: "5" }], [{ data: { id: 5 } }], [{ data: { listId: 5 } }]])("creates a lead list and finds its id in %j", async (response) => {
    const { fetchImpl, calls } = fake({ body: response });
    expect(await createHeyReachClient({ fetchImpl }).createList("loki-connect-v1")).toBe(5);
    expect(body(calls[0])).toEqual({ name: "loki-connect-v1", listType: "USER_LIST" });
    expect(calls[0].url).toContain("/list/CreateEmptyList");
  });

  it("adds a lead with custom fields", async () => {
    const { fetchImpl, calls } = fake({ body: { addedLeads: [{ id: 1, profileUrl: "https://linkedin.com/in/test" }] } });
    await createHeyReachClient({ fetchImpl }).addLeadToList(5, { firstName: "Ada", lastName: "Lee", profileUrl: "https://linkedin.com/in/test", customFields: { loki_note: "Hi Ada" } });
    expect(body(calls[0])).toEqual({ listId: 5, leads: [{ firstName: "Ada", lastName: "Lee", profileUrl: "https://linkedin.com/in/test", companyName: "", emailAddress: "", customUserFields: [{ name: "loki_note", value: "Hi Ada" }] }] });
    expect(calls[0].url).toContain("/list/AddLeadsToListV2");
  });

  it("fails loudly when HeyReach accepted the call but added nobody", async () => {
    const { fetchImpl } = fake({ body: { addedLeads: [], failedLeads: [{ profileUrl: "x" }] } });
    await expect(createHeyReachClient({ fetchImpl }).addLeadToList(5, { firstName: "A", lastName: "B", profileUrl: "https://linkedin.com/in/test", customFields: {} })).rejects.toThrow(/was not added/i);
  });

  it("creates a campaign from a list, accounts, schedule and sequence", async () => {
    const { fetchImpl, calls } = fake({ body: { campaignId: 42 } });
    const sequence = { nodeType: "VIEW_PROFILE" } as any;
    const schedule = { timeZoneId: "Etc/UTC" } as any;
    expect(await createHeyReachClient({ fetchImpl }).createCampaign({ name: "loki-connect-v1", listId: 5, accountIds: [7], schedule, sequence })).toBe(42);
    expect(body(calls[0])).toEqual({ name: "loki-connect-v1", linkedInUserListId: 5, linkedInAccountIds: [7], schedule, sequence });
    expect(calls[0].url).toContain("/campaign/Create");
  });

  it("starts a draft campaign by trying the known start calls until it is running", async () => {
    const { fetchImpl, calls } = fake({ status: 404 }, { body: {} }, { body: { id: 42, status: "IN_PROGRESS" } });
    await createHeyReachClient({ fetchImpl }).startCampaign(42);
    expect(calls.map((c) => c.url.replace("https://api.heyreach.io/api/public", ""))).toEqual(["/campaign/Resume?campaignId=42", "/campaign/Start?campaignId=42", "/campaign/GetById?campaignId=42"]);
  });

  it("gives up with a clear error when no start call works", async () => {
    const { fetchImpl } = fake({ status: 404 });
    await expect(createHeyReachClient({ fetchImpl }).startCampaign(42)).rejects.toBeInstanceOf(ProviderError);
  });

  it("registers one webhook per event we care about", async () => {
    const { fetchImpl, calls } = fake({ body: { id: 1 } });
    const ids = await createHeyReachClient({ fetchImpl }).registerWebhooks("https://x.test/hook");
    expect(ids).toHaveLength(4);
    expect(calls.map((c) => body(c).eventType).sort()).toEqual(["CONNECTION_REQUEST_ACCEPTED", "CONNECTION_REQUEST_SENT", "MESSAGE_REPLY_RECEIVED", "MESSAGE_SENT"]);
    expect(body(calls[0])).toMatchObject({ webhookUrl: "https://x.test/hook", campaignIds: [] });
  });

  it("turns HTTP errors into ProviderError with the status", async () => {
    await expect(createHeyReachClient({ fetchImpl: fake({ status: 401 }).fetchImpl }).listAccounts()).rejects.toMatchObject({ status: 401 });
    await expect(createHeyReachClient({ fetchImpl: fake({ status: 429 }).fetchImpl }).listAccounts()).rejects.toMatchObject({ status: 429 });
  });
});
