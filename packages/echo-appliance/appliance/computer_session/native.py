# Provenance: echo-tv, echo_tv/native.py
"""Native Linux shell and on-demand floating workspace (system WebKit only)."""

import json
import os
import select
import signal
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path


class Computer:
    def __init__(self, url="", *, rpc_timeout=8, max_reply=100000, data_root=None):
        self.url, self.process = url, None
        self.lock = threading.RLock()
        self.rpc_timeout = rpc_timeout
        self.max_reply = max_reply
        self.data_root = data_root
        self.pending = bytearray()

    def status(self):
        with self.lock:
            p = self.process
            return {
                "running": bool(p and p.poll() is None),
                "pid": p.pid if p and p.poll() is None else None,
            }

    def _argv(self):
        return [sys.executable, "-m", "appliance.computer_session.viewer"]

    def _environment(self):
        env = dict(os.environ)
        if self.data_root is not None:
            env["ECHO_TV_DATA_DIR"] = str(self.data_root)
        return env

    def open(self):
        with self.lock:
            if self.status()["running"]:
                self.action({"action": "present"})
                return
            if os.name == "posix":
                import importlib.util

                if importlib.util.find_spec("appliance.computer_session") is None:
                    raise ValueError("请先安装 echo-os-computer 独立电脑组件包")
            self.close()
            self.process = subprocess.Popen(
                self._argv(),
                env=self._environment(),
                start_new_session=True,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                bufsize=0,
            )
            if os.name == "posix":
                os.set_blocking(self.process.stdin.fileno(), False)
                os.set_blocking(self.process.stdout.fileno(), False)
            self.pending.clear()

    def action(self, arguments):
        with self.lock:
            if not self.status()["running"]:
                raise ValueError("电脑窗口尚未启动")
            ident = uuid.uuid4().hex
            payload = (json.dumps({**arguments, "id": ident}) + "\n").encode()
            if len(payload) > 65536:
                raise ValueError("电脑请求过大")
            until = time.monotonic() + self.rpc_timeout
            p = self.process
            try:
                offset = 0
                while offset < len(payload):
                    if not select.select([], [p.stdin], [], max(0, until - time.monotonic()))[1]:
                        raise TimeoutError()
                    try:
                        offset += os.write(p.stdin.fileno(), payload[offset:])
                    except BlockingIOError:
                        continue
                while time.monotonic() < until:
                    while b"\n" in self.pending:
                        line, _, rest = self.pending.partition(b"\n")
                        self.pending = bytearray(rest)
                        result = json.loads(line)
                        if not isinstance(result, dict):
                            raise ConnectionError()
                        if result.get("id") == ident:
                            if "error" in result:
                                return self._command_error(result["error"])
                            return result.get("result")
                    if not select.select([p.stdout], [], [], max(0, until - time.monotonic()))[0]:
                        raise TimeoutError()
                    try:
                        chunk = os.read(p.stdout.fileno(), 65536)
                    except BlockingIOError:
                        continue
                    if not chunk:
                        raise ConnectionError()
                    self.pending.extend(chunk)
                    if len(self.pending) > self.max_reply:
                        raise ConnectionError()
                raise TimeoutError()
            except _CommandError as exc:
                raise ValueError(str(exc)) from None
            except (OSError, ValueError) as exc:
                self.close()
                message = (
                    "电脑窗口响应超时，已释放窗口，请重新打开"
                    if isinstance(exc, TimeoutError)
                    else "电脑窗口连接中断，已释放窗口，请重新打开"
                )
                raise ValueError(message) from None

    @staticmethod
    def _command_error(message):
        raise _CommandError(str(message))

    def close(self):
        with self.lock:
            if self.status()["running"]:
                self.process.terminate()
                try:
                    self.process.wait(5)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait(3)
            if self.process:
                for stream in (self.process.stdin, self.process.stdout):
                    if stream:
                        stream.close()
            self.process = None
            self.pending.clear()


class _CommandError(Exception):
    """A rejected action keeps the live window; transport failures release it."""


def run(app=None, server=None, computer=False, qa_output=None):
    if computer:
        try:
            from .viewer import run as run_computer
        except ImportError:
            raise ValueError("请先安装 echo-os-computer 独立电脑组件") from None
        return run_computer()
    import gi

    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import GLib, Gtk, WebKit2

    window = Gtk.Window(title="Echo TV")
    window.fullscreen()
    directory = app.state.root / "webview"
    manager = WebKit2.WebsiteDataManager(
        base_data_directory=str(directory / "data"), base_cache_directory=str(directory / "cache")
    )
    context = WebKit2.WebContext.new_with_website_data_manager(manager)
    web = WebKit2.WebView.new_with_context(context)
    window.add(web)
    settings = web.get_settings()
    settings.set_enable_developer_extras(bool(qa_output))
    settings.set_media_playback_requires_user_gesture(False)
    hardware = (
        bool(list(Path("/dev/dri").glob("renderD*")))
        and os.environ.get("ECHO_TV_SOFTWARE_RENDERING") != "1"
    )
    settings.set_hardware_acceleration_policy(
        WebKit2.HardwareAccelerationPolicy.ALWAYS
        if hardware
        else WebKit2.HardwareAccelerationPolicy.NEVER
    )
    uri = f"http://127.0.0.1:{server.server_port}/#token={app.token}"
    app.computer = Computer(data_root=app.state.root)

    def choose(media=False):
        done, result = threading.Event(), {"folder": ""}

        def show():
            dialog = Gtk.FileChooserDialog(
                title="打开影片" if media else "选择本地目录",
                transient_for=window,
                action=Gtk.FileChooserAction.OPEN if media else Gtk.FileChooserAction.SELECT_FOLDER,
            )
            dialog.add_buttons("取消", Gtk.ResponseType.CANCEL, "选择", Gtk.ResponseType.OK)
            if dialog.run() == Gtk.ResponseType.OK:
                result["folder"] = dialog.get_filename()
            dialog.destroy()
            done.set()
            return False

        GLib.idle_add(show)
        done.wait(120)
        return result["folder"]

    app.choose = choose
    app.choose_media = lambda: choose(media=True)

    def navigation(_view, decision, kind):
        if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION and (
            not decision.get_navigation_action()
            .get_request()
            .get_uri()
            .startswith(uri.split("/#", 1)[0] + "/")
        ):
            decision.ignore()
            return True
        return False

    web.connect("decide-policy", navigation)

    def shutdown(*_):
        app.agent.cancel()
        app.computer.close()
        Gtk.main_quit()
        return False

    window.connect("destroy", shutdown)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, shutdown)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGINT, shutdown)
    if qa_output:
        gi.require_foreign("cairo")
        content = web.get_user_content_manager()
        content.register_script_message_handler("qa")
        content.register_script_message_handler("qaProgress")
        content.connect(
            "script-message-received::qaProgress",
            lambda _, v: (
                Path(qa_output)
                .with_suffix(".progress.json")
                .write_text(v.get_js_value().to_string())
            ),
        )

        def qa_message(_, value):
            Path(qa_output).write_text(value.get_js_value().to_string())

            def saved(view, result, _):
                try:
                    view.get_snapshot_finish(result).write_to_png(
                        str(Path(qa_output).with_suffix(".png"))
                    )
                finally:
                    shutdown()

            web.get_snapshot(
                WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, saved, None
            )

        content.connect("script-message-received::qa", qa_message)

        def loaded(_, event):
            if event != WebKit2.LoadEvent.FINISHED:
                return

            def execute():
                def finished(view, result, _):
                    try:
                        view.evaluate_javascript_finish(result)
                    except Exception as exc:
                        Path(qa_output).write_text(json.dumps({"error": str(exc)}))
                        shutdown()

                web.evaluate_javascript(
                    (Path(__file__).parent / "qa.js").read_text(encoding="utf-8") + "\n;null;",
                    -1,
                    None,
                    None,
                    None,
                    finished,
                    None,
                )
                return False

            GLib.timeout_add(1800, execute)

        web.connect("load-changed", loaded)
    window.show_all()
    web.load_uri(uri)
    Gtk.main()
    return None
