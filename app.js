/* AI 비서실 대시보드 — 비서실 지시 탭 + 에이전트 채팅방 탭 */
(function () {
  "use strict";

  const CONFIG = window.AI_OFFICE_CONFIG || {};
  const GOOGLE_CLIENT_ID = String(CONFIG.GOOGLE_CLIENT_ID || "").trim();
  const RELAY_URL = String(CONFIG.RELAY_URL || "").trim().replace(/\/+$/, "");

  const KEYS = {
    session: "ai_office_session",
    email: "ai_office_email",
    tab: "ai_office_tab",
    instructTarget: "ai_office_instruct_target",
    sentInstructions: "ai_office_sent_instructions",
    chatMode: "ai_office_chat_mode",
    chatTurns: "ai_office_chat_turns",
    hiddenIds: "ai_office_hidden_ids",
  };

  const TURN_OPTIONS = [4, 6, 8];
  const INSTRUCT_POLL_MS = 25000;
  const FEED_POLL_MS = 28000;

  const SPEAKERS = {
    pickle: { name: "피클 AI", avatar: "🥒", cls: "pickle", avatarClass: "avatar-pickle" },
    muse: { name: "메타 뮤즈", avatar: "🎵", cls: "muse", avatarClass: "avatar-muse" },
  };

  class AuthError extends Error {}

  const state = {
    token: safeSessionGet(KEYS.session) || "",
    email: safeSessionGet(KEYS.email) || "",
    tab: safeSessionGet(KEYS.tab) === "chatroom" ? "chatroom" : "instructions",
    target: safeSessionGet(KEYS.instructTarget) === "pickle" ? "pickle" : "muse",
    sentInstructions: loadSentInstructions(),
    chatMode: safeSessionGet(KEYS.chatMode) === "meeting" ? "meeting" : "single",
    chatTurns: TURN_OPTIONS.includes(Number(safeSessionGet(KEYS.chatTurns)))
      ? Number(safeSessionGet(KEYS.chatTurns))
      : 4,
    hiddenIds: loadHiddenIds(),
    feed: [],
    instructTimer: null,
    feedTimer: null,
    instructBusy: false,
    feedBusy: false,
    feedPendingRefresh: false,
    lastFeedSignature: "",
    toastTimer: null,
    googleAttempts: 0,
  };

  // ------------------------------------------------------------------
  // 공통 유틸
  // ------------------------------------------------------------------

  function el(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    const node = el(id);
    if (node) node.textContent = text || "";
  }

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function safeSessionGet(key) {
    try {
      return sessionStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function safeSessionSet(key, value) {
    try {
      sessionStorage.setItem(key, value);
    } catch (_) {}
  }

  function safeSessionRemove(key) {
    try {
      sessionStorage.removeItem(key);
    } catch (_) {}
  }

  function formatTime(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    try {
      return date.toLocaleTimeString("ko-KR", {
        timeZone: "Asia/Seoul",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    } catch (_) {
      return "";
    }
  }

  function showToast(message) {
    const toast = el("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.remove("hidden");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.add("hidden"), 2200);
  }

  // ------------------------------------------------------------------
  // API
  // ------------------------------------------------------------------

  async function api(path, options) {
    const opts = options || {};
    if (!RELAY_URL || RELAY_URL.includes("REPLACE_WITH")) {
      throw new Error("config.js의 RELAY_URL을 설정해 주세요.");
    }
    const headers = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (opts.auth !== "none" && state.token) headers["Authorization"] = "Bearer " + state.token;

    let response;
    try {
      response = await fetch(RELAY_URL + path, {
        method: opts.method || "GET",
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        cache: "no-store",
      });
    } catch (_) {
      throw new Error("서버에 연결할 수 없어요. Render 서버가 깨어나는 중일 수 있어요. 잠시 후 다시 시도해 주세요.");
    }

    let data = null;
    try {
      data = await response.json();
    } catch (_) {}

    if (response.status === 401) {
      let detail = "로그인이 필요해요.";
      if (data && typeof data.detail === "string") detail = data.detail;
      throw new AuthError(detail);
    }

    if (!response.ok) {
      let detail = "요청에 실패했어요 (" + response.status + ")";
      if (data && data.detail) {
        detail = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
      if (response.status === 429) detail = "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.";
      const error = new Error(detail);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  // ------------------------------------------------------------------
  // 로그인 게이트 (GIS) — 세션 토큰은 sessionStorage에만 저장
  // ------------------------------------------------------------------

  function configReady() {
    return (
      Boolean(GOOGLE_CLIENT_ID) &&
      Boolean(RELAY_URL) &&
      !GOOGLE_CLIENT_ID.includes("REPLACE_WITH") &&
      !RELAY_URL.includes("REPLACE_WITH")
    );
  }

  function showLogin(message) {
    stopPolling();
    el("app-view").classList.add("hidden");
    el("login-view").classList.remove("hidden");
    setText("login-message", message || "");

    const warning = el("config-warning");
    if (!configReady()) {
      warning.classList.remove("hidden");
      warning.textContent =
        "config.js의 GOOGLE_CLIENT_ID와 RELAY_URL을 실제 값으로 바꾼 뒤 새로고침해 주세요. 지금은 자리표시자 값이 들어 있어요.";
      el("google-signin-button").innerHTML = "";
      return;
    }
    warning.classList.add("hidden");
    state.googleAttempts = 0;
    initGoogleButton();
  }

  function initGoogleButton() {
    const container = el("google-signin-button");
    if (!container) return;
    if (window.google && window.google.accounts && window.google.accounts.id) {
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: handleGoogleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      container.innerHTML = "";
      window.google.accounts.id.renderButton(container, {
        theme: "outline",
        size: "large",
        shape: "pill",
        text: "signin_with",
        locale: "ko",
      });
      return;
    }
    state.googleAttempts += 1;
    if (state.googleAttempts < 60) {
      setTimeout(initGoogleButton, 250);
    } else {
      container.textContent = "Google 로그인 스크립트를 불러오지 못했어요. 새로고침해 주세요.";
    }
  }

  async function handleGoogleCredential(response) {
    const idToken = response && response.credential;
    if (!idToken) {
      setText("login-message", "Google 로그인 응답을 받지 못했어요.");
      return;
    }
    setText("login-message", "");
    try {
      const data = await api("/api/auth/google", {
        method: "POST",
        body: { id_token: idToken },
        auth: "none",
      });
      if (!data || !data.session_token) throw new Error("세션 토큰을 받지 못했어요.");
      state.token = data.session_token;
      state.email = data.email || "";
      safeSessionSet(KEYS.session, state.token);
      if (state.email) safeSessionSet(KEYS.email, state.email);
      enterApp();
    } catch (err) {
      setText("login-message", (err && err.message) || "로그인에 실패했어요.");
    }
  }

  function logout(message) {
    stopPolling();
    state.token = "";
    state.email = "";
    state.sentInstructions = [];
    state.feed = [];
    state.hiddenIds = new Set();
    state.lastFeedSignature = "";
    safeSessionRemove(KEYS.session);
    safeSessionRemove(KEYS.email);
    safeSessionRemove(KEYS.sentInstructions);
    safeSessionRemove(KEYS.hiddenIds);
    try {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        window.google.accounts.id.disableAutoSelect();
      }
    } catch (_) {}
    showLogin(message || "");
  }

  function handleAuthError(err, errorElementId) {
    if (err instanceof AuthError) {
      logout("세션이 만료됐어요. 다시 로그인해 주세요.");
      return true;
    }
    if (errorElementId) {
      setText(errorElementId, (err && err.message) || "요청을 처리하지 못했어요.");
    }
    return false;
  }

  // ------------------------------------------------------------------
  // 앱 진입·탭·폴링
  // ------------------------------------------------------------------

  function enterApp() {
    el("login-view").classList.add("hidden");
    el("app-view").classList.remove("hidden");
    setText("user-email", state.email || "");
    renderTargetUI();
    renderModeUI();
    renderInstructionList();
    renderChat();
    applyTabUI();
    startPolling();
    if (state.tab === "instructions") {
      pollInstructionReplies();
    } else {
      syncFeed();
    }
  }

  function startPolling() {
    stopPolling();
    state.instructTimer = setInterval(() => {
      pollInstructionReplies();
    }, INSTRUCT_POLL_MS);
    state.feedTimer = setInterval(() => {
      syncFeed();
    }, FEED_POLL_MS);
  }

  function stopPolling() {
    if (state.instructTimer) {
      clearInterval(state.instructTimer);
      state.instructTimer = null;
    }
    if (state.feedTimer) {
      clearInterval(state.feedTimer);
      state.feedTimer = null;
    }
  }

  function applyTabUI() {
    ["instructions", "chatroom"].forEach((name) => {
      const active = state.tab === name;
      el("tab-" + name).classList.toggle("active", active);
      el("tab-" + name).setAttribute("aria-selected", active ? "true" : "false");
      el("panel-" + name).classList.toggle("hidden", !active);
    });
  }

  function setTab(tab) {
    state.tab = tab === "chatroom" ? "chatroom" : "instructions";
    safeSessionSet(KEYS.tab, state.tab);
    applyTabUI();
    if (!state.token) return;
    if (state.tab === "instructions") {
      pollInstructionReplies();
    } else {
      renderChat();
      syncFeed();
    }
  }

  // ------------------------------------------------------------------
  // 탭 1: 비서실 지시
  // ------------------------------------------------------------------

  function loadSentInstructions() {
    try {
      const raw = JSON.parse(safeSessionGet(KEYS.sentInstructions) || "[]");
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((item) => item && typeof item.id === "string" && typeof item.message === "string")
        .map((item) => ({
          id: item.id,
          message: item.message,
          target: item.target === "pickle" ? "pickle" : "muse",
          created_at: item.created_at || "",
          status: item.status === "done" ? "done" : "pending",
          reply: typeof item.reply === "string" ? item.reply : "",
          replied_at: item.replied_at || "",
          acked: Boolean(item.acked),
        }));
    } catch (_) {
      return [];
    }
  }

  function saveSentInstructions() {
    try {
      safeSessionSet(KEYS.sentInstructions, JSON.stringify(state.sentInstructions));
    } catch (_) {}
  }

  function setTarget(target) {
    state.target = target === "pickle" ? "pickle" : "muse";
    safeSessionSet(KEYS.instructTarget, state.target);
    renderTargetUI();
  }

  function renderTargetUI() {
    document.querySelectorAll(".target-button").forEach((button) => {
      const active = button.dataset.target === state.target;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    const input = el("instruction-input");
    if (!input) return;
    if (state.target === "pickle") {
      input.placeholder = "피클 AI에게 지시할 내용을 적어 주세요…";
      setText(
        "instruction-hint",
        "피클 AI가 실행·조사를 맡아요. 보내면 25초마다 새 답변을 확인해요."
      );
    } else {
      input.placeholder = "메타 뮤즈에게 물어볼 내용을 적어 주세요…";
      setText(
        "instruction-hint",
        "뮤즈가 기획·아이디어를 답해요. 보내면 25초마다 새 답변을 확인해요."
      );
    }
  }

  async function sendInstruction() {
    const input = el("instruction-input");
    const button = el("instruction-send");
    const message = input.value.trim();
    setText("instruction-error", "");
    if (!message) {
      input.focus();
      return;
    }
    button.disabled = true;
    try {
      const data = await api("/api/muse-chat/send", {
        method: "POST",
        body: { message, target: state.target, channel: "web", meeting_turns: 1 },
      });
      const item = data.item;
      state.sentInstructions.push({
        id: item.id,
        message: item.message,
        target: item.source === "pickle" ? "pickle" : "muse",
        created_at: item.created_at,
        status: item.status === "done" ? "done" : "pending",
        reply: item.reply || "",
        replied_at: item.replied_at || "",
        acked: Boolean(item.acked),
      });
      saveSentInstructions();
      input.value = "";
      renderInstructionList();
      await pollInstructionReplies();
    } catch (err) {
      handleAuthError(err, "instruction-error");
    } finally {
      button.disabled = false;
    }
  }

  async function pollInstructionReplies() {
    if (!state.token || state.instructBusy) return;
    const ids = state.sentInstructions.map((item) => item.id);
    if (!ids.length) {
      setText("instruction-poll-status", "보낸 지시 없음");
      return;
    }
    state.instructBusy = true;
    try {
      const data = await api("/api/muse-chat/replies?ids=" + encodeURIComponent(ids.join(",")));
      let changed = false;
      (data.items || []).forEach((replyItem) => {
        const local = state.sentInstructions.find((item) => item.id === replyItem.id);
        if (!local) return;
        if (local.status !== "done") {
          local.status = "done";
          local.reply = replyItem.reply || "";
          local.replied_at = replyItem.replied_at || "";
          changed = true;
        }
        if (replyItem.acked && !local.acked) {
          local.acked = true;
          changed = true;
        }
      });
      if (changed) {
        saveSentInstructions();
        renderInstructionList();
      }

      // 화면(비서실 지시 탭)에 실제로 띄운 뒤 즉시 ack
      const canSee = state.tab === "instructions" && document.visibilityState !== "hidden";
      if (canSee) {
        const toAck = state.sentInstructions.filter((item) => item.status === "done" && !item.acked);
        for (const item of toAck) {
          try {
            await api("/api/muse-chat/ack", { method: "POST", body: { id: item.id } });
            if (!item.acked) {
              item.acked = true;
              changed = true;
            }
          } catch (ackErr) {
            if (ackErr instanceof AuthError) throw ackErr;
          }
        }
        if (changed) {
          saveSentInstructions();
          renderInstructionList();
        }
      }

      setText(
        "instruction-poll-status",
        "마지막 확인 " + formatTime(new Date().toISOString()) + " · 25초마다"
      );
    } catch (err) {
      if (err instanceof AuthError) {
        logout("세션이 만료됐어요. 다시 로그인해 주세요.");
        return;
      }
      setText("instruction-poll-status", "연결 재시도 중… · 25초마다");
    } finally {
      state.instructBusy = false;
    }
  }

  function renderInstructionList() {
    const container = el("instruction-list");
    if (!container) return;
    container.innerHTML = "";

    if (!state.sentInstructions.length) {
      container.appendChild(
        makeEl("p", "empty-state", "아직 보낸 지시가 없어요. 위에서 첫 지시를 보내 보세요.")
      );
      return;
    }

    const sorted = state.sentInstructions
      .slice()
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

    sorted.forEach((item) => {
      const card = makeEl("div", "instruction-item");
      const head = makeEl("div", "instruction-head");
      const targetBadge = makeEl("span", "instruction-target");
      const speaker = item.target === "pickle" ? SPEAKERS.pickle : SPEAKERS.muse;
      targetBadge.appendChild(makeEl("span", "avatar " + speaker.avatarClass, speaker.avatar));
      targetBadge.appendChild(document.createTextNode(speaker.name));
      head.appendChild(targetBadge);
      head.appendChild(makeEl("span", "instruction-time", formatTime(item.created_at)));
      card.appendChild(head);
      card.appendChild(makeEl("p", "instruction-question", item.message));

      if (item.status === "done") {
        card.appendChild(
          makeEl("div", "instruction-reply " + speaker.cls, item.reply || "(빈 답변)")
        );
        const metaText =
          (item.acked ? "✓ 확인됨" : "답변 도착") +
          (item.replied_at ? " · " + formatTime(item.replied_at) : "");
        card.appendChild(makeEl("div", "instruction-meta", metaText));
      } else {
        card.appendChild(makeEl("div", "instruction-reply waiting", "⏳ 답변을 기다려요"));
      }
      container.appendChild(card);
    });
  }

  // ------------------------------------------------------------------
  // 탭 2: 에이전트 채팅방
  // ------------------------------------------------------------------

  function loadHiddenIds() {
    try {
      const raw = JSON.parse(safeSessionGet(KEYS.hiddenIds) || "[]");
      return new Set(Array.isArray(raw) ? raw.filter((value) => typeof value === "string") : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveHiddenIds() {
    try {
      safeSessionSet(KEYS.hiddenIds, JSON.stringify(Array.from(state.hiddenIds)));
    } catch (_) {}
  }

  function speakerForSource(source) {
    return source === "pickle" ? SPEAKERS.pickle : SPEAKERS.muse;
  }

  function isMeetingItem(item) {
    return Boolean(item.meeting_id) && Number(item.max_turns) >= 2 && Number(item.turn_index) >= 1;
  }

  function stripMeetingHeader(message, topic) {
    if (topic && String(topic).trim()) return String(topic).trim();
    let text = String(message || "").replace(/^\[자동 회의\s*\d+\/\d+\]\s*주제:\s*/, "");
    const cut = text.indexOf("\n\n");
    if (cut >= 0) text = text.slice(0, cut);
    return text.trim();
  }

  function appendBubble(container, opts) {
    const row = makeEl("div", ("msg-row " + opts.side + " " + (opts.speakerClass || "")).trim());
    const avatar = makeEl("span", ("avatar " + (opts.avatarClass || "")).trim(), opts.avatarText || "");
    const col = makeEl("div", "msg-col");
    col.appendChild(makeEl("div", "msg-name", opts.name || ""));
    col.appendChild(makeEl("div", ("bubble " + (opts.speakerClass || "")).trim(), opts.text || ""));

    const meta = makeEl("div", "bubble-meta");
    if (opts.meetingTag) meta.appendChild(makeEl("span", "meeting-tag", opts.meetingTag));
    if (opts.time) meta.appendChild(makeEl("span", "", formatTime(opts.time)));
    if (meta.childNodes.length) col.appendChild(meta);

    row.appendChild(avatar);
    row.appendChild(col);
    container.appendChild(row);
  }

  function appendTyping(container, speaker, meetingTag) {
    const row = makeEl("div", "msg-row ai " + speaker.cls);
    const avatar = makeEl("span", "avatar " + speaker.avatarClass, speaker.avatar);
    const col = makeEl("div", "msg-col");
    col.appendChild(makeEl("div", "msg-name", speaker.name));

    const bubble = makeEl("div", "bubble " + speaker.cls + " typing");
    bubble.appendChild(makeEl("span", "dots", "답변 작성 중"));
    col.appendChild(bubble);

    const meta = makeEl("div", "bubble-meta");
    if (meetingTag) meta.appendChild(makeEl("span", "meeting-tag", meetingTag));
    meta.appendChild(makeEl("span", "", "답변을 기다려요"));
    col.appendChild(meta);

    row.appendChild(avatar);
    row.appendChild(col);
    container.appendChild(row);
  }

  function updateChatStatus() {
    const statusEl = el("chat-status");
    if (!statusEl) return;
    const pending = state.feed.filter((item) => item.status === "pending");
    if (pending.length) {
      const names = Array.from(new Set(pending.map((item) => speakerForSource(item.source).name)));
      statusEl.textContent = "⏳ 다음 답변을 기다려요 · " + names.join(", ");
      statusEl.classList.add("waiting");
    } else {
      statusEl.textContent =
        "🔄 28초마다 새 메시지를 확인해요" +
        (state.feed.length ? " · 마지막 동기화 " + formatTime(new Date().toISOString()) : "");
      statusEl.classList.remove("waiting");
    }
  }

  function setChatConnectionError() {
    const statusEl = el("chat-status");
    if (!statusEl) return;
    if (statusEl.classList.contains("waiting")) {
      statusEl.textContent = "⏳ 다음 답변을 기다려요 · 연결 재시도 중";
    } else {
      statusEl.textContent = "연결 재시도 중… · 28초마다 확인";
    }
  }

  function renderChat(options) {
    const opts = options || {};
    const container = el("chat-messages");
    if (!container) return;

    const visible = state.feed.filter((item) => !state.hiddenIds.has(item.id));
    const signature =
      state.feed.map((item) => item.id + ":" + item.status + ":" + (item.acked ? 1 : 0)).join("|") +
      "|h:" +
      Array.from(state.hiddenIds).join(",");
    const changed = signature !== state.lastFeedSignature;

    container.innerHTML = "";

    if (!visible.length) {
      const text = state.feed.length
        ? "화면을 정리했어요. '되돌리기'로 다시 볼 수 있어요."
        : "아직 대화가 없어요. 아래에서 질문하거나 자동 회의를 시작해 보세요.";
      container.appendChild(makeEl("p", "empty-state", text));
    }

    visible.forEach((item) => {
      const meeting = isMeetingItem(item);
      const max = meeting ? Number(item.max_turns) : 0;
      const turn = meeting ? Number(item.turn_index) : 0;

      if (meeting) {
        if (turn === 1) {
          // 1턴 머리말은 떼고 주제 원문만 표시
          appendBubble(container, {
            side: "me",
            speakerClass: "me",
            name: "나",
            avatarText: "나",
            avatarClass: "avatar-me",
            text: stripMeetingHeader(item.message, item.topic),
            time: item.created_at,
            meetingTag: "회의 1/" + max,
          });
        } else {
          // 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지
          const recipient = speakerForSource(item.source);
          container.appendChild(
            makeEl(
              "div",
              "meeting-badge",
              "🤝 회의 " + turn + "/" + max + " · " + recipient.name + "에게 전달 중"
            )
          );
        }
      } else {
        appendBubble(container, {
          side: "me",
          speakerClass: "me",
          name: "나",
          avatarText: "나",
          avatarClass: "avatar-me",
          text: item.message,
          time: item.created_at,
        });
      }

      const speaker = speakerForSource(item.source);
      if (item.status === "done" && item.reply) {
        appendBubble(container, {
          side: "ai",
          speakerClass: speaker.cls,
          name: speaker.name,
          avatarText: speaker.avatar,
          avatarClass: speaker.avatarClass,
          text: item.reply,
          time: item.replied_at || item.created_at,
          meetingTag: meeting ? "회의 " + turn + "/" + max : "",
        });
      } else if (item.status === "pending") {
        appendTyping(container, speaker, meeting ? "회의 " + turn + "/" + max : "");
      }
    });

    updateChatStatus();

    if (changed || opts.forceScroll) {
      state.lastFeedSignature = signature;
      container.scrollTop = container.scrollHeight;
    }
  }

  async function syncFeed(options) {
    const opts = options || {};
    if (!state.token) return;
    if (state.feedBusy) {
      if (opts.afterSend) state.feedPendingRefresh = true;
      return;
    }
    state.feedBusy = true;
    try {
      const data = await api("/api/agent-chat/feed");
      state.feed = Array.isArray(data.items) ? data.items : [];
      renderChat(opts);
      if (opts.afterSend) {
        const container = el("chat-messages");
        if (container) container.scrollTop = container.scrollHeight;
      }
    } catch (err) {
      if (err instanceof AuthError) {
        logout("세션이 만료됐어요. 다시 로그인해 주세요.");
        return;
      }
      setChatConnectionError();
    } finally {
      state.feedBusy = false;
      if (state.feedPendingRefresh) {
        state.feedPendingRefresh = false;
        syncFeed({ forceScroll: true });
      }
    }
  }

  function setChatMode(mode) {
    state.chatMode = mode === "meeting" ? "meeting" : "single";
    safeSessionSet(KEYS.chatMode, state.chatMode);
    renderModeUI();
  }

  function setChatTurns(turns) {
    const value = Number(turns);
    state.chatTurns = TURN_OPTIONS.includes(value) ? value : 4;
    safeSessionSet(KEYS.chatTurns, String(state.chatTurns));
    renderModeUI();
  }

  function meetingSequence(turns) {
    const parts = [];
    for (let index = 1; index <= turns; index += 1) {
      parts.push(index % 2 === 1 ? "뮤즈" : "피클");
    }
    return parts.join(" → ");
  }

  function renderModeUI() {
    const meeting = state.chatMode === "meeting";

    el("mode-single").classList.toggle("active", !meeting);
    el("mode-single").setAttribute("aria-pressed", meeting ? "false" : "true");
    el("mode-meeting").classList.toggle("active", meeting);
    el("mode-meeting").setAttribute("aria-pressed", meeting ? "true" : "false");
    el("turn-pills").classList.toggle("hidden", !meeting);

    document.querySelectorAll(".pill").forEach((pill) => {
      const active = Number(pill.dataset.turns) === state.chatTurns;
      pill.classList.toggle("active", active);
      pill.setAttribute("aria-pressed", active ? "true" : "false");
    });

    const input = el("chat-input");
    if (meeting) {
      setText(
        "composer-guide",
        "🤝 자동 회의 " +
          state.chatTurns +
          "턴: " +
          meetingSequence(state.chatTurns) +
          " · 서버가 " +
          state.chatTurns +
          "턴에서 멈춰요."
      );
      input.placeholder = "회의 주제를 입력해 주세요… (" + state.chatTurns + "턴 자동 회의)";
    } else {
      setText(
        "composer-guide",
        "💬 1회 질문은 메타 뮤즈에게 전달돼요. 피클 AI에게 직접 지시하려면 '비서실 지시' 탭을 쓰세요."
      );
      input.placeholder = "질문을 입력해 주세요… (메타 뮤즈가 답해요)";
    }
  }

  function autoResize(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + "px";
  }

  async function sendChat() {
    const input = el("chat-input");
    const button = el("chat-send");
    const message = input.value.trim();
    setText("chat-error", "");
    if (!message) {
      input.focus();
      return;
    }
    const body = {
      message,
      channel: "agent-room",
      meeting_turns: state.chatMode === "meeting" ? state.chatTurns : 1,
    };
    if (state.chatMode !== "meeting") body.target = "muse";

    button.disabled = true;
    try {
      await api("/api/muse-chat/send", { method: "POST", body });
      input.value = "";
      autoResize(input);
      await syncFeed({ afterSend: true });
    } catch (err) {
      handleAuthError(err, "chat-error");
    } finally {
      button.disabled = false;
    }
  }

  function cleanScreen() {
    if (!state.feed.length) {
      showToast("정리할 메시지가 없어요.");
      return;
    }
    state.hiddenIds = new Set(state.feed.map((item) => item.id));
    saveHiddenIds();
    renderChat();
    showToast("화면에서만 정리했어요. 서버 기록은 그대로예요.");
  }

  function undoScreen() {
    if (!state.hiddenIds.size) {
      showToast("되돌릴 정리가 없어요.");
      return;
    }
    state.hiddenIds.clear();
    saveHiddenIds();
    renderChat();
    showToast("정리하기 전 화면으로 되돌렸어요.");
  }

  // ------------------------------------------------------------------
  // 이벤트·초기화
  // ------------------------------------------------------------------

  function bindEvents() {
    el("tab-instructions").addEventListener("click", () => setTab("instructions"));
    el("tab-chatroom").addEventListener("click", () => setTab("chatroom"));

    document.querySelectorAll(".target-button").forEach((button) => {
      button.addEventListener("click", () => setTarget(button.dataset.target));
    });
    el("instruction-send").addEventListener("click", sendInstruction);
    el("instruction-input").addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        sendInstruction();
      }
    });

    el("mode-single").addEventListener("click", () => setChatMode("single"));
    el("mode-meeting").addEventListener("click", () => setChatMode("meeting"));
    document.querySelectorAll(".pill").forEach((pill) => {
      pill.addEventListener("click", () => setChatTurns(pill.dataset.turns));
    });

    el("chat-send").addEventListener("click", sendChat);
    el("chat-input").addEventListener("input", (event) => autoResize(event.target));
    el("chat-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendChat();
      }
    });

    el("clean-button").addEventListener("click", cleanScreen);
    el("undo-button").addEventListener("click", undoScreen);
    el("logout-button").addEventListener("click", () => logout(""));

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.token) {
        pollInstructionReplies();
        syncFeed();
      }
    });
  }

  function init() {
    bindEvents();
    if (state.token) {
      enterApp();
    } else {
      showLogin("");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
