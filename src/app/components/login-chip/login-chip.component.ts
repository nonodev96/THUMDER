import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";

/** Where signing in is: writing, waiting for the answer, and what the answer was */
export type LoginPhase = "idle" | "checking" | "error" | "success";
export type LoginField = "email" | "password" | null;

/** The characters of an email that take the eyes from the left end of the field to the right one */
const LOOK_CHARACTERS = 32;

const MOUTHS = {
  calm: "M164 148Q180 156 196 148",
  open: "M160 144Q180 166 200 144Z",
  checking: "M172 150a8 8 0 1 0 16 0a8 8 0 1 0-16 0",
  error: "M160 158Q180 138 200 158",
  success: "M156 142Q180 176 204 142Z",
};

/**
 * The icon of THUMDER as a character, over the form of sign-in: it follows the email with its eyes, covers them while the
 * password is written (it peeks when the password is shown), and reacts to the answer. It is only decoration: what
 * happens is also said in the button and in the notices. Without movement when the system asks for less motion.
 */
@Component({
  selector: "thumder-login-chip",
  templateUrl: "./login-chip.component.html",
  styleUrls: ["./login-chip.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { "[class]": "phase()", "aria-hidden": "true" },
})
export class LoginChipComponent {
  public readonly phase = input<LoginPhase>("idle");
  /** The field with the focus */
  public readonly field = input<LoginField>(null);
  public readonly email = input("");
  /** The password can be read */
  public readonly passwordShown = input(false);

  /** The tracks of the board, behind the chip */
  public readonly tracks = [
    "M118 84H70V40H-140",
    "M118 110H50V96H-140",
    "M118 136H84V160H-140",
    "M242 84H290V40H500",
    "M242 110H310V96H500",
    "M242 136H276V160H500",
  ];

  public readonly pupils = computed(() => {
    if (this.phase() === "checking") return "translate(0px, -8px)";
    if (this.phase() !== "idle" || this.field() === null) return "translate(0px, 0px)";
    if (this.field() === "password") return "translate(0px, 6px)";
    const x = Math.min(this.email().length / LOOK_CHARACTERS, 1) * 20 - 10;
    return `translate(${x}px, 9px)`;
  });

  /** The hands: down, over the eyes, or one of them lower to peek */
  public readonly hands = computed<"down" | "cover" | "peek">(() => {
    if (this.phase() !== "idle" || this.field() !== "password") return "down";
    return this.passwordShown() ? "peek" : "cover";
  });

  private readonly mouthName = computed<keyof typeof MOUTHS>(() => {
    const phase = this.phase();
    if (phase !== "idle") return phase;
    return this.field() === "email" && this.email().includes("@") ? "open" : "calm";
  });
  public readonly mouth = computed(() => MOUTHS[this.mouthName()]);
  public readonly mouthFilled = computed(() => this.mouthName() === "open" || this.mouthName() === "success");
}
