import { useState } from "react";
import * as fs from "node:fs";
import * as path from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Inbox } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";

describe("Skeleton", () => {
  it("renders a decorative shimmer placeholder", () => {
    const { container } = render(<Skeleton className="h-4 w-20" />);
    const el = container.querySelector('[data-slot="skeleton"]');
    expect(el).not.toBeNull();
    expect(el?.getAttribute("aria-hidden")).toBe("true");
    expect(el?.className).toContain("skeleton-shimmer");
    expect(el?.className).toContain("h-4");
  });
});

describe("EmptyState", () => {
  it("renders icon, title, guidance and actions", () => {
    render(
      <EmptyState
        icon={Inbox}
        title="No clips yet"
        description="Create a project to find your first moment."
        action={<button type="button">New project</button>}
        secondaryAction={<a href="/pricing">View pricing</a>}
      />,
    );
    expect(screen.getByRole("heading", { name: "No clips yet" })).toBeTruthy();
    expect(screen.getByText("Create a project to find your first moment.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "New project" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "View pricing" })).toBeTruthy();
  });
});

describe("SegmentedControl", () => {
  const options = [
    { value: "auto", label: "Auto" },
    { value: "assisted", label: "Assisted" },
    { value: "off", label: "Off", disabled: true },
  ] as const;

  function Harness({ onChange }: { onChange?: (value: string) => void }) {
    const [value, setValue] = useState<string>("auto");
    return (
      <SegmentedControl
        options={options}
        value={value}
        ariaLabel="Production mode"
        onChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      />
    );
  }

  it("uses radiogroup semantics and updates selection on click", () => {
    const onChange = jest.fn();
    render(<Harness onChange={onChange} />);
    expect(screen.getByRole("radiogroup", { name: "Production mode" })).toBeTruthy();

    const auto = screen.getByRole("radio", { name: "Auto" });
    const assisted = screen.getByRole("radio", { name: "Assisted" });
    expect(auto.getAttribute("aria-checked")).toBe("true");
    expect(auto.tabIndex).toBe(0);
    expect(assisted.getAttribute("aria-checked")).toBe("false");
    expect(assisted.tabIndex).toBe(-1);

    fireEvent.click(assisted);
    expect(onChange).toHaveBeenCalledWith("assisted");
    expect(screen.getByRole("radio", { name: "Assisted" }).getAttribute("aria-checked")).toBe("true");
  });

  it("supports arrow keys, Home and End while skipping disabled options", () => {
    const onChange = jest.fn();
    render(<Harness onChange={onChange} />);
    const auto = screen.getByRole("radio", { name: "Auto" });

    auto.focus();
    fireEvent.keyDown(auto, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("assisted");
    expect(screen.getByRole("radio", { name: "Assisted" })).toBe(document.activeElement);

    // "off" is disabled, so ArrowRight wraps back to Auto.
    fireEvent.keyDown(screen.getByRole("radio", { name: "Assisted" }), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("auto");
    expect(screen.getByRole("radio", { name: "Auto" })).toBe(document.activeElement);

    fireEvent.keyDown(screen.getByRole("radio", { name: "Auto" }), { key: "End" });
    expect(screen.getByRole("radio", { name: "Assisted" })).toBe(document.activeElement);

    fireEvent.keyDown(screen.getByRole("radio", { name: "Assisted" }), { key: "Home" });
    expect(screen.getByRole("radio", { name: "Auto" })).toBe(document.activeElement);

    const off = screen.getByRole("radio", { name: "Off" }) as HTMLButtonElement;
    expect(off.disabled).toBe(true);
  });
});

describe("Tabs", () => {
  function TabsExample() {
    return (
      <Tabs defaultValue="overview">
        <TabsList aria-label="Project views">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="clips">Clips</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">Overview panel</TabsContent>
        <TabsContent value="clips">Clips panel</TabsContent>
      </Tabs>
    );
  }

  it("renders accessible tabs and switches panels on click", () => {
    render(<TabsExample />);
    const overview = screen.getByRole("tab", { name: "Overview" });
    const clips = screen.getByRole("tab", { name: "Clips" });
    expect(overview.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Overview panel")).toBeTruthy();
    expect(screen.queryByText("Clips panel")).toBeNull();

    fireEvent.mouseDown(clips);
    fireEvent.click(clips);
    expect(clips.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Clips panel")).toBeTruthy();
  });

  it("moves focus with arrow keys", async () => {
    render(<TabsExample />);
    const overview = screen.getByRole("tab", { name: "Overview" });
    const clips = screen.getByRole("tab", { name: "Clips" });
    act(() => {
      overview.focus();
    });
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    await waitFor(() => expect(clips).toBe(document.activeElement));
  });
});

describe("Button (Replay Heat §5.1 / D5)", () => {
  it("sizes every touch target at least 44px on mobile and scales on desktop", () => {
    expect(buttonVariants({ size: "default" })).toContain("h-11");
    expect(buttonVariants({ size: "sm" })).toContain("h-11");
    expect(buttonVariants({ size: "sm" })).toContain("md:h-9");
    expect(buttonVariants({ size: "lg" })).toContain("h-12");
    expect(buttonVariants({ size: "xl" })).toContain("h-14");
    expect(buttonVariants({ size: "icon" })).toContain("h-11");
    expect(buttonVariants({ size: "icon" })).toContain("w-11");
    expect(buttonVariants({ size: "icon-sm" })).toContain("h-11");
    expect(buttonVariants({ size: "icon-sm" })).toContain("md:h-9");
  });

  it("renders a loading button as disabled and busy while keeping its label", () => {
    render(
      <Button loading onClick={() => undefined}>
        Save
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector("svg")).not.toBeNull();
  });

  it("no longer exposes retired variants", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../components/ui/button.tsx"),
      "utf8",
    );
    for (const variant of ["pill", "ghost-primary", "outline-hairline", "download"]) {
      expect(source).not.toContain(`${variant}:`);
    }
  });
});


describe("Sheet", () => {
  it("traps keyboard focus, closes on Escape and restores the trigger focus", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open settings</button>
          <Sheet open={open} title="Project settings" description="Update project preferences" onClose={() => setOpen(false)}>
            <button type="button">Save settings</button>
          </Sheet>
        </>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open settings" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Project settings" });
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();
    const close = screen.getByRole("button", { name: "Close" });
    const save = screen.getByRole("button", { name: "Save settings" });
    expect(close).toBe(document.activeElement);

    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(save).toBe(document.activeElement);
    fireEvent.keyDown(save, { key: "Tab" });
    expect(close).toBe(document.activeElement);

    fireEvent.keyDown(close, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).toBe(document.activeElement);
  });
});
