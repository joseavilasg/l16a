import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NotesPanel } from "./NotesPanel";

describe("NotesPanel", () => {
  it("renders notes and final version empty state", () => {
    render(<NotesPanel finalVersion={null} variant="Instrumental" />);

    expect(screen.getByText("Instrumental notes")).toBeInTheDocument();
    expect(screen.getByText("No comments yet for this variant.")).toBeInTheDocument();
    expect(screen.getByText("Final version")).toBeInTheDocument();
    expect(screen.getByLabelText("Add note")).toHaveAttribute(
      "placeholder",
      "Note at 00:00.000, then Enter",
    );
  });

  it("shows the selected time in the composer placeholder", () => {
    render(<NotesPanel finalVersion={null} selectedTime={71.205} variant="Instrumental" />);

    expect(screen.getByLabelText("Add note")).toHaveAttribute(
      "placeholder",
      "Note at 01:11.205, then Enter",
    );
  });

  it("adds a note at the selected time on Enter and ignores blank input", async () => {
    const user = userEvent.setup();
    const onAddComment = vi.fn();
    render(
      <NotesPanel
        finalVersion={null}
        onAddComment={onAddComment}
        selectedTime={71.205}
        variant="Instrumental"
      />,
    );
    const input = screen.getByLabelText("Add note");

    fireEvent.keyDown(input, { key: "Enter" });
    await user.type(input, "   {Enter}");
    expect(onAddComment).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "Keep this detail{Enter}");
    expect(onAddComment).toHaveBeenCalledWith("Keep this detail", 71.205);
    expect(input).toHaveValue("");
  });

  it("lists comments by time and seeks when a timestamp is clicked", async () => {
    const user = userEvent.setup();
    const onSelectComment = vi.fn();
    render(
      <NotesPanel
        comments={[
          { id: "b", text: "Later note", time_seconds: 30 },
          { id: "a", text: "Earlier note", time_seconds: 5.5 },
        ]}
        finalVersion={null}
        onSelectComment={onSelectComment}
        variant="Instrumental"
      />,
    );

    const times = screen.getAllByRole("button", { name: /^\d\d:\d\d\.\d\d\d$/ });
    expect(times.map((item) => item.textContent)).toEqual(["00:05.500", "00:30.000"]);
    await user.click(times[1] as HTMLElement);
    expect(onSelectComment).toHaveBeenCalledWith(30);
  });

  it("shows save status and clears the draft on Escape", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <NotesPanel finalVersion={null} saveStatus="saving" variant="Instrumental" />,
    );
    expect(screen.getByText("Saving...")).toBeInTheDocument();

    rerender(<NotesPanel finalVersion={null} saveStatus="error" variant="Instrumental" />);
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
    render(
      <NotesPanel
        comments={[{ id: "c1", text: "Old text", time_seconds: 12.5 }]}
        finalVersion={null}
        onDeleteComment={onDeleteComment}
        onEditComment={onEditComment}
        variant="Instrumental"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Delete note 00:12.500" }));
    expect(onDeleteComment).toHaveBeenCalledWith("c1");

    await user.dblClick(screen.getByText("Old text"));
    const editor = screen.getByLabelText("Edit note 00:12.500 text");
    expect(editor).toHaveValue("Old text");
    await user.clear(editor);
    await user.type(editor, "New text{Enter}");
    expect(onEditComment).toHaveBeenCalledWith("c1", "New text");
    expect(screen.queryByLabelText("Edit note 00:12.500 text")).not.toBeInTheDocument();

    await user.dblClick(screen.getByText("Old text"));
    const secondEditor = screen.getByLabelText("Edit note 00:12.500 text");
    await user.clear(secondEditor);
    await user.type(secondEditor, "Discard{Escape}");
    expect(screen.queryByLabelText("Edit note 00:12.500 text")).not.toBeInTheDocument();
    expect(onEditComment).toHaveBeenCalledTimes(1);
  });

  it("shows the final version file from the manifest", () => {
    render(
      <NotesPanel
        finalVersion={{
          audio: "/audiost/output/360ra_stereo_minus_more_vocals_primary.wav",
          label: "360RA MIX",
        }}
        variant="360RA Mix"
      />,
    );

    expect(screen.getByText("360ra_stereo_minus_more_vocals_primary.wav")).toBeInTheDocument();
  });
});
