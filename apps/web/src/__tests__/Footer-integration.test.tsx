import { render, screen } from "@testing-library/react";
import { Footer } from "@/presentation/components/layout/Footer";

jest.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

describe("Footer", () => {
  it("renders copyright notice", () => {
    render(<Footer />);
    const year = new Date().getFullYear();
    expect(screen.getByText(new RegExp(`${year}`))).toBeTruthy();
  });

  it("renders feature link", () => {
    render(<Footer />);
    // The footer renders each nav link in both a mobile accordion and a
    // desktop grid, so "Features" matches more than one node — assert at
    // least one is present.
    expect(screen.getAllByText("Features").length).toBeGreaterThanOrEqual(1);
  });

  it("renders pricing link", () => {
    render(<Footer />);
    expect(screen.getAllByText("Pricing").length).toBeGreaterThanOrEqual(1);
  });

  it("renders about link", () => {
    render(<Footer />);
    expect(screen.getAllByText("About").length).toBeGreaterThanOrEqual(1);
  });

  it("renders terms link", () => {
    render(<Footer />);
    expect(screen.getByText("Terms")).toBeTruthy();
  });

  it("renders privacy link", () => {
    render(<Footer />);
    expect(screen.getByText("Privacy")).toBeTruthy();
  });

  it("renders logo", () => {
    render(<Footer />);
    expect(screen.getByText("SpikeClip")).toBeTruthy();
  });
});
