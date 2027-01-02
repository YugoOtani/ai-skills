"""whyを必ず置く行と、コメントだけの行を、行の形から決める
taskify、plan-impl に同じものを置く。1つを直したら、もう1つも直す"""
import re

HASH_FILES = set("py pyi rb sh bash zsh".split())
SLASH_FILES = set("rs js jsx mjs cjs ts tsx mts cts go java kt kts swift c h cc cpp cxx hpp cs scala dart php".split())
PYTHON = {"py", "pyi"}
GUESS = "推測"
QUESTION = re.compile(r"^Q[1-9]\d*$")
PLACE = re.compile(r"^(.+?):(\d+)-(\d+)$")
COMMIT = re.compile(r"^[0-9a-f]{7,40}$")

WORDS = r"(?:(?:pub(?:\([^)]*\))?|export|default|declare|public|private|protected|internal|static|final|async|unsafe|abstract|readonly|override|open|data|sealed|extern(?:\s+\"\")?)\s+)*"
TYPE = re.compile(rf"^{WORDS}(?:const\s+)?(?:struct|enum|union|interface|class|object|type\s+\w+(?:<.*>)?\s*(?:=\s*\{{|struct\b|interface\b))(?:\b|$)")
DECLARATION = re.compile(
    rf"^{WORDS}(?:(?:const\s+)?(?:struct|enum|union|trait|interface|class|object|impl|type|fn|func|fun|function|def)\b"
    rf"|(?:const|static)\s+(?:mut\s+)?[A-Z][A-Z0-9_]*\b"
    rf"|(?:const|let)\s+\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>)|^[A-Z][A-Z0-9_]+\s*(?::[^=]+)?=(?!=)")
BRANCH = re.compile(
    r"^(?:\}\s*)?(?:else\s+)?(?:if|elif|match|switch|case|while|for|loop|try|except|catch|return|break|continue|raise|throw)\b(?!\s*(?:=(?!=)|:\s*\w+\s*=))"
    r"|(?<![=!<>])=\s*(?:if|match)\b|^let\b.*\belse\s*\{")
IMPORT = re.compile(rf"^{WORDS}(?:use|import|from|package|mod|require|#include|using)\b(?!\s*[=(.])")
DECORATION = re.compile(r"^(?:#!?\[|@\w)")
NUMBER = re.compile(r"(?<![\w.])(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?)")
PLAIN_NUMBERS = {"0", "1", "0.0", "1.0"}
ASSIGN = re.compile(r"^\*?(?P<target>[\w.]+(?:\[.*?\])?[\w.]*)\s*(?P<sign>[-+*/|&^%]|<<|>>|\?\?|\|\||&&|//|\*\*)?=(?![=>])")
ONLY_MARKS = re.compile(r"^[\[\](){}<>;,\s]*$")
OPENERS, CLOSERS = "([{", ")]}"


def extension_of(path):
    return path.rsplit("/", 1)[-1].rsplit(".", 1)[-1].lower()


def is_code(path):
    return extension_of(path) in HASH_FILES | SLASH_FILES


# ---- 文字列とコメントを読み飛ばす ----
def string_start(line, i, kind):
    """(開く文字の長さ, 閉じる文字, 複数行か)。文字列の始まりでなければ None"""
    if kind in PYTHON and line.startswith(('"""', "'''"), i):
        return 3, line[i:i + 3], True
    raw = re.compile(r'b?r(#*)"').match(line, i) if kind == "rs" else None
    if raw and not (i and (line[i - 1].isalnum() or line[i - 1] == "_")):
        return len(raw[0]), '"' + raw[1], True
    if line[i] == '"':
        return 1, '"', kind == "rs"
    if line[i] == "`" and kind in {"js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "go"}:
        return 1, "`", True
    if line[i] == "'":
        # Rustの 'a は、文字ではなくライフタイムのことがある
        is_lifetime = kind == "rs" and not re.compile(r"'(?:\\.[^']*|[^'\\])'").match(line, i)
        return None if is_lifetime else (1, "'", False)
    return None


def string_end(line, i, close):
    while i < len(line):
        if line[i] == "\\" and len(close) in (1, 3) and close != '"#':
            i += 2
        elif line.startswith(close, i):
            return i + len(close)
        else:
            i += 1
    return None


def strip_lines(path, lines):
    """行ごとに (文字列の中身とコメントを除いたコード, コメントだけの行か, 文字列の途中から始まる行か)"""
    kind, hash_marks = extension_of(path), extension_of(path) in HASH_FILES
    waiting, is_document, result = None, False, []
    for line in lines:
        i, code, commented, inside = 0, "", False, waiting is not None
        document_line = is_document and inside
        while i < len(line):
            if waiting:
                end = line.find("*/", i) + 2 if waiting == "*/" and "*/" in line[i:] else None if waiting == "*/" else string_end(line, i, waiting)
                commented = commented or waiting == "*/"
                if end is None:
                    break
                i, waiting = end, None
                continue
            if line.startswith("#" if hash_marks else "//", i) and not (hash_marks and i and not line[i - 1].isspace()):
                commented = True
                break
            if not hash_marks and line.startswith("/*", i):
                commented, waiting, i = True, "*/", i + 2
                continue
            found = string_start(line, i, kind)
            if not found:
                code += line[i]
                i += 1
                continue
            size, close, many_lines = found
            starts_document = kind in PYTHON and size == 3 and not code.strip() and not inside
            end = string_end(line, i + size, close)
            code += "" if starts_document else '""'
            document_line = document_line or starts_document
            if end is None:
                waiting, is_document = (close if many_lines else None), starts_document
                break
            i = end
        result.append((code, not code.strip() and (commented or document_line), inside))
    return result


# ---- 行の種類 ----
def kind_of(text, path, in_type):
    if DECORATION.match(text) or IMPORT.match(text) or ONLY_MARKS.match(text) or text.startswith((".", "?")):
        return None
    if DECLARATION.match(text):
        return "宣言"
    if in_type and not text.startswith(tuple(CLOSERS)):
        return "型の項目"
    if BRANCH.search(text):
        return "分岐"
    if any(found not in PLAIN_NUMBERS for found in NUMBER.findall(text)):
        return "決め打ちの値"
    assigned = ASSIGN.match(text)
    # PythonやRubyの「名前 = 値」は、新しい名前を作る書き方と見分けられない
    if assigned and (extension_of(path) not in HASH_FILES or assigned["sign"] or re.search(r"[.\[]", assigned["target"])):
        return "状態を変える"
    return None


def why_lines(path, lines):
    """{行番号: 種類}。1始まり。コードでないファイルは空"""
    if not is_code(path):
        return {}
    python, found = extension_of(path) in PYTHON, {}
    brackets, head, indents = [], "", []  # brackets は (括弧, 種類)
    for number, (code, is_comment, is_inside) in enumerate(strip_lines(path, lines), 1):
        text = code.strip()
        if not text:
            continue
        # 括弧の途中の行と、文字列の途中から始まる行は、前の行の文の続き
        inner = brackets[-1] if brackets else ("", "")
        continues = is_inside or inner[0] in ("(", "[") and text[0] not in CLOSERS or inner[0] == "{" and (python or inner[1] == "import")
        if not continues:
            indent = len(code) - len(code.lstrip())
            while indents and indents[-1][0] >= indent:
                indents.pop()
            in_type = bool(indents) and indents[-1][1] if python else inner[1] == "type"
            kind = kind_of(text, path, in_type)
            if kind:
                found[number] = kind
            if not DECORATION.match(text):
                head = text
                indents.append((indent, python and bool(re.match(r"class\b", text))))
        for char in text:
            if char in OPENERS:
                brackets.append((char, "import" if IMPORT.match(head) else "type" if TYPE.match(head) else "other"))
            elif char in CLOSERS and brackets:
                brackets.pop()
    return found


def comment_lines(path, lines):
    """コメントだけの行の番号。コードの中の説明文(docstring)も含む"""
    if not is_code(path):
        return set()
    return {number for number, (_, is_comment, _) in enumerate(strip_lines(path, lines), 1) if is_comment and not lines[number - 1].startswith("#!")}


# ---- whyの根拠 ----
def source_problem(source, questions, line_count, has_commit):
    """根拠の書き方と、実在を確かめる。questions が None なら、仕様の番号は確かめない"""
    if source == GUESS:
        return None
    if QUESTION.match(source):
        return None if questions is None or source in questions else f"仕様に {source} がない"
    place = PLACE.match(source)
    if place:
        return None if 1 <= int(place[2]) <= int(place[3]) <= line_count(place[1]) else f"元のコードに {source} がない"
    if COMMIT.match(source):
        return None if has_commit(source) else f"コミット {source} がない"
    return f"もとは Q1、ファイル:開始-終了、コミットの番号、{GUESS} のどれかで書く「{source}」"


def extra_problem(sources):
    """決めた行のほかに足すwhyには、確かな根拠が要る"""
    return None if sources and GUESS not in sources else f"決めた行のほかに足すwhyには、もとに {GUESS} でない根拠が要る"
