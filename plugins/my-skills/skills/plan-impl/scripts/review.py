#!/usr/bin/env python3
"""計画の採否を、リポジトリと review.json に反映する。できない操作は、理由を出して終了コード1で終わる
  review.py view     計画フォルダ            画面に出すデータをJSONで出す
  review.py list     計画フォルダ            手順ごとの印と採否、図の問題だけをJSONで出す
  review.py adopt    計画フォルダ 印 …       採用してリポジトリに当てる
  review.py withdraw 計画フォルダ 印         採用を取り消す
  review.py replace  計画フォルダ 下書き [--reflected Q3 Q5]
                                             作り直した計画に差し替える。答えの控えは、仕様の変更を反映し終えた番号だけ新しくする
印は、list が出す手順ごとの「印」"""
import argparse, fcntl, json, os, shutil, sys
from contextlib import contextmanager
from pathlib import Path

import plan as plan_impl
from adopt import Conflict, move
from based_on import unknown_numbers
from plan_data import load_steps, load_view, read_json
from scenes import SCENES

RECORD = "review.json"
DECISIONS, KIND, ADOPTED = "判断", "種類", "採用"
PLAN_FILES = ("plan.json", "plan.md", plan_impl.WHYS, plan_impl.EXAMPLES, SCENES)
APPLIED_FIRST = "先に当てる"
LISTED = ("番号", "印", "変更内容", APPLIED_FIRST)
DIAGRAM_PROBLEMS = "図の問題"


class Refused(Exception):
    """今はできない操作"""


# ---- 読み込み ----
def read_head(plan):
    head = read_json(plan / "plan.json")
    if head is None:
        raise Refused(f"{plan / 'plan.json'} がない")
    if not Path(head.get("作業場所", "")).is_dir() or not head.get("作業場所"):
        raise Refused(f"作業場所 {head.get('作業場所', '')} がない。plan-impl で計画を作り直す")
    return head


def repo_of(plan):
    return Path(plan_impl.git_text(plan, "rev-parse", "--show-toplevel").strip())


def steps_by_key(plan):
    return {step["印"]: step for step in load_steps(plan)}


def adopted_keys(plan):
    decisions = read_json(plan / RECORD, {}).get(DECISIONS, {})
    return [key for key, decision in decisions.items() if decision.get(KIND) == ADOPTED]


def save_adopted(plan, key, adopted):
    """採否のほかの記録は、そのまま残す"""
    record = read_json(plan / RECORD, {})
    decisions = record.setdefault(DECISIONS, {})
    decisions.pop(key, None)
    if adopted:
        decisions[key] = {KIND: ADOPTED, "文": ""}
    plan_impl.save(plan / RECORD, record)


@contextmanager
def only_one(plan):
    """2つの操作が同時に書くと、採否の記録とリポジトリが食い違う"""
    folder = os.open(plan, os.O_RDONLY)
    try:
        fcntl.flock(folder, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    except BlockingIOError:
        raise Refused("この計画は、ほかで操作している途中")
    finally:
        os.close(folder)


# ---- 手順どうしの関係 ----
def find_step(steps, key):
    if key not in steps:
        raise Refused(f"印 {key} の手順がない。計画が作り直されたなら、新しい印を使う")
    return steps[key]


def names_of(steps):
    return "、".join(f"「{step['変更内容']}」" for step in steps)


def apply_step(plan, work, step, back=False):
    try:
        move(repo_of(plan), work, step, back)
    except Conflict as conflict:
        raise Refused(f"「{step['変更内容']}」: {conflict} の同じ箇所が、リポジトリ側で変わっている。この手順では何も書き換えていない")


# ---- 操作 ----
def view_of(plan):
    head = read_head(plan)
    spec = Path(head["仕様"]) if head.get("仕様") else None
    shown = load_view(plan, Path(head["作業場所"]), spec)
    current = {step["印"] for step in shown["手順"]}
    return {**shown, "リポジトリ": str(repo_of(plan)), ADOPTED: [key for key in adopted_keys(plan) if key in current]}


def view(args):
    print(json.dumps(view_of(args.plan), ensure_ascii=False))


def show_list(args):
    """採用に要るものだけ。番号が view とずれないように、view のデータから選ぶ"""
    shown = view_of(args.plan)
    steps = [{**{name: step[name] for name in LISTED}, "採用済み": step["印"] in shown[ADOPTED]} for step in shown["手順"]]
    print(json.dumps({"手順": steps, DIAGRAM_PROBLEMS: shown[DIAGRAM_PROBLEMS]}, ensure_ascii=False))


def check_needs(chosen, steps, adopted):
    ready = {steps[key]["変更内容"] for key in adopted if key in steps} | {step["変更内容"] for step in chosen}
    missing = [step for step in steps.values() if step["変更内容"] not in ready and any(step["変更内容"] in x[APPLIED_FIRST] for x in chosen)]
    if missing:
        raise Refused(f"先に{names_of(missing)}を採用する")


def adopt(args):
    work = Path(read_head(args.plan)["作業場所"])
    steps, adopted = steps_by_key(args.plan), adopted_keys(args.plan)
    wanted = {find_step(steps, key)["印"] for key in args.keys} - set(adopted)
    chosen = [step for key, step in steps.items() if key in wanted]
    check_needs(chosen, steps, adopted)
    for step in chosen:
        apply_step(args.plan, work, step)
        save_adopted(args.plan, step["印"], adopted=True)
        print(f"採用した: {step['変更内容']}", flush=True)


def withdraw(args):
    work = Path(read_head(args.plan)["作業場所"])
    steps, adopted = steps_by_key(args.plan), adopted_keys(args.plan)
    step = find_step(steps, args.key)
    if args.key not in adopted:
        raise Refused(f"「{step['変更内容']}」は採用されていない")
    using = [steps[key] for key in steps if key in adopted and step["変更内容"] in steps[key][APPLIED_FIRST]]
    if using:
        raise Refused(f"先に{names_of(using)}の採用を取り消す")
    apply_step(args.plan, work, step, back=True)
    save_adopted(args.plan, args.key, adopted=False)
    print(f"採用を取り消した: {step['変更内容']}")


def replace(args):
    """採用済みの手順は、もうリポジトリに当たっているので変えられない"""
    if args.draft.resolve() == args.plan.resolve():
        raise Refused("下書きは、計画とは別のフォルダに作る")
    head = read_head(args.draft)
    unknown = unknown_numbers(read_json(Path(head.get("仕様", "")), {"仕様": []}), args.reflected)
    if unknown:
        raise Refused(f"--reflected: 仕様に {'、'.join(unknown)} がない")
    old, new = steps_by_key(args.plan), steps_by_key(args.draft)
    lost = [key for key in adopted_keys(args.plan) if key not in new]
    if lost:
        names = "、".join(f"「{old[key]['変更内容']}」" if key in old else key for key in lost)
        raise Refused(f"採用済みの手順が変わっている: {names}。元のまま残し、直すなら新しい手順を後ろに足す")
    copy_plan(args.draft, args.plan)
    plan_impl.record_plan(args.plan, args.reflected)
    print(f"{args.plan} を差し替えた(変わった手順 {len(new.keys() - old.keys())}件)")


def copy_plan(draft, plan):
    """plan.json を最後に置き換える。画面は plan.json を見て読み直すため"""
    for name in reversed(PLAN_FILES):
        if not (draft / name).is_file():
            (plan / name).unlink(missing_ok=True)
            continue
        waiting = plan / f"{name}.tmp"
        shutil.copyfile(draft / name, waiting)
        os.replace(waiting, plan / name)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, run in (("view", view), ("list", show_list), ("adopt", adopt), ("withdraw", withdraw), ("replace", replace)):
        one = commands.add_parser(name)
        one.add_argument("plan", type=Path)
        one.set_defaults(run=run)
    commands.choices["adopt"].add_argument("keys", nargs="+", metavar="印")
    commands.choices["withdraw"].add_argument("key", metavar="印")
    commands.choices["replace"].add_argument("draft", type=Path)
    commands.choices["replace"].add_argument("--reflected", nargs="*", default=[], metavar="番号", help="仕様の変更を計画に反映し終えた番号か、全部")
    args = parser.parse_args()
    try:
        if not args.plan.is_dir():
            raise Refused(f"{args.plan} がない")
        if args.command in ("view", "list"):
            args.run(args)
            return
        with only_one(args.plan):
            args.run(args)
    except Refused as refused:
        sys.exit(str(refused))


if __name__ == "__main__":
    main()
