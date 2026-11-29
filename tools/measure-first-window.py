"""Measure native Win32 window show and app script readiness on a private desktop.

Each fresh-profile run gets empty WebView2 and bundle extraction directories.
A locally built portable ZIP is extracted to a new directory for every fresh run.
Those copies have the same binary hash. Only its first launch can measure a
previously unseen build. This does not flush OS file caches or measure pixels
displayed on the interactive desktop.
"""

import argparse
from contextlib import closing
import ctypes
from ctypes import wintypes as w
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid
import zipfile


class StartupInfo(ctypes.Structure):
    _fields_ = [
        ("cb", w.DWORD), ("reserved", w.LPWSTR), ("desktop", w.LPWSTR), ("title", w.LPWSTR),
        ("x", w.DWORD), ("y", w.DWORD), ("width", w.DWORD), ("height", w.DWORD),
        ("chars_x", w.DWORD), ("chars_y", w.DWORD), ("fill", w.DWORD), ("flags", w.DWORD),
        ("show", w.WORD), ("reserved_size", w.WORD), ("reserved_bytes", ctypes.c_void_p),
        ("stdin", w.HANDLE), ("stdout", w.HANDLE), ("stderr", w.HANDLE),
    ]


class ProcessInfo(ctypes.Structure):
    _fields_ = [("process", w.HANDLE), ("thread", w.HANDLE), ("pid", w.DWORD), ("tid", w.DWORD)]


ULONG_PTR = ctypes.c_size_t
BENCHMARK_DESKTOP_ACCESS = 0x43  # READOBJECTS | CREATEWINDOW | ENUMERATE
BENCHMARK_PROCESS_FLAGS = 0x08000404  # NO_WINDOW | UNICODE_ENVIRONMENT | SUSPENDED
WAIT_TIMEOUT = 258


class BasicJobLimits(ctypes.Structure):
    _fields_ = [("process_time", ctypes.c_int64), ("job_time", ctypes.c_int64), ("flags", w.DWORD),
                ("min_working_set", ULONG_PTR), ("max_working_set", ULONG_PTR), ("active_count", w.DWORD),
                ("affinity", ULONG_PTR), ("priority", w.DWORD), ("schedule", w.DWORD)]


class ExtendedJobLimits(ctypes.Structure):
    _fields_ = [("basic", BasicJobLimits), ("io", ctypes.c_uint64 * 6), ("process_memory", ULONG_PTR),
                ("job_memory", ULONG_PTR), ("peak_process_memory", ULONG_PTR), ("peak_job_memory", ULONG_PTR)]


class JobAccounting(ctypes.Structure):
    _fields_ = [("times", ctypes.c_int64 * 4), ("faults", w.DWORD), ("processes", w.DWORD),
                ("active", w.DWORD), ("terminated", w.DWORD)]


def winapi(library, name, result, *args):
    function = getattr(library, name)
    function.restype = result
    function.argtypes = args
    return function


if sys.platform != "win32":
    raise SystemExit("This benchmark requires Windows and the desktop runtime.")

kernel = ctypes.WinDLL("kernel32", use_last_error=True)
user = ctypes.WinDLL("user32", use_last_error=True)
enum_callback = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
enum_windows = winapi(user, "EnumDesktopWindows", w.BOOL, w.HANDLE, enum_callback, w.LPARAM)
get_title = winapi(user, "GetWindowTextW", ctypes.c_int, w.HWND, w.LPWSTR, ctypes.c_int)
get_window_class = winapi(user, "GetClassNameW", ctypes.c_int, w.HWND, w.LPWSTR, ctypes.c_int)
get_window_pid = winapi(user, "GetWindowThreadProcessId", w.DWORD, w.HWND, ctypes.POINTER(w.DWORD))
is_visible = winapi(user, "IsWindowVisible", w.BOOL, w.HWND)
create_desktop = winapi(user, "CreateDesktopW", w.HANDLE, w.LPCWSTR, w.LPCWSTR, ctypes.c_void_p, w.DWORD, w.DWORD, ctypes.c_void_p)
close_desktop = winapi(user, "CloseDesktop", w.BOOL, w.HANDLE)
create_process = winapi(kernel, "CreateProcessW", w.BOOL, w.LPCWSTR, w.LPWSTR, ctypes.c_void_p,
                        ctypes.c_void_p, w.BOOL, w.DWORD, ctypes.c_void_p, w.LPCWSTR,
                        ctypes.POINTER(StartupInfo), ctypes.POINTER(ProcessInfo))
create_job = winapi(kernel, "CreateJobObjectW", w.HANDLE, ctypes.c_void_p, w.LPCWSTR)
set_job_limits = winapi(kernel, "SetInformationJobObject", w.BOOL, w.HANDLE, ctypes.c_int,
                        ctypes.c_void_p, w.DWORD)
assign_job = winapi(kernel, "AssignProcessToJobObject", w.BOOL, w.HANDLE, w.HANDLE)
query_job = winapi(kernel, "QueryInformationJobObject", w.BOOL, w.HANDLE, ctypes.c_int, ctypes.c_void_p,
                   w.DWORD, ctypes.POINTER(w.DWORD))
terminate_job = winapi(kernel, "TerminateJobObject", w.BOOL, w.HANDLE, w.UINT)
wait_process = winapi(kernel, "WaitForSingleObject", w.DWORD, w.HANDLE, w.DWORD)
get_exit_code = winapi(kernel, "GetExitCodeProcess", w.BOOL, w.HANDLE, ctypes.POINTER(w.DWORD))
resume_thread = winapi(kernel, "ResumeThread", w.DWORD, w.HANDLE)
terminate = winapi(kernel, "TerminateProcess", w.BOOL, w.HANDLE, w.UINT)
close_handle = winapi(kernel, "CloseHandle", w.BOOL, w.HANDLE)
local_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def checked(value):
    if not value:
        raise ctypes.WinError(ctypes.get_last_error())
    return value


def visible_main_window(desktop, pid):
    shown = needs_attention = False

    @enum_callback
    def visit(window, _):
        nonlocal shown, needs_attention
        owner = w.DWORD()
        get_window_pid(window, ctypes.byref(owner))
        if owner.value == pid and is_visible(window):
            text = ctypes.create_unicode_buffer(256)
            cls = ctypes.create_unicode_buffer(256)
            get_title(window, text, len(text))
            get_window_class(window, cls, len(cls))
            if text.value == "Warframe Companion":
                shown |= cls.value == "Photino"
                needs_attention |= cls.value == "#32770"
        return True

    enum_windows(desktop, visit, 0)
    if needs_attention:
        raise RuntimeError("Application displayed a startup error dialog on the private desktop")
    return shown


def startup_stages(profile):
    log = profile / "startup-timing.log"
    try:
        return log.read_text(encoding="ascii").splitlines()
    except (FileNotFoundError, PermissionError):
        return []


def prepare_profile(profile):
    profile.mkdir()
    # Blank keys skip RegisterHotKey. This writes only a temporary test database.
    with closing(sqlite3.connect(profile / "state.sqlite")) as db, db:
        db.execute("CREATE TABLE documents(key TEXT PRIMARY KEY,value TEXT NOT NULL)")
        db.execute("INSERT INTO documents VALUES(?,?)", ("settings", json.dumps({
            "hotkey_rewards": "", "hotkey_riven": "", "memory_scan_enabled": False,
            "overlay_enabled": False, "riven_overlay_enabled": False, "ocr_enabled": False,
            "notify": False, "notify_fissures": False, "notify_baro": False, "notify_foundry": False,
        })))


def close_benchmark_job(job):
    try:
        # A WebView2 child may still be shutting down after the app exits.
        checked(terminate_job(job, 1))
        accounting = JobAccounting()
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            checked(query_job(job, 1, ctypes.byref(accounting), ctypes.sizeof(accounting), None))
            if accounting.active == 0:
                return
            time.sleep(.02)
        raise TimeoutError("A benchmark child remained after job termination")
    finally:
        checked(close_handle(job))


def measure(executable, profile, timeout, restart=False):
    if not restart:
        prepare_profile(profile)
    else:
        (profile / "startup-timing.log").unlink()
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    name = "WfcBenchmark-" + uuid.uuid4().hex
    # DESKTOP_READOBJECTS | DESKTOP_CREATEWINDOW | DESKTOP_ENUMERATE. No SwitchDesktop.
    desktop = checked(create_desktop(name, None, None, 0, BENCHMARK_DESKTOP_ACCESS, None))
    proc = ProcessInfo()
    job = None
    try:
        job = checked(create_job(None, None))
        limits = ExtendedJobLimits()
        limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        checked(set_job_limits(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)))
        options = StartupInfo(cb=ctypes.sizeof(StartupInfo), desktop=name, flags=0x80)  # STARTF_FORCEOFFFEEDBACK
        args = ctypes.create_unicode_buffer(subprocess.list2cmdline([
            str(executable), "--offline", "--no-game", "--data-dir", str(profile), "--port", str(port),
        ]))
        env = {**os.environ, "DOTNET_BUNDLE_EXTRACT_BASE_DIR": str(profile / "extraction"),
               "WEBVIEW2_USER_DATA_FOLDER": str(profile / "webview"),
               "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS":
                   "--no-first-run --disable-background-networking --disable-component-update "
                   "--proxy-server=http://127.0.0.1:9 --host-resolver-rules=\"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1\"",
               "WFC_CREATE_FILETIME": str(time.time_ns() // 100 + 116444736000000000)}
        environment = ctypes.create_unicode_buffer("\0".join(
            f"{key}={value}" for key, value in sorted(env.items(), key=lambda pair: pair[0].casefold())) + "\0")
        started_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
        started = time.perf_counter()
        checked(create_process(str(executable), args, None, None, False, BENCHMARK_PROCESS_FLAGS,
                               ctypes.cast(environment, ctypes.c_void_p), str(executable.parent),
                               ctypes.byref(options), ctypes.byref(proc)))
        creation = time.perf_counter() - started
        checked(assign_job(job, proc.process))
        if resume_thread(proc.thread) == 0xFFFFFFFF:
            raise ctypes.WinError(ctypes.get_last_error())
        shown = None
        ready = None
        log = []
        while time.perf_counter() - started < timeout:
            if wait_process(proc.process, 0) == 0:
                raise RuntimeError(f"Application exited before readiness. Startup stages: {startup_stages(profile)}")
            if shown is None and visible_main_window(desktop, proc.pid):
                shown = time.perf_counter() - started
            log = startup_stages(profile)
            if ready is None and any(stage.endswith(" ui-script-ready") for stage in log):
                ready = time.perf_counter() - started
            if shown is not None and ready is not None:
                break
            time.sleep(.01)
        if shown is None or ready is None:
            raise TimeoutError(f"Window or script was not ready ({shown=}, {ready=}). Startup stages: {log}")
        token = (profile / f"api-{port}.auth").read_text().removeprefix("Authorization: ").strip()
        request = urllib.request.Request(f"http://127.0.0.1:{port}/api/quit", data=b"{}",
                                         headers={"Authorization": token, "Content-Type": "application/json"})
        with local_http.open(request, timeout=3) as response:
            if response.status != 200:
                raise RuntimeError(f"Local shutdown returned {response.status}")
        if wait_process(proc.process, 5000):
            raise TimeoutError("Desktop process did not exit cleanly")
        exit_code = w.DWORD()
        checked(get_exit_code(proc.process, ctypes.byref(exit_code)))
        if exit_code.value:
            raise RuntimeError(f"Desktop process returned exit code {exit_code.value}")
        return {"started_at_utc": started_at, "process_creation_ms": round(creation * 1000), "window_shown_ms": round(shown * 1000),
                "ui_script_ready_ms": round(ready * 1000), "window_class": "Photino", "stages": log}
    finally:
        try:
            if proc.process:
                try:
                    if wait_process(proc.process, 0) == WAIT_TIMEOUT:
                        # Also handles a process which failed assignment while suspended.
                        checked(terminate(proc.process, 1))
                        if wait_process(proc.process, 5000):
                            raise TimeoutError("The benchmark app remained after termination")
                finally:
                    close_handle(proc.thread)
                    close_handle(proc.process)
        finally:
            try:
                if job:
                    close_benchmark_job(job)
            finally:
                checked(close_desktop(desktop))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def extract_portable(source, directory):
    started = time.perf_counter()
    with zipfile.ZipFile(source) as archive:
        manifest = json.loads(archive.read("build-manifest.json"))
        if manifest.get("runtime") != "win-x64" or manifest.get("edition") not in ("split-portable", "single-file-portable"):
            raise ValueError("Choose a Windows split or single-file portable ZIP.")
        archive.extractall(directory)
    return directory / "Start Warframe Companion.exe", round((time.perf_counter() - started) * 1000)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path, help="Windows package entry point or portable ZIP")
    parser.add_argument("--runs", type=int, choices=range(1, 6), default=3, help="number of fresh profiles")
    parser.add_argument("--timeout", type=float, default=35)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    package = args.package.resolve(strict=True)
    zipped = package.suffix.lower() == ".zip"
    if zipped and Path(str(package) + ":Zone.Identifier").is_file():
        parser.error("Pass the executable from your normal Windows extraction for a downloaded ZIP.")
    with tempfile.TemporaryDirectory(prefix="wfc-window-") as scratch:
        root = Path(scratch)
        runs = []
        for index in range(args.runs):
            profile = root / f"profile-{index}"
            executable, extraction = extract_portable(package, root / f"package-{index}") if zipped else (package, None)
            result = measure(executable, profile, args.timeout)
            extracted = f", {extraction} ms ZIP extraction" if extraction is not None else ""
            print(f"Fresh profile {index + 1}: {result['process_creation_ms']} ms CreateProcess, "
                  f"{result['window_shown_ms']} ms window, {result['ui_script_ready_ms']} ms script{extracted}", flush=True)
            runs.append({"restart": False, "archive_extraction_ms": extraction, **result})
        result = measure(executable, profile, args.timeout, restart=True)
        print(f"Repeat profile: {result['process_creation_ms']} ms CreateProcess, "
              f"{result['window_shown_ms']} ms window, {result['ui_script_ready_ms']} ms script", flush=True)
        runs.append({"restart": True, "archive_extraction_ms": None, **result})
        if args.report:
            report = {"binary_sha256": digest(executable), "archive_sha256": digest(package) if zipped else None,
                      "runs": runs}
            args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
