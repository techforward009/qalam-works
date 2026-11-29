import { expect, test } from "@playwright/test";

for (const width of [393, 727, 1280]) {
  test(`Urdu homepage hero and site language switch stay stable at ${width}px after fonts load`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("qalam-site-language", "ur"));
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const title = page.locator(".qalam-home-hero-title");
    const eyebrow = page.locator(".qalam-home-eyebrow");
    const switchUrdu = page.locator('[data-site-header] button[lang="ur"]');
    await expect(title).toHaveText("لکھنے سے اشاعت تک، سب ایک جگہ");
    await expect(switchUrdu).toHaveAttribute("aria-pressed", "true");

    const switchBeforeFonts = await switchUrdu.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });

    await page.evaluate(async () => {
      await Promise.all([
        document.fonts.load('400 48px "Gulzar"'),
        document.fonts.load('400 19px "Qalam Nafees"'),
        document.fonts.load('400 18px "Mehr Nastaliq Web"'),
        document.fonts.load('400 26px "Mehr Nastaliq Web"'),
      ]);
      await document.fonts.ready;
    });

    const layout = await page.evaluate(() => {
      const eyebrow = document.querySelector(".qalam-home-eyebrow");
      const title = document.querySelector(".qalam-home-hero-title");
      const switchUrdu = document.querySelector('[data-site-header] button[lang="ur"]');
      if (!eyebrow || !title || !switchUrdu) throw new Error("Homepage Urdu text is missing");
      const rect = switchUrdu.getBoundingClientRect();
      return {
        gap: title.getBoundingClientRect().top - eyebrow.getBoundingClientRect().bottom,
        titleFont: getComputedStyle(title).fontFamily,
        switchFont: getComputedStyle(switchUrdu).fontFamily,
        switchBox: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        switchTranslate: getComputedStyle(switchUrdu.querySelector("span")!).translate,
      };
    });

    expect(layout.titleFont).toContain("Gulzar");
    expect(layout.gap).toBeGreaterThanOrEqual(36);
    expect(layout.switchFont).toContain("Mehr Nastaliq Web");
    expect(layout.switchBox).toEqual(switchBeforeFonts);
    expect(layout.switchBox.width).toBe(width < 640 ? 44 : 48);
    expect(layout.switchBox.height).toBe(width < 640 ? 26 : 28);
    expect(layout.switchTranslate).toBe("0px -1px");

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
