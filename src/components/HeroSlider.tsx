import { useEffect, useState, useCallback } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export interface HeroSlide {
  src: string;
  alt: string;
  landmark: string;
  emirate: string;
}

export const HERO_SLIDES: HeroSlide[] = [
  { src: "/images/hero-slider/01-emirates-palace.jpg", alt: "Emirates Palace overlooking the Arabian Gulf in Abu Dhabi", landmark: "Emirates Palace", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/02-dubai-frame.jpg", alt: "Dubai Frame golden landmark in Zabeel Park", landmark: "Dubai Frame", emirate: "Dubai" },
  { src: "/images/hero-slider/03-burj-al-arab.jpg", alt: "Burj Al Arab luxury sail-shaped hotel on Jumeirah beach", landmark: "Burj Al Arab", emirate: "Dubai" },
  { src: "/images/hero-slider/04-abu-dhabi-corniche.jpg", alt: "Abu Dhabi Corniche skyline with the UAE flag", landmark: "Abu Dhabi Corniche", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/05-souk-al-bahar.jpg", alt: "Souk Al Bahar waterfront promenade in Downtown Dubai", landmark: "Souk Al Bahar", emirate: "Dubai" },
  { src: "/images/hero-slider/06-al-fahidi.jpg", alt: "Al Fahidi Historical Neighbourhood wind towers in Dubai", landmark: "Al Fahidi Historic District", emirate: "Dubai" },
  { src: "/images/hero-slider/07-sheikh-zayed-mosque.jpg", alt: "Sheikh Zayed Grand Mosque reflecting pools at dusk", landmark: "Sheikh Zayed Grand Mosque", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/08-etihad-towers.jpg", alt: "Etihad Towers skyline with the UAE flag in Abu Dhabi", landmark: "Etihad Towers", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/09-zayed-national-museum.jpg", alt: "Zayed National Museum architectural wings on Saadiyat Island", landmark: "Zayed National Museum", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/10-abu-dhabi-skyline.jpg", alt: "Aerial view of the Abu Dhabi Corniche and city skyline", landmark: "Abu Dhabi Skyline", emirate: "Abu Dhabi" },
];

export function HeroSlider({ intervalMs = 8500 }: { intervalMs?: number }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  const next = useCallback(() => {
    setIndex((current) => (current + 1) % HERO_SLIDES.length);
  }, []);

  const prev = useCallback(() => {
    setIndex((current) => (current - 1 + HERO_SLIDES.length) % HERO_SLIDES.length);
  }, []);

  useEffect(() => {
    if (paused || reducedMotion) return;
    const timer = window.setInterval(next, intervalMs);
    return () => window.clearInterval(timer);
  }, [paused, reducedMotion, intervalMs, next]);

  const active = HERO_SLIDES[index];

  return (
    <div
      className="absolute inset-0 overflow-hidden"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      role="region"
      aria-roledescription="carousel"
      aria-label="UAE landmarks showcase"
    >
      {HERO_SLIDES.map((slide, idx) => {
        const isActive = idx === index;
        const shouldEagerLoad = idx <= 1 || isActive || idx === (index + 1) % HERO_SLIDES.length;
        return (
          <img
            key={slide.src}
            src={slide.src}
            alt={slide.alt}
            loading={shouldEagerLoad ? "eager" : "lazy"}
            decoding="async"
            aria-hidden={!isActive}
            className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-[1200ms] ease-in-out ${
              isActive ? "opacity-100" : "opacity-0"
            }`}
          />
        );
      })}

      {/* Even neutral dark scrim so the white hero text pops; no navy tint or bottom fade */}
      <div className="pointer-events-none absolute inset-0 bg-black/52" />

      {/* Subtle landmark caption + controls */}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 sm:bottom-5 sm:px-6">
        <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-black/45 px-3 py-1 text-[11px] font-medium text-sand-50/90 backdrop-blur-sm ring-1 ring-white/15">
          <span className="size-1.5 rounded-full bg-gold-600" />
          <span>{active.landmark}</span>
          <span className="text-sand-50/55">· {active.emirate}</span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={prev}
            aria-label="Previous UAE landmark"
            className="grid size-8 place-items-center rounded-full bg-black/45 text-sand-50 backdrop-blur-sm ring-1 ring-white/20 transition hover:bg-black/70"
          >
            <ChevronLeft className="size-4" />
          </button>

          <div className="hidden items-center gap-1.5 sm:flex" role="tablist" aria-label="Choose landmark slide">
            {HERO_SLIDES.map((slide, idx) => (
              <button
                key={slide.src}
                type="button"
                role="tab"
                aria-selected={idx === index}
                aria-label={`Show ${slide.landmark}`}
                onClick={() => setIndex(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === index ? "w-5 bg-gold-600" : "w-1.5 bg-white/40 hover:bg-white/75"
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={next}
            aria-label="Next UAE landmark"
            className="grid size-8 place-items-center rounded-full bg-black/45 text-sand-50 backdrop-blur-sm ring-1 ring-white/20 transition hover:bg-black/70"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
