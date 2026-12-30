import { DOCUMENT } from "@angular/common";
import { Component, computed, DestroyRef, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  FormsModule,
  ReactiveFormsModule,
  UntypedFormBuilder,
  UntypedFormControl,
  type UntypedFormGroup,
  Validators,
} from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { AppComponent } from "@app/app.component";
import { AuthService } from "@core/auth/auth.service";
import type { SignInResult } from "@core/auth/sign-in";
import { logger } from "@core/logger/logger";
import { TranslatePipe } from "@ngx-translate/core";
import { DropdownDirective } from "../../../__shared/directives/bootstrap/dropdown.directive";
import { LoginChipComponent, type LoginField, type LoginPhase } from "../../../components/login-chip/login-chip.component";

/** How long the chip is glad before going in, and sad after an error (writing ends it before) */
const SUCCESS_MS = 900;
const ERROR_MS = 2_200;

@Component({
  selector: "app-login",
  templateUrl: "./login.view.html",
  imports: [FormsModule, ReactiveFormsModule, RouterLink, DropdownDirective, LoginChipComponent, TranslatePipe],
})
export class LoginView {
  private destroyRef = inject(DestroyRef);
  private _document = inject<Document>(DOCUMENT);
  authService = inject(AuthService);
  router = inject(Router);
  app = inject(AppComponent);
  formBuilder = inject(UntypedFormBuilder);

  public loginForm: UntypedFormGroup;

  // What the chip shows
  public readonly phase = signal<LoginPhase>("idle");
  public readonly field = signal<LoginField>(null);
  public readonly email = signal("");
  public readonly passwordShown = signal(false);
  public readonly busy = computed(() => this.phase() === "checking" || this.phase() === "success");
  private errorTimer: ReturnType<typeof setTimeout> | undefined;

  public error_messages = {
    email: [
      { type: "required", message: "Email is required." },
      { type: "email", message: "Please enter a valid email address." },
    ],
    password: [
      { type: "required", message: "Password is required." },
      { type: "minlength", message: "Password min length." },
      { type: "maxlength", message: "Password max length." },
    ],
  };

  constructor() {
    this.loginForm = this.formBuilder.group(
      {
        email: new UntypedFormControl("", Validators.compose([Validators.required, Validators.email])),
        password: new UntypedFormControl("", Validators.compose([Validators.required, Validators.minLength(6), Validators.maxLength(30)])),
      },
      {},
    );

    this.authService
      .getIsLoggingObservable()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((isLogging) => {
        if (isLogging) void this.enter();
      });
    this.destroyRef.onDestroy(() => clearTimeout(this.errorTimer));
  }

  public focusField(field: LoginField): void {
    this.field.set(field);
    this.forgetError();
  }

  public write(email: string): void {
    this.email.set(email);
    this.forgetError();
  }

  public async SignIn(email: string, password: string): Promise<void> {
    await this.attempt(async () => ((await this.authService.SignIn(email, password)) ? "signed-in" : "failed"));
  }

  public async GoogleAuth(): Promise<void> {
    await this.attempt(() => this.authService.GoogleAuth());
  }

  public async GithubAuth(): Promise<void> {
    await this.attempt(() => this.authService.GithubAuth());
  }

  public async AppleAuth(): Promise<void> {
    await this.attempt(() => this.authService.AppleAuth());
  }

  /** Signs in, and the chip shows how it goes */
  private async attempt(signIn: () => Promise<SignInResult>): Promise<void> {
    this.forgetError();
    this.phase.set("checking");
    let result: SignInResult = "failed";
    try {
      result = await signIn();
    } catch (e) {
      logger.error(e);
    }
    if (result === "signed-in") {
      await this.enter();
    } else if (result === "cancelled") {
      this.phase.set("idle");
    } else if (this.phase() !== "success") {
      // Already in when only saving the person failed: the notice says it
      this.phase.set("error");
      this.errorTimer = setTimeout(() => this.forgetError(), ERROR_MS);
    }
  }

  private forgetError(): void {
    clearTimeout(this.errorTimer);
    if (this.phase() === "error") this.phase.set("idle");
  }

  /**
   * To the home page, after the chip is glad for a moment. Only when signing in here: a session that Firebase had kept
   * goes in at once
   */
  private async enter(): Promise<void> {
    if (this.phase() === "success") return;
    if (this.phase() === "checking") {
      this.phase.set("success");
      await new Promise((resolve) => setTimeout(resolve, SUCCESS_MS));
    }
    await this.router.navigateByUrl("/");
  }
}
