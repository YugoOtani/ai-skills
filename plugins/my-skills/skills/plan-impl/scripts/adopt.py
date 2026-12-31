"""手順をリポジトリに当てる・外す。本人の書き足しを残すため、ファイルごとに3方向で合わせる"""
import subprocess, tempfile
from pathlib import Path

import plan as plan_impl
from scenes import show

EXECUTABLE = "100755"


class Conflict(Exception):
    pass


def merge(ours, base, theirs, path):
    if ours == base:
        return theirs
    if ours == theirs:
        return ours
    if None in (ours, base, theirs):
        raise Conflict(path)
    with tempfile.TemporaryDirectory() as folder:
        names = [Path(folder) / name for name in ("ours", "base", "theirs")]
        for name, content in zip(names, (ours, base, theirs)):
            name.write_bytes(content)
        done = subprocess.run(["git", "merge-file", "-p", *map(str, names)], capture_output=True)
    if done.returncode:
        raise Conflict(path)
    return done.stdout


def is_executable(work, commit, path):
    return plan_impl.git_text(work, "ls-tree", commit, "--", path).startswith(EXECUTABLE)


def write(target, content, executable):
    if content is None:
        target.unlink(missing_ok=True)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    if executable:
        target.chmod(target.stat().st_mode | 0o111)


def move(repo, work, step, back=False):
    """全部のファイルが合わせられると決まってから書く"""
    before, after = f"{step['コミット']}^", step["コミット"]
    if back:
        before, after = after, before
    results = []
    for path in [file["ファイル"] for file in step["ファイル"]]:
        target = (repo / path).resolve()
        if not target.is_relative_to(repo):
            raise Conflict(path)
        ours = target.read_bytes() if target.is_file() else None
        merged = merge(ours, show(work, before, path), show(work, after, path), path)
        results.append((target, merged, merged is not None and is_executable(work, after, path)))
    for target, content, executable in results:
        write(target, content, executable)
