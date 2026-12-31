"""計画と図を読み、画面に出す形にする"""
import hashlib, json, os, sys

from paths import PLAN_IMPL

sys.path.insert(0, str(PLAN_IMPL / "scripts"))
import plan as plan_impl
from scenes import SCENES, STEPS, check_scenes, find_block, lines_of, show, steps_in

REST = "図にない変更"


def read_json(path, default=None):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else default


def write_json(path, data):
    draft = path.with_name(path.name + ".tmp")
    draft.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(draft, path)


# ---- 手順 ----
def key_of(step):
    """中身が変わったら変わる印。行番号のずれでは変わらない"""
    rows = [[file["ファイル"], kind, text] for file in step["ファイル"] for kind, _, text in file["行"] if kind in "+-"]
    return hashlib.sha256(json.dumps([step["変更内容"], rows], ensure_ascii=False).encode()).hexdigest()[:12]


def load_steps(plan):
    steps = read_json(plan / "plan.json")["手順"]
    for step in steps:
        step["ファイル"] = plan_impl.read_rows(step["差分"])
        step["印"] = key_of(step)
    return steps


# ---- 画面のデータ ----
def with_code(work, steps, item):
    lines = lines_of(work, STEPS, item["ファイル"])
    start, end = find_block(lines, item["先頭"])
    return {**item, "開始": start, "コード": lines[start - 1:end], "関係する手順": steps_in(work, steps, item)}


def load_scenes(plan, work, steps):
    """(図のデータ, 図を出せない理由)。計画だけ先にできているときや、図が古いときは、図なしで読めるようにする"""
    scenes = read_json(plan / SCENES)
    if scenes is None:
        return {"型": [], "場面": []}, []
    problems, _ = check_scenes(work, scenes, steps)
    return ({"型": [], "場面": []} if problems else scenes), problems


def load_view(plan, work, spec):
    steps = load_steps(plan)
    scenes, problems = load_scenes(plan, work, steps)
    types = [with_code(work, steps, x) for x in scenes["型"]]
    views = [{**scene, "手順": [with_code(work, steps, call) for call in scene["手順"]]} for scene in scenes["場面"]]
    groups = group_steps(steps, types, views)
    answers = {q["番号"]: [q["問い"], q.get("答え", "")] for q in (read_json(spec) or {"仕様": []})["仕様"]} if spec else {}
    fields = ("番号", "変更内容", "仕様", "前提", "文", "ファイル", "印", "コミット")
    shown = [{**{name: steps[n - 1][name] for name in fields if name in steps[n - 1]}, "まとまり": name} for name, numbers in groups for n in numbers]
    renumber(shown, types + [call for scene in views for call in scene["手順"]])
    return {"機能": read_json(plan / "plan.json")["機能"], "作業場所": str(work), "手順": shown, "型": types, "場面": views, "仕様": answers, "図の問題": problems}


def group_steps(steps, types, views):
    """読む順。型、場面ごとに図の上から、図にないもの。同じ呼び出しの中は計画の順"""
    left = [step["番号"] for step in steps]
    groups = []
    for name, items in [("型", types), *((scene["場面"], scene["手順"]) for scene in views)]:
        numbers = list(dict.fromkeys(n for item in items for n in item["関係する手順"] if n in left))
        left = [n for n in left if n not in numbers]
        groups.append((name, numbers))
    return [*groups, (REST, left)]


def renumber(shown, items):
    """画面では、読む順に番号を振り直す"""
    numbers = {step["番号"]: i for i, step in enumerate(shown, 1)}
    for step in shown:
        step["番号"] = numbers[step["番号"]]
    for item in items:
        item["関係する手順"] = sorted(numbers[n] for n in item["関係する手順"])
