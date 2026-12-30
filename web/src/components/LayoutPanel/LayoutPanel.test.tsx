import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewFile } from "../../api/review";
import { FakeAudioContext, resetAudioFakes } from "../../test/audioFakes";
import { LayoutPanel } from "./LayoutPanel";

const swFile: ReviewFile = {
  area: "postprocessed",
  channels: 2,
  id: "sw",
  name: "studio_instrumental_mix_SW.wav",
  relative_path: "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix_SW.wav",
  size_bytes: 100,
};

const resFile: ReviewFile = {
  area: "postprocessed",
  channels: 2,
  id: "res",
  name: "studio_instrumental_mix_Res.wav",
  relative_path: "BS-Roformer-Resurrection/studio/postprocessed/studio_instrumental_mix_Res.wav",
  size_bytes: 100,
};

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

function renderPanel(overrides: Partial<Parameters<typeof LayoutPanel>[0]> = {}) {
  const props: Parameters<typeof LayoutPanel>[0] = {
    activeLayoutId: "ws-1",
    files: [swFile, resFile],
    layouts: [{ id: "ws-1", name: "Studio instrumentals" }],
    onDropFileId: vi.fn(),
    onNewLayout: vi.fn(),
    onRemoveFile: vi.fn(),
    onRemoveLayout: vi.fn(),
    onRenameLayout: vi.fn(),
    onSelectLayout: vi.fn(),
    variant: "Instrumental",
    ...overrides,
  };
  return { props, ...render(<LayoutPanel {...props} />) };
}

describe("LayoutPanel", () => {
  beforeEach(() => {
    resetAudioFakes();
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        const parts = url.split("/");
        const id = parts[parts.length - 2] ?? "audio";
        return Promise.resolve(jsonResponse({ duration: 2, id }));
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the whole timeline as the drag image and skips it for virtual rows", async () => {
    const virtualFile: ReviewFile = {
      area: "postprocessed",
      channels: 2,
      id: "virtual-1",
      name: "Virtual: SW - Res",
      relative_path: "",
      size_bytes: 0,
      virtual: {
        add: ["sw"],
        formulaId: "formula-1",
        name: "Virtual: SW - Res",
        subtract: ["res"],
      },
    };
    renderPanel({ files: [swFile, resFile, virtualFile] });
    await screen.findAllByTestId(/^wave-cell-/);
    const clip = screen.getByTitle(swFile.relative_path);
    const setDragImage = vi.fn();
    const dataTransfer = { effectAllowed: "", setData: vi.fn(), setDragImage };

    fireEvent.dragStart(clip, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith("text/plain", "sw");
    expect(setDragImage).toHaveBeenCalledWith(
      screen.getByTestId("wave-cell-sw"),
      expect.any(Number),
      expect.any(Number),
    );

    const virtualClip = document.querySelector(
      "[data-testid='wave-cell-virtual-1'] [draggable='true']",
    );
    expect(virtualClip).toBeNull();
    const virtualCard = document.querySelector("[data-testid='wave-cell-virtual-1']");
    expect(virtualCard).not.toBeNull();
    const virtualHeader = virtualCard?.firstElementChild?.firstElementChild as HTMLElement;
    fireEvent.dragStart(virtualHeader, { dataTransfer });
    expect(setDragImage).toHaveBeenCalledTimes(1);
    expect(dataTransfer.setData).toHaveBeenCalledTimes(1);
  });

  it("marks the virtual row as solo when it is the only audible row after hydration", async () => {
    const virtualFile: ReviewFile = {
      area: "postprocessed",
      channels: 2,
      id: "virtual-1",
      name: "Virtual: SW - Res",
      relative_path: "",
      size_bytes: 0,
      virtual: {
        add: ["sw"],
        formulaId: "formula-1",
        name: "Virtual: SW - Res",
        subtract: ["res"],
      },
    };
    const { props, rerender } = renderPanel({
      files: [swFile, resFile, virtualFile],
      savedMix: {
        res: { balance: 0, gain: 0, mute: true, solo: false },
        sw: { balance: 0, gain: 0, mute: true, solo: false },
      },
    });
    const row = await screen.findByTestId("track-row-virtual-1");
    expect(within(row).getByRole("button", { name: "Solo" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(row).getByRole("button", { name: "Mute" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    const user = userEvent.setup();
    await user.click(within(row).getByRole("button", { name: "Remove Virtual: SW - Res" }));
    rerender(<LayoutPanel {...props} files={[swFile, resFile]} />);
    const swRow = screen.getByTestId("track-row-sw");
    const resRow = screen.getByTestId("track-row-res");
    expect(within(swRow).getByRole("button", { name: "Mute" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(within(resRow).getByRole("button", { name: "Mute" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("groups multichannel inputs with collapsible and removable channel rows", async () => {
    const user = userEvent.setup();
    const onRemoveGroup = vi.fn();
    const sourceChannel = {
      channel: 1,
      channelCount: 4,
      sourceFileId: "multi",
      sourceName: "dolby_channel.wav",
    };
    const sourceFile: ReviewFile = {
      area: "input",
      channel: sourceChannel,
      channels: 1,
      id: "multi::ch1",
      name: "dolby_channel.wav",
      relative_path: "_atmos_work/dolby_channel.wav",
      size_bytes: 100,
    };
    const channelFiles = [1, 2, 3, 4].map((channel) => ({
      ...sourceFile,
      channel: { ...sourceChannel, channel },
      id: `multi::ch${channel.toString()}`,
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ channels: 4, duration: 2, id: "multi" }))),
    );
    renderPanel({ files: channelFiles, onRemoveGroup });

    const toggle = await screen.findByRole("button", {
      name: "Toggle dolby_channel.wav channels",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("4 channels")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Solo" })).toHaveLength(4);
    expect(screen.getByLabelText("Gain dolby_channel.wav Ch 2")).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByLabelText("Gain dolby_channel.wav Ch 2")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(screen.getByLabelText("Gain dolby_channel.wav Ch 4")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove dolby_channel.wav group" }));
    await user.click(screen.getByRole("button", { name: "Remove dolby_channel.wav group" }));
    expect(onRemoveGroup).toHaveBeenCalledWith("multi");
  });

  it("shows empty drop zones when there are no files", () => {
    renderPanel({ files: [] });

    expect(screen.getAllByText("Drag files here to add tracks").length).toBeGreaterThan(0);
  });

  it("selects multiple rows with ctrl-click and ranges with shift-click", async () => {
    const onSelectionChange = vi.fn();
    renderPanel({ onSelectionChange });
    await screen.findAllByTestId(/^wave-cell-/);
    const swRow = screen.getByTestId("track-row-sw");
    const resRow = screen.getByTestId("track-row-res");
    const swSelect = screen.getByRole("button", {
      name: "Select studio_instrumental_mix_SW.wav",
    });
    const resSelect = screen.getByRole("button", {
      name: "Select studio_instrumental_mix_Res.wav",
    });

    fireEvent.click(swSelect);
    expect(swRow.className).toMatch(/selectedRow/);
    expect(resRow.className).not.toMatch(/selectedRow/);

    fireEvent.click(resSelect, { ctrlKey: true });
    expect(swRow.className).toMatch(/selectedRow/);
    expect(resRow.className).toMatch(/selectedRow/);
    expect(onSelectionChange).toHaveBeenLastCalledWith(["sw", "res"]);

    fireEvent.click(swSelect);
    expect(resRow.className).not.toMatch(/selectedRow/);
    fireEvent.click(resSelect, { shiftKey: true });
    expect(swRow.className).toMatch(/selectedRow/);
    expect(resRow.className).toMatch(/selectedRow/);
    expect(onSelectionChange).toHaveBeenLastCalledWith(["sw", "res"]);

    fireEvent.click(resSelect, { ctrlKey: true });
    expect(resRow.className).not.toMatch(/selectedRow/);
  });

  it("plays all tracks together and pauses with the shared transport", async () => {
    const user = userEvent.setup();
    const onRemoveFile = vi.fn();
    const { props } = renderPanel({ onRemoveFile });

    const play = await screen.findByRole("button", { name: "Play" });
    await user.click(play);
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    const context = FakeAudioContext.instances[0];
    expect(context?.sources).toHaveLength(2);
    expect(context?.sources.map((source) => source.started[0])).toEqual([
      { offset: 0, when: 0 },
      { offset: 0, when: 0 },
    ]);

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(context?.sources.every((source) => source.stop.mock.calls.length > 0)).toBe(true);

    await user.click(screen.getByRole("button", { name: "Go to start" }));
    await user.click(screen.getByRole("button", { name: "Forward 5 seconds" }));
    await user.click(screen.getByRole("button", { name: "Back 5 seconds" }));
    await user.click(screen.getByRole("button", { name: "Loop region" }));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await user.click(
      screen.getByRole("button", { name: "Set studio_instrumental_mix_SW.wav as final version" }),
    );
    expect(
      screen.getByRole("button", {
        name: "Remove studio_instrumental_mix_SW.wav as final version",
      }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: "Remove studio_instrumental_mix_SW.wav as final version",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Remove studio_instrumental_mix_SW.wav" }));
    expect(props.onRemoveFile).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Remove studio_instrumental_mix_SW.wav" }),
    ).toHaveTextContent("Remove?");
    await user.click(screen.getByRole("button", { name: "Remove studio_instrumental_mix_SW.wav" }));
    expect(props.onRemoveFile).toHaveBeenCalledWith("sw");
  });

  it("applies mute, solo, gain and balance to the live audio nodes", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole("button", { name: "Play" }));
    await screen.findByRole("button", { name: "Pause" });
    const context = FakeAudioContext.instances[0];
    const swGain = context?.gains[0];
    const resGain = context?.gains[1];
    const swPan = context?.panners[0];
    expect(swGain?.gain.value).toBe(1);
    expect(resGain?.gain.value).toBe(1);

    const [soloSw, soloRes] = screen.getAllByRole("button", { name: "Solo" });
    const [muteSw, muteRes] = screen.getAllByRole("button", { name: "Mute" });
    await user.click(muteSw as HTMLElement);
    expect(muteSw).toHaveAttribute("aria-pressed", "true");
    expect(soloRes).toHaveAttribute("aria-pressed", "true");
    expect(swGain?.gain.value).toBe(0);
    expect(resGain?.gain.value).toBe(1);
    await user.click(soloSw as HTMLElement);
    expect(swGain?.gain.value).toBe(1);
    expect(resGain?.gain.value).toBe(0);
    await user.click(soloRes as HTMLElement);
    expect(swGain?.gain.value).toBe(0);
    expect(resGain?.gain.value).toBe(1);
    await user.click(muteRes as HTMLElement);
    expect(swGain?.gain.value).toBe(1);
    expect(resGain?.gain.value).toBe(0);

    fireEvent.change(screen.getByLabelText("Gain studio_instrumental_mix_SW.wav"), {
      target: { value: "3" },
    });
    fireEvent.change(screen.getByLabelText("Balance studio_instrumental_mix_SW.wav"), {
      target: { value: "-20" },
    });
    expect(screen.getByLabelText("Gain studio_instrumental_mix_SW.wav")).toHaveValue("3");
    expect(swGain?.gain.value).toBeCloseTo(10 ** (3 / 20));
    expect(swPan?.pan.value).toBeCloseTo(-0.2);
    expect(resGain?.gain.value).toBe(0);

    await user.click(muteRes as HTMLElement);
    await user.click(soloRes as HTMLElement);
    expect(swGain?.gain.value).toBe(0);
    expect(resGain?.gain.value).toBe(1);
    await user.click(muteSw as HTMLElement);
    expect(soloRes).toHaveAttribute("aria-pressed", "false");
    expect(muteSw).toHaveAttribute("aria-pressed", "false");
    expect(swGain?.gain.value).toBeCloseTo(10 ** (3 / 20));
    expect(resGain?.gain.value).toBe(1);
    await user.click(muteSw as HTMLElement);
    expect(soloRes).toHaveAttribute("aria-pressed", "true");
    expect(muteSw).toHaveAttribute("aria-pressed", "true");
    expect(swGain?.gain.value).toBe(0);
    expect(resGain?.gain.value).toBe(1);
  });

  it("resets gain and balance to their defaults on double click", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole("button", { name: "Play" }));
    await screen.findByRole("button", { name: "Pause" });
    const context = FakeAudioContext.instances[0];
    const gain = screen.getByLabelText("Gain studio_instrumental_mix_SW.wav");
    const balance = screen.getByLabelText("Balance studio_instrumental_mix_SW.wav");

    fireEvent.change(gain, { target: { value: "6" } });
    fireEvent.change(balance, { target: { value: "40" } });
    expect(gain).toHaveValue("6");
    expect(balance).toHaveValue("40");

    fireEvent.doubleClick(gain);
    fireEvent.doubleClick(balance);
    expect(gain).toHaveValue("0");
    expect(balance).toHaveValue("0");
    expect(gain).toHaveAttribute("title", "Gain: 0 dB (double-click resets)");
    expect(balance).toHaveAttribute("title", "Balance: 0 (double-click resets)");
    expect(context?.gains[0]?.gain.value).toBeCloseTo(1);
    expect(context?.panners[0]?.pan.value).toBe(0);
  });

  it("changes only the selected track when mute is toggled during solo", async () => {
    const user = userEvent.setup();
    const guitarFile: ReviewFile = {
      ...swFile,
      id: "guitar",
      name: "guitar.wav",
      relative_path: "BS-Rofo-SW-Fixed/studio/postprocessed/guitar.wav",
    };
    renderPanel({ files: [swFile, resFile, guitarFile] });
    await user.click(await screen.findByRole("button", { name: "Play" }));
    await screen.findByRole("button", { name: "Pause" });
    const context = FakeAudioContext.instances[0];
    const swGain = context?.gains[0];
    const resGain = context?.gains[1];
    const guitarGain = context?.gains[2];

    const muteButtons = screen.getAllByRole("button", { name: "Mute" });
    const soloButtons = screen.getAllByRole("button", { name: "Solo" });
    const muteSw = muteButtons[0];
    const muteGuitar = muteButtons[2];
    const soloRes = soloButtons[1];

    await user.click(soloRes as HTMLElement);
    expect(soloRes).toHaveAttribute("aria-pressed", "true");
    expect(muteSw).toHaveAttribute("aria-pressed", "true");
    expect(muteGuitar).toHaveAttribute("aria-pressed", "true");
    expect(swGain?.gain.value).toBe(0);
    expect(resGain?.gain.value).toBe(1);
    expect(guitarGain?.gain.value).toBe(0);

    await user.click(muteSw as HTMLElement);
    expect(soloRes).toHaveAttribute("aria-pressed", "false");
    expect(muteSw).toHaveAttribute("aria-pressed", "false");
    expect(muteGuitar).toHaveAttribute("aria-pressed", "true");
    expect(swGain?.gain.value).toBe(1);
    expect(resGain?.gain.value).toBe(1);
    expect(guitarGain?.gain.value).toBe(0);

    await user.click(muteSw as HTMLElement);
    expect(soloRes).toHaveAttribute("aria-pressed", "true");
    expect(muteSw).toHaveAttribute("aria-pressed", "true");
    expect(muteGuitar).toHaveAttribute("aria-pressed", "true");
    expect(swGain?.gain.value).toBe(0);
    expect(resGain?.gain.value).toBe(1);
    expect(guitarGain?.gain.value).toBe(0);
  });

  it("selects rows and handles layout and drop actions", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    const row = screen.getByTestId("track-row-res");
    await user.click(screen.getByTestId("wave-cell-res"));
    expect(row.className).toMatch(/selectedRow/);

    await user.click(screen.getByRole("button", { name: "Studio instrumentals" }));
    expect(props.onSelectLayout).toHaveBeenCalledWith("ws-1");
    await user.click(screen.getByRole("button", { name: "Remove Studio instrumentals" }));
    await user.click(screen.getByRole("button", { name: "Remove Studio instrumentals" }));
    expect(props.onRemoveLayout).toHaveBeenCalledWith("ws-1");
    await user.click(screen.getByRole("button", { name: "New layout" }));
    expect(props.onNewLayout).toHaveBeenCalled();

    const data = {
      effectAllowed: "",
      getData: (name: string) => (name === "text/plain" ? "res" : ""),
      setData: () => {},
    };
    fireEvent.dragOver(screen.getByLabelText("Add tracks"));
    fireEvent.drop(screen.getByLabelText("Add tracks"), { dataTransfer: data });
    expect(props.onDropFileId).toHaveBeenCalledWith("res");
  });

  it("marks the selection while playing without seeking or stopping playback", async () => {
    const user = userEvent.setup();
    const { container } = renderPanel({ files: [swFile, resFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    const wave = screen.getByTestId("wave-cell-sw");
    Object.defineProperty(wave, "getBoundingClientRect", {
      value: () => ({
        bottom: 100,
        height: 100,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });

    fireEvent.click(wave, { clientX: 50 });
    await waitFor(() => expect(screen.getByText("00:00.500")).toBeInTheDocument());
    expect(screen.getByTestId("track-row-sw").className).toMatch(/selectedRow/);
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(FakeAudioContext.instances[0]?.sources).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    const context = FakeAudioContext.instances[0];
    expect(context?.sources.at(-1)?.started.at(-1)?.offset).toBeCloseTo(0.5);
    const sourceCount = context?.sources.length ?? 0;
    fireEvent.click(wave, { clientX: 150 });
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(context?.sources.length).toBe(sourceCount);
    expect(context?.sources.every((source) => source.stop.mock.calls.length === 0)).toBe(true);
    const marker = container.querySelector("[class*='anchorMarker']") as HTMLElement;
    await waitFor(() => expect(marker.style.left).toBe("75%"));
    expect(screen.getByText("00:00.500")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByText("00:01.500")).toBeInTheDocument());
    await user.click(screen.getAllByRole("button", { name: "Mute" })[0] as HTMLElement);
    expect(screen.getByText("00:01.500")).toBeInTheDocument();
  });

  it("reports the selection time and seeks when a note timestamp is clicked", async () => {
    const user = userEvent.setup();
    const onSelectionTimeChange = vi.fn();
    const { props, rerender } = renderPanel({ files: [swFile], onSelectionTimeChange });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    const wave = screen.getByTestId("wave-cell-sw");
    Object.defineProperty(wave, "getBoundingClientRect", {
      value: () => ({
        bottom: 100,
        height: 100,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    fireEvent.click(wave, { clientX: 50 });
    await waitFor(() => expect(onSelectionTimeChange).toHaveBeenLastCalledWith(0.5));

    rerender(<LayoutPanel {...props} seekRequest={{ time: 1.5, token: 1 }} />);
    await waitFor(() =>
      expect(screen.getByTestId("transport-time")).toHaveTextContent("00:01.500"),
    );
    expect(onSelectionTimeChange).toHaveBeenLastCalledWith(1.5);
  });

  it("keeps the playhead still when selecting while paused", async () => {
    const user = userEvent.setup();
    const { container } = renderPanel({ files: [swFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    const wave = screen.getByTestId("wave-cell-sw");
    Object.defineProperty(wave, "getBoundingClientRect", {
      value: () => ({
        bottom: 100,
        height: 100,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    const playhead = () => container.querySelector("[class*='timelinePlayhead']") as HTMLElement;
    const marker = () => container.querySelector("[class*='anchorMarker']") as HTMLElement;

    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    fireEvent.click(wave, { clientX: 50 });
    await waitFor(() => expect(marker().style.left).toBe("25%"));
    await user.click(screen.getByRole("button", { name: "Pause" }));
    const pausedPosition = screen.getByTestId("transport-time").textContent;
    const pausedPlayhead = playhead().style.left;

    fireEvent.click(wave, { clientX: 150 });
    await waitFor(() => expect(marker().style.left).toBe("75%"));
    expect(screen.getByTestId("transport-time").textContent).toBe(pausedPosition);
    expect(playhead().style.left).toBe(pausedPlayhead);
  });

  it("stops at the anchor marker and plays from it again", async () => {
    const user = userEvent.setup();
    const { container } = renderPanel({ files: [swFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    const wave = screen.getByTestId("wave-cell-sw");
    Object.defineProperty(wave, "getBoundingClientRect", {
      value: () => ({
        bottom: 100,
        height: 100,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    const marker = () => container.querySelector("[class*='anchorMarker']") as HTMLElement;
    const playhead = () => container.querySelector("[class*='timelinePlayhead']") as HTMLElement;
    fireEvent.click(wave, { clientX: 50 });
    await waitFor(() => expect(marker().style.left).toBe("25%"));

    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    const context = FakeAudioContext.instances[0];
    await act(async () => {
      if (context) {
        context.currentTime = 0.8;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 80);
      });
    });
    await waitFor(() => expect(playhead().style.left).toBe("65%"));
    expect(marker().style.left).toBe("25%");

    await user.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByText("00:00.500")).toBeInTheDocument());
    expect(container.querySelector("[class*='timelinePlayhead']")).toBeNull();
    expect(marker().style.left).toBe("25%");
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(container.querySelector("[class*='timelinePlayhead']")).toBeInTheDocument();
    expect(context?.sources.at(-1)?.started.at(-1)?.offset).toBeCloseTo(0.5);
  });

  it("keeps the anchor on pause and resumes from the paused position", async () => {
    const user = userEvent.setup();
    const { container } = renderPanel({ files: [swFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    const wave = screen.getByTestId("wave-cell-sw");
    Object.defineProperty(wave, "getBoundingClientRect", {
      value: () => ({
        bottom: 100,
        height: 100,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    fireEvent.click(wave, { clientX: 50 });
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    const context = FakeAudioContext.instances[0];
    await act(async () => {
      if (context) {
        context.currentTime = 0.8;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 80);
      });
    });
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(context?.sources.at(-1)?.started.at(-1)?.offset).toBeCloseTo(1.3);
    expect(container.querySelector("[class*='anchorMarker']")).toBeInTheDocument();
  });

  it("maps Space to play/stop and P to pause/resume", async () => {
    const user = userEvent.setup();
    renderPanel({ files: [swFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    fireEvent.keyDown(window, { code: "Space", key: " " });
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    fireEvent.keyDown(window, { code: "KeyP", key: "p" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument());
    fireEvent.keyDown(window, { code: "KeyP", key: "P" });
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    fireEvent.keyDown(window, { code: "Space", key: " " });
    await waitFor(() => expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument());
    expect(screen.getByText("00:00.000")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
  });

  it("keeps Space as play/stop when a button or the waveform has focus", async () => {
    renderPanel({ files: [swFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));

    const play = screen.getByRole("button", { name: "Play" });
    play.focus();
    fireEvent.keyDown(play, { code: "Space", key: " " });
    fireEvent.keyUp(play, { code: "Space", key: " " });
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();

    const wave = screen.getByTestId("wave-cell-sw");
    wave.focus();
    fireEvent.keyDown(wave, { code: "Space", key: " " });
    fireEvent.keyUp(wave, { code: "Space", key: " " });
    expect(await screen.findByRole("button", { name: "Play" })).toBeInTheDocument();
  });

  it("moves the selection to the start and end with Home and End", async () => {
    const { container } = renderPanel({ files: [swFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    const marker = () => container.querySelector("[class*='anchorMarker']") as HTMLElement;

    fireEvent.keyDown(window, { code: "End", key: "End" });
    await waitFor(() => expect(screen.getByText("00:02.000")).toBeInTheDocument());
    expect(marker().style.left).toBe("100%");

    fireEvent.keyDown(window, { code: "Home", key: "Home" });
    await waitFor(() => expect(screen.getByText("00:00.000")).toBeInTheDocument());
    expect(marker().style.left).toBe("0%");
  });

  it("resizes a timeline from its bottom handle", async () => {
    renderPanel({ files: [swFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    const row = screen.getByTestId("track-row-sw");
    Object.defineProperty(row, "getBoundingClientRect", {
      value: () => ({
        bottom: 300,
        height: 300,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    const handle = screen.getByRole("button", {
      name: "Resize studio_instrumental_mix_SW.wav timeline",
    });
    fireEvent.pointerDown(handle, { button: 0, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 0, pointerId: 1 });
    expect(row.style.height).toBe("200px");
    fireEvent.pointerUp(window, { pointerId: 1 });
    fireEvent.pointerMove(window, { clientY: 400, pointerId: 1 });
    expect(row.style.height).toBe("200px");

    fireEvent.doubleClick(handle);
    expect(row.style.height).toBe("");
  });

  it("selects a track from the empty row panel without moving the playhead", async () => {
    renderPanel({ files: [swFile, resFile] });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(2));
    const row = screen.getByTestId("track-row-res");
    fireEvent.click(row.querySelector("[class*='rowSelectArea']") as HTMLElement);
    expect(row.className).toMatch(/selectedRow/);
    expect(screen.getByText("00:00.000")).toBeInTheDocument();
  });

  it("handles play rejection and audio load errors", async () => {
    const user = userEvent.setup();
    class RejectingAudioContext extends FakeAudioContext {
      override resume = vi.fn(() => Promise.reject(new Error("blocked")));
    }
    vi.stubGlobal("AudioContext", RejectingAudioContext);
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("missing", { status: 500 }))),
    );
    renderPanel();

    expect(await screen.findAllByText(/Could not load audio/, {}, { timeout: 2000 })).toHaveLength(
      2,
    );
    await user.click(await screen.findByRole("button", { name: "Play" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    });
  });

  it("clears the load error and shows the waveform when playback recovers the audio", async () => {
    const user = userEvent.setup();
    let allowRes = false;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        const parts = url.split("/");
        const id = parts[parts.length - 2] ?? "audio";
        if (id === "res" && !allowRes) {
          return Promise.resolve(new Response("missing", { status: 500 }));
        }
        return Promise.resolve(jsonResponse({ duration: 2, id }));
      }),
    );
    renderPanel();

    expect(
      await screen.findByText(/Could not load audio/, {}, { timeout: 2000 }),
    ).toBeInTheDocument();
    expect(screen.getAllByTestId("waveform")).toHaveLength(1);

    allowRes = true;
    await user.click(screen.getByRole("button", { name: "Play" }));
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(2));
    expect(screen.queryByText(/Could not load audio/)).not.toBeInTheDocument();
  });

  it("renames layouts inline and cancels with Escape", async () => {
    const user = userEvent.setup();
    const { props } = renderPanel();

    await user.click(screen.getByRole("button", { name: "Rename Studio instrumentals" }));
    const input = screen.getByRole("textbox", { name: "Rename Studio instrumentals" });
    await user.clear(input);
    await user.type(input, "Mix A");
    await user.keyboard("{Enter}");
    expect(props.onRenameLayout).toHaveBeenCalledWith("ws-1", "Mix A");

    await user.click(screen.getByRole("button", { name: "Rename Studio instrumentals" }));
    await user.type(screen.getByRole("textbox", { name: "Rename Studio instrumentals" }), "Cancel");
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("textbox", { name: "Rename Studio instrumentals" }),
    ).not.toBeInTheDocument();
    expect(props.onRenameLayout).toHaveBeenCalledTimes(1);
  });

  it("draws stereo waves, zooms with the wheel and creates a loop region", async () => {
    const { container } = renderPanel();
    await waitFor(() => {
      expect(screen.getAllByTestId("waveform")).toHaveLength(2);
    });
    for (const waveform of screen.getAllByTestId("waveform")) {
      expect(waveform.querySelector("canvas")).toBeInTheDocument();
      expect(waveform.textContent).toContain("L");
      expect(waveform.textContent).toContain("R");
    }

    const timeline = screen.getByLabelText("Timeline");
    const ruler = screen.getByLabelText("Loop selection ruler");
    expect(container.querySelector('[class*="timelineBody"]')).toContainElement(ruler);
    Object.defineProperty(ruler, "getBoundingClientRect", {
      value: () => ({
        bottom: 28,
        height: 28,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });

    fireEvent.wheel(timeline, { deltaY: 100 });
    fireEvent.wheel(timeline, { altKey: true, clientX: 100, deltaY: -100 });
    fireEvent.wheel(timeline, { deltaY: 100, shiftKey: true });

    fireEvent.pointerDown(ruler, { button: 0, clientX: 20, pointerId: 1 });
    fireEvent.pointerMove(ruler, { clientX: 120, pointerId: 1 });
    fireEvent.pointerUp(ruler, { clientX: 120, pointerId: 1 });
    expect(screen.getByRole("button", { name: "Loop region" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(container.querySelectorAll("[class*='rowLoop']").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("[class*='timelinePlayhead']").length).toBe(0);

    fireEvent.pointerDown(ruler, { button: 0, clientX: 80, pointerId: 1 });
    fireEvent.pointerUp(ruler, { clientX: 80, pointerId: 1 });
    expect(screen.getByRole("button", { name: "Loop region" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.doubleClick(ruler);
  });

  it("renders comment markers on the ruler, seeks on click and moves them by drag", async () => {
    const onSelectComment = vi.fn();
    const onMoveComments = vi.fn();
    const comments = [
      { id: "c1", media_file_id: null, text: "Lead entry", time_seconds: 0.5 },
      { id: "c2", media_file_id: null, text: "Outside the window", time_seconds: 300 },
    ];
    const { container } = renderPanel({ comments, onMoveComments, onSelectComment });
    await screen.findAllByTestId("waveform");
    await waitFor(() => expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("00:02.0"));
    const ruler = screen.getByLabelText("Loop selection ruler");
    Object.defineProperty(ruler, "getBoundingClientRect", {
      value: () => ({
        bottom: 28,
        height: 28,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });

    const marker = screen.getByRole("button", { name: "Comment at 00:00.500000: Lead entry" });
    expect(screen.queryByRole("button", { name: /Outside the window/ })).not.toBeInTheDocument();
    expect(container.querySelectorAll('[class*="commentGuide"]')).toHaveLength(2);

    fireEvent.click(marker);
    expect(onSelectComment).toHaveBeenCalledWith([comments[0]]);

    fireEvent.pointerDown(marker, { button: 0, clientX: 50, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 150.003, pointerId: 1 });
    expect(
      screen.getByRole("button", { name: "Comment at 00:01.500021: Lead entry" }),
    ).toBeInTheDocument();
    fireEvent.pointerUp(window, { clientX: 150.003, pointerId: 1 });
    expect(onMoveComments).toHaveBeenCalledWith([{ commentId: "c1", timeSeconds: 72001 / 48000 }]);
    expect(screen.getByRole("button", { name: "Loop region" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("groups nearby comment markers, ignores general notes and moves a group together", async () => {
    const onMoveComments = vi.fn();
    const onSelectComment = vi.fn();
    const comments = [
      { id: "g1", media_file_id: null, text: "General note", time_seconds: null },
      { id: "c1", media_file_id: null, text: "First", time_seconds: 0.5 },
      { id: "c2", media_file_id: null, text: "Second", time_seconds: 0.51 },
    ];
    const { container } = renderPanel({ comments, onMoveComments, onSelectComment });
    await screen.findAllByTestId("waveform");
    await waitFor(() => expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("00:02.0"));
    expect(container.querySelectorAll('[class*="commentGuide"]')).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /General note/ })).not.toBeInTheDocument();
    const group = screen.getByRole("button", { name: "Notes at 00:00.500000 (2)" });
    fireEvent.click(group);
    expect(onSelectComment).toHaveBeenCalledWith([comments[1], comments[2]]);

    const ruler = screen.getByLabelText("Loop selection ruler");
    Object.defineProperty(ruler, "getBoundingClientRect", {
      value: () => ({
        bottom: 28,
        height: 28,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    fireEvent.pointerDown(group, { button: 0, clientX: 50, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 150, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 150, pointerId: 1 });
    expect(onMoveComments).toHaveBeenCalledWith([
      { commentId: "c1", timeSeconds: 1.5 },
      { commentId: "c2", timeSeconds: 1.51 },
    ]);
  });

  it("coalesces multiple wheel zoom events into one animation frame", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      }),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    renderPanel({ files: [swFile] });
    await screen.findByTestId("waveform");
    const ruler = screen.getByLabelText("Loop selection ruler");
    Object.defineProperty(ruler, "getBoundingClientRect", {
      value: () => ({
        bottom: 28,
        height: 28,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    await waitFor(() => expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("00:02.0"));

    const timeline = screen.getByLabelText("Timeline");
    fireEvent.wheel(timeline, { altKey: true, clientX: 0, deltaY: -100 });
    fireEvent.wheel(timeline, { altKey: true, clientX: 200, deltaY: -100 });
    expect(frames).toHaveLength(1);
    act(() => {
      frames.shift()?.(0);
    });
    expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("00:01.6");
  });

  it("renders canvas waveforms for every layout track", async () => {
    renderPanel();
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(2));
    for (const waveform of screen.getAllByTestId("waveform")) {
      expect(waveform.querySelector("canvas")).toBeInTheDocument();
    }
  });

  it("renders a mono wave for single-channel audio and loops playback", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ channels: 1, duration: 2, id: "sw" }))),
    );
    renderPanel({ files: [swFile] });
    await waitFor(() => {
      expect(screen.getAllByTestId("waveform")).toHaveLength(1);
    });
    expect(screen.getByTestId("waveform").querySelector("canvas")).toBeInTheDocument();
    expect(screen.getByTestId("waveform").textContent).not.toContain("R");

    const ruler = screen.getByLabelText("Loop selection ruler");
    Object.defineProperty(ruler, "getBoundingClientRect", {
      value: () => ({
        bottom: 28,
        height: 28,
        left: 0,
        right: 200,
        toJSON: () => ({}),
        top: 0,
        width: 200,
        x: 0,
        y: 0,
      }),
    });
    await user.click(screen.getByRole("button", { name: "Fit timeline" }));
    fireEvent.pointerDown(ruler, { button: 0, clientX: 20, pointerId: 1 });
    fireEvent.pointerUp(ruler, { clientX: 100, pointerId: 1 });
    expect(screen.getByRole("button", { name: "Loop region" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    const context = FakeAudioContext.instances[0];
    expect(context?.sources).toHaveLength(1);
    await act(async () => {
      if (context) {
        context.currentTime = 1.8;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 80);
      });
    });
    await waitFor(() => {
      expect(screen.getByText("00:00.200")).toBeInTheDocument();
    });
    expect(context?.sources.length).toBeGreaterThan(1);
    expect(context?.sources.at(-1)?.started[0]?.offset).toBeCloseTo(0.2);
  });
  it("jumps the zoomed page when playback reaches the right edge", async () => {
    const user = userEvent.setup();
    const { container } = renderPanel({ files: [swFile] });
    await screen.findByRole("button", { name: "Play" });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    const context = FakeAudioContext.instances[0];
    await act(async () => {
      if (context) {
        context.currentTime = 0.5;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 80);
      });
    });
    const playhead = () => container.querySelector("[class*='timelinePlayhead']") as HTMLElement;
    await waitFor(() => expect(playhead().style.left).toBe("50%"));

    await act(async () => {
      if (context) {
        context.currentTime = 1.2;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 80);
      });
    });
    await waitFor(() => expect(playhead().style.left).toBe("20%"));
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
  });

  it("moves the zoomed view when seeking outside the visible range", async () => {
    const user = userEvent.setup();
    const { container } = renderPanel({ files: [swFile] });
    await screen.findByRole("button", { name: "Play" });
    await waitFor(() => expect(screen.getAllByTestId("waveform")).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    const marker = () => container.querySelector("[class*='anchorMarker']") as HTMLElement;
    await user.click(screen.getByRole("button", { name: "Forward 5 seconds" }));
    await waitFor(() => expect(marker().style.left).toBe("100%"));
    await user.click(screen.getByRole("button", { name: "Go to start" }));
    await waitFor(() => expect(marker().style.left).toBe("0%"));
  });

  it("plays a track added while playback is running at the current position", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderPanel({ files: [swFile] });
    await user.click(await screen.findByRole("button", { name: "Play" }));
    await screen.findByRole("button", { name: "Pause" });
    const context = FakeAudioContext.instances[0];
    expect(context?.sources).toHaveLength(1);
    if (context) {
      context.currentTime = 1.4;
    }
    rerender(<LayoutPanel {...props} files={[swFile, resFile]} />);
    await waitFor(() => {
      expect(context?.sources).toHaveLength(2);
    });
    expect(context?.sources[1]?.started[0]?.offset).toBeCloseTo(1.4);
    expect(context?.sources[0]?.stop).not.toHaveBeenCalled();
  });
});
