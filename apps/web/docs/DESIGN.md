---
version: v2
name: Replay Heat
description: SpikeClip's warm, editorial design system for heat-guided vertical clip production. Calm warm neutrals, a single crimson action colour, heat colour reserved for data, and Arabic/RTL as a first-class layout requirement. Implemented in apps/web/src/app/globals.css (Phase 1).
---

# Replay Heat v2 — SpikeClip Design System

This document is the source of truth for the web design system implemented in
`apps/web`. Tokens live in `src/app/globals.css`; reusable primitives live in
`src/components/ui/`; shared chrome lives in
`src/presentation/components/layout/`. Tests in `src/__tests__/` enforce the
token vocabulary and RTL rules in CI.

> **Status.** Phases 1–4 are implemented: tokens, typography utilities,
> logical-property migration, `next-intl` routing, shared chrome translation,
> the `Skeleton`, `EmptyState`, `SegmentedControl` and `Tabs` primitives, the
> full-bleed heat-curve hero with `data-hero="dark"`, bilingual public pages
> (home, features, pricing, about, login, privacy, terms), `plans.ts` as the
> single source for plan limits and prices, the bilingual workspace (projects,
> project detail, editor, organizations, invite, profile, error and not-found
> pages) with profile language preference persisted on `User` and a shared
> `workspace` message namespace, and the legacy OpenReel studio/dev-preview
> trees removed. The `global-error` fallback and every nested route error
> boundary follow the active locale, and UI ARIA labels/placeholders/titles are
> translated through the catalogue (no hardcoded literals).

## 1. Principles

1. **Calm canvas, one hot action.** Warm paper neutrals carry almost every
   surface. Crimson (`primary`) is the only hot colour and is reserved for the
   primary action, selection accents and the playhead in a view.
2. **Heat is data, not decoration.** The five-step heat ramp scores engagement
   curves, chips and discovery evidence. It never styles navigation, cards or
   generic emphasis.
3. **Editorial confidence.** Strong display type, generous whitespace and
   hairline structure replace decorative glows, glassmorphism and gradient
   tricks (all removed in Phase 1).
4. **Bilingual by construction.** Every layout uses logical properties
   (`ms`/`me`, `ps`/`pe`, `start`/`end`, `text-start`/`text-end`) so Arabic RTL
   and English LTR share one implementation.
5. **Touch first.** Interactive targets are at least 44 px on mobile and remain
   keyboard accessible with visible focus rings.
6. **Deterministic motion.** Short, purposeful transitions; animation collapses
   to a static state under `prefers-reduced-motion`.

## 2. Colour tokens

All colours are defined in `@theme` inside `src/app/globals.css` and exposed
as Tailwind utilities (`bg-background`, `text-foreground`, `border-hairline`,
`bg-heat-2`, `text-hero-fg`, …). Dark values override the same semantic names
under `.dark`.

### 2.1 Semantic surfaces and actions

| Token | Light | Dark | Role |
|---|---|---|---|
| `background` | `hsl(40 20% 98%)` | `hsl(240 15% 6%)` | Page canvas |
| `foreground` | `hsl(24 10% 10%)` | `hsl(0 0% 95%)` | Primary text/icon ink |
| `card` / `surface-card` | `#fff` | `hsl(240 12% 10%)` | Raised card surface |
| `surface` | `hsl(40 15% 96%)` | `hsl(240 12% 9%)` | Quiet inset surface (segmented control, skeleton) |
| `surface-hover` / `surface-active` | warm neutrals | dark neutrals | Hover and pressed surfaces |
| `muted` / `muted-foreground` | warm neutral | dark neutral | Secondary text and muted fills |
| `primary` | `hsl(350 78% 46%)` | `hsl(350 78% 50%)` | Primary action, active indicator, playhead |
| `primary-text` | `hsl(350 78% 42%)` | `hsl(350 85% 66%)` | Text-on-canvas accent (contrast-safe) |
| `destructive` / `danger` | crimson red | bright red | Destructive action / errors |
| `success`, `warning`, `info` | green, amber, blue | tuned for dark | Status, always paired with icon + label |
| `border` / `hairline` / `hairline-strong` | warm hairline ramp | dark hairline ramp | Dividers, card borders |
| `input` / `ring` | neutral / crimson | neutral / bright crimson | Form borders and focus ring |
| `secondary`, `accent` | neutral surfaces | neutral surfaces | Neutral interactive fills (not a second brand colour) |

### 2.2 Heat, production phases and special surfaces

| Token | Value (light) | Role |
|---|---|---|
| `heat-0` … `heat-4` | neutral grey → amber → gold → orange → crimson | Engagement heat curves, charts, heat chips, evidence badges |
| `heat-chip-1` / `heat-chip-2` | dark amber / dark orange (`38 85% 38%`, `30 90% 40%`) | Chip-safe heat fills with white text at ≥ 4.5:1 |
| `stage-understand` | blue `214 45% 55%` | Pipeline stage: understanding |
| `stage-discover` | amber `36 80% 48%` | Pipeline stage: discovery |
| `stage-compose` | crimson `350 70% 52%` | Pipeline stage: composition |
| `stage-deliver` | green `152 45% 38%` | Pipeline stage: delivery |
| `overlay` | `hsl(240 20% 4% / 0.6)` | Modal/sheet scrims |
| `selection` | `color-mix(in srgb, var(--color-primary) 18%, transparent)` | Text/region selection |
| `hero-bg` / `hero-fg` / `hero-muted` | `hsl(24 14% 6%)`, `hsl(30 20% 96%)`, `hsl(30 8% 70%)` | Dark "screening room" hero canvas and type |
| `scrim-video` | top transparent → `black/85%` gradient | Caption/video overlay scrim (`.scrim-video`) |

Legacy `timeline-*` colour aliases were removed in Phase 1. Stage visuals use
`stage-*`; data visuals use `heat-*`.

## 3. Typography

### 3.1 Families

| Token | Stack | Usage |
|---|---|---|
| `--font-sans` | Inter (`--font-inter`), system UI | Body and default UI |
| `--font-display` | `var(--font-sans)` | Display headings and marketing type |
| `--font-arabic` | Noto Sans Arabic (`--font-noto-arabic`), Inter fallback | Arabic UI via `:lang(ar)`, `[dir="rtl"]` and `.font-arabic` |
| `--font-mono` | JetBrains Mono (`--font-jetbrains`) | Timecodes, identifiers, technical labels |

**D2 decision:** no licensed display face is bundled. `--font-display` resolves
to the Inter stack until a display family is approved; switching families is a
one-token change.

### 3.2 Scale (Latin)

Implemented as utility classes in `@layer utilities` so they compose with
Tailwind. Sizes step at 375 / 768 / 1280 px.

| Class | Mobile | Tablet (≥768) | Desktop (≥1280) | Weight | Line height | Tracking |
|---|---|---|---|---|---|---|
| `text-display-hero` | 44 px | 64 px | 88 px | 650 | 1 | -0.04em |
| `text-display-xl` | 40 px | 52 px | 64 px | 600 | 1.05 | -0.035em |
| `text-display-l` | 30 px | 36 px | 44 px | 600 | 1.1 | -0.03em |
| `text-h1` | 24 px | 28 px | 30 px | 600 | 1.2 | -0.02em |
| `text-h2` | 18 px | 18 px | 18 px | 600 | 1.35 | -0.01em |
| `text-h3` | 15 px | 16 px | 16 px | 600 | 1.4 | -0.005em |
| `text-body-l` | 17 px | 18 px | 20 px | 400 | 1.6 | -0.01em |
| `text-body` | 15 px | 15 px | 15 px | 400 | 1.55 | 0 |
| `text-small` | 13 px | 13 px | 13 px | 400 | 1.45 | 0 |
| `text-caption` | 12 px | 12 px | 12 px | 500 | 1.4 | 0.01em |
| `text-overline` | 11 px | 11 px | 11 px | 600 | 1.3 | 0.08em (uppercase) |
| `text-timecode` | 12 px mono | 12 px | 12 px | 500 | 1 | tabular-nums |

The old arbitrary `text-[7px]`–`text-[10px]` sizes were removed; text below
12 px uses `text-caption` (11 px overline/technical labels remain via
`text-[11px]` token only where already present). A design-lint test rejects
`text-[≤10px]` arbitrary sizes.

### 3.3 Arabic typography rules

Applied automatically through `:lang(ar)` and `[dir="rtl"]`:

- **One display step smaller:** Display Hero 40 / 56 / 76 px (vs 44 / 64 / 88);
  Display XL 36 / 46 / 56 px (vs 40 / 52 / 64).
- **Taller leading:** display 1.15–1.25; body-l 1.8; body 1.75; small 1.65;
  caption 1.55; h1 1.35; h2 1.5; h3 1.55.
- **No negative tracking** and **no uppercase** on overlines (Arabic is
  unconnected by letter-spacing and has no case).
- **Heavier headings:** display and heading classes use weight 700 in Arabic
  where Latin uses 600.
- Noto Sans Arabic is primary; Latin runs inside Arabic fall back to Inter
  through the font stack.

Numbers, scores, timecodes and prices always use Latin digits
(`numberingSystem: "latn"`), including in Arabic (`src/i18n/format.ts`).

## 4. Spacing, radius, elevation and motion

### 4.1 Spacing

- 4 px base unit; Tailwind spacing scale.
- Section rhythm via `--spacing-section`: 64 px mobile, 80 px tablet (≥768),
  96 px desktop (≥1024).
- Content container: `.container` max-width 1200 px with horizontal padding
  `px-4 sm:px-6`.
- Header occupies 56 px mobile / 64 px desktop; marketing `main` reserves
  `pt-18 md:pt-20` (72 / 80 px) so content never hides under the fixed bar.

### 4.2 Radius

| Token | Value | Usage |
|---|---|---|
| `--radius-xs` | 6 px (0.375rem) | Chips inside cards, timeline blocks |
| `--radius-sm` | 8 px | Inputs, small buttons, menu items |
| `--radius-md` | 12 px | Buttons, tabs/segmented control, list rows |
| `--radius-lg` | 16 px | Cards, panels, moment cards |
| `--radius-xl` | 24 px | Sheets, dialogs, marketing frames |
| `--radius-phone` | 36 px | Phone-frame preview outer edge |
| `--radius-pill` | 9999 px | Status chips/avatars only |

### 4.3 Elevation

| Token | Light | Dark |
|---|---|---|
| `shadow-e1` | `0 1px 2px hsl(24 10% 10% / .06)` | black 12% + white/6% inner border |
| `shadow-e2` | `0 8px 24px hsl(24 10% 10% / .10)` | black 20% + inner border |
| `shadow-e3` | `0 24px 64px hsl(24 10% 10% / .18)` | black 36% + inner border |

Most cards stay flat with a hairline border; elevation is reserved for menus,
popovers, dialogs and the active segment/tab.

### 4.4 Motion

| Token | Value | Usage |
|---|---|---|
| `--motion-fast` | 120 ms | Hover/pressed colour changes |
| `--motion-base` | 200 ms | Header state, control transitions |
| `--motion-slow` | 320 ms | Larger surface transitions |
| `--motion-signature` | 1100 ms | Hero heat curve draw (`.heat-draw`) |
| `--ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Default easing |
| `--ease-emphasized` | `cubic-bezier(0.16, 1, 0.3, 1)` | Entrances/emphasis |

- `.scroll-reveal`: 12 px rise, 240 ms ease-out, once.
- `.skeleton-shimmer`: 1.2 s linear loop.
- `prefers-reduced-motion: reduce` disables animations, transitions, smooth
  scroll and reveals; skeletons become static.

## 5. Components

### 5.1 Button (`src/components/ui/button.tsx`) — D5

Every button is at least 44 px tall (or 36 px desktop-only compact sizes) and
uses `rounded-md` unless overridden. Icons inherit 16 px sizing via
`[&_svg]:size-4`.

| Size | Mobile | Desktop (≥768) | Padding | Type |
|---|---|---|---|---|
| `sm` | 44 px | 36 px | `px-3` | 13 px / medium, radius sm |
| `default` (`md`) | 44 px | 44 px | `px-4` | 14 px / medium, radius md (12) |
| `lg` | 48 px | 48 px | `px-6` | 15 px / semibold |
| `xl` | 56 px | 56 px | `px-8` | 16 px / semibold, radius lg (16), 18 px icons |
| `icon` | 44 × 44 | 44 × 44 | — | square icon |
| `icon-sm` | 44 × 44 | 36 × 36 | — | compact desktop icon |

Variants: `default`/`primary` (crimson fill), `outline` and `secondary`
(surface/card + hairline-strong), `ghost` (quiet hover surface), `destructive`/
`danger`, `link`. Retired variants (`pill`, `ghost-primary`,
`outline-hairline`, `download`) were removed in Phase 1.

`loading` disables the button, sets `aria-busy="true"` and shows a spinner
while keeping the label visible.

### 5.2 Header and shared chrome (`layout/`) — D1

- **Header** is `fixed inset-x-0 top-0 z-50`, height 56 px mobile / 64 px
  desktop, container aligned with page width.
- **Default state:** translucent canvas `bg-background/80` with
  `backdrop-blur-[16px] backdrop-saturate-[1.8]` so page content never scrolls
  legibly underneath. A hairline border appears after 8 px of scroll
  (`data-scrolled="true"`); at the top the border is transparent.
- **Over-hero state:** when an element with `data-hero="dark"` intersects the
  viewport (detected with `IntersectionObserver`, root margin `-64px 0 0 0`),
  the header becomes transparent with `text-hero-fg` / `text-hero-muted` text
  (`data-over-hero="true"`). The Phase 2 full-bleed hero will set that
  attribute.
- **Navigation:** Features / Pricing / About, plus Projects when signed in.
  Active links show a 2 px crimson underline.
- **Language switch:** `LocaleSwitcher` is a 44 px ghost icon button showing
  `EN` / `ع` that opens a menu of supported locales, preserving the current
  locale-free path and query string, with `aria-haspopup`, `aria-expanded`,
  radio semantics and Escape/outside-click dismissal.
- **Auth actions:** Sign In (ghost) and Sign Up (primary) or an avatar menu
  with plan usage, Projects, Organizations, Profile, Upgrade and Sign Out.
- **Mobile:** full-height sheet below the header with focus loop, Escape to
  close, focus restore and ≥ 56 px rows.
- **`SiteChrome`:** chooses `AppShell` for `/projects`, `/organizations` and
  `/profile` (on the locale-stripped route) and marketing header/footer for
  everything else.
- **Footer:** 4-column grid collapsing to 2 columns, localized copy and links,
  44 px link rows.

`CursorCircle` (the old custom cursor) and the undefined `editorial-header`
CSS class were removed.

### 5.3 Selection controls

- **`SegmentedControl`** (`src/components/ui/segmented-control.tsx`):
  `role="radiogroup"` with `role="radio"` buttons, roving tab index, arrow
  keys / Home / End skipping disabled options, click selection. Container is
  44 px mobile / 36 px desktop, padding 4 px, radius 12; active segment uses
  `bg-card` + `shadow-e1`.
- **`Tabs`** (`src/components/ui/tabs.tsx`, Radix Tabs): `Tabs`, `TabsList`,
  `TabsTrigger`, `TabsContent` with shared dimensions and active card surface.
  Keyboard arrow navigation and ARIA wiring come from Radix.

### 5.4 Feedback and empty states

- **`Skeleton`** (`src/components/ui/skeleton.tsx`): `aria-hidden` placeholder
  using `.skeleton-shimmer` and radius `md`; mirror the final layout rather than
  approximating it with a spinner.
- **`EmptyState`** (`src/components/ui/empty-state.tsx`): 48 px icon tile with
  `primary/10` background, 18/600 title, 15 px muted next-step guidance (max
  44 ch), one primary action and an optional secondary action.
- **`Sheet`** (`src/components/ui/sheet.tsx`): logical `end-0` side sheet with
  `border-s`, 45% black scrim, Escape close, focus restore and body scroll
  lock.
- Status is always communicated with icon + word + colour, never colour alone.

## 6. Localization and RTL architecture

- **Library:** `next-intl` v4 (`src/i18n/routing.ts`, `navigation.ts`,
  `request.ts`, `format.ts`; messages in `apps/web/messages/{en,ar}.json`).
- **Locales:** `en` (default, unprefixed `/…`) and `ar` (`/ar/…`), configured
  with `localePrefix: "as-needed"`. `/en/...` redirects to the unprefixed path.
- **Routes:** every page lives under `src/app/[locale]/`; `api/`,
  `global-error.tsx`, `robots.ts`, `sitemap.ts` remain outside. The root
  layout is `src/app/[locale]/layout.tsx`, validating the locale with
  `hasLocale`, enabling static rendering with `setRequestLocale`, and
  rendering `<html lang={locale} dir={rtl|ltr}>`, localized metadata with
  `hreflang` alternates (`en`, `ar`, `x-default`), JSON-LD and
  `NextIntlClientProvider`.
- **Locale detection order:** URL prefix → `NEXT_LOCALE` cookie → profile
  language (`User.preferredLocale`, seeded into `NEXT_LOCALE` by `useAuth`
  only when no cookie exists) → `Accept-Language` → `en`. The profile screen
  saves the preference via `PATCH /api/v1/me` and switches locale immediately.
- **Proxy (`src/proxy.ts`, Next 16 replacement for `middleware.ts`):**
  1. `next-intl` middleware negotiates/rewrites locale and its redirects are
     returned untouched.
  2. Auth gate checks `/profile`, `/projects` and `/organizations` on the
     locale-stripped path. Anonymous requests redirect to `/login` or
     `/ar/login` with a sanitized same-origin `callbackUrl` that preserves the
     localized pathname and query string (fallback `/projects` or
     `/ar/projects`). Matcher excludes `api`, `_next`, `_vercel` and
     static-file paths.
- **Links:** all internal links in localized chrome use `Link`,
  `usePathname` and `useRouter` from `@/i18n/navigation`; never `next/link` or
  `next/navigation` for locale-aware chrome. `usePathname()` returns the path
  without the locale prefix so `SiteChrome` and active-link checks are shared.
- **Message catalogues:** `common`, `nav`, `footer`, `meta`, public page
  namespaces (`home`, `faq`, `featuresPage`, `aboutPage`, `pricingPage`,
  `login`, `legal`) and `workspace` (shell, projects, sources, moments,
  pipeline, settings, usage, packages, editor, organizations, invite, profile,
  audit, statuses, phases, errors, 404). `en.json` and `ar.json` must have
  identical keys and ICU placeholders (enforced by `i18n-key-parity.test.ts`).
- **No-literal audit:** chrome, workspace, public pages, error boundaries and
  UI primitives use `useTranslations` (or accept localized labels such as
  `Sheet.closeLabel`) and contain no hardcoded `aria-label`, `placeholder` or
  `title` strings (`i18n-chrome.test.ts`, `phase3-workspace.test.tsx`,
  `phase4-cleanup.test.ts`). The project has no ESLint setup, so the design/i18n
  rules are enforced as Jest tests in CI.
- **Formatting:** `formatNumber`, `formatDate`, `formatRelativeTime` in
  `src/i18n/format.ts` always use Latin digits, with Arabic month/relative
  wording for `ar`.
- **Translation scope:** shared chrome (Header, Footer, LocaleSwitcher, skip
  link, metadata), the public surface (home, features, pricing, about, login,
  privacy, terms) and the workspace surface (projects, project detail, editor,
  organizations, invite, profile, error/not-found and all workspace components)
  are bilingual in `en` and `ar`. Status pills, phase/stage labels, clip names
  and role/plan labels localize through `workspace.status`,
  `workspace.phases`, `useWorkspaceLabels()` and `statusTranslationKey()`,
  keeping English `lib` helpers as fallbacks for non-UI callers and tests. The
  `/ar` layout sets `lang="ar"` `dir="rtl"`.
- **Public page plan data:** `src/lib/plans.ts` re-exports `PLAN_LIMITS` from
  `@spikeclip/shared` and holds `PLAN_PRICES`/`PLAN_ORDER`. Pricing, landing
  FAQ and CTA copy interpolate limits from this module rather than hard-coding
  numbers; tests fail if limits/prices drift back into page literals.

## 7. Accessibility

- Global `:focus-visible` outline is a 2 px `ring` with 2 px offset; buttons
  also carry ring utilities.
- Skip link to `#main-content` is the first focusable element, positioned
  with logical `start-2`.
- Minimum 44 px touch targets on mobile for buttons, icon buttons, menu rows,
  language options and segmented controls.
- Dialogs/sheets/menus manage `aria-expanded`, `aria-haspopup`, `aria-modal`,
  focus entry, focus trap (mobile nav) and Escape/outside-click dismissal.
- Tabs and segmented controls expose real roles/state (`tablist`, `tab`,
  `tabpanel`, `radiogroup`, `radio`, `aria-checked`).
- `html lang` and `dir` are set per locale; Arabic headings avoid tracking and
  case transforms.
- Motion respects `prefers-reduced-motion`; no essential information is
  conveyed by animation alone.

## 8. Responsive rules

| Width | Name | Behaviour |
|---|---|---|
| < 768 px | Mobile | Single column; 44 px targets; desktop nav collapses to full-height sheet; `sm` buttons grow to 44 px; display sizes at mobile step |
| ≥ 768 px | Tablet | Two/three-column grids; desktop nav visible; compact 36 px secondary controls; section spacing 80 px |
| ≥ 1024 px | Desktop | `AppShell` sidebar replaces drawer; section spacing 96 px; h1 reaches 30 px |
| ≥ 1280 px | Wide | Display Hero 88 px (Arabic 76 px), Display XL 64 px; content stays inside 1200 px container |

Layouts never rely on fixed pixel positions that break when `dir` flips;
centering pairs (`left-1/2 -translate-x-1/2`) are the only allowed physical
direction utilities and are documented in the design lint.

## 9. Implementation map and verification

| Area | Files |
|---|---|
| Tokens, typography, utilities | `apps/web/src/app/globals.css` |
| Routing/config | `apps/web/next.config.ts`, `src/proxy.ts`, `src/i18n/{routing,navigation,request,format}.ts`, `src/lib/locale-path.ts` |
| Messages | `apps/web/messages/{en,ar}.json` |
| Locale layout | `src/app/[locale]/layout.tsx` (+ all routes under `src/app/[locale]/`) |
| Shared chrome | `src/presentation/components/layout/{Header,Footer,LocaleSwitcher,SiteChrome}.tsx` |
| Primitives | `src/components/ui/{button,skeleton,empty-state,segmented-control,tabs,badge,sheet}.tsx` |
| Workspace screens | `src/app/[locale]/{projects,organizations,profile,invite}/**`, `src/presentation/components/{app,projects,moments,clips,editor,organizations,youtube}/**` |
| Error/404 states | `src/app/[locale]/{error,not-found}.tsx`, nested `**/error.tsx`, `src/app/global-error.tsx`, `src/presentation/components/ui/error-page.tsx` |
| Design/i18n enforcement | `src/__tests__/{design-system,i18n-key-parity,i18n-format,i18n-chrome,locale-path,proxy,ui-primitives,phase3-workspace,phase4-cleanup}.test.*` |

Verification commands (run from repository root):

```bash
pnpm --filter @spikeclip/web lint
pnpm --filter @spikeclip/web test
pnpm --filter @spikeclip/web build
```

Rules enforced by tests instead of a separate linter:

- No legacy classes (`editorial-header`, `dots-bg`, `glass-nav`, `glass-card`,
  `grid-section`, `glow-*`, `gradient-text`, `bento-*`, `floating-icon`) or
  `timeline-*` colour aliases.
- No physical `ml/mr/pl/pr/left/right/border-l/border-r/rounded-l/rounded-r/
  text-left/text-right` utilities except the documented centering pair.
- No arbitrary text smaller than 11 px (`text-[≤10px]`).
- Required v2 tokens present; legacy selectors/keyframes/tokens absent.
- Translation key and placeholder parity; formatted digits stay Latin.
- Chrome links use locale-aware navigation and no literal `aria-label`.

## 10. Deferred / follow-up decisions

- **D2 display family:** `--font-display` aliases Inter until a licensed face
  is chosen (token change only).
- **Phase 2 (implemented):** full-bleed dark hero with `data-hero="dark"`,
  `HeroHeatCurve` draw animation, bilingual public pages with per-page
  `generateMetadata`, `PricingView` driven by `plans.ts`, GitHub links
  corrected to `ahmedhat-7/SpikeClip` (M5), and legacy animated hero
  components removed.
- **Phase 3 (implemented):** workspace screens migrated to Replay Heat v2 and
  bilingual copy, page-level `Skeleton`/`EmptyState` states, profile language
  preference (`User.preferredLocale` + `PATCH /api/v1/me` + `NEXT_LOCALE`
  cookie), workspace links through `@/i18n/navigation`, organizations `[id]`
  route parameter fix, localized status/phase/clip/role/plan labels, and
  error/not-found localization.
- **Phase 4 (implemented):** removed the retired `/projects/[projectId]/studio`
  route, `studio/*`, `dev-preview` page/`DevPreviewShell`,
  `lib/dev-preview-fixtures.ts`, legacy `scenes/*`, `video/*`, `heatmap/*`
  and job `UrlInput` components plus their tests; removed stale `/studio`
  robots/header config; localized every nested route error boundary and the
  bilingual `global-error` fallback; passed localized `Sheet.closeLabel`;
  verified EN/AR at 320, 375, 768, 1280 and 1440 px widths with browser MCP
  (no horizontal overflow, RTL direction, keyboard/landmark checks) and kept
  the Arabic/no-literal audit as an automated Jest suite.
- **Root `loading.tsx`:** the Phase 1 locator move removed `app/[locale]/
  loading.tsx` because a root Suspense loading boundary turns `notFound()`
  responses into HTTP 200 soft 404s. Page-level skeletons (Phase 3) replace the
  old global spinner.
- **Lint tooling:** the repository has no ESLint dependency; if ESLint is
  introduced, the Jest rules in `design-system.test.ts` and `i18n-*.test.ts`
  should be ported to custom rules without loosening them.
