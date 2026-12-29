"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Menu,
  Sparkles,
} from "lucide-react";
import CitationsSidebar, { Citation } from "@/components/CitationsSidebar";
import HistorySidebar, {
  ReportSummary,
  UserInfo,
} from "@/components/HistorySidebar";

type ReportStatus =
  | "pending"
  | "researching"
  | "writing"
  | "critiquing"
  | "done"
  | "failed";

interface ChatTurn {
  turn_id: string;
  query: string;
  status: ReportStatus;
  report_content?: string | null;
  citations: Citation[];
  error?: string | null;
}

interface StreamEvent {
  report_id: string;
  chat_id?: string;
  node?: string;
  status?: ReportStatus;
  report_content?: string | null;
  citations?: Citation[];
  error?: string;
}

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

const GUEST_ID_KEY = "rp_guest_id";
const ACTIVE_CHAT_KEY = "rp_active_chat_id";

const STATUS_LABELS: Record<ReportStatus, string> = {
  pending: "Thinking and planning sub-queries...",
  researching: "Searching web and ArXiv papers...",
  writing: "Analyzing sources and writing report...",
  critiquing: "Critiquing draft and verifying citations...",
  done: "Research complete",
  failed: "Research failed",
};

const PIPELINE_STEPS: { key: ReportStatus; label: string }[] = [
  { key: "pending", label: "Planning" },
  { key: "researching", label: "Researching" },
  { key: "writing", label: "Writing" },
  { key: "critiquing", label: "Critiquing" },
];

const EXAMPLE_PROMPTS = [
  "Latest breakthroughs in fault-tolerant quantum computing",
  "How multi-agent LangGraph architectures compare to single-agent loops",
  "Current state of solid-state EV batteries in 2026",
];

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getOrCreateGuestId(): string {
  const existing = localStorage.getItem(GUEST_ID_KEY);
  if (existing) return existing;
  const generated = generateId();
  localStorage.setItem(GUEST_ID_KEY, generated);
  return generated;
}

function downloadMarkdownFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function Home() {
  const [guestId, setGuestId] = useState<string>("");
  const [user, setUser] = useState<UserInfo | null>(null);
  const [history, setHistory] = useState<ReportSummary[]>([]);

  const [queryInput, setQueryInput] = useState("");
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isCitationsOpen, setIsCitationsOpen] = useState(false);
  const [sidebarCitations, setSidebarCitations] = useState<Citation[]>([]);
  const [sidebarQuery, setSidebarQuery] = useState<string>("");
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const isRunning =
    isSubmitting ||
    turns.some((t) => t.status !== "done" && t.status !== "failed");

  const apiFetch = useCallback(
    (path: string, init: RequestInit = {}, gid?: string) => {
      const resolvedGuestId = gid ?? guestId;
      const headers = new Headers(init.headers);
      if (resolvedGuestId) {
        headers.set("X-Guest-Id", resolvedGuestId);
      }
      return fetch(`${API_URL}${path}`, {
        ...init,
        headers,
        credentials: "include",
      });
    },
    [guestId]
  );

  const refreshHistory = useCallback(
    async (gid?: string) => {
      try {
        const res = await apiFetch("/research", {}, gid);
        if (res.ok) {
          const items: ReportSummary[] = await res.json();
          setHistory(items);
          return items;
        }
      } catch {
        // Ignore transient network errors
      }
      return [];
    },
    [apiFetch]
  );

  const subscribeToTurnStream = useCallback(
    (turnId: string, gid: string) => {
      eventSourceRef.current?.close();

      const streamUrl = `${API_URL}/research/${turnId}/stream?guest_id=${encodeURIComponent(
        gid
      )}`;
      const es = new EventSource(streamUrl, { withCredentials: true });
      eventSourceRef.current = es;

      es.onmessage = (msg) => {
        try {
          const event: StreamEvent = JSON.parse(msg.data);

          setTurns((prev) =>
            prev.map((t) => {
              if (t.turn_id !== turnId) return t;
              return {
                ...t,
                status: event.status ?? t.status,
                report_content:
                  event.report_content !== undefined
                    ? event.report_content
                    : t.report_content,
                citations:
                  event.citations && event.citations.length > 0
                    ? event.citations
                    : t.citations,
                error: event.error ?? t.error,
              };
            })
          );

          if (event.status === "done" || event.status === "failed") {
            es.close();
            eventSourceRef.current = null;
            refreshHistory(gid);
          }
        } catch {
          // Ignore malformed event chunks
        }
      };

      es.onerror = () => {
        es.close();
        eventSourceRef.current = null;
        setTurns((prev) =>
          prev.map((t) =>
            t.turn_id === turnId &&
            t.status !== "done" &&
            t.status !== "failed"
              ? {
                  ...t,
                  status: "failed",
                  error: "Lost connection to the research stream.",
                }
              : t
          )
        );
      };
    },
    [refreshHistory]
  );

  const loadChat = useCallback(
    async (chatId: string, gid?: string) => {
      const resolvedGuest = gid ?? guestId;
      eventSourceRef.current?.close();
      setActiveChatId(chatId);
      setIsCitationsOpen(false);
      localStorage.setItem(ACTIVE_CHAT_KEY, chatId);

      const url = new URL(window.location.href);
      url.searchParams.set("chat", chatId);
      window.history.replaceState({}, "", url.toString());

      try {
        const res = await apiFetch(`/research/${chatId}`, {}, resolvedGuest);
        if (!res.ok) {
          localStorage.removeItem(ACTIVE_CHAT_KEY);
          return;
        }
        const data = await res.json();
        const loadedTurns: ChatTurn[] = data.turns ?? [];
        setTurns(loadedTurns);

        const activeTurn = loadedTurns.find(
          (t) => t.status !== "done" && t.status !== "failed"
        );
        if (activeTurn) {
          subscribeToTurnStream(activeTurn.turn_id, resolvedGuest);
        }
      } catch {
        // Ignore load error
      }
    },
    [apiFetch, guestId, subscribeToTurnStream]
  );

  // Initialize guest ID, auth session, history, and restore active chat on refresh
  useEffect(() => {
    let cancelled = false;

    async function init() {
      const gid = getOrCreateGuestId();
      if (cancelled) return;
      setGuestId(gid);

      try {
        const meRes = await apiFetch("/auth/me", {}, gid);
        if (meRes.ok) {
          const meData: UserInfo | null = await meRes.json();
          if (!cancelled) setUser(meData);
        }
      } catch {
        // Ignore if backend is offline
      }

      const items = await refreshHistory(gid);
      if (cancelled) return;

      const params = new URLSearchParams(window.location.search);
      const savedId =
        params.get("chat") || localStorage.getItem(ACTIVE_CHAT_KEY);

      if (savedId) {
        const match = items.find((i) => i.report_id === savedId);
        if (match) {
          await loadChat(savedId, gid);
        } else {
          localStorage.removeItem(ACTIVE_CHAT_KEY);
        }
      }
    }

    init();

    return () => {
      cancelled = true;
      eventSourceRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns]);

  function handleReset() {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    setActiveChatId(null);
    setTurns([]);
    setIsSubmitting(false);
    setIsCitationsOpen(false);
    localStorage.removeItem(ACTIVE_CHAT_KEY);

    const url = new URL(window.location.href);
    url.searchParams.delete("chat");
    window.history.replaceState({}, "", url.toString());
  }

  async function startResearch(promptText?: string) {
    const trimmed = (promptText ?? queryInput).trim();
    if (trimmed.length < 3 || isRunning) return;

    const gid = guestId || getOrCreateGuestId();
    const tempTurnId = `temp-${generateId()}`;
    const existingChatId = activeChatId;

    eventSourceRef.current?.close();
    setQueryInput("");
    setIsCitationsOpen(false);
    setIsSubmitting(true);

    setTurns((prev) => [
      ...prev,
      {
        turn_id: tempTurnId,
        query: trimmed,
        status: "pending",
        report_content: null,
        citations: [],
        error: null,
      },
    ]);

    try {
      const res = await apiFetch(
        "/research",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: trimmed,
            max_sources: 5,
            chat_id: existingChatId,
          }),
        },
        gid
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || `Request failed (${res.status})`);
      }

      const data = await res.json();
      const turnId: string = data.report_id;
      const chatId: string = data.chat_id;

      setActiveChatId(chatId);
      setIsSubmitting(false);
      localStorage.setItem(ACTIVE_CHAT_KEY, chatId);

      setTurns((prev) =>
        prev.map((t) =>
          t.turn_id === tempTurnId ? { ...t, turn_id: turnId } : t
        )
      );

      const url = new URL(window.location.href);
      url.searchParams.set("chat", chatId);
      window.history.replaceState({}, "", url.toString());

      refreshHistory(gid);
      subscribeToTurnStream(turnId, gid);
    } catch (err) {
      setIsSubmitting(false);
      const message =
        err instanceof Error ? err.message : "Failed to start research";
      setTurns((prev) =>
        prev.map((t) =>
          t.turn_id === tempTurnId
            ? { ...t, status: "failed", error: message }
            : t
        )
      );
    }
  }

  async function handleDeleteChat(chatId: string) {
    const res = await apiFetch(`/research/${chatId}`, { method: "DELETE" });
    if (res.ok) {
      setHistory((prev) => prev.filter((r) => r.report_id !== chatId));
      if (activeChatId === chatId) {
        handleReset();
      }
    }
  }

  function handleGoogleLogin() {
    window.location.href = `${API_URL}/auth/google/login`;
  }

  async function handleLogout() {
    await apiFetch("/auth/logout", { method: "POST" });
    setUser(null);
    handleReset();
    refreshHistory(guestId);
  }

  function handleOpenCitations(turn: ChatTurn) {
    setSidebarCitations(turn.citations);
    setSidebarQuery(turn.query);
    setIsCitationsOpen(true);
  }

  function handleDownloadCitations() {
    if (sidebarCitations.length === 0) return;
    const md = [
      `# Citations${sidebarQuery ? `: ${sidebarQuery}` : ""}`,
      "",
      ...sidebarCitations.map(
        (c, i) =>
          `## [${i + 1}] ${c.note || c.source_url}\n- **Source:** ${c.source_url}\n- **Quote:** "${c.quote}"\n`
      ),
    ].join("\n");
    downloadMarkdownFile("citations.md", md);
  }

  async function handleCopyReport(turnId: string, content: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(content);
      } else {
        const el = document.createElement("textarea");
        el.value = content;
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopiedTurnId(turnId);
      setTimeout(() => {
        setCopiedTurnId((prev) => (prev === turnId ? null : prev));
      }, 2000);
    } catch {
      // Ignore clipboard errors
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      startResearch();
    }
  }

  return (
    <div className="flex h-dvh overflow-hidden overscroll-none bg-[#212121] text-[#ececec]">
      {/* Left History Sidebar */}
      <HistorySidebar
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        reports={history}
        activeReportId={activeChatId}
        onSelectReport={(id) => loadChat(id)}
        onDeleteReport={handleDeleteChat}
        onNewResearch={handleReset}
        user={user}
        onGoogleLogin={handleGoogleLogin}
        onLogout={handleLogout}
      />

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="relative z-20 flex shrink-0 items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              aria-label="Open history sidebar"
              className="-ml-1.5 cursor-pointer touch-manipulation rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white active:bg-white/15 md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="text-base font-semibold tracking-tight text-white">
              ResearchPilot
            </span>
          </div>

          <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300">
            {user ? user.name : "Guest Mode"}
          </span>
        </header>

        {/* Main Scrollable Content */}
        <main className="flex-1 overflow-y-auto px-3 py-5 sm:px-4 sm:py-8">
          <div className="mx-auto max-w-3xl">
            {turns.length === 0 ? (
              <div className="flex min-h-[55dvh] flex-col items-center justify-center px-1 text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-400">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h1 className="mb-2 text-xl font-semibold text-white sm:text-2xl">
                  What would you like to research?
                </h1>
                <p className="mb-6 max-w-md text-sm text-zinc-400 sm:mb-8">
                  Enter a topic below. You can ask follow-up questions in the
                  same chat or start a new one anytime.
                </p>

                <div className="grid w-full max-w-2xl gap-2.5 sm:grid-cols-3">
                  {EXAMPLE_PROMPTS.map((example) => (
                    <button
                      key={example}
                      onClick={() => startResearch(example)}
                      className="rounded-xl border border-white/10 bg-[#2a2a2a] p-3.5 text-left text-xs leading-relaxed text-zinc-300 transition hover:border-white/25 hover:bg-[#323232]"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-8 pb-6 sm:pb-8">
                {turns.map((turn) => {
                  const turnRunning =
                    turn.status !== "done" && turn.status !== "failed";
                  const stepIdx = PIPELINE_STEPS.findIndex(
                    (s) => s.key === turn.status
                  );

                  return (
                    <div key={turn.turn_id} className="space-y-4 sm:space-y-5">
                      {/* User Query Bubble */}
                      <div className="flex justify-end">
                        <div className="max-w-[90%] break-words rounded-2xl bg-[#2f2f2f] px-4 py-3 text-sm leading-relaxed text-white sm:max-w-[85%]">
                          {turn.query}
                        </div>
                      </div>

                      {/* Live Thinking / Analyzing Indicator */}
                      {turnRunning && (
                        <div className="rounded-2xl border border-white/10 bg-[#1a1a1a] p-4 sm:p-5">
                          <div className="mb-3 flex items-center gap-3 sm:mb-4">
                            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-blue-400" />
                            <span className="text-sm font-medium text-zinc-100">
                              {STATUS_LABELS[turn.status]}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {PIPELINE_STEPS.map((step, idx) => {
                              const isDone = stepIdx > idx;
                              const isActive = stepIdx === idx;
                              return (
                                <div
                                  key={step.key}
                                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                                    isActive
                                      ? "border-blue-500/40 bg-blue-500/15 text-blue-300"
                                      : isDone
                                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                      : "border-white/5 bg-white/[0.02] text-zinc-500"
                                  }`}
                                >
                                  {isDone ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  ) : isActive ? (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                  ) : (
                                    <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-600" />
                                  )}
                                  <span className="truncate">{step.label}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Error Banner */}
                      {turn.status === "failed" && (
                        <div className="flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
                          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
                          <div>
                            <p className="font-medium">Research failed</p>
                            <p className="mt-1 text-xs text-red-300/90">
                              {turn.error || "An unexpected error occurred."}
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Final Report + Bottom Actions */}
                      {turn.report_content && (
                        <div className="space-y-4">
                          <div className="relative rounded-2xl border border-white/10 bg-[#1a1a1a] p-4 py-12 sm:p-8 sm:py-12">
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyReport(
                                  turn.turn_id,
                                  turn.report_content!
                                )
                              }
                              title={
                                copiedTurnId === turn.turn_id
                                  ? "Copied"
                                  : "Copy report"
                              }
                              aria-label="Copy report"
                              className="absolute top-3 right-3 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#262626] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                            >
                              {copiedTurnId === turn.turn_id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>

                            <div className="markdown-body">
                              <ReactMarkdown
                                remarkPlugins={[remarkGfm]}
                                components={{
                                  a: ({ children, ...props }) => (
                                    <a
                                      {...props}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      {children}
                                    </a>
                                  ),
                                }}
                              >
                                {turn.report_content}
                              </ReactMarkdown>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                handleCopyReport(
                                  turn.turn_id,
                                  turn.report_content!
                                )
                              }
                              title={
                                copiedTurnId === turn.turn_id
                                  ? "Copied"
                                  : "Copy report"
                              }
                              aria-label="Copy report"
                              className="absolute right-3 bottom-3 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#262626] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                            >
                              {copiedTurnId === turn.turn_id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>

                          <div className="flex flex-col gap-2.5 rounded-2xl border border-white/10 bg-[#2a2a2a] p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3">
                            <button
                              type="button"
                              onClick={() => handleOpenCitations(turn)}
                              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#212121] px-4 py-2.5 text-sm font-medium text-zinc-100 transition hover:border-blue-400/50 hover:bg-[#1a1a1a] sm:w-auto sm:py-2"
                            >
                              <BookOpen className="h-4 w-4 text-blue-400" />
                              Show Citations
                              <span className="rounded-md bg-blue-500/15 px-1.5 py-0.5 text-xs text-blue-300">
                                {turn.citations.length}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                downloadMarkdownFile(
                                  "report.md",
                                  turn.report_content!
                                )
                              }
                              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 transition hover:bg-zinc-200 sm:w-auto sm:py-2"
                            >
                              <Download className="h-4 w-4" />
                              download report.md
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                <div ref={bottomRef} />
              </div>
            )}
          </div>
        </main>

        {/* Fixed Bottom Query Bar */}
        <footer className="bg-[#212121] px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4 sm:py-4">
          <div className="mx-auto max-w-3xl">
            <div className="flex items-end gap-2 rounded-2xl border border-white/10 bg-[#2f2f2f] px-3 py-2 shadow-lg focus-within:border-white/25 sm:px-4 sm:py-2.5">
              <textarea
                rows={1}
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  activeChatId
                    ? "Ask a follow-up research question..."
                    : "Ask ResearchPilot..."
                }
                disabled={isRunning}
                className="max-h-36 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base text-white placeholder-zinc-400 focus:outline-none disabled:opacity-50 sm:text-sm"
              />

              <button
                type="button"
                onClick={() => startResearch()}
                disabled={isRunning || queryInput.trim().length < 3}
                aria-label="Start research"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-zinc-900 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:bg-zinc-600 disabled:text-zinc-400"
              >
                {isRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ArrowUp className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        </footer>
      </div>

      {/* Right Slide-Over Citations Sidebar */}
      <CitationsSidebar
        isOpen={isCitationsOpen}
        citations={sidebarCitations}
        onClose={() => setIsCitationsOpen(false)}
        onDownload={handleDownloadCitations}
      />
    </div>
  );
}
