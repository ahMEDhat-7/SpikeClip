/**
 * Typed filter plan (v2.2 §8.3).
 *
 * The plan is the ONLY representation of render intent that crosses the
 * compiler boundary: `CompileResult` carries it alongside the argv so
 * golden tests can assert both. There is no public `filterComplex`
 * string (B-07, CP-31) — only the compiler converts these nodes to a
 * filtergraph string, internally.
 *
 * Pure module (PROP-01): no I/O, no encoder knowledge beyond the node
 * shapes fixed by the spec.
 */
export type FilterNode =
  | { readonly kind: "trim"; readonly startMs: number; readonly endMs: number }
  | { readonly kind: "setpts" }
  | { readonly kind: "crop"; readonly w: number; readonly h: number; readonly x: number; readonly y: number }
  | {
      readonly kind: "scale";
      readonly w: number;
      readonly h: number;
      readonly mode: "force_original_aspect_ratio=increase";
    }
  | { readonly kind: "pad"; readonly w: number; readonly h: number }
  | { readonly kind: "ass"; readonly path: string }
  | { readonly kind: "volume"; readonly gainDb: number; readonly muted: boolean }
  | { readonly kind: "anullsrc" }
  /** Reserved; emits nothing in M1 (D6). */
  | { readonly kind: "concat" };

export type FilterNodeKind = FilterNode["kind"];
