import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const EXPECTED = [
  "01-emirates-palace.jpg",
  "02-dubai-frame.jpg",
  "03-burj-al-arab.jpg",
  "04-abu-dhabi-corniche.jpg",
  "05-souk-al-bahar.jpg",
  "06-al-fahidi.jpg",
  "07-sheikh-zayed-mosque.jpg",
  "08-etihad-towers.jpg",
  "09-zayed-national-museum.jpg",
  "10-abu-dhabi-skyline.jpg",
];

describe("Hero slider images", () => {
  it("serves every HeroSlider image path from public/", () => {
    const source = readFileSync(new URL("../src/components/HeroSlider.tsx", import.meta.url), "utf8");
    const paths = [...source.matchAll(/src: "(\/images\/hero-slider\/[^"]+)"/g)].map((match) => match[1]);
    expect(paths).toHaveLength(10);
    for (const src of paths) {
      expect(existsSync(join(process.cwd(), "public", src.replace(/^\//, "")))).toBe(true);
    }
    for (const name of EXPECTED) {
      expect(source).toContain(`/images/hero-slider/${name}`);
      expect(existsSync(join(process.cwd(), "public/images/hero-slider", name))).toBe(true);
      const stem = name.replace(/\.jpg$/, "");
      expect(existsSync(join(process.cwd(), "public/images/hero-slider", `${stem}-1280.webp`))).toBe(true);
      expect(existsSync(join(process.cwd(), "public/images/hero-slider", `${stem}-1280.avif`))).toBe(true);
      expect(existsSync(join(process.cwd(), "public/images/hero-slider", `${stem}-1280.jpg`))).toBe(true);
      expect(existsSync(join(process.cwd(), "public/images/hero-slider", `${stem}-480.avif`))).toBe(true);
    }
    expect(source).toContain("image/webp");
    expect(source).toContain("image/avif");
    expect(source).toContain('loading={eager ? "eager" : "lazy"}');
    expect(source).toContain("fetchPriority={eager ? \"high\" : \"low\"}");
    expect(source).toContain("idx !== 0 && !ready");
  });
});
