export type InterviewerState = "idle" | "speaking" | "listening" | "thinking";

export type AvatarEvent =
  | { type: "speak-start" }
  | { type: "speak-end" }
  | { type: "listen-start" }
  | { type: "listen-end" }
  | { type: "think-start" }
  | { type: "think-end" }
  | { type: "reset" };

export function prefersReducedMotion(media: { matches: boolean } | null | undefined): boolean {
  return Boolean(media?.matches);
}

export function avatarMotionEnabled(reducedMotion: boolean): boolean {
  return !reducedMotion;
}

export function nextAvatarState(current: InterviewerState, event: AvatarEvent): InterviewerState {
  switch (event.type) {
    case "speak-start":
      return "speaking";
    case "speak-end":
      return current === "speaking" ? "listening" : current;
    case "listen-start":
      return "listening";
    case "listen-end":
      return current === "listening" ? "idle" : current;
    case "think-start":
      return "thinking";
    case "think-end":
      return current === "thinking" ? "idle" : current;
    case "reset":
      return "idle";
    default:
      return current;
  }
}

export function mouthOpenFromBoundary(charIndex: number, text: string): number {
  if (!text) return 0.15;
  const slice = text.slice(Math.max(0, charIndex), Math.max(0, charIndex) + 3).toLowerCase();
  if (!slice.trim()) return 0.2;
  if (/[aáeéiíoóuúاأإآيوى]/.test(slice)) return 0.85;
  if (/[mbpمب]/.test(slice)) return 0.25;
  return 0.55;
}

export function waveformLevel(speaking: boolean, pulse: number, reducedMotion: boolean): number {
  if (!speaking) return 0.12;
  if (reducedMotion) return 0.45;
  return Math.max(0.2, Math.min(1, pulse));
}

export function avatarStateLabel(state: InterviewerState, labels: Record<InterviewerState, string>): string {
  return labels[state];
}
