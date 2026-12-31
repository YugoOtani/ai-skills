import { ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { PlanView } from "./plan";

export interface ServerOptions {
  python: string;
  script: string;
  planImpl: string;
}

/** 採否と記録を受け持つ python/review.py とのやり取り */
export class ReviewServer {
  private constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly address: string,
    private readonly token: string,
  ) {}

  static async start(planFolder: string, options: ServerOptions): Promise<ReviewServer> {
    const env = { ...process.env, PLAN_IMPL: options.planImpl, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" };
    const child = spawn(options.python, [options.script, planFolder], { env });
    const firstLine = await readFirstLine(child);
    const { つなぎ先, 合言葉 } = JSON.parse(firstLine);
    return new ReviewServer(child, つなぎ先, 合言葉);
  }

  view(): Promise<PlanView> {
    return this.request("/view") as Promise<PlanView>;
  }

  async reload(): Promise<PlanView> {
    await this.request("/act", { 操作: "読み直す" });
    return this.view();
  }

  /** 標準入力を閉じると、サーバーは自分で止まる */
  async stop(): Promise<void> {
    if (this.child.exitCode !== null) return;
    const closed = once(this.child, "close");
    this.child.stdin.end();
    await closed;
  }

  private async request(path: string, body?: object): Promise<unknown> {
    const headers = { "X-Token": this.token };
    const response = await fetch(this.address + path, body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers });
    if (!response.ok) throw new Error((await response.text()) || `review.py が ${response.status} を返しました`);
    return response.json();
  }
}

/** 1行も出さずに終わったら、標準エラーの内容を理由として投げる */
async function readFirstLine(child: ChildProcessWithoutNullStreams): Promise<string> {
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  const line = once(createInterface({ input: child.stdout }), "line").then(([text]) => text as string);
  const failed = once(child, "close").then(() => {
    throw new Error(errors.trim() || "review.py を起動できませんでした");
  });
  failed.catch(() => undefined);
  return Promise.race([line, failed]);
}
