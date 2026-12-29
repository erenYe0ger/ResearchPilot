"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  CheckCircle2,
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

interface StreamEvent {
  report_id: string;
  node?: string;
  status?: ReportStatus;
  report_content?: string | null;
  citations?: Citation[];
  error?: string;
}

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

const GUEST_ID_KEY = "rp_guest_id";
const ACTIVE_REPORT_KEY = "rp_active_report_id";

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

function getOrCreateGuestId(): string {
  const existing = localStorage.getItem(GUEST_ID_KEY);
  if (existing) return existing;
  const generated = crypto.randomUUID();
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
  const [maxSources, setMaxSources] = useState(5);
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [status, setStatus] = useState<ReportStatus | null>(null);
  const [reportContent, setReportContent] = useState<string | null>(null);
  const [citations, setCitations] = useState<Citation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isCitationsOpen, setIsCitationsOpen] = useState(false);

  const eventSourceRef = useRef<EventSource | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const isRunning =
    isSubmitting ||
    (status !== null && status !== "done" && status !== "failed");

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

  const subscribeToStream = useCallback(
    (reportId: string, gid: string) => {
      eventSourceRef.current?.close();

      const streamUrl = `${API_URL}/research/${reportId}/stream?guest_id=${encodeURIComponent(
        gid
      )}`;
      const es = new EventSource(streamUrl, { withCredentials: true });
      eventSourceRef.current = es;

      es.onmessage = (msg) => {
        try {
          const event: StreamEvent = JSON.parse(msg.data);

          if (event.status) setStatus(event.status);
          if (event.report_content) setReportContent(event.report_content);
          if (event.citations && event.citations.length > 0) {
            setCitations(event.citations);
          }
          if (event.error) setError(event.error);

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
        setStatus((prev) => {
          if (prev && prev !== "done" && prev !== "failed") {
            setError("Lost connection to the research stream.");
            return "failed";
          }
          return prev;
        });
      };
    },
    [refreshHistory]
  );

  const loadReport = useCallback(
    async (reportId: string, knownQuery?: string, gid?: string) => {
      const resolvedGuest = gid ?? guestId;
      eventSourceRef.current?.close();
      setActiveReportId(reportId);
      if (knownQuery) setActiveQuery(knownQuery);
      setError(null);
      setIsCitationsOpen(false);
      localStorage.setItem(ACTIVE_REPORT_KEY, reportId);

      const url = new URL(window.location.href);
      url.searchParams.set("report", reportId);
      window.history.replaceState({}, "", url.toString());

      try {
        const res = await apiFetch(`/research/${reportId}`, {}, resolvedGuest);
        if (!res.ok) {
          localStorage.removeItem(ACTIVE_REPORT_KEY);
          return;
        }
        const data = await res.json();
        setStatus(data.status);
        setReportContent(data.report_content ?? null);
        setCitations(data.citations ?? []);

        if (data.status !== "done" && data.status !== "failed") {
          subscribeToStream(reportId, resolvedGuest);
        }
      } catch {
        setError("Could not load report.");
      }
    },
    [apiFetch, guestId, subscribeToStream]
  );

  // Initialize guest ID, auth session, history, and restore active report on refresh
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
        params.get("report") || localStorage.getItem(ACTIVE_REPORT_KEY);

      if (savedId) {
        const match = items.find((i) => i.report_id === savedId);
        if (match) {
          await loadReport(savedId, match.query, gid);
        } else {
          localStorage.removeItem(ACTIVE_REPORT_KEY);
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
  }, [status, reportContent, error]);

  function handleReset() {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    setActiveReportId(null);
    setActiveQuery(null);
    setStatus(null);
    setReportContent(null);
    setCitations([]);
    setError(null);
    setIsSubmitting(false);
    setIsCitationsOpen(false);
    localStorage.removeItem(ACTIVE_REPORT_KEY);

    const url = new URL(window.location.href);
    url.searchParams.delete("report");
    window.history.replaceState({}, "", url.toString());
  }

  async function startResearch(promptText?: string) {
    const trimmed = (promptText ?? queryInput).trim();
    if (trimmed.length < 3 || isRunning) return;

    const gid = guestId || getOrCreateGuestId();
    eventSourceRef.current?.close();
    setQueryInput("");
    setActiveQuery(trimmed);
    setStatus("pending");
    setReportContent(null);
    setCitations([]);
    setError(null);
    setIsCitationsOpen(false);
    setIsSubmitting(true);

    try {
      const res = await apiFetch(
        "/research",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: trimmed, max_sources: maxSources }),
        },
        gid
      );

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || `Request failed (${res.status})`);
      }

      const data = await res.json();
      const reportId: string = data.report_id;
      setActiveReportId(reportId);
      setIsSubmitting(false);
      localStorage.setItem(ACTIVE_REPORT_KEY, reportId);

      const url = new URL(window.location.href);
      url.searchParams.set("report", reportId);
      window.history.replaceState({}, "", url.toString());

      refreshHistory(gid);
      subscribeToStream(reportId, gid);
    } catch (err) {
      setIsSubmitting(false);
      setStatus("failed");
      setError(err instanceof Error ? err.message : "Failed to start research");
    }
  }

  async function handleDeleteReport(reportId: string) {
    const res = await apiFetch(`/research/${reportId}`, { method: "DELETE" });
    if (res.ok) {
      setHistory((prev) => prev.filter((r) => r.report_id !== reportId));
      if (activeReportId === reportId) {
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

  function handleDownloadReport() {
    if (!reportContent) return;
    downloadMarkdownFile("report.md", reportContent);
  }

  function handleDownloadCitations() {
    if (citations.length === 0) return;
    const md = [
      `# Citations${activeQuery ? `: ${activeQuery}` : ""}`,
      "",
      ...citations.map(
        (c, i) =>
          `## [${i + 1}] ${c.note || c.source_url}\n- **Source:** ${c.source_url}\n- **Quote:** "${c.quote}"\n`
      ),
    ].join("\n");
    downloadMarkdownFile("citations.md", md);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      startResearch();
    }
  }

  const currentStepIndex = status
    ? PIPELINE_STEPS.findIndex((s) => s.key === status)
    : -1;

  return (
    <div className="flex h-screen bg-[#212121] text-[#ececec]">
      {/* Left History Sidebar */}
      <HistorySidebar
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        reports={history}
        activeReportId={activeReportId}
        onSelectReport={(id) => {
          const item = history.find((h) => h.report_id === id);
          loadReport(id, item?.query);
        }}
        onDeleteReport={handleDeleteReport}
        onNewResearch={handleReset}
        user={user}
        onGoogleLogin={handleGoogleLogin}
        onLogout={handleLogout}
      />

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header */}
        <header className="flex items-center justify-between border-b border-white/10 px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setIsHistoryOpen(true)}
              aria-label="Open history sidebar"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white md:hidden"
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
        <main className="flex-1 overflow-y-auto px-4 py-8">
          <div className="mx-auto max-w-3xl">
            {!activeQuery ? (
              <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-400">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h1 className="mb-2 text-2xl font-semibold text-white">
                  What would you like to research?
                </h1>
                <p className="mb-8 max-w-md text-sm text-zinc-400">
                  Enter a topic below. ResearchPilot plans sub-queries, searches
                  the web and ArXiv, writes a cited report, and critiques it
                  before delivering.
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
              <div className="space-y-6 pb-8">
                {/* User Query Bubble */}
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl bg-[#2f2f2f] px-4 py-3 text-sm leading-relaxed text-white">
                    {activeQuery}
                  </div>
                </div>

                {/* Live Thinking / Analyzing Indicator */}
                {isRunning && status && (
                  <div className="rounded-2xl border border-white/10 bg-[#1a1a1a] p-5">
                    <div className="mb-4 flex items-center gap-3">
                      <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
                      <span className="text-sm font-medium text-zinc-100">
                        {STATUS_LABELS[status]}
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      {PIPELINE_STEPS.map((step, idx) => {
                        const isDone =
                          currentStepIndex > idx || status === "done";
                        const isActive = currentStepIndex === idx;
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
                {status === "failed" && (
                  <div className="flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
                    <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-400" />
                    <div>
                      <p className="font-medium">Research failed</p>
                      <p className="mt-1 text-xs text-red-300/90">
                        {error || "An unexpected error occurred."}
                      </p>
                    </div>
                  </div>
                )}

                {/* Final Report + Bottom Actions */}
                {reportContent && (
                  <div className="space-y-5">
                    <div className="markdown-body rounded-2xl border border-white/10 bg-[#1a1a1a] p-6 sm:p-8">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {reportContent}
                      </ReactMarkdown>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#2a2a2a] px-4 py-3">
                      <button
                        onClick={() => setIsCitationsOpen(true)}
                        className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#212121] px-4 py-2 text-sm font-medium text-zinc-100 transition hover:border-blue-400/50 hover:bg-[#1a1a1a]"
                      >
                        <BookOpen className="h-4 w-4 text-blue-400" />
                        Show Citations
                        <span className="rounded-md bg-blue-500/15 px-1.5 py-0.5 text-xs text-blue-300">
                          {citations.length}
                        </span>
                      </button>

                      <button
                        onClick={handleDownloadReport}
                        className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-medium text-zinc-900 transition hover:bg-zinc-200"
                      >
                        <Download className="h-4 w-4" />
                        download report.md
                      </button>
                    </div>
                  </div>
                )}

                <div ref={bottomRef} />
              </div>
            )}
          </div>
        </main>

        {/* Fixed Bottom Query Bar */}
        <footer className="border-t border-white/10 bg-[#212121] px-4 py-4">
          <div className="mx-auto max-w-3xl">
            <div className="flex items-end gap-2 rounded-2xl border border-white/10 bg-[#2f2f2f] px-4 py-2.5 shadow-lg focus-within:border-white/25">
              <textarea
                rows={1}
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask ResearchPilot to investigate a topic..."
                disabled={isRunning}
                className="max-h-36 flex-1 resize-none bg-transparent py-1.5 text-sm text-white placeholder-zinc-400 focus:outline-none disabled:opacity-50"
              />

              <select
                value={maxSources}
                onChange={(e) => setMaxSources(Number(e.target.value))}
                disabled={isRunning}
                aria-label="Max sources"
                className="rounded-lg border border-white/10 bg-[#212121] px-2.5 py-1.5 text-xs text-zinc-300 focus:outline-none disabled:opacity-50"
              >
                <option value={5}>5 sources</option>
                <option value={10}>10 sources</option>
                <option value={15}>15 sources</option>
              </select>

              <button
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
            <p className="mt-2 text-center text-[11px] text-zinc-500">
              Press Enter to research · Shift + Enter for a new line
            </p>
          </div>
        </footer>
      </div>

      {/* Right Slide-Over Citations Sidebar */}
      <CitationsSidebar
        isOpen={isCitationsOpen}
        citations={citations}
        onClose={() => setIsCitationsOpen(false)}
        onDownload={handleDownloadCitations}
      />
    </div>
  );
}
