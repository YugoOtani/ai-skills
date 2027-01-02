#!/usr/bin/env python3
"""一括実装を、最小差分の並びにする。リポジトリのコードは変えない。
  plan.py start  作業場所 --repo リポジトリ              今のコードを写した作業場所を作る
  plan.py build  計画フォルダ --work 作業場所 [--spec 仕様.json] [--test テストのコマンド] [--draft]
                                                       plan.json と plan.md を作る。--draft は、例とwhyと図がそろう前に作るとき"""
import argparse, json, os, re, shutil, subprocess, sys
from pathlib import Path

from based_on import ALL, record_answers
from scenes import SCENES, STEPS, check_scenes, lines_of
from why_lines import QUESTION, comment_lines, extra_problem, source_problem, why_lines

BASE, DONE = "plan-base", "plan-done"  # 作業場所の中だけで使う印とブランチ
PLANS_FOLDER = (".ai", "plans")  # 本人に見せる計画の置き場。ほかの場所は下書き
OWN_FOLDER = ".ai/"  # 資料の置き場。実装の差分には含めない
NOTE_KEYS = ("判断点", "仕様", "検証")
NEEDS = "前提: "  # 先に要る手順。1行に1つ、変更内容を書く
WHYS, EXAMPLES = "why.json", "examples.json"
HUNK = re.compile(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@")
# 手順に付けるデータの項目。「もと」は省ける
WHY, EXAMPLE = {"文", "なぜ"}, {"what", "例"}
MAX_EXTRA_WHYS = 1  # 1手順で、決めた行のほかに足せるwhyの数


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


# ---- build: 例とwhyを、足した行に結び付ける ----
def added_rows(step):
    return [(file["ファイル"], number, text) for file in step["ファイル"] for kind, number, text in file["行"] if kind == "+"]


def temporary_lines(steps, index):
    """後の手順で消える行。仮に置いただけなので、例もwhyも要らない"""
    later = steps[index + 1:]
    return {(file["ファイル"], text) for step in later for file in step["ファイル"] for kind, _, text in file["行"] if kind == "-"}


def lasting_rows(steps, index):
    """足した行のうち、最後まで残るもの"""
    temporary = temporary_lines(steps, index)
    return [row for row in added_rows(steps[index]) if (row[0], row[2]) not in temporary]


def marks_by_file(work, step, find_marks):
    """ファイルごとに、手順を当てたあとの全体から、印の付く行を探す"""
    return {file["ファイル"]: find_marks(file["ファイル"], lines_of(work, step["コミット"], file["ファイル"]) or []) for file in step["ファイル"]}


def whats_in(work, steps, index):
    """足したコメントのかたまり。続いた行は1つと数える"""
    marked = marks_by_file(work, steps[index], comment_lines)
    groups = []
    for path, number, text in lasting_rows(steps, index):
        if number not in marked[path]:
            continue
        if groups and groups[-1]["ファイル"] == path and groups[-1]["行"][1] == number - 1:
            groups[-1]["行"][1] = number
            groups[-1]["what"] += f"\n{text.strip()}"
        else:
            groups.append({"ファイル": path, "行": [number, number], "what": text.strip()})
    return groups


def name_of(step):
    return f"手順{step['番号']}「{step['変更内容']}」"


def trimmed(text):
    return "\n".join(line.strip() for line in text.strip().split("\n"))


def attach_examples(step, whats, examples, problems):
    """例は、whatコメントの文面で結び付ける。(例の付いたwhat, 例のないwhatの知らせ)"""
    left, attached = list(whats), {}
    for item in examples:
        found = next((what for what in left if what["what"] == trimmed(item["what"])), None)
        if found is None:
            problems.append(f"{name_of(step)}: 足したコメントに、このwhatがない(または例が2つある)「{trimmed(item['what'])}」")
            continue
        left.remove(found)
        attached[id(found)] = {**found, "例": item["例"]}
    lacking = [f"{name_of(step)}: 例がない {what['ファイル']}:{what['行'][0]}「{what['what']}」" for what in left]
    return [attached[id(what)] for what in whats if id(what) in attached], lacking


def attach_whys(step, rows, wanted_lines, whys, problems):
    """whyは、足した行の文面で結び付ける。上から順に探すので、同じ行が2回あっても区別できる"""
    attached, covered, cursor, extra = [], set(), 0, 0
    for why in whys:
        found = next((i for i in range(cursor, len(rows)) if rows[i][2].strip() == why["文"].strip()), None)
        if found is None:
            problems.append(f"{name_of(step)}: 足した行に、この文がない(または順番が違う)「{why['文'].strip()}」")
            continue
        cursor = found + 1
        path, number, _ = rows[found]
        covered.add((path, number))
        attached.append({"ファイル": path, "行": [number, number], **why})
        if number not in wanted_lines[path]:
            extra += 1
            problem = extra_problem(why.get("もと"))
            problems.extend([f"{name_of(step)}: {problem}「{why['文'].strip()}」"] if problem else [])
    if extra > MAX_EXTRA_WHYS:
        problems.append(f"{name_of(step)}: 決めた行のほかに足したwhyが{extra}個ある。{MAX_EXTRA_WHYS}個までにする")
    lacking = [f"{name_of(step)}: whyがない {path}:{number}「{text.strip()}」" for path, number, text in rows if number in wanted_lines[path] and (path, number) not in covered]
    return attached, lacking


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


def check_notes(work, whys, examples, steps, questions, problems):
    """why.json と examples.json の形と、whyの根拠"""
    titles = {step["変更内容"] for step in steps}
    for name, notes in ((WHYS, whys), (EXAMPLES, examples)):
        problems.extend(f"{name}: 「{title}」という手順がない" for title in notes if title not in titles)
    for title, items in examples.items():
        problems.extend(f"{EXAMPLES}「{title}」: what、例 で書く" for item in items if not has_texts(item, EXAMPLE))
    for title, items in whys.items():
        for item in items:
            check_why(work, item, questions, f"{WHYS}「{title}」", problems)


def has_texts(item, names, optional=frozenset()):
    return names <= set(item) <= names | optional and all(isinstance(item[name], str) and item[name].strip() for name in names)


def check_why(work, item, questions, where, problems):
    if not has_texts(item, WHY, {"もと"}):
        problems.append(f"{where}: 文、なぜ、もと(任意)で書く")
        return
    if "\n" in item["文"].strip():
        problems.append(f"{where}: 文は1行だけにする。複数行にまたがる文では、先頭の行を書く「{item['文'].strip().splitlines()[0]}」")
    found = [source_problem(source, questions, lambda path: len(lines_of(work, BASE, path) or []), lambda commit: has_commit(work, commit)) for source in item.get("もと", [])]
    problems.extend(f"{where}: {problem}" for problem in found if problem)


def has_commit(work, commit):
    return subprocess.run(["git", "-C", str(work), "cat-file", "-e", f"{commit}^{{commit}}"], capture_output=True).returncode == 0


def check_spec(steps, questions, problems, warnings):
    used = {name for step in steps for name in step["仕様"]}
    problems.extend(f"仕様に {name} がない" for name in sorted(used - questions.keys()))
    warnings.extend(f"どの手順にも出てこない仕様: {name} {text}" for name, text in questions.items() if name not in used)


# ---- build: 出力 ----
def build(args):
    work, plan = args.work.resolve(), args.plan
    problems, missing, warnings = [], [], []
    steps, whys, examples = read_steps(work), load(plan / WHYS, {}), load(plan / EXAMPLES, {})
    spec = load(args.spec, None) if args.spec else None
    if args.spec and spec is None:
        sys.exit(f"{args.spec} がない")
    questions = {q["番号"]: q["問い"] for q in spec["仕様"]} if spec else None
    check_steps(work, steps, problems)
    check_notes(work, whys, examples, steps, questions, problems)
    if questions is not None:
        check_spec(steps, questions, problems, warnings)
    stop_if(problems)
    for index, step in enumerate(steps):
        title = step["変更内容"]
        step["例"], without_example = attach_examples(step, whats_in(work, steps, index), examples.get(title, []), problems)
        step["文"], without_why = attach_whys(step, lasting_rows(steps, index), marks_by_file(work, step, why_lines), whys.get(title, []), problems)
        missing.extend(without_example + without_why)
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
    return {name for step in steps for name in step["仕様"]} | {source for source in sources if QUESTION.match(source)}


def record_plan(plan, reflected=(ALL,)):
    """計画が使った答えを控える。下書きは、差し替えたときに控える"""
    if plan.resolve().parent.parts[-len(PLANS_FOLDER):] != PLANS_FOLDER:
        return
    saved = load(plan / "plan.json", {})
    spec_path = Path(saved["仕様"]) if saved.get("仕様") else None
    if spec_path and spec_path.is_file():
        record_answers(spec_path, load(spec_path, None), "計画", used_questions(saved["手順"]), reflected)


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
    print(f"{folder / 'plan.json'} を作成(手順 {len(steps)}件、例かwhyのない所 {len(missing)}件)")
    if missing:
        print("まだ書いていない例とwhy:", *(f"- {x}" for x in missing), sep="\n")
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
