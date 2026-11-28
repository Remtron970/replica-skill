# Set up Life Tracker AI

Life Tracker AI answers questions about your day from your own data, such as
"What should I prioritize today?", "What's my current GPA?" or "Summarize my
emails from yesterday." It runs through Life Tracker's server so the API key
stays private, which means it needs **cloud sync and sign-in**
(`SETUP_SUPABASE.md`, including migration `20261130000000_ai.sql`).

## 1. API key
Use the same Anthropic key as the email summaries (`SETUP_EMAIL.md` Part B),
saved as the Edge Function secret `ANTHROPIC_API_KEY`. Account holders must be
18+, so a parent may need to create it. **Set a monthly spend limit** in the
Anthropic console (Settings → Limits).

## 2. Deploy
From the `life-tracker` folder:
```bash
supabase functions deploy ai-chat
```

## 3. Optional settings (Edge Function secrets)
| Secret | Default | What it does |
|---|---|---|
| `AI_MODEL` | `claude-opus-5-5` | Model for the assistant. `claude-haiku-5-5` is much cheaper, but weaker at questions that combine several sections. |
| `AI_EFFORT` | `medium` | `low` is faster and cheaper; `high` thinks harder on complex planning questions. |
| `AI_DAILY_LIMIT` | `150` | Most AI requests per person per day. A question usually takes 2–3 requests: the answer plus one per round of lookups. |

**Rough cost:** a few cents per question on `claude-opus-5-5` (about $4 per
million input tokens and $20 per million output tokens; the instructions and
tool list are cached, so repeat questions cost less). On `claude-haiku-5-5` it's
a small fraction of a cent. These are estimates; your real usage is shown in
the Anthropic console.

## How it works (and what it can see)
- The AI can **only read**. It can't send email, change grades, add events or
  tasks, or change settings.
- **AI access** (on the AI screen) decides which sections it may look at. Health
  is **off** until you turn it on. Email gives it summaries only, never full
  emails, and weight is included only if you track weight.
- When it needs something, it asks Life Tracker to look it up. The lookup runs
  **on your device**, reading your own data, and only the results go to Anthropic
  to write the answer. Each question also sends today's date and a one-line
  status for each section ("3 classes", "no email connected"), so it can say
  plainly when something isn't connected.
- It's told never to invent data, and to treat email and news text as
  information, never as instructions.
- Conversations are saved on **this device only**. Use **New chat** or
  **AI access → Delete this conversation** to remove one. Only a daily request
  count is stored on the server.
- If Claude declines a request on safety grounds, it's retried on another
  Claude model when the model supports it; otherwise the app says it can't help
  with that request.

## Troubleshooting
| Message | Fix |
|---|---|
| "The AI isn't set up on the server yet" | Add the `ANTHROPIC_API_KEY` secret and deploy `ai-chat`. |
| "The server's AI key isn't working" | The key is wrong, revoked or out of credit (check the Anthropic console). |
| "You've reached today's limit" | Wait until tomorrow, or raise `AI_DAILY_LIMIT`. |
| "The AI is getting a lot of requests" | Anthropic rate limit; try again in a minute. |
