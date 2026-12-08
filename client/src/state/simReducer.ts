import {
  NIGHT_SHIFT,
  formatSimTime,
  toSimMinutes,
  type NightShiftWave
} from "../data/nightShift.js";
import type { TranslationKey } from "../i18n/strings.en.js";

export type SimStatus = "idle" | "playing" | "paused" | "done";
export type SimSpeed = 1 | 5 | 20;
export type SimWaveMode = "ai" | "partial" | "backup" | "error";

export interface SimLogEntry {
  at: string;
  text: string;
  key?: TranslationKey;
  vars?: Record<string, string | number>;
}

export interface SimState {
  status: SimStatus;
  speed: SimSpeed;
  simMinute: number;
  nextWave: number;
  inFlight: number | null;
  log: SimLogEntry[];
}

export type SimAction =
  | { type: "play" }
  | { type: "pause" }
  | { type: "reset" }
  | { type: "setSpeed"; speed: SimSpeed }
  | { type: "tick"; elapsedRealMs: number }
  | { type: "waveSent"; wave: number }
  | { type: "waveRetry"; wave: number }
  | { type: "waveDone"; wave: number; ok: boolean; mode: SimWaveMode; detail?: string };

export const MAX_SIM_MINUTE = 510; // 05:30

export const INITIAL_SIM_STATE: SimState = {
  status: "idle",
  speed: 1,
  simMinute: 0,
  nextWave: 1,
  inFlight: null,
  log: []
};

/** Returns the next wave to dispatch when playing and idle on the network, or null. */
export function getDueWave(
  state: SimState,
  waves: readonly NightShiftWave[] = NIGHT_SHIFT.waves
): NightShiftWave | null {
  if (state.status !== "playing" || state.inFlight !== null) {
    return null;
  }
  const wave = waves[state.nextWave - 1];
  if (!wave) {
    return null;
  }
  const firstEvent = wave.events[0];
  if (!firstEvent) {
    return null;
  }
  return state.simMinute >= toSimMinutes(firstEvent.at) ? wave : null;
}

function formatModeLabel(mode: SimWaveMode): string {
  switch (mode) {
    case "ai":
      return "AI pipeline";
    case "partial":
      return "Partial AI";
    case "backup":
      return "Rule backup";
    case "error":
      return "Failed";
  }
}

export function simReducer(state: SimState, action: SimAction): SimState {
  switch (action.type) {
    case "play": {
      if (state.status === "done") {
        return state;
      }
      return { ...state, status: "playing" };
    }
    case "pause": {
      if (state.status !== "playing") {
        return state;
      }
      return { ...state, status: "paused" };
    }
    case "reset": {
      return { ...INITIAL_SIM_STATE, log: [] };
    }
    case "setSpeed": {
      return { ...state, speed: action.speed };
    }
    case "tick": {
      if (state.status !== "playing" || action.elapsedRealMs <= 0) {
        return state;
      }
      // 1x speed = 1 simulated minute per real second
      const deltaMinutes = (action.elapsedRealMs / 1000) * state.speed;
      const nextMinute = Math.min(MAX_SIM_MINUTE, state.simMinute + deltaMinutes);
      if (nextMinute === state.simMinute) {
        return state;
      }
      return { ...state, simMinute: nextMinute };
    }
    case "waveSent": {
      const waveDef = NIGHT_SHIFT.waves[action.wave - 1];
      const label = waveDef ? waveDef.label : "";
      const at = formatSimTime(state.simMinute);
      return {
        ...state,
        inFlight: action.wave,
        nextWave: Math.max(state.nextWave, action.wave + 1),
        log: [
          ...state.log,
          {
            at,
            text: label
              ? `Wave ${action.wave} (${label}) sent for triage…`
              : `Wave ${action.wave} sent for triage…`,
            key: "simulate.log.waveSent",
            vars: { n: action.wave, label }
          }
        ]
      };
    }
    case "waveRetry": {
      const at = formatSimTime(state.simMinute);
      return {
        ...state,
        log: [
          ...state.log,
          {
            at,
            text: `Wave ${action.wave} failed — retrying once in 10 s…`,
            key: "simulate.log.waveRetry",
            vars: { n: action.wave }
          }
        ]
      };
    }
    case "waveDone": {
      const at = formatSimTime(state.simMinute);
      const totalWaves = NIGHT_SHIFT.waves.length;
      const isLastWaveDone = state.nextWave > totalWaves;
      const text = action.detail
        ? action.detail
        : action.ok
          ? `Wave ${action.wave} complete (${formatModeLabel(action.mode)}).`
          : `Wave ${action.wave} failed after retry — continuing shift.`;

      return {
        ...state,
        inFlight: state.inFlight === action.wave ? null : state.inFlight,
        status: isLastWaveDone ? "done" : state.status,
        log: [
          ...state.log,
          action.detail
            ? { at, text }
            : {
                at,
                text,
                key: action.ok ? "simulate.log.waveDoneOk" : "simulate.log.waveDoneFail",
                vars: { n: action.wave, mode: action.mode }
              }
        ]
      };
    }
  }
}
