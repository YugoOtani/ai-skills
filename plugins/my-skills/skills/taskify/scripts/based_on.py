"""成果物を作ったときの、仕様の答えの控え。あとで答えが変わったら、古いとわかる
spec-qa、taskify、plan-impl に同じものを置く。1つを直したら、ほかも直す"""
import json, os
from pathlib import Path

SPEC_FOLDER = Path(".ai/docs/specs")
NOTE_FOLDER = Path("ui/based-on")


def note_path(spec_path):
    """仕様が決まった置き場になければ None。見本や試しのビルドでは控えを残さない"""
    folder = spec_path.resolve().parent
    if folder.parts[-len(SPEC_FOLDER.parts):] != SPEC_FOLDER.parts:
        return None
    ai_folder = folder.parent.parent
    return ai_folder / NOTE_FOLDER / f"{spec_path.stem}.json"


def read_notes(path):
    """壊れた控えは、ないものとして作り直す"""
    try:
        notes = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return notes if isinstance(notes, dict) else {}


def record_answers(spec_path, spec, screen, used):
    """screen(テスト観点、タスク、計画)が使っている番号の、今の答えを控える"""
    path = note_path(spec_path)
    if not path:
        return
    answers = {q["番号"]: q["答え"] for q in spec["仕様"] if q["番号"] in used and "答え" in q}
    notes = {**read_notes(path), screen: answers}
    path.parent.mkdir(parents=True, exist_ok=True)
    draft = path.with_name(path.name + ".tmp")
    draft.write_text(json.dumps(notes, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(draft, path)
