import { render, screen } from "@testing-library/react";
import { CaptionOverlay } from "@/presentation/components/studio/CaptionOverlay";
import { CaptionEditor } from "@/presentation/components/studio/CaptionEditor";
import { Caption } from "@/domain/entities/caption";

function baseCaption(overrides: Partial<Caption> = {}): Caption {
  return {
    id: "cap-1",
    text: "Test Caption",
    font: "inter",
    size: 32,
    color: "#FFFFFF",
    position: "bottom",
    startFrame: 0,
    endFrame: 150,
    textStyle: "bold",
    textAlign: "center",
    opacity: 1,
    backgroundColor: "#000000",
    backgroundEnabled: false,
    strokeWidth: 0,
    shadowRadius: 0,
    animation: "none",
    sceneIndex: 0,
    direction: "auto",
    ...overrides,
  };
}

function overlayElement(caption: Caption): HTMLElement {
  const { container } = render(
    <CaptionOverlay caption={caption} sceneElapsed={0} containerWidth={400} containerHeight={700} />
  );
  return container.firstElementChild as HTMLElement;
}

describe("CaptionOverlay bidirectional rendering (B2)", () => {
  it("marks Arabic captions as RTL", () => {
    const el = overlayElement(baseCaption({ text: "مرحبا بالعالم" }));
    expect(el.getAttribute("dir")).toBe("rtl");
    expect(el.style.unicodeBidi).toBe("isolate");
  });

  it("marks Latin captions as LTR", () => {
    const el = overlayElement(baseCaption({ text: "hello world" }));
    expect(el.getAttribute("dir")).toBe("ltr");
  });

  it("detects Arabic inside a mixed-direction run", () => {
    const el = overlayElement(baseCaption({ text: "hello مرحبا world" }));
    expect(el.getAttribute("dir")).toBe("rtl");
  });

  it("lets an explicit direction override text detection", () => {
    expect(overlayElement(baseCaption({ text: "مرحبا", direction: "ltr" })).getAttribute("dir")).toBe("ltr");
    expect(overlayElement(baseCaption({ text: "hello", direction: "rtl" })).getAttribute("dir")).toBe("rtl");
  });
});

describe("CaptionEditor direction control (B2)", () => {
  const mockOnAdd = jest.fn();
  const mockOnUpdate = jest.fn();
  const mockOnRemove = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function renderEditor(caption: Caption) {
    render(
      <CaptionEditor
        captions={[caption]}
        sceneCount={1}
        onAdd={mockOnAdd}
        onUpdate={mockOnUpdate}
        onRemove={mockOnRemove}
      />
    );
    // The inspector only appears once a caption is selected.
    screen.getByRole("button", { name: /^1: / }).click();
  }

  it("exposes auto/ltr/rtl choices", () => {
    renderEditor(baseCaption());
    expect(screen.getByText("auto")).toBeTruthy();
    expect(screen.getByText("ltr")).toBeTruthy();
    expect(screen.getByText("rtl")).toBeTruthy();
  });

  it("writes the chosen direction back through onUpdate", () => {
    renderEditor(baseCaption());
    screen.getByText("rtl").click();
    expect(mockOnUpdate).toHaveBeenCalledWith("cap-1", { direction: "rtl" });
  });

  it("treats a missing direction as auto", () => {
    const withoutDirection: Partial<Caption> = { ...baseCaption() };
    delete withoutDirection.direction;
    renderEditor(withoutDirection as Caption);
    const auto = screen.getByText("auto");
    expect(auto.className).toContain("bg-primary");
  });
});
