import { type ComponentFixture, TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { LoginChipComponent } from "./login-chip.component";

describe("LoginChipComponent", () => {
  let fixture: ComponentFixture<LoginChipComponent>;
  const chip = () => fixture.componentInstance;
  const set = (inputs: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
  };

  beforeEach(() => {
    fixture = TestBed.createComponent(LoginChipComponent);
    fixture.detectChanges();
  });

  it("follows the email from the left end of the field to the right one, and no further", () => {
    set({ field: "email", email: "" });
    expect(chip().pupils()).toBe("translate(-10px, 9px)");
    set({ email: "a".repeat(16) });
    expect(chip().pupils()).toBe("translate(0px, 9px)");
    set({ email: "a".repeat(200) });
    expect(chip().pupils()).toBe("translate(10px, 9px)");
  });

  it("opens the mouth with the @ of the email", () => {
    set({ field: "email", email: "ada" });
    expect(chip().mouthFilled()).toBe(false);
    set({ email: "ada@" });
    expect(chip().mouthFilled()).toBe(true);
  });

  it("covers its eyes with the password, peeks when it is shown and lowers the hands when leaving it", () => {
    expect(chip().hands()).toBe("down");
    set({ field: "password" });
    expect(chip().hands()).toBe("cover");
    set({ passwordShown: true });
    expect(chip().hands()).toBe("peek");
    set({ field: null });
    expect(chip().hands()).toBe("down");
  });

  it("lowers the hands to give the answer, also with the focus in the password", () => {
    for (const phase of ["checking", "error", "success"]) {
      set({ field: "password", phase });
      expect(chip().hands()).toBe("down");
      expect((fixture.nativeElement as HTMLElement).classList).toContain(phase);
    }
  });

  it("is decoration: a screen reader does not read it", () => {
    expect((fixture.nativeElement as HTMLElement).getAttribute("aria-hidden")).toBe("true");
  });
});
