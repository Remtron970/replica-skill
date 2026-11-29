import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "../../components/ui";
import type { Briefing } from "../home/homeData";

/** The full daily briefing (shared by Home's sheet and the Briefing page). */
export function BriefingView({ b, demo }: { b: Briefing; demo?: boolean }) {
  return (
    <div className="space-y-5">
      {demo && (
        <p className="text-[13px]">
          <Badge tone="demo">Demo</Badge> <span className="ml-1 text-muted">Built from sample data.</span>
        </p>
      )}
      <p className="text-[15px] leading-relaxed">{b.summary}</p>
      {b.priorities.length > 0 && (
        <section>
          <h3 className="mb-2 text-[15px] font-semibold">Suggested priorities</h3>
          <ol className="list-inside list-decimal space-y-1.5 text-[14px]">
            {b.priorities.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ol>
        </section>
      )}
      <Sections sections={b.sections} />
      <Unavailable items={b.unavailable} what="briefing" />
    </div>
  );
}

export function Sections({ sections }: { sections: { title: string; lines: string[] }[] }) {
  return (
    <>
      {sections.map((s) => (
        <section key={s.title}>
          <h3 className="mb-2 text-[15px] font-semibold">{s.title}</h3>
          <ul className="space-y-1.5 text-[14px]">
            {s.lines.map((l, i) => (
              <li key={`${i}-${l}`} className="rounded-xl bg-surface-2/60 px-3 py-2">
                {l}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function Unavailable({ items, what }: { items: { label: string; to?: string }[]; what: string }) {
  if (!items.length) return null;
  return (
    <section>
      <h3 className="mb-2 text-[15px] font-semibold">Unavailable data</h3>
      <p className="mb-2 text-[13.5px] text-muted">These aren't connected or have no data yet, so this {what} doesn't include them.</p>
      <ul className="space-y-1.5 text-[14px]">
        {items.map((u) => (
          <li key={u.label} className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-line px-3 py-2">
            {u.label}
            {u.to && (
              <Link to={u.to} className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-ink">
                Set up <ArrowRight size={13} aria-hidden />
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
