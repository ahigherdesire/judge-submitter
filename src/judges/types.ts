import type { JudgeId, Problem } from "../problem";
import type { Verdict } from "../parse";
import type { SessionStore } from "../store";

export interface Submitted {
  kind: "submitted";
  /** Opaque id the judge's poll() understands. */
  id: string;
  url: string;
}

/** We can't submit from VS Code; the code was copied and the page opened instead. */
export interface HandedToBrowser {
  kind: "browser";
  reason: string;
  url: string;
}

export type SubmitOutcome = Submitted | HandedToBrowser;

export interface JudgeContext {
  store: SessionStore;
  log(msg: string): void;
  isCancelled(): boolean;
}

export interface Judge {
  id: JudgeId;
  label: string;
  /** False for judges we can only hand over to the browser (MarisaOJ). */
  canSubmit: boolean;
  /** Interactive login; returns the account name. Throws if cancelled. */
  login(ctx: JudgeContext): Promise<string>;
  logout(ctx: JudgeContext): Promise<void>;
  submit(problem: Problem, code: string, fileName: string, ctx: JudgeContext): Promise<SubmitOutcome>;
  /** One status check. Judges with long-polling may block for a while. */
  poll(problem: Problem, submission: Submitted, ctx: JudgeContext): Promise<Verdict>;
}

/** Thrown when there is no saved session or the judge says it has expired. */
export class NotLoggedInError extends Error {
  constructor(readonly judge: JudgeId, message: string) {
    super(message);
  }
}

/** A failure we want to show to the user as-is. */
export class JudgeError extends Error {}
