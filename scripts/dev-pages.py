"""Serve the illustrated reader's local feed API alongside the Astro dev server."""
import os
from pathlib import Path
import subprocess
import sys
from threading import Thread, Lock
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "reader"))
from server import Handler, ThreadingHTTPServer
import public_edition


class PublicHandler(Handler):
    cache = {}
    lock = Lock()

    def api(self, path, query):
        if path not in {"/api/public/edition", "/api/public/watch", "/api/public/following"} or query:
            return self._send(404, {"error": "Unknown public feed"})
        with self.lock:
            updated, data = self.cache.get(path, (0, None))
            if time.time() - updated > 900:
                try:
                    if path == "/api/public/watch":
                        data = public_edition.watch()
                        self.cache[path] = (time.time(), data)
                    else:
                        news, following = public_edition.gather_with_following(max_age=900)
                        now = time.time()
                        self.cache["/api/public/edition"] = (now, news)
                        self.cache["/api/public/following"] = (now, following)
                        data = news if path == "/api/public/edition" else following
                except (RuntimeError, OSError):
                    if not data:
                        return self._send(503, {"error": "Feed unavailable"})
        return self._send(200, data)

    def do_POST(self):
        self._send(405, {"error": "Read-only edition"})


def main():
    with ThreadingHTTPServer(("127.0.0.1", 0), PublicHandler) as api:
        Thread(target=api.serve_forever, daemon=True).start()
        env = dict(os.environ, OPENBAND_LOCAL_READER=f"http://127.0.0.1:{api.server_port}")
        try:
            # Keep Astro in this process group so its feed API lives for the same session.
            return subprocess.call([ROOT / "node_modules/.bin/astro", "dev", "--ignore-lock", *sys.argv[1:]], cwd=ROOT, env=env)
        except KeyboardInterrupt:
            return 0
        finally:
            api.shutdown()


if __name__ == "__main__":
    sys.exit(main())
