"""Serve the illustrated reader's local feed API alongside the Astro dev server."""
import os
from pathlib import Path
import subprocess
import sys
from threading import Thread

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "reader"))
from server import Handler, ThreadingHTTPServer


def main():
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as api:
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
