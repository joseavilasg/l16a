import { useCallback, useEffect, useMemo, useReducer } from "react";
import {
  DEFAULT_TRACK_MIX_STATE,
  type TrackMixMap,
  type TrackMixState,
  trackMixReducer,
} from "./trackMix";

export interface TrackMix {
  states: Record<string, TrackMixState>;
  getState: (fileId: string) => TrackMixState;
  toggleMute: (fileId: string) => void;
  toggleSolo: (fileId: string) => void;
  setGain: (fileId: string, value: number) => void;
  setBalance: (fileId: string, value: number) => void;
  hydrate: (saved: TrackMixMap) => void;
}

export function useTrackMix(files: readonly { id: string }[]): TrackMix {
  const [states, dispatch] = useReducer(trackMixReducer, {});
  const ids = useMemo(() => files.map((file) => file.id), [files]);

  useEffect(() => {
    dispatch({ fileIds: ids, type: "syncFiles" });
  }, [ids]);

  const getState = useCallback(
    (fileId: string): TrackMixState => states[fileId] ?? DEFAULT_TRACK_MIX_STATE,
    [states],
  );

  const toggleMute = useCallback(
    (fileId: string) => {
      dispatch({ fileId, fileIds: ids, type: "toggleMute" });
    },
    [ids],
  );

  const toggleSolo = useCallback(
    (fileId: string) => {
      dispatch({ fileId, fileIds: ids, type: "toggleSolo" });
    },
    [ids],
  );

  const setGain = useCallback((fileId: string, value: number) => {
    dispatch({ fileId, type: "setGain", value });
  }, []);

  const setBalance = useCallback((fileId: string, value: number) => {
    dispatch({ fileId, type: "setBalance", value });
  }, []);

  const hydrate = useCallback(
    (saved: TrackMixMap) => {
      dispatch({ fileIds: ids, saved, type: "hydrate" });
    },
    [ids],
  );

  return { getState, hydrate, setBalance, setGain, states, toggleMute, toggleSolo };
}
