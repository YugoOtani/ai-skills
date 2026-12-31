"""裏で動かすAI。ファイルを変えるのは、作業場所の写しの中だけ"""
import json, subprocess
from pathlib import Path

REMAKE_TOOLS = "Read,Grep,Glob,Edit,Write"
REMAKE_LIMIT = 60 * 60


class AiError(Exception):
    pass


def run(prompt, folder, options, limit):
    command = ["claude", "-p", "--output-format", "json", *options]
    try:
        done = subprocess.run(command, input=prompt, cwd=folder, capture_output=True, text=True, timeout=limit)
    except FileNotFoundError:
        raise AiError("claude コマンドがない")
    except subprocess.TimeoutExpired:
        raise AiError(f"{limit // 60}分たっても終わらなかった")
    try:
        result = json.loads(done.stdout)
    except json.JSONDecodeError:
        raise AiError((done.stderr or done.stdout).strip()[-500:] or "claude から返事がなかった")
    if done.returncode or result.get("is_error"):
        raise AiError(str(result.get("result") or done.stderr).strip()[-500:])
    return result["result"], result.get("session_id")


def remake(prompt, folder, readable, test, session=None):
    allowed = [*REMAKE_TOOLS.split(","), "Bash(git:*)", *([f"Bash({test})"] if test else [])]
    options = ["--permission-mode", "acceptEdits", "--add-dir", str(Path(readable)), "--allowedTools", ",".join(allowed)]
    return run(prompt, folder, options + (["--resume", session] if session else []), REMAKE_LIMIT)[1]
