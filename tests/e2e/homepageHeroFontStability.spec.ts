import { expect, test } from "@playwright/test";

for (const width of [393, 727, 1280]) {
  test(`Urdu homepage hero keeps its title spacing at ${width}px after fonts load`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("qalam-site-language", "ur"));
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const title = page.locator(".qalam-home-hero-title");
    const eyebrow = page.locator(".qalam-home-eyebrow");
    await expect(title).toHaveText("لکھنے سے اشاعت تک، سب ایک جگہ");

    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.load('400 48px "Gulzar"'),
        document.fonts.load('400 19px "Qalam Nafees"'),
        document.fonts.load('400 18px "Mehr Nastaliq Web"'),
      ]);
      await document.fonts.ready;
    });

    const layout = await page.evaluate(() => {
      const eyebrow = document.querySelector(".qalam-home-eyebrow");
      const title = document.querySelector(".qalam-home-hero-title");
      if (!eyebrow || !title) throw new Error("Homepage hero text is missing");
      return {
        gap: title.getBoundingClientRect().top - eyebrow.getBoundingClientRect().bottom,
        titleFont: getComputedStyle(title).fontFamily,
      };
    });

    expect(layout.titleFont).toContain("Gulzar");
    expect(layout.gap).toBeGreaterThanOrEqual(36);

    const preloads = await page
      .locator('link[rel="preload"][as="font"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    expect(preloads).toEqual(
      expect.arrayContaining([
        "https://qalam-fonts-private-mirror.techforward009.workers.dev/fonts/Gulzar-Regular.woff2",
        "/fonts/NafeesNastaleeq-v1.02.woff2",
        "/fonts/MehrNastaliqWeb.woff2",
      ]),
    );
  });
}
