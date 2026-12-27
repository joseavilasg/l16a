import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ReviewArtifact, ReviewFile } from "../../api/review";
import { LibraryPanel } from "./LibraryPanel";

function artifact(overrides: Partial<ReviewArtifact>): ReviewArtifact {
  return {
    channel_count: null,
    channels: [],
    model: null,
    op: null,
    recipe: null,
    source: null,
    stage: null,
    ...overrides,
  };
}

const studioFile: ReviewFile = {
  area: "input",
  artifact: artifact({ op: "source", stage: "studio" }),
  channels: 2,
  id: "in-studio",
  name: "studio.flac",
  relative_path: "studio.flac",
  size_bytes: 10,
};

const atmosFile: ReviewFile = {
  area: "input",
  artifact: artifact({ op: "source", stage: "atmos" }),
  channels: null,
  id: "in-dolby",
  name: "dolby.m4a",
  relative_path: "dolby.m4a",
  size_bytes: 10,
};

function subtractFile(id: string, model: string): ReviewFile {
  return {
    area: "postprocessed",
    artifact: artifact({
      model,
      recipe: {
        base: { source: "360ra_stereo" },
        op: "subtract",
        terms: [
          {
            model,
            pairs: ["7-8", "11-12"],
            profile: "more_vocals",
            role: "vocals",
            set: "primary",
            stage: "360ra",
          },
        ],
      },
      stage: "360ra",
    }),
    channels: 2,
    id,
    name: `${id}.wav`,
    relative_path: `${model}/360ra/more_vocals/postprocessed/${id}.wav`,
    size_bytes: 10,
  };
}

const swFile = subtractFile("sw", "BS-Rofo-SW-Fixed");
const resFile = subtractFile("res", "BS-Roformer-Resurrection");

function dragStore() {
  const store: Record<string, string> = {};
  return {
    data: {
      effectAllowed: "",
      getData: (name: string) => store[name] ?? "",
      setData: (name: string, value: string) => {
        store[name] = value;
      },
    },
    store,
  };
}

describe("LibraryPanel", () => {
  it("shows input groups, descriptions and adds playable inputs with +", async () => {
    const user = userEvent.setup();
    const onAddFile = vi.fn();
    render(
      <LibraryPanel
        filter=""
        inputs={[studioFile, atmosFile]}
        onAddFile={onAddFile}
        onFilterChange={() => {}}
        outputs={[]}
        workspaceIds={new Set()}
      />,
    );

    expect(screen.getByText("studio")).toBeInTheDocument();
    expect(screen.getByText("original source")).toBeInTheDocument();
    expect(screen.getByText("dolby")).toBeInTheDocument();
    expect(screen.getByText("original source, not playable here")).toBeInTheDocument();
    expect(screen.getByText("n/a")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add studio.flac to workspace" }));
    expect(onAddFile).toHaveBeenCalledWith(studioFile);
    expect(screen.queryByRole("button", { name: "Add dolby.m4a to workspace" })).toBeNull();
  });

  it("renders aligned model chips, hover detail and drag without adding", async () => {
    const user = userEvent.setup();
    const onAddFile = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(
      <LibraryPanel
        filter=""
        inputs={[]}
        onAddFile={onAddFile}
        onFilterChange={() => {}}
        outputs={[swFile, resFile]}
        workspaceIds={new Set()}
      />,
    );

    expect(screen.getByText("360RA stereo − vocals of…")).toBeInTheDocument();
    expect(screen.getByText("more vocals · primary")).toBeInTheDocument();
    expect(screen.getByText("pairs 7-8, 11-12")).toBeInTheDocument();
    expect(screen.getByText("Hover a file to see exactly what it is.")).toBeInTheDocument();

    const swButton = screen.getByRole("button", {
      name: "360RA stereo − [SW vocals · more vocals · primary]",
    });
    const resButton = screen.getByRole("button", {
      name: "360RA stereo − [Res vocals · more vocals · primary]",
    });
    expect(swButton).toBeInTheDocument();
    expect(resButton).toBeInTheDocument();

    await user.hover(swButton);
    expect(
      screen.getByText("360RA stereo − [SW vocals · more vocals · primary]"),
    ).toBeInTheDocument();
    expect(screen.getByText("sw.wav")).toBeInTheDocument();

    await user.click(swButton);
    expect(onAddFile).toHaveBeenCalledWith(swFile);

    const { data, store } = dragStore();
    fireEvent.dragStart(swButton, { dataTransfer: data });
    expect(store["text/plain"]).toBe("sw");

    await user.click(screen.getByRole("button", { name: "Copy path" }));
    expect(writeText).toHaveBeenCalledWith(
      "BS-Rofo-SW-Fixed/360ra/more_vocals/postprocessed/sw.wav",
    );
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("filters by stage and reports copy failures without clipboard", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    render(
      <LibraryPanel
        filter="more_vocals"
        inputs={[studioFile, atmosFile]}
        onAddFile={() => {}}
        onFilterChange={() => {}}
        outputs={[swFile, resFile]}
        workspaceIds={new Set([studioFile.id])}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Atmos" }));
    expect(screen.queryByText("studio")).toBeNull();
    expect(screen.getByText("dolby")).toBeInTheDocument();
    expect(screen.queryByText("360RA stereo − vocals of…")).toBeNull();

    await user.click(screen.getByRole("button", { name: "360RA" }));
    await user.hover(
      screen.getByRole("button", { name: "360RA stereo − [SW vocals · more vocals · primary]" }),
    );
    await user.click(screen.getByRole("button", { name: "Copy path" }));
    expect(screen.getByRole("button", { name: "Copy failed" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByRole("button", { name: "Add studio.flac to workspace" })).toBeDisabled();
  });

  it("forces details open while filtering and records filter typing", async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    const { rerender } = render(
      <LibraryPanel
        filter=""
        inputs={[studioFile]}
        onAddFile={() => {}}
        onFilterChange={onFilterChange}
        outputs={[]}
        workspaceIds={new Set()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "studio" } });
    expect(onFilterChange).toHaveBeenCalledWith("studio");

    rerender(
      <LibraryPanel
        filter="studio"
        inputs={[studioFile]}
        onAddFile={() => {}}
        onFilterChange={onFilterChange}
        outputs={[]}
        workspaceIds={new Set()}
      />,
    );
    const summaries = screen.getAllByText("INPUTS");
    const section = summaries[0]?.closest("details");
    expect(section?.open).toBe(true);

    await user.click(screen.getByRole("button", { name: "Studio" }));
    expect(screen.getByText("studio")).toBeInTheDocument();
  });
});
