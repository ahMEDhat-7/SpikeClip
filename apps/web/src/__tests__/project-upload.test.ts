import { ProjectApiClient } from "@/infrastructure/api/project-api.client";

class MockEventTarget {
  private readonly listeners = new Map<string, Array<(event: Event) => void>>();

  addEventListener(type: string, listener: (event: Event) => void): void {
    const current = this.listeners.get(type) ?? [];
    current.push(listener);
    this.listeners.set(type, current);
  }

  dispatch(type: string, event: Event = new Event(type)): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

class MockUploadRequest extends MockEventTarget {
  readonly upload = new MockEventTarget();
  readonly open = jest.fn();
  readonly send = jest.fn();
  readonly abort = jest.fn(() => this.dispatch("abort"));
  readonly getResponseHeader = jest.fn(() => "application/json");
  withCredentials = false;
  status = 201;
  statusText = "Created";
  responseText = JSON.stringify({ id: "source-1", sourceStatus: "uploaded" });
}

describe("ProjectApiClient.uploadSourceMedia", () => {
  const originalXhr = global.XMLHttpRequest;
  let request: MockUploadRequest;

  beforeEach(() => {
    request = new MockUploadRequest();
    global.XMLHttpRequest = jest.fn(() => request) as unknown as typeof XMLHttpRequest;
  });

  afterEach(() => {
    global.XMLHttpRequest = originalXhr;
    jest.clearAllMocks();
  });

  it("reports upload progress and resolves the persisted source", async () => {
    const onProgress = jest.fn();
    const client = new ProjectApiClient();
    const file = new File(["video"], "source.mp4", { type: "video/mp4" });

    const pending = client.uploadSourceMedia("project-1", "source-1", file, onProgress);
    request.upload.dispatch("progress", {
      lengthComputable: true,
      loaded: 25,
      total: 100,
    } as ProgressEvent);
    request.dispatch("load");

    await expect(pending).resolves.toMatchObject({ id: "source-1" });
    expect(request.open).toHaveBeenCalledWith(
      "POST",
      "/api/projects/project-1/sources/source-1/media",
    );
    expect(request.withCredentials).toBe(true);
    expect(onProgress).toHaveBeenNthCalledWith(1, 25);
    expect(onProgress).toHaveBeenLastCalledWith(100);
  });

  it("aborts the in-flight request when the caller cancels", async () => {
    const controller = new AbortController();
    const client = new ProjectApiClient();
    const file = new File(["video"], "source.mp4", { type: "video/mp4" });
    const pending = client.uploadSourceMedia("project-1", "source-1", file, undefined, controller.signal);

    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(request.abort).toHaveBeenCalledTimes(1);
  });
});
