/** スキルのスクリプトを動かす。VS Codeには触らない */
import { execFile } from "node:child_process";
import * as path from "node:path";

export const ONBOARDING_SCRIPT = "onboarding/scripts/build.py";
export const SPEC_SCRIPT = "spec-qa/scripts/build_spec.py";
export const TASKS_SCRIPT = "taskify/scripts/build_tasks.py";
export const PLAN_SCRIPT = "plan-impl/scripts/plan.py";
export const REVIEW_SCRIPT = "plan-impl/scripts/review.py";

const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export interface Tools {
  python: string;
  /** スキルのフォルダ */
  skills: string;
}

export class SkillScripts {
  constructor(private readonly root: string, private readonly tools: Tools) {}

  /** 検査は、問題があると終了コード1で終わる。標準出力があれば、それを結果とする */
  run(script: string, args: string[]): Promise<string> {
    // スキルのスクリプトを、リポジトリの一番上で、日本語を読み書きでき、キャッシュファイルを残さない設定で動かす
    const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" };
    const command = [path.join(this.tools.skills, script), ...args];

    // 標準出力があれば、スクリプトが失敗で終わっても検査の結果として受け取る。標準出力のない失敗は、エラーの最後の行を理由にする
    return new Promise((resolve, reject) => {
      execFile(this.tools.python, command, { env, cwd: this.root, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
        if (!error || stdout.trim()) resolve(stdout);
        else reject(new Error(lastLine(stderr) || error.message));
      });
    });
  }
}

const lastLine = (text: string): string => text.trim().split("\n").at(-1) ?? "";
