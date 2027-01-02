#!/usr/bin/env python3
"""コメントへの返事と、残す質問を .ai/ui/ に書く。リポジトリの中で動かす
  desk.py comments 機能              未対応のコメントをJSONで出す
  desk.py reply    機能 < 返事.json  返事を付ける   [{"番号": 3, "返事": "…", "場所": {…}}]
  desk.py keep     機能 < 質問.json  質問と答えを残す [{"場所": "仕様 Q4", "文": "…", "問い": "…", "答え": "…"}]
  desk.py build    機能 仕様|タスク  検査してHTMLを作り直す
                                     仕様に --reflected Q3 Q5 か 全部 を付けると、反映し終えた番号の答えの控えを新しくする
  desk.py build    リポジトリの解説
  desk.py check    機能              コメントと残した質問の形を確かめる
「機能」は .ai/docs/specs/ などのファイル名。解説の分は「リポジトリの解説」"""
import argparse, json, os, re, subprocess, sys
from pathlib import Path

REPOSITORY = "リポジトリの解説"
OPEN, REPLIED, CLOSED = "未対応", "返事あり", "閉じた"
PERSON, AI = "本人", "AI"
CODE, PLAN_CODE, PLAN = "コード", "計画の差分", "計画"
SPEC_SCREENS = {"仕様", "テスト観点"}
NOTE_FIELDS = ("場所", "文", "問い", "答え")
SKILLS = Path(__file__).resolve().parents[2]
BUILDS = {"仕様": ("spec-qa/scripts/build_spec.py", "specs"), "タスク": ("taskify/scripts/build_tasks.py", "tasks")}
TERM = re.compile(r"\[\[([^\]|]+)(?:\|[^\]]*)?\]\]")
DOCUMENT_PLACE = re.compile(r"([^ 「]+)(?:「(.+)」の)?(?: (.*))?")
VIEWPOINT_KEY = re.compile(r"(\d+)番")
CODE_PLACE = re.compile(r"^(計画の )?(.+?):(\d+)(?:-(\d+))?$")


class Refused(Exception):
    """書かずに止める"""


# ---- ファイル ----
def find_ai_folder():
    here = Path.cwd().resolve()
    found = next((folder / ".ai" for folder in (here, *here.parents) if (folder / ".ai").is_dir()), None)
    if not found:
        raise Refused(".ai/ がない。リポジトリの中で動かす")
    return found


def read_json(path, default=None):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError as error:
        raise Refused(f"{path} をJSONとして読めない: {error}")


def read_list(path):
    items = read_json(path, [])
    if not isinstance(items, list):
        raise Refused(f"{path} がリストでない")
    return items


def write_json(path, data):
    """書きかけを拡張に読まれないように、できてから置き換える"""
    path.parent.mkdir(parents=True, exist_ok=True)
    draft = path.with_name(path.name + ".tmp")
    draft.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(draft, path)


def read_input():
    try:
        items = json.load(sys.stdin)
    except ValueError as error:
        raise Refused(f"渡されたJSONを読めない: {error}")
    if not isinstance(items, list) or not items or not all(isinstance(item, dict) for item in items):
        raise Refused("1件ずつのオブジェクトを並べた、空でないリストを渡す")
    return items


def require_feature(ai, name):
    places = [ai / f"docs/specs/{name}.json", ai / f"docs/tasks/{name}.json", *plan_folders(ai, name)]
    if name != REPOSITORY and not any(place.exists() for place in places):
        known = sorted({path.stem for path in ai.glob("docs/*/*.json")} | {path.name for path in ai.glob("plans/*")})
        raise Refused(f"機能「{name}」がない。ある名前: {'、'.join(known)}")


def plan_folders(ai, name):
    """末尾の数字は、作り直した計画の印"""
    numbered = re.compile(re.escape(name) + r"(-\d+)?")
    return [folder for folder in sorted(ai.glob("plans/*")) if numbered.fullmatch(folder.name)]


# ---- 場所の文が、今もあるか ----
def plain(text):
    return re.sub(r"[\s`]", "", TERM.sub(r"\1", text))


def strings_in(value):
    if isinstance(value, str):
        return [value]
    children = value.values() if isinstance(value, dict) else value if isinstance(value, list) else []
    return [text for child in children for text in strings_in(child)]


def sources_of(ai, name, screen):
    if name == REPOSITORY:
        return [ai / "docs/onboarding.json"]
    if screen in (PLAN, PLAN_CODE):
        return [folder / file for folder in plan_folders(ai, name) for file in ("plan.json", "scenes.json")]
    return [ai / f"docs/{'specs' if screen in SPEC_SCREENS else 'tasks'}/{name}.json"]


def narrow(data, screen, child, key):
    """同じ言葉がほかの問いや場面にもあるので、付いていた画面と項目の中だけにする"""
    part = data.get(screen, data) if isinstance(data, dict) else data
    if not isinstance(part, list):
        return part
    order = VIEWPOINT_KEY.fullmatch(key)
    if screen == "テスト観点" and order:
        return part[int(order[1]) - 1:int(order[1])]
    if child is not None:
        return [item for item in part if child in (item.get("場面"), item.get("見出し"))]
    return [item for item in part if isinstance(item, dict) and item.get("番号") == key] if screen == "仕様" and key else part


def is_in_document(ai, name, screen, text, child=None, key=""):
    parts = [narrow(read_json(source, {}), screen, child, key) for source in sources_of(ai, name, screen)]
    texts = [plain(found) for found in strings_in(parts)]
    return bool(plain(text)) and any(plain(text) in found for found in texts)


def is_in_code(ai, file, start, text):
    """文が、その行から始まっているか"""
    path = ai.parent / file
    if not path.is_file():
        return False
    wanted = [line.strip() for line in text.strip().splitlines()]
    lines = [line.strip() for line in path.read_text(encoding="utf-8", errors="replace").splitlines()]
    return bool(wanted) and lines[start - 1:start - 1 + len(wanted)] == wanted


def is_in_plan_code(ai, name, text):
    diffs = "\n".join(text for source in sources_of(ai, name, PLAN_CODE) for text in strings_in(read_json(source, {})))
    lines = {line[1:].strip() for line in diffs.splitlines() if line}
    return all(line.strip() in lines for line in text.strip().splitlines())


def exists(ai, name, place):
    screen, text = place.get("画面"), place.get("文", "")
    if screen == CODE:
        return is_in_code(ai, place["ファイル"], place["行"][0], text)
    if screen == PLAN_CODE:
        return is_in_plan_code(ai, name, text)
    return is_in_document(ai, name, screen, text, place.get("項目"), place["キー"])


# ---- コメント ----
def place_problem(place):
    if not isinstance(place, dict) or not all(isinstance(place.get(key), str) for key in ("画面", "文")):
        return "場所に「画面」と「文」が要る"
    if place["画面"] not in (CODE, PLAN_CODE):
        return None if isinstance(place.get("キー"), str) else "場所に「キー」が要る"
    lines = place.get("行")
    is_range = isinstance(lines, list) and len(lines) == 2 and all(type(line) is int for line in lines) and 1 <= lines[0] <= lines[1]
    return None if isinstance(place.get("ファイル"), str) and is_range else "場所に「ファイル」と「行」([開始, 終了])が要る"


def comment_problem(comment):
    if not isinstance(comment, dict) or type(comment.get("番号")) is not int:
        return "「番号」がない"
    talk = comment.get("やりとり")
    is_talk = isinstance(talk, list) and talk and all(isinstance(one, dict) and one.get("だれ") in (PERSON, AI) and isinstance(one.get("文"), str) for one in talk)
    if not is_talk:
        return "「やりとり」の形が違う"
    if comment.get("状態") not in (OPEN, REPLIED, CLOSED):
        return f"状態「{comment.get('状態')}」はない"
    return place_problem(comment.get("場所"))


def read_comments(path):
    comments = read_list(path)
    problems = [f"{index + 1}件目: {problem}" for index, problem in enumerate(map(comment_problem, comments)) if problem]
    if problems:
        raise Refused(f"{path}\n" + "\n".join(problems))
    return comments


def new_place(ai, name, number, old, answer):
    """直したあとの文に付け直す。文ごと消したときだけ、null で元のまま残す"""
    if "場所" in answer and answer["場所"] is None:
        return old
    place = {**old, **answer.get("場所", {})}
    problem = place_problem(place)
    if problem:
        raise Refused(f"{number}番: {problem}")
    if not exists(ai, name, place):
        raise Refused(f"{number}番: 「{place['文']}」が見つからない。「場所」に今の文(コードなら「行」も)を書く。文を消したなら null にする")
    return place


def reply_to(ai, name, comments, answer):
    number, text = answer.get("番号"), answer.get("返事")
    comment = next((one for one in comments if one["番号"] == number), None)
    if not comment:
        raise Refused(f"{number}番のコメントがない")
    if comment["状態"] != OPEN:
        raise Refused(f"{number}番は「{comment['状態']}」なので、返事を付けない")
    if not isinstance(text, str) or not text.strip():
        raise Refused(f"{number}番の「返事」がない")
    return {**comment, "場所": new_place(ai, name, number, comment["場所"], answer), "やりとり": [*comment["やりとり"], {"だれ": AI, "文": text}], "状態": REPLIED}


def show_comments(ai, args):
    comments = read_comments(ai / f"ui/comments/{args.name}.json")
    waiting = [{key: value for key, value in comment.items() if key != "状態"} for comment in comments if comment["状態"] == OPEN]
    print(json.dumps(waiting, ensure_ascii=False, indent=1))


def reply(ai, args):
    path = ai / f"ui/comments/{args.name}.json"
    answers = read_input()
    comments = read_comments(path)
    replied = {answer.get("番号"): reply_to(ai, args.name, comments, answer) for answer in answers}
    write_json(path, [replied.get(comment["番号"], comment) for comment in comments])
    print(f"{len(replied)}件に返事を付けた")


# ---- 残す質問 ----
def note_problem(note):
    if not isinstance(note, dict):
        return "オブジェクトでない"
    missing = [field for field in NOTE_FIELDS if not isinstance(note.get(field), str) or not note[field].strip()]
    extra = sorted(set(note) - set(NOTE_FIELDS))
    return f"{'、'.join(missing)} がない" if missing else f"{'、'.join(extra)} は書けない" if extra else None


def is_note_there(ai, name, note):
    place = note["場所"].removeprefix(f"{name} の")
    code = CODE_PLACE.match(place)
    if code and code[1]:
        return is_in_plan_code(ai, name, note["文"])
    if code:
        return is_in_code(ai, code[2], int(code[3]), note["文"])
    found = DOCUMENT_PLACE.fullmatch(place)
    return bool(found) and is_in_document(ai, name, found[1], note["文"], found[2], found[3] or "")


def keep(ai, args):
    path = ai / f"ui/notes/{args.name}.json"
    notes = read_input()
    for index, note in enumerate(notes):
        problem = note_problem(note)
        if problem:
            raise Refused(f"{index + 1}件目: {problem}")
        if not is_note_there(ai, args.name, note):
            raise Refused(f"{index + 1}件目: 「{note['文']}」が {note['場所']} にない。今の文を、省かずに写す")
    write_json(path, read_list(path) + notes)
    print(f"{len(notes)}件を残した")


# ---- 検査とビルド ----
def check(ai, args):
    read_comments(ai / f"ui/comments/{args.name}.json")
    problems = [f"{index + 1}件目: {problem}" for index, problem in enumerate(map(note_problem, read_list(ai / f"ui/notes/{args.name}.json"))) if problem]
    if problems:
        raise Refused("残した質問\n" + "\n".join(problems))
    print("問題なし")


def build_command(ai, args):
    if args.reflected and args.kind != "仕様":
        raise Refused("--reflected は、仕様のビルドにだけ付ける")
    if args.name == REPOSITORY:
        script, content = "onboarding/scripts/build.py", ai / "docs/onboarding.json"
    elif args.kind:
        script, folder = BUILDS[args.kind]
        content = ai / f"docs/{folder}/{args.name}.json"
    else:
        raise Refused("仕様かタスクのどちらかを付ける")
    options = ["--reflected", *args.reflected] if args.kind == "仕様" else []
    return [sys.executable, "-B", str(SKILLS / script), str(content), str(content.with_suffix(".html")), "--repo", str(ai.parent), *options]


def build(ai, args):
    """タスクの文を直しただけで答えの控えが新しくなると、古い印が消える。控えは前のまま戻す"""
    command = build_command(ai, args)
    notes = ai / f"ui/based-on/{args.name}.json"
    before = read_json(notes)
    done = subprocess.run(command)
    if args.kind == "タスク" and before is not None and done.returncode == 0:
        write_json(notes, before)
    return done.returncode


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(required=True, metavar="操作")
    for name, action in {"comments": show_comments, "reply": reply, "keep": keep, "build": build, "check": check}.items():
        command = commands.add_parser(name)
        command.add_argument("name", metavar="機能")
        command.set_defaults(run=action, kind=None)
        if name == "build":
            command.add_argument("kind", nargs="?", choices=BUILDS)
            command.add_argument("--reflected", nargs="*", default=[], metavar="番号", help="変更をテスト観点に反映し終えた仕様の番号か、全部")
    args = parser.parse_args()
    try:
        ai = find_ai_folder()
        require_feature(ai, args.name)
        sys.exit(args.run(ai, args))
    except Refused as refused:
        sys.exit(str(refused))


if __name__ == "__main__":
    main()
