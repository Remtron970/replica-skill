import { Bell, BellOff, CheckCheck, Settings2, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button, Card, EmptyState, PageHeader } from "../../components/ui";
import { formatRelative } from "../../components/ui/SyncStatus";
import { useNow } from "../../lib/time";
import { center, useCenter, type CenterItem } from "./center";

const KIND_LABEL: Record<CenterItem["kind"], string> = { briefing: "Briefing", weekly: "Weekly recap", deadline: "Deadline", class: "Class", event: "Calendar", email: "Email", news: "News", weather: "Weather", test: "Test" };

export function NotificationsPage() {
  const { items, unread } = useCenter();
  const now = useNow(60_000);
  const navigate = useNavigate();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: [string, CenterItem[]][] = [
    ["Today", items.filter((i) => i.at >= today)],
    ["Earlier", items.filter((i) => i.at < today)],
  ];
  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle={unread ? `${unread} unread` : "All caught up"}
        icon={Bell}
        accent="bg-brand-soft text-brand-ink"
        right={
          <div className="flex gap-2">
            {unread > 0 && (
              <Button size="sm" variant="secondary" icon={CheckCheck} onClick={() => center.markRead()}>
                Mark all read
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={Settings2} onClick={() => navigate("/settings#notifications")}>
              Settings
            </Button>
          </div>
        }
      />
      {!items.length ? (
        <EmptyState icon={Bell} title="No notifications yet" body="Briefings, deadline and class reminders, important email, breaking news and weather warnings collect here. Choose which ones in Settings." />
      ) : (
        <div className="space-y-5">
          {groups.map(
            ([label, list]) =>
              list.length > 0 && (
                <section key={label} aria-label={label}>
                  <h2 className="mb-2 text-[15px] font-semibold">{label}</h2>
                  <Card className="py-1 md:py-1">
                    <ul className="divide-y divide-line">
                      {list.map((i) => (
                        <li key={i.key}>
                          <button
                            type="button"
                            onClick={() => {
                              center.markRead(i.key);
                              navigate(i.to);
                            }}
                            className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-xl px-2 py-3 text-left hover:bg-surface-2"
                          >
                            <span className={`mt-2 h-2 w-2 shrink-0 rounded-full ${i.read ? "bg-transparent" : "bg-brand"}`} aria-label={i.read ? undefined : "Unread"} />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-2">
                                <span className={`text-[14.5px] ${i.read ? "font-medium" : "font-semibold"}`}>{i.title}</span>
                                <span className="shrink-0 text-[12px] text-muted">{formatRelative(new Date(i.at), now)}</span>
                              </span>
                              <span className="block text-[13.5px] text-muted">{i.body}</span>
                              <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
                                {KIND_LABEL[i.kind]}
                                {i.delivery === "silent" && (
                                  <>
                                    · <BellOff size={11} aria-hidden /> delivered quietly
                                  </>
                                )}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Card>
                </section>
              ),
          )}
          <Button variant="ghost" icon={Trash2} onClick={() => center.clear()}>
            Clear all
          </Button>
        </div>
      )}
    </>
  );
}
