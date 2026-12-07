"""Self-contained zero-CDN HTML5 companion remote web app for ECHO TV OS."""

from __future__ import annotations

import json


def render_mobile_remote_html(token: str) -> str:
    """Render the phone-friendly companion remote page bound to one LAN session token."""
    token_js = json.dumps(token or "")
    return f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
  <title>ECHO TV · 手机伴侣遥控</title>
  <style>
    :root {{
      color-scheme: dark;
      --bg: #070b14;
      --panel: rgba(20, 29, 48, 0.88);
      --border: rgba(255, 255, 255, 0.14);
      --accent: #38bdf8;
      --text: #f8fafc;
      --muted: rgba(248, 250, 252, 0.66);
    }}
    * {{ box-sizing: border-box; -webkit-tap-highlight-color: transparent; }}
    body {{
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
      background: radial-gradient(circle at 18% 0%, #162442 0%, var(--bg) 55%);
      color: var(--text);
      padding: 16px 14px 28px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }}
    header {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }}
    header h1 {{
      margin: 0;
      font-size: 1.05rem;
      font-weight: 700;
      letter-spacing: 0.02em;
    }}
    .pill {{
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.78rem;
      color: #a7f3d0;
      padding: 5px 10px;
      border-radius: 999px;
      background: rgba(16, 185, 129, 0.14);
      border: 1px solid rgba(16, 185, 129, 0.34);
    }}
    .card {{
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 14px;
      backdrop-filter: blur(20px);
    }}
    .card h2 {{
      margin: 0 0 10px;
      font-size: 0.86rem;
      color: var(--muted);
      font-weight: 600;
    }}
    textarea {{
      width: 100%;
      min-height: 76px;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(8, 13, 24, 0.78);
      color: var(--text);
      padding: 10px 12px;
      font: inherit;
      font-size: 0.95rem;
      resize: none;
    }}
    input[type="url"] {{
      width: 100%;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(8, 13, 24, 0.78);
      color: var(--text);
      padding: 10px 12px;
      font: inherit;
      font-size: 0.9rem;
    }}
    button {{
      font: inherit;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.08);
      color: var(--text);
      border-radius: 12px;
      padding: 10px 12px;
      font-size: 0.88rem;
      font-weight: 600;
      cursor: pointer;
    }}
    button:active {{ transform: scale(0.97); }}
    button.primary {{
      background: rgba(56, 189, 248, 0.24);
      border-color: rgba(56, 189, 248, 0.56);
    }}
    .row {{
      display: flex;
      gap: 8px;
      margin-top: 10px;
      flex-wrap: wrap;
    }}
    .row > button {{ flex: 1 1 0; min-width: 96px; }}
    .dpad {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      max-width: 280px;
      margin: 4px auto 10px;
    }}
    .dpad button {{ min-height: 52px; font-size: 1rem; }}
    .dpad .ok {{
      background: rgba(255, 255, 255, 0.22);
      border-color: rgba(255, 255, 255, 0.36);
    }}
    .media-grid {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }}
    .scene-row {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }}
    #status {{
      min-height: 22px;
      font-size: 0.82rem;
      text-align: center;
      color: #bae6fd;
    }}
  </style>
</head>
<body>
  <header>
    <h1>ECHO TV 伴侣遥控</h1>
    <span class="pill" id="conn-badge">局域网直连就绪</span>
  </header>

  <section class="card">
    <h2>手机键盘 / 语音输入直达大屏</h2>
    <textarea id="remote-text" placeholder="用手机输入法键入片名、问题或指令，直接投送给客厅电视…"></textarea>
    <div class="row">
      <button type="button" class="primary" onclick="sendText('remote.text')">搜索片库</button>
      <button type="button" class="primary" onclick="sendText('remote.agent_prompt')">问 Echo AI</button>
      <button type="button" id="voice-btn" onclick="dictateToTv()">手机语音</button>
    </div>
  </section>

  <section class="card">
    <h2>超级流转 · 一键甩屏到电视</h2>
    <input id="cast-url" type="url" placeholder="粘贴视频/直播链接（http/https）直接甩屏播放…" />
    <div class="row">
      <button type="button" class="primary" onclick="castUrl()">甩屏播放</button>
      <button type="button" onclick="sendCastNotice()">发轻提示到电视</button>
    </div>
  </section>

  <section class="card">
    <h2>方向与导航</h2>
    <div class="dpad">
      <span></span>
      <button type="button" aria-label="上" onclick="sendAction('remote.key', {{ key: 'ArrowUp' }})">↑</button>
      <span></span>
      <button type="button" aria-label="左" onclick="sendAction('remote.key', {{ key: 'ArrowLeft' }})">←</button>
      <button type="button" class="ok" aria-label="确定" onclick="sendAction('remote.key', {{ key: 'Enter' }})">确定</button>
      <button type="button" aria-label="右" onclick="sendAction('remote.key', {{ key: 'ArrowRight' }})">→</button>
      <button type="button" aria-label="返回" onclick="sendAction('remote.key', {{ key: 'Escape' }})">返回</button>
      <button type="button" aria-label="下" onclick="sendAction('remote.key', {{ key: 'ArrowDown' }})">↓</button>
      <button type="button" aria-label="首页" onclick="sendAction('navigate.section', {{ section: 'home' }})">主页</button>
    </div>
  </section>

  <section class="card">
    <h2>影院播放与硬件调节</h2>
    <div class="media-grid">
      <button type="button" onclick="sendAction('player.resume', {{}})">继续播放</button>
      <button type="button" onclick="sendAction('player.pause', {{}})">暂停</button>
      <button type="button" onclick="sendAction('player.xray', {{}})">识图 X-Ray</button>
      <button type="button" onclick="sendAction('player.seek_by', {{ deltaSeconds: -15 }})">-15 秒</button>
      <button type="button" onclick="sendAction('player.seek_by', {{ deltaSeconds: 15 }})">+15 秒</button>
      <button type="button" onclick="sendAction('player.cycle_subtitle', {{}})">切换字幕</button>
      <button type="button" onclick="sendAction('hardware.volume_delta', {{ delta: -5 }})">音量 -</button>
      <button type="button" onclick="sendAction('hardware.volume_delta', {{ delta: 5 }})">音量 +</button>
      <button type="button" onclick="sendAction('player.close', {{}})">退出播放</button>
    </div>
  </section>

  <section class="card">
    <h2>客厅场景一键联动</h2>
    <div class="scene-row">
      <button type="button" onclick="sendAction('scene.trigger', {{ sceneId: 'cinema' }})">观影模式</button>
      <button type="button" onclick="sendAction('scene.trigger', {{ sceneId: 'bright' }})">明亮会客</button>
      <button type="button" onclick="sendAction('scene.trigger', {{ sceneId: 'night' }})">深夜护眼</button>
    </div>
  </section>

  <div id="status" role="status">点击任意按键即可实时操控 ECHO TV</div>

  <script>
    const REMOTE_TOKEN = {token_js};
    const statusEl = document.getElementById("status");
    const inputEl = document.getElementById("remote-text");
    const badgeEl = document.getElementById("conn-badge");

    async function sendAction(type, payload) {{
      statusEl.textContent = "正在发送指令…";
      try {{
        const res = await fetch("/api/appliance/tv-os/remote/dispatch", {{
          method: "POST",
          headers: {{
            "Content-Type": "application/json",
            "X-TV-Remote-Token": REMOTE_TOKEN
          }},
          body: JSON.stringify({{ type, payload }})
        }});
        if (!res.ok) {{
          const data = await res.json().catch(() => ({{}}));
          if (res.status === 401) {{
            badgeEl.textContent = "会话已过期，请重新扫码";
          }}
          statusEl.textContent = data.detail || ("发送失败：" + res.status);
          return false;
        }}
        statusEl.textContent = "已送达客厅电视";
        return true;
      }} catch (err) {{
        statusEl.textContent = "连接客厅电视失败，请检查同一局域网";
        return false;
      }}
    }}

    async function sendText(actionType) {{
      const text = (inputEl.value || "").trim();
      if (!text) {{
        statusEl.textContent = "请先输入内容";
        return;
      }}
      const ok = await sendAction(actionType, {{ text }});
      if (ok) inputEl.value = "";
    }}

    async function castUrl() {{
      const urlEl = document.getElementById("cast-url");
      const url = (urlEl?.value || "").trim();
      if (!url) {{
        statusEl.textContent = "请先粘贴要甩屏的视频链接";
        return;
      }}
      const ok = await sendAction("cast.media_url", {{ url, title: "来自手机甩屏" }});
      if (ok && urlEl) urlEl.value = "";
    }}

    async function sendCastNotice() {{
      const text = (inputEl.value || "").trim() || "手机伴侣已就绪";
      const ok = await sendAction("cast.notice", {{
        title: "来自手机提醒",
        body: text,
        sourceDevice: "手机伴侣"
      }});
      if (ok && inputEl.value.trim()) inputEl.value = "";
    }}

    function dictateToTv() {{
      const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Ctor) {{
        statusEl.textContent = "当前手机浏览器不支持网页麦克风识别";
        return;
      }}
      const rec = new Ctor();
      rec.lang = "zh-CN";
      rec.interimResults = false;
      statusEl.textContent = "请对着手机说话…";
      rec.onresult = (evt) => {{
        const spoken = evt.results?.[0]?.[0]?.transcript || "";
        if (spoken.trim()) {{
          inputEl.value = spoken.trim();
          void sendAction("remote.agent_prompt", {{ text: spoken.trim() }});
        }}
      }};
      rec.onerror = () => {{
        statusEl.textContent = "语音识别中断，请重试";
      }};
      rec.start();
    }}
  </script>
</body>
</html>
"""
