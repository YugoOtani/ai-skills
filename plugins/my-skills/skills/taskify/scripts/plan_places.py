"""計画(plan.json)の差分を写しに順に当て、もとのコードのどの行に触るかを調べる。リポジトリは変えない"""
import difflib, re, subprocess, tempfile
from pathlib import Path

OLD_FILE = re.compile(r"^--- a/(.+?)\t?$", re.M)
NOT_APPLIED = "差分を{name}のコードに当てられないので、計画と比べていない。計画とタスクで、もとにしたコードが違う"


def copy_files(paths, code, work):
    for path in paths:
        target = work / path
        if target.resolve().is_relative_to(work):
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(code.content(path))


def apply_all(patches, work):
    for patch in patches:
        done = subprocess.run(["git", "apply", "--whitespace=nowarn", "-"], cwd=work, input=patch.encode(), capture_output=True)
        if done.returncode:
            return False
    return True


def lines_of(path):
    return path.read_text(encoding="utf-8", errors="replace").splitlines() if path.is_file() else []


def touched_lines(before, after):
    """変わる行。行を足すだけなら、足す場所のすぐ上の行"""
    for kind, start, end, _, _ in difflib.SequenceMatcher(None, before, after, autojunk=False).get_opcodes():
        if kind != "equal":
            yield (start + 1, end) if end > start else (max(start, 1), max(start, 1))


def places_in_plan(plan, code):
    """([(ファイル, 開始, 終了)], 調べられなかった理由)。新しく作るファイルは含めない"""
    patches = [step["差分"] for step in plan["手順"]]
    paths = sorted({path for patch in patches for path in OLD_FILE.findall(patch) if code.has(path)})
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder).resolve()
        copy_files(paths, code, work)
        if not apply_all(patches, work):
            return [], NOT_APPLIED.format(name=code.name)
        found = [(path, start, end) for path in paths for start, end in touched_lines(code.lines(path), lines_of(work / path))]
    return found, ""
