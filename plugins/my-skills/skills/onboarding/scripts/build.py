#!/usr/bin/env python3
"""土台編のJSONをHTMLにする。
エラー(HTMLを作らない): 決めた構造にない項目、実在しないパス、用語集にない語
警告(HTMLは作る): 個数や長さが目安を超えている、図の配置が見づらい
使い方:
  build.py onboarding.json onboarding.html [--repo リポジトリ]
  build.py onboarding.json --check [--repo リポジトリ]    HTMLを作らず、問題をJSONで出す"""
import argparse, html, json, re, sys
from collections import Counter
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parent.parent / "assets" / "template.html"
LINT = json.loads((TEMPLATE.parent / "lint.json").read_text(encoding="utf-8"))
SKIP_DIRS = {".git", "target", "node_modules", "dist", "build", "vendor", ".venv"}
MAX_SOURCE_BYTES = 1_000_000
CODE = re.compile(r"`([^`]+)`")
TERM = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")

errors, warnings = [], []


# ---- 構造。ここに書いた項目だけを許す ----
def text(value, where):
    if not isinstance(value, str):
        errors.append(f"{where}: 文字列ではない")


def number(value, where):
    if not isinstance(value, int) or value < 1:
        errors.append(f"{where}: 1以上の整数ではない")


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


def row(*columns, optional=0):
    """決まった並びのリスト。末尾の optional 個は省ける"""
    def check(value, where):
        if not isinstance(value, list) or not len(columns) - optional <= len(value) <= len(columns):
            errors.append(f"{where}: 並びの数が違う")
            return
        for column, child in zip(columns, value):
            column(child, where)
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


LEVEL = one_of("高", "中", "低")
ARROWS = many(row(text, text, text))
BOXES = many(row(text, number, number))
FILE = {"名前": text, "説明": text, "重要度": LEVEL}
KIND = {"種類": text}
FIGURES = {
    "コンポーネント図": fields({**KIND, "箱": BOXES, "矢印": ARROWS}),
    "シーケンス図": fields({**KIND, "場面": text, "登場": many(text), "手順": ARROWS}),
    "状態遷移図": fields({**KIND, "対象": text, "箱": BOXES, "矢印": ARROWS}),
    "クラス図": fields({**KIND, "箱": many(row(text, number, number, many(text), optional=1)), "矢印": ARROWS}),
    "アクティビティ図": fields({**KIND, "箱": BOXES, "矢印": ARROWS}),
}
FIGURE_COUNT = 2


def tree_node(value, where):
    fields(FILE, {"中身": many(tree_node)})(value, where)


def figures(value, where):
    many(lambda figure, at: figure_kind(figure, at))(value, where)
    if isinstance(value, list) and len(value) != FIGURE_COUNT:
        errors.append(f"{where}: 図は{FIGURE_COUNT}つ選ぶ")


def figure_kind(figure, where):
    kind = figure.get("種類") if isinstance(figure, dict) else None
    one_of(*FIGURES)(kind, f"{where}.種類")
    if kind in FIGURES:
        FIGURES[kind](figure, where)


STRUCTURE = fields({
    "名前": text,
    "コミット": text,
    "何をする道具か": fields({
        "一言": text,
        "人と外部": many(fields({"名前": text, "種類": one_of("人", "外部"), "段": number, "列": number})),
        "部品": many(fields({"名前": text, "段": number, "列": number})),
        "矢印": ARROWS,
    }),
    "前提知識": many(fields({"問い": text, "答え": text})),
    "用語集": fields({"ドメインの用語": many(row(text, text)), "コードに出る名前": many(row(text, text))}),
    "アプリ以外のファイル": many(fields({"役割": text, "ファイル": many(fields(FILE))})),
    "UML": figures,
    "ソースファイル": fields({"場所": text, "ツリー": many(tree_node)}),
})


# ---- データの取り出し ----
def walk(nodes, base="", depth=1):
    """(パス, 項目, 深さ) を上から順に返す"""
    for node in nodes:
        path = base + node["名前"]
        yield path, node, depth
        yield from walk(node.get("中身", []), path, depth + 1)


def other_files(data):
    return [item for group in data["アプリ以外のファイル"] for item in group["ファイル"]]


def glossary_rows(data):
    return [row for rows in data["用語集"].values() for row in rows]


def page_texts(data):
    """ページごとの本文。用語の確認に使う"""
    tree = [node["説明"] for _, node, _ in walk(data["ソースファイル"]["ツリー"])]
    return {
        "前提知識": [x[key] for x in data["前提知識"] for key in ("問い", "答え")],
        "アプリ以外のファイル": [item["説明"] for item in other_files(data)],
        "ソースファイル": tree,
    }


def graph_of(figure):
    """(場所の表, 矢印)。シーケンス図は場所を持たない"""
    if figure["種類"] == "シーケンス図":
        return {name: None for name in figure["登場"]}, figure["手順"]
    return {box[0]: (box[1], box[2]) for box in figure["箱"]}, figure["矢印"]


def tool_graph(tool):
    return {n["名前"]: (n["段"], n["列"]) for n in tool["人と外部"] + tool["部品"]}, tool["矢印"]


# ---- エラー ----
def check_arrows(where, places, arrows):
    errors.extend(f"{where}: 矢印の「{name}」が図にない" for a, b, _ in arrows for name in (a, b) if name not in places)
    doubled = [place for place, count in Counter(p for p in places.values() if p).items() if count > 1]
    errors.extend(f"{where}: 段{r}・列{c} に2つの箱がある" for r, c in doubled)


def check_terms(data):
    names = {CODE.sub(r"\1", row[0]) for row in glossary_rows(data)}
    files = {node["名前"] for _, node, _ in walk(data["ソースファイル"]["ツリー"])} | {item["名前"] for item in other_files(data)}
    used = set()
    for page, texts in page_texts(data).items():
        joined = "\n".join(texts)
        noted = {CODE.sub(r"\1", word) for word, note in TERM.findall(joined) if note}
        words = {word for word, note in TERM.findall(joined) if not note}
        codes = {word for word in CODE.findall(joined) if word not in noted | files}
        errors.extend(f"{page}: 「{word}」が用語集にない。用語集に足すか、[[{word}|説明]] で注釈にする" for word in sorted((words | codes) - names))
        used |= words | codes
    warnings.extend(f"用語集: 「{name}」は、どのページでもリンクされていない" for name in sorted(names - used))


def check_paths(data, repo):
    base = data["ソースファイル"]["場所"]
    paths = [path for path, _, _ in walk(data["ソースファイル"]["ツリー"], base)] + [item["名前"] for item in other_files(data)]
    for path in dict.fromkeys(paths):
        exists = (repo / path).is_dir() if path.endswith("/") else (repo / path).is_file()
        if not exists:
            errors.append(f"パス: {path} がない(フォルダは末尾に / を付ける)")


def read_sources(repo):
    for path in repo.rglob("*"):
        hidden = SKIP_DIRS & set(path.relative_to(repo).parts)
        if not hidden and not path.is_symlink() and path.is_file() and path.stat().st_size <= MAX_SOURCE_BYTES:
            yield path.read_text(encoding="utf-8", errors="ignore")


def check_code_names(data, repo):
    missing = {CODE.sub(r"\1", name) for name, _ in data["用語集"]["コードに出る名前"]}
    for source in read_sources(repo):
        missing = {name for name in missing if name not in source}
    errors.extend(f"用語集: 「{name}」はリポジトリに出てこない" for name in sorted(missing))


# ---- 警告 ----
def count(where, items, key):
    if len(items) > LINT["個数"][key]:
        warnings.append(f"{where}: {key}が{len(items)}個(目安{LINT['個数'][key]}個まで)")


def length(where, value, key):
    shown = TERM.sub(r"\1", value).replace("`", "")
    if len(shown) > LINT["字数"][key]:
        warnings.append(f"{where}: {key}が{len(shown)}字(目安{LINT['字数'][key]}字まで)「{shown[:20]}…」")


def lint_crossing(where, places, arrows):
    """同じ段・同じ列で、間の箱を突き抜ける矢印を探す"""
    for a, b, _ in arrows:
        (r1, c1), (r2, c2) = places[a], places[b]
        for name, (r, c) in places.items():
            same_row = r == r1 == r2 and min(c1, c2) < c < max(c1, c2)
            same_column = c == c1 == c2 and min(r1, r2) < r < max(r1, r2)
            if same_row or same_column:
                warnings.append(f"{where}: 「{a}」→「{b}」の矢印が「{name}」と重なる。段か列を変える")


def lint_graph(where, places, arrows):
    for _, _, label in arrows:
        length(where, label, "矢印の説明")
    if all(places.values()):
        lint_crossing(where, places, arrows)
        if max(column for _, column in places.values()) > LINT["個数"]["図の列"]:
            warnings.append(f"{where}: 列が多い(目安{LINT['個数']['図の列']}列まで)")


def lint_tool(tool):
    length("何をする道具か", tool["一言"], "一言")
    count("何をする道具か", tool["人と外部"], "人と外部")
    count("何をする道具か", tool["部品"], "部品")
    count("何をする道具か", tool["矢印"], "ユースケースの矢印")
    lint_graph("何をする道具か", *tool_graph(tool))


def lint_figure(figure):
    kind = figure["種類"]
    places, arrows = graph_of(figure)
    count(kind, places, f"{kind}の箱")
    count(kind, arrows, f"{kind}の矢印")
    for box in figure.get("箱", []):
        count(f"{kind} {box[0]}", box[3] if len(box) > 3 else [], "クラスの項目")
    lint_graph(kind, places, arrows)


def lint_files(data):
    groups = data["アプリ以外のファイル"]
    count("アプリ以外のファイル", groups, "役割の種類")
    for group in groups:
        count(f"アプリ以外のファイル {group['役割']}", group["ファイル"], "役割ごとのファイル")
    for item in other_files(data):
        length(item["名前"], item["説明"], "説明")


def lint_tree(tree):
    count("ソースファイル", tree, "モジュール")
    for path, node, depth in walk(tree):
        length(path, node["説明"], "説明")
        count(path, node.get("中身", []), "フォルダの中身")
        if depth > LINT["個数"]["ツリーの深さ"]:
            warnings.append(f"{path}: ツリーが深い(目安{LINT['個数']['ツリーの深さ']}段まで)")


def lint(data):
    lint_tool(data["何をする道具か"])
    for x in data["前提知識"]:
        length("前提知識", x["問い"], "問い")
        length("前提知識", x["答え"], "答え")
    count("用語集", glossary_rows(data), "用語")
    for name, meaning in glossary_rows(data):
        length(f"用語集 {name}", meaning, "用語の意味")
    for page, texts in page_texts(data).items():
        count(page, [word for word, note in TERM.findall("\n".join(texts)) if note], "注釈")
    lint_files(data)
    for figure in data["UML"]:
        lint_figure(figure)
    lint_tree(data["ソースファイル"]["ツリー"])


# ---- 出力 ----
def stop_if_errors():
    if errors:
        print("エラー(HTMLは作っていない):", *(f"- {e}" for e in errors), sep="\n")
        sys.exit(1)


def print_check(run):
    """検査の結果をJSONで出す。検査を始められない理由も、エラーとして出す"""
    try:
        run()
    except SystemExit as stop:
        errors.append(str(stop.code))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as problem:
        errors.append(f"読み込めない: {problem}")
    result = {"エラー": list(dict.fromkeys(errors)), "警告": list(dict.fromkeys(warnings))}
    print(json.dumps(result, ensure_ascii=False, indent=1))
    sys.exit(1 if errors else 0)


def render(data):
    shown = {key: value for key, value in data.items() if key != "コミット"}
    parts = {"title": html.escape(data["名前"]), "data": json.dumps(shown, ensure_ascii=False).replace("<", "\\u003c")}
    return re.sub(r"\{\{(title|data)\}\}", lambda m: parts[m[1]], TEMPLATE.read_text(encoding="utf-8"))


def check(data, repo):
    """問題は errors と warnings に入る"""
    STRUCTURE(data, "全体")
    if errors:
        return
    check_arrows("何をする道具か", *tool_graph(data["何をする道具か"]))
    for figure in data["UML"]:
        check_arrows(figure["種類"], *graph_of(figure))
    check_terms(data)
    if repo:
        check_paths(data, repo)
        check_code_names(data, repo)
    if not errors:
        lint(data)


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("content", type=Path)
    parser.add_argument("output", type=Path, nargs="?")
    parser.add_argument("--repo", type=Path, help="省くと、パスと名前が実在するかは確かめない")
    parser.add_argument("--check", action="store_true", help="HTMLを作らず、問題をJSONで出す")
    args = parser.parse_args()
    repo = args.repo.resolve() if args.repo else None
    if args.check:
        print_check(lambda: check(load_json(args.content), repo))
    if not args.output:
        parser.error("HTMLを作るには、出力先が要る")

    data = load_json(args.content)
    check(data, repo)
    stop_if_errors()
    args.output.write_text(render(data), encoding="utf-8")
    print(f"{args.output} を作成")
    if warnings:
        print(f"警告 {len(warnings)}件:", *(f"- {w}" for w in warnings), sep="\n")


if __name__ == "__main__":
    main()
