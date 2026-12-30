/** Source-specific audio helpers for the generic profile editor. */

export interface ProfileSourceAdapter {
  source: string;
  label: string;
  pairFromFileName(name: string): string | null;
}

function sony360raPairFromFileName(name: string): string | null {
  const match = /360ra_pair_(\d+)[-_](\d+)\.wav$/i.exec(name);
  return match ? `${match[1] ?? ""}-${match[2] ?? ""}` : null;
}

export const PROFILE_SOURCES: readonly ProfileSourceAdapter[] = [
  {
    label: "360RA",
    pairFromFileName: sony360raPairFromFileName,
    source: "360ra",
  },
];

export function profileSourceAdapter(source: string): ProfileSourceAdapter | undefined {
  return PROFILE_SOURCES.find((item) => item.source === source);
}
