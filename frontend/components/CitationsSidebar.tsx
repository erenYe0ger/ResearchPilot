"use client";

import { Download, ExternalLink, Quote, X } from "lucide-react";

export interface Citation {
  source_url: string;
  quote: string;
  note?: string | null;
}

interface CitationsSidebarProps {
  isOpen: boolean;
  citations: Citation[];
  onClose: () => void;
  onDownload: () => void;
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export default function CitationsSidebar({
  isOpen,
  citations,
  onClose,
  onDownload,
}: CitationsSidebarProps) {
  return (
    <>
      {/* Backdrop on mobile/tablet */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] lg:hidden"
        />
      )}

      <aside
        className={`fixed top-0 right-0 z-40 flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#171717] shadow-2xl transition-transform duration-300 ease-in-out ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
        aria-hidden={!isOpen}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex min-w-0 items-center gap-2">
            <Quote className="h-4 w-4 shrink-0 text-blue-400" />
            <h2 className="truncate text-sm font-semibold text-white">
              Citations ({citations.length})
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              onClick={onDownload}
              disabled={citations.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 sm:px-3"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden xs:inline sm:inline">download citations.md</span>
              <span className="sm:hidden">.md</span>
            </button>

            <button
              onClick={onClose}
              aria-label="Close citations sidebar"
              className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Citations list */}
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {citations.length === 0 ? (
            <p className="text-sm text-zinc-400">
              No structured citations were returned for this report.
            </p>
          ) : (
            citations.map((citation, index) => (
              <div
                key={`${citation.source_url}-${index}`}
                className="rounded-xl border border-white/10 bg-[#212121] p-4 transition hover:border-white/20"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-blue-500/15 px-1.5 text-xs font-semibold text-blue-400">
                    [{index + 1}]
                  </span>

                  <a
                    href={citation.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex max-w-[85%] items-center gap-1.5 truncate text-xs font-medium text-blue-400 hover:text-blue-300 hover:underline"
                    title={citation.source_url}
                  >
                    <span className="truncate">
                      {getHostname(citation.source_url)}
                    </span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>

                {citation.note && (
                  <p className="mb-2 text-xs font-medium text-zinc-300">
                    {citation.note}
                  </p>
                )}

                <blockquote className="border-l-2 border-white/15 pl-3 text-xs leading-relaxed text-zinc-400">
                  &ldquo;{citation.quote}&rdquo;
                </blockquote>

                <a
                  href={citation.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2.5 block truncate text-[11px] text-zinc-500 hover:text-zinc-300"
                >
                  {citation.source_url}
                </a>
              </div>
            ))
          )}
        </div>
      </aside>
    </>
  );
}
