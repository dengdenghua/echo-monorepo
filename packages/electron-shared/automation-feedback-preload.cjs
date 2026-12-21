const { ipcRenderer } = require("electron");
window.addEventListener("DOMContentLoaded", () => {
  let lastPulse = "";
  ipcRenderer.on("automation:feedback", (_event, event) => {
    const labels = { click: "点击", move: "移动", type: "输入", key: "按键", guide: "指引" };
    const phase = event.kind === "guide"
      ? ""
      : event.phase === "active"
        ? "正在"
        : event.phase === "error"
          ? "未完成"
          : "已";
    const actionText = event.kind === "guide" ? "AI · 指引" : "AI · " + phase + (labels[event.kind] || "操作");
    const labelText = event.phase === "error"
      ? "AI · 操作未完成"
      : event.intent
        ? actionText + " · " + event.intent
        : actionText;
    document.getElementById("label").textContent = labelText;
    document.body.dataset.phase = event.phase;
    document.body.dataset.side = event.side;
    document.body.dataset.mode = event.mode || "act";
    const boxEl = document.getElementById("target-box");
    if (boxEl) {
      if (event.box) {
        boxEl.style.display = "block";
        boxEl.style.left = event.box.x + "px";
        boxEl.style.top = event.box.y + "px";
        boxEl.style.width = event.box.width + "px";
        boxEl.style.height = event.box.height + "px";
      } else {
        boxEl.style.display = "none";
      }
    }
    const pulse = event.id + event.phase;
    if (event.kind === "click" && event.phase === "done" && lastPulse !== pulse) {
      const ring = document.getElementById("ripple");
      ring.classList.remove("pulse");
      void ring.offsetWidth;
      ring.classList.add("pulse");
    }
    lastPulse = pulse;
  });
});

