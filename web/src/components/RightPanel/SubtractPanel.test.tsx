import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ReviewFile } from "../../api/review";
import type { TrackMixMap } from "../LayoutPanel/trackMix";
import { SubtractPanel, type SubtractPanelProps } from "./SubtractPanel";

const fileA: ReviewFile = {
  area: "postprocessed",
  channels: 2,
  id: "a",
  name: "a.wav",
  relative_path: "a.wav",
  size_bytes: 1,
};
const fileB: ReviewFile = {
  area: "postprocessed",
  channels: 2,
  id: "b",
  name: "b.wav",
  relative_path: "b.wav",
  size_bytes: 1,
};
const virtualFile: ReviewFile = {
  ...fileA,
  id: "virtual-1",
  name: "Virtual",
  virtual: { add: ["a"], formulaId: "f", name: "Virtual", subtract: ["b"] },
};

function renderPanel(overrides: Partial<SubtractPanelProps> = {}) {
  const props: SubtractPanelProps = {
    add: [],
    busy: false,
    editingFormulaId: null,
    error: null,
    formulas: [],
    labelFor: (id) => `label:${id}`,
    layoutFiles: [fileA, fileB, virtualFile],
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
    termOptions: [
      { id: "a", label: "Label A" },
      { id: "b", label: "Label B" },
    ],
    ...overrides,
  };
  return { props, ...render(<SubtractPanel {...props} />) };
}

describe("SubtractPanel", () => {
  it("adds terms from the picker, moves them and removes them", async () => {
    const user = userEvent.setup();
    const onAddTerms = vi.fn();
    const { props, rerender } = renderPanel({ onAddTerms });

    await user.selectOptions(screen.getByLabelText("Choose a term"), "a");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    expect(onAddTerms).toHaveBeenCalledWith("add", ["a"], false);

    await user.selectOptions(screen.getByLabelText("Choose a term"), "b");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    expect(onAddTerms).toHaveBeenCalledWith("subtract", ["b"], false);
    expect(screen.getByLabelText("Choose a term")).toHaveValue("");

    rerender(<SubtractPanel {...props} add={["a"]} subtract={["b"]} />);
    await user.click(screen.getByRole("button", { name: "Move label:a to Subtract" }));
    expect(props.onMoveTerm).toHaveBeenCalledWith("add", "a");
    await user.click(screen.getByRole("button", { name: "Remove label:b from Subtract" }));
    expect(props.onRemoveTerm).toHaveBeenCalledWith("subtract", "b");
  });

  it("drops terms and enables create only with a valid expression", () => {
    const onAddTerms = vi.fn();
    const { rerender, props } = renderPanel({ onAddTerms });
    const dataTransfer = { dataTransfer: { getData: () => "a", setData: vi.fn() } };

    fireEvent.drop(screen.getByTestId("subtract-zone-add"), dataTransfer);
    expect(onAddTerms).toHaveBeenCalledWith("add", ["a"], true);
    expect(screen.getByRole("button", { name: "Create result" })).toBeDisabled();

    rerender(<SubtractPanel {...props} add={["a"]} subtract={["b"]} />);
    expect(screen.getByRole("button", { name: "Create result" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Update result" })).not.toBeInTheDocument();
  });

  it("highlights drop zones while dragging and strengthens the hovered zone", () => {
    renderPanel();
    const addZone = screen.getByTestId("subtract-zone-add");
    const subtractZone = screen.getByTestId("subtract-zone-subtract");
    expect(addZone).toHaveAttribute("data-drop-state", "idle");
    expect(subtractZone).toHaveAttribute("data-drop-state", "idle");

    fireEvent.dragStart(document.body, {
      dataTransfer: { effectAllowed: "", setData: vi.fn() },
    });
    expect(addZone).toHaveAttribute("data-drop-state", "waiting");
    expect(subtractZone).toHaveAttribute("data-drop-state", "waiting");

    const copyTransfer = { dropEffect: "", effectAllowed: "copy" };
    fireEvent.dragOver(addZone, { dataTransfer: copyTransfer });
    expect(copyTransfer.dropEffect).toBe("copy");
    expect(addZone).toHaveAttribute("data-drop-state", "over");
    expect(subtractZone).toHaveAttribute("data-drop-state", "waiting");

    const moveTransfer = { dropEffect: "", effectAllowed: "move" };
    fireEvent.dragOver(subtractZone, { dataTransfer: moveTransfer });
    expect(moveTransfer.dropEffect).toBe("move");
    expect(subtractZone).toHaveAttribute("data-drop-state", "over");
    expect(addZone).toHaveAttribute("data-drop-state", "waiting");

    fireEvent.dragEnd(document.body);
    expect(addZone).toHaveAttribute("data-drop-state", "idle");
    expect(subtractZone).toHaveAttribute("data-drop-state", "idle");
  });

  it("adds audible, muted and selected layout rows in bulk", async () => {
    const user = userEvent.setup();
    const onAddTerms = vi.fn();
    const mixState: TrackMixMap = {
      a: { balance: 0, gain: 0, mute: false, solo: false },
      b: { balance: 0, gain: 0, mute: true, solo: false },
    };
    renderPanel({ mixState, onAddTerms, selectedIds: ["a"] });

    await user.click(screen.getAllByRole("button", { name: "+ audible" })[0] as HTMLElement);
    expect(onAddTerms).toHaveBeenLastCalledWith("add", ["a"], false);
    await user.click(screen.getAllByRole("button", { name: "+ muted" })[0] as HTMLElement);
    expect(onAddTerms).toHaveBeenLastCalledWith("add", ["b"], false);
    await user.click(screen.getAllByRole("button", { name: "+ selected" })[0] as HTMLElement);
    expect(onAddTerms).toHaveBeenLastCalledWith("add", ["a"], false);
  });

  it("highlights the failed term and shows cancel edit while editing a formula", async () => {
    const onClear = vi.fn();
    renderPanel({
      add: ["a"],
      editingFormulaId: "f1",
      error: "could not decode audio: a.wav",
      errorTermId: "a",
      onClear,
      subtract: ["b"],
    });
    expect(screen.getByText("label:a").parentElement?.className).toMatch(/termError/);
    expect(screen.getByText("label:b").parentElement?.className).not.toMatch(/termError/);
    expect(screen.getByRole("button", { name: "Cancel edit" })).toBeInTheDocument();
  });

  it("locks editing while computing and shows errors and formulas", async () => {
    const user = userEvent.setup();
    const onOpenFormula = vi.fn();
    const onDeleteFormula = vi.fn();
    const onCancel = vi.fn();
    const { rerender, props } = renderPanel({
      add: ["a"],
      busy: true,
      editingFormulaId: "f1",
      formulas: [{ add: ["a"], id: "f1", name: "Saved", subtract: ["b"] }],
      onCancel,
      onDeleteFormula,
      onOpenFormula,
      subtract: ["b"],
    });

    expect(screen.getByText("Computing...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update result" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <SubtractPanel
        {...props}
        busy={false}
        editingFormulaId={null}
        error="audio file not found"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("audio file not found");
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpenFormula).toHaveBeenCalledWith("f1");
    await user.click(screen.getByRole("button", { name: "Delete formula Saved" }));
    expect(onDeleteFormula).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete formula Saved" })).toHaveTextContent(
      "Delete?",
    );
    await user.click(screen.getByRole("button", { name: "Delete formula Saved" }));
    expect(onDeleteFormula).toHaveBeenCalledWith("f1");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(props.onClear).toHaveBeenCalledTimes(1);
  });
});
