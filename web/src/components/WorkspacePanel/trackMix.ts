export interface TrackMixState {
  mute: boolean;
  solo: boolean;
  gain: number;
  balance: number;
}

export type TrackMixMap = Record<string, TrackMixState>;

export type TrackMixAction =
  | { type: "syncFiles"; fileIds: string[] }
  | { type: "toggleMute"; fileId: string; fileIds: string[] }
  | { type: "toggleSolo"; fileId: string; fileIds: string[] }
  | { type: "setGain"; fileId: string; value: number }
  | { type: "setBalance"; fileId: string; value: number }
  | { type: "hydrate"; fileIds: string[]; saved: TrackMixMap };

export const DEFAULT_TRACK_MIX_STATE: TrackMixState = {
  balance: 0,
  gain: 0,
  mute: false,
  solo: false,
};

function stateFor(map: TrackMixMap, fileId: string): TrackMixState {
  return map[fileId] ?? DEFAULT_TRACK_MIX_STATE;
}

function withDefaults(map: TrackMixMap, fileIds: string[]): TrackMixMap {
  let changed = false;
  const next = { ...map };
  for (const fileId of fileIds) {
    if (next[fileId] === undefined) {
      next[fileId] = { ...DEFAULT_TRACK_MIX_STATE };
      changed = true;
    }
  }
  return changed ? next : map;
}

function normalizeAudible(state: TrackMixMap, fileIds: string[]): TrackMixMap {
  if (fileIds.length <= 1) {
    return state;
  }
  const audible = fileIds.filter((fileId) => !stateFor(state, fileId).mute);
  const soloId = audible.length === 1 ? (audible[0] ?? null) : null;
  let next: TrackMixMap | null = null;
  for (const fileId of fileIds) {
    const current = stateFor(state, fileId);
    const shouldSolo = fileId === soloId;
    if (current.solo !== shouldSolo) {
      next ??= { ...state };
      next[fileId] = { ...current, solo: shouldSolo };
    }
  }
  return next ?? state;
}

function toggleSolo(state: TrackMixMap, fileId: string, fileIds: string[]): TrackMixMap {
  const next = { ...withDefaults(state, fileIds) };
  const turningOn = !stateFor(state, fileId).solo;
  for (const currentId of fileIds) {
    const current = stateFor(next, currentId);
    next[currentId] = turningOn
      ? { ...current, mute: currentId !== fileId, solo: currentId === fileId }
      : { ...current, mute: false, solo: false };
  }
  return normalizeAudible(next, fileIds);
}

function toggleMute(state: TrackMixMap, fileId: string, fileIds: string[]): TrackMixMap {
  const next = { ...withDefaults(state, fileIds) };
  const current = stateFor(next, fileId);
  if (current.solo) {
    for (const currentId of fileIds) {
      const row = stateFor(next, currentId);
      next[currentId] =
        currentId === fileId
          ? { ...row, mute: true, solo: false }
          : { ...row, mute: false, solo: false };
    }
    return normalizeAudible(next, fileIds);
  }

  next[fileId] = { ...current, mute: !current.mute };
  return normalizeAudible(next, fileIds);
}

function syncFiles(state: TrackMixMap, fileIds: string[]): TrackMixMap {
  return normalizeAudible(withDefaults(state, fileIds), fileIds);
}

function sameMix(left: TrackMixState, right: TrackMixState): boolean {
  return (
    left.mute === right.mute &&
    left.solo === right.solo &&
    left.gain === right.gain &&
    left.balance === right.balance
  );
}

function hydrate(state: TrackMixMap, fileIds: string[], saved: TrackMixMap): TrackMixMap {
  const next: TrackMixMap = {};
  let changed = Object.keys(state).length !== fileIds.length;
  for (const fileId of fileIds) {
    const incoming = saved[fileId] ?? DEFAULT_TRACK_MIX_STATE;
    const current = state[fileId];
    next[fileId] = { ...incoming };
    if (!current || !sameMix(current, incoming)) {
      changed = true;
    }
  }
  return changed ? next : state;
}

export function trackMixReducer(state: TrackMixMap, action: TrackMixAction): TrackMixMap {
  switch (action.type) {
    case "syncFiles":
      return syncFiles(state, action.fileIds);
    case "toggleMute":
      return toggleMute(state, action.fileId, action.fileIds);
    case "toggleSolo":
      return toggleSolo(state, action.fileId, action.fileIds);
    case "setGain":
      return {
        ...state,
        [action.fileId]: {
          ...stateFor(state, action.fileId),
          gain: action.value,
        },
      };
    case "setBalance":
      return {
        ...state,
        [action.fileId]: {
          ...stateFor(state, action.fileId),
          balance: action.value,
        },
      };
    case "hydrate":
      return hydrate(state, action.fileIds, action.saved);
  }
}
