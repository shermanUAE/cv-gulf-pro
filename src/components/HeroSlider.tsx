import { useEffect, useState, useCallback } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

export interface HeroSlide {
  src: string;
  stem: string;
  alt: string;
  landmark: string;
  emirate: string;
}

export const HERO_SLIDES: HeroSlide[] = [
  { src: "/images/hero-slider/01-emirates-palace.jpg", stem: "01-emirates-palace", alt: "Emirates Palace overlooking the Arabian Gulf in Abu Dhabi", landmark: "Emirates Palace", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/02-dubai-frame.jpg", stem: "02-dubai-frame", alt: "Dubai Frame golden landmark in Zabeel Park", landmark: "Dubai Frame", emirate: "Dubai" },
  { src: "/images/hero-slider/03-burj-al-arab.jpg", stem: "03-burj-al-arab", alt: "Burj Al Arab luxury sail-shaped hotel on Jumeirah beach", landmark: "Burj Al Arab", emirate: "Dubai" },
  { src: "/images/hero-slider/04-abu-dhabi-corniche.jpg", stem: "04-abu-dhabi-corniche", alt: "Abu Dhabi Corniche skyline with the UAE flag", landmark: "Abu Dhabi Corniche", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/05-souk-al-bahar.jpg", stem: "05-souk-al-bahar", alt: "Souk Al Bahar waterfront promenade in Downtown Dubai", landmark: "Souk Al Bahar", emirate: "Dubai" },
  { src: "/images/hero-slider/06-al-fahidi.jpg", stem: "06-al-fahidi", alt: "Al Fahidi Historical Neighbourhood wind towers in Dubai", landmark: "Al Fahidi Historic District", emirate: "Dubai" },
  { src: "/images/hero-slider/07-sheikh-zayed-mosque.jpg", stem: "07-sheikh-zayed-mosque", alt: "Sheikh Zayed Grand Mosque reflecting pools at dusk", landmark: "Sheikh Zayed Grand Mosque", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/08-etihad-towers.jpg", stem: "08-etihad-towers", alt: "Etihad Towers skyline with the UAE flag in Abu Dhabi", landmark: "Etihad Towers", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/09-zayed-national-museum.jpg", stem: "09-zayed-national-museum", alt: "Zayed National Museum architectural wings on Saadiyat Island", landmark: "Zayed National Museum", emirate: "Abu Dhabi" },
  { src: "/images/hero-slider/10-abu-dhabi-skyline.jpg", stem: "10-abu-dhabi-skyline", alt: "Aerial view of the Abu Dhabi Corniche and city skyline", landmark: "Abu Dhabi Skyline", emirate: "Abu Dhabi" },
];

function slideSources(stem: string, mobileOnly = false) {
  if (mobileOnly) {
    return {
      avif: `/images/hero-slider/${stem}-480.avif 480w, /images/hero-slider/${stem}-640.avif 640w`,
      webp: `/images/hero-slider/${stem}-480.webp 480w, /images/hero-slider/${stem}-640.webp 640w`,
      jpg: `/images/hero-slider/${stem}-480.jpg`,
    };
  }
  return {
    avif: `/images/hero-slider/${stem}-480.avif 480w, /images/hero-slider/${stem}-640.avif 640w, /images/hero-slider/${stem}-1280.avif 1280w, /images/hero-slider/${stem}-1920.avif 1920w`,
    webp: `/images/hero-slider/${stem}-480.webp 480w, /images/hero-slider/${stem}-640.webp 640w, /images/hero-slider/${stem}-1280.webp 1280w, /images/hero-slider/${stem}-1920.webp 1920w`,
    jpg: `/images/hero-slider/${stem}-1280.jpg`,
  };
}

export function HeroSlider({ intervalMs = 8500 }: { intervalMs?: number }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [ready, setReady] = useState(false);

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
    const show = () => setReady(true);
    const onLoad = () => {
      window.requestIdleCallback?.(show, { timeout: 1500 }) ?? window.setTimeout(show, 200);
    };
    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });
    return () => window.removeEventListener("load", onLoad);
  }, []);

  useEffect(() => {
    if (paused || reducedMotion || !ready) return;
    const timer = window.setInterval(next, intervalMs);
    return () => window.clearInterval(timer);
  }, [paused, reducedMotion, ready, intervalMs, next]);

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
        if (idx !== 0 && !ready) return null;
        const isActive = idx === index;
        const eager = idx === 0;
        const sources = slideSources(slide.stem);
        const mobile = slideSources(slide.stem, true);
        return (
          <picture key={slide.src}>
            {eager && <source type="image/avif" media="(max-width: 768px)" srcSet={mobile.avif} sizes="100vw" />}
            <source type="image/avif" srcSet={sources.avif} sizes="100vw" />
            {eager && <source type="image/webp" media="(max-width: 768px)" srcSet={mobile.webp} sizes="100vw" />}
            <source type="image/webp" srcSet={sources.webp} sizes="100vw" />
            <img
              src={eager ? `/images/hero-slider/${slide.stem}-480.jpg` : sources.jpg}
              srcSet={`/images/hero-slider/${slide.stem}-480.jpg 480w, /images/hero-slider/${slide.stem}-640.jpg 640w, /images/hero-slider/${slide.stem}-1280.jpg 1280w, /images/hero-slider/${slide.stem}-1920.jpg 1920w`}
              sizes="100vw"
              alt={slide.alt}
              width={1600}
              height={900}
              loading={eager ? "eager" : "lazy"}
              fetchPriority={eager ? "high" : "low"}
              decoding={eager ? "sync" : "async"}
              aria-hidden={!isActive}
              className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-center transition-opacity duration-[1200ms] ease-in-out ${
                isActive ? "opacity-100" : "opacity-0"
              }`}
            />
          </picture>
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
            className="grid size-11 place-items-center rounded-full bg-black/45 text-sand-50 backdrop-blur-sm ring-1 ring-white/20 transition hover:bg-black/70"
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
                className={`min-h-11 min-w-11 rounded-full transition-all ${
                  idx === index ? "w-5 bg-gold-600" : "w-1.5 bg-white/40 hover:bg-white/75"
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={next}
            aria-label="Next UAE landmark"
            className="grid size-11 place-items-center rounded-full bg-black/45 text-sand-50 backdrop-blur-sm ring-1 ring-white/20 transition hover:bg-black/70"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
