"""スキルのスクリプト(--check、based-on、review.py)を、付属の見本と小さなリポジトリで確かめる
  python3 vscode/ai-desk/test/test_scripts.py"""
import json, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

SKILLS = Path(__file__).resolve().parents[3] / "plugins/my-skills/skills"
ONBOARDING, SPEC_QA = SKILLS / "onboarding/scripts/build.py", SKILLS / "spec-qa/scripts/build_spec.py"
TASKIFY, PLAN = SKILLS / "taskify/scripts/build_tasks.py", SKILLS / "plan-impl/scripts/plan.py"
REVIEW = SKILLS / "plan-impl/scripts/review.py"
FEATURE = "見本"


def run(*command, cwd=None):
    return subprocess.run([str(x) for x in command], capture_output=True, text=True, cwd=cwd)


def python(*command):
    return run(sys.executable, "-B", *command)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


class InTemporaryFolder(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name).resolve()
        self.repo = self.folder / "repo"


class CheckAndNotes(InTemporaryFolder):
    """.ai/ の決まった置き場に、見本を並べる"""

    def setUp(self):
        super().setUp()
        shutil.copytree(SKILLS / "taskify/examples/repo", self.repo)
        docs = self.repo / ".ai/docs"
        self.base, self.spec = docs / "onboarding.json", docs / f"specs/{FEATURE}.json"
        self.tasks, self.note = docs / f"tasks/{FEATURE}.json", self.repo / f".ai/ui/based-on/{FEATURE}.json"
        write(self.base, read(SKILLS / "taskify/examples/onboarding.json"))
        write(self.spec, read(SKILLS / "taskify/examples/spec.json"))
        write(self.tasks, read(SKILLS / "taskify/examples/tasks.json"))

    def check(self, script, content):
        done = python(script, content, "--check", "--repo", self.repo)
        self.assertEqual(done.stderr, "")
        result = json.loads(done.stdout)
        self.assertEqual(done.returncode, 1 if result["エラー"] else 0)
        return result

    def change(self, path, edit):
        data = read(path)
        edit(data)
        write(path, data)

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
        python(SPEC_QA, examples / "spec.json", self.folder / "s.html", "--repo", examples / "repo", "--base", examples / "onboarding.json")
        self.assertTrue((self.folder / "s.html").exists())
        self.assertEqual(list(examples.rglob("based-on")), [])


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

    def test_missing_plan_is_refused(self):
        shutil.rmtree(self.work)
        self.assertIn("作業場所", self.refused("view"))


class SharedFile(unittest.TestCase):
    def test_based_on_is_the_same_everywhere(self):
        copies = [(SKILLS / name / "scripts/based_on.py").read_bytes() for name in ("spec-qa", "taskify", "plan-impl")]
        self.assertEqual(len(set(copies)), 1)


if __name__ == "__main__":
    unittest.main()
