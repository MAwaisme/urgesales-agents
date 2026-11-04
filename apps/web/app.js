/* UrgeSales dashboard — dependency-free SPA. */
(() => {
  const S = { token: localStorage.getItem("us_token"), lang: localStorage.getItem("us_lang") || "pt-PT", me: null, view: "overview", conv: null };
  const t = (k) => (window.I18N[S.lang] || {})[k] || window.I18N.en[k] || k;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmtDate = (s) => new Intl.DateTimeFormat(S.lang, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Lisbon" }).format(new Date(s));

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { "content-type": "application/json", ...(S.token ? { authorization: `Bearer ${S.token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401) { logout(); throw new Error("unauthorized"); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || res.statusText);
    return j;
  }

  function applyI18n() {
    document.documentElement.lang = S.lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
    document.querySelectorAll("[data-lang]").forEach((b) => b.classList.toggle("on", b.dataset.lang === S.lang));
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-lang]");
    if (!b) return;
    S.lang = b.dataset.lang; localStorage.setItem("us_lang", S.lang); applyI18n();
    if (S.me) { renderNav(); render(); }
  });

  // ---------------- auth
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const r = await api("/api/auth/login", { method: "POST", body: { email: f.get("email"), password: f.get("password") } });
      S.token = r.token; localStorage.setItem("us_token", r.token); boot();
    } catch (err) { $("#loginErr").textContent = err.message; }
  });
  function logout() { S.token = null; localStorage.removeItem("us_token"); S.me = null; $("#app").classList.add("hidden"); $("#login").classList.remove("hidden"); applyI18n(); }
  $("#logout").addEventListener("click", async () => { try { await api("/api/auth/logout", { method: "POST" }); } catch {} logout(); });

  // ---------------- nav
  const NAV = {
    health: ["overview", "approvals", "handovers", "conversations", "appointments", "knowledge", "simulator", "settings", "audit"],
    export: ["overview", "approvals", "handovers", "reactivate", "campaign", "buyers", "conversations", "knowledge", "simulator", "settings", "audit"],
  };
  let counts = { approvals: 0, handovers: 0 };
  async function refreshCounts() {
    try {
      const [a, h] = await Promise.all([api("/api/approvals"), api("/api/handovers")]);
      counts = { approvals: a.length, handovers: h.length };
      renderNav();
    } catch {}
  }
  function renderNav() {
    const pack = S.me.tenant.pack;
    $("#tenantName").textContent = S.me.tenant.name;
    $("#packTag").textContent = t(`pack_${pack}`);
    $("#nav").innerHTML = NAV[pack].map((v) =>
      `<a href="#${v}" class="${S.view === v ? "on" : ""}">${t("nav_" + v)}${counts[v] ? `<span class="badge">${counts[v]}</span>` : ""}</a>`).join("");
  }
  window.addEventListener("hashchange", () => { S.view = location.hash.slice(1) || "overview"; renderNav(); render(); });

  // ---------------- views
  const V = {};
  const head = (title, sub) => `<h1>${esc(title)}</h1><p class="sub">${esc(sub)}</p>`;

  V.overview = async () => {
    const r = await api("/api/report/weekly");
    const k = (v, l) => `<div class="card kpi"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`;
    return head(t("nav_overview"), t("overview_sub")) + `
      <div class="grid g4">${k(r.conversations, t("conversations"))}${k(r.bookings, t("bookings"))}${k(r.handovers, t("handovers"))}${k(counts.approvals, t("pending"))}</div>
      <div class="grid g4" style="margin-top:14px">${k(r.messagesIn, t("messagesIn"))}${k(r.messagesOut, t("messagesOut"))}${k(r.safetyRedirects, t("safety"))}${k("€" + r.aiCostEur.toFixed(2), t("aiCost"))}</div>`;
  };

  const kindTag = { send_outreach: "t-or", share_price: "t-amb", reply_faq: "t-teal", reply_custom: "t-blue", book_appointment: "t-teal", update_knowledge: "t-amb" };
  V.approvals = async () => {
    const list = await api("/api/approvals");
    const body = list.length ? list.map((a) => {
      const p = a.action.payload || {};
      const text = p.draft ? `${p.draft.subject}\n\n${p.draft.body}` : p.text || JSON.stringify(p, null, 2);
      return `<div class="item" data-id="${a.id}">
        <div class="top"><div><span class="tag ${kindTag[a.action.kind] || "t-blue"}">${esc(a.action.kind)}</span> <span class="title">${esc(a.action.summary)}</span>
        <div class="meta">${esc(a.reason)} · ${esc(a.action.channel)} · ${fmtDate(a.createdAt)}</div></div></div>
        <pre class="txt">${esc(text)}</pre>
        <div class="actions"><button class="btn primary sm" data-act="approve">${t("approve")}</button><button class="btn sm" data-act="edit">${t("edit")}</button><button class="btn danger sm" data-act="reject">${t("reject")}</button></div>
      </div>`;
    }).join("") : `<div class="empty">${t("noApprovals")}</div>`;
    return head(t("nav_approvals"), t("approvals_sub")) + `<div class="list" id="apList">${body}</div>`;
  };
  V.approvals.bind = () => {
    $("#apList")?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-act]"); if (!btn) return;
      const item = btn.closest(".item"); const id = item.dataset.id;
      if (btn.dataset.act === "edit") {
        const pre = $(".txt", item);
        const ta = document.createElement("textarea"); ta.value = pre.textContent.replace(/^[^\n]*\n\n/, (m) => (item.querySelector(".tag").textContent === "send_outreach" ? "" : m)); ta.style.width = "100%"; ta.style.minHeight = "180px";
        pre.replaceWith(ta); btn.textContent = t("save"); btn.dataset.act = "approveEdited"; return;
      }
      const decision = btn.dataset.act === "reject" ? "reject" : "approve";
      const editedText = btn.dataset.act === "approveEdited" ? $("textarea", item).value : undefined;
      btn.disabled = true;
      try { await api(`/api/approvals/${id}/decide`, { method: "POST", body: { decision, editedText } }); item.remove(); refreshCounts(); }
      catch (err) { alert(err.message); btn.disabled = false; }
    });
  };

  V.handovers = async () => {
    const list = await api("/api/handovers");
    const body = list.length ? list.map((h) => `<div class="item" data-id="${h.id}"><div class="top"><div>
      ${h.urgent ? `<span class="tag t-red">${t("urgent")}</span> ` : ""}<span class="tag t-blue">${esc(h.reason)}</span>
      <div class="title" style="margin-top:6px">${esc(h.summary)}</div><div class="meta">${esc(h.conversation_id)} · ${fmtDate(h.created_at)}</div></div>
      <div class="actions" style="margin:0"><a class="btn sm" href="#conversations" data-conv="${esc(h.conversation_id)}">${t("nav_conversations")}</a><button class="btn sm" data-close>${t("close")}</button></div></div></div>`).join("")
      : `<div class="empty">${t("noHandovers")}</div>`;
    return head(t("nav_handovers"), t("handovers_sub")) + `<div class="list" id="hoList">${body}</div>`;
  };
  V.handovers.bind = () => {
    $("#hoList")?.addEventListener("click", async (e) => {
      const c = e.target.closest("[data-conv]"); if (c) { S.conv = c.dataset.conv; return; }
      const b = e.target.closest("[data-close]"); if (!b) return;
      const item = b.closest(".item"); await api(`/api/handovers/${item.dataset.id}/close`, { method: "POST" }); item.remove(); refreshCounts();
    });
  };

  V.conversations = async () => {
    const list = await api("/api/conversations");
    const msgs = S.conv ? await api(`/api/conversations/${encodeURIComponent(S.conv)}`) : [];
    const left = list.length ? list.map((c) => `<div class="item ${S.conv === c.id ? "on" : ""}" data-conv="${esc(c.id)}"><div class="title">${esc(c.id)}</div>
      <div class="meta">${esc(c.channel)} · ${c.messages} · ${fmtDate(c.last_at)}</div><div class="meta">${esc((c.last_text || "").slice(0, 80))}</div></div>`).join("") : `<div class="empty">—</div>`;
    const right = S.conv ? `<div class="card"><div class="chat">${msgs.map((m) => `<div class="bubble ${m.direction === "in" ? "in" : m.author === "staff" ? "staff" : "out"}"><span class="who">${esc(m.author)} · ${esc(m.channel)}</span>${esc(m.text)}</div>`).join("")}</div>
      <form id="staffReply" class="row" style="margin-top:12px"><input name="text" placeholder="${t("reply")}" required><button class="btn teal" style="flex:0">${t("send")}</button></form></div>`
      : `<div class="empty">${t("pickConv")}</div>`;
    return head(t("nav_conversations"), t("conv_sub")) + `<div class="split"><div class="list conv-list" id="convList">${left}</div><div>${right}</div></div>`;
  };
  V.conversations.bind = () => {
    $("#convList")?.addEventListener("click", (e) => { const it = e.target.closest("[data-conv]"); if (it) { S.conv = it.dataset.conv; render(); } });
    $("#staffReply")?.addEventListener("submit", async (e) => { e.preventDefault(); await api(`/api/conversations/${encodeURIComponent(S.conv)}/reply`, { method: "POST", body: { text: new FormData(e.target).get("text") } }); render(); });
  };

  V.knowledge = async () => {
    const list = await api("/api/knowledge");
    const kinds = ["faq", "service", "price", "hours", "policy", "product", "tone"];
    const rows = list.map((k) => `<tr data-id="${k.id}"><td><span class="tag t-blue">${esc(k.kind)}</span></td><td><b>${esc(k.question || "")}</b><div class="muted">${esc(k.content)}</div></td>
      <td>${k.approved ? `<span class="tag t-teal">${t("approved")}</span>` : `<span class="tag t-amb">${t("draft")}</span>`}</td>
      <td style="white-space:nowrap">${k.approved ? "" : `<button class="btn sm" data-approve>${t("approve")}</button> `}<button class="btn danger sm" data-del>${t("del")}</button></td></tr>`).join("");
    return head(t("nav_knowledge"), t("knowledge_sub")) + `
      <form class="card" id="kForm" style="margin-bottom:14px"><div class="row">
        <label style="flex:0 0 140px">${t("kind")}<select name="kind">${kinds.map((k) => `<option>${k}</option>`).join("")}</select></label>
        <label>${t("question")}<input name="question"></label></div>
        <label style="margin-top:10px">${t("content")}<textarea name="content" required></textarea></label>
        <div class="actions"><label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" name="approved"> ${t("approved")}</label><button class="btn primary">${t("addItem")}</button></div></form>
      <table id="kTable"><thead><tr><th>${t("kind")}</th><th>${t("content")}</th><th>${t("status")}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
  };
  V.knowledge.bind = (list) => {
    $("#kForm").addEventListener("submit", async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      await api("/api/knowledge", { method: "POST", body: { kind: f.get("kind"), question: f.get("question") || undefined, content: f.get("content"), approved: !!f.get("approved") } }); render();
    });
    $("#kTable").addEventListener("click", async (e) => {
      const tr = e.target.closest("tr[data-id]"); if (!tr) return;
      if (e.target.closest("[data-del]")) { await api(`/api/knowledge/${tr.dataset.id}`, { method: "DELETE" }); render(); }
      if (e.target.closest("[data-approve]")) {
        const all = await api("/api/knowledge"); const k = all.find((x) => x.id === tr.dataset.id);
        await api("/api/knowledge", { method: "POST", body: { ...k, approved: true } }); render();
      }
    });
  };

  V.simulator = async () => {
    S.simConv = S.simConv || `sim-${Date.now().toString(36)}`;
    const msgs = await api(`/api/conversations/${encodeURIComponent(S.simConv)}`);
    const examples = S.me.tenant.pack === "health"
      ? ["Bom dia, queria marcar uma consulta de higienização", "Chamo-me Ana Costa, 912 345 678, quinta de manhã", "Qual é o horário ao sábado?", "Aceitam a Médis?", "Devo tomar antibiótico depois do implante?", "Hello, do you speak English? I'd like an appointment", "Estou com dor forte no peito"]
      : ["Hello, we are a retailer in France looking for oak dining tables. What is your minimum order?", "We need 400 pieces for retail next month, what is the price?", "Do you do private label?"];
    return head(t("nav_simulator"), t("sim_sub")) + `<div class="split">
      <div class="card"><div class="muted small" style="margin-bottom:8px">Exemplos / examples</div><div class="list" id="ex">${examples.map((x) => `<button class="btn sm" style="text-align:left">${esc(x)}</button>`).join("")}</div>
      <button class="btn sm" id="newConv" style="margin-top:14px">${t("newConv")}</button></div>
      <div class="card"><div class="chat" id="simChat">${msgs.map((m) => `<div class="bubble ${m.direction === "in" ? "in" : m.author === "staff" ? "staff" : "out"}"><span class="who">${esc(m.author)}</span>${esc(m.text)}</div>`).join("") || `<div class="muted">—</div>`}</div>
      <div id="simMeta" class="muted small" style="margin-top:8px"></div>
      <form id="simForm" class="row" style="margin-top:10px"><select name="channel" style="flex:0 0 130px"><option>whatsapp</option><option>web</option><option>email</option></select><input name="text" placeholder="${t("message")}" required><button class="btn primary" style="flex:0">${t("send")}</button></form></div></div>`;
  };
  V.simulator.bind = () => {
    const send = async (text, channel = "whatsapp") => {
      const r = await api("/api/simulate/inbound", { method: "POST", body: { conversationId: S.simConv, channel, text, country: S.me.tenant.pack === "export" ? "FR" : undefined } });
      await render();
      $("#simMeta").innerHTML = `outcome: <b>${esc(r.outcome || (r.sent ? "answered" : "pending_approval"))}</b> · run ${esc(r.runId?.slice(0, 8))} · €${(r.costEur || 0).toFixed(4)}${r.pendingApprovals?.length ? ` · ${r.pendingApprovals.length} → ${t("nav_approvals")}` : ""}`;
      refreshCounts();
    };
    $("#ex").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) send(b.textContent); });
    $("#simForm").addEventListener("submit", (e) => { e.preventDefault(); const f = new FormData(e.target); send(f.get("text"), f.get("channel")); });
    $("#newConv").addEventListener("click", () => { S.simConv = null; render(); });
    const c = $("#simChat"); c.scrollTop = c.scrollHeight;
  };

  V.appointments = async () => {
    const list = await api("/api/appointments");
    return head(t("nav_appointments"), t("appt_sub")) + (list.length ? `<table><thead><tr><th>${t("patient")}</th><th>${t("type")}</th><th>${t("when")}</th><th>${t("status")}</th></tr></thead><tbody>
      ${list.map((a) => `<tr><td><b>${esc(a.patient_name)}</b><div class="muted">${esc(a.phone)}</div></td><td>${esc(a.type)}</td><td>${fmtDate(a.at)}</td><td><span class="tag t-teal">${esc(a.status)}</span></td></tr>`).join("")}</tbody></table>` : `<div class="empty">—</div>`);
  };

  const stageTag = (s) => ({ past: "t-amb", contacted: "t-blue", qualified: "t-teal", low_fit: "t-amb", objected: "t-red", replied_interested: "t-or" })[s] || "t-blue";
  V.buyers = async () => {
    const list = await api("/api/buyers");
    return head(t("nav_buyers"), t("buyers_sub")) + `
      <table id="bTable"><thead><tr><th>${t("company")}</th><th>${t("country")}</th><th>${t("contact")}</th><th>${t("fit")}</th><th>${t("stage")}</th><th></th></tr></thead><tbody>
      ${list.map((b) => `<tr data-id="${b.id}"><td><b>${esc(b.company)}</b><div class="muted small">${esc((b.description || "").slice(0, 90))}</div></td><td>${esc(b.country)}</td>
        <td>${esc(b.contactName || "")}<div class="muted small">${esc(b.contactEmail || "")}</div></td><td>${b.fitScore ?? "—"}</td><td><span class="tag ${stageTag(b.stage)}">${esc(b.stage)}</span></td>
        <td>${b.stage === "contacted" ? `<button class="btn sm" data-reply>${t("logReply")}</button>` : ""}</td></tr>`).join("")}</tbody></table>
      <details class="card" style="margin-top:14px"><summary><b>${t("import")}</b></summary><textarea id="imp" style="width:100%;min-height:140px;margin-top:10px">[{"company":"Example Imports Ltd","country":"GB","contactEmail":"buying@example.co.uk","recipientType":"company_generic","source":"example.co.uk/contact","description":"UK importer of contemporary furniture"}]</textarea><div class="actions"><button class="btn primary" id="impBtn">${t("import")}</button></div></details>`;
  };
  V.buyers.bind = () => {
    $("#impBtn").addEventListener("click", async () => {
      try { await api("/api/buyers/import", { method: "POST", body: { buyers: JSON.parse($("#imp").value) } }); render(); } catch (e) { alert(e.message); }
    });
    $("#bTable").addEventListener("click", async (e) => {
      if (!e.target.closest("[data-reply]")) return;
      const id = e.target.closest("tr").dataset.id; const text = prompt("Reply text / Texto da resposta"); if (!text) return;
      const r = await api("/api/export/reply", { method: "POST", body: { buyerId: id, text } }); alert(`${r.classification} → ${r.stage}`); render(); refreshCounts();
    });
  };

  V.campaign = async () => head(t("nav_campaign"), t("campaign_sub")) + `
    <form class="card" id="cForm"><div class="grid g2">
      <label>${t("products")}<input name="products" value="Solid oak and walnut dining tables, chairs and sideboards, contemporary furniture" required></label>
      <label>${t("targets")}<input name="targets" value="FR,GB,DE,ES,NL" required></label>
      <label>${t("senderName")}<input name="senderName" value="${esc(S.me.user.name)}" required></label>
      <label>${t("senderAddress")}<input name="senderAddress" value="Paços de Ferreira, Portugal" required></label>
      <label>${t("threshold")}<input name="threshold" type="number" value="60" min="0" max="100"></label></div>
      <div class="actions"><button class="btn primary">${t("run")}</button></div></form>
    <div id="cOut" style="margin-top:16px"></div>`;
  V.campaign.bind = () => {
    $("#cForm").addEventListener("submit", async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      $("#cOut").innerHTML = `<div class="muted">…</div>`;
      try {
        const r = await api("/api/export/campaign", { method: "POST", body: { products: f.get("products"), targetCountries: String(f.get("targets")).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean), senderName: f.get("senderName"), senderAddress: f.get("senderAddress"), threshold: Number(f.get("threshold")) } });
        const k = (v, l) => `<div class="card kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`;
        $("#cOut").innerHTML = `<div class="grid g4">${k(r.scored, "scored")}${k(r.selected, "≥ threshold")}${k(r.pendingApprovals, t("toApproval"))}${k(r.blockedByCompliance, t("blocked"))}</div>
          <div class="list" style="margin-top:14px">${r.drafts.map((d) => { const b = r.ranking.find((x) => x.id === d.buyerId) || {}; return `<div class="item"><div class="top"><div>
          ${d.allowed ? `<span class="tag t-teal">${t("toApproval")}</span>` : `<span class="tag t-red">${t("blocked")}</span>`} <span class="title">${esc(b.company)} · ${esc(b.country)} · ${b.fitScore}</span>
          <div class="meta">${esc(d.channel)} · ${esc(d.language)} · ${esc(d.complianceNotes.join(" "))}</div><div class="meta">${esc((b.reasons || []).join(" · "))}</div></div></div>
          <pre>${esc(d.subject)}\n\n${esc(d.body)}</pre></div>`; }).join("")}</div>`;
        refreshCounts();
      } catch (err) { $("#cOut").innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    });
  };

  V.reactivate = async () => head(t("nav_reactivate"), t("react_sub")) + `
    <form class="card" id="rForm">
      <label>${t("news")}<textarea name="news" required minlength="10">We have launched a new walnut dining collection, FSC-certified, and have production capacity for spring deliveries.</textarea></label>
      <div class="grid g2" style="margin-top:10px">
        <label>${t("senderName")}<input name="senderName" value="${esc(S.me.user.name)}" required></label>
        <label>${t("senderAddress")}<input name="senderAddress" value="Paços de Ferreira, Portugal" required></label>
        <label>${t("dormantMonths")}<input name="dormantMonths" type="number" value="6" min="1" max="120"></label>
      </div>
      <div class="actions"><button class="btn primary">${t("react_run")}</button></div></form>
    <div id="rOut" style="margin-top:16px"></div>`;
  V.reactivate.bind = () => {
    $("#rForm").addEventListener("submit", async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      $("#rOut").innerHTML = `<div class="muted">…</div>`;
      try {
        const r = await api("/api/export/reactivate", { method: "POST", body: { news: f.get("news"), senderName: f.get("senderName"), senderAddress: f.get("senderAddress"), dormantMonths: Number(f.get("dormantMonths")) } });
        const k = (v, l) => `<div class="card kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`;
        $("#rOut").innerHTML = `<div class="grid g4">${k(r.total, t("nav_buyers"))}${k(r.dormant, t("dormantFound"))}${k(r.pendingApprovals, t("toApproval"))}${k(r.blocked, t("blocked"))}</div>
          <div class="list" style="margin-top:14px">${r.drafts.map((d) => `<div class="item"><div class="top"><div>
            ${d.allowed ? `<span class="tag t-teal">${t("toApproval")}</span>` : `<span class="tag t-red">${t("blocked")}</span>`}
            <span class="title">${esc(d.company)} · ${esc(d.country)} · ${t("priority")} ${d.priority}</span>
            <div class="meta">${esc(d.reasons.join(" · "))}</div>
            ${d.complianceNotes.length ? `<div class="meta">${esc(d.complianceNotes.join(" "))}</div>` : ""}</div></div>
            <pre>${esc(d.subject)}\n\n${esc(d.body)}</pre></div>`).join("")}</div>
          ${r.notYetDormant.length ? `<p class="muted small" style="margin-top:12px">${t("notDormant")}: ${r.notYetDormant.map((x) => esc(x.company)).join(", ")}</p>` : ""}`;
        refreshCounts();
      } catch (err) { $("#rOut").innerHTML = `<p class="err">${esc(err.message)}</p>`; }
    });
  };

  V.settings = async () => {
    const [me, models, countries] = await Promise.all([api("/api/me"), api("/api/platform/models"), api("/api/platform/countries")]);
    const p = me.tenant.approvalPolicy; const verified = me.settings.counselVerifiedCountries || [];
    const snippet = `<script src="${location.origin}/widget.js" data-tenant="${me.tenant.id}" data-lang="${me.tenant.locale}" defer></script>`;
    return head(t("nav_settings"), t("settings_sub")) + `
      <div class="grid g2">
      <form class="card" id="pForm"><h3 style="margin-top:0">${t("preset")}</h3>
        <label>${t("preset")}<select name="preset">${["approve_everything", "auto_faq", "auto_within_limits"].map((x) => `<option value="${x}" ${p.preset === x ? "selected" : ""}>${t(x)}</option>`).join("")}</select></label>
        <div class="row" style="margin-top:10px"><label>${t("dailyCap")}<input name="dailySendCap" type="number" value="${p.dailySendCap}"></label><label>${t("maxDiscount")}<input name="maxDiscountPct" type="number" value="${p.maxDiscountPct}"></label></div>
        <div class="actions"><button class="btn primary">${t("save")}</button><span id="pMsg" class="muted"></span></div></form>
      <div class="card"><h3 style="margin-top:0">${t("widget")}</h3><div class="code">${esc(snippet)}</div>
        <p class="muted small">Health: ${me.tenant.pack === "health" ? "admin only, safety redirect, EU-only models." : "n/a"}</p></div>
      </div>
      ${me.tenant.pack === "export" ? `<form class="card" id="cvForm" style="margin-top:14px"><h3 style="margin-top:0">${t("counsel")}</h3>
        <div class="callout">Planning summary, not legal advice. Only tick a country after a lawyer confirms its rules.</div>
        <table><thead><tr><th></th><th>${t("country")}</th><th>B2B cold email</th><th>Default channels</th><th>Note</th></tr></thead><tbody>
        ${countries.map((c) => `<tr><td><input type="checkbox" name="cv" value="${c.country}" ${verified.includes(c.country) ? "checked" : ""} ${c.coldEmailB2B === "consent_required" || c.coldEmailB2B === "unknown" ? "disabled" : ""}></td><td><b>${esc(c.name)}</b></td>
        <td><span class="tag ${c.coldEmailB2B === "opt_out" ? "t-teal" : c.coldEmailB2B === "mixed" ? "t-amb" : "t-red"}">${esc(c.coldEmailB2B)}</span></td><td>${esc(c.defaultChannels.join(", "))}</td><td class="muted small">${esc(c.note)}</td></tr>`).join("")}</tbody></table>
        <div class="actions"><button class="btn primary">${t("save")}</button><span id="cvMsg" class="muted"></span></div></form>` : ""}
      <div class="card" style="margin-top:14px"><h3 style="margin-top:0">${t("models")}</h3>
        <table><thead><tr><th>Model</th><th>Region</th><th>Tier</th><th>Data classes</th><th></th></tr></thead><tbody>
        ${models.catalogue.map((m) => `<tr><td><b>${esc(m.label)}</b></td><td>${esc(m.region)}</td><td>${esc(m.tier)}</td><td>${m.dataClasses.map((d) => `<span class="tag ${d === "health" ? "t-red" : "t-blue"}">${d}</span>`).join(" ")}</td><td>${models.configured.includes(m.source) ? `<span class="tag t-teal">configured</span>` : `<span class="muted small">not configured</span>`}</td></tr>`).join("")}
        </tbody></table><p class="muted small">${esc(models.examples.healthConversation)}<br>${esc(models.examples.exportWriting)}</p></div>`;
  };
  V.settings.bind = () => {
    $("#pForm").addEventListener("submit", async (e) => {
      e.preventDefault(); const f = new FormData(e.target);
      try { await api("/api/policy", { method: "PUT", body: { preset: f.get("preset"), dailySendCap: Number(f.get("dailySendCap")), maxDiscountPct: Number(f.get("maxDiscountPct")) } }); $("#pMsg").textContent = t("saved"); } catch (err) { $("#pMsg").textContent = err.message; }
    });
    $("#cvForm")?.addEventListener("submit", async (e) => {
      e.preventDefault(); const countries = [...e.target.querySelectorAll("input[name=cv]:checked")].map((i) => i.value);
      try { await api("/api/settings/counsel-verified", { method: "PUT", body: { countries } }); $("#cvMsg").textContent = t("saved"); } catch (err) { $("#cvMsg").textContent = err.message; }
    });
  };

  V.audit = async () => {
    const list = await api("/api/audit");
    const tag = { model_call: "t-blue", policy: "t-amb", approval: "t-teal", handover: "t-or", safety: "t-red", tool_call: "t-teal", step: "" };
    return head(t("nav_audit"), t("audit_sub")) + `<table><thead><tr><th>${t("when")}</th><th>Run</th><th>Type</th><th>Detail</th></tr></thead><tbody>
      ${list.map((a) => `<tr><td class="small" style="white-space:nowrap">${fmtDate(a.at)}</td><td class="small muted">${esc(a.run_id.slice(0, 8))}</td><td><span class="tag ${tag[a.type] || "t-blue"}">${esc(a.type)}</span></td>
      <td class="small"><code>${esc(JSON.stringify(a.detail)).slice(0, 300)}</code></td></tr>`).join("")}</tbody></table>`;
  };

  async function render() {
    const fn = V[S.view] || V.overview;
    try { $("#main").innerHTML = await fn(); fn.bind?.(); }
    catch (err) { $("#main").innerHTML = `<p class="err">${esc(err.message)}</p>`; }
  }

  async function boot() {
    applyI18n();
    if (!S.token) return logout();
    try { S.me = await api("/api/me"); } catch { return; }
    $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
    S.view = location.hash.slice(1) || "overview";
    renderNav(); await refreshCounts(); render();
  }
  boot();
})();
