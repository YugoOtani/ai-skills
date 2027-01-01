"""図のデータ(scenes.json)を、作業場所のコードと照らし合わせる"""
import re, subprocess
from collections import Counter
from functools import cache

SCENES = "scenes.json"
STEPS = "plan-steps"
LONG_LABEL = 18  # 図の矢印に収まる長さ
LONG_NAME = 12  # 拡張の一覧の幅に収まる長さ
MANY_ACTORS = 6
STARTS_CLOSED, ENDS_OPEN = re.compile(r"^\s*[)\]}]"), re.compile(r"[{:(\[]\s*$")
TEST_FILE = re.compile(r"(^|/)(tests?|spec|__tests__)/|[._-](test|spec)\.|(^|/)test_")


@cache  # 手順と場所の組み合わせごとに、同じファイルを何度も読むため
def show(work, revision, path):
    """その時点のファイル。なければ None"""
    done = subprocess.run(["git", "-C", str(work), "show", f"{revision}:{path}"], capture_output=True)
    return None if done.returncode else done.stdout


def lines_of(work, revision, path):
    raw = show(work, revision, path)
    return None if raw is None else raw.decode("utf-8", errors="replace").splitlines()


# ---- コードのまとまり ----
def find_block(lines, head):
    """先頭の行から、字下げで終わりを決める。(開始, 終了) を1始まりで返す"""
    found = [i for i, line in enumerate(lines or []) if line.strip() == head.strip()]
    if len(found) != 1:
        return None
    start = end = found[0]
    indent = len(lines[start]) - len(lines[start].lstrip())
    for i in range(start + 1, len(lines)):
        line = lines[i]
        if not line.strip():
            continue
        depth = len(line) - len(line.lstrip())
        closing = depth == indent and (STARTS_CLOSED.match(line) or line.strip().startswith("end"))
        if depth <= indent and not closing:
            break
        end = i
        if closing and not ENDS_OPEN.search(line):
            break
    return start + 1, end + 1


def changed_lines(file):
    """手順のあとのファイルで、変わった行。消した行は、消えた位置で表す"""
    position, found = 0, set()
    for kind, number, _ in file["行"]:
        if kind == "+":
            found.add(number)
        if kind == "-":
            found.add(position + 1)
        if kind in "+ ":
            position = number
    return found


def steps_in(work, steps, place):
    """そのまとまりの中を変えた手順。手順ごとに、その時点のコードで調べる"""
    hits = []
    for step in steps:
        file = next((f for f in step["ファイル"] if f["ファイル"] == place["ファイル"]), None)
        block = file and find_block(lines_of(work, step["コミット"], place["ファイル"]), place["先頭"])
        if block and any(block[0] <= n <= block[1] for n in changed_lines(file)):
            hits.append(step["番号"])
    return hits


# ---- 図の検査 ----
PLACE = {"ファイル", "先頭"}
SHAPES = {
    "型": ({"名前", "説明"} | PLACE, set()),
    "場面": ({"場面", "登場", "手順"}, {"短い名"}),
    "呼び出し": ({"から", "へ", "すること"} | PLACE, {"型"}),
}


def check_shape(kind, value, where, problems):
    required, optional = SHAPES[kind]
    if not isinstance(value, dict) or not required <= set(value) <= required | optional:
        problems.append(f"{where}: 項目は {'、'.join(sorted(required))}" + (f"(任意: {'、'.join(optional)})" if optional else ""))
        return False
    return True


def check_place(work, place, where, problems):
    lines = lines_of(work, STEPS, place["ファイル"])
    if lines is None:
        problems.append(f"{where}: {place['ファイル']} がない")
    elif not find_block(lines, place["先頭"]):
        count = sum(line.strip() == place["先頭"].strip() for line in lines)
        problems.append(f"{where}: 先頭の行が{count}か所にある。1か所に決まる行を書く「{place['先頭']}」")


def check_scenes(work, scenes, steps):
    """(問題, 警告)"""
    problems, warnings = [], []
    if not isinstance(scenes, dict) or set(scenes) != {"型", "場面"}:
        return [f"{SCENES}: 項目は「型」と「場面」"], []
    types = [x for x in scenes["型"] if check_shape("型", x, "型", problems)]
    names = {x["名前"] for x in types}
    for x in types:
        check_place(work, x, f"型「{x['名前']}」", problems)
    for scene in scenes["場面"]:
        if check_shape("場面", scene, "場面", problems):
            check_scene(work, scene, names, problems, warnings)
    if not problems:
        warnings.extend(repeated_names(scenes["場面"]))
        warnings.extend(missing_steps(work, scenes, steps))
    return problems, warnings


def repeated_names(scenes):
    names = Counter(scene["短い名"] for scene in scenes if "短い名" in scene)
    return [f"短い名「{name}」が{times}つの場面にある" for name, times in names.items() if times > 1]


def missing_steps(work, scenes, steps):
    """図のどこにも出てこない手順。テストだけの手順は、出てこなくてよい"""
    places = [*scenes["型"], *(call for scene in scenes["場面"] for call in scene["手順"])]
    drawn = {number for place in places for number in steps_in(work, steps, place)}
    left = [step for step in steps if step["番号"] not in drawn and not all(TEST_FILE.search(file["ファイル"]) for file in step["ファイル"])]
    return [f"手順{step['番号']}「{step['変更内容']}」が、型にも場面にも出てこない" for step in left]


def check_scene(work, scene, types, problems, warnings):
    title, short = scene["場面"], scene.get("短い名")
    if short is not None and (not isinstance(short, str) or not short.strip()):
        problems.append(f"場面「{title}」: 短い名は、空でない文字列にする")
    elif short and len(short) > LONG_NAME:
        warnings.append(f"場面「{title}」: 短い名が{len(short)}字(目安{LONG_NAME}字まで)")
    if len(scene["登場"]) > MANY_ACTORS:
        warnings.append(f"場面「{title}」: 登場が{len(scene['登場'])}(目安{MANY_ACTORS}まで)")
    seen = {scene["登場"][0]} if scene["登場"] else set()
    for number, call in enumerate(scene["手順"], 1):
        where = f"場面「{title}」の{number}番目"
        if not check_shape("呼び出し", call, where, problems):
            continue
        problems.extend(f"{where}: 「{call[side]}」が登場にない" for side in ("から", "へ") if call[side] not in scene["登場"])
        if call["から"] not in seen:
            problems.append(f"{where}: 「{call['から']}」は、まだ呼ばれていない")
        seen.add(call["へ"])
        problems.extend(f"{where}: 「{name}」が型にない" for name in call.get("型", []) if name not in types)
        check_place(work, call, where, problems)
        if len(call["すること"]) > LONG_LABEL:
            warnings.append(f"{where}: すること が{len(call['すること'])}字(目安{LONG_LABEL}字まで)")
