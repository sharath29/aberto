export {};
const id = process.argv[2];
const t0 = Date.now();
for (let i = 0; i < 45; i++) {
  const res = await fetch(`${process.env.FULLENRICH_BASE_URL}/api/v2/contact/enrich/bulk/${id}`, { headers: { Authorization: `Bearer ${process.env.FULLENRICH_API_KEY}` } });
  const j: any = await res.json();
  console.log(`${Math.round((Date.now() - t0) / 1000)}s HTTP ${res.status} status=${j.status}`);
  if (j.status && !/^(CREATED|IN_PROGRESS|PENDING|RUNNING)$/i.test(j.status)) {
    const d = j.data?.[0];
    const mask = (e?: string) => (e ? e.replace(/^(.{2}).*(@.*)$/, "$1***$2") : e);
    console.log(JSON.stringify({ status: j.status, cost: j.cost, keys: Object.keys(d ?? {}), contact_info: d?.contact_info ? { best: mask(d.contact_info.most_probable_work_email?.email), status: d.contact_info.most_probable_work_email?.status, work_emails: (d.contact_info.work_emails ?? []).map((e: any) => `${mask(e.email)}:${e.status}`) } : null }));
    break;
  }
  await new Promise((r) => setTimeout(r, 2000));
}
