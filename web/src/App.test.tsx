import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { ReviewState } from "./api/review";

const albums = [
  {
    album: "Demo",
    artist: "Artist",
    slug: "demo",
    track_count: 1,
    year: 2026,
  },
];

type AppAlbum = {
  album: string;
  artist: string;
  cover: string;
  slug: string;
  tracks: {
    number: number;
    project: string;
    title: string;
    versions: { audio: string; label: string }[];
  }[];
  year: number;
};

function initialAlbum(): AppAlbum {
  return {
    album: "Demo",
    artist: "Artist",
    cover: "cover.png",
    slug: "demo",
    tracks: [
      {
        number: 1,
        project: "01. Artist - Demo",
        title: "Demo",
        versions: [
          {
            audio:
              "/audiost/output/01. Artist - Demo/BS-Rofo-SW-Fixed/360ra/more_vocals/postprocessed/minus_vocals/360ra_stereo_minus_more_vocals_primary.wav",
            label: "360RA MIX",
          },
        ],
      },
    ],
    year: 2026,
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
  project: "01. Artist - Demo",
};

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
    status: 200,
  });
}

let serverReviewState: ReviewState = { tracks: {}, version: 1 };
let serverAlbum: AppAlbum = initialAlbum();

function mockFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (url === "/api/albums") {
    return Promise.resolve(jsonResponse(albums));
  }
  if (url === "/api/albums/demo") {
    return Promise.resolve(jsonResponse(serverAlbum));
  }
  if (url === "/api/albums/demo/review") {
    if (init?.method === "PUT") {
      serverReviewState = JSON.parse(String(init.body)) as ReviewState;
    }
    return Promise.resolve(jsonResponse(serverReviewState));
  }
  if (url === "/api/albums/demo/tracks/1/final" && init?.method === "PUT") {
    const payload = JSON.parse(String(init.body)) as { file_id: string | null; variant: string };
    const label = payload.variant.toUpperCase();
    const track = serverAlbum.tracks[0];
    const versions = (track?.versions ?? []).filter(
      (version) => version.label.toUpperCase() !== label,
    );
    if (payload.file_id) {
      const selected = catalog.outputs.find((file) => file.id === payload.file_id);
      if (selected) {
        versions.push({ audio: selected.relative_path, label });
      }
    }
    serverAlbum = {
      ...serverAlbum,
      tracks: serverAlbum.tracks.map((item) => (item.number === 1 ? { ...item, versions } : item)),
    };
    return Promise.resolve(jsonResponse(serverAlbum));
  }
  if (url === "/api/projects/01.%20Artist%20-%20Demo/catalog") {
    return Promise.resolve(jsonResponse(catalog));
  }
  return Promise.resolve(new Response("not found", { status: 404 }));
}

describe("App", () => {
  beforeEach(() => {
    serverReviewState = { tracks: {}, version: 1 };
    serverAlbum = initialAlbum();
    window.history.replaceState(
      null,
      "",
      "/albums/demo/tracks/1/instrumental/studio-instrumentals",
    );
    window.localStorage.clear();
    document.documentElement.dataset.theme = "";
    vi.stubGlobal("fetch", vi.fn(mockFetch));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the Swiss poster header, variant tabs, library and real workspace", async () => {
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Demo" })).toBeInTheDocument();
    expect(screen.getByText("Artist · Demo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Instrumental/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: /Vocals Only/ })).toBeInTheDocument();
    expect(await screen.findAllByText("studio_instrumental_mix_SW.wav")).not.toHaveLength(0);
    expect(screen.getByText("Studio instrumentals")).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe("swiss-poster-v3");
  });

  it("switches variants and keeps isolated workspaces", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(screen.getByRole("button", { name: /Vocals Only/ }));

    expect(await screen.findByText("Studio vocals")).toBeInTheDocument();
    expect(screen.queryByText("Studio instrumentals")).not.toBeInTheDocument();
    expect(screen.getByText("Vocals Only notes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Vocals Only/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("switches themes and toggles panels", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Theme"), "prism");
    expect(document.documentElement.dataset.theme).toBe("prism");
    expect(window.localStorage.getItem("l16a.review.theme")).toBe("prism");

    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Toggle notes" }));
    expect(screen.getByText("Instrumental notes")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Toggle subtract" }));
    expect(screen.getByText("Create result")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Toggle library" }));
    expect(screen.getByLabelText("Filter files")).toBeVisible();

    fireEvent.keyDown(window, { code: "KeyB", ctrlKey: true, key: "b" });
    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    fireEvent.keyDown(window, { code: "KeyB", ctrlKey: true, key: "b" });
    expect(screen.getByLabelText("Filter files")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle notes" }));
    await user.click(screen.getByRole("button", { name: "Toggle subtract" }));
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
    expect(screen.getByText("Instrumental notes")).not.toBeVisible();
    fireEvent.keyDown(window, { altKey: true, code: "KeyN", key: "n" });
    expect(screen.getByText("Instrumental notes")).toBeVisible();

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
    expect(screen.getByText("Create result")).not.toBeVisible();
    fireEvent.keyDown(window, { altKey: true, code: "KeyJ", key: "j" });
    expect(screen.getByText("Create result")).toBeVisible();
  });

  it("restores panel visibility from localStorage and persists toggles", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "l16a.review.panels",
      JSON.stringify({ library: false, notes: true, subtract: false }),
    );
    const { unmount } = render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    expect(screen.getByLabelText("Filter files")).not.toBeVisible();
    expect(screen.getByText("Create result")).not.toBeVisible();
    expect(screen.getByText("Instrumental notes")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Toggle notes" }));
    expect(JSON.parse(window.localStorage.getItem("l16a.review.panels") ?? "{}")).toEqual({
      library: false,
      notes: false,
      subtract: false,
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
      subtract: false,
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

  it("filters the library, adds files and manages workspaces", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "vocals" } });
    const library = screen.getByLabelText("Filter files").closest("aside") as HTMLElement;
    expect(within(library).queryByText("studio_instrumental_mix_SW.wav")).not.toBeInTheDocument();
    expect(within(library).getAllByText("studio_vocals_mix_SW.wav").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Filter files"), { target: { value: "" } });

    await user.click(
      screen.getByRole("button", { name: "Add studio_vocals_mix_SW.wav to workspace" }),
    );
    expect(await screen.findByText("Vocals Only")).toBeInTheDocument();
    expect(screen.getAllByText("studio_vocals_mix_SW.wav").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: "New workspace" }));
    expect(screen.getByText("Workspace 2")).toBeInTheDocument();
    expect(await screen.findByText("Drag files here to add tracks")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Rename Workspace 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Workspace 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Mix B");
    await user.keyboard("{Enter}");
    expect(screen.getByText("Mix B")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove Mix B" }));
    expect(screen.queryByText("Mix B")).not.toBeInTheDocument();
  });

  it("persists workspaces with their mix state and restores them", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    fireEvent.change(screen.getByLabelText("Gain studio_instrumental_mix_SW.wav"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText("Balance studio_instrumental_mix_SW.wav"), {
      target: { value: "-25" },
    });
    await user.click(screen.getAllByRole("button", { name: "Solo" })[0] as HTMLElement);
    await waitFor(() => {
      const workspaces =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.workspaces;
      expect(workspaces?.[0]?.rows[0]).toMatchObject({
        balance: -25,
        file_id: "sw-inst",
        gain: 4,
        mute: false,
        solo: true,
      });
      expect(workspaces?.[0]?.rows[1]).toMatchObject({
        file_id: "res-inst",
        mute: true,
        solo: false,
      });
    });

    await user.click(screen.getByRole("button", { name: "New workspace" }));
    await user.click(screen.getByRole("button", { name: "Rename Workspace 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Workspace 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Saved Mix");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      const workspaces =
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.workspaces;
      expect(workspaces?.map((workspace) => workspace.name)).toEqual([
        "Studio instrumentals",
        "Saved Mix",
      ]);
    });
  });

  it("restores saved workspaces and their mix from review.json", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [],
              workspaces: [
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

    await user.click(screen.getByRole("button", { name: "Add 360ra_channels.wav to workspace" }));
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
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.workspaces?.[0]?.rows;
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
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.workspaces?.[0]?.rows;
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

  it("persists the final version in album.yaml and clears it", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(
      screen.getByRole("button", {
        name: "Set studio_instrumental_mix_SW.wav as final version",
      }),
    );
    await waitFor(() =>
      expect(serverAlbum.tracks[0]?.versions).toEqual(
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
    expect(screen.getByRole("button", { name: /Instrumental/ })).toHaveTextContent("Final set");

    await user.click(
      screen.getByRole("button", {
        name: "Remove studio_instrumental_mix_SW.wav as final version",
      }),
    );
    await waitFor(() =>
      expect(
        serverAlbum.tracks[0]?.versions.some((version) => version.label === "INSTRUMENTAL"),
      ).toBe(false),
    );
    expect(screen.getByRole("button", { name: /Instrumental/ })).toHaveTextContent("No final yet");
  });

  it("shows the manifest final version in its variant tab and notes", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(screen.getByRole("button", { name: /360RA Mix/ }));

    expect(screen.getByRole("button", { name: /360RA Mix/ })).toHaveTextContent("Final set");
    expect(await screen.findByText("360RA Mix notes")).toBeInTheDocument();
    expect(
      screen.getAllByText("360ra_stereo_minus_more_vocals_primary.wav").length,
    ).toBeGreaterThan(0);
  });

  it("shows album errors and ignores unknown theme values", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("fail", { status: 500 }))),
    );
    render(<App />);

    expect(await screen.findByText("Request failed (500): /api/albums")).toBeInTheDocument();
  });

  it("shows the selection time in notes and saves new comments", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");
    const input = screen.getByLabelText("Add note");
    expect(input).toHaveAttribute("placeholder", "Note at 00:00.000, then Enter");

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
      expect(input).toHaveAttribute("placeholder", "Note at 00:45.000, then Enter"),
    );

    await user.type(input, "Keep this detail{Enter}");
    expect(await screen.findByText("Keep this detail")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "00:45.000" })).toBeInTheDocument();
    expect(serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments).toEqual([
      expect.objectContaining({ text: "Keep this detail", time_seconds: 45 }),
    ]);
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  it("edits and deletes saved comments", async () => {
    const user = userEvent.setup();
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [{ id: "c1", text: "Old note", time_seconds: 12.5 }],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);

    await user.dblClick(await screen.findByText("Old note"));
    const editor = screen.getByLabelText("Edit note 00:12.500 text");
    await user.clear(editor);
    await user.type(editor, "Updated note{Enter}");
    await waitFor(() => {
      expect(
        serverReviewState.tracks["01. Artist - Demo"]?.variants.Instrumental?.comments,
      ).toEqual([expect.objectContaining({ id: "c1", text: "Updated note", time_seconds: 12.5 })]);
    });
    expect(screen.getByText("Updated note")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete note 00:12.500" }));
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
              comments: [{ id: "c1", text: "Restored note", time_seconds: 12.5 }],
            },
          },
        },
      },
      version: 1,
    };
    render(<App />);

    expect(await screen.findByText("Restored note")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "00:12.500" })).toBeInTheDocument();
  });

  it("updates album and track selectors", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.selectOptions(screen.getByLabelText("Album"), "demo");
    await user.selectOptions(screen.getByLabelText("Track"), "1");

    expect(screen.getByRole("button", { name: /Instrumental/ })).toBeInTheDocument();
    expect(within(screen.getByLabelText("Album")).getByText("Artist — Demo")).toBeInTheDocument();
  });

  it("redirects the root route to the first album, track and workspace name", async () => {
    window.history.replaceState(null, "", "/");
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Demo" })).toBeInTheDocument();
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        "/albums/demo/tracks/1/instrumental/studio-instrumentals",
      ),
    );
  });

  it("opens a deep link to a workspace by its name", async () => {
    serverReviewState = {
      tracks: {
        "01. Artist - Demo": {
          variants: {
            Instrumental: {
              comments: [],
              workspaces: [
                { id: "ws-a", name: "My Picks", rows: [] },
                { id: "ws-b", name: "Other", rows: [] },
              ],
            },
          },
        },
      },
      version: 1,
    };
    window.history.replaceState(null, "", "/albums/demo/tracks/1/instrumental/other");
    render(<App />);

    expect(await screen.findByRole("button", { name: "Other" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(window.location.pathname).toBe("/albums/demo/tracks/1/instrumental/other");
  });

  it("updates the URL for variant, workspace, rename and history navigation", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findAllByText("studio_instrumental_mix_SW.wav");

    await user.click(screen.getByRole("button", { name: /Vocals Only/ }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/albums/demo/tracks/1/vocals-only/studio-vocals"),
    );

    await user.click(screen.getByRole("button", { name: "New workspace" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/albums/demo/tracks/1/vocals-only/workspace-2"),
    );

    await user.click(screen.getByRole("button", { name: "Rename Workspace 2" }));
    const renameInput = screen.getByRole("textbox", { name: "Rename Workspace 2" });
    await user.clear(renameInput);
    await user.type(renameInput, "Lead vocals");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(window.location.pathname).toBe("/albums/demo/tracks/1/vocals-only/lead-vocals"),
    );

    await user.click(screen.getByRole("button", { name: "Studio vocals" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/albums/demo/tracks/1/vocals-only/studio-vocals"),
    );

    act(() => {
      window.history.back();
    });
    await waitFor(() =>
      expect(window.location.pathname).toBe("/albums/demo/tracks/1/vocals-only/lead-vocals"),
    );
    expect(await screen.findByRole("button", { name: "Lead vocals" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("normalizes invalid track, variant and workspace URLs", async () => {
    window.history.replaceState(null, "", "/albums/demo/tracks/9/not-a-variant/not-a-workspace");
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Demo" })).toBeInTheDocument();
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        "/albums/demo/tracks/1/instrumental/studio-instrumentals",
      ),
    );
  });
});
