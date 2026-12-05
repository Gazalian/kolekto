import { describe, expect, it } from "vitest";
import {
  COLLECTION_IMAGE_MAX_BYTES,
  collectionImagePathFromUrl,
  collectionImageProblem,
  isCollectionImagePath,
} from "./collection-image-rules.ts";

const COMMUNITY = "a9420000-0000-4000-8000-00000000000a";
const COLLECTION = "a9460000-0000-4000-8000-000000000001";
const OTHER = "b9460000-0000-4000-8000-000000000002";

describe("collectionImageProblem", () => {
  it("accepts JPG, PNG and WebP up to 5 MB — including well over the old 1 MB action limit", () => {
    expect(collectionImageProblem({ type: "image/jpeg", size: 3 * 1024 * 1024 })).toBeNull();
    expect(collectionImageProblem({ type: "image/png", size: COLLECTION_IMAGE_MAX_BYTES })).toBeNull();
    expect(collectionImageProblem({ type: "image/webp", size: 1 })).toBeNull();
  });

  it("refuses other types, empty files and anything over 5 MB", () => {
    expect(collectionImageProblem({ type: "image/gif", size: 10 })).toMatch(/JPG, PNG or WebP/);
    expect(collectionImageProblem({ type: "application/pdf", size: 10 })).toMatch(/JPG, PNG or WebP/);
    expect(collectionImageProblem({ type: "image/jpeg", size: 0 })).toMatch(/empty/);
    expect(collectionImageProblem({ type: "image/jpeg", size: COLLECTION_IMAGE_MAX_BYTES + 1 })).toMatch(/5 MB/);
  });
});

describe("collectionImagePathFromUrl", () => {
  it("extracts the object path from this bucket's public URL", () => {
    expect(
      collectionImagePathFromUrl(`http://127.0.0.1:54321/storage/v1/object/public/collection-covers/${COMMUNITY}/x.jpg`),
    ).toBe(`${COMMUNITY}/x.jpg`);
  });

  it("refuses another bucket, a non-URL and over-long input", () => {
    expect(collectionImagePathFromUrl("https://x/storage/v1/object/public/avatars/a.jpg")).toBeNull();
    expect(collectionImagePathFromUrl("not a url")).toBeNull();
    expect(collectionImagePathFromUrl(`https://x/storage/v1/object/public/collection-covers/${"a".repeat(600)}`)).toBeNull();
  });
});

describe("isCollectionImagePath", () => {
  const gallery = `${COMMUNITY}/${COLLECTION}/gallery/1796467654468-1a2b3c4d.jpg`;

  it("accepts a gallery image in this collection's own gallery folder", () => {
    expect(isCollectionImagePath(gallery, COMMUNITY, COLLECTION, "gallery")).toBe(true);
    // Names produced before session 87 (6 base-36 characters) still pass.
    expect(isCollectionImagePath(`${COMMUNITY}/${COLLECTION}/gallery/1796467654468-k7m2qx.webp`, COMMUNITY, COLLECTION, "gallery")).toBe(true);
  });

  it("accepts a cover, old name or new, directly in the collection folder", () => {
    expect(isCollectionImagePath(`${COMMUNITY}/${COLLECTION}/1796467654468.png`, COMMUNITY, COLLECTION, "cover")).toBe(true);
    expect(isCollectionImagePath(`${COMMUNITY}/${COLLECTION}/1796467654468-1a2b3c4d.png`, COMMUNITY, COLLECTION, "cover")).toBe(true);
  });

  it("refuses another collection's folder — the cross-organiser case", () => {
    expect(isCollectionImagePath(gallery, COMMUNITY, OTHER, "gallery")).toBe(false);
    expect(isCollectionImagePath(gallery.replace(COMMUNITY, OTHER), COMMUNITY, COLLECTION, "gallery")).toBe(false);
  });

  it("refuses traversal, extra folders, wrong kinds and odd names", () => {
    expect(isCollectionImagePath(`${COMMUNITY}/${COLLECTION}/gallery/../../${OTHER}/1796467654468.jpg`, COMMUNITY, COLLECTION, "gallery")).toBe(false);
    expect(isCollectionImagePath(`${COMMUNITY}/${COLLECTION}/gallery/sub/1796467654468.jpg`, COMMUNITY, COLLECTION, "gallery")).toBe(false);
    expect(isCollectionImagePath(gallery, COMMUNITY, COLLECTION, "cover")).toBe(false);
    expect(isCollectionImagePath(`${COMMUNITY}/${COLLECTION}/gallery/photo.jpg`, COMMUNITY, COLLECTION, "gallery")).toBe(false);
    expect(isCollectionImagePath(`${COMMUNITY}/${COLLECTION}/gallery/1796467654468.svg`, COMMUNITY, COLLECTION, "gallery")).toBe(false);
    expect(isCollectionImagePath(gallery, "not-a-uuid", COLLECTION, "gallery")).toBe(false);
  });
});
