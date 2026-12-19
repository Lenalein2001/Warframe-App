"""Exercise the application shell in isolated, offscreen Edge using offline API fixtures."""
import argparse
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
ROUTES = ("state settings changelog hotkeys history overview/details mastery/overview primes/overview relics/guide "
          "fissures world standing foundry trade/review rivens riven/result tasks farming/hud inventory inventory/changes inventory/copies").split()


class Result(HTMLParser):
    def __init__(self):
        super().__init__()
        self.attrs = {}

    def handle_starttag(self, tag, attrs):
        if tag == "body":
            self.attrs = dict(attrs)


def sample(executable, temporary):
    data = temporary / "data"
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    env = {**os.environ, "DOTNET_BUNDLE_EXTRACT_BASE_DIR": str(temporary / "native")}
    args = [str(executable), "--headless", "--offline", "--no-game", "--data-dir", str(data), "--port", str(port)]
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    process = subprocess.Popen(args, env=env, creationflags=subprocess.CREATE_NO_WINDOW,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        auth_file = data / f"api-{port}.auth"
        deadline = time.monotonic() + 60
        def get(path, payload=None):
            credential = auth_file.read_text().removeprefix("Authorization: ").strip()
            body = json.dumps(payload).encode() if payload is not None else None
            req = urllib.request.Request(f"http://127.0.0.1:{port}/{path}", data=body,
                                         headers={"Authorization": credential, "Content-Type": "application/json"})
            with http.open(req, timeout=5) as response:
                return response.headers.get_content_type(), response.read()

        while True:
            try:
                state = json.loads(get("api/state")[1])
                break
            except OSError:
                if process.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError("Isolated engine did not start")
                time.sleep(.05)
        assert state["accounts"] == []
        fixtures = {route: json.loads(get("api/" + route)[1]) for route in ROUTES}
        web = ROOT / "web"
        resources = {"/": get("")}
        mime, overlay = get("overlay.html?bridge=photino")
        # Supply only the native WebView messaging methods in the isolated frame.
        shim = (b"<head><script>window.external.receiveMessage=fn=>window.deliver=fn;"
                b"window.external.sendMessage=msg=>document.body.dataset.bridge=msg;</script>")
        resources["/fixture-overlay.html"] = (mime, overlay.replace(b"<head>", shim, 1))
        for theme in ("abyssal", "verdigris", "lotus", "orokin"):
            get("api/settings", {"ui_theme": theme})
            for bridge in ("native", "photino"):
                mime, themed = get("overlay.html?bridge=" + bridge)
                marker = f'data-theme="{theme}"'.encode()
                assert (marker in themed) == (theme != "orokin"), (bridge, theme)
                if bridge == "photino":
                    resources[f"/fixture-overlay-{theme}.html"] = (mime, themed.replace(b"<head>", shim, 1))
        for asset in web.rglob("*"):
            if asset.is_file() and asset.suffix in {".js", ".mjs", ".css", ".woff2", ".ttf", ".png", ".json"}:
                path = asset.relative_to(web).as_posix()
                resources["/" + path] = get(path)
        return fixtures, resources
    finally:
        process.terminate()
        process.wait(timeout=15)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path)
    parser.add_argument("--browser", type=Path, default=Path(os.environ.get("ProgramFiles(x86)", "")) /
                        "Microsoft/Edge/Application/msedge.exe")
    parser.add_argument("--screenshots", type=Path, help="Optional output directory for offscreen fixture screenshots")
    parser.add_argument("--preview", choices=["overlays", "relic-planner", "kim", "kim-overlay"], default="overlays")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="wfc-navigation-") as tmp:
        work = Path(tmp)
        fixtures, resources = sample(args.executable.resolve(), work)
        index = resources["/"][1].replace(b'src="js/main.js"', b'src="/test-shell.js"')
        resources.update({"/": ("text/html", index),
                          "/test-shell.js": ("text/javascript", (ROOT / "tests/navigation-smoke.js").read_bytes()),
                          "/fixture.json": ("application/json", json.dumps(fixtures).encode())})
        # Some Windows Edge launchers exit before the headless child produces
        # stdout. Accept the same page assertions over the fixture server.
        completed = threading.Event()
        report = {}

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                if self.path != report_path or not 0 < length <= 16384:
                    self.send_error(400)
                    return
                report.update(json.loads(self.rfile.read(length)))
                self.send_response(204)
                self.end_headers()
                completed.set()

            def do_GET(self):
                path = self.path.split("?")[0]
                if path not in resources:
                    self.send_error(404)
                    return
                mime, content = resources[path]
                self.send_response(200)
                self.send_header("Content-Type", mime + "; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                try:
                    self.wfile.write(content)
                except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                    pass  # A disposed page can cancel an outstanding icon or font request.
        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                for width, height in [(1280, 900), (840, 630)]:
                    completed.clear()
                    report.clear()
                    report_path = "/result-" + secrets.token_hex(16)
                    cmd = [str(args.browser), "--headless=new", "--disable-gpu", "--no-first-run", "--disable-sync",
                           "--disable-extensions", "--disable-background-networking", "--no-proxy-server",
                           "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                           "--user-data-dir=" + str(work / f"edge-{width}"), f"--window-size={width},{height}",
                           "--virtual-time-budget=15000", "--dump-dom"]
                    if width == 840:
                        cmd.append("--force-prefers-reduced-motion")
                    if args.screenshots:
                        args.screenshots.mkdir(exist_ok=True, parents=True)
                        cmd.append("--screenshot=" + str(args.screenshots.resolve() / f"navigation-{width}.png"))
                    cmd.append(f"http://127.0.0.1:{server.server_port}/?preview={args.preview}&report={report_path}")
                    output = subprocess.run(cmd, capture_output=True, timeout=60, creationflags=subprocess.CREATE_NO_WINDOW,
                                            check=True).stdout.decode("utf8")
                    result = Result()
                    result.feed(output)
                    if not output.strip():
                        assert completed.wait(30), "Headless browser returned no navigation results"
                        result.attrs = dict(report)
                        time.sleep(.5)  # Let the detached browser release its temporary profile.
                    assert result.attrs.get("data-result") == "passed", result.attrs
                    assert int(result.attrs["data-checks"]) > 0
                    print(f"{width}x{height}: {result.attrs['data-checks']} navigation checks passed")
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    main()
