import type { Community, MemberGroup } from "@kolekto/db";
import { notFound, redirect } from "next/navigation";
import { getCommunityAccess, hasPermission } from "../../../../../../lib/permissions.ts";
import { createClient } from "../../../../../../lib/supabase/server.ts";
import { NewCollectionForm } from "../../new/NewCollectionForm.tsx";
import { CannotCreate } from "../../new/CannotCreate.tsx";
import { loadExistingDraft } from "../../new/load-draft.ts";

export const metadata = { title: "Continue draft" };

/**
 * Picking a draft back up (M7.6 part A4).
 *
 * "A host should be able to start creating a collection, close the browser,
 * return later, and continue from substantially the same point without losing
 * completed work."
 *
 * There is no saved wizard state anywhere, and there should not be: the draft
 * IS the state. Every step of the wizard writes real rows — the collection,
 * its options, its items, its event, its audience, its questions — so
 * reopening it is a matter of reading those rows back and handing them to the
 * same form (`loadExistingDraft`, shared with `/new?draft=` since session 87).
 * The only thing that could not be derived from them is which step the
 * organiser had reached, which is why `collections.draft_step` exists.
 *
 * WHICH FLOW. The wizard's flows are presets over the configuration axes, not
 * a column (there is no collection_type — ADR 0013). Reopening one means
 * finding the preset that matches what the rows say, which is what
 * `flowKeyFor` does. It never GUESSES the collection into a different shape.
 *
 * Only a draft. A published collection is edited from its Settings tab, where
 * every change is a deliberate one against something people can already see.
 */
export default async function ContinueDraftPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; collectionSlug: string }>;
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const { slug, collectionSlug } = await params;
  // "Continue editing" from the draft page names the section a publish
  // problem points at; the form opens on the step that asks for it.
  const rawSection = (await searchParams).section;
  const focusSection = typeof rawSection === "string" && /^[a-z]{1,20}$/.test(rawSection) ? rawSection : undefined;
  const supabase = await createClient();

  const { data: community } = await supabase.from("communities").select("*").eq("slug", slug).maybeSingle();
  if (!community) notFound();
  const c = community as Community;

  // Session 87: a missing permission is said in words, not a silent redirect
  // to the collections list.
  const access = await getCommunityAccess(c.id);
  if (!hasPermission(access, "collection.draft")) return <CannotCreate slug={slug} />;

  // RLS decides whether this caller sees the row at all; a collection in
  // someone else's community resolves to nothing, which is indistinguishable
  // from not existing (SEC-18).
  const loaded = await loadExistingDraft(supabase, c.id, collectionSlug);
  if (loaded.kind === "not_found") notFound();
  if (loaded.kind === "not_draft") redirect(`/c/${slug}/collections/${collectionSlug}`);

  const [{ data: groups }, { count: memberCount }] = await Promise.all([
    supabase.from("member_groups").select("*").eq("community_id", c.id).is("archived_at", null).order("sort_order"),
    supabase.from("members").select("id", { count: "exact", head: true }).eq("community_id", c.id),
  ]);

  return (
    <NewCollectionForm
      slug={slug}
      communityId={c.id}
      memberCount={memberCount ?? 0}
      groups={(groups ?? []) as MemberGroup[]}
      canConfigureCodes={hasPermission(access, "collection.configure_codes")}
      existing={loaded.existing}
      focusSection={focusSection}
    />
  );
}
