import { ArrowUp, Lock, RotateCcw, ShieldCheck, Sparkles, Square, Trash2 } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { SECTION_BY_ID } from "../../app/sections";
import { Button, Card, Chip, PageHeader, SectionCard, Sheet, Spinner, Switch, useToast } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { usePrefs } from "../../lib/prefs";
import { store } from "../../lib/store/schema";
import { supabase } from "../../lib/supabase";
import { AI_SECTIONS, SECTION_LABEL, type AiSection } from "../../../../../supabase/functions/_shared/ai/tools.ts";
import { readCache } from "../news/useNews";
import { loadWeather } from "../news/weather";
import { ask, transcript, type ApiMessage } from "./chat";
import type { AiData } from "./tools";
import { sendToServer } from "./transport";

const HISTORY_KEY = "lt.ai.history";
const MAX_MESSAGES = 140;

/** The questions from the Life Tracker brief. */
export const SUGGESTIONS = [
  "What do I have going on today?",
  "What assignments are due this week?",
  "What's my current GPA?",
  "Which classes have missing assignments?",
  "Summarize my emails from yesterday.",
  "What time does my next class start?",
  "What important news happened today?",
  "How many steps have I taken this week?",
  "What should I prioritize today?",
  "Give me a summary of my week.",
];

const TOOL_STATUS: Record<string, string> = {
  get_grades: "Checking your grades",
  get_schedule: "Looking at your schedule",
  get_assignments: "Checking your assignments",
  get_email_summaries: "Reading your email summaries",
  get_health_summary: "Looking at your activity",
  get_news: "Checking the news",
  get_weather: "Checking the weather",
  get_calendar: "Looking at your calendar",
  get_productivity: "Checking your tasks and habits",
};

function loadHistory(): ApiMessage[] {
  try {
    const h = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(h) ? h : [];
  } catch {
    return [];
  }
}
function saveHistory(h: ApiMessage[]) {
  try {
    if (h.length) localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
    else localStorage.removeItem(HISTORY_KEY);
  } catch {
    /* storage full or blocked: the conversation just isn't kept */
  }
}

/** A snapshot of this device's data for the AI's tools. */
function snapshot(prefs: AiData["prefs"], signedIn: boolean): AiData {
  return {
    prefs,
    terms: store.terms.list(),
    scales: store.scales.list(),
    courses: store.courses.list(),
    categories: store.categories.list(),
    items: store.items.list(),
    pastCourses: store.pastCourses.list(),
    dayTypes: store.dayTypes.list(),
    blocks: store.blocks.list(),
    exceptions: store.exceptions.list(),
    assignments: store.assignments.list(),
    emails: store.emails.list(),
    health: store.health.list(),
    weights: store.weights.list(),
    events: store.events.list(),
    tasks: store.tasks.list(),
    habits: store.habits.list(),
    habitLogs: store.habitLogs.list(),
    goals: store.goals.list(),
    goalEntries: store.goalEntries.list(),
    news: readCache().articles,
    signedIn,
    weather: async () => (prefs.news.location ? loadWeather(prefs.news.location, prefs.news.tempUnit) : { weather: null, alerts: null, error: "No city chosen." }),
  };
}

export function AiPage() {
  const sec = SECTION_BY_ID.ai;
  const { prefs } = usePrefs();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [history, setHistory] = useState<ApiMessage[]>(loadHistory);
  const [pending, setPending] = useState<{ question: string; text: string; tool: string | null } | null>(null);
  const [notice, setNotice] = useState<{ kind: string; text: string; retryable?: boolean; question: string } | null>(null);
  const [input, setInput] = useState("");
  const [panel, setPanel] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const available = !!supabase && !!user;
  const allowed = useMemo(() => new Set(AI_SECTIONS.filter((s) => prefs.ai.sections[s])), [prefs.ai.sections]);
  const bubbles = useMemo(() => transcript(history), [history]);
  const full = history.length >= MAX_MESSAGES;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [bubbles.length, pending?.text, notice]);
  useEffect(() => () => abort.current?.abort(), []);

  const submit = useCallback(
    async (q: string) => {
      const question = q.trim();
      if (!question || pending || !available || full) return;
      setInput("");
      setNotice(null);
      setPending({ question, text: "", tool: null });
      const ctrl = new AbortController();
      abort.current = ctrl;
      const r = await ask(history, question, {
        send: (m, s, cb) => sendToServer(m, s, cb, ctrl.signal),
        data: () => snapshot(prefs, available),
        allowed,
        cb: {
          // Text from earlier rounds ("Let me check…") is kept; the tool line shows progress.
          onText: (d) => setPending((p) => (p ? { ...p, text: p.text + d, tool: null } : p)),
          onTool: (name) => setPending((p) => (p ? { ...p, text: p.text ? `${p.text}\n\n` : "", tool: name } : p)),
        },
      });
      abort.current = null;
      setPending(null);
      setHistory(r.history);
      saveHistory(r.history);
      if (r.notice) setNotice({ ...r.notice, question });
    },
    [pending, available, full, history, prefs, allowed],
  );

  const reset = () => {
    abort.current?.abort();
    setHistory([]);
    saveHistory([]);
    setNotice(null);
  };

  return (
    <>
      <PageHeader
        title="Life Tracker AI"
        subtitle={sec.tagline}
        icon={sec.icon}
        accent={sec.accent}
        right={
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={ShieldCheck} onClick={() => setPanel(true)}>
              AI access
            </Button>
            {history.length > 0 && (
              <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset} disabled={!!pending}>
                New chat
              </Button>
            )}
          </div>
        }
      />

      {!available ? (
        <SectionCard title="Set up Life Tracker AI" icon={Lock} accent="bg-brand-soft text-brand-ink">
          <ul className="mb-3 space-y-1.5 text-[14px] text-muted">
            <li>• The AI runs on Life Tracker's server, so your Anthropic API key stays private. That needs cloud sync and sign-in.</li>
            <li>• It reads only the sections you allow (AI access), and it can't change anything.</li>
            <li>• Conversations are saved on this device only.</li>
          </ul>
          <Button variant="secondary" onClick={() => navigate("/account")}>
            {supabase ? "Sign in to use the AI" : "Set up cloud sync to use the AI"}
          </Button>
        </SectionCard>
      ) : (
        <div className="flex flex-col gap-4 pb-28 md:pb-24">
          {!bubbles.length && !pending && (
            <Card>
              <p className="mb-1 flex items-center gap-2 text-[15px] font-semibold">
                <Sparkles size={17} className="text-brand-ink" aria-hidden /> Ask about your day, classes, deadlines and more
              </p>
              <p className="mb-3 text-[13.5px] text-muted">
                Answers come only from your Life Tracker data. It can see: {allowed.size ? [...allowed].map((s) => SECTION_LABEL[s]).join(", ") : "nothing yet (open AI access)"}.
              </p>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.map((s) => (
                  <Chip key={s} onClick={() => void submit(s)}>
                    {s}
                  </Chip>
                ))}
              </div>
            </Card>
          )}

          <ol className="flex flex-col gap-3" aria-label="Conversation" aria-live="polite">
            {bubbles.map((b, i) => (
              <li key={i} className={b.role === "user" ? "self-end" : "self-start"}>
                <Bubble role={b.role} text={b.text} />
              </li>
            ))}
            {pending && (
              <>
                <li className="self-end">
                  <Bubble role="user" text={pending.question} />
                </li>
                <li className="self-start">
                  <div className="max-w-[min(42rem,90vw)] rounded-[20px] rounded-bl-md bg-surface px-4 py-3 text-[15px] shadow-sm">
                    {pending.text && <Markdown text={pending.text} />}
                    <p className="mt-1 flex items-center gap-2 text-[13px] text-muted" role="status">
                      <Spinner size={14} /> {pending.tool ? `${TOOL_STATUS[pending.tool] ?? "Looking that up"}…` : pending.text ? "Writing…" : "Thinking…"}
                    </p>
                  </div>
                </li>
              </>
            )}
          </ol>

          {notice && (
            <div role="alert">
              <Card className="flex flex-wrap items-center gap-3 border-accent-yellow/40 text-[14px]">
                <span className="flex-1">{notice.text}</span>
                {notice.retryable && (
                  <Button size="sm" variant="secondary" onClick={() => void submit(notice.question)}>
                    Try again
                  </Button>
                )}
              </Card>
            </div>
          )}
          {full && <p className="text-[13.5px] text-muted">This conversation is getting long. Start a new chat to keep going.</p>}
          <div ref={endRef} />

          <form
            className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] z-20 md:bottom-6 md:left-[76px] lg:left-64"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(input);
            }}
          >
            <div className="mx-auto flex w-full max-w-3xl items-end gap-2 px-4">
            <label htmlFor="ai-input" className="sr-only">
              Message Life Tracker AI
            </label>
            <textarea
              id="ai-input"
              rows={1}
              value={input}
              maxLength={4000}
              disabled={full}
              placeholder="Ask anything about your day…"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit(input);
                }
              }}
              className="max-h-40 min-h-[48px] flex-1 resize-none rounded-[22px] border border-line bg-surface px-4 py-3 text-[15px] shadow-pop focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            />
            {pending ? (
              <Button type="button" variant="secondary" icon={Square} aria-label="Stop" onClick={() => abort.current?.abort()} className="h-12 w-12 rounded-full px-0">
                {""}
              </Button>
            ) : (
              <Button type="submit" icon={ArrowUp} aria-label="Send" disabled={!input.trim() || full} className="h-12 w-12 rounded-full px-0">
                {""}
              </Button>
            )}
            </div>
          </form>
        </div>
      )}

      <Sheet open={panel} onClose={() => setPanel(false)} title="What the AI can see">
        <AccessSettings onClear={history.length ? reset : undefined} />
      </Sheet>
    </>
  );
}

function Bubble({ role, text }: { role: "user" | "assistant"; text: string }) {
  return role === "user" ? (
    <p className="max-w-[min(32rem,85vw)] whitespace-pre-wrap rounded-[20px] rounded-br-md bg-brand-strong px-4 py-2.5 text-[15px] text-on-brand">{text}</p>
  ) : (
    <div className="max-w-[min(42rem,90vw)] rounded-[20px] rounded-bl-md bg-surface px-4 py-3 text-[15px] shadow-sm">
      <Markdown text={text} />
    </div>
  );
}

/** A small, safe Markdown renderer: paragraphs, bullet/numbered lists, **bold**, links. No HTML. */
export function Markdown({ text }: { text: string }) {
  const inline = (s: string, key: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g).map((part, i) => {
      const bold = /^\*\*([^*]+)\*\*$/.exec(part);
      if (bold) return <strong key={`${key}-${i}`}>{bold[1]}</strong>;
      const link = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(part);
      if (link)
        return (
          <a key={`${key}-${i}`} href={link[2]} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-ink underline underline-offset-2">
            {link[1]}
          </a>
        );
      return <Fragment key={`${key}-${i}`}>{part.replace(/^#+\s*/, "")}</Fragment>;
    });
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <div className="space-y-2 leading-relaxed">
      {blocks.map((b, bi) => {
        const lines = b.split("\n");
        if (lines.every((l) => /^\s*[-*•]\s+/.test(l)))
          return (
            <ul key={bi} className="list-disc space-y-1 pl-5">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^\s*[-*•]\s+/, ""), `${bi}-${li}`)}</li>
              ))}
            </ul>
          );
        if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l)))
          return (
            <ol key={bi} className="list-decimal space-y-1 pl-5">
              {lines.map((l, li) => (
                <li key={li}>{inline(l.replace(/^\s*\d+[.)]\s+/, ""), `${bi}-${li}`)}</li>
              ))}
            </ol>
          );
        return (
          <p key={bi} className="whitespace-pre-wrap">
            {inline(b, `${bi}`)}
          </p>
        );
      })}
    </div>
  );
}

function AccessSettings({ onClear }: { onClear?: () => void }) {
  const { prefs, update } = usePrefs();
  const toast = useToast();
  const set = (s: AiSection, on: boolean) => update({ ai: { sections: { ...prefs.ai.sections, [s]: on } } });
  return (
    <div className="space-y-4 text-[14px]">
      <p className="text-muted">The AI only looks up what a question needs, and only in the sections turned on here. It can never change anything. Turning a section off takes effect on the next question.</p>
      <div className="space-y-3">
        {AI_SECTIONS.map((s) => (
          <Switch key={s} checked={prefs.ai.sections[s]} onChange={(on) => set(s, on)} label={SECTION_LABEL[s]} description={s === "health" ? "Off by default. Steps and activity; weight only if you track it." : s === "email" ? "Summaries only, never full emails." : undefined} />
        ))}
      </div>
      <div className="rounded-2xl bg-surface-2/70 p-3 text-[13px] text-muted">
        What's sent: your question, a short status of each section, and the results of the lookups the AI makes, to Anthropic (the company behind Claude) through Life Tracker's server, only to answer you. The conversation is saved on this device only.
      </div>
      {onClear && (
        <Button
          variant="danger"
          icon={Trash2}
          onClick={() => {
            onClear();
            toast({ tone: "success", title: "Conversation deleted from this device" });
          }}
        >
          Delete this conversation
        </Button>
      )}
    </div>
  );
}
