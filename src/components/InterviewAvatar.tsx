import { useEffect, useState } from "react";
import { avatarMotionEnabled, mouthOpenFromBoundary, waveformLevel, type InterviewerState } from "../lib/interview-avatar";

const AVATAR = "/images/mock-interviewer-avatar.jpg";

export function InterviewAvatar({
  state,
  reducedMotion,
  speakPulse,
  caption,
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
  const [blink, setBlink] = useState(false);
  const mouth = state === "speaking" ? mouthOpenFromBoundary(Math.round(speakPulse * 12), caption || "speaking") : 0.08;
  const wave = waveformLevel(state === "speaking", speakPulse, reducedMotion);

  useEffect(() => {
    if (!motion) return;
    let timer = 0;
    const loop = () => {
      setBlink(true);
      window.setTimeout(() => setBlink(false), 140);
      timer = window.setTimeout(loop, 2400 + Math.round(Math.random() * 2200));
    };
    timer = window.setTimeout(loop, 1800);
    return () => window.clearTimeout(timer);
  }, [motion]);

  return (
    <div
      className={"interview-avatar relative overflow-hidden rounded-3xl bg-black " + (state === "speaking" ? "ring-4 ring-gold-500/80" : state === "listening" ? "ring-4 ring-emerald-500/70" : state === "thinking" ? "ring-4 ring-gold-600/40" : "ring-1 ring-white/10")}
      data-avatar-state={state}
      data-reduced-motion={reducedMotion ? "true" : "false"}
    >
      <img
        src={AVATAR}
        alt={alt}
        className={"h-full w-full object-cover " + (motion ? "interview-breathe" : "") + (motion && state === "speaking" ? " interview-talking" : "") + (motion && state === "thinking" ? " interview-thinking" : "") + (motion && state === "listening" ? " interview-listening" : "")}
      />
      {motion && blink && <span className="interview-blink" aria-hidden="true" />}
      {motion && state === "speaking" && (
        <span className="interview-mouth" style={{ transform: `translateX(-50%) scaleY(${0.45 + mouth})` }} aria-hidden="true" />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25" />
      <div className="absolute right-3 bottom-3 left-3 flex items-end justify-between gap-3">
        <div className="flex h-7 items-end gap-[3px]" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6].map((bar) => (
            <span
              key={bar}
              className="w-[4px] rounded-full bg-gold-500"
              style={{ height: `${Math.round(6 + wave * (10 + ((bar * 7) % 16)))}px`, opacity: state === "speaking" ? 1 : 0.45 }}
            />
          ))}
        </div>
        <span className="rounded-full bg-black/60 px-3 py-1 text-[11px] font-semibold tracking-wide text-sand-50 backdrop-blur">{stateLabel}</span>
      </div>
    </div>
  );
}
