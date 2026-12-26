# SpikeClip — Complete UI/UX & Figma Handoff Specification

> **Superseded for visual direction (Phase 1, Replay Heat v2).** The current
> design system — tokens, typography, components, RTL rules and localization —
> lives in `apps/web/docs/DESIGN.md`. This document's dark/violet visual
> direction is historical; use it only for flow and screen-inventory context
> until the Figma handoff is refreshed in a later phase.

**Design target:** Desktop-first responsive web SaaS  
**Visual direction:** Dark creative studio, premium and focused  
**Brand direction:** Deep charcoal/navy surfaces with electric violet primary actions and restrained cyan/green status accents  
**Primary user tasks:** Create project, analyze source, choose moments, edit clips, export downloads

> The included PNG references are visual direction only. They are not editable Figma frames. Build the actual Figma file from this specification using reusable components, variables, auto layout and prototypes.

## 1. Design principles

1. Video is the hero: previews and timeline deserve space.
2. Keep pipeline progress understandable, not technical-noisy.
3. Show why a moment was selected; don't show an unexplained AI score.
4. Make automatic mode one-click after configuration.
5. Keep assisted mode powerful without overwhelming new users.
6. Use progressive disclosure for advanced settings.
7. Make errors actionable and preserve user work.
8. Use consistent design tokens and reusable components.
9. Support desktop, tablet and mobile layouts.
10. Ensure Arabic captions preview correctly in the editor.

## 2. Brand and visual system

### Proposed color tokens

| Token | Value | Usage |
|---|---|---|
| `bg.canvas` | `#0B0D14` | App background |
| `bg.sidebar` | `#10131D` | Sidebar |
| `surface.primary` | `#151A27` | Main cards |
| `surface.elevated` | `#1C2333` | Menus/modals |
| `border.subtle` | `#293247` | Dividers |
| `text.primary` | `#F5F7FF` | Primary text |
| `text.secondary` | `#A6AEC2` | Secondary text |
| `brand.primary` | `#8B5CF6` | Main CTA |
| `brand.hover` | `#A78BFA` | Hover |
| `brand.secondary` | `#22D3EE` | Secondary highlight |
| `status.success` | `#34D399` | Completed |
| `status.warning` | `#FBBF24` | Warning |
| `status.error` | `#FB7185` | Failure |

These are proposed design tokens. Validate contrast and color-blind accessibility before finalizing.

### Typography
- UI: Inter or Geist Sans.
- Headings: Inter/Geist, semibold.
- Numbers/timestamps: tabular numerals.
- Video captions: selectable font presets with Arabic glyph coverage.
- Arabic UI/captions: test Noto Sans Arabic or another verified Arabic family; do not assume Latin font covers Arabic.
- Use separate text direction metadata for Arabic caption rendering.

### Spacing and shape
- 4 px base spacing scale.
- Card radius: 12–16 px.
- Button radius: 10 px.
- Modal radius: 16 px.
- Sidebar width: approximately 248 px desktop, collapsible.
- Content max width: approximately 1440 px.
- Desktop grid: 12 columns.
- Avoid excessive gradients/glows; reserve them for brand moments and primary CTA.

## 3. Figma file organization

Create pages:
1. `00 — Cover & Product Map`
2. `01 — Foundations`
3. `02 — Components`
4. `03 — User Flows`
5. `04 — Authentication`
6. `05 — Dashboard & Projects`
7. `06 — New Project & Analysis`
8. `07 — Moment Discovery`
9. `08 — Clip Editor`
10. `09 — Export & Library`
11. `10 — Organization & Brand Kit`
12. `11 — Settings & Billing`
13. `12 — Responsive`
14. `13 — Prototypes & Handoff`

Use components and variants; do not draw repeated controls as detached one-off layers.

## 4. Application shell

### Desktop
- Left navigation rail/sidebar.
- Top bar with workspace switcher, search, help, notifications and profile.
- Main content area.
- Contextual right panel only on editor/analysis pages.
- Sidebar navigation: Overview, Projects, Brand Kit, Team (organization only), Settings.
- Plan/usage indicator can appear near sidebar bottom, but do not imply pricing tiers until commercial rules are confirmed.

### Tablet
- Collapsible sidebar.
- Two-column cards.
- Editor panels become drawers or tabs.

### Mobile
- Compact top navigation and bottom navigation or drawer.
- Project list cards.
- Video preview full width.
- Editor is simplified; complex timeline actions may be deferred to desktop.

## 5. Required screens and frames

Use 1440×900 desktop as the primary design frame. Add 1280×800 and 390×844 responsive variants for key screens.

### Screen 01 — Sign up / Sign in
Elements:
- SpikeClip logo and short promise.
- Email/password fields.
- Google sign-in button if enabled.
- Password visibility toggle.
- Forgot password.
- Create account link.
- Terms/privacy acknowledgement.
- Inline validation, loading and error states.
- Email verification confirmation screen.
- Password reset request and reset form.
- Session expired state.

### Screen 02 — Onboarding
Steps:
1. Welcome and choose personal/team use.
2. Explain source ownership/permission requirement.
3. Optional workspace name.
4. Optional brand kit setup (skippable).
5. Land on dashboard.

Do not block initial use on non-essential profile fields.

### Screen 03 — Dashboard
Layout:
- Greeting and `New Project` primary CTA.
- Summary cards: total projects, clips exported, processing status/usage. Do not show invented metrics for new users.
- Recent projects table/list with source thumbnail, title, status, clips count and updated time.
- Empty state with paste-URL CTA and example workflow.
- Processing activity panel.
- Quick tips/help.
States: first-use empty, populated, loading, partial failure.

### Screen 04 — Projects library
- Search.
- Filter by status, owner, date and workspace.
- Sort by updated/created/name.
- Grid/list toggle.
- Project cards with source thumbnail, title, source duration, created date, status, clip count.
- Bulk archive/delete where safe.
- Pagination or infinite scroll.
- Empty/no-results states.

### Screen 05 — New Project wizard
Step 1: Source
- YouTube URL field.
- Fetch/validate button.
- Video preview and metadata after successful validation.
- Source availability status.
- Rights confirmation checkbox with explanatory text.
- Actionable validation errors.

Step 2: Production settings
- Automatic / Assisted segmented choice.
- Language: Auto / Arabic / English.
- Clip count stepper.
- Duration profile select.
- Content objective select.
- Output preset: 9:16 vertical default.
- Advanced options accordion.
- Rights confirmation remains visible.

Step 3: Review
- Summary of source and configuration.
- Start processing CTA.
- Cancel/back actions.

### Screen 06 — Pipeline progress
- Source thumbnail and project title.
- Overall status.
- Vertical stage list with queued/running/completed/warning/failed.
- Current stage detail.
- Indeterminate progress where exact percent is unavailable.
- Elapsed time and safe user-facing status.
- Cancel/retry actions based on permissions.
- Activity/event log expandable.
- Do not expose stack traces or provider secrets.

### Screen 07 — Content analysis overview
- Video player with source timeline.
- Transcript panel.
- Chapters/topics.
- Speakers list.
- Scene thumbnails.
- Detected languages.
- Heatmap overlay only when available.
- Analysis completeness and warnings.
- Jump-to-time interactions.

### Screen 08 — Moment discovery
- Source player and waveform/timeline.
- Candidate moment cards.
- Score breakdown: hook, standalone, narrative, information, engagement, context.
- Reason/explanation and evidence.
- Transcript excerpt.
- Discovery method badges: semantic, narrative, audio, visual, retention.
- Filters: score, duration, category, source region.
- Select/reject/adjust.
- Show overlap/duplicate warning.
- Continue to clip creation.

### Screen 09 — Clip boundary optimizer
- Video preview.
- Start/end handles.
- Transcript with word timing.
- Context before/after preview.
- Duration profile and current duration.
- Warnings for sentence cuts/context dependency.
- Reset to suggested boundaries.
- Save and continue.

### Screen 10 — Clip editor

> **Implementation status (B7):** the P0 subset ships natively at
> `/projects/[projectId]/editor` — head-revision load, typed command buffer
> with explicit Save, clip range, 9:16 crop controls with a live crop overlay,
> caption cue table (per-cue `dir` RTL/LTR), caption style (position, size,
> colour, bold) and transcript seeding. Not yet: multi-track timeline,
> undo/redo stack, composition keyframes, brand/audio panels, autosave.

Primary layout:
- Center: vertical 9:16 preview.
- Bottom: multi-track timeline.
- Left toolbar: select, trim, crop, text/captions, overlays, audio.
- Right inspector tabs: Design, Captions, Brand, Audio, Export.
- Top: project/clip name, undo/redo, save state, preview, export.
- Timeline tracks: video, captions, overlays, audio.
- Scrubber and zoom.
- Caption selection and direct text editing.
- Composition keyframes.
- Version history / undo stack.
- Autosave indicator and unsaved-change warning.

Editor panels:
- Design: crop mode, focal point, composition, background.
- Captions: transcript text, style, font, size, color, animation, position, direction.
- Brand: logo, colors, watermark (P1).
- Audio: source audio, normalization, music (P1).
- Export: output dimensions, codec preset, quality.

Arabic editor requirements:
- Preview actual shaped Arabic glyphs.
- Correct RTL line flow.
- Mixed Arabic-English words.
- Do not reverse stored transcript strings; direction is rendering metadata.
- Caption line editor must preserve cursor behavior in RTL.

### Screen 11 — Clip review gallery
- Grid of vertical clip cards.
- Each card: thumbnail, duration, title, QA status, EDL version, download.
- Preview modal.
- Edit again.
- Download individual.
- Multi-select for ZIP.
- Warnings visible without hiding successful clips.

### Screen 12 — Export dialog / completion
- Export selected clips or all validated clips.
- Include subtitles, thumbnails and metadata checkboxes.
- Package format and size estimate where available.
- Export progress.
- Download button after package ready.
- Signed link expiry explanation.
- Retry if packaging fails.

### Screen 13 — Brand Kit (P1)
- Upload logo.
- Brand colors.
- Caption font and style.
- Preview on vertical clip.
- Save/apply to project.
- Empty state.

### Screen 14 — Organization/team (P1)
- Workspace switcher.
- Members table.
- Role management.
- Invitations.
- Pending invite state.
- Remove member confirmation.
- Organization settings.

### Screen 15 — Settings
- Profile.
- Connected accounts.
- Security/sessions.
- Preferences.
- Language.
- Notifications.
- Data export/delete.
- Workspace settings.

## 6. User flow diagrams

### Automatic flow
```mermaid
flowchart TD
  A[Dashboard] --> B[New project]
  B --> C[Paste YouTube URL]
  C --> D[Validate source and rights]
  D --> E[Configure automatic mode]
  E --> F[Start pipeline]
  F --> G[Progress monitor]
  G --> H[Review generated clips]
  H --> I[Download individual or ZIP]
```

### Assisted flow
```mermaid
flowchart TD
  A[New project] --> B[Assisted mode]
  B --> C[Pipeline analysis]
  C --> D[Ranked candidate moments]
  D --> E[Select/reject/adjust]
  E --> F[Boundary optimization]
  F --> G[Clip editor]
  G --> H[Render]
  H --> I[QA]
  I -->|Pass| J[Export]
  I -->|Fix| G
  I -->|Needs user| G
```

## 7. Component inventory

Foundations:
- Color variables.
- Typography styles.
- Spacing variables.
- Radius/elevation.
- Icon sizing.
- Motion durations.
- Breakpoints.

Components:
- Button (primary/secondary/tertiary/destructive).
- Text input, URL input, password input.
- Select, combobox, checkbox, radio, switch, slider.
- Tabs, segmented control, accordion.
- Tooltip, popover, dropdown.
- Modal, drawer, toast, alert.
- Badge/status pill.
- Progress indicator.
- Data table.
- Project card.
- Video thumbnail.
- Video player shell.
- Timeline ruler, waveform, track, clip segment, playhead.
- Caption chip/segment.
- Moment card and score breakdown.
- Stage status row.
- Empty state.
- Error state.
- Skeleton.
- File upload.
- Download item.
- Workspace switcher.
- User avatar/menu.

## 8. Interaction and motion

- Use subtle 120–200 ms transitions for hover/focus.
- Avoid animation that competes with video preview.
- Pipeline stage changes should be visually clear but not distracting.
- Timeline dragging must have clear handles and snap behavior.
- Autosave must show saving/saved/error.
- Destructive actions require confirmation.
- Long-running actions must not block navigation.
- Use toast for transient success, inline errors for field-level errors.

## 9. Accessibility

- Keyboard navigation for all forms and primary actions.
- Focus visible on dark surfaces.
- Contrast checks for text and status.
- Do not rely on color alone for status.
- Provide accessible labels for timeline controls.
- Respect reduced motion.
- Ensure video player controls are keyboard operable.

## 10. Figma component conventions

Naming:
- `Button/Primary`
- `Input/Default`
- `Status/Stage/Running`
- `Card/Project`
- `Card/Moment`
- `Editor/Timeline/Track`
- `Editor/Caption/Segment`
- `Navigation/Sidebar`
- `Dialog/Export`

Use Auto Layout for all reusable cards, buttons, rows and panels. Use variables for color/spacing/radius. Use component properties for states and variants. Use prototype connections for automatic and assisted flows.

## 11. Visual references

- `assets/spikeclip-ui-reference-01.png` — four-screen dashboard, new project, discovery and editor direction.
- `assets/spikeclip-product-design-board.png` — product overview and broader application visual direction.

These references are starting points. Redesign text, controls and spacing as editable Figma layers; do not place the entire PNG as a flattened background.
