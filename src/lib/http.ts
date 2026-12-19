import type { z } from "zod";

export const json = (data: unknown, status = 200) => Response.json(data, { status });

export async function readBody<T>(req: Request, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; res: Response }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return { ok: false, res: json({ error: "invalid_json" }, 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, res: json({ error: "invalid_body", detail: parsed.error.issues.map((i) => i.message) }, 400) };
  return { ok: true, data: parsed.data };
}

export type IdParams = { params: Promise<{ id: string }> };
