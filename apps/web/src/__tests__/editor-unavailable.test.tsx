import { render, screen } from "@testing-library/react";
import ProjectEditorPage from "@/app/projects/[projectId]/editor/page";

jest.mock("next/navigation", () => ({
  useParams: () => ({ projectId: "proj_123" }),
}));

describe("Project editor route", () => {
  it("renders an accessible temporarily-unavailable state", () => {
    render(<ProjectEditorPage />);

    expect(
      screen.getByRole("heading", { name: /editor temporarily unavailable/i })
    ).toBeTruthy();
    expect(screen.getByText(/your project, scenes, and existing clips are unchanged/i)).toBeTruthy();
  });

  it("links back to the project and to all projects", () => {
    render(<ProjectEditorPage />);

    expect(screen.getByRole("link", { name: /back to project/i }).getAttribute("href")).toBe(
      "/projects/proj_123"
    );
    expect(screen.getByRole("link", { name: /all projects/i }).getAttribute("href")).toBe("/projects");
  });

  it("does not render an iframe or any editor frame", () => {
    const { container } = render(<ProjectEditorPage />);

    expect(container.querySelector("iframe")).toBeNull();
  });
});
