/**
 * S-C (C4) — URL handoff resolution for the editor.
 *
 * The project page pushes `?clipId=` when the scene already has a clip and
 * `?sceneId=` otherwise; without this resolution "Open editor" from a scene
 * silently opened `clips[0]`.
 */

interface ClipRef {
  readonly id: string;
  readonly sceneId: string;
}

/**
 * Resolve the clip to open: an explicit `clipId` wins, then a `sceneId`
 * (the clip generated from that scene), then the first clip.
 */
export function resolveClipId(
  clips: ReadonlyArray<ClipRef>,
  clipIdParam: string | null,
  sceneIdParam: string | null,
): string | undefined {
  if (clipIdParam !== null && clips.some((clip) => clip.id === clipIdParam)) return clipIdParam;
  if (sceneIdParam !== null) {
    const byScene = clips.find((clip) => clip.sceneId === sceneIdParam);
    if (byScene !== undefined) return byScene.id;
  }
  return clips[0]?.id;
}
