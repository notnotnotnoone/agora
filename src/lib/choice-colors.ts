export const SEGMENT_COLORS = [
  "bg-blue-500",
  "bg-green-500",
  "bg-orange-500",
  "bg-purple-500",
  "bg-red-500",
  "bg-teal-500",
];

export const LABEL_COLORS = [
  "text-blue-600",
  "text-green-600",
  "text-orange-600",
  "text-purple-600",
  "text-red-600",
  "text-teal-600",
];

export const BADGE_COLORS = [
  "bg-blue-100 text-blue-700",
  "bg-green-100 text-green-700",
  "bg-orange-100 text-orange-700",
  "bg-purple-100 text-purple-700",
  "bg-red-100 text-red-700",
  "bg-teal-100 text-teal-700",
];

export function choiceIndex(vote: string, choices: string[]): number {
  const idx = choices.findIndex((c) => c.toLowerCase() === vote.toLowerCase());
  return ((idx >= 0 ? idx : 0) % SEGMENT_COLORS.length);
}
