"""スキルのスクリプト(--check、based-on、review.py)を、付属の見本と小さなリポジトリで確かめる
  python3 vscode/ai-desk/test/test_scripts.py"""
import json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

SKILLS = Path(__file__).resolve().parents[3] / "plugins/my-skills/skills"
ONBOARDING, SPEC_QA = SKILLS / "onboarding/scripts/build.py", SKILLS / "spec-qa/scripts/build_spec.py"
TASKIFY, PLAN = SKILLS / "taskify/scripts/build_tasks.py", SKILLS / "plan-impl/scripts/plan.py"
REVIEW = SKILLS / "plan-impl/scripts/review.py"
DESK = SKILLS / "revise/scripts/desk.py"
FEATURE = "見本"


def run(*command, cwd=None):
    return subprocess.run([str(x) for x in command], capture_output=True, text=True, cwd=cwd)


def python(*command):
    return run(sys.executable, "-B", *command)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def git(folder, *args):
    done = run("git", "-C", folder, "-c", "user.name=t", "-c", "user.email=t@localhost", *args)
    if done.returncode:
        raise AssertionError(done.stderr)
    return done.stdout.strip()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


class InTemporaryFolder(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name).resolve()
        self.repo = self.folder / "repo"


class InDocuments(InTemporaryFolder):
    """.ai/ の決まった置き場に、見本を並べる。見本のコードはコミットし、その番号をJSONに入れる"""
    FOLDER = "."  # Gitの一番上から見た、見本のリポジトリの場所

    def setUp(self):
        super().setUp()
        git_root, self.repo = self.repo, (self.repo / self.FOLDER).resolve()
        shutil.copytree(SKILLS / "taskify/examples/repo", self.repo)
        git(git_root, "init", "-q")
        git(git_root, "add", "-A")
        git(git_root, "commit", "-qm", "見本")
        self.commit = git(git_root, "rev-parse", "--short", "HEAD")
        docs = self.repo / ".ai/docs"
        self.base, self.spec = docs / "onboarding.json", docs / f"specs/{FEATURE}.json"
        self.tasks, self.note = docs / f"tasks/{FEATURE}.json", self.repo / f".ai/ui/based-on/{FEATURE}.json"
        write(self.base, read(SKILLS / "taskify/examples/onboarding.json"))
        write(self.spec, {**read(SKILLS / "taskify/examples/spec.json"), "コミット": self.commit})
        write(self.tasks, {**read(SKILLS / "taskify/examples/tasks.json"), "コミット": self.commit})

    def change(self, path, edit):
        data = read(path)
        edit(data)
        write(path, data)

    def check(self, script, content, *options):
        done = python(script, content, "--check", "--repo", self.repo, *options)
        self.assertEqual(done.stderr, "")
        result = json.loads(done.stdout)
        self.assertEqual(done.returncode, 1 if result["エラー"] else 0)
        return result

    def build(self, script, content, *options):
        """(画面の文, HTML)"""
        page = content.with_suffix(".html")
        done = python(script, content, page, "--repo", self.repo, *options)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout, page.read_text(encoding="utf-8")


class CheckAndNotes(InDocuments):

    def leave_open(self, data):
        question = data["仕様"][-1]
        for name in set(question) - {"番号", "問い"}:
            del question[name]
        question.update({"決め方": "未決", "選択肢": [["甲", "一方"], ["乙", "他方"]]})
        return question["番号"]

    def test_good_examples_pass(self):
        self.assertEqual(self.check(SPEC_QA, self.spec)["エラー"], [])
        self.assertEqual(self.check(TASKIFY, self.tasks)["エラー"], [])
        done = python(ONBOARDING, SKILLS / "onboarding/examples/placeholder.json", "--check")
        self.assertEqual((done.returncode, json.loads(done.stdout)["エラー"]), (0, []))

    def test_unknown_field_is_an_error(self):
        for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks), (ONBOARDING, self.base)):
            self.change(path, lambda data: data.update({"余分": 1}))
            self.assertTrue(any("余分" in x for x in self.check(script, path)["エラー"]), script)

    def test_short_names_are_optional_and_checked(self):
        def report(*names):
            def rename(tasks):
                for scene, name in zip(tasks["既存の処理"], names):
                    scene.pop("短い名", None)
                    scene.update({"短い名": name} if name is not None else {})
            self.change(self.tasks, rename)
            found = self.check(TASKIFY, self.tasks)
            return found["エラー"], [x for x in found["警告"] if "短い名" in x]
        self.assertEqual(report(None, None), ([], []))
        self.assertEqual(report("実行", "追加"), ([], []))
        self.assertEqual(len(report("同じ", "同じ")[1]), 1)
        self.assertEqual(len(report("あ" * 13, "追加")[1]), 1)
        self.assertEqual(len(report("", "追加")[0]), 1)

    def test_examples_and_whys_are_required(self):
        """例の抜け、whyの抜け、根拠のない余分なwhy、古い形は、どれもエラー"""
        original = read(self.tasks)
        def problems(edit):
            write(self.tasks, original)
            self.change(self.tasks, lambda data: edit(data["既存の処理"][0]["手順"][0]))
            return "\n".join(self.check(TASKIFY, self.tasks)["エラー"])
        extra = {"行": 11, "なぜ": "理由", "もと": ["Q1"]}
        def add(reason):
            return lambda step: step["why"].insert(-1, reason)
        self.assertIn("「例」がない", problems(lambda step: step["まとまり"][0].pop("例")))
        self.assertIn("whyがない", problems(lambda step: step["why"].pop(0)))
        self.assertEqual(problems(add(extra)), "")
        self.assertIn("根拠が要る", problems(add({**extra, "もと": ["推測"]})))
        self.assertIn("もと", problems(add({**extra, "もと": []})))
        self.assertIn("コミット", problems(add({**extra, "もと": ["0" * 40]})))
        self.assertTrue(problems(lambda step: step.update({"まとまり": [[5, "文", "理由", "例"]]})))

    def test_problems_before_checking_are_reported_as_json(self):
        self.spec.write_text("{", encoding="utf-8")
        self.assertTrue(self.check(SPEC_QA, self.spec)["エラー"])
        self.assertTrue(self.check(TASKIFY, self.tasks)["エラー"])
        write(self.spec, {"仕様": "崩れた形"})
        self.assertTrue(self.check(TASKIFY, self.tasks)["エラー"])
        self.base.unlink()
        self.assertTrue(self.check(SPEC_QA, self.spec)["エラー"])

    def test_unanswered_question_is_not_an_error(self):
        opened = []
        self.change(self.spec, lambda data: opened.append(self.leave_open(data)))
        for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
            result = self.check(script, path)
            self.assertEqual((result["エラー"], result["未決"]), ([], opened))
            html = self.folder / "x.html"
            self.assertEqual(python(script, path, html, "--repo", self.repo).returncode, 1)
            self.assertFalse(html.exists())

    def test_check_does_not_write_notes(self):
        self.check(SPEC_QA, self.spec)
        self.check(TASKIFY, self.tasks)
        self.assertFalse(self.note.parent.exists())

    def test_building_records_the_answers_in_use(self):
        for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
            done = python(script, path, path.with_suffix(".html"), "--repo", self.repo)
            self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        answers = {q["番号"]: q["答え"] for q in read(self.spec)["仕様"]}
        used = {name for task in read(self.tasks)["タスク"] for name in task["仕様"]}
        notes = read(self.note)
        self.assertEqual(set(notes), {"テスト観点", "タスク"})
        self.assertEqual(notes["タスク"], {name: answers[name] for name in answers if name in used})

    def test_example_build_leaves_no_notes(self):
        examples = SKILLS / "spec-qa/examples"
        python(SPEC_QA, examples / "spec.json", self.folder / "s.html", "--repo", examples / "repo", "--base", examples / "onboarding.json", "--worktree")
        self.assertTrue((self.folder / "s.html").exists())
        self.assertEqual(list(examples.rglob("based-on")), [])


class PlacesInCommit(InDocuments):
    """場所と根拠の行番号は、「コミット」の時点のもの。あとでコードが変わっても、検査もビルドも通る"""
    FILE = "src/module_a/file_a1.py"
    CHANGED = "の時点と今とで、ファイルの中身が違う"

    def shift(self):
        path = self.repo / self.FILE
        path.write_text("# 足した行\n# もう1行\n" + path.read_text(encoding="utf-8"), encoding="utf-8")

    def remove(self):
        (self.repo / self.FILE).unlink()

    def assert_passes(self):
        for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
            result = self.check(script, path)
            self.assertEqual(result["エラー"], [], script)
            self.assertNotIn(self.CHANGED, "".join(result["警告"]))

    def test_changed_files_pass(self):
        for change in (self.shift, self.remove):
            change()
            self.assert_passes()

    def test_pages_show_the_committed_code(self):
        before = [self.build(script, path) for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks))]
        self.assertFalse(any(self.CHANGED in shown for shown, _ in before))
        for change in (self.shift, self.remove):
            change()
            after = [self.build(script, path) for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks))]
            self.assertEqual([page for _, page in after], [page for _, page in before])
            for shown, _ in after:
                self.assertEqual(shown.count(self.CHANGED), 1, shown)
                self.assertIn(self.FILE, shown)

    def test_desk_builds_after_the_code_changed(self):
        self.shift()
        for kind in ("仕様", "タスク"):
            done = run(sys.executable, "-B", DESK, "build", FEATURE, kind, cwd=self.repo)
            self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_places_outside_the_commit_are_errors(self):
        """まだコミットしていないファイル、ない行、リポジトリの外、フォルダ"""
        (self.repo / "src/new.py").write_text("x = 1\n", encoding="utf-8")
        for place in ("src/new.py:1-1", f"{self.FILE}:1-999", "../repo/src/module_b/types.py:1-1", "src:1-1"):
            self.change(self.tasks, lambda data: data["壊しやすいところ"][0].update({"場所": place}))
            self.change(self.spec, lambda data: next(q for q in data["仕様"] if "根拠" in q).update({"根拠": place}))
            for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
                found = self.check(script, path)["エラー"]
                self.assertEqual(len(found), 1, (place, found))
                self.assertIn(place.rsplit(":", 1)[0], found[0])

    def test_missing_commit_is_one_error(self):
        """ない番号、コミットでないものの番号。行ごとのエラーは並べない"""
        tree = git(self.repo, "rev-parse", "HEAD^{tree}")
        for commit in ("deadbeef", tree):
            for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
                self.change(path, lambda data: data.update({"コミット": commit}))
                found = self.check(script, path)["エラー"]
                self.assertEqual(len(found), 1, found)
                self.assertIn(f"「{commit}」というコミットが、リポジトリにない", found[0])
                done = python(script, path, self.folder / "x.html", "--repo", self.repo)
                self.assertEqual((done.returncode, done.stdout.count("\n- ")), (1, 1), done.stdout)
                self.assertEqual(self.check(script, path, "--worktree")["エラー"], [])

    def test_folder_without_git_is_one_error(self):
        shutil.rmtree(next(folder for folder in (self.repo, *self.repo.parents) if (folder / ".git").exists()) / ".git")
        for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
            found = self.check(script, path)["エラー"]
            self.assertEqual(len(found), 1, found)
            self.assertIn("Gitのリポジトリでない", found[0])

    def test_worktree_option_reads_the_files_of_today(self):
        for path in (self.spec, self.tasks):
            self.change(path, lambda data: data.update({"コミット": "abc1234"}))
        for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
            self.assertEqual(self.check(script, path, "--worktree")["エラー"], [])
            self.assertNotIn(self.CHANGED, self.build(script, path, "--worktree")[0])
        self.remove()
        for script, path in ((SPEC_QA, self.spec), (TASKIFY, self.tasks)):
            self.assertTrue(self.check(script, path, "--worktree")["エラー"])

    def test_plan_is_compared_at_the_commit(self):
        """計画の差分は、行がずれた今のファイルでなく、「コミット」の時点のファイルに当てる"""
        path = self.repo / "src/module_c/file_c1.py"
        original = path.read_text(encoding="utf-8")
        path.write_text(original.replace(original.splitlines()[0], "changed = 1", 1), encoding="utf-8")
        patch = run("git", "-C", self.repo, "diff", "--relative").stdout
        plan = self.folder / "plan.json"
        write(plan, {"手順": [{"差分": patch}]})
        for text in (original, "# 足した行\n" * 30 + original, "まったく違う\n"):
            path.write_text(text, encoding="utf-8")
            shown, _ = self.build(TASKIFY, self.tasks, "--plan", plan)
            self.assertIn("計画だけが触る場所: src/module_c/file_c1.py:1-1。", shown)


class PlacesInCommitBelowRoot(PlacesInCommit):
    """リポジトリが、Gitの一番上より下のフォルダにあるとき"""
    FOLDER = "packages/見本"


class ReviewPlan(InTemporaryFolder):
    """3手順の計画。2は1に続く行を足し、3は別のファイルを作る"""
    TITLES = ("一を足す", "二を足す", "別のファイルを作る")

    def setUp(self):
        super().setUp()
        self.plan, self.work = self.repo / f".ai/plans/{FEATURE}", self.folder / "work"
        self.spec = self.repo / f".ai/docs/specs/{FEATURE}.json"
        self.repo.mkdir()
        self.git(self.repo, "init", "-q")
        self.git(self.repo, "config", "user.name", "t")
        self.git(self.repo, "config", "user.email", "t@localhost")
        (self.repo / "a.txt").write_text("始め\n", encoding="utf-8")
        self.git(self.repo, "add", "a.txt")
        self.git(self.repo, "commit", "-qm", "始め")
        write(self.spec, {"仕様": [{"番号": "Q1", "問い": "問い", "答え": "一"}, {"番号": "Q2", "問い": "問い", "答え": "二"}]})
        self.assertEqual(python(PLAN, "start", self.work, "--repo", self.repo).returncode, 0)
        self.make_steps(self.work, "三\n")
        self.build(self.plan, self.work)
        self.keys = self.keys_of(self.view())

    def git(self, folder, *args):
        done = run("git", "-C", folder, *args)
        self.assertEqual(done.returncode, 0, done.stderr)

    def make_steps(self, work, last):
        self.git(work, "switch", "-q", "plan-steps")
        self.git(work, "reset", "-q", "--hard", "plan-base")
        for title, name, content in zip(self.TITLES, ("a.txt", "a.txt", "b.txt"), ("始め\n一\n", "始め\n一\n二\n", last)):
            (work / name).write_text(content, encoding="utf-8")
            self.git(work, "add", "-A")
            self.git(work, "commit", "-qm", f"{title}\n仕様: Q1")
        self.git(work, "branch", "-f", "plan-done", "plan-steps")

    def build(self, plan, work):
        done = python(PLAN, "build", plan, "--work", work, "--spec", self.spec, "--draft")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def review(self, command, *args):
        return python(REVIEW, command, self.plan, *args)

    def view(self):
        done = self.review("view")
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def keys_of(self, view):
        numbers = {step["変更内容"]: step["印"] for step in view["手順"]}
        return [numbers[title] for title in self.TITLES]

    def refused(self, *command):
        before = {name: self.text(name) for name in ("a.txt", "b.txt")}
        done = self.review(*command)
        self.assertEqual(done.returncode, 1)
        self.assertNotIn("Traceback", done.stderr)
        self.assertEqual({name: self.text(name) for name in before}, before)
        return done.stderr

    def text(self, name):
        path = self.repo / name
        return path.read_text(encoding="utf-8") if path.exists() else None

    def test_view_has_the_agreed_items(self):
        self.assertEqual(set(self.view()), {"機能", "作業場所", "リポジトリ", "手順", "型", "場面", "仕様", "図の問題", "採用"})

    def test_view_tells_what_to_apply_first(self):
        needed = {step["変更内容"]: step["先に当てる"] for step in self.view()["手順"]}
        self.assertEqual([needed[title] for title in self.TITLES], [[], [self.TITLES[0]], []])

    def list(self):
        done = self.review("list")
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout, json.loads(done.stdout)

    def test_list_has_only_what_adopting_needs(self):
        """番号と印は view と同じ。差分、例、why、図のコードは出さない"""
        self.make_code()
        self.assertEqual(self.build_notes([{"what": "// 数", "例": "例の文"}], [{"文": "n: u8,", "なぜ": "whyの文"}]).returncode, 0)
        arrow = {"から": "甲", "へ": "乙", "すること": "足す", "ファイル": "b.rs", "先頭": "fn f() {"}
        write(self.plan / "scenes.json", {"型": [], "場面": [{"場面": "場面", "登場": ["甲", "乙"], "手順": [arrow]}]})
        view = self.view()
        self.assertEqual((view["図の問題"], view["場面"][0]["手順"][0]["コード"][0]), ([], "fn f() {"))
        first = self.keys_of(view)[0]
        self.assertEqual(self.review("adopt", first).returncode, 0)
        text, shown = self.list()
        names = ("番号", "印", "変更内容", "先に当てる")
        expected = [{**{name: step[name] for name in names}, "採用済み": step["印"] == first} for step in view["手順"]]
        self.assertEqual(shown, {"手順": expected, "図の問題": []})
        for hidden in ("n: u8", "fn f()", "例の文", "whyの文", "@@"):
            self.assertNotIn(hidden, text)

    def test_list_shows_problems_in_the_diagram(self):
        write(self.plan / "scenes.json", {"型": []})
        problems = self.view()["図の問題"]
        self.assertTrue(problems)
        self.assertEqual(self.list()[1]["図の問題"], problems)

    def test_adopt_and_withdraw(self):
        first, second, third = self.keys
        self.assertIn(self.TITLES[0], self.refused("adopt", second))
        self.assertEqual(self.review("adopt", second, first).returncode, 0)
        self.assertEqual(self.text("a.txt"), "始め\n一\n二\n")
        self.assertEqual(set(self.view()["採用"]), {first, second})
        self.assertIn(self.TITLES[1], self.refused("withdraw", first))
        self.refused("withdraw", third)
        self.refused("adopt", "ない印")
        self.assertEqual(self.review("withdraw", second).returncode, 0)
        self.assertEqual(self.review("withdraw", first).returncode, 0)
        self.assertEqual((self.text("a.txt"), self.view()["採用"]), ("始め\n", []))
        self.assertEqual(self.review("adopt", third).returncode, 0)
        self.assertEqual(self.review("withdraw", third).returncode, 0)
        self.assertIsNone(self.text("b.txt"))

    def test_own_edits(self):
        """本人が同じ箇所を書き換えていたら、止まる"""
        (self.repo / "a.txt").write_text("違う\n", encoding="utf-8")
        self.refused("adopt", self.keys[0])
        self.assertEqual(self.view()["採用"], [])

    def test_other_records_are_kept(self):
        write(self.plan / "review.json", {"設定": {"x": 1}, "判断": {self.keys[2]: {"種類": "不採用", "文": "理由"}}})
        self.review("adopt", self.keys[0])
        saved = read(self.plan / "review.json")
        self.assertEqual((saved["設定"], saved["判断"][self.keys[2]]["種類"]), ({"x": 1}, "不採用"))

    def test_replace(self):
        copied, draft = self.folder / "work-2", self.folder / "draft"
        shutil.copytree(self.work, copied, symlinks=True)
        self.make_steps(copied, "三の直し\n")
        self.build(draft, copied)
        self.review("adopt", self.keys[2])
        self.assertIn(self.TITLES[2], self.refused("replace", draft))
        self.assertEqual(self.view()["作業場所"], str(self.work))
        self.review("withdraw", self.keys[2])
        self.review("adopt", self.keys[0])
        note = self.repo / f".ai/ui/based-on/{FEATURE}.json"
        note.unlink()
        done = self.review("replace", draft)
        self.assertEqual(done.returncode, 0, done.stderr)
        view = self.view()
        self.assertEqual((view["作業場所"], view["採用"]), (str(copied), [self.keys[0]]))
        self.assertNotEqual(self.keys_of(view)[2], self.keys[2])
        self.assertEqual(read(note), {"計画": {"Q1": "一"}})

    def test_replace_updates_only_reflected_answers(self):
        """仕様を変えたあとに差し替えても、反映し終えた番号のほかは、前の控えが残る"""
        note = self.repo / f".ai/ui/based-on/{FEATURE}.json"
        spec = read(self.spec)
        spec["仕様"][0]["答え"] = "新しい一"
        write(self.spec, spec)
        def replaced(number, *options):
            copied, draft = self.folder / f"work-{number}", self.folder / f"draft-{number}"
            shutil.copytree(self.work, copied, symlinks=True)
            self.make_steps(copied, f"三の直し{number}\n")
            self.build(draft, copied)
            done = self.review("replace", draft, *options)
            return done.returncode, done.stderr, read(note)["計画"]
        self.assertEqual(replaced(1), (0, "", {"Q1": "一"}))
        self.assertEqual(replaced(2, "--reflected", "Q2"), (0, "", {"Q1": "一"}))
        current = self.view()["作業場所"]
        code, reason, _ = replaced(3, "--reflected", "Q9")
        self.assertEqual((code, self.view()["作業場所"]), (1, current))
        self.assertIn("Q9", reason)
        self.assertEqual(replaced(4, "--reflected", "Q1"), (0, "", {"Q1": "新しい一"}))
        write(self.spec, {"仕様": [{**question, "答え": "また変えた"} for question in spec["仕様"]]})
        self.assertEqual(replaced(5, "--reflected", "全部"), (0, "", {"Q1": "また変えた"}))

    def build_notes(self, examples, whys, draft=True):
        write(self.plan / "examples.json", {self.TITLES[2]: examples})
        write(self.plan / "why.json", {self.TITLES[2]: whys})
        return python(PLAN, "build", self.plan, "--work", self.work, "--spec", self.spec, *["--draft"] * draft)

    def make_code(self):
        """3つ目の手順で、型の中にもコメントのあるコードを足す"""
        lines = ("// 型", "struct A {", "    // 数", "    n: u8,", "}", "", "// 足す", "// 続き", "fn f() {", "    g(a);", "    h(b);", "}")
        self.TITLES = (*self.TITLES[:2], "コードを作る")
        self.git(self.work, "switch", "-q", "plan-steps")
        self.git(self.work, "reset", "-q", "--hard", "plan-base")
        for title, name, content in zip(self.TITLES, ("a.txt", "a.txt", "b.rs"), ("始め\n一\n", "始め\n一\n二\n", "\n".join(lines) + "\n")):
            (self.work / name).write_text(content, encoding="utf-8")
            self.git(self.work, "add", "-A")
            self.git(self.work, "commit", "-qm", f"{title}\n仕様: Q1")
        self.git(self.work, "branch", "-f", "plan-done", "plan-steps")

    def test_every_what_has_an_example_and_whys_are_on_fixed_lines(self):
        self.make_code()
        examples = [{"what": what, "例": "`1`"} for what in ("// 型", "// 数", "// 足す\n// 続き")]
        whys = [{"文": line, "なぜ": "理由"} for line in ("struct A {", "n: u8,", "fn f() {")]
        self.assertEqual(self.build_notes([], []).returncode, 0)
        before = self.keys_of(self.view())
        lacking = self.build_notes([], []).stdout
        self.assertEqual((lacking.count("例がない"), lacking.count("whyがない")), (3, 3))
        self.assertIn("まだ", self.build_notes(examples[:2], whys).stdout)
        self.assertNotIn("まだ", self.build_notes(examples, whys).stdout)
        view = self.view()
        self.assertEqual(self.keys_of(view), before)
        step = next(step for step in view["手順"] if step["変更内容"] == self.TITLES[2])
        self.assertEqual([x["行"] for x in step["例"]], [[1, 1], [3, 3], [7, 8]])
        self.assertEqual([x["行"] for x in step["文"]], [[2, 2], [4, 4], [9, 9]])
        for wrong in ([{"what": "// ない", "例": "x"}], [examples[0], examples[0]], [{**examples[0], "なぜ": "x"}]):
            self.assertEqual(self.build_notes(wrong, whys).returncode, 1, wrong)
        self.assertEqual(self.build_notes(examples, [{"文": "struct A {\n n: u8,", "なぜ": "x"}]).returncode, 1)

    def test_other_lines_need_a_source(self):
        self.make_code()
        def extra(*items):
            return self.build_notes([], [{"文": line, "なぜ": "理由", **({"もと": sources} if sources else {})} for line, sources in items])
        for sources in (["Q1"], ["a.txt:1-1"]):
            self.assertEqual(extra(("g(a);", sources)).returncode, 0, sources)
        for sources in (None, ["推測"], ["Q9"], ["a.txt:1-9"], ["0" * 40]):
            self.assertEqual(extra(("g(a);", sources)).returncode, 1, sources)
        self.assertIn("1個まで", extra(("g(a);", ["Q1"]), ("h(b);", ["Q1"])).stdout)

    def test_missing_plan_is_refused(self):
        shutil.rmtree(self.work)
        self.assertIn("作業場所", self.refused("view"))


# 同じ決まりを写しているファイル。参照先に置くと読み飛ばされるので、それぞれに書く
WITH_WHAT = ["taskify/SKILL.md", "plan-impl/references/comments.md", "processing-summary-comments/SKILL.md"]
WITH_RULES = [*WITH_WHAT, "plan-impl/SKILL.md", "plan-impl/references/scenes.md", *(f"{name}/SKILL.md" for name in ("onboarding", "spec-qa", "revise", "mini-suggest", "clear-html"))]


def between(path, start, end):
    """start から、end の手前まで"""
    text = path.read_text(encoding="utf-8")
    first = text.index(start)
    return text[first:text.index(end, first)]


class WhyLines(unittest.TestCase):
    """whyを置く行は、行の形だけで決まる"""

    def kinds(self, name, text):
        sys.path.insert(0, str(SKILLS / "plan-impl/scripts"))
        self.addCleanup(sys.path.pop, 0)
        sys.dont_write_bytecode = True
        from why_lines import comment_lines, why_lines
        lines = text.strip("\n").split("\n")
        return why_lines(name, lines), comment_lines(name, lines)

    def test_rust(self):
        found, comments = self.kinds("a.rs", """
use a::{
    b,
};
/// 型
#[derive(Debug)]
pub struct A<'a> {
    pub name: &'a str,
}
fn run(
    limit: u64,
    name: &str,
) -> bool {
    let c = '(';
    call(if x { 1 } else { 2 },
        30);
    if name == "if 50" {
        return a.iter()
            .map(|x| x + 7)
            .any();
    }
    self.hits = 0;
    let text = "a
if 9 {";
    let x = match y {
        A => 1,
    };
}""")
        self.assertEqual(found, {6: "宣言", 7: "型の項目", 9: "宣言", 14: "決め打ちの値", 16: "分岐", 17: "分岐", 21: "状態を変える", 24: "分岐"})
        self.assertEqual(comments, {4})

    def test_python(self):
        found, comments = self.kinds("a.py", """
import os
LIMIT = 10
class A(Base):
    \"\"\"説明
    if 3 のとき\"\"\"
    name: str

    def f(self, x):
        # 読む
        rows = load(
            size=30,
        )
        self.rows = rows
        if x:  # 後ろの説明
            return {
                "a": 5,
            }""")
        self.assertEqual(found, {2: "宣言", 3: "宣言", 6: "型の項目", 8: "宣言", 13: "状態を変える", 14: "分岐", 15: "分岐"})
        self.assertEqual(comments, {4, 5, 9})

    def test_typescript(self):
        found, comments = self.kinds("a.ts", """
import {
  a,
} from "a";
/* 型
 * if 3 */
export interface A {
  name: string;
}
export const f = (x: number) => x;
const shown = `
if ${x} 4`;
let size = 3;
size = 1;""")
        self.assertEqual(found, {6: "宣言", 7: "型の項目", 9: "宣言", 12: "決め打ちの値", 13: "状態を変える"})
        self.assertEqual(comments, {4, 5})

    def test_documents_are_not_code(self):
        self.assertEqual(self.kinds("a.md", "# 見出し\nif 3\n"), ({}, set()))


class SharedFile(unittest.TestCase):
    def test_committed_code_is_the_same_everywhere(self):
        copies = [(SKILLS / name / "scripts/committed_code.py").read_bytes() for name in ("spec-qa", "taskify")]
        self.assertEqual(len(set(copies)), 1)

    def test_why_lines_are_the_same_everywhere(self):
        copies = [(SKILLS / name / "scripts/why_lines.py").read_bytes() for name in ("taskify", "plan-impl")]
        self.assertEqual(len(set(copies)), 1)

    def test_based_on_is_the_same_everywhere(self):
        copies = [(SKILLS / name / "scripts/based_on.py").read_bytes() for name in ("spec-qa", "taskify", "plan-impl")]
        self.assertEqual(len(set(copies)), 1)

    def test_writing_rules_are_the_same_everywhere(self):
        rules = between(SKILLS / "taskify/SKILL.md", "- どの文も、", "文を書く前に")
        for name in WITH_RULES:
            self.assertIn(rules, (SKILLS / name).read_text(encoding="utf-8"), name)

    def test_what_is_defined_the_same_everywhere(self):
        definition = between(SKILLS / "taskify/SKILL.md", "**その処理によって、", "\n\n## 書き方")
        for name in WITH_WHAT:
            self.assertIn(definition, (SKILLS / name).read_text(encoding="utf-8"), name)


class Desk(InDocuments):
    """コメントへの返事と、残す質問"""

    def setUp(self):
        super().setUp()
        self.comments, self.notes = (self.repo / f".ai/ui/{kind}/{FEATURE}.json" for kind in ("comments", "notes"))
        self.question = read(self.spec)["仕様"][0]
        self.code = next(path for path in sorted((self.repo / "src").rglob("*.py")) if path.read_text().strip())
        self.line = self.code.read_text(encoding="utf-8").splitlines()[0]

    def desk(self, *command, given=None):
        text = None if given is None else json.dumps(given, ensure_ascii=False)
        return subprocess.run([sys.executable, "-B", str(DESK), *command], input=text, capture_output=True, text=True, cwd=self.repo / "src")

    def ask(self, place):
        write(self.comments, [{"番号": 1, "場所": place, "やりとり": [{"だれ": "本人", "文": "直して"}], "状態": "未対応"}])

    def refuse(self, done, reason):
        self.assertEqual(done.returncode, 1)
        self.assertIn(reason, done.stderr)

    def test_reply_follows_the_changed_text(self):
        self.change(self.spec, lambda data: data["仕様"][0].update({"答え": "前に決めた答え"}))
        self.ask({"画面": "仕様", "キー": self.question["番号"], "文": "前に決めた答え"})
        self.assertEqual(len(json.loads(self.desk("comments", FEATURE).stdout)), 1)
        self.change(self.spec, lambda data: data["仕様"][0].update({"答え": "別の答えにした"}))
        before = self.comments.read_text()
        self.refuse(self.desk("reply", FEATURE, given=[{"番号": 1, "返事": "直した"}]), "見つからない")
        self.assertEqual(self.comments.read_text(), before)
        done = self.desk("reply", FEATURE, given=[{"番号": 1, "返事": "直した", "場所": {"文": "別の答えにした"}}])
        self.assertEqual(done.returncode, 0, done.stderr)
        comment = read(self.comments)[0]
        self.assertEqual((comment["状態"], comment["場所"]["文"], comment["場所"]["キー"]), ("返事あり", "別の答えにした", self.question["番号"]))
        self.assertEqual([one["だれ"] for one in comment["やりとり"]], ["本人", "AI"])
        self.assertEqual(json.loads(self.desk("comments", FEATURE).stdout), [])
        self.refuse(self.desk("reply", FEATURE, given=[{"番号": 1, "返事": "もう一度"}]), "返事あり")

    def test_removed_text_keeps_the_old_place(self):
        self.ask({"画面": "仕様", "キー": "Q1", "文": "もうない文"})
        self.assertEqual(self.desk("reply", FEATURE, given=[{"番号": 1, "返事": "消した", "場所": None}]).returncode, 0)
        self.assertEqual(read(self.comments)[0]["場所"]["文"], "もうない文")

    def test_code_comment_needs_the_right_line(self):
        self.ask({"画面": "コード", "ファイル": str(self.code.relative_to(self.repo)), "行": [1, 1], "文": self.line})
        self.refuse(self.desk("reply", FEATURE, given=[{"番号": 1, "返事": "直した", "場所": {"行": [2, 2]}}]), "見つからない")
        self.assertEqual(self.desk("reply", FEATURE, given=[{"番号": 1, "返事": "直した"}]).returncode, 0)

    def test_keep_checks_every_note_before_writing(self):
        good = {"場所": f"仕様 {self.question['番号']}", "文": self.question["答え"], "問い": "どういうこと？", "答え": "こういうこと"}
        self.refuse(self.desk("keep", FEATURE, given=[good, {**good, "文": "どこにもない文"}]), "2件目")
        self.refuse(self.desk("keep", FEATURE, given=[{**good, "日付": "今日"}]), "日付")
        self.assertFalse(self.notes.exists())
        code = {**good, "場所": f"{self.code.relative_to(self.repo)}:1", "文": self.line}
        for note in (good, code):
            self.assertEqual(self.desk("keep", FEATURE, given=[note]).returncode, 0)
        self.assertEqual(read(self.notes), [good, code])
        self.assertEqual(self.desk("check", FEATURE).returncode, 0)

    def test_rebuilding_tasks_keeps_the_old_mark(self):
        old = {"タスク": {"Q1": "前の答え"}}
        write(self.note, old)
        self.assertEqual(self.desk("build", FEATURE, "タスク").returncode, 0)
        self.assertEqual(read(self.note), old)
        self.assertTrue(self.tasks.with_suffix(".html").exists())

    def change_answers(self, *numbers):
        def edit(data):
            for question in data["仕様"]:
                if question["番号"] in numbers:
                    question["答え"] = f"{question['番号']}の新しい答え"
        self.change(self.spec, edit)

    def note_of_tests(self):
        return read(self.note)["テスト観点"]

    def build_spec(self, *options):
        done = self.desk("build", FEATURE, "仕様", *options)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)

    def test_rebuilding_the_spec_updates_only_reflected_answers(self):
        self.build(SPEC_QA, self.spec)
        before = self.note_of_tests()
        self.change_answers("Q3", "Q5")
        self.build_spec()
        self.assertEqual(self.note_of_tests(), before)
        self.build_spec("--reflected", "Q5")
        self.assertEqual(self.note_of_tests(), {**before, "Q5": "Q5の新しい答え"})
        self.build_spec("--reflected", "Q3", "Q5")
        self.assertEqual(self.note_of_tests(), {**before, "Q3": "Q3の新しい答え", "Q5": "Q5の新しい答え"})
        self.change_answers("Q1", "Q3")
        self.change(self.spec, lambda data: data["仕様"][0].update({"答え": "もう一度変えた答え"}))
        self.build_spec("--reflected", "全部")
        self.assertEqual(self.note_of_tests()["Q1"], "もう一度変えた答え")

    def test_numbers_start_and_stop_being_used(self):
        """新しく使い始めた番号は今の答え、使わなくなった番号は消える。控えがなければ、全部が今の答え"""
        self.build_spec()
        before = self.note_of_tests()
        note = read(self.note)
        note["テスト観点"] = {**{name: answer for name, answer in before.items() if name != "Q1"}, "Q3": "前の答え", "Q99": "消えた問い"}
        write(self.note, note)
        self.build_spec()
        self.assertEqual(self.note_of_tests(), {**before, "Q3": "前の答え"})

    def test_building_the_spec_from_scratch_records_everything(self):
        self.build(SPEC_QA, self.spec)
        self.change_answers("Q3")
        self.build(SPEC_QA, self.spec)
        self.assertEqual(self.note_of_tests()["Q3"], "Q3の新しい答え")

    def test_wrong_reflected_numbers_are_refused(self):
        self.build(SPEC_QA, self.spec)
        before = self.note.read_text(encoding="utf-8")
        self.change_answers("Q3")
        done = self.desk("build", FEATURE, "仕様", "--reflected", "Q3", "Q99")
        self.assertEqual(done.returncode, 1)
        self.assertIn("Q99", done.stdout + done.stderr)
        self.refuse(self.desk("build", FEATURE, "タスク", "--reflected", "Q3"), "--reflected")
        self.assertEqual(self.note.read_text(encoding="utf-8"), before)

    def test_unknown_feature_and_broken_file_are_refused(self):
        self.refuse(self.desk("comments", "ない機能"), FEATURE)
        self.comments.parent.mkdir(parents=True)
        self.comments.write_text("[")
        self.refuse(self.desk("check", FEATURE), "JSONとして読めない")


if __name__ == "__main__":
    unittest.main()
