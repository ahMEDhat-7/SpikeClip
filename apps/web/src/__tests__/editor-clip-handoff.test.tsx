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

  it("falls back to the first clip only for a bare editor URL", () => {
    expect(resolveClipId(clips, null, null)).toBe("clip-a");
  });

  it("never opens a different clip for an explicit id that matches nothing", () => {
    expect(resolveClipId(clips, "clip-gone", "scene-gone")).toBeUndefined();
    expect(resolveClipId(clips, "clip-gone", null)).toBeUndefined();
    expect(resolveClipId(clips, null, "scene-gone")).toBeUndefined();
  });

  it("returns undefined when there are no clips", () => {
    expect(resolveClipId([], null, null)).toBeUndefined();
  });
});
