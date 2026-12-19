import fs from "node:fs";
import { describe, expect, it } from "vitest";

const yaml = fs.readFileSync("render.yaml", "utf8");

describe("the Render blueprint", () => {
  it("keeps the database on a disk, in one file, and does not use Turso", () => {
    expect(yaml).toMatch(/mountPath: \/var\/data/);
    expect(yaml).toMatch(/key: LOKI_DB_PATH\n\s+value: \/var\/data\/loki\.db/);
    expect(yaml).toMatch(/key: LOKI_SHARED_DB\n\s+value: "1"/);
    expect(yaml.replace(/#.*$/gm, "")).not.toMatch(/TURSO/);
  });
  it("asks for every secret instead of holding one", () => {
    for (const key of ["CLERK_SECRET_KEY", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "ANTHROPIC_API_KEY", "EXA_API_KEY", "HEYREACH_WEBHOOK_SECRET"]) {
      expect(yaml).toMatch(new RegExp(`key: ${key}\\n\\s+sync: false`));
    }
    expect(yaml).not.toMatch(/eyJ|sk-/);
  });
});
