"""テスト観点を画面で選び、JSONに保存する小さなサーバー。このPCからだけつながる"""
import json, os, secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread

HOST = "127.0.0.1"
MAX_BODY = 100_000


def read(content):
    return json.loads(content.read_text(encoding="utf-8"))


def save_choice(content, viewpoint, chosen):
    """保存のたびに読み直し、選んだところだけを書き換える。書きかけのファイルは残さない"""
    data = read(content)
    test = next((x for x in data["テスト観点"] if x["観点"] == viewpoint), None)
    if not test or chosen not in [name for name, _ in test.get("選択肢", [])]:
        return False
    test["選んだ案"] = chosen
    draft = content.with_name(content.name + ".tmp")
    draft.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(draft, content)
    return True


def serve(content, page_of):
    token, lock = secrets.token_urlsafe(), Lock()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/" or not self.from_here():
                return self.reply(404)
            self.reply(200, page_of(read(content), token), "text/html; charset=utf-8")

        def do_POST(self):
            # ほかのサイトのページから書き換えられないように、画面に渡した合言葉を確かめる
            if not self.from_here() or not secrets.compare_digest(self.headers.get("X-Token", ""), token):
                return self.reply(403)
            if self.path == "/done":
                self.reply(204)
                Thread(target=server.shutdown).start()
                return
            size = int(self.headers.get("Content-Length", 0))
            if self.path != "/choice" or size > MAX_BODY:
                return self.reply(404)
            sent = json.loads(self.rfile.read(size))
            with lock:
                saved = save_choice(content, sent.get("観点"), sent.get("案"))
            self.reply(204 if saved else 409)

        def from_here(self):
            return self.headers.get("Host") in (f"{HOST}:{server.server_port}", f"localhost:{server.server_port}")

        def reply(self, status, body="", kind="text/plain; charset=utf-8"):
            raw = body.encode()
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer((HOST, 0), Handler)
    print(f"http://localhost:{server.server_port}/#test", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    server.server_close()
