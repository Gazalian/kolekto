import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { accessSummary, groupPermissions, OFFICIAL_PERMISSION_GROUPS, permissionLabel } from "./official-permissions.ts";

const MIGRATION = fileURLToPath(new URL("../../../supabase/migrations/20261208100100_official_access_permissions.sql", import.meta.url));

/** The grantable keys and owner-only keys as the migration declares them. */
function migrationLists(): { delegable: string[]; ownerOnly: string[] } {
  const sql = readFileSync(MIGRATION, "utf8");
  const block = (marker: string) => {
    const at = sql.indexOf(marker);
    const open = sql.indexOf("(", sql.indexOf("where key in", at));
    const close = sql.indexOf(");", open);
    return [...sql.slice(open, close).matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]!).sort();
  };
  return { delegable: block("set delegable = true"), ownerOnly: block("set owner_grant_only = true") };
}

const catalogue = OFFICIAL_PERMISSION_GROUPS.flatMap((g) => g.permissions);

describe("official permission catalogue", () => {
  it("lists exactly the permissions the database makes grantable — nothing extra, nothing hidden", () => {
    expect(catalogue.map((p) => p.key).sort()).toEqual(migrationLists().delegable);
  });

  it("marks as owner-only exactly what the database restricts to owners", () => {
    expect(catalogue.filter((p) => p.ownerOnly).map((p) => p.key).sort()).toEqual(migrationLists().ownerOnly);
  });

  it("has no duplicate keys", () => {
    expect(new Set(catalogue.map((p) => p.key)).size).toBe(catalogue.length);
  });

  it("groups keys in catalogue order and never hides an unknown key", () => {
    const grouped = groupPermissions(["member.create", "collection.draft", "mystery.power"]);
    expect(grouped.map((g) => g.group.title)).toEqual(["Collections", "Members and contributors", "Other"]);
    expect(grouped.at(-1)?.keys).toEqual(["mystery.power"]);
    expect(permissionLabel("mystery.power")).toBe("mystery.power");
  });

  it("summarises access per group, and says so when there is none", () => {
    expect(accessSummary([])).toBe("No access yet");
    expect(accessSummary(null)).toBe("");
    expect(accessSummary(["collection.draft", "collection.publish", "balance.view"])).toBe("Collections (2) · Money and withdrawals (1)");
  });
});
