import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import type { CSSProperties } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createProfile as createProfileRequest,
  deleteProfile as deleteProfileRequest,
  fetchCatalog,
  fetchProfileHistory,
  fetchProfileLayout,
  fetchProfiles,
  type Profile,
  type ProfileHistory,
  type ReviewCatalog,
  type ReviewFile,
  restoreProfile as restoreProfileRequest,
  updateProfile as updateProfileRequest,
} from "../api/review";
import { LayoutMixer } from "../audio/mixer";
import { TitleWithExplicit } from "../components/ExplicitBadge/TitleWithExplicit";
import { Icon } from "../components/icons/Icon";
import { RulerScale } from "../components/LayoutPanel/TimelineRuler";
import { WaveformCanvas } from "../components/LayoutPanel/WaveformCanvas";
import {
  MIN_VISIBLE_SAMPLES,
  WAVEFORM_FULL_SCALE,
  type WaveformSource,
  waveformFromBuffer,
} from "../components/LayoutPanel/waveform";
import { finalVersionMap } from "../lib/workspace";
import { PROFILE_SOURCES } from "../profiles/sources";
import styles from "./ProfilesPage.module.css";
import { useWorkspacePage } from "./useWorkspacePage";

function restOf(primary: string[], units: string[]): string[] {
  const selected = new Set(primary);
  return units.filter((pair) => !selected.has(pair));
}

function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toFixed(3).padStart(6, "0")}`;
}

interface EditableProfile {
  id: number | null;
  name: string;
  primary: string[];
  savedName: string | null;
  savedPrimary: string[];
}

function editableFromSaved(profile: Profile): EditableProfile {
  return {
    id: profile.id,
    name: profile.name,
    primary: [...profile.primary],
    savedName: profile.name,
    savedPrimary: [...profile.primary],
  };
}

function editableNew(name: string, primary: string[]): EditableProfile {
  return { id: null, name, primary: [...primary], savedName: null, savedPrimary: [] };
}

function samePairs(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const sortedLeft = [...left].sort((a, b) => a.localeCompare(b));
  const sortedRight = [...right].sort((a, b) => a.localeCompare(b));
  return sortedLeft.every((pair, index) => pair === sortedRight[index]);
}

function isDirtyProfile(profile: EditableProfile): boolean {
  return (
    profile.id === null ||
    profile.name !== profile.savedName ||
    !samePairs(profile.primary, profile.savedPrimary)
  );
}

function formatHistoryTimestamp(value: string): string {
  return value.replace("T", " ").slice(0, 19);
}

const FALLBACK_DURATION = 180;
const activeSource = PROFILE_SOURCES[0];
const source = activeSource?.source ?? "360ra";
const pairFromName = activeSource?.pairFromFileName ?? (() => null);

export function ProfilesPage() {
  const { workspace, selectedTrack, workspaceSlug } = useWorkspacePage();
  const [units, setUnits] = useState<string[]>([]);
  const [profiles, setProfiles] = useState<EditableProfile[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [profilesError, setProfilesError] = useState<string | null>(null);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [warnSave, setWarnSave] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState<number | null>(null);
  const [history, setHistory] = useState<ProfileHistory[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [listen, setListen] = useState<"All" | "Primary" | "Rest">("All");
  const [soloPair, setSoloPair] = useState<string | null>(null);
  const [mutedPairs, setMutedPairs] = useState<Set<string>>(new Set());
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [visibleStart, setVisibleStart] = useState(0);
  const [visibleSpan, setVisibleSpan] = useState(FALLBACK_DURATION);
  const [rulerWidth, setRulerWidth] = useState(0);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const [catalog, setCatalog] = useState<ReviewCatalog | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [waveformsByFile, setWaveformsByFile] = useState<Record<string, WaveformSource | null>>({});
  const [waveformErrors, setWaveformErrors] = useState<Record<string, string>>({});
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [mixer] = useState(() => new LayoutMixer());
  const pairFiles = useMemo(() => {
    const result: Record<string, ReviewFile> = {};
    for (const file of catalog?.inputs ?? []) {
      const pair = pairFromName(file.name);
      if (pair) {
        result[pair] = file;
      }
    }
    return result;
  }, [catalog]);
  const pairEntries = useMemo(() => {
    const entries: { file: ReviewFile; pair: string }[] = [];
    for (const pair of units) {
      const file = pairFiles[pair];
      if (file) {
        entries.push({ file, pair });
      }
    }
    return entries;
  }, [pairFiles, units]);
  const duration = useMemo(() => {
    let longest = 0;
    for (const { file } of pairEntries) {
      const waveform = waveformsByFile[file.id];
      if (waveform) {
        longest = Math.max(longest, waveform.duration);
      }
    }
    return longest > 0 ? longest : FALLBACK_DURATION;
  }, [pairEntries, waveformsByFile]);
  const waveformScale = useMemo(() => {
    let maxPeak = 0;
    for (const { file } of pairEntries) {
      const waveform = waveformsByFile[file.id];
      if (waveform) {
        maxPeak = Math.max(maxPeak, waveform.maxAmplitude);
      }
    }
    return maxPeak > 0 ? WAVEFORM_FULL_SCALE / maxPeak : 1;
  }, [pairEntries, waveformsByFile]);
  const minSpan = useMemo(() => {
    let sampleRate = 48000;
    for (const { file } of pairEntries) {
      const waveform = waveformsByFile[file.id];
      if (waveform) {
        sampleRate = Math.max(sampleRate, waveform.sampleRate);
      }
    }
    return MIN_VISIBLE_SAMPLES / sampleRate;
  }, [pairEntries, waveformsByFile]);
  const viewRef = useRef({
    duration,
    minSpan,
    visibleSpan,
    visibleStart,
  });
  viewRef.current = { duration, minSpan, visibleSpan, visibleStart };

  useEffect(() => {
    setVisibleStart(0);
    setVisibleSpan(duration);
  }, [duration]);

  useEffect(() => {
    if (!workspaceSlug || !selectedTrack) {
      setProfiles([]);
      return;
    }
    let cancelled = false;
    setLoadingProfiles(true);
    setProfilesError(null);
    setWarnSave(false);
    setDeleteArmed(null);
    setHistory([]);
    setHistoryOpen(false);
    setHistoryError(null);
    setListen("All");
    setSoloPair(null);
    setMutedPairs(new Set());
    setPlaying(false);
    setTime(0);
    Promise.all([
      fetchProfileLayout(workspaceSlug, selectedTrack.number, source),
      fetchProfiles(workspaceSlug, selectedTrack.number, source),
    ])
      .then(([layout, loaded]) => {
        if (!cancelled) {
          setUnits(layout.units);
          setProfiles(loaded.map(editableFromSaved));
          setActiveIndex(0);
          setLoadingProfiles(false);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setProfiles([]);
          setProfilesError(reason instanceof Error ? reason.message : "Could not load profiles");
          setLoadingProfiles(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTrack, workspaceSlug]);

  useEffect(() => {
    mixer.reset();
    setPlaying(false);
    setTime(0);
    setVisibleStart(0);
    setVisibleSpan(FALLBACK_DURATION);
    setPlaybackError(null);
    if (!selectedTrack) {
      setCatalog(null);
      return;
    }
    let cancelled = false;
    setCatalog(null);
    setCatalogError(null);
    fetchCatalog(selectedTrack.audiost_project)
      .then((loaded) => {
        if (!cancelled) {
          setCatalog(loaded);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setCatalogError(
            reason instanceof Error ? reason.message : "Could not load 360RA channel audio",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTrack, mixer]);

  useEffect(() => {
    return () => {
      mixer.reset();
    };
  }, [mixer]);

  useEffect(() => {
    if (pairEntries.length === 0) {
      setWaveformsByFile({});
      setWaveformErrors({});
      return;
    }
    let cancelled = false;
    const refresh = () => {
      if (cancelled) {
        return;
      }
      const next: Record<string, WaveformSource | null> = {};
      const errors: Record<string, string> = {};
      for (const { file } of pairEntries) {
        const buffer = mixer.getBuffer(file.id);
        next[file.id] = buffer ? waveformFromBuffer(buffer, null) : null;
        const error = mixer.getLoadError(file.id);
        if (error) {
          errors[file.id] = error;
        }
      }
      setWaveformsByFile(next);
      setWaveformErrors(errors);
    };
    const unsubscribe = mixer.subscribe(refresh);
    refresh();
    void mixer.ensureLoaded(pairEntries.map(({ file }) => file.id)).then(refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [pairEntries, mixer]);

  const active = profiles[activeIndex] ?? null;
  const hasTimeline = active !== null;

  useEffect(() => {
    const element = rulerRef.current;
    if (!element || !hasTimeline) {
      return;
    }
    const update = () => setRulerWidth(element.clientWidth);
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [hasTimeline]);

  useEffect(() => {
    const element = timelineRef.current;
    if (!element || !hasTimeline) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (!event.altKey && !event.shiftKey) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY === 0 ? event.deltaX : event.deltaY;
      const {
        duration: totalDuration,
        minSpan: minVisibleSpan,
        visibleSpan: currentSpan,
        visibleStart: currentStart,
      } = viewRef.current;
      if (event.altKey) {
        const rect = rulerRef.current?.getBoundingClientRect() ?? element.getBoundingClientRect();
        const fraction = Math.max(
          0,
          Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)),
        );
        const factor = delta < 0 ? 0.8 : 1.25;
        const nextSpan = Math.max(minVisibleSpan, Math.min(totalDuration, currentSpan * factor));
        const anchor = Math.max(
          currentStart,
          Math.min(currentStart + currentSpan, currentStart + fraction * currentSpan),
        );
        const ratio = (anchor - currentStart) / currentSpan;
        const nextStart = Math.max(
          0,
          Math.min(Math.max(0, totalDuration - nextSpan), anchor - ratio * nextSpan),
        );
        setVisibleSpan(nextSpan);
        setVisibleStart(nextStart);
        return;
      }
      const step = Math.sign(delta) * currentSpan * 0.1;
      const nextStart = Math.max(
        0,
        Math.min(Math.max(0, totalDuration - currentSpan), currentStart + step),
      );
      setVisibleStart(nextStart);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [hasTimeline]);

  useEffect(() => {
    const primary = new Set(active?.primary ?? []);
    for (const { file, pair } of pairEntries) {
      const audible =
        !mutedPairs.has(pair) &&
        (soloPair === null || soloPair === pair) &&
        (listen === "All" ||
          (listen === "Primary" && primary.has(pair)) ||
          (listen === "Rest" && !primary.has(pair)));
      mixer.setTrackState(file.id, { balance: 0, gain: 0, muted: !audible });
    }
  }, [active, listen, mutedPairs, pairEntries, mixer, soloPair]);

  useEffect(() => {
    if (!playing) {
      return;
    }
    const timer = window.setInterval(() => {
      const position = mixer.getPosition();
      if (position >= duration) {
        mixer.pause();
        setTime(duration);
        setPlaying(false);
        return;
      }
      setTime(position);
    }, 50);
    return () => window.clearInterval(timer);
  }, [duration, mixer, playing]);

  if (!workspace) {
    return null;
  }

  const playheadPercent =
    time >= visibleStart && time <= visibleStart + visibleSpan
      ? ((time - visibleStart) / visibleSpan) * 100
      : null;
  const hasFinal360 = selectedTrack ? finalVersionMap(selectedTrack).has("360RA Mix") : false;
  const anySolo = soloPair !== null;
  const dirty = profiles.some(isDirtyProfile);

  const updateActive = (next: EditableProfile) => {
    setProfiles((current) =>
      current.map((profile, index) => (index === activeIndex ? next : profile)),
    );
    setWarnSave(false);
  };

  const addProfile = () => {
    const names = new Set(profiles.map((profile) => profile.name));
    let index = 1;
    while (names.has(`profile_${index.toString()}`)) {
      index += 1;
    }
    setProfiles((current) => [...current, editableNew(`profile_${index.toString()}`, [])]);
    setActiveIndex(profiles.length);
    setDeleteArmed(null);
    setWarnSave(false);
  };

  const duplicateProfile = () => {
    if (!active) {
      return;
    }
    const names = new Set(profiles.map((profile) => profile.name));
    let name = `${active.name}_copy`;
    let index = 2;
    while (names.has(name)) {
      name = `${active.name}_copy${index.toString()}`;
      index += 1;
    }
    setProfiles((current) => [...current, editableNew(name, active.primary)]);
    setActiveIndex(profiles.length);
    setDeleteArmed(null);
    setWarnSave(false);
  };

  const removeLocalProfile = (index: number) => {
    const remaining = profiles.length - 1;
    setProfiles((current) => current.filter((_, profileIndex) => profileIndex !== index));
    setActiveIndex((current) => {
      if (remaining <= 0) {
        return 0;
      }
      const next =
        current === index
          ? Math.min(index, remaining - 1)
          : current > index
            ? current - 1
            : current;
      return Math.max(0, Math.min(next, remaining - 1));
    });
  };

  const loadHistory = async () => {
    if (!selectedTrack) {
      return;
    }
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      setHistory(await fetchProfileHistory(workspaceSlug, selectedTrack.number, source));
    } catch (reason: unknown) {
      setHistoryError(reason instanceof Error ? reason.message : "Could not load profile history");
    } finally {
      setLoadingHistory(false);
    }
  };

  const toggleHistory = () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next) {
      void loadHistory();
    }
  };

  const requestDeleteProfile = (index: number) => {
    if (deleteArmed !== index) {
      setDeleteArmed(index);
      return;
    }
    setDeleteArmed(null);
    if (!selectedTrack) {
      return;
    }
    const target = profiles[index];
    if (!target) {
      return;
    }
    if (target.id === null) {
      removeLocalProfile(index);
      return;
    }
    setBusy(true);
    setProfilesError(null);
    deleteProfileRequest(workspaceSlug, selectedTrack.number, source, target.id)
      .then(() => {
        removeLocalProfile(index);
        if (historyOpen) {
          void loadHistory();
        }
      })
      .catch((reason: unknown) => {
        setProfilesError(reason instanceof Error ? reason.message : "Could not delete profile");
      })
      .finally(() => setBusy(false));
  };

  const deleteProfile = () => {
    requestDeleteProfile(activeIndex);
  };

  const restoreProfile = (profileId: number) => {
    if (!selectedTrack || busy) {
      return;
    }
    setBusy(true);
    setProfilesError(null);
    restoreProfileRequest(workspaceSlug, selectedTrack.number, source, profileId)
      .then(() =>
        Promise.all([
          fetchProfiles(workspaceSlug, selectedTrack.number, source),
          fetchProfileHistory(workspaceSlug, selectedTrack.number, source),
        ]),
      )
      .then(([lockedProfiles, entries]) => {
        setProfiles(lockedProfiles.map(editableFromSaved));
        setHistory(entries);
        const restoredIndex = lockedProfiles.findIndex((profile) => profile.id === profileId);
        if (restoredIndex >= 0) {
          setActiveIndex(restoredIndex);
        }
      })
      .catch((reason: unknown) => {
        setProfilesError(reason instanceof Error ? reason.message : "Could not restore profile");
      })
      .finally(() => setBusy(false));
  };

  const togglePair = (pair: string) => {
    if (!active) {
      return;
    }
    const has = active.primary.includes(pair);
    updateActive({
      ...active,
      primary: has ? active.primary.filter((item) => item !== pair) : [...active.primary, pair],
    });
  };

  const toggleMute = (pair: string) => {
    setMutedPairs((current) => {
      const next = new Set(current);
      if (next.has(pair)) {
        next.delete(pair);
      } else {
        next.add(pair);
      }
      return next;
    });
  };

  const togglePlayback = async () => {
    if (playing) {
      setTime(mixer.pause());
      setPlaying(false);
      return;
    }
    const ids = pairEntries.map(({ file }) => file.id);
    if (ids.length === 0) {
      setPlaybackError(
        catalogError ?? "No 360RA pair audio found for this track. Generate channels first.",
      );
      return;
    }
    setPlaybackError(null);
    try {
      const startAt = time >= duration ? 0 : time;
      const started = await mixer.play(ids, startAt);
      setPlaying(started);
      if (!started) {
        setPlaybackError("Could not play the 360RA pairs.");
      }
    } catch (reason: unknown) {
      setPlaybackError(
        reason instanceof Error ? reason.message : "Could not play the 360RA pairs.",
      );
    }
  };

  const seekFromRuler = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const fraction = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const next = Math.max(0, Math.min(duration, visibleStart + fraction * visibleSpan));
    mixer.seek(next);
    setTime(next);
  };

  const zoomAt = (factor: number, anchor: number) => {
    const nextSpan = Math.max(minSpan, Math.min(duration, visibleSpan * factor));
    const safeAnchor = Math.max(visibleStart, Math.min(visibleStart + visibleSpan, anchor));
    const ratio = (safeAnchor - visibleStart) / visibleSpan;
    const nextStart = Math.max(
      0,
      Math.min(Math.max(0, duration - nextSpan), safeAnchor - ratio * nextSpan),
    );
    setVisibleSpan(nextSpan);
    setVisibleStart(nextStart);
  };

  const zoomAnchor = () =>
    time >= visibleStart && time <= visibleStart + visibleSpan
      ? time
      : visibleStart + visibleSpan / 2;

  const seekBy = (delta: number, large: boolean) => {
    const step = visibleSpan * (large ? 0.2 : 0.05);
    const next = Math.max(0, Math.min(duration, time + delta * step));
    mixer.seek(next);
    setTime(next);
  };

  const save = async () => {
    if (!selectedTrack || profiles.length === 0 || busy) {
      return;
    }
    if (hasFinal360 && !warnSave) {
      setWarnSave(true);
      return;
    }
    setBusy(true);
    setProfilesError(null);
    try {
      const savedProfiles = [...profiles];
      for (const [index, profile] of profiles.entries()) {
        if (!isDirtyProfile(profile)) {
          continue;
        }
        const payload = { name: profile.name, primary: profile.primary };
        const saved =
          profile.id === null
            ? await createProfileRequest(workspaceSlug, selectedTrack.number, source, payload)
            : await updateProfileRequest(
                workspaceSlug,
                selectedTrack.number,
                source,
                profile.id,
                payload,
              );
        savedProfiles[index] = editableFromSaved(saved);
        setProfiles([...savedProfiles]);
      }
      setWarnSave(false);
      if (historyOpen) {
        void loadHistory();
      }
    } catch (reason: unknown) {
      setProfilesError(reason instanceof Error ? reason.message : "Could not save profiles");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!selectedTrack ? (
        <div className={styles.emptyState}>This workspace has no tracks yet.</div>
      ) : loadingProfiles ? (
        <p className={styles.note}>Loading profiles…</p>
      ) : (
        <>
          <p className={styles.note}>
            Profiles of{" "}
            <b>
              <TitleWithExplicit explicit={selectedTrack.explicit}>
                {selectedTrack.title}
              </TitleWithExplicit>
            </b>
            . Only this song.
          </p>
          {catalogError ? <p className={styles.errorText}>{catalogError}</p> : null}
          <div className={styles.ptabs}>
            {profiles.map((profile, index) => (
              <div
                className={`${styles.ptab} ${index === activeIndex ? styles.ptabActive : ""}`}
                key={`${profile.id === null ? "new" : profile.id.toString()}-${index.toString()}`}
              >
                <button
                  aria-pressed={index === activeIndex}
                  className={styles.profileTab}
                  onClick={() => {
                    setActiveIndex(index);
                    setDeleteArmed(null);
                  }}
                  type="button"
                >
                  {profile.name}
                  {isDirtyProfile(profile) ? " •" : ""}
                </button>
                <button
                  aria-label={`Delete profile ${profile.name}`}
                  className={`${styles.ptabDelete} ${deleteArmed === index ? styles.ptabDeleteArmed : ""}`}
                  onClick={() => requestDeleteProfile(index)}
                  title="Delete profile"
                  type="button"
                >
                  {deleteArmed === index ? "Delete?" : "×"}
                </button>
              </div>
            ))}
            <button onClick={addProfile} type="button">
              + New profile
            </button>
            <button onClick={toggleHistory} type="button">
              {historyOpen ? "Hide history" : "History"}
            </button>
          </div>
          {profilesError ? <p className={styles.errorText}>{profilesError}</p> : null}
          {historyOpen ? (
            <section aria-label="Profile history" className={styles.historyPanel}>
              {historyError ? <p className={styles.errorText}>{historyError}</p> : null}
              {loadingHistory && history.length === 0 ? (
                <p className={styles.note}>Loading history…</p>
              ) : null}
              {!loadingHistory && history.length === 0 ? (
                <p className={styles.note}>No profile history yet.</p>
              ) : null}
              {history.map((entry) => (
                <div className={styles.historyEntry} key={entry.id.toString()}>
                  <div className={styles.historyHeader}>
                    <b>{entry.name}</b>
                    {entry.deleted_at ? (
                      <>
                        <span className={styles.historyDeleted}>Deleted</span>
                        <button onClick={() => restoreProfile(entry.id)} type="button">
                          Restore
                        </button>
                      </>
                    ) : null}
                  </div>
                  <ol className={styles.historyRevisions}>
                    {entry.revisions.map((revision) => (
                      <li key={revision.revision.toString()}>
                        {revision.revision}. {revision.action} · {revision.name} ·{" "}
                        {revision.primary.length} primary ·{" "}
                        {formatHistoryTimestamp(revision.created_at)}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </section>
          ) : null}
          {profiles.length === 0 || !active ? (
            <div className={styles.emptyState}>
              <p>No 360RA profiles configured for this track.</p>
              <button className={styles.redButton} onClick={addProfile} type="button">
                New profile
              </button>
            </div>
          ) : (
            <>
              <div className={styles.batch}>
                <input
                  aria-label="Profile name"
                  className={styles.nameInput}
                  onChange={(event) => updateActive({ ...active, name: event.target.value })}
                  value={active.name}
                />
                <button onClick={duplicateProfile} type="button">
                  Duplicate
                </button>
                <button onClick={deleteProfile} type="button">
                  {deleteArmed === activeIndex ? "Delete?" : "Delete"}
                </button>
                <button
                  className={styles.redButton}
                  disabled={!dirty || busy}
                  onClick={() => void save()}
                  type="button"
                >
                  {busy ? "Saving…" : warnSave ? "Save anyway" : "Save profile"}
                </button>
              </div>
              {warnSave ? (
                <p className={styles.alert}>
                  ⚠ A final version uses this profile. Saving marks it, its video and its upload as
                  stale.
                </p>
              ) : null}
              <div className={styles.transport}>
                <b>{formatTime(time)}</b>
                <div className={styles.transportGroup}>
                  <button
                    className={styles.redButton}
                    onClick={() => void togglePlayback()}
                    type="button"
                  >
                    {playing ? "❚❚ Pause" : "▷ Play"}
                  </button>
                  <button
                    aria-label="Zoom out"
                    className={styles.transportButton}
                    onClick={() => zoomAt(2, zoomAnchor())}
                    title="Zoom out"
                    type="button"
                  >
                    <Icon icon={ZoomOut} size="sm" />
                  </button>
                  <button
                    aria-label="Zoom in"
                    className={styles.transportButton}
                    onClick={() => zoomAt(0.5, zoomAnchor())}
                    title="Zoom in"
                    type="button"
                  >
                    <Icon icon={ZoomIn} size="sm" />
                  </button>
                  <button
                    aria-label="Fit timeline"
                    className={styles.transportButton}
                    onClick={() => {
                      setVisibleStart(0);
                      setVisibleSpan(duration);
                    }}
                    title="Fit timeline"
                    type="button"
                  >
                    <Icon icon={Maximize2} size="sm" />
                  </button>
                </div>
                <span className={styles.listen}>
                  Listen:
                  {(["All", "Primary", "Rest"] as const).map((mode) => (
                    <button
                      aria-label={`Listen ${mode}`}
                      aria-pressed={listen === mode}
                      className={listen === mode ? styles.listenOn : ""}
                      key={mode}
                      onClick={() => setListen(mode)}
                      type="button"
                    >
                      {mode}
                    </button>
                  ))}
                </span>
              </div>
              <p className={styles.summary}>
                <b>{active.primary.length} primary</b> · {restOf(active.primary, units).length}{" "}
                rest. Solo and Mute only affect listening.
              </p>
              <div className={styles.profileTimeline} ref={timelineRef}>
                <div aria-hidden="true" className={styles.timelineOverlay}>
                  <span />
                  <span />
                  <span />
                  <div className={styles.overlayTrack}>
                    {playheadPercent !== null ? (
                      <span
                        className={styles.overlayPlayhead}
                        style={{ left: `${playheadPercent.toString()}%` }}
                      />
                    ) : null}
                  </div>
                </div>
                <div className={styles.profileRulerRow}>
                  <span />
                  <span />
                  <span />
                  <div
                    aria-label="Profile timeline"
                    aria-valuemax={Math.round(visibleStart + visibleSpan)}
                    aria-valuemin={Math.round(visibleStart)}
                    aria-valuenow={Math.round(time)}
                    className={styles.profileRuler}
                    onClick={(event) => seekFromRuler(event.clientX, event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowLeft") {
                        event.preventDefault();
                        seekBy(-1, event.shiftKey);
                      } else if (event.key === "ArrowRight") {
                        event.preventDefault();
                        seekBy(1, event.shiftKey);
                      } else if (event.key === "+" || event.key === "=") {
                        event.preventDefault();
                        zoomAt(0.5, zoomAnchor());
                      } else if (event.key === "-") {
                        event.preventDefault();
                        zoomAt(2, zoomAnchor());
                      } else if (event.key === "0") {
                        event.preventDefault();
                        setVisibleStart(0);
                        setVisibleSpan(duration);
                      }
                    }}
                    ref={rulerRef}
                    role="slider"
                    tabIndex={0}
                  >
                    <RulerScale
                      duration={duration}
                      rulerWidth={rulerWidth}
                      visibleSpan={visibleSpan}
                      visibleStart={visibleStart}
                    />
                  </div>
                </div>
                {playbackError ? <p className={styles.errorText}>{playbackError}</p> : null}
                {catalog && pairEntries.length === 0 ? (
                  <p className={styles.note}>
                    No 360RA pair audio found. Run preparation to generate the 360RA channels.
                  </p>
                ) : null}
                <div className={styles.pairs}>
                  {units.map((pair) => {
                    const on = active.primary.includes(pair);
                    const quiet =
                      mutedPairs.has(pair) ||
                      (anySolo && soloPair !== pair) ||
                      (listen === "Primary" && !on) ||
                      (listen === "Rest" && on);
                    const color = on ? "var(--color-success)" : "#8a8a85";
                    const file = pairFiles[pair];
                    const waveform = file ? (waveformsByFile[file.id] ?? null) : null;
                    const loadError = file ? (waveformErrors[file.id] ?? null) : null;
                    return (
                      <div
                        className={`${styles.pair} ${quiet ? styles.quiet : ""}`}
                        key={pair}
                        style={{ "--c": color } as CSSProperties}
                      >
                        <b>Pair {pair}</b>
                        <fieldset aria-label={`Group of pair ${pair}`} className={styles.segmented}>
                          <button
                            aria-pressed={on}
                            onClick={() => {
                              if (!on) {
                                togglePair(pair);
                              }
                            }}
                            type="button"
                          >
                            Primary
                          </button>
                          <button
                            aria-pressed={!on}
                            onClick={() => {
                              if (on) {
                                togglePair(pair);
                              }
                            }}
                            type="button"
                          >
                            Rest
                          </button>
                        </fieldset>
                        <span className={styles.pairListen}>
                          <button
                            aria-label={`Solo pair ${pair}`}
                            aria-pressed={soloPair === pair}
                            className={soloPair === pair ? styles.solo : ""}
                            onClick={() =>
                              setSoloPair((current) => (current === pair ? null : pair))
                            }
                            type="button"
                          >
                            S
                          </button>
                          <button
                            aria-label={`Mute pair ${pair}`}
                            aria-pressed={mutedPairs.has(pair)}
                            className={mutedPairs.has(pair) ? styles.muted : ""}
                            onClick={() => toggleMute(pair)}
                            type="button"
                          >
                            M
                          </button>
                        </span>
                        <div className={`${styles.pairWave} ${quiet ? styles.waveQuiet : ""}`}>
                          {waveform ? (
                            <WaveformCanvas
                              color={color}
                              displayScale={waveformScale}
                              visibleSpan={visibleSpan}
                              visibleStart={visibleStart}
                              waveform={waveform}
                            />
                          ) : loadError ? (
                            <span className={styles.waveNote}>{loadError}</span>
                          ) : (
                            <span className={styles.waveNote}>
                              {file ? "Loading waveform…" : "No audio file"}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
