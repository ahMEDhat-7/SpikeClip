import { renderWithIntl } from "./test-utils";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { SourceList } from "../presentation/components/projects/SourceList";

const mockSource = {
  id: "source-1",
  youtubeVideoId: "abc123",
  youtubeUrl: "https://www.youtube.com/watch?v=abc123",
  title: "Test source",
  thumbnailUrl: null,
  duration: 180,
  sourceStatus: "discovered",
  mediaStatus: "not_downloaded",
  viewCount: 1200,
};

describe("SourceList rights confirmation", () => {
  it("shows a rights badge when the source is confirmed", () => {
    renderWithIntl(<SourceList sources={[{ ...mockSource, rightsConfirmed: true }]} />);
    expect(screen.getByText("Rights")).toBeInTheDocument();
    expect(screen.queryByText("Confirm rights")).not.toBeInTheDocument();
  });

  it("shows a confirm button for an unconfirmed source and calls the handler", () => {
    const onConfirmRights = jest.fn();
    renderWithIntl(
      <SourceList
        sources={[{ ...mockSource, rightsConfirmed: false }]}
        onConfirmRights={onConfirmRights}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /confirm rights/i }));
    expect(onConfirmRights).toHaveBeenCalledWith("source-1");
  });

  it("does not render a confirm button when no handler is provided", () => {
    renderWithIntl(<SourceList sources={[{ ...mockSource, rightsConfirmed: false }]} />);
    expect(screen.queryByText("Confirm rights")).not.toBeInTheDocument();
  });

  it("disables the confirm button while confirming", () => {
    renderWithIntl(
      <SourceList
        sources={[{ ...mockSource, rightsConfirmed: false }]}
        onConfirmRights={jest.fn()}
        confirmingRightsSourceId="source-1"
      />,
    );

    expect(screen.getByRole("button", { name: /confirm rights/i })).toBeDisabled();
  });
});
