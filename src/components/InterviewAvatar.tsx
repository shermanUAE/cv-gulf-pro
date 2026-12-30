import { avatarMotionEnabled, waveformLevel, type InterviewerState } from "../lib/interview-avatar";

const AVATAR = "/images/mock-interviewer-avatar.jpg";

export function InterviewAvatar({
  state,
  reducedMotion,
  speakPulse,
  alt,
  stateLabel,
}: {
  state: InterviewerState;
  reducedMotion: boolean;
  speakPulse: number;
  caption?: string;
  alt: string;
  stateLabel: string;
}) {
  const motion = avatarMotionEnabled(reducedMotion);
  const wave = waveformLevel(state === "speaking", speakPulse, reducedMotion);
  const frame =
    state === "speaking"
      ? "interview-speak-glow"
      : state === "listening"
        ? "ring-4 ring-emerald-500/70"
        : state === "thinking"
          ? "ring-4 ring-gold-600/40"
          : "ring-1 ring-white/10";

  return (
    <div
      className={"interview-avatar relative overflow-hidden rounded-3xl bg-black " + frame + (motion && state === "speaking" ? " interview-speak-pulse" : "")}
      data-avatar-state={state}
      data-reduced-motion={reducedMotion ? "true" : "false"}
    >
      <img
        src={AVATAR}
        alt={alt}
        className={"h-full w-full object-cover " + (motion ? "interview-breathe" : "") + (motion && state === "speaking" ? " interview-talking" : "") + (motion && state === "thinking" ? " interview-thinking" : "") + (motion && state === "listening" ? " interview-listening" : "")}
      />
      {motion && <span className="interview-shimmer" aria-hidden="true" />}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25" />
      <div className="absolute right-3 bottom-3 left-3 flex items-end justify-between gap-3">
        <div className="flex h-7 items-end gap-[3px]" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6].map((bar) => (
            <span
              key={bar}
              className={"w-[4px] rounded-full bg-gold-500 " + (motion && state === "speaking" ? "interview-wave-bar" : "")}
              style={{
                height: `${Math.round(6 + wave * (10 + ((bar * 7) % 16)))}px`,
                opacity: state === "speaking" ? 1 : 0.45,
                animationDelay: `${bar * 0.08}s`,
              }}
            />
          ))}
        </div>
        <span className="rounded-full bg-black/60 px-3 py-1 text-[11px] font-semibold tracking-wide text-sand-50 backdrop-blur">{stateLabel}</span>
      </div>
    </div>
  );
}
