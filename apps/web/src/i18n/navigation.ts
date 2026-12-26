import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

/**
 * Locale-aware replacements for Next.js navigation. `usePathname()` returns the
 * pathname without the locale prefix; `<Link locale="ar">` keeps the current
 * locale unless told otherwise, and `useRouter()` keeps it for push/replace.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
