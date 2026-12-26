import { notFound } from "next/navigation";

/**
 * Unmatched paths under a locale render `[locale]/not-found.tsx` inside the
 * localized layout (with the correct `lang`/`dir`) instead of Next's built-in.
 */
export default function CatchAllPage() {
  notFound();
}
