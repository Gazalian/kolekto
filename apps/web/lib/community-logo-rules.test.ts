import { describe, expect, it } from "vitest";
import { communityLogoExtension, communityLogoPathFromUrl, isCommunityLogoPath, isRenderableLogoUrl } from "./community-logo-rules.ts";

const COMMUNITY = "a9520000-0000-4000-8000-00000000000a";
const OTHER = "a9520000-0000-4000-8000-00000000000b";
const NAME = "11111111-1111-4111-8111-111111111111";

describe("community picture rules", () => {
  it("accepts exactly JPG, PNG and WebP", () => {
    expect(communityLogoExtension("image/jpeg")).toBe("jpg");
    expect(communityLogoExtension("image/png")).toBe("png");
    expect(communityLogoExtension("image/webp")).toBe("webp");
    expect(communityLogoExtension("image/gif")).toBeUndefined();
    expect(communityLogoExtension("image/svg+xml")).toBeUndefined();
  });

  it("reads the object path from this bucket's public URL only", () => {
    expect(communityLogoPathFromUrl(`https://x.supabase.co/storage/v1/object/public/community-logos/${COMMUNITY}/${NAME}.png`)).toBe(`${COMMUNITY}/${NAME}.png`);
    expect(communityLogoPathFromUrl(`https://x.supabase.co/storage/v1/object/public/profile-avatars/${COMMUNITY}/${NAME}.png`)).toBeNull();
    expect(communityLogoPathFromUrl("https://x.supabase.co/storage/v1/object/public/community-logos/")).toBeNull();
  });

  it("accepts only a server-shaped name in this community's own folder", () => {
    expect(isCommunityLogoPath(`${COMMUNITY}/${NAME}.webp`, COMMUNITY)).toBe(true);
    expect(isCommunityLogoPath(`${OTHER}/${NAME}.webp`, COMMUNITY)).toBe(false);
    expect(isCommunityLogoPath(`${COMMUNITY}/../${OTHER}/${NAME}.webp`, COMMUNITY)).toBe(false);
    expect(isCommunityLogoPath(`${COMMUNITY}/nested/${NAME}.webp`, COMMUNITY)).toBe(false);
    expect(isCommunityLogoPath(`${COMMUNITY}/logo.png`, COMMUNITY)).toBe(false);
    expect(isCommunityLogoPath(`${COMMUNITY}/${NAME}.gif`, COMMUNITY)).toBe(false);
    expect(isCommunityLogoPath(`${COMMUNITY}/${NAME}.png`, "not-a-uuid")).toBe(false);
  });

  it("renders this bucket on any host, legacy https pictures, nothing else", () => {
    expect(isRenderableLogoUrl("https://cdn.example/logo.png")).toBe(true);
    expect(isRenderableLogoUrl(`http://127.0.0.1:54321/storage/v1/object/public/community-logos/${COMMUNITY}/${NAME}.png`)).toBe(true);
    expect(isRenderableLogoUrl("http://evil.example/logo.png")).toBe(false);
    expect(isRenderableLogoUrl("http://127.0.0.1:54321/storage/v1/object/public/profile-avatars/x.png")).toBe(false);
    expect(isRenderableLogoUrl("javascript:alert(1)")).toBe(false);
    expect(isRenderableLogoUrl(null)).toBe(false);
  });
});
