import { ChangeDetectionStrategy, Component, computed, effect, input, signal } from "@angular/core";

/** Where signing in is: writing, waiting for the answer, and what the answer was */
export type LoginPhase = "idle" | "checking" | "error" | "success";

type Side = "email" | "password";
/** A key on its way to the processor, by one of the tracks of its side */
type Pulse = { id: number; side: Side; path: string };

/** The tracks from the left edge to the processor; the ones of the right are the same in a mirror */
const TRACKS = ["M0 40H70L100 70H136", "M0 84H60L70 90H136", "M0 120H60L76 110H136", "M0 168H80L110 130H136"];
/** The cells of the core: 4 rows of 4, the two columns of the left for the email and the ones of the right for the password */
const CELLS = Array.from({ length: 16 }, (_, index) => {
  const row = index >> 2;
  const column = index % 4;
  return {
    x: 146 + column * 18,
    y: 68 + row * 18,
    side: (column < 2 ? "email" : "password") as Side,
    /** How many characters of its field light it */
    from: row * 2 + (column % 2) + 1,
    delay: `${((index * 137) % 7) / 10}s`,
  };
});

/**
 * A board with its processor, over the form of sign-in: every key sends a pulse by a track to the processor, whose cells
 * light up (the email from the left, the password from the right), and the whole board shows the answer. It is only
 * decoration: what happens is also said in the button and in the notices. Without movement when the system asks for less
 * motion.
 */
@Component({
  selector: "thumder-login-board",
  templateUrl: "./login-board.component.html",
  styleUrls: ["./login-board.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { "[class]": "phase()", "aria-hidden": "true" },
})
export class LoginBoardComponent {
  public readonly phase = input<LoginPhase>("idle");
  /** How many characters each field has */
  public readonly email = input(0);
  public readonly password = input(0);

  public readonly tracks = TRACKS;
  public readonly sides: Side[] = ["email", "password"];
  public readonly pads = [
    [30, 40],
    [28, 84],
    [40, 120],
    [30, 168],
  ];

  public readonly cells = computed(() => CELLS.map((cell) => ({ ...cell, lit: this.length(cell.side) >= cell.from })));

  public readonly pulses = signal<Pulse[]>([]);
  private readonly reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  private nextPulse = 0;

  constructor() {
    for (const side of this.sides) {
      let before = 0;
      effect(() => {
        const length = this.length(side);
        // Only what is written: deleting turns cells off, without a pulse
        if (length > before) this.pulse(side);
        before = length;
      });
    }
  }

  public length(side: Side): number {
    return side === "email" ? this.email() : this.password();
  }

  /** The pulse arrived */
  public arrived(id: number): void {
    this.pulses.update((pulses) => pulses.filter((pulse) => pulse.id !== id));
  }

  private pulse(side: Side): void {
    if (this.reducedMotion?.matches) return;
    const id = this.nextPulse++;
    this.pulses.update((pulses) => [...pulses, { id, side, path: TRACKS[id % TRACKS.length] }]);
  }
}
