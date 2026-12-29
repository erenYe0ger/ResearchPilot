"use client";

import {
  LogIn,
  LogOut,
  MessageSquare,
  Plus,
  Trash2,
  User,
  X,
} from "lucide-react";

export interface ReportSummary {
  report_id: string;
  query: string;
  status: string;
  created_at: string;
}

export interface UserInfo {
  user_id: string;
  email: string;
  name: string;
  picture?: string | null;
}

interface HistorySidebarProps {
  isOpen: boolean;
  onClose: () => void;
  reports: ReportSummary[];
  activeReportId: string | null;
  onSelectReport: (reportId: string) => void;
  onDeleteReport: (reportId: string) => void;
  onNewResearch: () => void;
  user: UserInfo | null;
  onGoogleLogin: () => void;
  onLogout: () => void;
}

function SidebarContent({
  onClose,
  reports,
  activeReportId,
  onSelectReport,
  onDeleteReport,
  onNewResearch,
  user,
  onGoogleLogin,
  onLogout,
  showCloseButton,
}: Omit<HistorySidebarProps, "isOpen"> & { showCloseButton?: boolean }) {
  return (
    <div className="flex h-full w-64 flex-col border-r border-white/10 bg-[#171717]">
      {/* Top: New Research */}
      <div className="flex items-center justify-between gap-2 p-3">
        <button
          type="button"
          onClick={() => {
            onNewResearch();
            onClose();
          }}
          className="flex flex-1 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/10"
        >
          <Plus className="h-4 w-4" />
          New research
        </button>

        {showCloseButton && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history sidebar"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Middle: History List */}
      <div className="flex-1 overflow-y-auto px-2 py-3">
        <p className="mb-2 px-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          History
        </p>

        {reports.length === 0 ? (
          <p className="px-2 py-4 text-xs text-zinc-500">
            No research reports yet.
          </p>
        ) : (
          <div className="space-y-1">
            {reports.map((item) => {
              const isActive = item.report_id === activeReportId;
              return (
                <div
                  key={item.report_id}
                  className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 text-xs transition ${
                    isActive
                      ? "bg-[#2a2a2a] text-white"
                      : "text-zinc-300 hover:bg-white/5"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectReport(item.report_id);
                      onClose();
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    title={item.query}
                  >
                    <MessageSquare className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className="truncate">{item.query}</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteReport(item.report_id);
                    }}
                    aria-label="Delete report"
                    className="rounded p-1 text-zinc-500 transition hover:bg-white/10 hover:text-red-400 md:opacity-0 md:group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom: Auth / Guest Mode */}
      <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {user ? (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-2.5 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {user.picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.picture}
                  alt={user.name}
                  className="h-7 w-7 shrink-0 rounded-full object-cover"
                />
              ) : (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-500/20 text-xs font-semibold text-blue-300">
                  {user.name[0]?.toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-white">
                  {user.name}
                </p>
                <p className="truncate text-[10px] text-zinc-400">
                  {user.email}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-1 text-[11px] text-zinc-400">
              <User className="h-3.5 w-3.5 text-zinc-500" />
              <span>Guest mode (saved in browser)</span>
            </div>

            <button
              type="button"
              onClick={onGoogleLogin}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-medium text-zinc-900 transition hover:bg-zinc-200"
            >
              <LogIn className="h-3.5 w-3.5" />
              Continue with Google
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function HistorySidebar(props: HistorySidebarProps) {
  return (
    <>
      {/* Desktop docked sidebar */}
      <aside className="hidden h-full shrink-0 md:flex">
        <SidebarContent {...props} />
      </aside>

      {/* Mobile slide-over drawer */}
      {props.isOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            onClick={props.onClose}
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
          />
          <aside className="relative z-10 h-dvh">
            <SidebarContent {...props} showCloseButton />
          </aside>
        </div>
      )}
    </>
  );
}
