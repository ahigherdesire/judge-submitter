import type * as vscode from "vscode";
import type { JudgeId } from "./problem";

/** What we keep per judge. Lives only in VS Code SecretStorage (OS keychain). */
export interface Session {
  /** Account name, for display. */
  user?: string;
  /** Cookies for the judge's own host (Codebreaker, AtCoder). */
  cookies?: Record<string, string>;
  /** API token (CSES). */
  token?: string;
}

const key = (judge: JudgeId) => `judgeSubmitter.session.${judge}`;

export class SessionStore {
  constructor(private readonly secrets: vscode.SecretStorage) {}

  async get(judge: JudgeId): Promise<Session | null> {
    const raw = await this.secrets.get(key(judge));
    if (!raw) return null;
    try { return JSON.parse(raw) as Session; } catch { return null; }
  }

  async set(judge: JudgeId, session: Session): Promise<void> {
    await this.secrets.store(key(judge), JSON.stringify(session));
  }

  async delete(judge: JudgeId): Promise<void> {
    await this.secrets.delete(key(judge));
  }
}
