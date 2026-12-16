# Accessibility Report (WCAG 2.2 AA target)

## Scope
Browser-verified on local dev (Next.js 16.3.5) using Playwright MCP + Chrome DevTools MCP. Pages: home/about/features/pricing/login/terms/privacy/projects/profile/organizations/project detail/studio/editor states.

## Findings and fixes

| ID | WCAG | Severity | Finding | Evidence | Fix | Status |
|---|---|---|---|---|---|---|
| A11Y-001 | 1.3.1 / 2.4.1 | P1 | Duplicate main landmarks (layout + page both rendered `<main>`). | Playwright DOM probe on `/`: 2 `<main>` nodes (`main-content` + child page main). | Kept single layout main; converted page roots to div. | Fixed / verified (`mains.length===1`). |
| A11Y-002 | 2.5.8 Target Size (Minimum) / 2.4.7 | P1 | Header controls and mobile nav items were below 44x44 CSS px. | Measured: theme/user 32x32, nav links ~40x20, mobile menu items 31.5px height @390px. | Added min 44px hit areas for header controls, nav links, mobile menu items/buttons. | Fixed / verified (44px measurements at 390px; 320px menu usable). |
| A11Y-003 | 4.1.2 Name/Role/Value | P2 | Icon-only project/source action buttons lacked explicit accessible names. | Source code inspection (`ExternalLink`/`Trash2` icon buttons without aria-label). | Added `aria-label` ("Open editor", "Delete project", "Open on YouTube", "Remove source", "Analyze scenes"). | Fixed in code; lint/typecheck pass. |
| A11Y-004 | 2.1.1 Keyboard | P2 | Project card was clickable by mouse only. | `Card` had `onClick` but no role/tabIndex/keyboard handler. | Added `role="link"`, `tabIndex=0`, Enter/Space key handler, focus-visible ring. | Fixed in code; verified card renders with role/tabindex in DOM. |
| A11Y-005 | 2.4.7 Focus Visible | P2 | Focus-visible rule exists globally. | `globals.css` defines `*:focus-visible { outline: 2px solid var(--color-ring); ... }`; Playwright stylesheet probe detected `:focus-visible`. | No change needed. | Verified. |
| A11Y-006 | 1.3.1 / 4.1.2 | P2 | Mobile menu has `aria-label`, `aria-expanded`, Escape handling, focus trap, inert/aria-hidden when closed. | Code inspection (Header.tsx) + Playwright open/close state. | No change needed (kept). | Verified. |

## Contrast notes (measured)

| Token/context | Ratio | AA normal text (4.5:1) | AA large/UI (3:1) | Status |
|---|---:|---:|---:|---|
| muted-foreground on background (light) | 4.55 | PASS | PASS | OK |
| muted-foreground on card (light) | 4.74 | PASS | PASS | OK |
| dark muted-foreground on dark bg | 4.99 | PASS | PASS | OK |
| dark muted-foreground on dark card | 4.40 | FAIL (borderline) | PASS | Needs design token follow-up |
| primary on white/bg (light) | 3.85 / 3.69 | FAIL | PASS | Use for large text/icons/buttons with care; normal text needs darker shade |
| accent on white (light) | 2.54 | FAIL | FAIL | Do not use as normal text color on white; needs token revision |
| hairline/border on bg | 1.22 / 1.56 | n/a | FAIL for required UI boundary | Decorative borders only; not relied on as sole meaning |

## Keyboard / structure checks
- Skip link present (`Skip to content` -> `#main-content`) — verified.
- Single H1 on home (`Find what viewers actually rewatch`) — verified.
- Images inspected had alt attributes (no missing-alt images found on audited pages).
- Forms: login/signup inputs have associated labels (`htmlFor/id`), `required`/`type`/`autocomplete` set; error message uses `role="alert"`.
- Dialog/menu semantics in header: `aria-haspopup`, `aria-expanded`, `role="menu"/"menuitem"`.

## Not tested / limitations
- No full screen-reader (NVDA/VoiceOver) manual pass; semantics verified via DOM/ARIA inspection.
- Studio/editor populated interactive controls not fully exercised (no processed clip data in local env).
- Color-contrast audit was token-level sampling, not every rendered text node.
