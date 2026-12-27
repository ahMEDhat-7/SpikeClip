import { renderWithIntl } from "./test-utils";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CaptionCue, EditDocumentV1 } from "@spikeclip/shared";
import ProjectEditorPage from "@/app/[locale]/projects/[projectId]/editor/page";
import { useProjectDetails } from "@/application/hooks/use-projects";

/**
 * B7 — editor page integration: head revision load, transcript seeding and
 * saving a typed command batch. `next/navigation`, the project hook and
 * `fetch` are mocked; the edit-document reducer runs for real, so the
 * commands this UI produces must be genuinely valid.
 */

jest.mock("next/navigation", () => ({
  useParams: () => ({ projectId: "proj-1" }),
  useSearchParams: () => ({ get: (key: string) => (key === "clipId" ? "clip-1" : null) }),
  useRouter: () => ({ replace: jest.fn() }),
}));

jest.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

jest.mock("@/application/hooks/use-projects", () => ({
  useProjectDetails: jest.fn(),
}));

const seededCues: CaptionCue[] = [
  {
    id: "cue-0000",
    startMs: 0,
    endMs: 2400,
    text: "مرحبا بالعالم",
    language: "ar",
    direction: "rtl",
    styleId: "style-default",
  },
  {
    id: "cue-0001",
    startMs: 2400,
    endMs: 5000,
    text: "welcome to the show",
    language: "en",
    direction: "ltr",
    styleId: "style-default",
  },
];

function makeDocument(cues: CaptionCue[]): EditDocumentV1 {
  return {
    schemaVersion: "1",
    timebase: "ms",
    source: {
      assetId: "asset-1",
      sha256: "a".repeat(64),
      durationMs: 60_000,
      width: 1920,
      height: 1080,
      fps: 30,
      rotation: 0,
      sampleAspectRatio: "1:1",
      pixelFormat: "yuv420p",
      variableFrameRate: false,
      hasAudio: true,
      audioSampleRate: 48_000,
      audioChannels: 2,
    },
    output: { profileId: "vertical-1080x1920", profileVersion: 1 },
    video: {
      segments: [
        { id: "seg-1", sourceStartMs: 0, sourceEndMs: 60_000, durationMs: 60_000, timelineStartMs: 0 },
      ],
      crop: { x: 0.3418, y: 0, width: 0.3164, height: 1 },
    },
    audio: { kind: "source", sourceAssetId: "asset-1", gainDb: 0, muted: false },
    captions: {
      defaultStyleId: "style-default",
      styles: [
        {
          id: "style-default",
          fontFamilyKey: "inter",
          fontSizePx: 64,
          bold: false,
          italic: false,
          primaryColor: "#FFFFFF",
          outlineColor: "#000000",
          outlineWidthPx: 4,
          alignment: "bottom-center",
          maxLineChars: 32,
        },
      ],
      cues,
    },
    metadata: {},
  };
}

interface FetchCall {
  readonly url: string;
  readonly method: string;
  readonly body?: unknown;
}

function jsonResponse(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response);
}

describe("ProjectEditorPage (B7)", () => {
  const calls: FetchCall[] = [];
  let revisionCounter = 0;

  beforeEach(() => {
    calls.length = 0;
    revisionCounter = 0;

    (useProjectDetails as jest.Mock).mockReturnValue({
      data: {
        project: { id: "proj-1", name: "Demo", userId: "user-1", status: "active" },
        sources: [
          {
            id: "source-1",
            projectId: "proj-1",
            youtubeVideoId: "vid1",
            youtubeUrl: "https://youtu.be/vid1",
            title: "Demo source",
            description: null,
            thumbnailUrl: null,
            duration: 60,
            publishedAt: null,
            viewCount: null,
            likeCount: null,
            commentCount: null,
            status: "ready",
            rightsConfirmedAt: null,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        scenes: [
          {
            id: "scene-1",
            projectId: "proj-1",
            sourceId: "source-1",
            startTime: 0,
            endTime: 60,
            duration: 60,
            score: null,
            rank: null,
            analysisJson: null,
            status: "ready",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        clips: [
          {
            id: "clip-1",
            projectId: "proj-1",
            sceneId: "scene-1",
            sourceId: "source-1",
            status: "draft",
            platform: null,
            aspectRatio: null,
            duration: 60,
            editorConfigJson: null,
            outputStorageKey: null,
            fileUrl: null,
            size: null,
            progress: 0,
            errorMessage: null,
            createdAt: "2026-01-01T00:00:00.000Z",
            startedAt: null,
            completedAt: null,
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
      },
      loading: false,
      error: null,
    });

    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });

      if (method === "POST" && url.endsWith("/captions/seed")) {
        revisionCounter = 1;
        return jsonResponse({
          revision: 1,
          added: seededCues.length,
          skipped: 0,
          total: seededCues.length,
          language: "ar",
          document: makeDocument(seededCues),
        });
      }
      if (method === "POST" && url.endsWith("/edits")) {
        revisionCounter += 1;
        const document = makeDocument(seededCues);
        return jsonResponse({
          id: `rev-${revisionCounter}`,
          revision: revisionCounter,
          hash: "b".repeat(64),
          document,
        }, 201);
      }
      if (method === "POST" && url.endsWith("/renders")) {
        return jsonResponse({ id: "render-1", status: "queued" }, 201);
      }
      if (method === "GET" && /\/edits\/\d+$/.test(url)) {
        return jsonResponse({
          id: "rev-0",
          revision: 0,
          hash: "c".repeat(64),
          document: makeDocument([]),
        });
      }
      if (method === "GET" && url.endsWith("/edits")) {
        return jsonResponse([]);
      }
      return jsonResponse({ detail: `Unhandled ${method} ${url}` }, 404);
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it("loads the head revision and shows the empty caption state", async () => {
    renderWithIntl(<ProjectEditorPage />);
    expect(await screen.findByText("Clip editor")).toBeTruthy();
    expect(await screen.findByTestId("cues-empty")).toBeTruthy();
    expect(screen.getByText(/Revision 0/)).toBeTruthy();
    expect(calls.some((call) => call.url.endsWith("/edits/0"))).toBe(true);
  });

  it("seeds captions from the transcript into the document", async () => {
    renderWithIntl(<ProjectEditorPage />);
    await screen.findByTestId("cues-empty");

    fireEvent.click(screen.getByRole("button", { name: /Seed captions/ }));

    expect(await screen.findByTestId("cue-row-cue-0000")).toBeTruthy();
    expect(screen.getByTestId("cue-row-cue-0001")).toBeTruthy();
    expect(screen.getByText(/Revision 1/)).toBeTruthy();
    expect(screen.getByText(/Seeded 2 caption cue\(s\) \(ar\)/)).toBeTruthy();
    const seedCall = calls.find((call) => call.url.endsWith("/captions/seed"));
    expect(seedCall?.method).toBe("POST");
    expect(seedCall?.body).toEqual({ mode: "append" });
  });

  it("buffers a cue edit and saves it as a new revision", async () => {
    renderWithIntl(<ProjectEditorPage />);
    await screen.findByTestId("cues-empty");
    fireEvent.click(screen.getByRole("button", { name: /Seed captions/ }));
    await screen.findByTestId("cue-row-cue-0000");

    const input = screen.getByLabelText("Caption text 1") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "أهلا وسهلا" } });
    fireEvent.blur(input);

    // Dirty state is visible before saving.
    expect(screen.getByText(/1 unsaved/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Save/ }));

    await waitFor(() => expect(screen.getByText(/Revision 2/)).toBeTruthy());
    const saveCall = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/edits"),
    );
    expect(saveCall).toBeDefined();
    expect(saveCall?.body).toEqual({
      baseRevision: 1,
      commands: [
        { type: "UpdateCaptionText", cueId: "cue-0000", text: "أهلا وسهلا" },
      ],
    });
    expect(screen.queryByText(/unsaved/)).toBeNull();
  });

  it("disables Save while the document is clean", async () => {
    renderWithIntl(<ProjectEditorPage />);
    await screen.findByTestId("cues-empty");
    const save = screen.getByRole("button", { name: /Save/ }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  /**
   * S-C (C9) — autosave: pending commands flush through the same batched
   * revision path as the Save button after 1.5 s of inactivity, without the
   * user clicking anything.
   */
  it("autosaves pending commands after an idle period", async () => {
    renderWithIntl(<ProjectEditorPage />);
    await screen.findByTestId("cues-empty");
    fireEvent.click(screen.getByRole("button", { name: /Seed captions/ }));
    await screen.findByTestId("cue-row-cue-0000");
    // Seeding itself saves; start from a clean slate.
    expect(screen.queryByText(/unsaved/)).toBeNull();

    const input = screen.getByLabelText("Caption text 1") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "أهلا وسهلا" } });
    fireEvent.blur(input);
    expect(screen.getByText(/1 unsaved/)).toBeTruthy();

    // No manual Save click — the idle timer must flush the batch.
    await waitFor(
      () => expect(screen.queryByText(/unsaved/)).toBeNull(),
      { timeout: 5000 },
    );
    const saveCalls = calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/edits"),
    );
    // Seeding goes through /captions/seed — the only /edits POST is the autosave.
    expect(saveCalls.length).toBeGreaterThanOrEqual(1);
    const last = saveCalls[saveCalls.length - 1];
    expect(last.body).toEqual({
      baseRevision: 1,
      commands: [{ type: "UpdateCaptionText", cueId: "cue-0000", text: "أهلا وسهلا" }],
    });
  });

  /** B1 — Render must flush pending edits and render the saved revision. */
  it("saves pending edits before rendering the new revision", async () => {
    renderWithIntl(<ProjectEditorPage />);
    await screen.findByTestId("cues-empty");
    fireEvent.click(screen.getByRole("button", { name: /Seed captions/ }));
    await screen.findByTestId("cue-row-cue-0000");

    const input = screen.getByLabelText("Caption text 1") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "نص جديد" } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole("button", { name: /^Render$/ }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/renders"))).toBe(true));
    const editIndex = calls.findIndex((call) => call.method === "POST" && call.url.endsWith("/edits"));
    const renderIndex = calls.findIndex((call) => call.url.endsWith("/renders"));
    expect(editIndex).toBeGreaterThanOrEqual(0);
    expect(editIndex).toBeLessThan(renderIndex);
    expect(calls[renderIndex].body).toEqual({ revision: 2 });
  });

  /** B3 — typing must never be blocked by a save in flight. */
  it("keeps caption inputs editable while saving", async () => {
    renderWithIntl(<ProjectEditorPage />);
    await screen.findByTestId("cues-empty");
    fireEvent.click(screen.getByRole("button", { name: /Seed captions/ }));
    await screen.findByTestId("cue-row-cue-0000");

    const input = screen.getByLabelText("Caption text 1") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "أهلا" } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    expect((screen.getByLabelText("Caption text 2") as HTMLInputElement).disabled).toBe(false);
    await waitFor(() => expect(screen.getByText(/Revision 2/)).toBeTruthy());
  });
});
