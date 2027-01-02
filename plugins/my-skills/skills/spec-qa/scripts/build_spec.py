#!/usr/bin/env python3
"""仕様のJSONをHTMLにする。
エラー(HTMLを作らない): 答えのない問い、決めた構造にない項目、リポジトリにないコミット、実在しない根拠、コードの中の名前、もとがわからないテスト観点
警告(HTMLは作る): onboardingの用語集にない語、作り方の語、長さや個数の目安、どのテスト観点からも確かめられない決定
使い方:
  build_spec.py 仕様.json 仕様.html --repo リポジトリ [--base onboardingのJSONかHTML]
  build_spec.py 仕様.json 仕様.html --repo リポジトリ --serve    テスト観点を画面で選び、JSONに保存する
  build_spec.py 仕様.json --check --repo リポジトリ    HTMLを作らず、問題と答えのない問いをJSONで出す
  build_spec.py 仕様.json 仕様.html --repo リポジトリ --reflected Q3 Q5    答えの控えを、変更を反映し終えた番号だけ新しくする。省くと全部
  build_spec.py 仕様.json --affected Q3    Q3の答えを変えたときに見直すものを出す
根拠の行番号は、仕様.json の「コミット」の時点のコードと照らす。--worktree を付けると、今のファイルと照らす(「コミット」が架空の値の見本のため)"""
import argparse, html, json, re, sys
from pathlib import Path

from based_on import ALL, record_answers, unknown_numbers
from choose import serve
from committed_code import Code, changed_warnings

ASSETS = Path(__file__).resolve().parent.parent / "assets"
LINT = json.loads((ASSETS / "lint.json").read_text(encoding="utf-8"))
CODE = re.compile(r"`([^`]+)`")
# 用語集にあるかを確かめる語。カタカナの続きと、英字の語
WORD = re.compile(r"[ァ-ヴー]{3,}|[A-Za-z][A-Za-z0-9_-]+")
# コードの中の名前に見える形。snake_case、CamelCase、a::b、f()
INNER_NAME = re.compile(r"\b[a-z0-9]+_[a-z0-9_]+\b|\b[A-Z][a-z0-9]+[A-Z]\w*|\w+::\w+|\w+\(\)")
EMBEDDED = re.compile(r"^const DATA=(.*);$", re.M)
DEFAULT_BASES = (".ai/docs/onboarding.json", ".ai/docs/onboarding.html")
CODE_NAMES = "コードに出る名前"
MIN_OPTIONS = 2
PLACE = re.compile(r"^(.+?):(\d+)-(\d+)$")
NUMBER = re.compile(r"^Q[1-9]\d*$")
OPEN, EXISTING, LEFT_TO_AI = "未決", "今の動きに合わせる", "AIに任せた"
UNCHANGED = "今の動き"  # 足したあとも変わらないことを確かめる観点の「もと」

errors, warnings = [], []


# ---- 構造。ここに書いた項目だけを許す ----
def text(value, where):
    if not isinstance(value, str) or not value.strip():
        errors.append(f"{where}: 空でない文字列にする")


def matching(pattern, shape):
    def check(value, where):
        if not isinstance(value, str) or not pattern.match(value):
            errors.append(f"{where}: 「{value}」が {shape} の形でない")
    return check


def one_of(*choices):
    def check(value, where):
        if value not in choices:
            errors.append(f"{where}: 「{value}」は使えない。{' / '.join(choices)} から選ぶ")
    return check


def many(item):
    def check(value, where):
        if not isinstance(value, list):
            errors.append(f"{where}: リストではない")
            return
        for n, child in enumerate(value, 1):
            item(child, f"{where}[{n}]")
    return check


def pair(value, where):
    if not isinstance(value, list) or len(value) != 2:
        errors.append(f"{where}: [案, 説明] の2つで書く")
        return
    for child in value:
        text(child, where)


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


place = matching(PLACE, "ファイル:開始-終了")
ref = matching(NUMBER, "Q1")
source = matching(re.compile(rf"{NUMBER.pattern}|^{UNCHANGED}$"), f"Q1 か「{UNCHANGED}」")
QUESTION = {"番号": ref, "問い": text, "決め方": text}
DECIDED = {**QUESTION, "答え": text}
MORE = {"理由": text, "捨てた案": many(pair), "前提": many(ref)}
# 画面に出す項目。ほかは、見直しと検査のためにJSONにだけ残す
SHOWN = ("番号", "問い", "答え", "理由", "捨てた案")
# 決め方ごとに、要る項目が違う
SHAPES = {
    "依頼": fields(DECIDED, MORE),
    "本人": fields(DECIDED, MORE),
    EXISTING: fields({**DECIDED, "根拠": place}, MORE),
    LEFT_TO_AI: fields({**DECIDED, "理由": text}, MORE),
    OPEN: fields({**QUESTION, "選択肢": many(pair)}, {"前提": many(ref)}),  # 聞いている途中だけ
}


def question(value, where):
    way = value.get("決め方") if isinstance(value, dict) else None
    one_of(*SHAPES)(way, f"{where}.決め方")
    if way in SHAPES:
        SHAPES[way](value, where)


STRUCTURE = fields({
    "コミット": text,
    "機能": text,
    "仕様": many(question),
    "テスト観点": many(fields({"観点": text, "もと": many(source)}, {"選択肢": many(pair), "選んだ案": text})),
})


# ---- データの取り出し ----
def questions_of(data):
    return data["仕様"]


def evidence_of(data):
    """今の動きの根拠。実在するかだけを確かめ、HTMLには出さない"""
    return [q["根拠"] for q in questions_of(data) if "根拠" in q]


def question_texts(q):
    pairs = q.get("捨てた案", [])
    return [q[key] for key in ("問い", "答え", "理由") if key in q] + [value for p in pairs for value in p]


def texts_of(data):
    """(どこに書いたか, 文)"""
    for q in questions_of(data):
        yield from ((q["番号"], value) for value in question_texts(q))
    for n, test in enumerate(data["テスト観点"], 1):
        pairs = [value for p in test.get("選択肢", []) for value in p]
        yield from ((f"テスト観点[{n}]", value) for value in [test["観点"], *pairs])


def load_glossary(path):
    """onboarding の用語集。HTMLしかなければ、埋め込まれたデータから取り出す"""
    source = path.read_text(encoding="utf-8")
    if path.suffix == ".html":
        found = EMBEDDED.search(source)
        if not found:
            sys.exit(f"{path} から用語集を取り出せない。onboarding のJSONを --base に渡す")
        source = found[1]
    data = json.loads(source)
    if "用語集" not in data:
        sys.exit(f"{path} に用語集がない")
    return data["用語集"]


def find_base(given, repo):
    candidates = [given] if given else [repo / name for name in DEFAULT_BASES]
    for path in candidates:
        if path.is_file():
            return path
    sys.exit("onboarding が見つからない。先に作るか、JSONかHTMLの場所を --base に渡す")


def names_in(rows):
    return {CODE.sub(r"\1", row[0]) for row in rows}


# ---- エラー ----
def check_questions(questions):
    """番号は重ならず、前提は自分より上にある。これで前提の輪もできない"""
    seen = set()
    for q in questions:
        errors.extend(f"{q['番号']}: 前提の {name} が、これより上にない" for name in q.get("前提", []) if name not in seen)
        if q["番号"] in seen:
            errors.append(f"{q['番号']}: 番号が2回出てくる")
        seen.add(q["番号"])


def unanswered_of(questions):
    return [q for q in questions if q["決め方"] == OPEN]


def check_answered(questions):
    errors.extend(f"{q['番号']}: まだ答えがない。本人に聞いてからHTMLを作る「{q['問い']}」" for q in unanswered_of(questions))


def check_tests(data):
    """仕様から決まらないことは、選択肢にして本人に選んでもらう"""
    ways = {q["番号"]: q["決め方"] for q in questions_of(data)}
    for n, test in enumerate(data["テスト観点"], 1):
        where = f"テスト観点[{n}]「{test['観点']}」"
        names = [name for name, _ in test.get("選択肢", [])]
        if not test["もと"] and not names:
            errors.append(f"{where}: もとがない。仕様で決まっていないことなら、選択肢を付ける")
        if "選択肢" in test and len(set(names)) < MIN_OPTIONS or len(set(names)) != len(names):
            errors.append(f"{where}: 選択肢は、違うものを{MIN_OPTIONS}つ以上書く")
        if "選んだ案" in test and test["選んだ案"] not in names:
            errors.append(f"{where}: 選んだ案が選択肢にない")
        for name in set(test["もと"]) - {UNCHANGED}:
            if name not in ways:
                errors.append(f"{where}: {name} という問いがない")


def check_inner_names(texts, code_names):
    """コードの中の名前は、作り方が変わると消えるので仕様に書かない"""
    for where, value in texts:
        for name in dict.fromkeys(INNER_NAME.findall(value)):
            if name in code_names:
                errors.append(f"{where}: 「{name}」はコードの中の名前。外から見える動きで書く")
            else:
                warnings.append(f"{where}: 「{name}」がコードの中の名前なら、外から見える動きで書く。利用者が目にする名前なら残す")
        if "[[" in value:
            errors.append(f"{where}: 注釈は付けられない。用語集の語は印なしで書けばリンクになる")


def lint_words(texts, terms):
    """用語集にない語と、作り方の語を探す。用語集にある語は、先に除いておく"""
    known = re.compile("|".join(map(re.escape, sorted(terms, key=len, reverse=True))) or r"(?!)")
    unknown = {}
    for where, value in texts:
        rest = known.sub(" ", CODE.sub(" ", value))
        for word in WORD.findall(rest):
            if word not in LINT["一般の語"] and not NUMBER.match(word):
                unknown.setdefault(word, where)
        warnings.extend(f"{where}: 「{word}」は作り方の語。外から見える動きで書く" for word in LINT["作り方の語"] if word in rest)
    warnings.extend(f"{where}: 「{word}」が用語集にない。広く使う語か、問いで意味を決めた語なら残す。それ以外は言い換えるか、意味を決める問いを作る" for word, where in unknown.items())


def check_place(value, code):
    path, start, end = PLACE.match(value).groups()
    if not code.has(path):
        errors.append(f"根拠: {path} が、{code.name}にない")
        return
    total = len(code.lines(path))
    if not 1 <= int(start) <= int(end) <= total:
        errors.append(f"根拠: {value} の行が、{code.name}にない(全{total}行)")


# ---- 警告 ----
def length(where, value, key):
    shown = value.replace("`", "")
    if len(shown) > LINT["字数"][key]:
        warnings.append(f"{where}: {key}が{len(shown)}字(目安{LINT['字数'][key]}字まで)「{shown[:20]}…」")


def lint_question(q):
    where = q["番号"]
    length(where, q["問い"], "問い")
    length(where, q.get("答え", ""), "答え")
    length(where, q.get("理由", ""), "理由")
    for name, note in q.get("捨てた案", []):
        length(where, name, "案")
        length(where, note, "案の説明")


def lint(data):
    for q in questions_of(data):
        lint_question(q)
    for n, test in enumerate(data["テスト観点"], 1):
        length(f"テスト観点[{n}]", test["観点"], "観点")
    tested = {name for x in data["テスト観点"] for name in x["もと"]}
    for q in questions_of(data):
        if q["番号"] not in tested:
            warnings.append(f"{q['番号']}: どのテスト観点からも確かめられない「{q['問い']}」")
    if not UNCHANGED in tested:
        warnings.append(f"テスト観点: 「{UNCHANGED}」をもとにした観点が1つもない")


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


def print_affected(data, changed):
    """前提をたどり、答えを変えたときに見直す問いとテスト観点を出す"""
    questions = questions_of(data)
    if changed not in {q["番号"] for q in questions}:
        sys.exit(f"{changed} という問いがない")
    hit = {changed}
    for q in questions:  # 前提は必ず上にあるので、上から1回見れば足りる
        if hit & set(q.get("前提", [])):
            hit.add(q["番号"])
    print("見直す問い:", *(f"- {q['番号']} {q['問い']}" for q in questions if q["番号"] in hit - {changed}), sep="\n")
    print("見直すテスト観点:", *(f"- {x['観点']}" for x in data["テスト観点"] if hit & set(x["もと"])), sep="\n")


def render(data, glossary, token=None):
    """token を渡すと、選んだ案を保存できる画面になる"""
    questions = [{key: q[key] for key in SHOWN if key in q} for q in data["仕様"]]
    terms = [row for kind, rows in glossary.items() if kind != CODE_NAMES for row in rows]
    shown = {"仕様": questions, "テスト観点": [{**x, "もと": [name for name in x["もと"] if NUMBER.match(name)]} for x in data["テスト観点"]], "用語": terms, "保存": token}
    parts = {"title": html.escape(data["機能"]), "data": json.dumps(shown, ensure_ascii=False).replace("<", "\\u003c")}
    return re.sub(r"\{\{(title|data)\}\}", lambda m: parts[m[1]], (ASSETS / "template.html").read_text(encoding="utf-8"))


def unchosen(data):
    return [n for n, x in enumerate(data["テスト観点"], 1) if "選択肢" in x and "選んだ案" not in x]


def code_of(data, args):
    return Code(args.repo.resolve(), None if args.worktree else data["コミット"])


def load_checked(args, glossary, allow_unanswered=False):
    """読み込んで検査する。問題は errors と warnings に入る"""
    errors.clear()
    warnings.clear()
    data = json.loads(args.content.read_text(encoding="utf-8"))
    STRUCTURE(data, "全体")
    if errors:
        return data
    code = code_of(data, args)
    if code.problem():
        errors.append(code.problem())
        return data
    check_questions(questions_of(data))
    if not allow_unanswered:
        check_answered(questions_of(data))
    check_tests(data)
    texts = list(texts_of(data))
    check_inner_names(texts, names_in(glossary.get(CODE_NAMES, [])))
    for value in evidence_of(data):
        check_place(value, code)
    if not errors:
        lint_words(texts, names_in(row for kind, rows in glossary.items() if kind != CODE_NAMES for row in rows))
        lint(data)
    return data


def check_only(args):
    """答えのない問いの番号を返す。質問している途中なので、エラーにしない"""
    glossary = load_glossary(find_base(args.base, args.repo.resolve()))
    data = load_checked(args, glossary, allow_unanswered=True)
    return [] if errors else [q["番号"] for q in unanswered_of(questions_of(data))]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("content", type=Path)
    parser.add_argument("output", type=Path, nargs="?")
    parser.add_argument("--repo", type=Path)
    parser.add_argument("--base", type=Path, help="onboarding のJSONかHTML。省くと .ai/docs/ から探す")
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--worktree", action="store_true", help="「コミット」の時点でなく、今のファイルと照らす。「コミット」が架空の値の見本で使う")
    parser.add_argument("--check", action="store_true", help="HTMLを作らず、問題をJSONで出す")
    parser.add_argument("--reflected", nargs="*", default=[ALL], metavar="Q番号", help="変更をテスト観点に反映し終えた番号。ほかの番号は、前の控えを残す")
    parser.add_argument("--affected", metavar="Q番号")
    args = parser.parse_args()

    if args.affected:
        data = json.loads(args.content.read_text(encoding="utf-8"))
        STRUCTURE(data, "全体")
        stop_if_errors()
        check_questions(questions_of(data))
        stop_if_errors()
        print_affected(data, args.affected)
        return
    if args.check:
        if not args.repo:
            parser.error("検査には --repo が要る")
        print_check(lambda: check_only(args))
    if not args.output or not args.repo:
        parser.error("HTMLを作るには、出力先と --repo が要る")
    glossary = load_glossary(find_base(args.base, args.repo.resolve()))
    data = load_checked(args, glossary)
    stop_if_errors()
    errors.extend(f"--reflected: 仕様に {number} がない" for number in unknown_numbers(data, args.reflected))
    stop_if_errors()
    warnings.extend(changed_warnings(code_of(data, args), [PLACE.match(value)[1] for value in evidence_of(data)]))
    if warnings:
        print(f"警告 {len(warnings)}件:", *(f"- {w}" for w in warnings), sep="\n")
    if args.serve:
        serve(args.content, lambda data, token: render(data, glossary, token))
        data = load_checked(args, glossary)
        stop_if_errors()
    args.output.write_text(render(data, glossary), encoding="utf-8")
    used = {name for test in data["テスト観点"] for name in test["もと"]}
    record_answers(args.content, data, "テスト観点", used, args.reflected)
    print(f"{args.output} を作成")
    if unchosen(data):
        print("まだ選んでいないテスト観点:", *unchosen(data))


if __name__ == "__main__":
    main()
