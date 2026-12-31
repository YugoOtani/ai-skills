"""一緒に使うものの置き場"""
import os, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLAN_IMPL = Path(os.environ.get("PLAN_IMPL") or "~/.claude/skills/plan-impl").expanduser().resolve()
if not (PLAN_IMPL / "scripts" / "scenes.py").is_file():
    sys.exit(f"新しい plan-impl スキルが {PLAN_IMPL} にありません。ai-skills の sync.sh を実行してください")
