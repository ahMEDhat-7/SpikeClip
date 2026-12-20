import { resolveClipId } from "@/lib/clip-handoff";

/**
 * S-C (C4) — URL handoff resolution for the editor. The project page used to
 * push `?sceneId=` while the editor only read `clipId`, so "Open editor" from
 * a scene silently opened `clips[0]`.
 */

const clips = [
  { id: "clip-a", sceneId: "scene-1" },
  { id: "clip-b", sceneId: "scene-2" },
];

describe("resolveClipId (S-C C4)", () => {
  it("prefers an explicit clipId when it exists", () => {
    expect(resolveClipId(clips, "clip-b", "scene-1")).toBe("clip-b");
  });

  it("ignores a clipId that is not in the list (stale URL)", () => {
    expect(resolveClipId(clips, "clip-gone", "scene-2")).toBe("clip-b");
  });

  it("resolves sceneId to the clip generated from that scene", () => {
    expect(resolveClipId(clips, null, "scene-2")).toBe("clip-b");
  });

  it("falls back to the first clip when neither param matches", () => {
    expect(resolveClipId(clips, null, null)).toBe("clip-a");
    expect(resolveClipId(clips, "clip-gone", "scene-gone")).toBe("clip-a");
  });

  it("returns undefined when there are no clips", () => {
    expect(resolveClipId([], null, null)).toBeUndefined();
  });
});
