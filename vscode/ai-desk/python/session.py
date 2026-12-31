"""レビュー1回分の状態。採用はその場で当て、不採用とコメントは、作り直すときにまとめて裏のAIへ渡す"""
import shutil, subprocess, sys
from pathlib import Path
from threading import RLock, Thread

import ai
from adopt import Conflict, move
from paths import HERE, PLAN_IMPL
from plan_data import SCENES, load_steps, load_view, plan_impl, read_json, write_json

DRAFT = ".plan-review"  # 作り直しの間だけ、写しの中に置く計画
ADOPT, REJECT = "採用", "不採用"
REPLIES = "replies.json"
IDLE, RUNNING, FAILED = "なし", "実行中", "失敗"
UNSENT, WAITING, ANSWERED = "未送信", "返事待ち", "返事あり"
ATTEMPTS = 3
TEST_LIMIT = 30 * 60
TAIL = 3000


class Refused(Exception):
    """今はできない操作。理由を画面に出す"""


def fill(name, **parts):
    template = (HERE / name).read_text(encoding="utf-8")
    for key, value in parts.items():
        template = template.replace("{{" + key + "}}", value)
    return template


class Review:
    def __init__(self, plan):
        self.plan, self.lock, self.version = plan, RLock(), 0
        saved = read_json(plan / "review.json", {})
        self.settings = saved.get("設定", {})
        self.repo = Path(plan_impl.git_text(plan, "rev-parse", "--show-toplevel").strip())
        self.decisions = saved.get("判断", {})
        self.comments = saved.get("コメント", [])
        self.changed = saved.get("変わった", [])
        self.remaking = {"状態": IDLE, "対象": [], "理由": ""}
        for comment in self.comments:
            if comment["状態"] == WAITING:  # 返事が届く前にサーバーが止まった
                comment["状態"] = UNSENT
        self.load()
        self.save()

    # ---- 読み書き ----
    work = property(lambda self: Path(self.head["作業場所"]))
    spec = property(lambda self: Path(self.head["仕様"]) if self.head.get("仕様") else None)
    test = property(lambda self: self.head.get("テスト", ""))

    def read_source(self):
        return read_json(self.plan / "plan.json"), read_json(self.plan / SCENES)

    def load(self):
        source = self.read_source()
        head = {k: v for k, v in source[0].items() if k != "手順"}
        if "作業場所" not in head:
            raise Refused("plan.json に作業場所がありません。新しい plan-impl の plan.py build で作り直してください")
        if not Path(head["作業場所"]).is_dir():
            raise Refused(f"作業場所 {head['作業場所']} がありません。/plan-impl で計画を作り直してください")
        self.source, self.head = source, head
        self.view = {**load_view(self.plan, self.work, self.spec), "リポジトリ": str(self.repo)}
        self.steps = {step["印"]: step for step in load_steps(self.plan)}
        for shown in self.view["手順"]:
            self.steps[shown["印"]]["番号"] = shown["番号"]
        self.keys = {step["変更内容"]: key for key, step in self.steps.items()}

    def reload(self):
        """plan-impl が計画を書き換えたとき、変わっていない手順の採否を残して読み直す"""
        if self.read_source() != self.source:
            self.take_over(changed=[])

    def take_over(self, changed):
        """置き換わった計画を読み、採否とコメントを引き継ぐ"""
        old_numbers = {key: step["番号"] for key, step in self.steps.items()}
        self.load()
        self.changed = changed
        self.decisions = {k: v for k, v in self.decisions.items() if k in self.steps}
        self.follow_comments(old_numbers)
        self.version += 1

    def save(self):
        write_json(self.plan / "review.json", {"設定": self.settings, "判断": self.decisions, "コメント": self.comments, "変わった": self.changed})

    def state(self):
        with self.lock:
            return {"版": self.version, "判断": self.decisions, "コメント": self.comments, "変わった": self.changed, "作り直し": self.remaking}

    # ---- 手順どうしの関係 ----
    def step(self, key):
        if key not in self.steps:
            raise Refused("この手順は作り直されました。新しいほうを見てください")
        return self.steps[key]

    def adopted(self, key):
        return self.decisions.get(key, {}).get("種類") == ADOPT

    def needs(self, key, kind="前提"):
        return [self.keys[title] for title in self.steps[key][kind]]

    def with_followers(self, keys, kind="前提"):
        """keys と、それを前提にする手順。前提は必ず前にあるので、計画の順に1回見れば足りる"""
        found = set(keys)
        for key in self.steps:
            if found & set(self.needs(key, kind)):
                found.add(key)
        return found

    def refuse_if_remaking(self, key):
        if key in self.remaking["対象"]:
            raise Refused("作り直し中です。終わってから選んでください")

    # ---- 判断 ----
    def adopt(self, key):
        step = self.step(key)
        self.refuse_if_remaking(key)
        if self.adopted(key):
            return
        missing = [self.steps[need]["番号"] for need in self.needs(key, "先に当てる") if not self.adopted(need)]
        if missing:
            raise Refused(f"先に手順{'、'.join(map(str, missing))}を採用してください")
        self.apply(step)
        self.decisions[key] = {"種類": ADOPT, "文": ""}

    def withdraw(self, key):
        step = self.step(key)
        self.refuse_if_remaking(key)
        if self.adopted(key):
            using = sorted(self.steps[k]["番号"] for k in self.with_followers([key], "先に当てる") if k != key and self.adopted(k))
            if using:
                raise Refused(f"先に手順{'、'.join(map(str, using))}の採用を取り消してください")
            self.apply(step, back=True)
        self.decisions.pop(key, None)

    def apply(self, step, back=False):
        try:
            move(self.repo, self.work, step, back)
        except Conflict as conflict:
            raise Refused(f"{conflict} の同じ箇所が、リポジトリ側で変わっています。何も書き換えていません")

    def reject(self, key, text):
        self.step(key)
        self.refuse_if_remaking(key)
        if self.adopted(key):
            raise Refused("採用済みです。先に採用を取り消してください")
        self.decisions[key] = {"種類": REJECT, "文": text.strip()}

    # ---- コメント ----
    def comment(self, key, index, text):
        """index は、どの文へのコメントか。断片全体へのコメントなら None"""
        step = self.step(key)
        if not text.strip():
            raise Refused("コメントを書いてください")
        statement = step["文"][index]["文"] if index is not None else ""
        number = max((c["番号"] for c in self.comments), default=0) + 1
        self.comments.append({"番号": number, "印": key, "変更内容": step["変更内容"], "文": index, "文面": statement, "本文": text.strip(), "状態": UNSENT, "返事": ""})

    def remove_comment(self, number):
        self.comments = [c for c in self.comments if c["番号"] != number or c["状態"] != UNSENT]

    def follow_comments(self, old_numbers):
        """作り直しで断片が変わったら、コメントを新しいほうへ移す"""
        for comment in self.comments:
            if comment["印"] in self.steps:
                continue
            key = self.keys.get(comment["変更内容"]) or self.key_near(old_numbers.get(comment["印"], 1))
            texts = [x["文"].strip() for x in self.steps[key]["文"]]
            index = texts.index(comment["文面"].strip()) if comment["文面"].strip() in texts else None
            comment.update({"印": key, "変更内容": self.steps[key]["変更内容"], "文": index})

    def key_near(self, number):
        return min(self.steps, key=lambda key: abs(self.steps[key]["番号"] - number))

    # ---- 作り直し ----
    def remake(self):
        if self.remaking["状態"] == RUNNING:
            raise Refused("作り直している途中です")
        rejected = [key for key in self.steps if self.decisions.get(key, {}).get("種類") == REJECT]
        sent = [c for c in self.comments if c["状態"] == UNSENT]
        targets = [key for key in self.steps if key in {*rejected, *(c["印"] for c in sent)}]
        if not targets:
            raise Refused("不採用もコメントもありません")
        requests = "\n\n".join(self.request_text(key, sent) for key in targets)
        waiting = [key for key in self.steps if key in self.with_followers(targets) and not self.adopted(key)]
        self.remaking = {"状態": RUNNING, "対象": waiting, "理由": ""}
        for comment in sent:
            comment["状態"] = WAITING
        Thread(target=self.run_remake, args=(rejected, sent, requests), daemon=True).start()

    def request_text(self, key, sent):
        step = self.steps[key]
        lines = [f"### 「{step['変更内容']}」" + ("(採用済み)" if self.adopted(key) else "")]
        if self.decisions.get(key, {}).get("種類") == REJECT:
            lines.append(f"不採用。理由: {self.decisions[key]['文'] or '書かれていない'}")
        return "\n\n".join(lines + [self.comment_text(step, c) for c in sent if c["印"] == key])

    def comment_text(self, step, comment):
        about = "断片全体"
        if comment["文"] is not None:
            statement = step["文"][comment["文"]]
            about = f"次の文\n```\n{statement['文']}\n```\nこの文のwhy: {statement['なぜ']}"
        before = [f"- {c['本文']}\n  返事: {c['返事']}" for c in self.comments if (c["印"], c["文"], c["状態"]) == (comment["印"], comment["文"], ANSWERED)]
        history = "\nこれまでのやり取り:\n" + "\n".join(before) if before else ""
        return f"コメント{comment['番号']}(対象: {about}){history}\n\n> " + comment["本文"].replace("\n", "\n> ")

    def run_remake(self, rejected, sent, requests):
        folder = None
        try:
            folder = self.copy_work()
            self.make(folder, rejected, sent, requests)
            reason = ""
        except Exception as error:  # 裏の処理なので、何が起きても画面に理由を出す
            reason = str(error) or type(error).__name__
            if folder:
                shutil.rmtree(folder, ignore_errors=True)
        with self.lock:
            for comment in sent:
                if comment["状態"] == WAITING:
                    comment["状態"] = UNSENT
            self.remaking = {"状態": FAILED if reason else IDLE, "対象": [], "理由": reason}
            self.save()

    def copy_work(self):
        number = 2
        base = self.settings.setdefault("最初の作業場所", str(self.work))
        while (folder := Path(f"{base}-{number}")).exists():
            number += 1
        shutil.copytree(self.work, folder, symlinks=True)
        exclude = folder / ".git" / "info" / "exclude"
        exclude.parent.mkdir(exist_ok=True)
        with exclude.open("a", encoding="utf-8") as file:
            file.write(f"\n{DRAFT}/\n")
        draft = folder / DRAFT
        shutil.rmtree(draft, ignore_errors=True)
        draft.mkdir()
        for name in ("why.json", SCENES):
            if (self.plan / name).is_file():
                shutil.copy2(self.plan / name, draft / name)
        return folder

    def make(self, folder, rejected, sent, requests):
        with self.lock:
            fixed = "\n".join(f"- {self.steps[k]['変更内容']}" for k in self.steps if self.adopted(k)) or "なし"
        skill, test = PLAN_IMPL, self.test
        prompt = fill("remake.md", skill=str(skill), draft=DRAFT, replies=REPLIES, fixed=fixed, requests=requests, test=test or "なし",
                      spec=str(self.spec.resolve()) if self.spec else "なし", scenes=str(PLAN_IMPL / "references" / "scenes.md"))
        session, problems = None, []
        for _ in range(ATTEMPTS):
            session = ai.remake(prompt, folder, skill, test, session)
            problems = self.check(folder, sent)
            if not problems:
                problems = self.replace(folder, rejected, sent)
            if not problems:
                return
            prompt = "次を直して、最後まで終わらせてください。\n\n" + "\n".join(f"- {p}" for p in problems)
        raise RuntimeError("\n".join(["検査を通らなかった:", *problems]))

    def heads(self, folder):
        return plan_impl.git_text(folder, "rev-parse", plan_impl.DONE, plan_impl.STEPS)

    def check(self, folder, sent):
        replies = read_json(folder / DRAFT / REPLIES, {})
        silent = [c["番号"] for c in sent if not str(replies.get(str(c["番号"]), "")).strip()]
        if silent:
            return [f"{DRAFT}/{REPLIES} に、コメント{'、'.join(map(str, silent))}への返事がない"]
        if self.heads(folder) == self.heads(self.work):  # 返事だけで、コードは変わっていない
            shutil.copy2(self.plan / "plan.json", folder / DRAFT / "plan.json")
            shutil.copy2(self.plan / "plan.md", folder / DRAFT / "plan.md")
            return []
        if self.test:
            plan_impl.git(folder, "switch", "--quiet", plan_impl.DONE)
            try:
                tested = subprocess.run(self.test, shell=True, cwd=folder, capture_output=True, text=True, timeout=TEST_LIMIT)
            except subprocess.TimeoutExpired:
                return ["テストが時間内に終わらない"]
            finally:
                plan_impl.git(folder, "switch", "--quiet", plan_impl.STEPS)
            if tested.returncode:
                return [f"テストが失敗した:\n{(tested.stdout + tested.stderr)[-TAIL:]}"]
        command = [sys.executable, str(PLAN_IMPL / "scripts" / "plan.py"), "build", str(folder / DRAFT), "--work", str(folder), "--title", self.head["機能"]]
        command += ["--spec", str(self.spec)] if self.spec else []
        command += ["--test", self.test] if self.test else []
        built = subprocess.run(command, capture_output=True, text=True)
        return [(built.stdout + built.stderr).strip()[-TAIL:]] if built.returncode else []

    def lost(self, draft):
        """採用済みの手順は、もうリポジトリに当たっているので変えられない"""
        kept = {step["印"] for step in load_steps(draft)}
        return [f"採用済みの手順が変わっている。元のまま残し、直すなら新しい手順を後ろに足す: {self.steps[k]['変更内容']}" for k in self.steps if self.adopted(k) and k not in kept]

    def replace(self, folder, rejected, sent):
        """差し替えて、空のリストを返す。差し替えられなければ、理由を返す"""
        draft = folder / DRAFT
        with self.lock:  # 作っている間に採用された手順も含めて、ここで確かめる
            new_keys = {step["印"] for step in load_steps(draft)}
            problems = self.lost(draft) + [f"不採用の手順がそのまま残っている: {self.steps[k]['変更内容']}" for k in rejected if k in new_keys]
            if problems:
                return problems
            for comment, reply in ((c, read_json(draft / REPLIES)[str(c["番号"])]) for c in sent):
                comment.update({"状態": ANSWERED, "返事": reply.strip()})
            if self.heads(folder) == self.heads(self.work):
                shutil.rmtree(folder)
                return []
            changed = [key for key in new_keys if key not in self.steps]
            for name in ("plan.json", "plan.md", "why.json", SCENES):
                shutil.copy2(draft / name, self.plan / name)
            self.take_over(changed)
            return []

    def seen(self, key):
        self.changed = [x for x in self.changed if x != key]
