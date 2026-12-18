/**
 * 轻量提示条（toast）
 * - 替代 alert()：不打断操作、可叠加、自动消失
 * - 平台内所有"服务端拒绝 / 对局事件"都走这里，保证点了就有反馈
 */

const KINDS = {
  info: { icon: "i", cls: "toast-info", ms: 2600 },
  success: { icon: "✓", cls: "toast-success", ms: 2600 },
  warn: { icon: "!", cls: "toast-warn", ms: 3400 },
  error: { icon: "✕", cls: "toast-error", ms: 4200 },
  gold: { icon: "★", cls: "toast-gold", ms: 3200 },
};

let stackEl = null;
let seq = 0;

function ensureStack() {
  if (stackEl && stackEl.isConnected) return stackEl;
  stackEl = document.getElementById("toastStack");
  if (!stackEl) {
    stackEl = document.createElement("div");
    stackEl.id = "toastStack";
    stackEl.className = "toast-stack";
    stackEl.setAttribute("role", "status");
    stackEl.setAttribute("aria-live", "polite");
    document.body.appendChild(stackEl);
  }
  return stackEl;
}

/**
 * @param {string} message 文案
 * @param {"info"|"success"|"warn"|"error"|"gold"} kind
 * @param {{ms?:number, title?:string}} [opts]
 */
export function showToast(message, kind = "info", opts = {}) {
  if (!message) return;
  const conf = KINDS[kind] || KINDS.info;
  const stack = ensureStack();

  const el = document.createElement("div");
  el.className = `toast ${conf.cls}`;
  el.dataset.id = String(++seq);
  el.innerHTML = `
    <span class="toast-icon">${conf.icon}</span>
    <span class="toast-body">
      ${opts.title ? `<b class="toast-title">${escapeHtml(opts.title)}</b>` : ""}
      <span class="toast-text">${escapeHtml(message)}</span>
    </span>
  `;

  // 最多同时显示 4 条，超出先移除最旧的
  while (stack.children.length >= 4) stack.removeChild(stack.firstElementChild);
  stack.appendChild(el);

  requestAnimationFrame(() => el.classList.add("in"));

  const remove = () => {
    el.classList.remove("in");
    el.classList.add("out");
    setTimeout(() => el.remove(), 240);
  };
  const timer = setTimeout(remove, opts.ms ?? conf.ms);
  el.addEventListener("click", () => {
    clearTimeout(timer);
    remove();
  });

  return remove;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
