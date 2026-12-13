/* AI 비서실 대시보드
   - 세션 토큰은 sessionStorage에만 둔다.
   - 401을 받으면 즉시 로그아웃 화면으로 돌아간다.
   - 비밀값은 이 파일과 config.js 어디에도 두지 않는다. */
(() => {
  "use strict";

  const config = window.AI_OFFICE_CONFIG || {};
  const RELAY = String(config.RELAY_BASE_URL || "").replace(/\/+$/, "");
  const SESSION_KEY = "aiOffice.session";
  const TURNS_KEY = "aiOffice.meetingTurns";
  const OFFICE_POLL_MS = 25000;
  const ROOM_POLL_MS = 28000;
  const NAMES = { me: "나", pickle: "피클AI", muse: "메타 뮤즈" };
  const AVATARS = { me: "나", pickle: "피", muse: "뮤" };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));

  const state = {
    session: null,
    demo: false,
    tab: "office",
    target: "pickle",
    mode: "single",
    turns: 4,
    feed: [],
    officeItems: [],
    pendingCards: [],
    seenReplies: new Set(),
    cleared: new Map(),
    timers: {},
    officeBusy: false,
    roomBusy: false
  };

  // ------------------------------------------------------------------ 유틸
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function responderKey(source) {
    return source === "pickle" ? "pickle" : "muse";
  }

  function stripHeader(text) {
    return String(text || "")
      .replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*/, "")
      .trim();
  }

  function formatTime(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function avatar(key) {
    return el("div", `avatar ${key}`, AVATARS[key] || "·");
  }

  function setLoginMessage(text) {
    $("#login-message").textContent = text || "";
  }

  function setOfficeStatus(text) {
    $("#office-status").textContent = text || "";
  }

  function loadSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved || !saved.token) return null;
      if (saved.expires_at && Date.parse(saved.expires_at) <= Date.now()) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return saved;
    } catch (error) {
      return null;
    }
  }

  // ------------------------------------------------------------------ API
  async function api(path, options = {}) {
    const { method = "GET", body } = options;
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (state.session && state.session.token) {
      headers.Authorization = `Bearer ${state.session.token}`;
    }
    let response;
    try {
      response = await fetch(`${RELAY}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (error) {
      const networkError = new Error("릴레이 서버에 연결하지 못했어요. 주소와 네트워크를 확인해 주세요.");
      networkError.network = true;
      throw networkError;
    }
    if (response.status === 401) {
      signOut("세션이 만료됐어요. 다시 로그인해 주세요.");
      const unauthorized = new Error("unauthorized");
      unauthorized.unauthorized = true;
      throw unauthorized;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = typeof data.detail === "string" ? data.detail : "";
      throw new Error(detail || `요청을 처리하지 못했어요 (${response.status})`);
    }
    return data;
  }

  // ------------------------------------------------------------------ 로그인
  function loadGoogleScript() {
    return new Promise((resolve, reject) => {
      if (window.google && window.google.accounts && window.google.accounts.id) {
        resolve();
        return;
      }
      const existing = document.querySelector("script[data-google-gsi]");
      if (existing) {
        existing.addEventListener("load", () => resolve());
        existing.addEventListener("error", () => reject(new Error("google script")));
        return;
      }
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.dataset.googleGsi = "1";
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("google script"));
      document.head.appendChild(script);
    });
  }

  async function initLogin() {
    const saved = loadSession();
    if (saved) {
      state.session = saved;
      enterApp();
      return;
    }
    if (config.DEV_PREVIEW) $("#demo-btn").hidden = false;

    if (!RELAY) {
      setLoginMessage("config.js의 RELAY_BASE_URL을 먼저 채워 주세요.");
    }
    if (!config.GOOGLE_CLIENT_ID) {
      setLoginMessage(
        config.DEV_PREVIEW
          ? "config.js의 GOOGLE_CLIENT_ID가 비어 있어요. 미리보기로 화면을 확인할 수 있어요."
          : "config.js의 GOOGLE_CLIENT_ID가 비어 있어요. 설정을 채운 뒤 다시 열어 주세요."
      );
      return;
    }
    try {
      await loadGoogleScript();
      window.google.accounts.id.initialize({
        client_id: config.GOOGLE_CLIENT_ID,
        callback: onGoogleCredential,
        ux_mode: "popup",
        auto_select: false
      });
      window.google.accounts.id.renderButton($("#google-signin"), {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "signin_with",
        locale: "ko"
      });
    } catch (error) {
      setLoginMessage("Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인해 주세요.");
    }
  }

  async function onGoogleCredential(response) {
    setLoginMessage("");
    try {
      const result = await fetch(`${RELAY}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: response.credential })
      });
      const data = await result.json().catch(() => ({}));
      if (!result.ok) {
        throw new Error(data.detail || `로그인하지 못했어요 (${result.status})`);
      }
      const session = { token: data.token, email: data.email, expires_at: data.expires_at };
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      state.session = session;
      enterApp();
    } catch (error) {
      setLoginMessage(error.message || "로그인하지 못했어요.");
    }
  }

  function signOut(message) {
    state.session = null;
    state.demo = false;
    state.feed = [];
    state.officeItems = [];
    state.pendingCards = [];
    state.seenReplies.clear();
    state.cleared.clear();
    stopTimers();
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (error) {
      /* ignore */
    }
    if (window.google && window.google.accounts && window.google.accounts.id) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch (error) {
        /* ignore */
      }
    }
    $("#app").hidden = true;
    $("#login-screen").hidden = false;
    setLoginMessage(message || "");
    updateUndo();
  }

  function enterApp() {
    $("#login-screen").hidden = true;
    $("#app").hidden = false;
    $("#user-email").textContent = state.session ? state.session.email : "";
    setMode(state.mode);
    setTurns(state.turns);
    renderRoom();
    renderOffice();
    startTimers();
  }

  // ------------------------------------------------------------------ 탭
  function setTab(tab) {
    state.tab = tab;
    $$(".tab").forEach((button) => {
      const active = button.dataset.tab === tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("#tab-office").hidden = tab !== "office";
    $("#tab-room").hidden = tab !== "room";
    startTimers();
  }

  // ------------------------------------------------------------------ 폴링
  function stopTimers() {
    Object.values(state.timers).forEach((timer) => clearInterval(timer));
    state.timers = {};
  }

  function startTimers() {
    stopTimers();
    if (state.demo || !state.session) return;
    if (state.tab === "office") {
      pollOffice();
      state.timers.office = setInterval(pollOffice, OFFICE_POLL_MS);
    } else {
      pollRoom();
      state.timers.room = setInterval(pollRoom, ROOM_POLL_MS);
    }
  }

  // ------------------------------------------------------------------ 비서실 지시
  function addPendingCard(message, target) {
    const key = target === "muse" ? "muse" : "pickle";
    const card = el("div", "reply-card pending");
    card.appendChild(avatar(key));
    const body = el("div", "body");
    const meta = el("div", "meta");
    meta.appendChild(el("strong", null, NAMES[key]));
    meta.appendChild(el("span", null, "답변 대기"));
    body.appendChild(meta);
    body.appendChild(el("div", "text", message));
    body.appendChild(el("div", "time", "방금 보냄"));
    card.appendChild(body);
    state.pendingCards.push(card);
    $("#office-replies").prepend(card);
    refreshOfficeStatus();
  }

  function replyCard(item) {
    const key = responderKey(item.source);
    const card = el("div", "reply-card");
    card.appendChild(avatar(key));
    const body = el("div", "body");
    const meta = el("div", "meta");
    meta.appendChild(el("strong", null, NAMES[key]));
    if (item.meeting_id) {
      meta.appendChild(el("span", "turn-badge", `${item.turn_index}/${item.max_turns}`));
    }
    body.appendChild(meta);
    body.appendChild(el("div", "text", item.reply || ""));
    body.appendChild(el("div", "time", formatTime(item.replied_at || item.created_at)));
    card.appendChild(body);
    return card;
  }

  function renderOffice() {
    const list = $("#office-replies");
    list.innerHTML = "";
    if (!state.officeItems.length && !state.pendingCards.length) {
      list.appendChild(
        el("div", "empty", "위에서 지시를 보내면\n답변이 도착하는 대로 여기에 쌓여요.")
      );
    }
    state.pendingCards.forEach((card) => list.appendChild(card));
    state.officeItems.forEach((item) => list.appendChild(replyCard(item)));
    refreshOfficeStatus();
  }

  function refreshOfficeStatus() {
    const pending = state.pendingCards.length;
    const count = state.officeItems.length;
    if (pending > 0) {
      setOfficeStatus("다음 답변을 기다려요");
    } else if (count > 0) {
      setOfficeStatus(`받은 답변 ${count}개`);
    } else {
      setOfficeStatus("받은 답변이 없어요.");
    }
  }

  async function pollOffice() {
    if (state.demo || state.officeBusy || document.hidden) return;
    state.officeBusy = true;
    try {
      const data = await api("/api/muse-chat/replies?include_acked=false&limit=20");
      const fresh = (data.items || []).filter((item) => !state.seenReplies.has(item.id));
      if (fresh.length) {
        fresh.forEach((item) => {
          state.seenReplies.add(item.id);
          state.officeItems.unshift(item);
          const placeholder = state.pendingCards.shift();
          if (placeholder && placeholder.parentNode) placeholder.parentNode.removeChild(placeholder);
        });
        renderOffice();
        ackReplies(fresh.map((item) => item.id));
      }
    } catch (error) {
      if (!error.unauthorized) setOfficeStatus(error.message || "답변을 확인하지 못했어요.");
    } finally {
      state.officeBusy = false;
    }
  }

  async function ackReplies(ids) {
    if (!ids.length) return;
    try {
      await api("/api/muse-chat/ack", { method: "POST", body: { ids } });
    } catch (error) {
      /* ack 실패는 다음 폴링에서 다시 시도된다 */
    }
  }

  async function sendOffice() {
    if (state.demo) {
      setOfficeStatus("미리보기 모드에서는 보낼 수 없어요.");
      return;
    }
    const input = $("#office-input");
    const message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }
    const button = $("#office-send");
    button.disabled = true;
    button.textContent = "보내는 중…";
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: { message, target: state.target, meeting_turns: 1 }
      });
      input.value = "";
      addPendingCard(message, state.target);
      window.setTimeout(pollOffice, 2000);
    } catch (error) {
      if (!error.unauthorized) setOfficeStatus(error.message || "보내지 못했어요.");
    } finally {
      button.disabled = false;
      button.textContent = "보내기";
    }
  }

  // ------------------------------------------------------------------ 에이전트 채팅방
  function messageRow(options) {
    const row = el("div", `msg ${options.kind}`);
    row.appendChild(avatar(options.kind));
    const stack = el("div", "stack");
    const meta = el("div", "meta");
    meta.appendChild(el("span", "who", options.name));
    if (options.turns) {
      meta.appendChild(el("span", "turn-badge", `${options.turns.n}/${options.turns.max}`));
    }
    stack.appendChild(meta);
    stack.appendChild(el("div", "bubble", options.text));
    if (options.time) stack.appendChild(el("div", "time", options.time));
    row.appendChild(stack);
    return row;
  }

  function typingRow(kind) {
    const row = el("div", `msg ${kind} typing`);
    row.appendChild(avatar(kind));
    const stack = el("div", "stack");
    const meta = el("div", "meta");
    meta.appendChild(el("span", "who", NAMES[kind]));
    stack.appendChild(meta);
    const bubble = el("div", "bubble");
    bubble.appendChild(el("span", "dot"));
    bubble.appendChild(el("span", "dot"));
    bubble.appendChild(el("span", "dot"));
    stack.appendChild(bubble);
    row.appendChild(stack);
    return row;
  }

  function relayBadge(item) {
    const key = responderKey(item.source);
    const badge = el(
      "div",
      "relay-badge",
      `🤝 회의 ${item.turn_index}/${item.max_turns} · ${NAMES[key]}에게 전달 중`
    );
    badge.title = stripHeader(item.message);
    return badge;
  }

  function isHidden(item) {
    if (!state.cleared.has(item.id)) return false;
    return (item.replied_at || "") === state.cleared.get(item.id);
  }

  function renderRoom() {
    const feedNode = $("#room-feed");
    const nearBottom =
      feedNode.scrollHeight - feedNode.scrollTop - feedNode.clientHeight < 120 ||
      feedNode.scrollHeight === 0;
    feedNode.innerHTML = "";

    const visible = state.feed.filter((item) => !isHidden(item));
    if (!visible.length) {
      feedNode.appendChild(
        el("div", "empty", "아직 대화가 없어요.\n아래에서 첫 질문을 보내 보세요.")
      );
    }

    visible.forEach((item) => {
      const meeting = Boolean(item.meeting_id);
      const turn = Number(item.turn_index) || 1;
      if (turn === 1) {
        feedNode.appendChild(
          messageRow({
            kind: "me",
            name: NAMES.me,
            text: stripHeader(item.message),
            time: formatTime(item.created_at),
            turns: meeting ? { n: 1, max: item.max_turns } : null
          })
        );
      } else {
        feedNode.appendChild(relayBadge(item));
      }

      const key = responderKey(item.source);
      if (item.status === "done" && item.reply) {
        feedNode.appendChild(
          messageRow({
            kind: key,
            name: NAMES[key],
            text: item.reply,
            time: formatTime(item.replied_at),
            turns: meeting ? { n: turn, max: item.max_turns } : null
          })
        );
      } else if (item.status === "pending") {
        feedNode.appendChild(typingRow(key));
      }
    });

    updateRoomStatus();
    if (nearBottom) feedNode.scrollTop = feedNode.scrollHeight;
  }

  function updateRoomStatus() {
    const node = $("#room-status");
    node.textContent = "";
    const pending = state.feed.find((item) => item.status === "pending");
    if (pending) {
      node.appendChild(document.createTextNode("다음 답변을 기다려요"));
      node.appendChild(el("span", "dots"));
      return;
    }
    const last = state.feed[state.feed.length - 1];
    if (last && last.meeting_id) {
      const ended = last.status === "done" && Number(last.turns_left) === 0;
      node.textContent = ended
        ? `회의 ${last.turn_index}/${last.max_turns} · 마지막 턴까지 완료`
        : `회의 ${last.turn_index}/${last.max_turns}`;
    }
  }

  function updateUndo() {
    $("#undo-btn").disabled = state.cleared.size === 0;
  }

  function clearRoom() {
    if (!state.feed.length) return;
    state.feed.forEach((item) => state.cleared.set(item.id, item.replied_at || ""));
    renderRoom();
    updateUndo();
  }

  function undoClear() {
    state.cleared.clear();
    renderRoom();
    updateUndo();
  }

  async function pollRoom() {
    if (state.demo || state.roomBusy || document.hidden) return;
    state.roomBusy = true;
    try {
      const data = await api("/api/agent-chat/feed?limit=100");
      state.feed = data.items || [];
      renderRoom();
      updateUndo();
    } catch (error) {
      if (!error.unauthorized) {
        $("#room-status").textContent = error.message || "동기화하지 못했어요.";
      }
    } finally {
      state.roomBusy = false;
    }
  }

  async function sendRoom() {
    if (state.demo) {
      $("#room-status").textContent = "미리보기 모드에서는 보낼 수 없어요.";
      return;
    }
    const input = $("#room-input");
    const message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }
    const meeting = state.mode === "meeting";
    const button = $("#room-send");
    button.disabled = true;
    button.textContent = "보내는 중…";
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: {
          message,
          target: "pickle",
          meeting_turns: meeting ? state.turns : 1
        }
      });
      input.value = "";
      await pollRoom();
      $("#room-feed").scrollTop = $("#room-feed").scrollHeight;
    } catch (error) {
      if (!error.unauthorized) {
        $("#room-status").textContent = error.message || "보내지 못했어요.";
      }
    } finally {
      button.disabled = false;
      button.textContent = "보내기";
    }
  }

  // ------------------------------------------------------------------ 입력 UI
  function setMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    $("#mode-single").classList.toggle("is-active", state.mode === "single");
    $("#mode-meeting").classList.toggle("is-active", state.mode === "meeting");
    $("#turn-pills").hidden = state.mode !== "meeting";
    updateHint();
  }

  function setTurns(turns) {
    state.turns = [4, 6, 8].includes(Number(turns)) ? Number(turns) : 4;
    try {
      sessionStorage.setItem(TURNS_KEY, String(state.turns));
    } catch (error) {
      /* ignore */
    }
    $$(".pill").forEach((pill) => {
      pill.classList.toggle("is-active", Number(pill.dataset.turns) === state.turns);
    });
    updateHint();
  }

  function updateHint() {
    const hint = $("#mode-hint");
    const input = $("#room-input");
    if (state.mode === "meeting") {
      hint.textContent = `피클AI와 메타 뮤즈가 ${state.turns}턴 동안 번갈아 답해요. 첫 발언은 메타 뮤즈가 맡고, 마지막 턴이 끝나면 회의가 닫혀요.`;
      input.placeholder = `회의 주제를 적어 주세요. (${state.turns}턴 자동 회의)`;
    } else {
      hint.textContent = "피클AI에게 한 번만 물어봐요. 답변은 5분 점검 주기에 맞춰 도착해요.";
      input.placeholder = "한 번만 물어볼 내용을 적어 주세요.";
    }
  }

  function restorePrefs() {
    try {
      const savedTurns = Number(sessionStorage.getItem(TURNS_KEY));
      if ([4, 6, 8].includes(savedTurns)) state.turns = savedTurns;
    } catch (error) {
      /* ignore */
    }
    setMode("single");
    setTurns(state.turns);
  }

  // ------------------------------------------------------------------ 이벤트
  function bindEvents() {
    $$(".tab").forEach((button) => {
      button.addEventListener("click", () => setTab(button.dataset.tab));
    });

    $$("#office-target .seg").forEach((button) => {
      button.addEventListener("click", () => {
        state.target = button.dataset.target;
        $$("#office-target .seg").forEach((seg) => {
          seg.classList.toggle("is-active", seg === button);
        });
        $("#office-input").placeholder =
          state.target === "muse"
            ? "메타 뮤즈에게 한 번만 물어볼 내용을 적어 주세요."
            : "피클AI에게 한 번만 물어볼 내용을 적어 주세요.";
      });
    });

    $("#office-send").addEventListener("click", sendOffice);
    $("#room-send").addEventListener("click", sendRoom);

    $("#mode-single").addEventListener("click", () => setMode("single"));
    $("#mode-meeting").addEventListener("click", () => setMode("meeting"));
    $$(".pill").forEach((pill) => {
      pill.addEventListener("click", () => setTurns(Number(pill.dataset.turns)));
    });

    $("#clear-btn").addEventListener("click", clearRoom);
    $("#undo-btn").addEventListener("click", undoClear);
    $("#logout-btn").addEventListener("click", () => signOut(""));
    $("#demo-btn").addEventListener("click", enterDemo);

    [$("#office-input"), $("#room-input")].forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          if (input.id === "office-input") sendOffice();
          else sendRoom();
        }
      });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopTimers();
      } else {
        startTimers();
      }
    });
  }

  // ------------------------------------------------------------------ 데모(미리보기)
  function demoTime(minutesAgo) {
    return new Date(Date.now() - minutesAgo * 60000).toISOString();
  }

  function demoFeed() {
    return [
      {
        id: "demo-1",
        source: "agent-room",
        status: "done",
        meeting_id: "demo-meeting",
        topic: "주말 영종도 나들이 계획",
        turn_index: 1,
        max_turns: 4,
        turns_left: 3,
        message: "[자동 회의 1/4] 주말 영종도 나들이 계획",
        reply:
          "영종도라면 오전엔 무의도 쪽 카페, 점심은 비(非)해산물 식당으로 잡는 흐름이 좋아 보여요. 후보 세 곳을 추려볼게요.",
        created_at: demoTime(52),
        replied_at: demoTime(48)
      },
      {
        id: "demo-2",
        source: "pickle",
        status: "done",
        meeting_id: "demo-meeting",
        topic: "주말 영종도 나들이 계획",
        turn_index: 2,
        max_turns: 4,
        turns_left: 2,
        message:
          "[자동 회의 2/4] 주말 영종도 나들이 계획\n\n[직전 답변 · 메타 뮤즈]\n> 영종도라면 오전엔 무의도 쪽 카페…",
        reply:
          "세 곳 모두 일요일 영업과 주차를 확인했어요. 11시 도착이면 여유롭고, 점심은 12시 전에 들어가면 대기가 없어요.",
        created_at: demoTime(40),
        replied_at: demoTime(35)
      },
      {
        id: "demo-3",
        source: "agent-room",
        status: "done",
        meeting_id: "demo-meeting",
        topic: "주말 영종도 나들이 계획",
        turn_index: 3,
        max_turns: 4,
        turns_left: 1,
        message:
          "[자동 회의 3/4] 주말 영종도 나들이 계획\n\n[직전 답변 · 피클AI]\n> 세 곳 모두 일요일 영업과 주차를 확인했어요…",
        reply:
          "동선을 시계방향으로 돌리면 이동이 20분 줄어요. 카페 → 점심 → 해변 산책 순서로 정리했어요.",
        created_at: demoTime(24),
        replied_at: demoTime(20)
      },
      {
        id: "demo-4",
        source: "pickle",
        status: "pending",
        meeting_id: "demo-meeting",
        topic: "주말 영종도 나들이 계획",
        turn_index: 4,
        max_turns: 4,
        turns_left: 0,
        message:
          "[자동 회의 4/4] 주말 영종도 나들이 계획\n\n[직전 답변 · 메타 뮤즈]\n> 동선을 시계방향으로 돌리면…",
        reply: null,
        created_at: demoTime(6),
        replied_at: null
      }
    ];
  }

  function enterDemo() {
    state.demo = true;
    state.session = { token: "demo", email: "미리보기 모드", expires_at: null };
    state.feed = demoFeed();
    state.officeItems = [];
    state.pendingCards = [];
    state.cleared.clear();
    state.seenReplies.clear();
    enterApp();
    setTab("room");
    $("#room-status").textContent = "미리보기 모드 · 실제 회의는 로그인 후에 열려요.";
  }

  // ------------------------------------------------------------------ 시작
  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    restorePrefs();
    updateUndo();
    initLogin();
  });
})();
