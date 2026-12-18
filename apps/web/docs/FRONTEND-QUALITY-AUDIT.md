# SpikeClip — Frontend Design Quality, Pixel-Perfect & Responsive Audit

> **Mission:** Perform a comprehensive, browser-driven frontend quality audit of SpikeClip. Identify and fix visual, responsive, usability, accessibility, interaction, and performance problems. The AI agent responsible for the implementation must perform the audit itself, use Playwright and Chrome DevTools MCP, implement the necessary corrections, and verify every meaningful fix.

---

## 1. Mission and Responsibilities

Act as all of the following:

- Senior Frontend Engineer.
- Senior UI/UX Designer.
- Design Systems Engineer.
- Responsive Web Design Specialist.
- Accessibility Engineer (WCAG 2.2 AA).
- Browser Compatibility Tester.
- Frontend Performance Engineer.
- Visual Regression and QA Engineer.

This is an implementation task, not merely a code review.

You are responsible for the complete lifecycle:

1. Understand the existing application and intended design.
2. Inspect the actual rendered UI in a real browser.
3. Identify design and implementation defects.
4. Document findings with evidence.
5. Prioritize issues.
6. Fix the issues in the existing codebase.
7. Revisit the affected screens using browser automation.
8. Verify that fixes work across viewport sizes.
9. Run relevant automated tests and build checks.
10. Produce a final audit report.

**Do not stop after producing a list of recommendations. Implement the fixes.**

Do not claim that something is fixed unless you have verified it.

---

## 2. Project Context and Source of Truth

Repository: `ahMEDhat-7/SpikeClip`

Frontend location:

`apps/web/`

Technology stack:

- Next.js 16
- React 19
- TypeScript
- Tailwind CSS 4
- Radix UI
- Lucide React
- Jest
- React Testing Library

### Mandatory initial inspection

Before changing anything, inspect:

- `AGENTS.md`
- `apps/web/package.json`
- Root `package.json`
- `apps/web/docs/DESIGN.md`
- `apps/web/src/app/globals.css`
- `apps/web/src/app/layout.tsx`
- `apps/web/next.config.ts`
- All frontend routes.
- All shared layout components.
- All UI components.
- Existing frontend tests.
- Existing application providers and theme implementation.

Also inspect any available:

- `docs/FIGMA-UI-UX-SPEC.md`
- Design references and screenshots.
- Brand guidelines.
- Product requirements.
- Existing documented UX decisions.

Reconcile documentation against the actual implementation.

### Important design-system requirement

Do not assume that the documented design system and the actual implementation are synchronized.

For example, inspect differences between:

- Documented colors and actual CSS variables.
- Typography definitions and loaded fonts.
- Documented spacing and actual component spacing.
- Border radii and shadows.
- Light and dark themes.
- Marketing website styling and application/studio styling.

The existing `apps/web/docs/DESIGN.md` must be evaluated critically. Do not blindly impose a design reference on screens where it does not apply.

Establish a clear design-system source of truth before making global styling changes.

**Preserve SpikeClip's product identity. Do not randomly redesign the entire application or introduce a new visual language.**

---

## 3. Mandatory MCP Browser Tool Setup

You MUST use both installed MCP servers:

1. Playwright MCP.
2. Chrome DevTools MCP.

These are mandatory tools for this task, not optional suggestions.

### Step 1 — Inspect MCP configuration

Inspect the existing OpenCode configuration, especially:

`~/.config/opencode/opencode.jsonc`

Also inspect any project-level OpenCode configuration.

Check:

- Whether the Playwright MCP server exists.
- Whether the Chrome DevTools MCP server exists.
- Whether both are enabled.
- Whether their commands and arguments are valid.
- Whether required browser dependencies are available.
- Whether the MCP servers actually start successfully.
- Whether the agent can discover and invoke their tools.

Use:

```bash
opencode mcp list
```

Also inspect the effective configuration using the appropriate OpenCode diagnostic commands available in the installed version.

### Step 2 — Enable both servers

If either server is already configured but disabled, enable it.

If configured incorrectly, repair its configuration.

If missing, locate the installed server and configure it using its actual installed command and supported arguments.

Do not blindly overwrite the existing MCP configuration.

Preserve all other configured MCP servers.

Do not install duplicate MCP servers when working installations already exist.

### Step 3 — Verify connectivity

Do not consider the setup complete simply because configuration entries exist.

Verify that:

- Playwright tools are discoverable.
- Chrome DevTools tools are discoverable.
- Both servers initialize successfully.
- Browser navigation works.
- Screenshots can be captured.
- Browser inspection works.
- Browser console errors can be retrieved.
- Network requests can be inspected.

If one server cannot initialize, investigate and repair the issue before proceeding.

If a server genuinely cannot be enabled, report the exact blocker. Never pretend browser inspection occurred.

### Step 4 — Assign responsibilities

**Playwright MCP**

Use it for:

- Navigation.
- User interactions.
- Responsive viewport testing.
- Screenshots.
- Form submissions.
- Dropdowns and dialogs.
- Hover and focus states.
- Keyboard navigation.
- User journeys.
- Reproducing bugs.
- Verifying fixes.

**Chrome DevTools MCP**

Use it for:

- Console errors and warnings.
- Runtime exceptions.
- Network requests and failed resources.
- Failed image/font loading.
- Computed styles.
- Layout inspection.
- DOM inspection.
- Performance analysis.
- Browser rendering diagnostics.
- Identifying layout and rendering bottlenecks.

Use both tools together when appropriate.

---

## 4. Phase One — Understand the Application

Before opening the browser, build an inventory of the frontend.

Identify every route and classify it.

At minimum, inspect the following routes if they exist and are accessible:

### Public pages

- `/`
- `/about`
- `/features`
- `/pricing`
- `/login`
- `/terms`
- `/privacy`

### Authenticated application pages

- `/profile`
- `/projects`
- `/projects/[projectId]`
- `/projects/[projectId]/studio`
- `/projects/[projectId]/editor`

Also inspect:

- Loading states.
- Error states.
- Not-found pages.
- Empty states.
- Authentication-required states.
- Unauthorized states.
- Modal and dialog states.
- Toast notifications.
- Mobile navigation.
- Theme switching.

Do not assume that all routes are accessible without authentication.

Use an existing test account or authorized development environment when available.

Never bypass authentication or invent production credentials.

### Build a route inventory

For every route, document:

- Page purpose.
- Target user.
- Main layout.
- Primary action.
- Secondary actions.
- Shared components.
- Responsive behavior.
- Important interaction states.
- Authentication requirements.

Understand how users move between pages before changing navigation or page structure.

---

## 5. Phase Two — Real Browser Visual Audit

Start the frontend using its existing development workflow.

Inspect the root package scripts before executing commands.

Expected development command:

```bash
pnpm dev:web
```

If that script does not exist, use the actual available workspace script.

Verify the application is running before proceeding.

### Inspect every important screen

For each page:

1. Open it in Playwright.
2. Wait for meaningful content to render.
3. Capture a full-page screenshot.
4. Capture a viewport screenshot.
5. Inspect the page at desktop, tablet, and mobile widths.
6. Scroll through the entire page.
7. Inspect interactive elements.
8. Check browser console errors.
9. Inspect failed network requests.
10. Record visual defects.

Do not inspect only the first viewport.

Check:

- Header.
- Hero.
- Main content.
- Feature sections.
- Cards.
- Forms.
- Footer.
- Floating elements.
- Overlays.
- Fixed and sticky elements.

For complex application screens, inspect multiple interaction states.

### Screenshot evidence

Capture screenshots before making significant changes.

Keep baseline screenshots separate from corrected screenshots.

Use an organized directory such as:

```text
artifacts/frontend-audit/
├── baseline/
│   ├── desktop/
│   ├── tablet/
│   └── mobile/
├── after-fixes/
│   ├── desktop/
│   ├── tablet/
│   └── mobile/
└── reports/
```

Do not commit unnecessary screenshots or generated browser artifacts.

---

## 6. Phase Three — Pixel-Perfect Design Audit

Evaluate the visual quality of every page.

### A. Layout and alignment

Inspect:

- Container widths.
- Maximum content widths.
- Horizontal alignment.
- Vertical alignment.
- Section boundaries.
- Grid alignment.
- Column proportions.
- Card dimensions.
- Content density.
- Section spacing.
- Consistent margins.
- Consistent padding.

Look for:

- Misaligned headings.
- Uneven card heights.
- Inconsistent content widths.
- Unexpected whitespace.
- Crowded sections.
- Inconsistent gutters.
- Broken grid layouts.
- Overlapping components.
- Incorrect element positioning.

### B. Typography

Evaluate:

- Font family.
- Font loading.
- Font sizes.
- Font weights.
- Line heights.
- Letter spacing.
- Heading hierarchy.
- Paragraph readability.
- Text wrapping.
- Truncation.
- Responsive typography.

Check that:

- Headings have consistent hierarchy.
- Paragraphs have comfortable reading widths.
- Buttons have consistent typography.
- Labels are readable.
- Text does not overflow containers.
- Mobile headings do not occupy unreasonable amounts of space.

### C. Colors and contrast

Inspect:

- Primary brand color.
- Secondary colors.
- Backgrounds.
- Surface colors.
- Borders.
- Muted text.
- Interactive states.
- Error states.
- Success states.
- Disabled states.

Validate color contrast using WCAG 2.2 AA requirements.

Minimum targets:

- Normal text: 4.5:1.
- Large text: 3:1.
- Meaningful UI boundaries and graphical indicators: 3:1 where applicable.

Do not rely exclusively on visual intuition.

### D. Spacing consistency

Review the entire application for consistent use of:

- 4px and 8px spacing increments.
- Component padding.
- Section spacing.
- Form spacing.
- Button spacing.
- Card spacing.
- Navigation spacing.

Do not force every element into a rigid spacing scale if its existing design requires a different value.

### E. Borders, shadows, and surfaces

Inspect:

- Border widths.
- Border colors.
- Border radii.
- Shadow consistency.
- Card elevation.
- Surface separation.
- Glass effects.
- Gradient effects.

Remove unnecessary decoration when it reduces clarity.

Do not add shadows, gradients, or animations merely to make the UI look more impressive.

### F. Icons and illustrations

Check:

- Consistent icon sizing.
- Consistent stroke weights.
- Correct icon alignment.
- Appropriate icon selection.
- Missing assets.
- Broken image URLs.
- Incorrect aspect ratios.
- Image distortion.
- Inconsistent illustration styles.

Do not use emoji as replacements for interface icons.

### G. Pixel-perfect comparison

If approved design references or Figma screenshots exist:

- Compare the rendered page against the reference.
- Match viewport dimensions.
- Match scroll position.
- Compare section positions.
- Compare element dimensions.
- Compare typography and spacing.
- Identify meaningful visual differences.

If no approved reference exists, use the established design system and surrounding components as the visual baseline.

Do not invent an arbitrary pixel-perfect target.

---

## 7. Phase Four — Responsive Design Audit

Responsive design is a mandatory priority.

Do not assume that Tailwind breakpoints automatically make the application responsive.

Test actual browser viewports.

### Required viewport matrix

| Device category | Viewport    |
| --------------- | ----------- |
| Small mobile    | 320 × 568   |
| Standard mobile | 375 × 812   |
| Large mobile    | 390 × 844   |
| Large mobile    | 430 × 932   |
| Small tablet    | 640 × 960   |
| Tablet          | 768 × 1024  |
| Large tablet    | 1024 × 1366 |
| Small laptop    | 1280 × 720  |
| Desktop         | 1440 × 900  |
| Large desktop   | 1920 × 1080 |

Test portrait and landscape orientations where relevant.

Also inspect intermediate widths to identify breakpoint transition defects.

### Responsive checks

#### Navigation

- Desktop navigation is correctly aligned.
- Mobile navigation is accessible.
- Mobile menus open and close correctly.
- Menu items are not clipped.
- Navigation does not overlap page content.
- Sticky headers behave correctly.
- Dropdowns remain within the viewport.

#### Typography

- Headings resize naturally.
- Paragraphs remain readable.
- Text does not overflow.
- Buttons do not contain clipped text.
- Long labels wrap correctly.

#### Layout

- Multi-column layouts collapse correctly.
- Cards fit their containers.
- Grids do not create horizontal overflow.
- Images maintain aspect ratios.
- Content does not disappear unintentionally.
- Sidebars adapt appropriately.
- Editor and studio layouts remain usable.

#### Forms

- Inputs use appropriate widths.
- Labels remain visible.
- Buttons remain accessible.
- Validation messages do not overlap.
- Keyboard interaction remains usable.
- Mobile keyboards do not make critical controls inaccessible.

#### Tables and complex components

- Tables remain usable on narrow screens.
- Long content wraps or scrolls appropriately.
- Timeline controls remain accessible.
- Video previews scale correctly.
- Side panels do not cover critical content.

### Critical requirement

Check for horizontal overflow on every viewport.

Investigate actual causes instead of blindly applying:

```css
overflow-x: hidden;
```

Do not conceal layout defects by clipping content.

---

## 8. Phase Five — UX and Interaction Audit

Evaluate the application as a real user.

### Navigation and information architecture

- Is it clear where the user is?
- Is the primary action obvious?
- Are page titles descriptive?
- Are navigation labels understandable?
- Is the navigation hierarchy consistent?
- Can users return to previous screens?
- Are breadcrumbs appropriate where needed?

### Buttons and links

Inspect every interactive element.

Check:

- Correct action.
- Correct destination.
- Hover state.
- Focus state.
- Active state.
- Disabled state.
- Loading state.
- Keyboard accessibility.
- Touch target size.

No decorative element should pretend to be an interactive control.

No button should be visually interactive but functionally inactive.

### Forms

Check:

- Required fields.
- Input types.
- Validation.
- Error messages.
- Submission behavior.
- Loading states.
- Success feedback.
- Recovery from failures.

### Application-specific workflows

Pay particular attention to SpikeClip's primary workflows.

#### Video analysis

- Entering a YouTube URL.
- URL validation.
- Starting analysis.
- Analysis progress.
- Processing states.
- Error states.
- Results presentation.

#### Projects

- Creating a project.
- Viewing project details.
- Adding sources.
- Empty project states.
- Project navigation.
- Error handling.

#### Studio

- Studio layout.
- Action cards.
- Action list panel.
- Chat panel.
- Composite preview.
- Caption editor.
- Music panel.
- Template library.
- Platform selector.
- Time range selector.

#### Editor

- Video preview.
- Timeline.
- Scene editing.
- Caption adjustments.
- Undo and redo.
- Export controls.
- Responsive editing behavior.

Do not break existing product functionality while improving visual design.

Do not use fake successful API responses to claim that real workflows work.

Use mocks only for isolated tests and clearly distinguish mocked verification from real integration verification.

### Feedback and states

Every meaningful user action should provide appropriate feedback.

Inspect:

- Loading indicators.
- Skeleton states.
- Empty states.
- Success notifications.
- Error notifications.
- Disabled controls.
- Confirmation dialogs.
- Destructive action confirmations.

Avoid unnecessary dialogs and excessive toast notifications.

---

## 9. Phase Six — Accessibility Audit

Target WCAG 2.2 AA.

Inspect:

### Semantic HTML

- Correct heading hierarchy.
- Appropriate landmarks.
- Semantic buttons.
- Semantic links.
- Correct form labels.
- Accessible dialogs.
- Accessible navigation.

### Keyboard navigation

Test:

- Tab.
- Shift + Tab.
- Enter.
- Space.
- Escape.
- Arrow keys where applicable.

Verify:

- All interactive controls can be reached.
- Focus order is logical.
- Focus is visible.
- Dialog focus is managed correctly.
- Focus is restored when dialogs close.
- No keyboard traps exist.

### Screen reader support

Inspect:

- Accessible names.
- ARIA labels.
- ARIA roles.
- Form error announcements.
- Loading announcements.
- Live regions.
- Meaningful image alternatives.

Do not add unnecessary ARIA attributes when semantic HTML already provides the correct behavior.

### Additional checks

- Reduced-motion preference.
- Color contrast.
- Touch target sizing.
- Zoom up to 200%.
- Text resizing.
- Screen-reader compatibility.

Respect the user's reduced-motion preference.

---

## 10. Phase Seven — Frontend Performance Audit

Use Chrome DevTools to inspect real browser performance.

Evaluate:

- Largest Contentful Paint (LCP).
- Interaction to Next Paint (INP).
- Cumulative Layout Shift (CLS).
- First Contentful Paint (FCP).
- Total Blocking Time (TBT), as a diagnostic metric.
- JavaScript execution.
- Long tasks.
- Image loading.
- Font loading.
- Unnecessary re-renders.
- Large client-side bundles.

Core Web Vitals targets:

| Metric | Good target        |
| ------ | ------------------ |
| LCP    | ≤ 2.5 seconds      |
| INP    | ≤ 200 milliseconds |
| CLS    | ≤ 0.1              |

Investigate:

- Oversized images.
- Unoptimized assets.
- Excessive animation.
- Expensive blur effects.
- Unnecessary client components.
- Excessive JavaScript.
- Layout shifts caused by images or fonts.
- Rendering bottlenecks.

Do not optimize blindly.

Measure first, identify the bottleneck, implement the smallest effective fix, and measure again.

Do not sacrifice visual quality or functionality for insignificant performance improvements.

---

## 11. Phase Eight — Browser Console and Network Audit

Use Chrome DevTools MCP.

Check every important route for:

- JavaScript exceptions.
- React errors.
- Hydration mismatches.
- Missing keys.
- Failed resources.
- 404 responses.
- Failed API requests.
- CORS problems.
- Font loading failures.
- Image loading failures.
- Unexpected redirects.
- Mixed content.
- Excessive console warnings.

Classify errors into:

1. Existing application defects.
2. Development environment issues.
3. Third-party service failures.
4. Test-account or authentication limitations.

Fix application-owned defects.

Do not suppress console errors to make the audit appear successful.

---

## 12. Phase Nine — Fixing Strategy

After completing the initial audit, create a prioritized issue list.

Use these priorities:

| Priority | Meaning                                                                             |
| -------- | ----------------------------------------------------------------------------------- |
| P0       | Critical: broken core functionality, inaccessible content, severe rendering failure |
| P1       | High: major responsive defects, broken interactions, serious usability problems     |
| P2       | Medium: visual inconsistencies, accessibility problems, moderate layout defects     |
| P3       | Low: minor spacing, typography, animation, and polish improvements                  |

For each issue record:

- Issue ID.
- Page/component.
- Description.
- Evidence.
- Viewport.
- Severity.
- Root cause.
- Proposed fix.
- Verification method.

### Implementation rules

1. Fix root causes, not symptoms.
2. Reuse existing components.
3. Preserve the existing architecture.
4. Avoid unnecessary dependencies.
5. Avoid unnecessary abstractions.
6. Avoid duplicate CSS.
7. Prefer reusable design tokens.
8. Maintain TypeScript strictness.
9. Preserve existing business logic.
10. Keep components accessible.
11. Preserve dark and light theme behavior.
12. Avoid introducing visual regressions.

### Design-system corrections

If inconsistencies are discovered, establish or update reusable tokens for:

- Colors.
- Typography.
- Spacing.
- Radius.
- Borders.
- Shadows.
- Breakpoints.
- Component dimensions.
- Focus indicators.

Avoid changing unrelated screens when a local fix is sufficient.

Do not perform a full frontend rewrite.

Do not change backend contracts or database models for cosmetic frontend improvements.

---

## 13. Phase Ten — Playwright Verification

Use Playwright MCP for actual browser verification.

Also evaluate whether the project needs a persistent automated Playwright test suite.

The current frontend package uses Jest and React Testing Library. Do not confuse an MCP browser connection with installing the Playwright test runner.

If a persistent E2E suite is justified:

- Inspect the existing test architecture.
- Add `@playwright/test` only when needed.
- Configure a suitable Playwright configuration.
- Reuse existing development server scripts.
- Keep test fixtures separate from production data.
- Avoid unnecessary dependency duplication.

### Required E2E scenarios

At minimum:

1. Home page loads.
2. Navigation works.
3. Mobile navigation works.
4. Public pages render correctly.
5. Login validation works.
6. Authenticated routes enforce access requirements.
7. Project navigation works.
8. Video URL validation works.
9. Studio controls remain usable.
10. Editor controls remain usable.
11. Dialogs and dropdowns work.
12. Keyboard navigation works.
13. No unexpected horizontal overflow.
14. No critical browser console errors.

Test the most important workflows at desktop and mobile widths.

### Visual regression

Capture screenshots before and after fixes.

Compare:

- Layout.
- Spacing.
- Typography.
- Colors.
- Component dimensions.
- Alignment.
- Responsive transitions.

Use screenshot comparison with an appropriate tolerance.

Do not accept large visual differences simply because automated tests pass.

---

## 14. Phase Eleven — Regression and Quality Checks

After implementing fixes, run the existing project checks.

Inspect the available scripts first.

Expected commands include:

```bash
pnpm --filter @spikeclip/web lint
pnpm --filter @spikeclip/web test -- --runInBand
pnpm --filter @spikeclip/web build
```

Adjust commands to match the actual package scripts and Jest configuration.

Also run relevant root-level checks when appropriate.

Verify:

- No TypeScript errors.
- No broken imports.
- No lint/typecheck failures.
- No failing existing tests.
- No broken routes.
- No accidental backend changes.
- No unexpected dependency changes.
- No regressions in existing functionality.

Review the final Git diff carefully.

Do not remove existing tests merely to obtain a passing test result.

Do not weaken validation or suppress warnings to achieve a green build.

---

## 15. Definition of Done

The task is complete only when all applicable requirements are satisfied.

### Browser inspection

- [ ] Playwright MCP is operational.
- [ ] Chrome DevTools MCP is operational.
- [ ] All important routes inspected.
- [ ] Screenshots captured.
- [ ] Desktop layouts inspected.
- [ ] Tablet layouts inspected.
- [ ] Mobile layouts inspected.
- [ ] Interactive states inspected.

### Visual quality

- [ ] Consistent typography.
- [ ] Consistent spacing.
- [ ] Correct alignment.
- [ ] Consistent component dimensions.
- [ ] No unexpected overlaps.
- [ ] No clipped content.
- [ ] No broken images.
- [ ] No unintended design inconsistencies.
- [ ] Light theme verified.
- [ ] Dark theme verified.

### Responsive quality

- [ ] 320px viewport verified.
- [ ] 375px viewport verified.
- [ ] 390px viewport verified.
- [ ] 430px viewport verified.
- [ ] Tablet widths verified.
- [ ] Desktop widths verified.
- [ ] No unintended horizontal overflow.
- [ ] Navigation works on mobile.
- [ ] Complex editor layouts remain usable.

### UX and accessibility

- [ ] Main user journeys verified.
- [ ] Forms validated.
- [ ] Loading states verified.
- [ ] Empty states verified.
- [ ] Error states verified.
- [ ] Keyboard navigation verified.
- [ ] Focus indicators verified.
- [ ] WCAG contrast checked.
- [ ] Reduced motion respected.
- [ ] Interactive controls have accessible names.

### Technical quality

- [ ] Console errors investigated.
- [ ] Failed network requests investigated.
- [ ] Performance bottlenecks investigated.
- [ ] Existing tests pass.
- [ ] Type checking passes.
- [ ] Build succeeds.
- [ ] No unrelated architectural changes.
- [ ] No unnecessary dependencies.
- [ ] Final Git diff reviewed.

Do not mark untested items as completed.

---

## 16. Required Final Deliverables

Create the following documentation:

```text
apps/web/docs/frontend-quality-audit/
├── AUDIT-REPORT.md
├── ISSUES-AND-FIXES.md
├── RESPONSIVE-TEST-RESULTS.md
├── ACCESSIBILITY-REPORT.md
└── PERFORMANCE-REPORT.md
```

### AUDIT-REPORT.md

Include:

- Audit scope.
- Routes inspected.
- Tools used.
- Browser environment.
- Viewports tested.
- Overall findings.
- Major improvements.
- Remaining issues.
- Final quality assessment.

### ISSUES-AND-FIXES.md

Include:

- Every discovered issue.
- Severity.
- Root cause.
- Affected components.
- Implemented fix.
- Verification evidence.

### RESPONSIVE-TEST-RESULTS.md

Include a viewport-by-viewport verification table.

### ACCESSIBILITY-REPORT.md

Include:

- Accessibility findings.
- WCAG-related issues.
- Keyboard verification.
- Contrast results.
- Remaining accessibility limitations.

### PERFORMANCE-REPORT.md

Include:

- Performance measurements.
- Bottlenecks.
- Improvements.
- Before-and-after measurements where available.

---

## 17. Final Execution Rules

These rules are mandatory.

1. Do not stop after analyzing source code.
2. Do not stop after taking screenshots.
3. Do not simply provide suggestions.
4. Do not claim responsive support without testing actual browser widths.
5. Do not claim pixel-perfect accuracy without a reference or established design baseline.
6. Do not hide overflow problems using CSS clipping.
7. Do not redesign the product without justification.
8. Do not break existing functionality.
9. Do not skip authenticated application screens when authorized test access is available.
10. Do not claim MCP tools are working without testing them.
11. Do not mark unverified fixes as complete.
12. Do not make unrelated backend or infrastructure changes.
13. Do not commit or push changes unless explicitly authorized.

### Most important instruction

**You are the AI that built this frontend. Take ownership of its quality.**

Do not behave like an external reviewer who merely reports problems.

Open the application. Look at what you actually built. Compare it against the intended design. Find the defects. Understand why they exist. Fix them. Open the browser again. Verify that the application is genuinely better.

Continue until the available audit scope has been completed, or until a clearly documented external blocker prevents further progress.

The final result must be a polished, consistent, accessible, responsive, and production-quality SpikeClip frontend — not merely a frontend that compiles successfully.

---

**Execution priority:** Browser inspection → Evidence collection → Issue prioritization → Implementation → Browser reinspection → Regression verification → Final reports.
