import { labels } from "./labels.js";

// Relative to the isolated app session. A native IPC adapter can replace this function.
async function request(path, method = "GET") {
  const res = await fetch("api/update" + path, { method, cache: "no-store" });
  if (!res.ok) throw Error("Update request failed");
  return res.json();
}

export function mountUpdateUI({ appName, lang = "ko", send = request, requestClose, blocked = false }) {
  if (!appName || typeof requestClose !== "function") throw Error("Missing app name or close handler");
  const el = id => document.getElementById("update-" + id);
  const button = el("status"), dialog = el("dialog"), complete = el("complete-dialog");
  if (button.dataset.bound) throw Error("Update UI already mounted");
  button.dataset.bound = "1";
  const install = el("install-now"), skip = el("skip"), warning = el("warning");
  const col = { en: 0, zh: 1, "zh-CN": 1, vi: 2, tr: 3, ru: 4 }[lang];
  const t = (key, version = "") => (labels[key]?.[col] ?? key)
    .replace("{0}", () => version).replace("{app}", () => appName);
  for (const target of [button, dialog, complete]) target.lang = lang;
  for (const id of ["dialog-message", "complete-message", "notes-heading", "complete-notes-heading",
                     "skip", "install-now", "complete-ok"]) {
    el(id).textContent = t(el(id).textContent);
  }
  let state = { status: "disabled" }, completeShown = false, shown = "", pending = false;
  const failed = () => ["offline", "failed"].includes(state.status);

  // The release feed supplies one localized, optionally tagged change per line.
  function noteKind(tag) {
    if (/^(추가|신규|Added|New|新增|Thêm|Mới|Eklendi|Добавлено)$/iu.test(tag)) return "added";
    if (/^(개선|Improved|改进|Cải thiện|Cải tiến|İyileştirme|Улучшено)$/iu.test(tag)) return "improved";
    if (/^(수정|Fixed|修复|Sửa lỗi|Sửa|Düzeltildi|Исправлено)$/iu.test(tag)) return "fixed";
    return "other";
  }

  function renderNotes(wrap, list, notes) {
    const lines = (notes || "").replaceAll(String.fromCharCode(96), "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const rows = lines.map(line => {
      const row = document.createElement("li");
      const match = line.match(/^\[([^\]]{1,20})\]\s*(.+)$/u);
      if (match) {
        const badge = document.createElement("span");
        badge.className = "update-badge";
        badge.dataset.kind = noteKind(match[1]);
        badge.textContent = match[1];
        row.append(badge);
      }
      const description = document.createElement("span");
      description.textContent = match ? match[2] : line;
      row.append(description);
      return row;
    });
    list.replaceChildren(...rows);
    wrap.dataset.count = String(rows.length);
    wrap.hidden = !rows.length;
  }

  function showNotes(prefix, text) {
    const list = el(prefix + "notes");
    const panel = el(prefix + "dialog");
    renderNotes(el(prefix + "notes-wrap"), list, text);
    if (!panel.open) panel.showModal();
    list.scrollTop = 0;
  }

  function controls(error = false) {
    install.disabled = pending || blocked;
    skip.disabled = pending;
    warning.textContent = error ? t("요청을 처리하지 못했습니다. 다시 시도해 주세요.")
      : blocked ? t("보조 창을 먼저 닫아 주세요.") : "";
    warning.hidden = !warning.textContent;
  }

  function showReady() {
    if (state.status !== "ready" || complete.open || pending) return;
    shown = state.version;
    el("dialog-title").textContent = t("{app} V{0} 업데이트", state.version);
    controls();
    showNotes("", state.notes);
  }

  function paint(next) {
    state = next;
    if (state.status !== "ready" && dialog.open) dialog.close();
    if (state.justUpdated && state.updatedVersion && !completeShown) {
      completeShown = true;
      el("complete-title").textContent = t("{app} V{0} 업데이트 완료", state.updatedVersion);
      showNotes("complete-", state.updatedNotes);
    }
    const key = {
      checking: "업데이트 확인 중…", downloading: "새 버전 V{0} 다운로드 중…",
      offline: "업데이트 확인 실패 · 재시도", failed: "V{0} 업데이트 준비 실패 · 재시도",
      ready: "새 버전 V{0} · 종료 시 자동 설치",
    }[state.status];
    button.dataset.state = state.status;
    button.textContent = key ? t(key, state.version) : "";
    button.hidden = !key;
    button.disabled = !failed() && state.status !== "ready";
    if (state.status === "ready" && shown !== state.version) showReady();
  }

  // The host starts once. The two waits only observe transitions, never trigger network checks.
  async function observe(retry = false) {
    if (retry && (!failed() || button.disabled)) return;
    button.disabled = true;
    button.hidden = true;
    try {
      let next = await send("", retry ? "POST" : "GET");
      for (const phase of ["checking", "downloading"]) {
        if (next.status !== phase) continue;
        paint(next);
        next = await send("/wait/" + phase, "GET");
      }
      if (["checking", "downloading"].includes(next.status)) throw Error("Stale update state");
      paint(next);
    } catch {
      paint({ status: "offline" });
    }
  }

  button.addEventListener("click", () => {
    if (state.status === "ready") showReady();
    else if (failed()) observe(true);
  });

  for (const panel of [dialog, complete]) {
    panel.addEventListener("click", event => {
      if (event.target === panel && !pending) panel.close();
    });
  }
  dialog.addEventListener("cancel", event => { if (pending) event.preventDefault(); });
  el("complete-ok").addEventListener("click", () => complete.close());
  complete.addEventListener("close", async () => {
    try { await send("/ack", "POST"); } catch { /* Already consumed in this view. */ }
    if (shown !== state.version) showReady();
  });

  async function choose(now) {
    if (pending || state.status !== "ready" || (now && blocked)) return;
    pending = true;
    controls();
    let error = false;
    try {
      const result = await send(now ? "/install" : "/skip", "POST");
      if (now) {
        if (result.status !== "ready" || result.version !== state.version) throw Error("Not ready");
        // The host owns save prompts and cancels the relaunch flag on a veto.
        if (await requestClose() === false) return;
      } else {
        if (result.status !== "skipped") throw Error("Skip was not acknowledged");
        paint(result);
      }
      dialog.close();
    } catch { error = true; }
    finally {
      pending = false;
      controls(error);
    }
  }
  install.addEventListener("click", () => choose(true));
  skip.addEventListener("click", () => choose(false));
  return { done: observe(), refresh: () => observe(), setBlocked(value) { blocked = Boolean(value); controls(); } };
}
