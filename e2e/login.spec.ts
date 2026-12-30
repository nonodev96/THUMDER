import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, go, test } from "./fixtures";

// The board of the sign-in: it follows the form (components/login-board)

/**
 * Opens the sign-in. The tests run without Firebase, where there are no accounts and the guard goes to the home page: the
 * service is told that there are
 */
async function goToLogin(page: Page): Promise<void> {
  await go(page, "/");
  await page.evaluate(() => {
    // biome-ignore lint/suspicious/noExplicitAny: the debugging API of Angular has no types here
    const aside = (window as any).ng.getComponent(document.querySelector("thumder-aside-left"));
    aside.authService.afAuth = {};
    aside.authService.router.navigateByUrl("/account/login");
  });
  await page.locator("thumder-login-board").waitFor();
}

/** The answer of the sign-in, without Firebase: it waits for `release` */
const answer = (page: Page, signedIn: boolean) =>
  page.evaluate((signedIn) => {
    // biome-ignore lint/suspicious/noExplicitAny: the debugging API of Angular has no types here
    const w = window as any;
    w.ng.getComponent(document.querySelector("app-login")).authService.SignIn = () =>
      new Promise((resolve) => {
        w.release = () => resolve(signedIn);
      });
  }, signedIn);
const release = (page: Page) => page.evaluate(() => (window as unknown as { release: () => void }).release());

for (const tag of ["", " @movil"]) {
  test(`la placa del inicio de sesión sigue el formulario${tag}`, async ({ page }) => {
    await goToLogin(page);
    const board = page.locator("thumder-login-board");
    await expect(board).toHaveClass(/idle/);
    await expect(board.locator(".lit")).toHaveCount(0);

    // Each key lights a cell, and its pulse goes away when it arrives
    await page.locator("#userEmail").pressSequentially("ada@dlx.dev");
    await expect(board.locator(".cell.email.lit")).toHaveCount(8);
    await page.locator("#userPassword").pressSequentially("clave1");
    await expect(board.locator(".cell.password.lit")).toHaveCount(6);
    await expect(board.locator(".pulse")).toHaveCount(0);

    // Showing the password does not take the focus from it
    await page.locator("#togglePassword").click();
    await expect(page.locator("#userPassword")).toHaveAttribute("type", "text");
    await expect(page.locator("#userPassword")).toBeFocused();
    await page.locator("#togglePassword").click();
    await expect(page.locator("#userPassword")).toHaveAttribute("type", "password");

    // A wrong password: the board says no, and writing again forgets it
    await answer(page, false);
    await page.locator("#buttonSignInID").click();
    await expect(board).toHaveClass(/checking/);
    await expect(page.locator("#buttonSignInID")).toBeDisabled();
    await release(page);
    await expect(board).toHaveClass(/error/);
    await page.locator("#userPassword").fill("clave12");
    await expect(board).toHaveClass(/idle/);

    // The right one: the board lights up and THUMDER goes to the home page
    await answer(page, true);
    await page.locator("#buttonSignInID").click();
    await expect(board).toHaveClass(/checking/);
    await release(page);
    await expect(board).toHaveClass(/success/);
    await expect(page).not.toHaveURL(/account/);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`axe sin infracciones (tema ${theme === "light" ? "claro" : "oscuro"}): el inicio de sesión`, async ({ page }) => {
    await page.addInitScript((theme) => localStorage.setItem("theme", theme), theme);
    await goToLogin(page);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(results.violations.map((violation) => `${violation.id} (${violation.impact}): ${violation.nodes.length}`)).toEqual([]);
  });
}
