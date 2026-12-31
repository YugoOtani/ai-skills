#!/usr/bin/env python3
"""一括実装を、最小差分の並びにする。リポジトリのコードは変えない。
  plan.py start  作業場所 --repo リポジトリ              今のコードを写した作業場所を作る
  plan.py build  計画フォルダ --work 作業場所 [--spec 仕様.json] [--test テストのコマンド] [--draft]
                                                       plan.json と plan.md を作る。--draft は、whyと図がそろう前に作るとき"""
import argparse, json, os, re, shutil, subprocess, sys
from pathlib import Path

from based_on import record_answers
from scenes import SCENES, STEPS, check_scenes

BASE, DONE = "plan-base", "plan-done"  # 作業場所の中だけで使う印とブランチ
PLANS_FOLDER = (".ai", "plans")  # 本人に見せる計画の置き場。ほかの場所は下書き
OWN_FOLDER = ".ai/"  # 資料の置き場。実装の差分には含めない
LONG_STATEMENT = 8  # 1文がこれより長ければ、文をまとめていないか確かめる
NOTE_KEYS = ("判断点", "仕様", "検証")
NEEDS = "前提: "  # 先に要る手順。1行に1つ、変更内容を書く
GUESS = "推測"
NUMBER = re.compile(r"^Q[1-9]\d*$")
PLACE = re.compile(r"^(.+?):(\d+)-(\d+)$")
HUNK = re.compile(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@")
# whyが要らない行。空行、括弧だけの行、コメントだけの行
SILENT = re.compile(r"^\s*(?:[\[\](){}<>;,\s]*|\}?\s*else\s*[{:]?|end;?|(?://|/\*|\*/|\*\s|--\s|<!--|\"\"\").*|#(?![\[!]|\s*(?:include|define|undef|if|else|endif|pragma)\b).*)$")


def git(folder, *args, stdin=None):
    done = subprocess.run(["git", "-C", str(folder), *args], input=stdin, capture_output=True)
    if done.returncode:
        sys.exit(f"git {' '.join(args)} に失敗: {done.stderr.decode(errors='replace').strip()}")
    return done.stdout


def git_text(folder, *args):
    return git(folder, *args).decode("utf-8", errors="replace")


def load(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default


def save(path, data):
    """書きかけを読まれないように、できてから置き換える"""
    draft = path.with_name(path.name + ".tmp")
    draft.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(draft, path)


# ---- start ----
def copy_uncommitted(repo, work):
    """コミットしていない変更も写す。元のリポジトリには何も書かない"""
    changes = git(repo, "diff", "--binary", "HEAD", "--", ".", f":(exclude){OWN_FOLDER}")
    if changes.strip():
        git(work, "apply", "--binary", "-", stdin=changes)
    untracked = git(repo, "ls-files", "-z", "--others", "--exclude-standard", "--", ".", f":(exclude){OWN_FOLDER}")
    for name in untracked.decode().split("\0")[:-1]:
        target = work / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(repo / name, target, follow_symlinks=False)


def start(args):
    repo, work = args.repo.resolve(), args.work.resolve()
    if work.exists():
        sys.exit(f"{work} がすでにある。別の場所を指定する")
    if work.is_relative_to(repo):
        sys.exit("作業場所は、リポジトリの外に作る")
    git(repo, "clone", "--quiet", "--no-hardlinks", str(repo), str(work))
    git(work, "remote", "remove", "origin")
    git(work, "config", "user.name", "plan-impl")
    git(work, "config", "user.email", "plan-impl@localhost")
    git(work, "config", "core.quotePath", "false")
    git(work, "config", "core.hooksPath", "/dev/null")
    copy_uncommitted(repo, work)
    git(work, "add", "--all")
    base = git_text(repo, "rev-parse", "HEAD").strip()
    git(work, "commit", "--quiet", "--allow-empty", "-m", base)
    git(work, "tag", BASE)
    git(work, "branch", STEPS)
    git(work, "switch", "--quiet", "--create", DONE)
    print(f"{work} を作成。{DONE} に実装し、{STEPS} に手順を1つずつコミットする")


# ---- build: コミットから手順を読む ----
def read_message(message):
    title, *rest = message.strip().splitlines()
    notes = dict(line.split(": ", 1) for line in rest if line.startswith(tuple(f"{key}: " for key in NOTE_KEYS)))
    needs = [line.removeprefix(NEEDS).strip() for line in rest if line.startswith(NEEDS)]
    return {"変更内容": title, **notes, "仕様": notes.get("仕様", "").split(), "前提": needs}


def read_rows(patch):
    """差分を、画面と検査で使う行の並びにする"""
    files, current, old, new = [], None, 0, 0
    for line in patch.split("\n"):
        hunk = HUNK.match(line)
        if line.startswith("diff --git "):
            current = None
        elif current is None and line.startswith(("--- ", "+++ ")):
            name = line[4:].split("\t")[0]
            if line.startswith("--- "):
                before = name.removeprefix("a/")
            else:
                current = {"ファイル": before if name == "/dev/null" else name.removeprefix("b/"), "行": []}
                files.append(current)
        elif hunk:
            old, new = int(hunk[1]), int(hunk[2])
            current["行"].append(["@", new - old, ""])
        elif current and line[:1] in (" ", "+", "-"):
            current["行"].append([line[0], old if line[0] == "-" else new, line[1:]])
            old += line[0] != "+"
            new += line[0] != "-"
    return files


def read_steps(work):
    commits = git_text(work, "rev-list", "--reverse", f"{BASE}..{STEPS}").split()
    steps = []
    for number, commit in enumerate(commits, 1):
        patch = git_text(work, "diff", "--no-color", "--no-ext-diff", "--no-renames", "--binary", f"{commit}^", commit)
        message = read_message(git_text(work, "log", "-1", "--format=%B", commit))
        steps.append({"番号": number, **message, "コミット": commit, "差分": patch, "ファイル": read_rows(patch)})
    titles = {step["コミット"]: step["変更内容"] for step in steps}
    for step in steps:
        touched = {titles[commit] for commit in touched_commits(work, step["コミット"]) if commit in titles}
        step["先に当てる"] = [title for title in titles.values() if title in touched]
        step["前提"] = [title for title in titles.values() if title in touched | set(step["前提"])] + [x for x in step["前提"] if x not in titles.values()]
    return steps


def touched_commits(work, commit):
    """変えた行と、そのすぐ隣の行を書いたコミット。これがないと差分を当てられない"""
    found = set()
    patch = git_text(work, "diff", "--no-color", "--no-ext-diff", "--no-renames", "-U1", f"{commit}^", commit)
    for file in read_rows(patch):
        existing = subprocess.run(["git", "-C", str(work), "blame", "-s", "-l", f"{commit}^", "--", file["ファイル"]], capture_output=True)
        writers = [line.split()[0].lstrip("^") for line in existing.stdout.decode("utf-8", errors="replace").splitlines()]
        old = old_numbers(file["行"])
        found |= {writers[n - 1] for n in old if 1 <= n <= len(writers)}
    return found


def old_numbers(rows):
    """差分の前からある行の、変更前の行番号"""
    shift, numbers = 0, []
    for kind, number, _ in rows:
        if kind == "@":
            shift = number
        elif kind == "-":
            numbers.append(number)
            shift -= 1
        elif kind == "+":
            shift += 1
        else:
            numbers.append(number - shift)
    return numbers


# ---- build: whyを文に結び付ける ----
def added_rows(step):
    return [(file["ファイル"], number, text) for file in step["ファイル"] for kind, number, text in file["行"] if kind == "+"]


def temporary_lines(steps, index):
    """後の手順で消える行。仮に置いただけなので、whyは要らない"""
    later = steps[index + 1:]
    return {(file["ファイル"], text) for step in later for file in step["ファイル"] for kind, _, text in file["行"] if kind == "-"}


def find_statement(rows, wanted, start_at):
    size = len(wanted)
    for i in range(start_at, len(rows) - size + 1):
        picked = rows[i:i + size]
        if [text.strip() for _, _, text in picked] == wanted and len({path for path, _, _ in picked}) == 1:
            return i
    return None


def attach_whys(step, whys, temporary, problems):
    """whyは、足した行の文面で結び付ける。上から順に探すので、同じ文が2回あっても区別できる"""
    rows, covered, cursor, statements = added_rows(step), set(), 0, []
    where = f"手順{step['番号']}「{step['変更内容']}」"
    for why in whys:
        wanted = [line.strip() for line in why["文"].strip().split("\n")]
        found = find_statement(rows, wanted, cursor)
        if found is None:
            problems.append(f"{where}: 足した行に、この文がない(または順番が違う)「{wanted[0]}」")
            continue
        cursor = found + len(wanted)
        covered |= set(range(found, cursor))
        path, first, _ = rows[found]
        statements.append({"ファイル": path, "行": [first, first + len(wanted) - 1], **why})
    missing = [text.strip() for i, (path, _, text) in enumerate(rows) if i not in covered and not SILENT.match(text) and (path, text) not in temporary]
    return statements, [f"{where}: whyがない「{text}」" for text in missing]


# ---- build: 検査 ----
def check_steps(work, steps, problems):
    if not steps:
        problems.append(f"{STEPS} に手順のコミットがない")
    if git_text(work, "status", "--porcelain").strip():
        problems.append("作業場所に、コミットしていない変更がある")
    if git_text(work, "rev-parse", f"{DONE}^{{tree}}") == git_text(work, "rev-parse", f"{BASE}^{{tree}}"):
        problems.append(f"{DONE} に実装がコミットされていない")
    different = git_text(work, "diff", "--name-only", DONE, STEPS).split("\n")[:-1]
    problems.extend(f"手順を全部当てた結果が、テストした実装と違う: {name}" for name in different)
    titles = [step["変更内容"] for step in steps]
    problems.extend(f"同じ変更内容が2回ある: {title}" for title in sorted({t for t in titles if titles.count(t) > 1}))
    problems.extend(f"手順{step['番号']}: 差分がない" for step in steps if not step["差分"].strip())
    for index, step in enumerate(steps):
        problems.extend(f"手順{step['番号']}: 前提が、これより前の手順にない「{need}」" for need in step["前提"] if need not in titles[:index])


def check_whys(work, whys, steps, questions, problems):
    titles = {step["変更内容"] for step in steps}
    problems.extend(f"why.json: 「{title}」という手順がない" for title in whys if title not in titles)
    for title, items in whys.items():
        for item in items:
            where = f"why.json「{title}」"
            if set(item) - {"もと"} != {"文", "なぜ"} or not all(isinstance(item[k], str) and item[k].strip() for k in ("文", "なぜ")):
                problems.append(f"{where}: 文、なぜ、もと(任意)で書く")
            for source in item.get("もと", []):
                check_source(work, source, questions, where, problems)


def check_source(work, source, questions, where, problems):
    if source == GUESS or questions is None and NUMBER.match(source):
        return
    if NUMBER.match(source):
        if source not in questions:
            problems.append(f"{where}: 仕様に {source} がない")
        return
    place = PLACE.match(source)
    if not place:
        problems.append(f"{where}: もとは Q1、ファイル:開始-終了、{GUESS} のどれかで書く「{source}」")
        return
    path, first, last = place[1], int(place[2]), int(place[3])
    found = subprocess.run(["git", "-C", str(work), "show", f"{BASE}:{path}"], capture_output=True)
    if found.returncode or not 1 <= first <= last <= len(found.stdout.splitlines()):
        problems.append(f"{where}: 元のコードに {source} がない")


def check_spec(steps, questions, problems, warnings):
    used = {name for step in steps for name in step["仕様"]}
    problems.extend(f"仕様に {name} がない" for name in sorted(used - questions.keys()))
    warnings.extend(f"どの手順にも出てこない仕様: {name} {text}" for name, text in questions.items() if name not in used)


# ---- build: 出力 ----
def build(args):
    work, plan = args.work.resolve(), args.plan
    problems, missing, warnings = [], [], []
    steps, whys = read_steps(work), load(plan / "why.json", {})
    spec = load(args.spec, None) if args.spec else None
    if args.spec and spec is None:
        sys.exit(f"{args.spec} がない")
    questions = {q["番号"]: q["問い"] for q in spec["仕様"]} if spec else None
    check_steps(work, steps, problems)
    check_whys(work, whys, steps, questions, problems)
    if questions is not None:
        check_spec(steps, questions, problems, warnings)
    stop_if(problems)
    for index, step in enumerate(steps):
        step["文"], lacking = attach_whys(step, whys.get(step["変更内容"], []), temporary_lines(steps, index), problems)
        missing.extend(lacking)
        warnings.extend(f"手順{step['番号']}: 1文にしては長い「{x['文'].splitlines()[0].strip()}」" for x in step["文"] if len(x["文"].strip().splitlines()) > LONG_STATEMENT)
    if not args.draft:
        check_diagram(work, plan, steps, problems, warnings)
    stop_if(problems + ([] if args.draft else missing))
    base = git_text(work, "log", "-1", "--format=%s", BASE).strip()
    options = {"仕様": str(args.spec.resolve()) if args.spec else None, "テスト": args.test}
    head = {"機能": args.title or plan.resolve().name, "コミット": base, "作業場所": str(work), **{k: v for k, v in options.items() if v}}
    write_plan(plan, head, steps)
    record_plan(plan)
    report(plan, steps, missing, warnings)


def check_diagram(work, plan, steps, problems, warnings):
    scenes = load(plan / SCENES, None)
    if scenes is None:
        problems.append(f"{SCENES} がない")
        return
    wrong, doubtful = check_scenes(work, scenes, steps)
    problems.extend(wrong)
    warnings.extend(doubtful)


def stop_if(problems):
    if problems:
        print("エラー(何も作っていない):", *(f"- {p}" for p in problems), sep="\n")
        sys.exit(1)


def used_questions(steps):
    """手順か、文のwhyが使っている仕様の番号"""
    sources = [source for step in steps for item in step["文"] for source in item.get("もと", [])]
    return {name for step in steps for name in step["仕様"]} | {source for source in sources if NUMBER.match(source)}


def record_plan(plan):
    """計画が使った答えを控える。下書きは、差し替えたときに控える"""
    if plan.resolve().parent.parts[-len(PLANS_FOLDER):] != PLANS_FOLDER:
        return
    saved = load(plan / "plan.json", {})
    spec_path = Path(saved["仕様"]) if saved.get("仕様") else None
    if spec_path and spec_path.is_file():
        record_answers(spec_path, load(spec_path, None), "計画", used_questions(saved["手順"]))


def step_markdown(step):
    notes = [f"{key}: {step[key]}" for key in ("判断点", "検証") if key in step]
    refs = [f"仕様: {' '.join(step['仕様'])}"] if step["仕様"] else []
    refs += [f"前提: {need}" for need in step["前提"]]
    # 差分の中に ``` があっても囲みが切れないように、それより長い記号で囲む
    fence = "`" * max(3, 1 + max(map(len, re.findall("`+", step["差分"])), default=0))
    return "\n\n".join([f"### {step['番号']}. {step['変更内容']}", *notes, *refs, f"{fence}diff\n{step['差分'].rstrip()}\n{fence}"])


def write_plan(folder, head, steps):
    folder.mkdir(parents=True, exist_ok=True)
    save(folder / "plan.json", {**head, "手順": [{k: v for k, v in step.items() if k != "ファイル"} for step in steps]})
    (folder / "plan.md").write_text("\n\n".join([f"# {head['機能']}", *map(step_markdown, steps)]) + "\n", encoding="utf-8")


def report(folder, steps, missing, warnings):
    print(f"{folder / 'plan.json'} を作成(手順 {len(steps)}件、whyのない行 {len(missing)}行)")
    if warnings:
        print("警告:", *(f"- {w}" for w in warnings), sep="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    one = commands.add_parser("start")
    one.add_argument("work", type=Path)
    one.add_argument("--repo", type=Path, required=True)
    one.set_defaults(run=start)
    one = commands.add_parser("build")
    one.add_argument("plan", type=Path)
    one.add_argument("--work", type=Path, required=True)
    one.add_argument("--spec", type=Path)
    one.add_argument("--test")
    one.add_argument("--title")
    one.add_argument("--draft", action="store_true")
    one.set_defaults(run=build)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
