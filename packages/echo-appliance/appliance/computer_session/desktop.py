# Provenance: echo-tv, echo_tv/computer_plugin/desktop.py
"""The original clock/Dock desktop, real browser, notes, terminal and files."""

import base64
import contextlib
import json
import os
import signal
import socket
import subprocess
import threading
import uuid
from pathlib import Path


class _NoteStore:
    """Minimal persistent JSON key-value store for work desktop notes."""

    def __init__(self, data_dir: Path) -> None:
        self._path = data_dir / "work-notes.json"
        self._data: dict[str, object] = {}
        if self._path.is_file():
            try:
                loaded = json.loads(self._path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    self._data = loaded
            except (OSError, ValueError):
                self._data = {}

    def get(self, key: str, default: object = "") -> object:
        return self._data.get(key, default)

    def put(self, key: str, value: object) -> None:
        self._data[key] = value
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(self._data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        os.replace(tmp, self._path)

    def close(self) -> None:
        return None


def main():
    import gi

    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import Gdk, GLib, Gtk, WebKit2

    assets = Path(__file__).parent / "assets"
    root = Path(os.environ["ECHO_TV_WORK_ROOT"])
    state = _NoteStore(Path(os.environ["ECHO_TV_DATA_DIR"]))
    workspace = root / "workspace"
    workspace.mkdir(exist_ok=True, mode=0o700)
    theme = Path(os.environ["XDG_DATA_HOME"]) / "themes/EchoWork/openbox-3"
    theme.mkdir(parents=True, exist_ok=True)
    import re
    import shutil

    shutil.copyfile(assets / "work-openbox.theme", theme / "themerc")
    text = Path("/etc/xdg/openbox/rc.xml").read_text()
    text = re.sub(
        r"<theme>[\s\S]*?</theme>",
        "<theme><name>EchoWork</name><titleLayout>ILC</titleLayout><keepBorder>yes</keepBorder></theme>",
        text,
    )
    text = re.sub(
        r"<margins>[\s\S]*?</margins>",
        "<margins><top>42</top><bottom>104</bottom><left>24</left><right>24</right></margins>",
        text,
    )
    config = root / "openbox.xml"
    config.write_text(text)
    children = [
        subprocess.Popen(
            ["openbox", "--config-file", str(config)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    ]
    manager = WebKit2.WebsiteDataManager(
        base_data_directory=str(root / "profile/data"),
        base_cache_directory=str(root / "profile/cache"),
    )
    context = WebKit2.WebContext.new_with_website_data_manager(manager)
    desktop = Gtk.Window(title="Echo 工作桌面")
    desktop.set_type_hint(Gdk.WindowTypeHint.DESKTOP)
    desktop.set_decorated(False)
    desktop.set_default_size(1280, 720)
    desktop.move(0, 0)
    desktop.set_keep_below(True)
    deskview = WebKit2.WebView.new_with_context(context)
    desktop.add(deskview)
    browser = Gtk.Window(title="工作笔记")
    browser.set_default_size(1072, 536)
    browser.move(104, 54)
    browser_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    browser.add(browser_box)
    addressbar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
    address = Gtk.Entry()
    address.set_placeholder_text("输入网址")
    addressbar.pack_start(address, True, True, 4)
    web = WebKit2.WebView.new_with_context(context)
    browser_box.pack_start(addressbar, False, False, 4)
    browser_box.pack_start(web, True, True, 0)
    home = (assets / "work-computer.html").as_uri()
    deskurl = (assets / "work-desktop.html").as_uri()
    snapshot = None
    snapshot_view = None
    snapshot_active = None
    script = (assets / "computer-tools.js").read_text(encoding="utf-8")

    def invalidate(*_):
        nonlocal snapshot, snapshot_view
        snapshot = snapshot_view = None

    for view in (deskview, web):
        view.get_settings().set_hardware_acceleration_policy(
            WebKit2.HardwareAccelerationPolicy.NEVER
        )
        view.get_settings().set_enable_developer_extras(False)
        view.connect("permission-request", lambda _, r: r.deny() or True)
        view.get_user_content_manager().add_script(
            WebKit2.UserScript.new_for_world(
                script,
                WebKit2.UserContentInjectedFrames.TOP_FRAME,
                WebKit2.UserScriptInjectionTime.START,
                "echo-tv-tools",
                None,
                None,
            )
        )
        view.connect(
            "load-changed",
            lambda _, event: invalidate() if event == WebKit2.LoadEvent.STARTED else None,
        )

    def navigation(_view, decision, kind):
        if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            if uri not in (home, deskurl) and not uri.startswith(("https://", "http://")):
                decision.ignore()
                return True
        return False

    web.connect("decide-policy", navigation)
    browser.connect("delete-event", lambda *_: browser.hide() or True)

    def launch(name):
        invalidate()
        if name == "desktop":
            browser.hide()
            desktop.present()
            return
        if name in ("browser", "notes"):
            if name == "notes" and web.get_uri() != home:
                web.load_uri(home)
            elif name == "browser" and web.get_uri() == home:
                web.load_uri("https://example.com/")
            browser.show_all()
            addressbar.set_visible(name == "browser")
            browser.present()
            return
        commands = {
            "terminal": ["konsole", "--separate", "--workdir", str(workspace)],
            "files": ["dolphin", "--new-window", str(workspace)],
        }
        if name not in commands:
            raise ValueError("未知桌面应用")
        children.append(
            subprocess.Popen(
                commands[name], cwd=workspace, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
        )

    content = deskview.get_user_content_manager()
    content.register_script_message_handler("desktop")
    content.add_script(
        WebKit2.UserScript.new(
            "window.workDesktop={launch:name=>window.webkit.messageHandlers.desktop.postMessage(name)};",
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.START,
            None,
            None,
        )
    )
    content.connect(
        "script-message-received::desktop",
        lambda _, v: (
            launch(v.get_js_value().to_string()) if deskview.get_uri() == deskurl else None
        ),
    )
    note_content = web.get_user_content_manager()
    note_content.register_script_message_handler("noteSaved")
    seed = json.dumps(
        {"title": state.get("work_note_title", ""), "note": state.get("notes", "")},
        ensure_ascii=True,
    )
    note_content.add_script(
        WebKit2.UserScript.new(
            "if(location.href==="
            + json.dumps(home)
            + "&&!localStorage.getItem('echo.work.note'))localStorage.setItem('echo.work.note',JSON.stringify("
            + seed
            + "));",
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.START,
            None,
            None,
        )
    )
    note_content.add_script(
        WebKit2.UserScript.new(
            "if(location.href==="
            + json.dumps(home)
            + ")document.getElementById('save').addEventListener('click',()=>window.webkit.messageHandlers.noteSaved.postMessage(JSON.stringify({title:document.getElementById('title').value,note:document.getElementById('note').value})));",
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.END,
            None,
            None,
        )
    )

    def save_note(_, value):
        if web.get_uri() != home:
            return
        data = json.loads(value.get_js_value().to_string())
        if not isinstance(data.get("note"), str) or len(data["note"]) > 100000:
            return
        state.put("notes", data["note"])
        state.put("work_note_title", str(data.get("title", ""))[:1000])

    note_content.connect("script-message-received::noteSaved", save_note)

    def navigate_address(*_):
        from urllib.parse import urlsplit

        uri = address.get_text().strip()
        if "://" not in uri:
            uri = "https://" + uri
        parsed = urlsplit(uri)
        if (
            parsed.scheme in ("http", "https")
            and parsed.hostname
            and not parsed.username
            and not parsed.password
        ):
            invalidate()
            web.load_uri(uri)

    address.connect("activate", navigate_address)
    web.connect("notify::uri", lambda *_: address.set_text(web.get_uri() or ""))
    desktop.show_all()
    deskview.load_uri(deskurl)
    web.load_uri(home)

    def xdo(*args):
        return (
            subprocess.check_output(
                ["xdotool", *map(str, args)], stderr=subprocess.DEVNULL, timeout=3
            )
            .decode(errors="replace")
            .strip()
        )

    def active():
        try:
            return xdo("getactivewindow")
        except subprocess.SubprocessError:
            return ""

    def active_name():
        try:
            return xdo("getactivewindow", "getwindowname")
        except subprocess.SubprocessError:
            return "Echo 工作桌面"

    def active_class():
        try:
            return subprocess.check_output(
                ["xprop", "-id", active(), "WM_CLASS"], stderr=subprocess.DEVNULL, timeout=3
            ).decode(errors="replace")
        except subprocess.SubprocessError:
            return ""

    def active_pid():
        try:
            return int(xdo("getactivewindow", "getwindowpid"))
        except (subprocess.SubprocessError, ValueError):
            return 0

    def reply(m, result=None, error=None):
        client = m["_client"]
        try:
            client.sendall(
                (
                    json.dumps(
                        {"id": m.get("id"), **({"error": error} if error else {"result": result})},
                        ensure_ascii=False,
                    )
                    + "\n"
                ).encode()
            )
        except OSError:
            pass
        finally:
            client.close()

    def stop(*_):
        Gtk.main_quit()
        return False

    def handle(m):
        nonlocal snapshot, snapshot_view, snapshot_active
        action = m.get("action")
        try:
            if action == "ready":
                reply(m, {"ready": True, "display": os.environ["DISPLAY"]})
                return False
            if action == "shutdown":
                reply(m, {"ok": True})
                GLib.timeout_add(50, stop)
                return False
            if action == "reset":
                invalidate()
                xdo("mouseup", "1")
                reply(m, {"ok": True})
                return False
            if action == "frame":
                pix = Gdk.pixbuf_get_from_window(Gdk.get_default_root_window(), 0, 0, 1280, 720)
                ok, data = pix.save_to_bufferv("jpeg", ["quality"], ["70"])
                if not ok:
                    raise ValueError("桌面画面不可用")
                reply(m, {"image": base64.b64encode(data).decode(), "width": 1280, "height": 720})
                return False
            if action == "launch":
                launch(m.get("text"))
                reply(m, {"ok": True})
                return False
            if action == "home":
                launch("desktop")
                reply(m, {"ok": True})
                return False
            if action in ("home", "navigate"):
                from urllib.parse import urlsplit

                uri = home if action == "home" else m.get("url", "")
                parsed = urlsplit(uri)
                if action == "navigate" and (
                    parsed.scheme not in ("http", "https")
                    or not parsed.hostname
                    or parsed.username
                    or parsed.password
                    or len(uri) > 4096
                ):
                    raise ValueError("只允许 HTTP / HTTPS 网页")
                invalidate()
                web.load_uri(uri)
                browser.show_all()
                addressbar.set_visible(action == "navigate")
                browser.present()
                reply(m, {"loading": True})
                return False
            if action == "_pointer":
                x, y = m.get("x"), m.get("y")
                button = m.get("button", 1)
                if (
                    type(x) is not int
                    or type(y) is not int
                    or not 0 <= x < 1280
                    or not 0 <= y < 720
                    or button not in (1, 2, 3, 4, 5)
                ):
                    raise ValueError("无效位置")
                xdo("mousemove", x, y)
                kind = m.get("kind", "click")
                if kind not in ("move", "down", "up", "click"):
                    raise ValueError("无效指针操作")
                if kind != "move":
                    xdo({"down": "mousedown", "up": "mouseup", "click": "click"}[kind], button)
                reply(m, {"ok": True})
                return False
            if action == "_key":
                key = m.get("key", "")
                if (
                    not isinstance(key, str)
                    or len(key) > 80
                    or not key
                    or any(
                        c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_+"
                        for c in key
                    )
                ):
                    raise ValueError("无效按键")
                xdo("key", "--clearmodifiers", key)
                reply(m, {"ok": True})
                return False
            if action == "_text":
                text = m.get("text", "")
                if not isinstance(text, str) or len(text) > 8000:
                    raise ValueError("文字过长")
                if browser.is_active():
                    if address.has_focus():
                        address.set_text(address.get_text() + text)
                    else:
                        web.execute_editing_command_with_argument("InsertText", text)
                    reply(m, {"ok": True})
                    return False
                if text.isascii():
                    subprocess.run(
                        ["xdotool", "type", "--clearmodifiers", "--delay", "0", "--", text],
                        check=True,
                        timeout=3,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    reply(m, {"ok": True})
                    return False
                Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD).set_text(text, -1)
                terminal = "konsole" in active_class().lower()
                xdo("key", "--clearmodifiers", "ctrl+shift+v" if terminal else "ctrl+v")
                reply(m, {"ok": True})
                return False
            view = web if browser.is_active() and browser.get_visible() else deskview
            app_class = active_class()
            if action == "inspect" and active_pid() not in (0, os.getpid()):
                invalidate()
                reply(
                    m,
                    {
                        "surface": "native",
                        "activeWindow": active_name(),
                        "application": app_class,
                        "windowPid": active_pid(),
                        "text": "原生应用已在工作桌面打开",
                        "elements": [],
                        "loading": False,
                    },
                )
                return False
            if action == "inspect":
                token = uuid.uuid4().hex
                request = {k: v for k, v in m.items() if not k.startswith("_")}
                request["observation"] = token
            elif action in ("click", "text"):
                if (
                    not snapshot
                    or m.get("observation") != snapshot
                    or snapshot_view != view
                    or snapshot_active != active()
                ):
                    raise ValueError("页面或活动窗口已变化，请重新观察")
                if (
                    type(m.get("element")) is not int
                    or not 0 <= m["element"] < 60
                    or not isinstance(m.get("text", ""), str)
                    or len(m.get("text", "")) > 4000
                ):
                    raise ValueError("无效控件或输入")
                request = {k: v for k, v in m.items() if not k.startswith("_")}
                token = snapshot
            else:
                raise ValueError("不支持的电脑操作")
            page = view.get_uri()

            def finished(v, result, _):
                nonlocal snapshot, snapshot_view, snapshot_active
                try:
                    data = json.loads(v.evaluate_javascript_finish(result).to_string())
                    if page != v.get_uri():
                        raise ValueError("页面已更新")
                    if action == "inspect":
                        snapshot = token
                        snapshot_view = v
                        snapshot_active = active()
                        data["observation"] = token
                    reply(
                        m,
                        {
                            **data,
                            "loading": v.is_loading(),
                            "activeWindow": active_name(),
                            "application": app_class,
                            "surface": "browser" if v == web else "desktop",
                        },
                    )
                except Exception:
                    reply(m, error="页面已变化，请重新观察后重试")

            view.evaluate_javascript(
                script
                + "\nJSON.stringify(globalThis.__echoTVInvoke("
                + json.dumps(request)
                + "));",
                -1,
                "echo-tv-tools",
                None,
                None,
                finished,
                None,
            )
        except Exception as exc:
            reply(m, error=str(exc) if isinstance(exc, ValueError) else "工作桌面操作失败")
        return False

    sock = Path(os.environ["ECHO_TV_WORK_SOCKET"])
    sock.unlink(missing_ok=True)
    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    listener.bind(str(sock))
    sock.chmod(0o600)
    listener.listen(4)

    def reader():
        while True:
            try:
                client, _ = listener.accept()
                client.settimeout(12)
                data = bytearray()
                while not data.endswith(b"\n") and len(data) <= 65536:
                    chunk = client.recv(65536)
                    if not chunk:
                        break
                    data.extend(chunk)
                m = json.loads(data)
                m["_client"] = client
                GLib.idle_add(handle, m)
            except (OSError, ValueError):
                with contextlib.suppress(Exception):
                    client.close()
                if listener.fileno() < 0:
                    return

    def parent_alive():
        while os.read(0, 4096):
            pass
        GLib.idle_add(stop)

    threading.Thread(target=reader, daemon=True).start()
    threading.Thread(target=parent_alive, daemon=True).start()
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, stop)
    Gtk.main()
    for child in reversed(children):
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(3)
    listener.close()
    sock.unlink(missing_ok=True)
    state.close()


if __name__ == "__main__":
    main()
