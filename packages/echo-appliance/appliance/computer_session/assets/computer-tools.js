// Runs in WebKit's named isolated world, separate from website JavaScript.
globalThis.__echoTVInvoke = (request) => {
  if (request.action === "inspect") {
    const elements = [...document.querySelectorAll(
      'a[href],button,input:not([type=hidden]),textarea,select,[role=button]',
    )].filter((element) => element.getClientRects().length && !element.disabled).slice(0, 60);
    globalThis.__echoTVSnapshot = { token: request.observation, elements };
    return {
      title: document.title,
      url: location.origin + location.pathname + location.search,
      text: (document.body?.innerText || "").slice(0, 12000),
      elements: elements.map((element, id) => ({
        id,
        tag: element.tagName,
        label: (element.getAttribute("aria-label") || element.innerText || element.getAttribute("placeholder") || "").slice(0, 120),
        type: element.getAttribute("type"),
        value: element.matches('textarea,input:not([type=password]):not([type=hidden]):not([type=file])') ? element.value.slice(0, 4000) : undefined,
      })),
    };
  }
  const snapshot = globalThis.__echoTVSnapshot;
  const element = snapshot?.elements[request.element];
  if (!snapshot) throw Error("观察上下文已失效，请重新观察页面");
  if (snapshot.token !== request.observation) throw Error("观察凭据已过期，请重新观察页面");
  if (!element?.isConnected || element.disabled) throw Error("控件已变化，请重新观察页面");
  if (request.action === "click") {
    element.click();
  } else {
    if (!element.matches('input:not([type=password]):not([type=file]),textarea') || element.readOnly) {
      throw Error("此控件不支持文字输入");
    }
    const prototype = element.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, request.text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return { ok: true };
};
