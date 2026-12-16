import { expect, test } from "@playwright/test";
import { configureAppTest, dismissStartupOverlay, openLayerManager, waitForMapLoaded } from "./app-helpers";

test.beforeEach(async ({ page }) => {
  await configureAppTest(page);
});

test("loads the main map shell", async ({ page }) => {
  await page.goto("/");
  await dismissStartupOverlay(page);

  await expect(page.locator("#map")).toBeVisible();
  await expect(page.locator("#lieuRech")).toBeVisible();
  await expect(page.locator("#layerManagerBtn")).toBeVisible();
});

test("does not show onboarding after startup", async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("controlsloaded", () => {
      window.testControlsLoaded = true;
    });
  });
  await page.goto("/");
  await waitForMapLoaded(page);
  await expect.poll(() => page.evaluate(() => window.testControlsLoaded)).toBe(true);

  await expect(page.locator("action-sheet")).toBeHidden();
  await expect(page.locator("#lieuRech")).toBeEnabled();
  await page.locator("#lieuRech").click();
  await expect(page.locator("#searchresultsWindow")).not.toHaveClass(/d-none/);
});

test("opens the layer manager", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await dismissStartupOverlay(page);

  await openLayerManager(page);
  await expect(page.locator("#layerManagerBtn")).toHaveClass(/active/);
});
