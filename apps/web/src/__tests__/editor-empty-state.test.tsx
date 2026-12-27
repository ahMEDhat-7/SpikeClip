import { renderWithIntl } from "./test-utils";
import { screen } from "@testing-library/react";
import ProjectEditorPage from "@/app/[locale]/projects/[projectId]/editor/page";
import { useProjectDetails } from "@/application/hooks/use-projects";

/**
 * B7 — the editor's "no clips yet" state (replaces the old placeholder test:
 * the route now renders the native editor, never a third-party frame).
 */

jest.mock("next/navigation", () => ({
  useParams: () => ({ projectId: "proj_123" }),
  useSearchParams: () => ({ get: () => null }),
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

describe("Project editor route", () => {
  beforeEach(() => {
    (useProjectDetails as jest.Mock).mockReturnValue({
      data: { project: { id: "proj_123" }, sources: [], scenes: [], clips: [] },
      loading: false,
      error: null,
    });
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  it("renders an accessible empty state when the project has no clips", () => {
    renderWithIntl(<ProjectEditorPage />);

    expect(screen.getByRole("heading", { name: /no clips yet/i })).toBeTruthy();
    expect(screen.getByText(/generate clips from a scene first/i)).toBeTruthy();
  });

  it("links back to the project", () => {
    renderWithIntl(<ProjectEditorPage />);

    expect(screen.getByRole("link", { name: /back to project/i }).getAttribute("href")).toBe(
      "/projects/proj_123",
    );
  });

  it("does not render an iframe or any editor frame", () => {
    const { container } = renderWithIntl(<ProjectEditorPage />);

    expect(container.querySelector("iframe")).toBeNull();
  });
});
