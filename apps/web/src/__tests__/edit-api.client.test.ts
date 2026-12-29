import { EditApiClient } from "@/infrastructure/api/edit-api.client";

describe("EditApiClient read cancellation", () => {
  const client = new EditApiClient();
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.resetAllMocks();
  });

  it("passes an AbortSignal to revision list and revision detail reads", async () => {
    const controller = new AbortController();
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "revision-0",
        revision: 0,
        hash: "a".repeat(64),
        document: {},
      }), { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;

    await client.getHeadRevision("clip-1", controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ signal: controller.signal });
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ signal: controller.signal });
  });


  it("passes an AbortSignal to render status reads", async () => {
    const controller = new AbortController();
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({
        id: "render-1",
        status: "running",
        progress: 25,
        qaOutcome: null,
        errorCode: null,
        errorMessage: null,
      }), { status: 200 }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    await client.getRender("clip-1", "render-1", controller.signal);

    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ signal: controller.signal });
  });

  it("keeps the signal optional for existing callers", async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify([]), { status: 200 }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    await client.listRevisions("clip-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/clips/clip-1/edits",
      expect.objectContaining({ credentials: "include" }),
    );
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeUndefined();
  });
});
