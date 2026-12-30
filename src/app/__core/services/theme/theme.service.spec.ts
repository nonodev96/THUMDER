import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ThumderBridge } from "../electron/electron.service";
import { cssColour, cssColourNumber } from "./palette";
import { ThemeService } from "./theme.service";

describe("ThemeService", () => {
  beforeEach(() => localStorage.removeItem("theme"));

  afterEach(() => {
    TestBed.resetTestingModule();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-bs-theme");
  });

  it("puts the theme on the page as soon as it is chosen: the variables, AdminLTE and the browser", () => {
    const theme = TestBed.inject(ThemeService);
    theme.set("dark");
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    expect(document.documentElement.dataset["bsTheme"]).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    theme.set("light");
    expect(document.documentElement.dataset["theme"]).toBe("light");
    expect(document.documentElement.dataset["bsTheme"]).toBe("light");
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("reads the colours of the canvases from the variables of the theme shown", () => {
    const theme = TestBed.inject(ThemeService);
    document.documentElement.style.setProperty("--thumder-canvas-bg-light", "#F8FAFC");
    document.documentElement.style.setProperty("--thumder-canvas-bg-dark", "#0f172a");
    theme.set("light");
    expect(theme.colour("canvas-bg", "#ffffff", "#000000")).toBe(0xf8fafc);
    theme.set("dark");
    expect(theme.colour("canvas-bg", "#ffffff", "#000000")).toBe(0x0f172a);
  });
});

describe("ThemeService in the desktop application", () => {
  let listeners: ((dark: boolean) => void)[];
  let sent: { theme?: string }[];

  beforeEach(() => {
    localStorage.removeItem("theme");
    listeners = [];
    sent = [];
    // What the preload script exposes: the desktop is dark (the main process reads it, also from the panels of Cinnamon)
    (globalThis as Record<string, unknown>)["thumder"] = {
      platform: "linux",
      titleBar: "overlay",
      systemDark: true,
      onSystemDark: (listener) => {
        listeners.push(listener);
        return () => undefined;
      },
      setPreferences: (preferences) => {
        sent.push(preferences);
      },
      onNavigate: () => () => undefined,
    } satisfies Partial<ThumderBridge>;
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)["thumder"];
    TestBed.resetTestingModule();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("style");
    document.documentElement.removeAttribute("data-bs-theme");
  });

  it("follows the desktop as the main process sees it, not prefers-color-scheme, and changes with it", () => {
    const theme = TestBed.inject(ThemeService);
    expect(theme.choice()).toBe("system");
    expect(theme.dark()).toBe(true);
    expect(document.documentElement.dataset["theme"]).toBe("dark");
    for (const listener of listeners) listener(false);
    expect(theme.dark()).toBe(false);
    expect(document.documentElement.dataset["theme"]).toBe("light");
  });

  it("tells the main process the theme chosen, so the window and its buttons follow it", () => {
    const theme = TestBed.inject(ThemeService);
    theme.set("light");
    expect(theme.dark()).toBe(false);
    expect(sent.at(-1)).toEqual({ theme: "light" });
    theme.set("system");
    expect(theme.dark()).toBe(true);
    expect(sent.at(-1)).toEqual({ theme: "system" });
  });
});

describe("palette", () => {
  afterEach(() => document.documentElement.removeAttribute("style"));

  it("gives the value of a variable of theme.scss, or the fallback when there is none or it is not a colour", () => {
    document.documentElement.style.setProperty("--thumder-stage-if", " #FACC15 ");
    expect(cssColour("stage-if")).toBe("#facc15");
    expect(cssColourNumber("stage-if")).toBe(0xfacc15);
    expect(cssColour("missing", "#123456")).toBe("#123456");
    document.documentElement.style.setProperty("--thumder-stage-id", "var(--thumder-stage-if)");
    expect(cssColour("stage-id", "#654321")).toBe("#facc15");
    document.documentElement.style.setProperty("--thumder-stage-ex", "1rem");
    expect(cssColour("stage-ex", "#654321")).toBe("#654321");
  });
});
