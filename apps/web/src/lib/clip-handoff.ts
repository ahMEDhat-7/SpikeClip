/**
 * URL handoff resolution for the editor (B5).
 *
 * The project page pushes `?clipId=`. A `sceneId` resolves to the clip made
 * from that moment. Only a bare editor URL (no params) falls back to the
 * first clip — an explicit id that matches nothing returns `undefined`, so
 * the editor says so instead of silently opening a different clip.
 */

interface ClipRef {
  readonly id: string;
  readonly sceneId: string;
}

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
  if (clipIdParam === null && sceneIdParam === null) return clips[0]?.id;
  return undefined;
}
