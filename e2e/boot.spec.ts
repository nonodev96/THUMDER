import { expect, test } from "@playwright/test";

// When THUMDER does not start (src/assets/boot.js). Without the fixtures: these pages have errors on purpose.

test("si falta un fichero de la aplicación, la página se vuelve a pedir una vez y arranca", async ({ page }) => {
  let failed = 0;
  await page.route(/\/main[^/]*\.js/, (route) => (failed++ === 0 ? route.fulfill({ status: 404, body: "" }) : route.continue()));
  await page.goto("/auth/calculator");
  await expect(page.locator(".app-header")).toBeVisible();
  expect(failed).toBe(2);
});

test("si sigue faltando, no se recarga sin fin: lo dice y deja volver a intentarlo", async ({ page }) => {
  let missing = true;
  let asked = 0;
  await page.route(/\/main[^/]*\.js/, (route) => {
    asked++;
    return missing ? route.fulfill({ status: 404, body: "" }) : route.continue();
  });
  await page.goto("/auth/calculator");
  const error = page.locator(".boot-error");
  await expect(error).toBeVisible();
  expect(asked).toBe(2);
  missing = false;
  await error.getByRole("button").click();
  await expect(page.locator(".app-header")).toBeVisible();
});

test("arranca aunque otra web del mismo dominio haya guardado un idioma que no es de THUMDER", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("lang", "es"));
  await page.goto("/auth/calculator");
  await expect(page.locator(".app-header")).toBeVisible();
});

test("una vista que ya no está en el servidor (hubo una publicación nueva) se abre cargando la página otra vez", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".app-header")).toBeVisible();
  let missing = true;
  await page.route(/\/(chunk-|auth\.routes)[^/]*\.js/, (route) => {
    const abort = missing;
    missing = false;
    return abort ? route.fulfill({ status: 404, body: "" }) : route.continue();
  });
  await page.locator(".app-sidebar a", { hasText: "Calculadora" }).first().click();
  await expect(page).toHaveURL(/\/auth\/calculator$/);
  await expect(page.locator("view-calculator, #Calculator-card, .app-content-header h1").first()).toBeVisible();
  expect(missing).toBe(false);
});
