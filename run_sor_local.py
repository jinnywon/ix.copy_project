"""Start the ix front server, Invoice Review and the SOR register on loopback."""

import argparse
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import urlopen
import webbrowser


ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"


def check_children(children):
    for name, process in children:
        if process.poll() is not None:
            raise SystemExit(f"{name} stopped (exit {process.returncode}). See its output above.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8770, help="ix port; the next two ports are used internally")
    parser.add_argument("--database", type=Path)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--preview-as", choices=("S1", "S2", "S3", "S4", "S5", "viewer", "admin"),
                        default="S5", help="Fixed simulated account for this local ix process")
    args = parser.parse_args()
    if not 1 <= args.port <= 65533:
        parser.error("Choose a port between 1 and 65533.")
    base = f"http://{HOST}:{args.port}"
    if not args.database:
        try:
            with urlopen(base + "/sor/api/health", timeout=.5) as response:
                health = json.load(response)
                if (health.get("app") == "ix-sor-local" and health.get("revision") == 12
                        and health.get("profile") == args.preview_as):
                    print(f"Local ix is running: {base}/compare/", flush=True)
                    if not args.no_browser:
                        webbrowser.open(base + "/compare/")
                    return
        except (OSError, URLError, ValueError):
            pass
    for port in range(args.port, args.port + 3):
        with socket.socket() as probe:
            try:
                probe.bind((HOST, port))
            except OSError:
                parser.exit(1, f"Port {port} is in use. Close the local ix window or use --port.\n")

    sor_port = str(args.port + 2)
    sor = [sys.executable, "-u", "app.py", "--port", sor_port, "--frontend-port", str(args.port),
           "--preview-as", args.preview_as]
    if args.database:
        sor.extend(["--database", str(args.database.resolve())])
    compare = [sys.executable, "-m", "streamlit", "run", "app.py", "--server.address", HOST,
               "--server.port", str(args.port + 1), "--server.baseUrlPath", "compare",
               "--server.headless", "true", "--browser.gatherUsageStats", "false"]
    children = []
    # Each run gets empty Xero/settings storage. The SOR database persists separately.
    with tempfile.TemporaryDirectory(prefix="ix-sor-preview-") as scratch:
        system_vars = {"PATH", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "APPDATA",
                       "LOCALAPPDATA", "USERPROFILE", "HOME", "TEMP", "TMP", "TMPDIR", "LANG"}
        env = {k: v for k, v in os.environ.items() if k.upper() in system_vars}
        env.update(IX_SOR_PREVIEW="1", PORT=str(args.port), SOR_LOCAL_PORT=sor_port,
                   COMPARE_UPSTREAM=f"http://{HOST}:{args.port + 1}", APP_BASE_URL=base,
                   SESSION_SECRET=secrets.token_hex(32), NODE_ENV="production",
                   DATA_DIR=scratch, XERO_DATA_DIR=scratch, PYTHONUTF8="1",
                   APPS_DIR=str(ROOT / "xero-apps"))
        # Keep the mailbox settings scoped to the register process.
        mail_keys = ("SOR_MAIL_DOMAIN", "SOR_GRAPH_TENANT_ID", "SOR_GRAPH_CLIENT_ID", "SOR_GRAPH_CLIENT_SECRET")
        sor_env = env.copy()
        sor_env.update({key: os.environ[key] for key in mail_keys if key in os.environ})
        try:
            for name, command, folder in [("SOR", sor, "sor"), ("Compare", compare, "compare"),
                                          ("ix", ["node", "dist/index.cjs"], "setup")]:
                child_env = sor_env if folder == "sor" else env
                children.append((name, subprocess.Popen(command, cwd=ROOT / folder, env=child_env)))
            deadline = time.monotonic() + 60
            while time.monotonic() < deadline:
                check_children(children)
                try:
                    with urlopen(base + "/compare/_stcore/health", timeout=1) as response:
                        compare_ready = response.read(16).strip() == b"ok"
                    with urlopen(base + "/sor/api/health", timeout=1) as response:
                        if json.load(response).get("app") == "ix-sor-local" and compare_ready:
                            break
                except (OSError, URLError, ValueError):
                    pass
                time.sleep(.25)
            else:
                raise SystemExit("Local ix did not become ready within 60 seconds.")
            print(f"ix ready: {base}/compare/   (Ctrl+C to stop)", flush=True)
            if not args.no_browser:
                webbrowser.open(base + "/compare/")
            while True:
                check_children(children)
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            for _, process in reversed(children):
                if process.poll() is None:
                    process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


if __name__ == "__main__":
    main()
