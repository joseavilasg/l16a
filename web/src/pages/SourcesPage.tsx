import { useState } from "react";
import { providerTrackUrl } from "../lib/workspace";
import styles from "./SourcesPage.module.css";
import { useWorkspacePage } from "./useWorkspacePage";

interface Candidate {
  blocked?: string;
  duration: string;
  edition: string;
  provider: string;
  quality: string;
}

type Picks = [number | null, number | null, number | null];

interface MockTrack {
  candidates: [Candidate[], Candidate[], Candidate[]];
  name: string;
  picks: Picks;
}

interface Release {
  meta: string;
  name: string;
  tracks: MockTrack[];
}

const STUDIO: Candidate[] = [
  { duration: "2:55", edition: "Explicit", provider: "Tidal", quality: "FLAC 24/48" },
  { duration: "2:55", edition: "Clean edit", provider: "Qobuz", quality: "FLAC 24/96" },
  {
    blocked: "Not available in your region",
    duration: "2:55",
    edition: "Explicit",
    provider: "Amazon",
    quality: "FLAC 24/48",
  },
];

const ATMOS: Candidate[] = [
  { duration: "2:55", edition: "Explicit", provider: "Tidal", quality: "E-AC-3 768 kbps" },
  { duration: "3:02", edition: "Extended", provider: "Amazon", quality: "E-AC-3 768 kbps" },
];

const SONY360RA: Candidate[] = [
  { duration: "2:55", edition: "Explicit", provider: "Amazon", quality: "360RA 768 kbps" },
];

const FULL: Picks = [0, 0, 0];

function track(name: string, picks: Picks, atmos = true, ra = true): MockTrack {
  return {
    candidates: [STUDIO, atmos ? ATMOS : [], ra ? SONY360RA : []],
    name,
    picks,
  };
}

const RELEASES: Release[] = [
  {
    meta: "Single · 2026",
    name: "SaWaDiKa",
    tracks: [track("SaWaDiKa", FULL)],
  },
  {
    meta: "EP · 2026",
    name: "PRESS PLAY",
    tracks: [
      track("SaWaDiKa", FULL),
      track("V12", [0, 0, null], true, false),
      track("Cobra", [0, null, 0]),
      track("Tarantino", FULL),
      track("Cut U Off", FULL),
      track("Sweat", FULL),
    ],
  },
  {
    meta: "EP · 2026",
    name: "PRESS PLAY · Deluxe (made-up example)",
    tracks: [
      ...["SaWaDiKa", "V12", "Cobra", "Tarantino", "Cut U Off", "Sweat"].map((name) =>
        track(name, FULL),
      ),
      track("Bonus track A", [0, null, null], false, false),
      track("Bonus track B", [0, 0, null], true, false),
    ],
  },
];

const PROVIDERS = ["Tidal", "Qobuz", "Amazon"] as const;
const ROLES = ["Studio", "Dolby Atmos", "360RA"] as const;

function roleState(trackItem: MockTrack, roleIndex: 0 | 1 | 2): "ok" | "amb" | "miss" {
  const candidates = trackItem.candidates[roleIndex];
  if (candidates.length === 0) {
    return "miss";
  }
  return trackItem.picks[roleIndex] === null ? "amb" : "ok";
}

function trackState(trackItem: MockTrack): "ok" | "amb" | "miss" {
  const states = ([0, 1, 2] as const).map((index) => roleState(trackItem, index));
  if (states.includes("amb")) {
    return "amb";
  }
  if (states.includes("miss")) {
    return "miss";
  }
  return "ok";
}

function statusLabel(trackItem: MockTrack): { className: string; label: string } {
  const state = trackState(trackItem);
  if (state === "ok") {
    return { className: styles.ok ?? "", label: "✓ Done" };
  }
  if (state === "amb") {
    return { className: styles.warn ?? "", label: "Ambiguous" };
  }
  return { className: styles.warn ?? "", label: "Missing" };
}

function initialWorkspaceTracks(): MockTrack[] {
  const release = RELEASES[1];
  if (!release) {
    return [];
  }
  return release.tracks.slice(0, 5).map((item) => ({
    ...item,
    candidates: item.candidates.map((list) => [...list]) as [Candidate[], Candidate[], Candidate[]],
    picks: [...item.picks] as Picks,
  }));
}

export function SourcesPage() {
  const { workspace } = useWorkspacePage();
  const [query, setQuery] = useState("sawadika lisa");
  const [found, setFound] = useState(true);
  const [view, setView] = useState<"rel" | "track">("rel");
  const [releaseIndex, setReleaseIndex] = useState(1);
  const [workspaceTracks, setWorkspaceTracks] = useState<MockTrack[]>(initialWorkspaceTracks);
  const [selectedTrackIndex, setSelectedTrackIndex] = useState(0);
  const [offProviders, setOffProviders] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [removeArmed, setRemoveArmed] = useState<number | null>(null);

  if (!workspace) {
    return null;
  }

  const release = RELEASES[releaseIndex] ?? RELEASES[1];
  const showingTrack = !found || view === "track";
  const selectedTrack = workspaceTracks[selectedTrackIndex] ?? workspaceTracks[0] ?? null;
  const hasTrack = (name: string) => workspaceTracks.some((item) => item.name === name);
  const addable = release
    ? release.tracks.filter((item) => !hasTrack(item.name) && !skipped.has(item.name))
    : [];

  const addTracks = (items: MockTrack[]) => {
    setWorkspaceTracks((current) => {
      const next = [...current];
      for (const item of items) {
        if (!next.some((entry) => entry.name === item.name)) {
          next.push(item);
        }
      }
      return next;
    });
  };

  const selectCandidate = (roleIndex: 0 | 1 | 2, candidateIndex: number) => {
    if (!selectedTrack) {
      return;
    }
    setWorkspaceTracks((current) =>
      current.map((item, index) => {
        if (index !== selectedTrackIndex) {
          return item;
        }
        const picks: Picks = [...item.picks] as Picks;
        picks[roleIndex] = candidateIndex;
        return { ...item, picks };
      }),
    );
  };

  const removeTrack = (index: number) => {
    if (removeArmed === index) {
      setWorkspaceTracks((current) => current.filter((_, itemIndex) => itemIndex !== index));
      setSelectedTrackIndex((current) => Math.max(0, current > index ? current - 1 : current));
      setRemoveArmed(null);
      return;
    }
    setRemoveArmed(index);
  };

  const renderRelease = () => {
    if (!release) {
      return null;
    }
    return (
      <>
        <h4>{release.name}</h4>
        <p className={styles.muted}>
          {release.meta} · {release.tracks.length} tracks · Tidal, Qobuz, Amazon
        </p>
        <div className={styles.scroll}>
          <table className={styles.coverTable}>
            <thead>
              <tr>
                <th />
                <th>Track</th>
                {ROLES.map((role) => (
                  <th key={role}>{role}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {release.tracks.map((item) => {
                const inWorkspace = hasTrack(item.name);
                return (
                  <tr key={item.name}>
                    <td>
                      <input
                        aria-label={`Include ${item.name}`}
                        checked={inWorkspace || !skipped.has(item.name)}
                        disabled={inWorkspace}
                        onChange={(event) => {
                          setSkipped((current) => {
                            const next = new Set(current);
                            if (event.target.checked) {
                              next.delete(item.name);
                            } else {
                              next.add(item.name);
                            }
                            return next;
                          });
                        }}
                        type="checkbox"
                      />
                    </td>
                    <td>
                      <b>{item.name}</b>
                      {inWorkspace ? <small className={styles.ok}> in workspace</small> : null}
                    </td>
                    {item.candidates.map((list, roleIndex) => (
                      <td key={ROLES[roleIndex]}>
                        {list.length > 0 ? (
                          <b className={styles.ok}>✓</b>
                        ) : (
                          <span className={styles.no}>–</span>
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className={styles.batchBar}>
          <button
            className={styles.redButton}
            disabled={addable.length === 0}
            onClick={() => addTracks(addable)}
            type="button"
          >
            Add {addable.length} track{addable.length === 1 ? "" : "s"}
          </button>
          <span className={styles.no}>– means that format was not found for this edition.</span>
        </div>
      </>
    );
  };

  const renderDetail = () => {
    if (!selectedTrack) {
      return <div className={styles.emptyState}>Open a release to see its tracks.</div>;
    }
    const studioPick = selectedTrack.candidates[0][selectedTrack.picks[0] ?? -1];
    const baseDuration = studioPick?.duration ?? "2:55";
    return (
      <>
        <h4>{selectedTrack.name}</h4>
        <div className={styles.roles}>
          {ROLES.map((role, roleIndex) => {
            const roleIdx = roleIndex as 0 | 1 | 2;
            const list = selectedTrack.candidates[roleIdx]
              .map((candidate, index) => ({ candidate, index }))
              .filter(({ candidate }) => !offProviders.has(candidate.provider));
            const pickIndex = selectedTrack.picks[roleIdx];
            const pick =
              pickIndex === null ? undefined : selectedTrack.candidates[roleIdx][pickIndex];
            const state = roleState(selectedTrack, roleIdx);
            const stateClass =
              state === "miss" ? styles.warn : state === "amb" ? styles.warn : styles.ok;
            const stateText =
              selectedTrack.candidates[roleIdx].length === 0
                ? "Missing"
                : pickIndex === null
                  ? "Ambiguous: choose one"
                  : "Matched";
            return (
              <section key={role}>
                <h2 className={styles.roleHeader}>{role}</h2>
                <p className={`${styles.state} ${stateClass}`}>{stateText}</p>
                {pick && roleIndex > 0 && pick.duration !== baseDuration ? (
                  <p className={styles.alert}>
                    ⚠ {pick.duration} vs Studio {baseDuration}. Subtractions may not line up.
                  </p>
                ) : null}
                {list.length === 0 ? (
                  <p className={styles.no}>Nothing from the selected providers</p>
                ) : (
                  list.map(({ candidate, index }) => {
                    const selected = pickIndex === index;
                    const url = providerTrackUrl(candidate.provider.toLowerCase(), "track");
                    return (
                      <label
                        className={`${styles.card} ${selected ? styles.cardSelected : ""} ${candidate.blocked ? styles.blocked : ""}`}
                        key={`${candidate.provider}-${index.toString()}`}
                      >
                        <input
                          checked={selected}
                          disabled={Boolean(candidate.blocked)}
                          name={`role-${roleIdx}-${selectedTrack.name}`}
                          onChange={() => selectCandidate(roleIdx, index)}
                          type="radio"
                        />
                        <span>
                          <b>{candidate.provider}</b>
                          {index === 0 && !candidate.blocked ? <em>Suggested</em> : null}
                          <small>{candidate.quality}</small>
                          <small>
                            {candidate.edition} · {candidate.duration}
                          </small>
                          {candidate.blocked ? (
                            <small className={styles.warn}>{candidate.blocked}</small>
                          ) : null}
                        </span>
                        <a
                          aria-label={`Open ${candidate.provider} page`}
                          href={url ?? "#"}
                          onClick={(event) => event.preventDefault()}
                        >
                          ↗
                        </a>
                      </label>
                    );
                  })
                )}
              </section>
            );
          })}
        </div>
      </>
    );
  };

  return (
    <>
      <div className={styles.find}>
        <input
          aria-label="Search"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search a song, album or playlist. Try: sawadika lisa"
          value={query}
        />
        <button className={styles.redButton} onClick={() => setFound(true)} type="button">
          Search
        </button>
      </div>
      {found ? (
        <div className={styles.batchBar}>
          {PROVIDERS.map((provider) => {
            const enabled = !offProviders.has(provider);
            return (
              <button
                aria-pressed={enabled}
                className={`${styles.providerButton} ${enabled ? styles.providerOn : ""}`}
                key={provider}
                onClick={() =>
                  setOffProviders((current) => {
                    const next = new Set(current);
                    if (next.has(provider)) {
                      next.delete(provider);
                    } else {
                      next.add(provider);
                    }
                    return next;
                  })
                }
                type="button"
              >
                {provider} {enabled ? "✓" : "off"}
              </button>
            );
          })}
          <span className={styles.warn}>Deezer ✕ timed out</span>
          <button type="button">Retry</button>
          <button
            onClick={() => {
              setFound(false);
              setQuery("");
            }}
            type="button"
          >
            Clear search
          </button>
        </div>
      ) : null}
      {found || workspaceTracks.length > 0 ? (
        <div className={styles.two}>
          <section>
            {found ? (
              <>
                <h2 className={styles.roleHeader}>Results</h2>
                {RELEASES.map((item, index) => {
                  const added = item.tracks.filter((entry) => hasTrack(entry.name)).length;
                  return (
                    <button
                      className={`${styles.act} ${view === "rel" && releaseIndex === index ? styles.actCurrent : ""}`}
                      key={item.name}
                      onClick={() => {
                        setView("rel");
                        setReleaseIndex(index);
                      }}
                      type="button"
                    >
                      <span>
                        {item.name}
                        <small className={styles.sub}>{item.meta} · Tidal, Qobuz, Amazon</small>
                      </span>
                      <small>
                        {added}/{item.tracks.length} added ›
                      </small>
                    </button>
                  );
                })}
              </>
            ) : null}
            <h2 className={styles.workspaceListTitle}>
              In this workspace · {workspaceTracks.length}
            </h2>
            {workspaceTracks.length === 0 ? (
              <p className={styles.no}>Nothing added yet</p>
            ) : (
              workspaceTracks.map((item, index) => {
                const status = statusLabel(item);
                return (
                  <div
                    className={`${styles.mine} ${showingTrack && selectedTrackIndex === index ? styles.mineCurrent : ""}`}
                    key={`${item.name}-${index.toString()}`}
                  >
                    <button
                      aria-current={
                        showingTrack && selectedTrackIndex === index ? "true" : undefined
                      }
                      aria-label={`Open ${item.name}`}
                      className={styles.act}
                      onClick={() => {
                        setView("track");
                        setSelectedTrackIndex(index);
                        setRemoveArmed(null);
                      }}
                      type="button"
                    >
                      {item.name}
                      <small className={status.className}>{status.label}</small>
                    </button>
                    <button
                      aria-label={`Remove ${item.name} from workspace`}
                      onClick={() => removeTrack(index)}
                      type="button"
                    >
                      {removeArmed === index ? "Remove?" : "×"}
                    </button>
                  </div>
                );
              })
            )}
          </section>
          <section className={styles.detail}>
            {showingTrack ? renderDetail() : renderRelease()}
          </section>
        </div>
      ) : (
        <div className={styles.emptyState}>Search results from all providers appear here.</div>
      )}
    </>
  );
}
