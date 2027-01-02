"""成果物を作ったときの、仕様の答えの控え。あとで答えが変わったら、古いとわかる
spec-qa、taskify、plan-impl に同じものを置く。1つを直したら、ほかも直す"""
import json, os
from pathlib import Path

SPEC_FOLDER = Path(".ai/docs/specs")
NOTE_FOLDER = Path("ui/based-on")
ALL = "全部"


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


def unknown_numbers(spec, reflected):
    """反映し終えたと渡された番号のうち、仕様にないもの"""
    known = {q["番号"] for q in spec["仕様"]} | {ALL}
    return [number for number in reflected if number not in known]


def merged_answers(before, now, used, reflected):
    """反映し終えた番号と、新しく使い始めた番号だけを今の答えにする。ほかは前の控えのまま残す"""
    kept = {} if ALL in reflected else {number: answer for number, answer in before.items() if number in used and number not in reflected}
    return {**{number: answer for number, answer in now.items() if number in used}, **kept}


def record_answers(spec_path, spec, screen, used, reflected=(ALL,)):
    """screen(テスト観点、タスク、計画)が使っている番号の答えを控える。reflected は、仕様の変更を反映し終えた番号"""
    path = note_path(spec_path)
    if not path:
        return
    notes, now = read_notes(path), {q["番号"]: q["答え"] for q in spec["仕様"] if "答え" in q}
    before = notes.get(screen)
    notes[screen] = merged_answers(before if isinstance(before, dict) else {}, now, used, reflected)
    path.parent.mkdir(parents=True, exist_ok=True)
    draft = path.with_name(path.name + ".tmp")
    draft.write_text(json.dumps(notes, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(draft, path)
