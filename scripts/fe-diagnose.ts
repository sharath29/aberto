export {};
const base = process.env.FULLENRICH_BASE_URL ?? "https://app.fullenrich.com";
const headers = { Authorization: `Bearer ${process.env.FULLENRICH_API_KEY}`, "content-type": "application/json" };
const mask = (e?: string) => (e ? e.replace(/^(.{2}).*(@.*)$/, "$1***$2") : "(none)");

async function lookup(label: string, item: Record<string, unknown>) {
  const response = await fetch(`${base}/api/v2/contact/enrich/bulk`, { method: "POST", headers, body: JSON.stringify({ name: "loki-diagnose", data: [{ ...item, enrich_fields: ["contact.emails"] }] }) });
  const sub: any = await response.json();
  const id = sub.enrichment_id ?? sub.id;
  if (!id) {
    console.log(`\n${label}\n  sent: ${JSON.stringify(item)}\n  REJECTED: HTTP ${response.status} ${JSON.stringify(sub)}`);
    return;
  }
  for (let i = 0; i < 70; i++) {
    const r: any = await (await fetch(`${base}/api/v2/contact/enrich/bulk/${id}`, { headers })).json();
    if (!/^(CREATED|IN_PROGRESS|PENDING|RUNNING|STARTED)$/i.test(String(r.status))) {
      const d = r.data?.[0];
      const info = d?.contact_info;
      const profile = d?.profile ?? {};
      const cur = profile.employment?.current ?? {};
      const emails = [info?.most_probable_work_email, ...(info?.work_emails ?? [])].filter((e: any) => e?.email).map((e: any) => `${mask(e.email)} [${e.status}]`);
      console.log(`\n${label}\n  sent:        ${JSON.stringify(item)}\n  status:      ${r.status}  cost: ${JSON.stringify(r.cost)}\n  work emails: ${emails.length ? [...new Set(emails)].join(", ") : "(none)"}\n  FullEnrich thinks they are: ${profile.full_name ?? "?"} | ${cur.title ?? "?"} at ${cur.company?.name ?? "?"} (${cur.company?.domain ?? "?"})`);
      return;
    }
    await new Promise((res) => setTimeout(res, 3000));
  }
  console.log(`\n${label}\n  timed out after 210s`);
}

await new Promise((res) => setTimeout(res, 20000));
const cases: [string, Record<string, unknown>][] = [
  ["Chris Boylan (LinkedIn URL ONLY)", { linkedin_url: "https://www.linkedin.com/in/christophereboylan" }],
  ["Kellie J. (LinkedIn URL ONLY)", { linkedin_url: "https://www.linkedin.com/in/kellie-j-bb640746" }],
];
for (const [label, item] of cases) await lookup(label, item);
