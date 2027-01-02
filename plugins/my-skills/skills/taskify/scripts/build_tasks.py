#!/usr/bin/env python3
"""タスクのJSONを、仕様とコードにつないでHTMLにする。
エラー(HTMLを作らない): 決めた構造にない項目、実在しない場所、用語集にない語、仕様と合わない番号や観点、受け持つタスクのないテスト観点、例のないwhat、whyの抜け
警告(HTMLは作る): 個数や長さの目安、どのタスクにも出ない仕様、計画だけが触る場所
使い方:
  build_tasks.py タスク.json タスク.html --repo リポジトリ [--spec 仕様のJSON] [--base onboardingのJSONかHTML] [--plan plan.json]
  build_tasks.py タスク.json --check --repo リポジトリ    HTMLを作らず、問題をJSONで出す
場所と行番号は、タスク.json の「コミット」の時点のコードと照らす。--worktree を付けると、今のファイルと照らす(「コミット」が架空の値の見本のため)
--spec を省くと、タスク.json と同じ名前の仕様を .ai/docs/specs/ から探す"""
import argparse, html, json, re, subprocess, sys
from collections import Counter
from pathlib import Path

from based_on import record_answers
from comments import SLASH, mark_for
from committed_code import Code, changed_warnings
from plan_places import places_in_plan
from why_lines import extra_problem, source_problem, why_lines

ASSETS = Path(__file__).resolve().parent.parent / "assets"
LINT = json.loads((ASSETS / "lint.json").read_text(encoding="utf-8"))
DEFAULT_SPECS = ".ai/docs/specs"
DEFAULT_BASES = (".ai/docs/onboarding.json", ".ai/docs/onboarding.html")
EMBEDDED = re.compile(r"^const DATA=(.*);$", re.M)
PLACE = re.compile(r"^(.+?):(\d+)-(\d+)$")
CODE = re.compile(r"`([^`]+)`")
TERM = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")
# コードの中の名前に見える形。snake_case、CamelCase、a::b、f()
INNER_NAME = re.compile(r"\b[a-z0-9]+_[a-z0-9_]+\b|\b[A-Z][a-z0-9]+[A-Z]\w*|\w+::\w+|\w+\(\)")
TASKS, KNOWLEDGE, FLOW, RELATED, FRAGILE = "タスク", "前提知識", "既存の処理", "関連する処理", "壊しやすいところ"
OPEN = "未決"
BLOCKS, WHY = "まとまり", "why"
MAX_EXTRA_WHYS = 1  # 1つの場所で、決めた行のほかに足せるwhyの数

errors, warnings = [], []


# ---- 構造。ここに書いた項目だけを許す ----
def text(value, where):
    if not isinstance(value, str) or not value.strip():
        errors.append(f"{where}: 空でない文字列にする")


def number(value, where):
    if not isinstance(value, int) or value < 1:
        errors.append(f"{where}: 1以上の整数ではない")


def place(value, where):
    if not isinstance(value, str) or not PLACE.match(value):
        errors.append(f"{where}: 「{value}」が ファイル:開始-終了 の形でない")


def many(item):
    def check(value, where):
        if not isinstance(value, list):
            errors.append(f"{where}: リストではない")
            return
        for n, child in enumerate(value, 1):
            item(child, f"{where}[{n}]")
    return check


def fields(required, optional=None):
    def check(value, where):
        if not isinstance(value, dict):
            errors.append(f"{where}: 項目の組ではない")
            return
        allowed = {**required, **(optional or {})}
        errors.extend(f"{where}: 「{name}」という項目は構造にない" for name in value.keys() - allowed.keys())
        errors.extend(f"{where}: 「{name}」がない" for name in required.keys() - value.keys())
        for name in allowed.keys() & value.keys():
            allowed[name](value[name], f"{where}.{name}")
    return check


# 矢印1本に、呼ばれる処理のコードを1つ持たせる。まとまりを省けるのは、前に出た処理と同じときだけ
UNIT = fields({"行": number, "what": text, "例": text})
REASON = fields({"行": number, "なぜ": text, "もと": many(text)})
STEP = fields({"から": text, "へ": text, "すること": text, "場所": place}, {BLOCKS: many(UNIT), WHY: many(REASON)})
STRUCTURE = fields({
    "コミット": text,
    TASKS: many(fields({"タスク": text, "仕様": many(text), "テスト観点": many(text), "読む": many(place)}, {"先に": many(text)})),
    KNOWLEDGE: many(fields({"問い": text, "答え": text})),
    FLOW: many(fields({"場面": text, "登場": many(text), "手順": many(STEP)}, {"短い名": text})),
    RELATED: many(fields({"見出し": text, "場所": place, BLOCKS: many(UNIT)}, {WHY: many(REASON)})),
    FRAGILE: many(fields({"すると": text, "起きること": text, "場所": place})),
})


# ---- データの取り出し ----
def steps_of(data):
    return [step for scene in data[FLOW] for step in scene["手順"]]


def blocks_of(data):
    """コードを実際に載せるもの"""
    return [step for step in steps_of(data) if "まとまり" in step] + data[RELATED]


def places_of(data):
    found = [block["場所"] for block in blocks_of(data)] + [x["場所"] for x in data[FRAGILE]]
    return list(dict.fromkeys(found))


def line_range(value):
    path, start, end = PLACE.match(value).groups()
    return path, int(start), int(end)


def notes_of(blocks):
    units = [unit for block in blocks for unit in block[BLOCKS]]
    reasons = [reason["なぜ"] for block in blocks for reason in block.get(WHY, [])]
    return [unit["what"] for unit in units] + [without_codes(value) for value in [unit["例"] for unit in units] + reasons]


def without_codes(value):
    """例とwhyの `…` は、実際の値や、隣に見えているコードの名前。用語集の語ではないので、照らし合わせない"""
    return CODE.sub(" ", value)


def page_texts(data):
    return {
        KNOWLEDGE: [value for x in data[KNOWLEDGE] for value in x.values()],
        FLOW: notes_of([step for step in steps_of(data) if "まとまり" in step]),
        RELATED: notes_of(data[RELATED]),
        FRAGILE: [value for x in data[FRAGILE] for value in (x["すると"], x["起きること"])],
    }


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_base(path):
    """onboarding。HTMLしかなければ、埋め込まれたデータを使う"""
    if path.suffix != ".html":
        return load_json(path)
    found = EMBEDDED.search(path.read_text(encoding="utf-8"))
    if not found:
        sys.exit(f"{path} からデータを取り出せない。onboarding のJSONを --base に渡す")
    return json.loads(found[1])


def first_file(candidates, message):
    for path in candidates:
        if path.is_file():
            return path
    sys.exit(message)


def names_in(glossary):
    return {CODE.sub(r"\1", row[0]) for rows in glossary.values() for row in rows}


# ---- 仕様とのつながり ----
def has_texts(rows, names):
    return isinstance(rows, list) and all(isinstance(row, dict) and all(isinstance(row.get(name), str) for name in names) for row in rows)


def check_spec_shape(spec):
    """タスクが使う項目だけを見る。仕様そのものの検査は spec-qa がする"""
    if not isinstance(spec, dict) or not has_texts(spec.get("仕様"), ("番号", "問い", "決め方")) or not has_texts(spec.get("テスト観点"), ("観点",)):
        errors.append("仕様: 形が崩れている。先に spec-qa の検査を通す")


def unanswered_in(spec):
    return [q["番号"] for q in spec["仕様"] if q["決め方"] == OPEN]


def unchosen_in(spec):
    return [f"仕様のテスト観点「{x['観点']}」: 案が選ばれていない。先に spec-qa の --serve で選んでもらう" for x in spec["テスト観点"] if "選択肢" in x and "選んだ案" not in x]


def check_spec(spec):
    """決まっていないことが残る仕様からは、タスクを作らない"""
    errors.extend(f"仕様 {name}: まだ答えがない。先に spec-qa で決める" for name in unanswered_in(spec))
    errors.extend(unchosen_in(spec))


def check_tasks(tasks, spec):
    questions = {q["番号"] for q in spec["仕様"]}
    tests = {x["観点"] for x in spec["テスト観点"]}
    if not tasks:
        errors.append("タスク: 1つもない")
    seen = set()
    for task in tasks:
        name = task["タスク"]
        if name in seen:
            errors.append(f"タスク「{name}」: 同じ名前が2回出てくる")
        errors.extend(f"タスク「{name}」: 先にやる「{x}」が、これより上にない" for x in task.get("先に", []) if x not in seen)
        errors.extend(f"タスク「{name}」: 仕様に {x} がない" for x in task["仕様"] if x not in questions)
        errors.extend(f"タスク「{name}」: 仕様に「{x}」というテスト観点がない。文をそのまま写す" for x in task["テスト観点"] if x not in tests)
        errors.extend(f"タスク「{name}」: 「{x}」はコードの中の名前。できるようになる動きで書く" for x in INNER_NAME.findall(CODE.sub(" ", name)))
        if not task["テスト観点"]:
            errors.append(f"タスク「{name}」: テスト観点がない。できたかを確かめられる動きで区切る")
        seen.add(name)
    owners = Counter(x for task in tasks for x in task["テスト観点"])
    errors.extend(f"テスト観点「{x}」: 受け持つタスクがない" for x in sorted(tests - owners.keys()))
    errors.extend(f"テスト観点「{x}」: {n}回出てくる。受け持つタスクは1つにする" for x, n in owners.items() if n > 1)
    covered = {x for task in tasks for x in task["仕様"]}
    warnings.extend(f"仕様 {q['番号']}「{q['問い']}」: どのタスクにも出ない" for q in spec["仕様"] if q["番号"] not in covered)


def check_reading(data):
    """タスクから移る先は、どちらかの画面に載せたコードにする"""
    shown = {block["場所"] for block in blocks_of(data)}
    for task in data[TASKS]:
        errors.extend(f"タスク「{task['タスク']}」: 読む {x} が、{FLOW}にも{RELATED}にもない" for x in task["読む"] if x not in shown)
    used = {x for task in data[TASKS] for x in task["読む"]}
    warnings.extend(f"{RELATED}「{x['見出し']}」: どのタスクからも読まれない。要らなければ外す" for x in data[RELATED] if x["場所"] not in used)


def check_plan(data, plan, code):
    """計画が触る場所のうち、図にも断片にも出ていないもの。計画が正しいとは限らないので、警告にとどめる"""
    found, problem = places_in_plan(plan, code)
    if problem:
        warnings.append(f"計画: {problem}")
    shown = [line_range(block["場所"]) for block in blocks_of(data)]
    for path, start, end in found:
        if not any(path == p and s <= start and end <= e for p, s, e in shown):
            warnings.append(f"計画だけが触る場所: {path}:{start}-{end}。仕様に要る処理かをコードで確かめ、要るなら足す")


# ---- コードとのつながり ----
def check_scene(scene):
    where = f"{FLOW} {scene['場面']}"
    if not scene["手順"] or not scene["登場"]:
        errors.append(f"{where}: 登場か手順が1つもない")
    ends = [name for step in scene["手順"] for name in (step["から"], step["へ"])]
    errors.extend(f"{where}: 矢印の「{name}」が図にない" for name in dict.fromkeys(ends) if name not in scene["登場"])


def check_repeated(steps):
    """まとまりのない手順は、前に同じ場所のコードが出ていなければならない"""
    shown = set()
    for step in steps:
        if "まとまり" in step:
            shown.add(step["場所"])
        elif WHY in step:
            errors.append(f"{FLOW}「{step['すること']}」: まとまりがないのに、whyがある。whyは、コードを載せる手順に書く")
        elif step["場所"] not in shown:
            errors.append(f"{FLOW}「{step['すること']}」: まとまりがない。省けるのは、前に同じ場所を載せたときだけ")


def check_units(block):
    _, start, end = line_range(block["場所"])
    starts = [unit["行"] for unit in block[BLOCKS]]
    if not starts or starts[0] != start or starts != sorted(set(starts)) or starts[-1] > end:
        errors.append(f"{block['場所']}: まとまりは{start}行目から始め、{end}行目までの間に、行の順に書く")


def check_whys(block, spec, code):
    """決めた行に、whyが1つずつあるか。ほかの行のwhyには、確かな根拠があるか"""
    path, start, end = line_range(block["場所"])
    lines = code.lines(path)
    wanted = {line for line in why_lines(path, lines) if start <= line <= end}
    reasons = block.get(WHY, [])
    given = [reason["行"] for reason in reasons]
    if given != sorted(set(given)) or any(not start <= line <= end for line in given):
        errors.append(f"{block['場所']}: whyは、場所の中の行に1つずつ、行の順に書く")
        return
    errors.extend(f"{path}:{line}: whyがない「{lines[line - 1].strip()}」" for line in sorted(wanted - set(given)))
    extra = [reason for reason in reasons if reason["行"] not in wanted]
    if len(extra) > MAX_EXTRA_WHYS:
        errors.append(f"{block['場所']}: 決めた行のほかに足したwhyが{len(extra)}個ある。{MAX_EXTRA_WHYS}個までにする")
    for reason in reasons:
        where = f"{path}:{reason['行']}"
        if not reason["もと"]:
            errors.append(f"{where}: whyの「もと」が空。根拠が見つからなければ「推測」と書く")
        elif reason in extra and extra_problem(reason["もと"]):
            errors.append(f"{where}: {extra_problem(reason['もと'])}")
        found = [source_problem(source, {q["番号"] for q in spec["仕様"]}, lambda name: len(code.lines(name)), lambda commit: has_commit(code.repo, commit)) for source in reason["もと"]]
        errors.extend(f"{where}: {problem}" for problem in found if problem)


def has_commit(repo, commit):
    return subprocess.run(["git", "-C", str(repo), "cat-file", "-e", f"{commit}^{{commit}}"], capture_output=True).returncode == 0


def check_overlap(ranges):
    """同じ行を2回載せない"""
    ordered = sorted(ranges)
    for (path, start, end), (next_path, next_start, next_end) in zip(ordered, ordered[1:]):
        if path == next_path and next_start <= end:
            errors.append(f"場所: {path} の {start}-{end} と {next_start}-{next_end} が重なっている。1つにまとめるか、範囲を分ける")


def check_terms(texts_by_page, names, files):
    for page, texts in texts_by_page.items():
        joined = "\n".join(texts)
        noted = {CODE.sub(r"\1", word) for word, note in TERM.findall(joined) if note}
        words = {word for word, note in TERM.findall(joined) if not note}
        codes = {word for word in CODE.findall(joined) if word not in noted | files}
        errors.extend(f"{page}: 「{word}」が用語集にない。[[{word}|説明]] で注釈にするか、ふつうの言葉に言い換える" for word in sorted((words | codes) - names))
        count(page, noted, "注釈")


def read_code(value, code):
    path, start, end = line_range(value)
    if not code.has(path):
        errors.append(f"場所: {path} が、{code.name}にない")
        return ""
    lines = code.lines(path)
    if not 1 <= start <= end <= len(lines):
        errors.append(f"場所: {value} の行が、{code.name}にない(全{len(lines)}行)")
        return ""
    return "\n".join(lines[start - 1:end])


def comment_mark(value, code):
    path, start, _ = line_range(value)
    mark = mark_for(path, code.lines(path)[:start - 1])
    if not mark:
        warnings.append(f"{path}: コメントの記号がわからないので // で表示する。scripts/comments.py に足せる")
    return mark or SLASH


# ---- 警告 ----
def count(where, items, key):
    if len(items) > LINT["個数"][key]:
        warnings.append(f"{where}: {key}が{len(items)}(目安{LINT['個数'][key]}まで)")


def length(where, value, key):
    shown = TERM.sub(r"\1", value).replace("`", "")
    if len(shown) > LINT["字数"][key]:
        warnings.append(f"{where}: {key}が{len(shown)}字(目安{LINT['字数'][key]}字まで)「{shown[:20]}…」")


def lint_task(task):
    where = f"タスク「{task['タスク']}」"
    length(where, task["タスク"], "タスク")
    count(where, task["仕様"], "タスクの仕様")
    count(where, task["テスト観点"], "タスクのテスト観点")
    count(where, task["読む"], "タスクの読むコード")


def lint_scene(scene):
    where = f"{FLOW} {scene['場面']}"
    count(where, scene["登場"], "場面の登場")
    count(where, scene["手順"], "場面の手順")
    roomy = len(scene["登場"]) <= LINT["広い図の登場"]
    limit = LINT["小さい図の箱の幅" if roomy else "詰めた図の箱の幅"]
    for name in scene["登場"]:
        width = sum(1 if char.isascii() else 2 for char in name)
        if width > limit:
            warnings.append(f"{where}: 「{name}」が箱からはみ出す(半角{limit}字まで)")
    for step in scene["手順"]:
        length(where, step["すること"], "矢印の説明")
    length(where, scene.get("短い名", ""), "短い名")


def lint_short_names(scenes):
    names = Counter(scene["短い名"] for scene in scenes if "短い名" in scene)
    warnings.extend(f"{FLOW}: 短い名「{name}」が{times}つの場面にある" for name, times in names.items() if times > 1)


def lint_block(block):
    where = block["場所"]
    _, start, end = line_range(where)
    count(where, range(start, end + 1), "ブロックの行数")
    starts = [unit["行"] for unit in block[BLOCKS]] + [end + 1]
    for unit, following in zip(block[BLOCKS], starts[1:]):
        count(f"{where} {unit['行']}行目から", range(unit["行"], following), "まとまりの行数")
        length(where, unit["例"], "例")
    for reason in block.get(WHY, []):
        length(where, reason["なぜ"], "why")


def lint(data):
    count("タスク", data[TASKS], "タスク")
    count(FLOW, data[FLOW], "場面")
    lint_short_names(data[FLOW])
    count(RELATED, data[RELATED], RELATED)
    count(FRAGILE, data[FRAGILE], FRAGILE)
    for task in data[TASKS]:
        lint_task(task)
    for x in data[KNOWLEDGE]:
        length(KNOWLEDGE, x["問い"], "問い")
        length(KNOWLEDGE, x["答え"], "答え")
    for scene in data[FLOW]:
        lint_scene(scene)
    for block in blocks_of(data):
        lint_block(block)


# ---- 出力 ----
def stop_if_errors():
    if errors:
        print("エラー(HTMLは作っていない):", *(f"- {e}" for e in errors), sep="\n")
        sys.exit(1)


def print_check(run):
    """検査の結果をJSONで出す。検査を始められない理由も、エラーとして出す"""
    unanswered = []
    try:
        unanswered = run()
    except SystemExit as stop:
        errors.append(str(stop.code))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as problem:
        errors.append(f"読み込めない: {problem}")
    result = {"エラー": list(dict.fromkeys(errors)), "警告": list(dict.fromkeys(warnings)), "未決": unanswered}
    print(json.dumps(result, ensure_ascii=False, indent=1))
    sys.exit(1 if errors else 0)


def shown_spec(spec):
    questions = {q["番号"]: {"問い": q["問い"], "答え": q["答え"]} for q in spec["仕様"]}
    chosen = {x["観点"]: x["選んだ案"] for x in spec["テスト観点"] if "選んだ案" in x}
    return {"機能": spec["機能"], "問い": questions, "選んだ案": chosen}


def render(data, title):
    parts = {"title": html.escape(title), "data": json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")}
    return re.sub(r"\{\{(title|data)\}\}", lambda m: parts[m[1]], (ASSETS / "template.html").read_text(encoding="utf-8"))


def load_sources(args, repo):
    spec_path = first_file([args.spec or repo / DEFAULT_SPECS / f"{args.content.stem}.json"], "仕様が見つからない。先に spec-qa で決めるか、JSONの場所を --spec に渡す")
    base_path = first_file([args.base] if args.base else [repo / name for name in DEFAULT_BASES], "onboarding が見つからない。先に作るか、JSONかHTMLの場所を --base に渡す")
    return load_json(args.content), spec_path, load_json(spec_path), load_base(base_path)


def code_of(data, args, repo):
    return Code(repo, None if args.worktree else data["コミット"])


def check_content(data, spec, base, code):
    """タスクの中身を、仕様とコードと用語集に照らす。載せるコードを返す"""
    check_tasks(data[TASKS], spec)
    check_reading(data)
    for scene in data[FLOW]:
        check_scene(scene)
    check_repeated(steps_of(data))
    for block in blocks_of(data):
        check_units(block)
        check_whys(block, spec, code)
    check_overlap([line_range(block["場所"]) for block in blocks_of(data)])
    shown = {value: read_code(value, code) for value in places_of(data)}
    check_terms(page_texts(data), names_in(base["用語集"]), {line_range(value)[0] for value in places_of(data)})
    return shown


def check_only(args, repo):
    """仕様に残っている、答えのない問いの番号を返す。タスクの問題ではないので、エラーにしない"""
    data, _, spec, base = load_sources(args, repo)
    STRUCTURE(data, "全体")
    check_spec_shape(spec)
    if errors:
        return []
    warnings.extend(unchosen_in(spec))
    check_content(data, spec, base, code_of(data, args, repo))
    if not errors:
        lint(data)
    return unanswered_in(spec)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("content", type=Path)
    parser.add_argument("output", type=Path, nargs="?")
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--spec", type=Path, help="spec-qa のJSON")
    parser.add_argument("--base", type=Path, help="onboarding のJSONかHTML。省くと .ai/docs/ から探す")
    parser.add_argument("--plan", type=Path, help="plan-impl の plan.json。載せ忘れた場所を探すときだけ使う")
    parser.add_argument("--worktree", action="store_true", help="「コミット」の時点でなく、今のファイルと照らす。「コミット」が架空の値の見本で使う")
    parser.add_argument("--check", action="store_true", help="HTMLを作らず、問題をJSONで出す")
    args = parser.parse_args()
    repo = args.repo.resolve()
    if args.check:
        print_check(lambda: check_only(args, repo))
    if not args.output:
        parser.error("HTMLを作るには、出力先が要る")

    data, spec_path, spec, base = load_sources(args, repo)
    STRUCTURE(data, "全体")
    check_spec_shape(spec)
    stop_if_errors()
    check_spec(spec)
    stop_if_errors()
    code = code_of(data, args, repo)
    excerpts = check_content(data, spec, base, code)
    stop_if_errors()

    warnings.extend(changed_warnings(code, [line_range(value)[0] for value in places_of(data)]))
    if args.plan:
        check_plan(data, load_json(args.plan), code)
    lint(data)
    shown = {key: value for key, value in data.items() if key != "コミット"}
    marks = {block["場所"]: comment_mark(block["場所"], code) for block in blocks_of(data)}
    page = render({**shown, "仕様": shown_spec(spec), "用語集": base["用語集"], "抜き出し": excerpts, "コメントの記号": marks}, spec["機能"])
    args.output.write_text(page, encoding="utf-8")
    used = {name for task in data[TASKS] for name in task["仕様"]}
    record_answers(spec_path, spec, "タスク", used)
    print(f"{args.output} を作成")
    if warnings:
        print(f"警告 {len(warnings)}件:", *(f"- {w}" for w in dict.fromkeys(warnings)), sep="\n")


if __name__ == "__main__":
    main()
