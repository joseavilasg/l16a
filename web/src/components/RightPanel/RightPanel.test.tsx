import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RightPanel } from "./RightPanel";
import type { SubtractPanelProps } from "./SubtractPanel";

function subtractProps(overrides: Partial<SubtractPanelProps> = {}): SubtractPanelProps {
  return {
    add: [],
    busy: false,
    editingFormulaId: null,
    error: null,
    formulas: [],
    labelFor: (termId) => termId,
    layoutFiles: [],
    mixState: {},
    onAddTerms: vi.fn(),
    onCancel: vi.fn(),
    onClear: vi.fn(),
    onCompute: vi.fn(),
    onDeleteFormula: vi.fn(),
    onMoveTerm: vi.fn(),
    onOpenFormula: vi.fn(),
    onRemoveTerm: vi.fn(),
    selectedIds: [],
    subtract: [],
    termOptions: [],
    ...overrides,
  };
}

function renderPanel(overrides: Partial<Parameters<typeof RightPanel>[0]> = {}) {
  const props: Parameters<typeof RightPanel>[0] = {
    comments: [],
    finalVersion: null,
    notesOpen: true,
    onAddComment: vi.fn(),
    onDeleteComment: vi.fn(),
    onEditComment: vi.fn(),
    onSelectComment: vi.fn(),
    onToggleNotes: vi.fn(),
    onToggleSubtract: vi.fn(),
    saveStatus: "idle",
    selectedTime: 0,
    subtract: subtractProps(),
    subtractOpen: true,
    variant: "Instrumental",
    ...overrides,
  };
  return { props, ...render(<RightPanel {...props} />) };
}

describe("RightPanel", () => {
  beforeEach(() => {
    window.localStorage.removeItem("l16a.review.split");
  });

  it("renders notes, subtraction and the final version empty state", () => {
    renderPanel();

    expect(screen.getByRole("button", { name: /Instrumental notes/ })).toBeInTheDocument();
    expect(screen.getByText("No comments yet for this variant.")).toBeInTheDocument();
    expect(screen.getByText("Final version")).toBeInTheDocument();
    expect(screen.getByText("Create result")).toBeInTheDocument();
    expect(screen.getByLabelText("Add note")).toHaveAttribute(
      "placeholder",
      "Note at 00:00.000000, then Ctrl+Enter",
    );
  });

  it("shows the selected time in the composer placeholder", () => {
    renderPanel({ selectedTime: 71.205 });

    expect(screen.getByLabelText("Add note")).toHaveAttribute(
      "placeholder",
      "Note at 01:11.205000, then Ctrl+Enter",
    );
  });

  it("adds a note at the selected time on Enter and ignores blank input", async () => {
    const user = userEvent.setup();
    const onAddComment = vi.fn();
    renderPanel({ onAddComment, selectedTime: 71.205 });
    const input = screen.getByLabelText("Add note");

    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    await user.type(input, "   ");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(onAddComment).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "Keep this detail");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(onAddComment).toHaveBeenCalledWith("Keep this detail", 71.205, null);
    expect(input).toHaveValue("");
  });

  it("lists comments by time and seeks when a timestamp is clicked", async () => {
    const user = userEvent.setup();
    const onSelectComment = vi.fn();
    renderPanel({
      comments: [
        { id: "b", media_file_id: null, text: "Later note", time_seconds: 30 },
        { id: "a", media_file_id: null, text: "Earlier note", time_seconds: 5.5 },
      ],
      onSelectComment,
    });

    const times = screen.getAllByRole("button", { name: /^\d\d:\d\d\.\d{6}$/ });
    expect(times.map((item) => item.textContent)).toEqual(["00:05.500000", "00:30.000000"]);
    await user.click(times[1] as HTMLElement);
    expect(onSelectComment).toHaveBeenCalledWith(
      expect.objectContaining({ id: "b", time_seconds: 30 }),
    );
  });

  it("shows save status and clears the draft on Escape", async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderPanel({ saveStatus: "saving" });
    expect(screen.getByText("Saving...")).toBeInTheDocument();

    rerender(<RightPanel {...props} saveStatus="error" />);
    expect(screen.getByText("Could not save notes")).toBeInTheDocument();

    const input = screen.getByLabelText("Add note");
    await user.type(input, "draft");
    await user.keyboard("{Escape}");
    expect(input).toHaveValue("");
  });

  it("deletes a note from its corner action and edits it by double click", async () => {
    const user = userEvent.setup();
    const onDeleteComment = vi.fn();
    const onEditComment = vi.fn();
    renderPanel({
      comments: [{ id: "c1", media_file_id: null, text: "Old text", time_seconds: 12.5 }],
      onDeleteComment,
      onEditComment,
    });

    await user.click(screen.getByRole("button", { name: "Delete note 00:12.500000" }));
    expect(onDeleteComment).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete note 00:12.500000" })).toHaveTextContent(
      "Delete?",
    );
    await user.click(screen.getByRole("button", { name: "Delete note 00:12.500000" }));
    expect(onDeleteComment).toHaveBeenCalledWith("c1");

    await user.dblClick(screen.getByText("Old text"));
    const editor = screen.getByLabelText("Edit note 00:12.500000 text");
    expect(editor).toHaveValue("Old text");
    await user.clear(editor);
    await user.type(editor, "New text");
    fireEvent.keyDown(editor, { ctrlKey: true, key: "Enter" });
    expect(onEditComment).toHaveBeenCalledWith("c1", "New text");
    expect(screen.queryByLabelText("Edit note 00:12.500000 text")).not.toBeInTheDocument();

    await user.dblClick(screen.getByText("Old text"));
    const secondEditor = screen.getByLabelText("Edit note 00:12.500000 text");
    await user.clear(secondEditor);
    await user.type(secondEditor, "Discard{Escape}");
    expect(screen.queryByLabelText("Edit note 00:12.500000 text")).not.toBeInTheDocument();
    expect(onEditComment).toHaveBeenCalledTimes(1);
  });

  it("creates general notes and tags notes with a layout track", async () => {
    const user = userEvent.setup();
    const onAddComment = vi.fn();
    renderPanel({
      onAddComment,
      selectedTime: 40,
      trackLabel: (id: string) => (id === "101" ? "SW · Instrumental" : id),
      trackOptions: [
        { id: "101", label: "SW · Instrumental" },
        { id: "102", label: "Res · Instrumental" },
      ],
    });
    const input = screen.getByLabelText("Add note");
    await user.click(screen.getByRole("button", { name: /At 00:40.000000/ }));
    expect(screen.getByRole("button", { name: "No timestamp" })).toBeInTheDocument();
    expect(input).toHaveAttribute("placeholder", "General note, then Ctrl+Enter");
    await user.selectOptions(screen.getByLabelText("Note track"), "101");
    await user.type(input, "Overall impression");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(onAddComment).toHaveBeenCalledWith("Overall impression", null, "101");
  });

  it("separates general notes from timeline notes and marks the selected one", () => {
    renderPanel({
      comments: [
        { id: "g1", media_file_id: "101", text: "General note", time_seconds: null },
        { id: "t1", media_file_id: null, text: "Timed note", time_seconds: 5 },
      ],
      selectedCommentIds: ["g1"],
      trackLabel: (id: string) => (id === "101" ? "SW · Instrumental" : id),
    });
    expect(screen.getByRole("heading", { name: "General" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "On the timeline" })).toBeInTheDocument();
    expect(screen.getByText("SW · Instrumental")).toBeInTheDocument();
    expect(screen.getByText("General note").closest("li")).toHaveClass(/commentActive/);
  });

  it("resizes the open sections with the splitter and persists the ratio", () => {
    const { unmount } = renderPanel();
    const notesSection = screen.getByTestId("notes-section");
    const subtractSection = screen.getByTestId("subtract-section");
    Object.defineProperty(notesSection, "getBoundingClientRect", {
      value: () => ({
        bottom: 400,
        height: 400,
        left: 0,
        right: 360,
        top: 0,
        width: 360,
        x: 0,
        y: 0,
      }),
    });
    Object.defineProperty(subtractSection, "getBoundingClientRect", {
      value: () => ({
        bottom: 800,
        height: 391,
        left: 0,
        right: 360,
        top: 409,
        width: 360,
        x: 0,
        y: 0,
      }),
    });
    const separator = screen.getByRole("separator", { name: "Resize notes and subtract" });
    expect(separator).toHaveAttribute("aria-valuenow", "50");

    fireEvent.pointerDown(separator, { button: 0, clientY: 400, pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 600, pointerId: 1 });
    fireEvent.pointerUp(window, { clientY: 600, pointerId: 1 });
    expect(separator).toHaveAttribute("aria-valuenow", "75");
    expect(window.localStorage.getItem("l16a.review.split")).toBe("0.75");

    fireEvent.keyDown(separator, { key: "ArrowUp" });
    expect(separator).toHaveAttribute("aria-valuenow", "70");
    fireEvent.keyDown(separator, { key: "Home" });
    expect(separator).toHaveAttribute("aria-valuenow", "25");

    fireEvent.doubleClick(separator);
    expect(separator).toHaveAttribute("aria-valuenow", "50");
    expect(window.localStorage.getItem("l16a.review.split")).toBe("0.5");

    unmount();
    window.localStorage.setItem("l16a.review.split", "0.25");
    renderPanel();
    expect(screen.getByRole("separator", { name: "Resize notes and subtract" })).toHaveAttribute(
      "aria-valuenow",
      "25",
    );
  });

  it("disables the splitter when one section is closed", () => {
    renderPanel({ subtractOpen: false });
    const separator = screen.getByRole("separator", { name: "Resize notes and subtract" });
    expect(separator).toHaveAttribute("aria-disabled", "true");
    expect(separator).toHaveAttribute("tabindex", "-1");
    expect(screen.getByTestId("notes-section")).not.toHaveStyle({ "--section-flex": "0.5" });
  });

  it("shows the final version file and toggles both sections", async () => {
    const user = userEvent.setup();
    const onToggleNotes = vi.fn();
    const onToggleSubtract = vi.fn();
    renderPanel({
      finalVersion: {
        audio: "/audiost/output/360ra_stereo_minus_more_vocals_primary.wav",
        label: "360RA MIX",
      },
      notesOpen: false,
      onToggleNotes,
      onToggleSubtract,
      subtractOpen: false,
      variant: "360RA Mix",
    });

    expect(screen.getByText("360ra_stereo_minus_more_vocals_primary.wav")).toBeInTheDocument();
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
    expect(screen.getByRole("button", { name: /360RA Mix notes/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /360RA Mix notes/ }));
    expect(onToggleNotes).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: /^Subtract\+/ }));
    expect(onToggleSubtract).toHaveBeenCalledTimes(1);
  });
});
