/** Staged inputs for the demo. Everything here is labeled DEMO wherever it appears. */

export function stagedSignal(company: string, person?: string | null, now: Date = new Date()) {
  const who = person ?? "a senior engineering leader";
  return {
    person: who,
    summary: `${who} at ${company} spoke publicly about a platform migration and the cost of slow builds, a theme close to developer productivity.`,
    source_url: "https://signals.loki.local/platform-migrations-talk",
    observed_at: now.toISOString(),
    label: "DEMO" as const,
  };
}

export function stagedReply(person: string) {
  return {
    from: person,
    text: "Thanks for reaching out, this is timely. I am not the budget owner, but I can introduce you to our head of platform. Do you have 20 minutes next week?",
    label: "DEMO" as const,
  };
}
