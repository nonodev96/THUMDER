import { type ComponentFixture, TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { LoginBoardComponent } from "./login-board.component";

describe("LoginBoardComponent", () => {
  let fixture: ComponentFixture<LoginBoardComponent>;
  const host = () => fixture.nativeElement as HTMLElement;
  const count = (selector: string) => host().querySelectorAll(selector).length;
  const set = (inputs: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
  };

  beforeEach(() => {
    fixture = TestBed.createComponent(LoginBoardComponent);
    fixture.detectChanges();
  });

  it("starts turned off", () => {
    expect(count(".cell")).toBe(16);
    expect(count(".lit")).toBe(0);
    expect(count(".active")).toBe(0);
    expect(count(".pulse")).toBe(0);
  });

  it("lights a cell of its half with each character, up to the eight of the half", () => {
    set({ email: 3 });
    expect(count(".cell.email.lit")).toBe(3);
    expect(count(".cell.password.lit")).toBe(0);
    set({ email: 40, password: 6 });
    expect(count(".cell.email.lit")).toBe(8);
    expect(count(".cell.password.lit")).toBe(6);
  });

  it("sends a pulse when writing, not when deleting, and removes it when it arrives", () => {
    set({ password: 1 });
    expect(count("g.password .pulse")).toBe(1);
    expect(count("g.email .pulse")).toBe(0);
    host().querySelector(".pulse")?.dispatchEvent(new Event("animationend"));
    fixture.detectChanges();
    expect(count(".pulse")).toBe(0);
    set({ password: 0 });
    expect(count(".pulse")).toBe(0);
  });

  it("shows the answer in the whole board", () => {
    for (const phase of ["checking", "error", "success"]) {
      set({ phase });
      expect(host().classList).toContain(phase);
    }
  });

  it("is decoration: a screen reader does not read it", () => {
    expect(host().getAttribute("aria-hidden")).toBe("true");
  });
});
