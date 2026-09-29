// The sampling temperature the user picks for votes and debate turns. Shared
// by the form, the request checks and the saved-run defaults.

export const MIN_TEMPERATURE = 0;
/** Past this most models stop writing coherent text, and some providers reject it. */
export const MAX_TEMPERATURE = 1.5;
export const DEFAULT_TEMPERATURE = 0.7;

export const isTemperature = (v: unknown): v is number =>
  typeof v === "number" && v >= MIN_TEMPERATURE && v <= MAX_TEMPERATURE;
