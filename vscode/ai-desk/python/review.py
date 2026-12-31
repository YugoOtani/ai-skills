#!/usr/bin/env python3
"""拡張の裏で動くサーバー。最初の1行に、つなぎ先と合言葉をJSONで出す。標準入力が閉じたら止まる
  review.py 計画フォルダ"""
import fcntl, json, os, secrets, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from session import ADOPT, REJECT, Refused, Review

HOST = "127.0.0.1"
MAX_BODY = 200_000


def act(review, sent):
    actions = {
        ADOPT: lambda: review.adopt(sent["印"]),
        "取り消す": lambda: review.withdraw(sent["印"]),
        REJECT: lambda: review.reject(sent["印"], sent.get("文", "")),
        "コメント": lambda: review.comment(sent["印"], sent.get("どの文"), sent.get("文", "")),
        "コメントを消す": lambda: review.remove_comment(sent["番号"]),
        "見た": lambda: review.seen(sent["印"]),
        "作り直す": review.remake,
        "読み直す": review.reload,
    }
    if sent.get("操作") not in actions:
        raise Refused("知らない操作です")
    with review.lock:
        actions[sent["操作"]]()
        review.save()


def make_handler(review, token):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if not self.trusted():
                return self.reply(403)
            if self.path == "/view":
                with review.lock:
                    return self.send_data({"版": review.version, **review.view})
            if self.path == "/state":
                return self.send_data(review.state())
            self.reply(404)

        def do_POST(self):
            size = int(self.headers.get("Content-Length", 0))
            if not self.trusted() or size > MAX_BODY:
                return self.reply(403)
            if self.path != "/act":
                return self.reply(404)
            try:
                act(review, json.loads(self.rfile.read(size) or b"{}"))
            except Refused as refused:
                return self.reply(409, str(refused))
            self.send_data(review.state())

        def trusted(self):
            """ほかのプログラムから操作されないように、拡張に渡した合言葉を確かめる"""
            return secrets.compare_digest(self.headers.get("X-Token", ""), token)

        def send_data(self, data):
            self.reply(200, json.dumps(data, ensure_ascii=False), "application/json; charset=utf-8")

        def reply(self, status, body="", kind="text/plain; charset=utf-8"):
            raw = body.encode()
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, *_):
            pass

    return Handler


def lock_plan(plan):
    """同じ計画を2つの画面で開くと記録が壊れるので、1つだけにする"""
    folder = os.open(plan, os.O_RDONLY)
    try:
        fcntl.flock(folder, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise Refused("この計画は、別のウィンドウで開いています")
    return folder


def stop_with_parent(server):
    sys.stdin.read()
    server.shutdown()


def main():
    plan = Path(sys.argv[1]).resolve()
    try:
        held = lock_plan(plan)
        review = Review(plan)
    except Refused as refused:
        sys.exit(str(refused))
    token = secrets.token_urlsafe()
    server = ThreadingHTTPServer((HOST, 0), make_handler(review, token))
    server.daemon_threads = True
    print(json.dumps({"つなぎ先": f"http://{HOST}:{server.server_port}", "合言葉": token}, ensure_ascii=False), flush=True)
    Thread(target=stop_with_parent, args=(server,), daemon=True).start()
    server.serve_forever()
    os.close(held)


if __name__ == "__main__":
    main()
