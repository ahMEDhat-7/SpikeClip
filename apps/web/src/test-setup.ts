// Pre-framework polyfills only. `@testing-library/jest-dom` lives in
// `jest.setup.ts` via `setupFilesAfterEnv` — it extends `expect`, which is
// not defined yet during `setupFiles` (BLK-005).
if (typeof (globalThis as unknown as { structuredClone?: unknown }).structuredClone === "undefined") {
  (globalThis as unknown as { structuredClone: <T>(v: T) => T }).structuredClone = (v) =>
    v === undefined ? (undefined as unknown as typeof v) : JSON.parse(JSON.stringify(v));
}

// jsdom does not implement `EventSource`. Hooks that open an SSE stream
// (`new EventSource(...)`) would otherwise throw a ReferenceError, which their
// error handling converts into a failure state (e.g. `useExportClips` flips
// `isExporting` back to false). Provide an inert no-op stand-in so SSE-opening
// code can run under test; events are never dispatched unless a test fires
// them explicitly, so no timers/streams are left open.
class TestEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onopen: ((event: Event) => void) | null = null;
  constructor(_url: string | URL, _init?: unknown) {}
  close(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
  dispatchEvent(): boolean {
    return true;
  }
}

const __globals = globalThis as unknown as { EventSource?: unknown };
if (typeof __globals.EventSource === "undefined") {
  __globals.EventSource = TestEventSource;
}
// jsdom does not provide the Fetch API Response constructor. The web client
// uses Response to normalize XMLHttpRequest upload failures, and API error
// tests construct responses directly. Keep this lightweight implementation
// limited to the methods used by the web app/tests; production code still uses
// the platform implementation.
class TestResponse {
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly ok: boolean;
  private readonly body: string;

  constructor(body: BodyInit | null = null, init: ResponseInit = {}) {
    this.body = body == null ? "" : String(body);
    this.status = init.status ?? 200;
    this.statusText = init.statusText ?? "";
    this.headers = new Headers(init.headers);
    this.ok = this.status >= 200 && this.status < 300;
  }

  async json(): Promise<unknown> {
    return JSON.parse(this.body);
  }

  async text(): Promise<string> {
    return this.body;
  }
}

const __fetchGlobals = globalThis as unknown as { Response?: unknown };
if (typeof __fetchGlobals.Response === "undefined") {
  __fetchGlobals.Response = TestResponse;
}
