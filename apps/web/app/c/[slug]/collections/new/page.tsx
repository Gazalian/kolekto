import type { Community, MemberGroup } from "@kolekto/db";
import { notFound, redirect } from "next/navigation";
import { getCommunityAccess, hasPermission } from "../../../../../lib/permissions.ts";
import { createClient } from "../../../../../lib/supabase/server.ts";
import { CannotCreate } from "./CannotCreate.tsx";
import { loadExistingDraft } from "./load-draft.ts";
import { NewCollectionForm } from "./NewCollectionForm.tsx";

export const metadata = { title: "New collection" };

export default async function NewCollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ draft?: string | string[] }>;
}) {
  const { slug } = await params;
  const supabase = await createClient();

  const { data: community } = await supabase.from("communities").select("*").eq("slug", slug).maybeSingle();
  if (!community) notFound();
  const c = community as Community;

  // UI-level only, as everywhere else: app.create_collection re-checks
  // collection.draft whatever this decides (ADR 0008). A missing permission
  // is said in words (session 87), not a silent redirect to the list.
  const access = await getCommunityAccess(c.id);
  if (!hasPermission(access, "collection.draft")) return <CannotCreate slug={slug} />;

  // Session 87: once the wizard has created its draft it records it in the
  // address (`?draft=<slug>`, by history.replaceState — no navigation), so a
  // refresh reopens THAT draft instead of a blank wizard. The same component
  // stays mounted while the wizard runs, so this never resets what is typed.
  const rawDraft = (await searchParams).draft;
  const draftSlug = typeof rawDraft === "string" && /^[a-z0-9-]{1,120}$/.test(rawDraft) ? rawDraft : null;
  const loaded = draftSlug ? await loadExistingDraft(supabase, c.id, draftSlug) : null;
  if (loaded?.kind === "not_draft") redirect(`/c/${slug}/collections/${draftSlug}`);
  const existing = loaded?.kind === "draft" ? loaded.existing : undefined;

  const [{ count: memberCount }, { data: groups }] = await Promise.all([
    supabase.from("members").select("id", { count: "exact", head: true }).eq("community_id", c.id),
    supabase
      .from("member_groups")
      .select("*")
      .eq("community_id", c.id)
      .is("archived_at", null)
      .order("sort_order"),
  ]);

  return (
    <NewCollectionForm
      slug={slug}
      communityId={c.id}
      memberCount={memberCount ?? 0}
      groups={(groups ?? []) as MemberGroup[]}
      // M7.7 §9: the reference step is an owner/admin decision, so a treasurer
      // drafting a collection is shown what it is rather than a control they
      // cannot use. `app.set_collection_code_settings` re-checks it regardless
      // (ADR 0008).
      canConfigureCodes={hasPermission(access, "collection.configure_codes")}
      existing={existing}
    />
  );
}
