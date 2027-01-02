"""成果物の行番号が指すコードを読む。行番号はJSONの「コミット」の時点のものなので、今のファイルとは行がずれうる
spec-qa、taskify に同じものを置く。1つを直したら、もう1つも直す"""
import posixpath, subprocess


class Code:
    """リポジトリの、ある時点のファイル。commit を省くと、今の作業ツリー"""

    def __init__(self, repo, commit=None):
        self.repo, self.commit = repo, commit
        self.name = f"コミット {commit} の時点" if commit else "今のファイル"
        self.loaded = {}

    def content(self, path):
        """その時点にないファイルと、リポジトリの外は None"""
        if path not in self.loaded:
            self.loaded[path] = self.read_committed(path) if self.commit else self.read_today(path)
        return self.loaded[path]

    def has(self, path):
        return self.content(path) is not None

    def lines(self, path):
        return (self.content(path) or b"").decode("utf-8", errors="replace").splitlines()

    def read_committed(self, path):
        inside = posixpath.normpath(path)
        if inside.startswith(("/", "../")):
            return None
        # ./ を付けると、Gitの一番上からでなく、リポジトリのフォルダから探す
        done = subprocess.run(["git", "-C", str(self.repo), "cat-file", "blob", f"{self.commit}:./{inside}"], capture_output=True)
        return None if done.returncode else done.stdout

    def read_today(self, path):
        target = (self.repo / path).resolve()
        return target.read_bytes() if target.is_relative_to(self.repo) and target.is_file() else None


def changed_files(code, paths):
    """今のファイルと中身が違うもの。改行の記号の違いは見ない"""
    today = Code(code.repo)
    return [path for path in dict.fromkeys(paths) if code.has(path) != today.has(path) or code.lines(path) != today.lines(path)]


def changed_warnings(code, paths):
    return [f"{path}: {code.name}と今とで、ファイルの中身が違う" for path in changed_files(code, paths)]
