import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const routes = [
  "app/date/[date]/page.tsx",
  "app/hijri/[year]/page.tsx",
  "app/hijri/[year]/[month]/page.tsx",
  "app/calendar/[year]/page.tsx",
  "app/calendar/[year]/[month]/page.tsx",
  "app/quran/[surah]/page.tsx",
  "app/quran/[surah]/[ayah]/page.tsx",
  "app/quran/madinah/[surah]/[ayah]/page.tsx",
  "app/quran/ahmedgraf/[surah]/[ayah]/page.tsx",
  "app/quran/indopak-digital-khatt/[surah]/[ayah]/page.tsx",
];

describe("temporary ISR emergency pause", () => {
  it("forces every on-demand ISR route to render dynamically", () => {
    for (const path of routes) {
      const source = readFileSync(path, "utf8");
      expect(source, path).toContain('export const dynamic = "force-dynamic";');
      expect(source, path).not.toContain("export const revalidate = 86400;");
    }
  });
});
