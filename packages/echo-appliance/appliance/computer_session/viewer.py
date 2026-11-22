# Provenance: echo-tv, echo_tv/computer_plugin/viewer.py
"""Floating viewer of the same machine's private Linux work desktop."""

import base64
import json
import os
import queue
import signal
import threading
import time
from pathlib import Path

from .session import WorkSession


def _default_data_dir() -> Path:
    configured = (
        os.environ.get("ECHO_DATA_DIR", "").strip() or os.environ.get("ECHO_DATA", "").strip()
    )
    if configured:
        return Path(configured).expanduser()
    xdg = os.environ.get("XDG_DATA_HOME", "").strip()
    base = Path(xdg).expanduser() if xdg else Path.home() / ".local" / "share"
    return base / "echo-os"


def run():
    import gi

    gi.require_version("Gtk", "3.0")
    gi.require_foreign("cairo")
    from gi.repository import Gdk, GdkPixbuf, GLib, Gtk

    session = WorkSession(_default_data_dir())
    window = Gtk.Window(title="Echo 的电脑")
    screen = window.get_screen()
    width = int(min(screen.get_width() * 0.55, (screen.get_height() * 0.60 - 42) * 16 / 9))
    height = int(width * 9 / 16) + 42
    window.set_decorated(False)
    window.set_app_paintable(True)
    visual = screen.get_rgba_visual()
    if visual:
        window.set_visual(visual)
    window.set_name("echo-work-float")
    css = Gtk.CssProvider()
    css.load_from_data(b"""
    #echo-work-float {background:transparent;box-shadow:none;border:0;}
    #echo-work-float headerbar {background:transparent;background-image:none;border:0;box-shadow:none;min-height:30px;padding:0 0 8px;}
    #echo-work-float headerbar .title {font-size:11px;font-weight:500;color:#f5f8fa;}
    #echo-work-float headerbar .subtitle {font-size:9px;color:#dce7ec;}
    #echo-work-float headerbar button {background:rgba(25,42,53,.72);background-image:none;color:white;border:1px solid rgba(255,255,255,.24);border-radius:14px;box-shadow:none;min-height:22px;min-width:22px;padding:3px 10px;}
    #echo-work-float headerbar button:hover {background:rgba(50,70,83,.86);}
    #echo-work-float headerbar button:focus {outline:2px solid white;outline-offset:1px;}
    """)
    Gtk.StyleContext.add_provider_for_screen(screen, css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    window.set_default_size(width, height)
    window.set_position(Gtk.WindowPosition.CENTER)
    bar = Gtk.HeaderBar(title="Echo 的电脑", show_close_button=False)
    bar.set_subtitle("Echo 拥有控制权")
    close = Gtk.Button.new_from_icon_name("window-close-symbolic", Gtk.IconSize.BUTTON)
    close.set_tooltip_text("关闭电脑窗口")
    close.connect("clicked", lambda *_: window.close())
    bar.pack_end(close)
    bar.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
    bar.connect(
        "button-press-event",
        lambda _w, e: (
            window.begin_move_drag(1, int(e.x_root), int(e.y_root), e.time)
            if e.button == 1
            else False
        ),
    )
    take = Gtk.Button(label="接管")
    bar.pack_end(take)
    home = Gtk.Button.new_from_icon_name("go-home-symbolic", Gtk.IconSize.BUTTON)
    home.set_tooltip_text("电脑桌面")
    bar.pack_start(home)
    image = Gtk.DrawingArea()
    image.set_hexpand(True)
    image.set_vexpand(True)
    events = Gtk.EventBox()
    events.set_can_focus(True)
    events.add(image)
    events.add_events(
        Gdk.EventMask.BUTTON_PRESS_MASK
        | Gdk.EventMask.BUTTON_RELEASE_MASK
        | Gdk.EventMask.POINTER_MOTION_MASK
        | Gdk.EventMask.SCROLL_MASK
    )
    events.get_accessible().set_name("电脑画面")
    events.set_visible_window(False)
    events.set_above_child(True)
    overlay = Gtk.Overlay()
    overlay.add(events)
    label = Gtk.Label(label="正在启动工作桌面…")
    overlay.add_overlay(label)
    layout = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    layout.pack_start(bar, False, False, 0)
    layout.pack_start(overlay, True, True, 0)
    window.add(layout)
    running = True
    owned = False
    transferring = False
    ready = False
    epoch = 0
    latest = None
    dragging = False
    mapped = True
    tasks = queue.Queue(maxsize=64)
    im = Gtk.IMMulticontext()
    im.set_use_preedit(True)

    def reply(message, result=None, error=None):
        print(
            json.dumps(
                {"id": message.get("id"), **({"error": error} if error else {"result": result})},
                ensure_ascii=False,
            ),
            flush=True,
        )

    def submit(arguments, callback, admission=None):
        try:
            tasks.put_nowait((epoch if admission is None else admission, arguments, callback))
        except queue.Full:
            GLib.idle_add(callback, None, "操作队列繁忙，请稍后重试")

    def render(data):
        nonlocal latest
        if not running:
            return False
        try:
            loader = GdkPixbuf.PixbufLoader.new_with_type("jpeg")
            loader.write(base64.b64decode(data["image"]))
            loader.close()
            latest = loader.get_pixbuf()
            resize()
            label.hide()
        except Exception:
            label.set_text("桌面画面暂不可用")
        return False

    def resize(*_):
        if running:
            image.queue_draw()
        return False

    def draw(widget, cr):
        if latest:
            width, height = widget.get_allocated_width(), widget.get_allocated_height()
            factor = min(width / 1280, height / 720)
            import math

            r = min(16, width / 2, height / 2)
            cr.new_sub_path()
            cr.arc(width - r, r, r, -math.pi / 2, 0)
            cr.arc(width - r, height - r, r, 0, math.pi / 2)
            cr.arc(r, height - r, r, math.pi / 2, math.pi)
            cr.arc(r, r, r, math.pi, math.pi * 1.5)
            cr.close_path()
            cr.clip()
            cr.translate((width - 1280 * factor) / 2, (height - 720 * factor) / 2)
            cr.scale(factor, factor)
            Gdk.cairo_set_source_pixbuf(cr, latest, 0, 0)
            cr.paint()
        return False

    image.connect("draw", draw)
    events.connect("size-allocate", resize)

    def started():
        nonlocal ready
        if not running:
            return False
        ready = True
        take.set_sensitive(True)
        home.set_sensitive(False)
        take.grab_focus()
        return False

    def failed(message):
        if not running:
            return False
        label.set_text(message)
        label.show()
        return False

    def coordinator():
        try:
            session.start()
            GLib.idle_add(started)
            last_frame = 0
            while running:
                try:
                    item = tasks.get(timeout=0.025)
                except queue.Empty:
                    item = None
                if item:
                    generation, arguments, callback = item
                    if generation != epoch:
                        GLib.idle_add(callback, None, "控制权已变化，未执行旧请求")
                    else:
                        try:
                            result = session.action(arguments)
                            GLib.idle_add(callback, result, None)
                        except Exception as exc:
                            GLib.idle_add(callback, None, str(exc))
                if running and mapped and time.monotonic() - last_frame > 0.2:
                    try:
                        GLib.idle_add(render, session.action({"action": "frame"}))
                    except Exception:
                        if not session.worker or not session.worker.status()["running"]:
                            raise
                    last_frame = time.monotonic()
        except Exception as exc:
            import sys

            print(f"Work desktop: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
            GLib.idle_add(failed, "工作桌面连接中断，请关闭窗口后重开")
        finally:
            session.close()

    def toggle(*_):
        nonlocal owned, transferring, epoch, dragging
        if not ready or transferring:
            return
        destination = not owned
        transferring = True
        if destination:
            epoch += 1
        dragging = False
        im.focus_out()
        take.set_sensitive(False)
        take.set_label("正在接管…" if destination else "正在交还…")

        def transferred(result, error):
            nonlocal owned, transferring, epoch
            if not destination:
                epoch += 1
            owned = destination if not error else False
            transferring = False
            take.set_sensitive(True)
            take.set_label("交还 Echo" if owned else "接管")
            bar.set_subtitle("你拥有控制权" if owned else "Echo 拥有控制权")
            home.set_sensitive(owned)
            if window.is_active():
                if owned:
                    events.grab_focus()
                    im.focus_in()
                else:
                    take.grab_focus()
            # A takeover can finish after the user switched back to the TV.
            if owned and not window.is_active():
                GLib.idle_add(toggle)
            return False

        submit({"action": "reset"}, transferred)

    take.connect("clicked", toggle)

    def ignored(result, error):
        if error:
            bar.set_subtitle(error)
        return False

    def go_home(*_):
        if not owned or transferring:
            return
        submit({"action": "launch", "text": "desktop"}, ignored)

    home.connect("clicked", go_home)

    def committed(_, text):
        if owned and not transferring:
            submit({"action": "_text", "text": text}, ignored)

    im.connect("commit", committed)

    def keyboard(_window, event):
        nonlocal owned
        if event.keyval == Gdk.KEY_Escape:
            if transferring:
                return True
            if owned:
                toggle()
            else:
                window.close()
            return True
        if transferring:
            return True
        # Header controls remain native; only the explicitly owned canvas gets keys.
        if not owned or window.get_focus() != events:
            if event.keyval in (Gdk.KEY_Left, Gdk.KEY_Up, Gdk.KEY_Right, Gdk.KEY_Down):
                window.child_focus(
                    Gtk.DirectionType.TAB_BACKWARD
                    if event.keyval in (Gdk.KEY_Left, Gdk.KEY_Up)
                    else Gtk.DirectionType.TAB_FORWARD
                )
                return True
            return False
        control = bool(event.state & Gdk.ModifierType.CONTROL_MASK)
        alt = bool(event.state & Gdk.ModifierType.MOD1_MASK)
        if not control and not alt and im.filter_keypress(event):
            return True
        name = Gdk.keyval_name(event.keyval)
        if name:
            prefix = (
                ("ctrl+" if control else "")
                + ("alt+" if alt else "")
                + ("shift+" if event.state & Gdk.ModifierType.SHIFT_MASK else "")
            )
            submit({"action": "_key", "key": prefix + name}, ignored)
        return True

    window.connect("key-press-event", keyboard)

    def leave_window(*_):
        im.focus_out()
        if owned and not transferring:
            toggle()
        return False

    window.connect("focus-out-event", leave_window)

    def point(event):
        width, height = events.get_allocated_width(), events.get_allocated_height()
        factor = min(width / 1280, height / 720)
        x, y = (
            (event.x - (width - 1280 * factor) / 2) / factor,
            (event.y - (height - 720 * factor) / 2) / factor,
        )
        return (int(x), int(y)) if 0 <= x < 1280 and 0 <= y < 720 else None

    def pointer(_, event, kind):
        nonlocal dragging
        if not owned or transferring:
            return True
        xy = point(event)
        if not xy:
            return True
        if kind == "down":
            events.grab_focus()
            dragging = True
        elif kind == "up":
            dragging = False
        elif not dragging:
            return True
        submit(
            {
                "action": "_pointer",
                "kind": kind,
                "x": xy[0],
                "y": xy[1],
                "button": int(getattr(event, "button", 1) or 1),
            },
            ignored,
        )
        return True

    events.connect("button-press-event", lambda w, e: pointer(w, e, "down"))
    events.connect("button-release-event", lambda w, e: pointer(w, e, "up"))
    events.connect("motion-notify-event", lambda w, e: pointer(w, e, "move"))

    def scroll(_, event):
        if not owned or transferring:
            return True
        xy = point(event)
        if xy:
            submit(
                {
                    "action": "_pointer",
                    "kind": "click",
                    "x": xy[0],
                    "y": xy[1],
                    "button": 4 if event.direction == Gdk.ScrollDirection.UP else 5,
                },
                ignored,
            )
        return True

    events.connect("scroll-event", scroll)

    def receive(message):
        if message.get("action") == "present":
            # IPC has no GTK input timestamp; an old timestamp is rejected by
            # X11 focus-stealing prevention after the fullscreen TV was used.
            from gi.repository import GdkX11

            window.present_with_time(GdkX11.x11_get_server_time(window.get_window()))
            if ready and not owned and not transferring:
                take.grab_focus()
            reply(message, result={"ok": True})
            return False
        if message.get("action") not in ("inspect", "navigate", "home", "click", "text", "launch"):
            reply(message, error="不支持的电脑操作")
            return False
        if not ready:
            GLib.timeout_add(100, receive, message)
            return False
        if owned or transferring:
            reply(message, error="用户正在接管，未执行操作")
            return False
        submit(message, lambda result, error: reply(message, result, error) or False)
        return False

    def reader():
        pending = bytearray()
        while True:
            chunk = os.read(0, 65536)
            if not chunk:
                break
            pending.extend(chunk)
            if len(pending) > 65536:
                break
            while b"\n" in pending:
                line, _, rest = pending.partition(b"\n")
                pending = bytearray(rest)
                try:
                    message = json.loads(line)
                except ValueError:
                    continue
                GLib.idle_add(receive, message)
        GLib.idle_add(window.close)

    def stop(*_):
        nonlocal running
        running = False
        Gtk.main_quit()
        return False

    def before_close(*_):
        im.focus_out()
        im.set_client_window(None)
        return False

    window.connect("delete-event", before_close)

    def mapped_changed(value):
        nonlocal mapped
        mapped = value
        return False

    window.connect("map-event", lambda *_: mapped_changed(True))
    window.connect("unmap-event", lambda *_: mapped_changed(False))
    window.connect("destroy", stop)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, lambda *_: window.close() or False)
    take.set_sensitive(False)
    home.set_sensitive(False)
    window.show_all()
    window.move((screen.get_width() - width) // 2, int(screen.get_height() * 0.08))
    im.set_client_window(window.get_window())
    thread = threading.Thread(target=coordinator, daemon=True)
    thread.start()
    threading.Thread(target=reader, daemon=True).start()
    Gtk.main()
    running = False
    thread.join(4)
    if thread.is_alive() and session.xvfb and session.xvfb.poll() is None:
        session.xvfb.terminate()
        thread.join(2)
