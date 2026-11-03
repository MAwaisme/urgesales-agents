/*
 * UrgeSales website widget.
 * <script src="https://app.urgesales.com/widget.js" data-tenant="TENANT_ID" data-lang="pt-PT" defer></script>
 * No cookies; a random conversation id is kept in sessionStorage only.
 */
(() => {
  const s = document.currentScript;
  const tenant = s?.dataset.tenant;
  if (!tenant) return;
  const base = new URL(s.src).origin;
  const lang = s.dataset.lang || "pt-PT";
  const L = lang === "pt-PT"
    ? { open: "Fale connosco", ph: "Escreva a sua mensagem…", send: "Enviar", note: "Assistente virtual (IA). Não envie dados de saúde aqui." }
    : { open: "Chat with us", ph: "Type your message…", send: "Send", note: "Virtual assistant (AI). Don't send health details here." };
  let conv = sessionStorage.getItem("us_conv");
  if (!conv) { conv = crypto.randomUUID(); sessionStorage.setItem("us_conv", conv); }

  const root = document.createElement("div");
  root.attachShadow({ mode: "open" }).innerHTML = `
  <style>
    :host{all:initial}
    .b{position:fixed;right:20px;bottom:20px;background:#0B1530;color:#fff;border:0;border-radius:24px;padding:12px 18px;font:600 14px system-ui;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.2);z-index:2147483000}
    .p{position:fixed;right:20px;bottom:76px;width:340px;max-width:calc(100vw - 40px);height:460px;background:#fff;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;font:14px system-ui;z-index:2147483000}
    .p.on{display:flex}.h{background:#0B1530;color:#fff;padding:12px 14px;font-weight:700}.h small{display:block;font-weight:400;opacity:.7;font-size:11px}
    .m{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#F5F7FB}
    .x{max-width:80%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;line-height:1.4}.u{align-self:flex-end;background:#FF7A18;color:#fff}.a{align-self:flex-start;background:#fff;border:1px solid #E3E8F1}
    form{display:flex;border-top:1px solid #E3E8F1}input{flex:1;border:0;padding:12px;font:inherit;outline:0}button.s{border:0;background:#fff;color:#FF7A18;font-weight:700;padding:0 14px;cursor:pointer}
  </style>
  <button class="b">${L.open}</button>
  <div class="p"><div class="h">${L.open}<small>${L.note}</small></div><div class="m"></div>
  <form><input placeholder="${L.ph}" maxlength="2000" required><button class="s">${L.send}</button></form></div>`;
  document.body.appendChild(root);
  const sh = root.shadowRoot, panel = sh.querySelector(".p"), msgs = sh.querySelector(".m");
  sh.querySelector(".b").onclick = () => panel.classList.toggle("on");
  const add = (txt, who) => { const d = document.createElement("div"); d.className = `x ${who}`; d.textContent = txt; msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight; };
  sh.querySelector("form").onsubmit = async (e) => {
    e.preventDefault(); const inp = e.target.querySelector("input"); const text = inp.value.trim(); if (!text) return;
    inp.value = ""; add(text, "u");
    try {
      const r = await fetch(`${base}/api/public/${tenant}/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: conv, text }) });
      const j = await r.json(); (j.replies || []).forEach((x) => add(x, "a"));
      if (j.outcome === "pending_approval") add(lang === "pt-PT" ? "Obrigado! Respondemos em breve." : "Thanks! We'll reply shortly.", "a");
    } catch { add("…", "a"); }
  };
})();
