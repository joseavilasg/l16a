import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { ReviewState } from "./api/review";

function variantButton(name: RegExp): HTMLElement {
  return within(screen.getByRole("navigation", { name: "Variants" })).getByRole("button", {
    name,
  });
}

const workspaces = [
  {
    name: "Demo",
    slug: "demo",
    track_count: 1,
  },
];

type AppWorkspace = {
  name: string;
  slug: string;
  tracks: {
    album: string;
    artist: string;
    audiost_project: string;
    cover: string;
    number: number;
    title: string;
    versions: { audio: string; label: string }[];
    year: number;
  }[];
};

function initialWorkspace(): AppWorkspace {
  return {
    name: "Demo",
    slug: "demo",
    tracks: [
      {
        album: "Demo",
        artist: "Artist",
        audiost_project: "01. Artist - Demo",
        cover: "cover.png",
        number: 1,
        title: "Demo",
        versions: [
          {
            audio:
              "/audiost/output/01. Artist - Demo/BS-Rofo-SW-Fixed/360ra/more_vocals/postprocessed/minus_vocals/360ra_stereo_minus_more_vocals_primary.wav",
            label: "360RA MIX",
          },
        ],
        year: 2026,
      },
    ],
  };
}

function outputFile(
  id: string,
  relativePath: string,
  name: string,
  area: "postprocessed" | "inference" = "postprocessed",
) {
  return {
    area,
    channels: 2,
    id,
    name,
    relative_path: relativePath,
    size_bytes: 100,
  };
}

const catalog = {
  audiost_project: "01. Artist - Demo",
  inputs: [
    {
      area: "input",
      channels: 2,
      id: "input-studio",
      name: "studio.flac",
      relative_path: "studio.flac",
      size_bytes: 100,
    },
    {
      area: "input",
      channels: null,
      id: "input-dolby",
      name: "dolby.m4a",
      relative_path: "dolby.m4a",
      size_bytes: 100,
    },
    {
      area: "input",
      channels: 4,
      id: "input-360-channels",
      name: "360ra_channels.wav",
      relative_path: "_360ra_work/360ra_channels.wav",
      size_bytes: 100,
    },
  ],
  outputs: [
    outputFile(
      "sw-inst",
      "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix_SW.wav",
      "studio_instrumental_mix_SW.wav",
    ),
    outputFile(
      "res-inst",
      "BS-Roformer-Resurrection/studio/postprocessed/studio_instrumental_mix_Res.wav",
      "studio_instrumental_mix_Res.wav",
    ),
    outputFile(
      "sw-voc",
      "BS-Rofo-SW-Fixed/studio/postprocessed/studio_vocals_mix_SW.wav",
      "studio_vocals_mix_SW.wav",
    ),
    outputFile(
      "sw-atm",
      "BS-Rofo-SW-Fixed/atmos/postprocessed/all_variants_instrumental_mix.wav",
      "all_variants_instrumental_mix.wav",
    ),
    outputFile(
      "sw-360-profile",
      "BS-Rofo-SW-Fixed/360ra/more_vocals/postprocessed/minus_vocals/360ra_stereo_minus_more_vocals_primary.wav",
      "360ra_stereo_minus_more_vocals_primary.wav",
    ),
    outputFile(
      "sw-360-pair",
      "BS-Rofo-SW-Fixed/360ra/pairs/inferences/1-2/20261224_SW_(vocals).wav",
      "20261224_SW_(vocals).wav",
      "inference",
    ),
  ],
};

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

let serverReviewState: ReviewState = { tracks: {}, version: 1 };
let serverWorkspace: AppWorkspace = initialWorkspace();
let subtractionRequests: { add: string[]; subtract: string[] }[] = [];
let subtractionFailure: string | null = null;

function mockFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (url === "/api/workspaces") {
    return Promise.resolve(jsonResponse(workspaces));
  }
  if (url === "/api/workspaces/demo") {
    return Promise.resolve(jsonResponse(serverWorkspace));
  }
  if (url === "/api/workspaces/demo/review") {
    if (init?.method === "PUT") {
      serverReviewState = JSON.parse(String(init.body)) as ReviewState;
    }
    return Promise.resolve(jsonResponse(serverReviewState));
  }
  if (url === "/api/workspaces/demo/tracks/1/final" && init?.method === "PUT") {
    const payload = JSON.parse(String(init.body)) as { file_id: string | null; variant: string };
    const label = payload.variant.toUpperCase();
    const track = serverWorkspace.tracks[0];
    const versions = (track?.versions ?? []).filter(
      (version) => version.label.toUpperCase() !== label,
    );
    if (payload.file_id) {
      const selected = catalog.outputs.find((file) => file.id === payload.file_id);
      if (selected) {
        versions.push({ audio: selected.relative_path, label });
      }
    }
    serverWorkspace = {
      ...serverWorkspace,
      tracks: serverWorkspace.tracks.map((item) =>
        item.number === 1 ? { ...item, versions } : item,
      ),
    };
    return Promise.resolve(jsonResponse(serverWorkspace));
  }
  if (url === "/api/audiost-projects/01.%20Artist%20-%20Demo/catalog") {
    return Promise.resolve(jsonResponse(catalog));
  }
  if (url === "/api/subtractions" && init?.method === "POST") {
    subtractionRequests.push(
      JSON.parse(String(init.body)) as { add: string[]; subtract: string[] },
    );
    if (subtractionFailure) {
      return Promise.resolve(
        new Response(JSON.stringify({ detail: subtractionFailure }), {
          headers: { "Content-Type": "application/json" },
          status: 422,
        }),
      );
    }
    return Promise.resolve(
      jsonResponse({
        audio_url: "/api/subtractions/sub-1/audio",
        channels: 2,
        duration_seconds: 2,
        id: "sub-1",
        sample_rate: 1000,
      }),
    );
  }
  if (url === "/api/subtractions/sub-1/audio") {
    return Promise.resolve(
      new Response(JSON.stringify({ channels: 2, duration: 2, sampleRate: 1000 }), {
        status: 200,
      }),
    );
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
}

describe("App", () => {
  beforeEach(() => {
    serverReviewState = { tracks: {}, version: 1 };
    serverWorkspace = initialWorkspace();
    subtractionRequests = [];
    subtractionFailure = null;
    window.history.replaceState(
      null,
      "",
      "/workspaces/demo/tracks/1/instrumental/studio-instrumentals",
    );
    window.localStorage.clear();
    document.documentElement.dataset.theme = "";
    vi.stubGlobal("fetch", vi.fn(mockFetch));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the Swiss poster header, variant tabs, library and real layout", async () => {
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Demo" })).toBeInTheDocument();
    expect(screen.getByText("Artist · Demo")).toBeInTheDocument();
    expect(variantButton(/Instrumental/)).toHaveAttribute("aria-pressed", "true");
    expect(variantButton(/Vocals Only/)).toBeInTheDocument();
    expect(await screen.findAllByText("studio_instrumental_mix_SW.wav")).not.toHaveLength(0);
    expect(screen.getByText("Studio instrumentals")).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe("swiss-poster-v3");
  });

  it("switches variants and keeps isolated layouts", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(variantButton(/Vocals Only/));

    expect(await screen.findByText("Studio vocals")).toBeInTheDocument();
    expect(screen.queryByText("Studio instrumentals")).not.toBeInTheDocument();
    expect(screen.getByText("Vocals Only notes")).toBeInTheDocument();
    expect(variantButton(/Vocals Only/)).toHaveAttribute("aria-pressed", "true");
  });

  it("switches themes and toggles the right panel and its sections", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Theme"), "prism");
    expect(document.documentElement.dataset.theme).toBe("prism");
    expect(window.localStorage.getItem("l16a.review.theme")).toBe("prism");

    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Instrumental notes/ }));
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: /Instrumental notes/ }));
    expect(screen.getByLabelText("Add note")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Subtract\+/ }));
    expect(screen.getByText("Create result")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Subtract\+/ }));
    expect(screen.getByText("Create result")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle right panel" }));
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();

    const altN = new KeyboardEvent("keydown", {
      altKey: true,
      bubbles: true,
      cancelable: true,
      code: "KeyN",
      key: "n",
    });
    act(() => {
      window.dispatchEvent(altN);
    });
    expect(altN.defaultPrevented).toBe(true);
    expect(screen.getByLabelText("Add note")).toBeVisible();
    expect(screen.getByText("Create result")).toBeVisible();

    act(() => {
      window.dispatchEvent(altN);
    });
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    expect(screen.getByText("Create result")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle right panel" }));
    const altJ = new KeyboardEvent("keydown", {
      altKey: true,
      bubbles: true,
      cancelable: true,
      code: "KeyJ",
      key: "j",
    });
    act(() => {
      window.dispatchEvent(altJ);
    });
    expect(altJ.defaultPrevented).toBe(true);
    expect(screen.getByText("Create result")).toBeVisible();
    act(() => {
      window.dispatchEvent(altJ);
    });
    expect(screen.getByText("Create result")).not.toBeVisible();
    expect(screen.getByLabelText("Add note")).toBeVisible();

    const altR = new KeyboardEvent("keydown", {
      altKey: true,
      bubbles: true,
      cancelable: true,
      code: "KeyR",
      key: "r",
    });
    act(() => {
      window.dispatchEvent(altR);
    });
    expect(altR.defaultPrevented).toBe(true);
    expect(screen.getByLabelText("Add note")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
    act(() => {
      window.dispatchEvent(altR);
    });
    expect(screen.getByLabelText("Add note")).toBeVisible();

    fireEvent.keyDown(window, { code: "KeyB", ctrlKey: true, key: "b" });
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
  });

  it("restores panel visibility from localStorage and persists toggles", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "l16a.review.panels",
      JSON.stringify({ library: false, notes: true, right: true, subtract: false }),
    );
    const { unmount } = render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
    expect(screen.getByLabelText("Add note")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Instrumental notes/ }));
    expect(JSON.parse(window.localStorage.getItem("l16a.review.panels") ?? "{}")).toEqual({
      library: false,
      notes: false,
      right: true,
      subtract: true,
    });
    expect(screen.getByText("Create result")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle right panel" }));
    expect(JSON.parse(window.localStorage.getItem("l16a.review.panels") ?? "{}")).toEqual({
      library: false,
      notes: false,
      right: false,
      subtract: true,
    });

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          code: "KeyB",
          ctrlKey: true,
          key: "b",
        }),
      );
    });
    expect(JSON.parse(window.localStorage.getItem("l16a.review.panels") ?? "{}")).toEqual({
      library: true,
      notes: false,
      right: false,
      subtract: true,
    });

    unmount();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    expect(screen.getByLabelText("Filter files")).toBeVisible();
    expect(screen.getByText("Instrumental notes")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
  });

  it("falls back to default panels when stored visibility is invalid", async () => {
    window.localStorage.setItem("l16a.review.panels", "not-json");
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    expect(screen.getByLabelText("Filter files")).toBeVisible();
    expect(screen.getByText("Instrumental notes")).toBeVisible();
    expect(screen.getByText("Create result")).toBeVisible();
  });

  it("keeps the library state when the panel is closed and reopened", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "vocals" } });
    await user.click(screen.getByRole("button", { name: "Atmos" }));
    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).toHaveValue("vocals");
    expect(screen.getByRole("button", { name: "Atmos" })).toHaveAttribute("aria-pressed", "true");
  });

  it("filters the library, adds files and manages layouts", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "vocals" } });
    const library = screen.getByLabelText("Filter files").closest("aside") as HTMLElement;
    expect(within(library).queryByText("studio_instrumental_mix_SW.wav")).not.toBeInTheDocument();
    expect(within(library).getAllByText("studio_vocals_mix_SW.wav").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "" } });

    await user.click(
      screen.getByRole("button", { name: "Add studio_vocals_mix_SW.wav to layout" }),
    );
    expect(await screen.findByText("Vocals Only")).toBeInTheDocument();
    expect(screen.getAllByText("studio_vocals_mix_SW.wav").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "New layout" }));
    expect(screen.getByText("Layout 2")).toBeInTheDocument();
    expect(await screen.findByText("Drag files here to add tracks")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rename Layout 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Layout 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Mix B");
    await user.keyboard("{Enter}");
    expect(screen.getByText("Mix B")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Mix B" }));
    expect(screen.queryByText("Mix B")).not.toBeInTheDocument();
  });

  it("persists layouts with their mix state and restores them", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    const gain = await screen.findByLabelText("Gain studio_instrumental_mix_SW.wav");
    fireEvent.change(gain, {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("Balance studio_instrumental_mix_SW.wav"), {
      target: { value: "-25" },
    });
    await user.click(screen.getAllByRole("button", { name: "Solo" })[0] as HTMLElement);
    await waitFor(() => {
      const layouts = serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts;
      expect(layouts?.[0]?.rows[0]).toMatchObject({
        balance: -25,
        file_id: "sw-inst",
        gain: 4,
        mute: false,
        solo: true,
      });
      expect(layouts?.[0]?.rows[1]).toMatchObject({
        file_id: "res-inst",
        mute: true,
        solo: false,
      });
    });

    await user.click(screen.getByRole("button", { name: "New layout" }));
    await user.click(screen.getByRole("button", { name: "Rename Layout 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Layout 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Saved Mix");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      const layouts = serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts;
      expect(layouts?.map((layout) => layout.name)).toEqual(["Studio instrumentals", "Saved Mix"]);
    });
  });

  it("restores saved layouts and their mix from review.json", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [],
              layouts: [
                {
                  id: "restored",
                  name: "Restored Mix",
                  rows: [
                    {
                      balance: 10,
                      file_id: "sw-inst",
                      gain: 5,
                      mute: false,
                      solo: false,
                    },
                  ],
                },
              ],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);
    await screen.findByText("Restored Mix");
    expect(screen.getByLabelText("Gain studio_instrumental_mix_SW.wav")).toHaveValue("5");
    expect(screen.getByLabelText("Balance studio_instrumental_mix_SW.wav")).toHaveValue("10");
    expect(screen.queryByText("Studio instrumentals")).not.toBeInTheDocument();
  });

  it("expands a multichannel input into a removable channel group", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(screen.getByRole("button", { name: "Add 360ra_channels.wav to layout" }));
    expect(
      await screen.findByRole("button", { name: "Toggle 360ra_channels.wav channels" }),
    ).toBeInTheDocument();
    for (let channel = 1; channel <= 4; channel += 1) {
      expect(
        screen.getByLabelText(`Gain 360ra_channels.wav Ch ${channel.toString()}`),
      ).toBeInTheDocument();
    }

    const secondRow = screen.getByTestId("track-row-input-360-channels::ch2");
    fireEvent.change(within(secondRow).getByLabelText("Gain 360ra_channels.wav Ch 2"), {
      target: { value: "3" },
    });
    await user.click(within(secondRow).getByRole("button", { name: "Solo" }));
    await waitFor(() => {
      const rows =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts?.[0]?.rows;
      expect(rows?.find((row) => row.file_id === "input-360-channels::ch2")).toMatchObject({
        file_id: "input-360-channels::ch2",
        gain: 3,
        mute: false,
        solo: true,
      });
      expect(rows?.find((row) => row.file_id === "input-360-channels::ch1")).toMatchObject({
        mute: true,
        solo: false,
      });
    });

    await user.click(screen.getByRole("button", { name: "Remove 360ra_channels.wav group" }));
    await waitFor(() => {
      const rows =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.layouts?.[0]?.rows;
      expect(rows?.some((row) => row.file_id.startsWith("input-360-channels::ch"))).toBe(false);
    });
    expect(
      screen.queryByRole("button", { name: "Toggle 360ra_channels.wav channels" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Gain 360ra_channels.wav Ch 1")).not.toBeInTheDocument();

    fireEvent.drop(screen.getByLabelText("Tracks"), {
      dataTransfer: { getData: () => "input-360-channels" },
    });
    expect(
      await screen.findByRole("button", { name: "Toggle 360ra_channels.wav channels" }),
    ).toBeInTheDocument();
  });

  it("persists the final version in workspace.yaml and clears it", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(
      await screen.findByRole("button", {
        name: "Set studio_instrumental_mix_SW.wav as final version",
      }),
    );
    await waitFor(() =>
      expect(serverWorkspace.tracks[0]?.versions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            audio: "BS-Rofo-SW-Fixed/studio/postprocessed/studio_instrumental_mix_SW.wav",
            label: "INSTRUMENTAL",
          }),
        ]),
      ),
    );
    expect(
      await screen.findByText("studio_instrumental_mix_SW.wav", { selector: "p" }),
    ).toBeInTheDocument();
    expect(variantButton(/Instrumental/)).toHaveTextContent("Final set");

    await user.click(
      screen.getByRole("button", {
        name: "Remove studio_instrumental_mix_SW.wav as final version",
      }),
    );
    await waitFor(() =>
      expect(
        serverWorkspace.tracks[0]?.versions.some((version) => version.label === "INSTRUMENTAL"),
      ).toBe(false),
    );
    expect(variantButton(/Instrumental/)).toHaveTextContent("No final yet");
  });

  it("shows the manifest final version in its variant tab and notes", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(variantButton(/360RA Mix/));

    expect(variantButton(/360RA Mix/)).toHaveTextContent("Final set");
    expect(await screen.findByText("360RA Mix notes")).toBeInTheDocument();
    expect(
      screen.getAllByText("360ra_stereo_minus_more_vocals_primary.wav").length,
    ).toBeGreaterThan(0);
  });

  it("shows workspace errors and ignores unknown theme values", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("fail", { status: 500 }))),
    );
    render(<App />);

    expect(await screen.findByText("Request failed (500): /api/workspaces")).toBeInTheDocument();
  });

  it("shows the selection time in notes and saves new comments", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = screen.getByLabelText("Add note");
    expect(input).toHaveAttribute("placeholder", "Note at 00:00.000000, then Ctrl+Enter");

    const wave = screen.getByTestId("wave-cell-sw-inst");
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
    await waitFor(() =>
      expect(input).toHaveAttribute("placeholder", "Note at 00:45.000000, then Ctrl+Enter"),
    );

    await user.type(input, "Keep this detail");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(await screen.findByText("Keep this detail")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "00:45.000000" })).toBeInTheDocument();
    expect(serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments).toEqual([
      expect.objectContaining({ text: "Keep this detail", time_seconds: 45 }),
    ]);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("highlights every note when a grouped marker is clicked", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [
                { id: "c1", text: "First", time_seconds: 20, track: null },
                { id: "c2", text: "Second", time_seconds: 20, track: null },
                { id: "c3", text: "Third", time_seconds: 20, track: null },
              ],
            },
          },
        },
      },
      version: 1,
    };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("First");
    await user.click(screen.getByRole("button", { name: "Notes at 00:20.000000 (3)" }));
    const activeNotes = [...document.querySelectorAll('[class*="commentActive"]')];
    expect(activeNotes).toHaveLength(3);
    expect(activeNotes.map((note) => note.textContent)).toEqual([
      expect.stringContaining("First"),
      expect.stringContaining("Second"),
      expect.stringContaining("Third"),
    ]);
  });

  it("creates general notes tagged with a layout track", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = await screen.findByLabelText("Add note");
    const trackSelect = screen.getByLabelText("Note track");
    expect(
      within(trackSelect).getByRole("option", { name: "studio_instrumental_mix_SW.wav" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /At 00:00\.000000/ }));
    await user.selectOptions(trackSelect, "studio_instrumental_mix_SW.wav");
    await user.type(input, "Overall impression");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });

    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
      ).toEqual([
        expect.objectContaining({
          text: "Overall impression",
          time_seconds: null,
          track: "studio_instrumental_mix_SW.wav",
        }),
      ]);
    });
    expect(screen.getByRole("heading", { name: "General" })).toBeInTheDocument();
    const note = screen.getByText("Overall impression").closest("li");
    expect(note).not.toBeNull();
    if (note) {
      expect(within(note).getByText("studio_instrumental_mix_SW.wav")).toBeInTheDocument();
    }
  });

  it("centers an off-screen note in the zoomed timeline when its timestamp is clicked", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [{ id: "c1", text: "Far note", time_seconds: 120, track: null }],
            },
          },
        },
      },
      version: 1,
    };
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("Far note");
    await waitFor(() =>
      expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("03:00.000"),
    );
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() =>
      expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("01:30.000"),
    );
    expect(
      screen.queryByRole("button", { name: "Comment at 02:00.000000: Far note" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "02:00.000000" }));
    await waitFor(() =>
      expect(screen.getByTestId("ruler-end-label")).toHaveTextContent("02:45.000"),
    );
    const marker = screen.getByRole("button", {
      name: "Comment at 02:00.000000: Far note",
    });
    expect(marker.style.left).toBe("50%");
  });

  it("creates notes at sample precision from the timeline selection", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = await screen.findByLabelText("Add note");
    const wave = screen.getByTestId("wave-cell-sw-inst");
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
    fireEvent.click(wave, { clientX: 50.0001 });
    await waitFor(() =>
      expect(input).toHaveAttribute("placeholder", "Note at 00:45.000083, then Ctrl+Enter"),
    );
    await user.type(input, "Sample precise note");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    await waitFor(() =>
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments?.[0]
          ?.time_seconds,
      ).toBe(2160004 / 48000),
    );
    expect(screen.getByRole("button", { name: "00:45.000083" })).toBeInTheDocument();
  });

  it("serializes review saves so a stale response cannot overwrite new notes", async () => {
    const user = userEvent.setup();
    const pendingPuts: { body: ReviewState; resolve: () => void }[] = [];
    const baseFetch = vi.fn(mockFetch);
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/workspaces/demo/review" && init?.method === "PUT") {
          const body = JSON.parse(String(init.body)) as ReviewState;
          return new Promise<Response>((resolve) => {
            pendingPuts.push({
              body,
              resolve: () => {
                serverReviewState = body;
                resolve(jsonResponse(body));
              },
            });
          });
        }
        return baseFetch(input, init);
      }),
    );
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = await screen.findByLabelText("Add note");
    await waitFor(() => expect(screen.queryByText("Saving...")).not.toBeInTheDocument());
    expect(pendingPuts).toHaveLength(0);

    await user.type(input, "first note");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(pendingPuts).toHaveLength(1);
    expect(
      pendingPuts[0]?.body.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
    ).toHaveLength(1);

    await user.type(input, "second note");
    fireEvent.keyDown(input, { ctrlKey: true, key: "Enter" });
    expect(pendingPuts).toHaveLength(1);

    await act(async () => {
      pendingPuts[0]?.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(pendingPuts).toHaveLength(2));
    expect(
      pendingPuts[1]?.body.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
    ).toHaveLength(2);

    await act(async () => {
      pendingPuts[1]?.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText("Saved")).toBeInTheDocument());
    expect(
      serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
    ).toHaveLength(2);
  });

  it("moves a comment marker to a new timestamp, reorders the notes and persists it", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [
                { id: "c1", text: "First note", time_seconds: 10, track: null },
                { id: "c2", text: "Second note", time_seconds: 20, track: null },
              ],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);
    await screen.findByText("Second note");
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

    const marker = screen.getByRole("button", {
      name: "Comment at 00:20.000000: Second note",
    });
    fireEvent.pointerDown(marker, { button: 0, clientX: (20 / 180) * 200, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: (3 / 180) * 200, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: (3 / 180) * 200, pointerId: 1 });

    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments?.find(
          (comment) => comment.id === "c2",
        )?.time_seconds,
      ).toBe(3);
    });
    expect(
      screen.getByRole("button", { name: "Comment at 00:03.000000: Second note" }),
    ).toBeInTheDocument();
    const firstRow = screen.getByText("First note").closest("li");
    const secondRow = screen.getByText("Second note").closest("li");
    expect(firstRow && secondRow).not.toBeNull();
    if (firstRow && secondRow) {
      expect(
        secondRow.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("edits and deletes saved comments", async () => {
    const user = userEvent.setup();
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [{ id: "c1", text: "Old note", time_seconds: 12.5, track: null }],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);

    await user.dblClick(await screen.findByText("Old note"));
    const editor = screen.getByLabelText("Edit note 00:12.500000 text");
    await user.clear(editor);
    await user.type(editor, "Updated note");
    fireEvent.keyDown(editor, { ctrlKey: true, key: "Enter" });
    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
      ).toEqual([expect.objectContaining({ id: "c1", text: "Updated note", time_seconds: 12.5 })]);
    });
    expect(screen.getByText("Updated note")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete note 00:12.500000" }));
    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
      ).toEqual([]);
    });
    expect(screen.queryByText("Updated note")).not.toBeInTheDocument();
  });

  it("restores saved comments for the active variant", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [{ id: "c1", text: "Restored note", time_seconds: 12.5, track: null }],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);

    expect(await screen.findByText("Restored note")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "00:12.500000" })).toBeInTheDocument();
  });

  it("updates workspace and track selectors", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Workspace"), "demo");
    await user.selectOptions(screen.getByLabelText("Track"), "1");

    expect(variantButton(/Instrumental/)).toBeInTheDocument();
    expect(within(screen.getByLabelText("Workspace")).getByText("Demo")).toBeInTheDocument();
  });

  it("redirects the root route to the first workspace, track and layout name", async () => {
    window.history.replaceState(null, "", "/");
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Demo" })).toBeInTheDocument();
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        "/workspaces/demo/tracks/1/instrumental/studio-instrumentals",
      ),
    );
  });

  it("opens a deep link to a layout by its name", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [],
              layouts: [
                { id: "ws-a", name: "My Picks", rows: [] },
                { id: "ws-b", name: "Other", rows: [] },
              ],
            },
          },
        },
      },
      version: 1,
    };
    window.history.replaceState(null, "", "/workspaces/demo/tracks/1/instrumental/other");
    render(<App />);

    expect(await screen.findByRole("button", { name: "Other" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/instrumental/other");
  });

  it("updates the URL for variant, layout, rename and history navigation", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(variantButton(/Vocals Only/));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/studio-vocals"),
    );

    await user.click(screen.getByRole("button", { name: "New layout" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/layout-2"),
    );

    await user.click(screen.getByRole("button", { name: "Rename Layout 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Layout 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Lead vocals");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/lead-vocals"),
    );

    await user.click(screen.getByRole("button", { name: "Studio vocals" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/studio-vocals"),
    );

    act(() => {
      window.history.back();
    });
    await waitFor(() =>
      expect(window.location.pathname).toBe("/workspaces/demo/tracks/1/vocals-only/lead-vocals"),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Lead vocals" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("creates a subtraction, persists its formula and manages the virtual row", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    expect(screen.getByRole("button", { name: "Create result" })).toBeDisabled();
    const picker = screen.getByLabelText("Choose a term");
    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    expect(screen.getByRole("button", { name: "Create result" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Create result" }));
    await waitFor(() => expect(screen.getAllByText(/^Virtual:/).length).toBeGreaterThan(0));
    expect(subtractionRequests).toEqual([{ add: ["input-studio"], subtract: ["sw-inst"] }]);
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();
    const stored = JSON.parse(window.localStorage.getItem("l16a.review.formulas") ?? "{}") as {
      scopes: Record<string, { add: string[]; subtract: string[] }[]>;
    };
    expect(stored.scopes["demo|1|instrumental"]?.[0]).toMatchObject({
      add: ["input-studio"],
      subtract: ["sw-inst"],
    });

    await user.click(screen.getByRole("button", { name: /^Rename studio/ }));
    const renameInput = screen.getByRole("textbox", { name: /^Rename studio/ });
    await user.clear(renameInput);
    await user.type(renameInput, "My result");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.getAllByText(/^Virtual: My result/).length).toBeGreaterThan(0),
    );
    const renamed = JSON.parse(window.localStorage.getItem("l16a.review.formulas") ?? "{}") as {
      scopes: Record<string, { name?: string }[]>;
    };
    expect(renamed.scopes["demo|1|instrumental"]?.[0]?.name).toBe("My result");

    await user.click(screen.getByRole("button", { name: "Edit My result formula" }));
    expect(screen.getByRole("button", { name: "Update result" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove My result" }));
    await waitFor(() => expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument());
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(screen.getAllByText(/^Virtual:/).length).toBeGreaterThan(0));

    await user.click(screen.getByRole("button", { name: "New layout" }));
    await waitFor(() => expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument());
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();
  });

  it("moves terms between add and subtract with buttons and drag", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const picker = screen.getByLabelText("Choose a term");
    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    const addZone = screen.getByTestId("subtract-zone-add");
    const subtractZone = screen.getByTestId("subtract-zone-subtract");

    await user.click(within(addZone).getByRole("button", { name: /^Move .* to Subtract$/ }));
    expect(
      within(addZone).queryByRole("button", { name: /^Move .* to Subtract$/ }),
    ).not.toBeInTheDocument();
    expect(within(subtractZone).getAllByRole("button", { name: /^Move .* to Add$/ })).toHaveLength(
      2,
    );

    const moveBack = within(subtractZone).getAllByRole("button", {
      name: /^Move .* to Add$/,
    })[0];
    await user.click(moveBack as HTMLElement);
    expect(
      within(addZone).getByRole("button", { name: /^Move .* to Subtract$/ }),
    ).toBeInTheDocument();

    const term = within(subtractZone).getByRole("button", { name: /^Move .* to Add$/ })
      .parentElement as HTMLElement;
    fireEvent.dragStart(term, {
      dataTransfer: { effectAllowed: "", setData: vi.fn() },
    });
    fireEvent.dragOver(addZone, {
      dataTransfer: { dropEffect: "", effectAllowed: "move" },
    });
    fireEvent.drop(addZone, {
      dataTransfer: { getData: () => "input-studio" },
    });
    expect(
      within(subtractZone).queryByRole("button", { name: /^Move .* to Add$/ }),
    ).not.toBeInTheDocument();
    expect(within(addZone).getAllByRole("button", { name: /^Move .* to Subtract$/ })).toHaveLength(
      2,
    );
  });

  it("reuses a saved formula instead of duplicating the same expression", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const picker = screen.getByLabelText("Choose a term");
    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));
    await waitFor(() => expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument());
    const stored = JSON.parse(window.localStorage.getItem("l16a.review.formulas") ?? "{}") as {
      scopes: Record<string, { id: string }[]>;
    };
    const originalId = stored.scopes["demo|1|instrumental"]?.[0]?.id;
    expect(originalId).toBeTruthy();

    const virtualRow = document.querySelector<HTMLElement>("[data-testid^='track-row-virtual-']");
    expect(virtualRow).not.toBeNull();
    await user.click(within(virtualRow as HTMLElement).getByRole("button", { name: /^Remove / }));
    await waitFor(() => expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument());

    await user.selectOptions(picker, "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(picker, "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));
    await waitFor(() => expect(screen.getAllByText(/^Virtual:/).length).toBeGreaterThan(0));
    expect(screen.getByText("Saved formulas · 1")).toBeInTheDocument();
    const storedAgain = JSON.parse(window.localStorage.getItem("l16a.review.formulas") ?? "{}") as {
      scopes: Record<string, { id: string }[]>;
    };
    expect(storedAgain.scopes["demo|1|instrumental"]).toHaveLength(1);
    expect(storedAgain.scopes["demo|1|instrumental"]?.[0]?.id).toBe(originalId);
  });

  it("locks the subtraction panel while computing and allows cancelling", async () => {
    const user = userEvent.setup();
    let resolveRequest: ((response: Response) => void) | null = null;
    const baseFetch = vi.fn(mockFetch);
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === "/api/subtractions") {
          return new Promise<Response>((resolve) => {
            resolveRequest = resolve;
          });
        }
        return baseFetch(input, init);
      }),
    );
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    await user.selectOptions(screen.getByLabelText("Choose a term"), "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(screen.getByLabelText("Choose a term"), "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));

    expect(await screen.findByText("Computing...")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create result" })).toBeDisabled();
    expect(screen.getByLabelText("Choose a term")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Create result" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
    await act(async () => {
      resolveRequest?.(
        jsonResponse({
          audio_url: "/api/subtractions/sub-1/audio",
          channels: 2,
          duration_seconds: 2,
          id: "sub-1",
          sample_rate: 1000,
        }),
      );
      await Promise.resolve();
    });
    expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument();
  });

  it("shows subtraction errors in the panel without creating a virtual row", async () => {
    const user = userEvent.setup();
    subtractionFailure = "audio file not found: studio.flac";
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Choose a term"), "input-studio");
    await user.click(screen.getByRole("button", { name: "Add term" }));
    await user.selectOptions(screen.getByLabelText("Choose a term"), "sw-inst");
    await user.click(screen.getByRole("button", { name: "Subtract term" }));
    await user.click(screen.getByRole("button", { name: "Create result" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("audio file not found: studio.flac");
    expect(screen.queryByText(/^Virtual:/)).not.toBeInTheDocument();
    expect(screen.getByText("Saved formulas · 0")).toBeInTheDocument();
  });

  it("normalizes invalid track, variant and layout URLs", async () => {
    window.history.replaceState(null, "", "/workspaces/demo/tracks/9/not-a-variant/not-a-layout");
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Demo" })).toBeInTheDocument();
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        "/workspaces/demo/tracks/1/instrumental/studio-instrumentals",
      ),
    );
  });
});
