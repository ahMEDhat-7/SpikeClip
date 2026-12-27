import { renderWithIntl } from "./test-utils";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import {
  ProjectSettingsFields,
  toSettingsValues,
  DEFAULT_SETTINGS_VALUES,
} from "@/presentation/components/projects/ProjectSettingsFields";

/**
 * S-C (C6) — PRD §10 settings wizard: the form must round-trip through the
 * same enum/value space `ProjectSettingsSchema` validates server-side, and
 * stored blobs (arbitrary JSON) must coerce without ever producing an
 * out-of-range or unknown value.
 */

describe("toSettingsValues", () => {
  it("returns defaults for null/undefined/garbage", () => {
    expect(toSettingsValues(null)).toEqual(DEFAULT_SETTINGS_VALUES);
    expect(toSettingsValues(undefined)).toEqual(DEFAULT_SETTINGS_VALUES);
    expect(toSettingsValues("nope")).toEqual(DEFAULT_SETTINGS_VALUES);
    expect(toSettingsValues([1, 2, 3])).toEqual(DEFAULT_SETTINGS_VALUES);
  });

  it("keeps valid stored values", () => {
    expect(
      toSettingsValues({
        mode: "automatic",
        language: "ar",
        clipCount: 12,
        durationProfile: "15-30",
        objective: "educational",
        outputProfile: "source",
      }),
    ).toEqual({
      mode: "automatic",
      language: "ar",
      clipCount: 12,
      durationProfile: "15-30",
      objective: "educational",
      outputProfile: "source",
    });
  });

  it("drops unknown enum values and out-of-range clip counts", () => {
    expect(
      toSettingsValues({
        mode: "chaotic",
        language: "fr",
        clipCount: 99,
        durationProfile: "1-2",
        objective: "spam",
        outputProfile: "horizontal",
      }),
    ).toEqual(DEFAULT_SETTINGS_VALUES);
    expect(toSettingsValues({ clipCount: 2.5 }).clipCount).toBe(DEFAULT_SETTINGS_VALUES.clipCount);
    expect(toSettingsValues({ clipCount: 0 }).clipCount).toBe(DEFAULT_SETTINGS_VALUES.clipCount);
  });
});

describe("ProjectSettingsFields", () => {
  it("renders every PRD §10 control with the current values", () => {
    renderWithIntl(
      <ProjectSettingsFields
        values={DEFAULT_SETTINGS_VALUES}
        onChange={jest.fn()}
        idPrefix="wiz"
      />,
    );
    expect(screen.getByLabelText("Automation mode")).toHaveValue("assisted");
    expect(screen.getByLabelText("Language")).toHaveValue("auto");
    expect(screen.getByLabelText(/Number of clips/)).toHaveValue(5);
    expect(screen.getByLabelText("Duration profile")).toHaveValue("30-60");
    expect(screen.getByLabelText("Content objective")).toHaveValue("general");
    expect(screen.getByLabelText("Output profile")).toHaveValue("vertical-916");
  });

  it("emits a full patch on every change", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <ProjectSettingsFields values={DEFAULT_SETTINGS_VALUES} onChange={onChange} idPrefix="wiz" />,
    );

    fireEvent.change(screen.getByLabelText("Automation mode"), { target: { value: "automatic" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS_VALUES, mode: "automatic" });

    fireEvent.change(screen.getByLabelText(/Number of clips/), { target: { value: "8" } });
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS_VALUES, clipCount: 8 });
  });

  it("ignores out-of-range clip counts instead of emitting them", () => {
    const onChange = jest.fn();
    renderWithIntl(
      <ProjectSettingsFields values={DEFAULT_SETTINGS_VALUES} onChange={onChange} idPrefix="wiz" />,
    );
    fireEvent.change(screen.getByLabelText(/Number of clips/), { target: { value: "500" } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("disables every control while disabled", () => {
    renderWithIntl(
      <ProjectSettingsFields
        values={DEFAULT_SETTINGS_VALUES}
        onChange={jest.fn()}
        idPrefix="wiz"
        disabled
      />,
    );
    expect(screen.getByLabelText("Automation mode")).toBeDisabled();
    expect(screen.getByLabelText(/Number of clips/)).toBeDisabled();
  });
});
