import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { TitleWithExplicit } from "../components/ExplicitBadge/TitleWithExplicit";
import { REVIEW_VARIANTS } from "../lib/catalog";
import { reviewPath } from "../lib/routes";
import { finalVersionMap } from "../lib/workspace";
import styles from "./PublishPage.module.css";
import { useWorkspacePage } from "./useWorkspacePage";

type PublishState =
  "none" | "ready" | "rendering" | "rendered" | "uploading" | "uploaded" | "stale";

const BADGES: Record<PublishState, { className: string; label: string }> = {
  none: { className: styles.no ?? "", label: "No final version" },
  ready: { className: styles.warn ?? "", label: "Not rendered" },
  rendered: { className: styles.ok ?? "", label: "Video ready" },
  rendering: { className: styles.run ?? "", label: "Rendering…" },
  stale: { className: styles.warn ?? "", label: "Stale: a profile changed" },
  uploaded: { className: styles.ok ?? "", label: "Uploaded · private" },
  uploading: { className: styles.run ?? "", label: "Uploading…" },
};

const DEFAULT_TEMPLATES = {
  desc: "{title} · {version}",
  list: "{title} versions",
  tags: "{artist}, {version}",
  title: "{artist} - {title} ({version})",
};

type TemplateKey = keyof typeof DEFAULT_TEMPLATES;

function fillTemplate(template: string, artist: string, title: string, variant: string): string {
  return template
    .replaceAll("{artist}", artist)
    .replaceAll("{title}", title)
    .replaceAll("{version}", variant);
}

export function PublishPage() {
  const navigate = useNavigate();
  const { workspace, selectedTrack, workspaceSlug } = useWorkspacePage();
  const [states, setStates] = useState<Record<string, PublishState>>({});
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [templates, setTemplates] = useState(DEFAULT_TEMPLATES);

  const finals = useMemo(
    () => (selectedTrack ? finalVersionMap(selectedTrack) : new Map()),
    [selectedTrack],
  );

  useEffect(() => {
    if (!selectedTrack) {
      return;
    }
    const next: Record<string, PublishState> = {};
    for (const variant of REVIEW_VARIANTS) {
      next[variant] = finals.has(variant) ? "ready" : "none";
    }
    setStates(next);
    setPreviewKey(null);
  }, [selectedTrack, finals]);

  if (!workspace) {
    return null;
  }

  const track = selectedTrack;
  const title = track?.title ?? "";
  const artist = track?.artist ?? "";

  const renderVariant = (variant: string) => {
    setStates((current) => ({ ...current, [variant]: "rendering" }));
    window.setTimeout(() => {
      setStates((current) => ({ ...current, [variant]: "rendered" }));
    }, 1200);
  };

  const uploadVariant = (variant: string) => {
    setStates((current) => ({ ...current, [variant]: "uploading" }));
    window.setTimeout(() => {
      setStates((current) => ({ ...current, [variant]: "uploaded" }));
      setPreviewKey(null);
    }, 900);
  };

  return (
    <>
      {!track ? (
        <div className={styles.emptyState}>This workspace has no tracks yet.</div>
      ) : (
        <>
          {REVIEW_VARIANTS.map((variant) => {
            const key = `${title}|${variant}`;
            const state = states[variant] ?? (finals.has(variant) ? "ready" : "none");
            const hasFinal = state !== "none";
            const badge = BADGES[state];
            const playlist = fillTemplate(templates.list, artist, title, variant);
            return (
              <div className={styles.pubWrap} key={variant}>
                <div className={styles.pub}>
                  <div className={`${styles.thumb} ${hasFinal ? "" : styles.thumbBlank}`}>
                    {hasFinal ? (
                      <>
                        <b>
                          <TitleWithExplicit explicit={track?.explicit}>{title}</TitleWithExplicit>
                        </b>
                        <span>{variant}</span>
                      </>
                    ) : (
                      "No thumbnail"
                    )}
                  </div>
                  <div className={styles.info}>
                    <b>{variant}</b>
                    <small>
                      {hasFinal
                        ? fillTemplate(templates.title, artist, title, variant)
                        : "Nothing selected yet"}
                    </small>
                    <small>{hasFinal ? `3840 × 2160 · playlist: ${playlist}` : ""}</small>
                  </div>
                  <span className={`${styles.state} ${badge.className}`}>{badge.label}</span>
                  <div className={styles.action}>
                    {state === "none" ? (
                      <button
                        onClick={() =>
                          track
                            ? navigate(reviewPath(workspaceSlug, track.number, variant))
                            : undefined
                        }
                        type="button"
                      >
                        Choose in Review
                      </button>
                    ) : state === "ready" || state === "stale" ? (
                      <button
                        className={styles.redButton}
                        onClick={() => renderVariant(variant)}
                        type="button"
                      >
                        Render 4K
                      </button>
                    ) : state === "rendered" ? (
                      <button
                        className={styles.redButton}
                        onClick={() => setPreviewKey(key)}
                        type="button"
                      >
                        Preview upload
                      </button>
                    ) : state === "uploaded" ? (
                      <code>id: example-id</code>
                    ) : (
                      <button disabled type="button">
                        Working…
                      </button>
                    )}
                  </div>
                </div>
                {previewKey === key && state === "rendered" ? (
                  <div className={styles.preview}>
                    <p>
                      <b>Title:</b> {fillTemplate(templates.title, artist, title, variant)}
                    </p>
                    <p>
                      <b>Description:</b> {fillTemplate(templates.desc, artist, title, variant)}
                    </p>
                    <p>
                      <b>Tags:</b> {fillTemplate(templates.tags, artist, title, variant)}
                    </p>
                    <p>
                      <b>Playlist:</b> {playlist} (created if missing)
                    </p>
                    <p>
                      <b>Visibility:</b> Private
                    </p>
                    <button
                      className={styles.redButton}
                      onClick={() => uploadVariant(variant)}
                      type="button"
                    >
                      Upload as private
                    </button>{" "}
                    <button onClick={() => setPreviewKey(null)} type="button">
                      Cancel
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
          <details className={styles.tpl}>
            <summary>Upload templates · workspace</summary>
            {(
              [
                ["title", "Title"],
                ["desc", "Description"],
                ["tags", "Tags"],
                ["list", "Playlist"],
              ] as [TemplateKey, string][]
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  aria-label={`${label} template`}
                  onChange={(event) =>
                    setTemplates((current) => ({ ...current, [key]: event.target.value }))
                  }
                  value={templates[key]}
                />
              </label>
            ))}
            <small>
              Fields: {"{artist}"}, {"{title}"}, {"{version}"}
            </small>
          </details>
        </>
      )}
    </>
  );
}
