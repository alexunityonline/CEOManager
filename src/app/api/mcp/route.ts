// CEO Manager's task board as a remote MCP server, for the Claude connector.
//
// Streamable HTTP, stateless: each request gets a fresh server and
// transport, which suits Vercel functions and needs no session store.
//
// Auth is `Authorization: Bearer <MCP_TOKEN>`, checked here rather
// than in the proxy so refused attempts can be logged. A missing token
// keeps the route shut. Every tool call is logged to mcp_calls, and so is
// every refusal, with the reason but never the header's value.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { safeEqual } from "@/lib/auth/gate";
import {
  addCard,
  CardError,
  completeCard,
  listCards,
  MAX_NOTES,
  MAX_TITLE,
  MCP_LABELS,
  moveCard,
  todaySummary,
  updateCard,
} from "@/lib/mcp/cards";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// The token from an Authorization header as typed into the connector
// dialog. Forgives the usual paste slips: no scheme, a doubled one or one
// with the space lost ("Bearer<token>"), quotes, and the whole
// MCP_TOKEN=... line from .env.
function presentedToken(header: string): string {
  return header
    .trim()
    .replace(/^(?:bearer\s*)+/i, "")
    .replace(/^["']|["']$/g, "")
    .replace(/^MCP_TOKEN=/, "")
    .trim();
}

// Why a request was refused, or null if it carries the token. The reason
// describes the value's shape only, never its content.
function refusal(request: Request, token: string): string | null {
  const header = request.headers.get("authorization") ?? "";
  if (!header.trim()) return "No Authorization header";
  const value = presentedToken(header);
  if (safeEqual(value, token)) return null;
  const words = header.trim().split(/\s+/).length;
  return `Token did not match (header ${header.length} chars, ${words} word(s), token part ${value.length} chars, expected ${token.length}${/["']/.test(header) ? ", has quotes" : ""})`;
}

const board = z.enum(["day_to_day", "future"]);
const label = z.enum(MCP_LABELS);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const cardId = z.string().uuid().describe("The card's id, from add_card or list_cards.");

const LIST_HELP =
  "Day to Day lists: inbox, today, tomorrow, urgent, senior_leadership, waiting_on_client. " +
  "Future lists: client, internal, team, slt, ideas, imported. The name of any custom list also works.";

type Outcome = { summary: string; taskId?: string; data: unknown };

// Runs a tool, logs the call, and shapes the reply. Errors Claude can fix
// (unknown list, bad date) come back as tool errors with the reason.
async function run(tool: string, args: unknown, fn: () => Promise<Outcome>) {
  let ok = true;
  let summary: string;
  let taskId: string | undefined;
  let text: string;
  try {
    const outcome = await fn();
    summary = outcome.summary;
    taskId = outcome.taskId;
    text = JSON.stringify(outcome.data, null, 2);
  } catch (err) {
    ok = false;
    const known = err instanceof CardError;
    if (!known) console.error(`[mcp:${tool}]`, err);
    summary = known ? err.message : "Internal error";
    text = known ? err.message : "Something went wrong on CEO Manager's side. Try again shortly.";
  }

  const { error } = await supabaseAdmin()
    .from("mcp_calls")
    .insert({ tool, arguments: args ?? {}, ok, result_summary: summary.slice(0, 500), task_id: taskId ?? null });
  if (error) console.error("[mcp:audit]", error.message);

  return { content: [{ type: "text" as const, text }], isError: !ok };
}

function buildServer(): McpServer {
  const server = new McpServer({ name: "ceo-manager", version: "1.0.0" });

  server.registerTool(
    "add_card",
    {
      title: "Add card",
      description:
        "Add a card to Alex's task board in CEO Manager. Defaults to the Day to Day board, Inbox list, no labels. " +
        "Always creates the card. If similar open cards exist they come back in possible_duplicates: " +
        "mention them to Alex so he can decide, but the new card is already saved.",
      inputSchema: {
        title: z.string().min(1).max(MAX_TITLE).describe("Short card title, as Alex would write it."),
        notes: z.string().max(MAX_NOTES).optional().describe("Optional detail. Keep client detail light."),
        board: board.optional().describe("day_to_day (default) or future, for work not for this week."),
        list: z.string().optional().describe(`Which list. ${LIST_HELP} Default: inbox, or imported on future.`),
        labels: z.array(label).optional().describe("unity_bot_to_complete queues the card for the Unity bot agent."),
        due_date: isoDate.optional().describe("Optional due date, YYYY-MM-DD."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    (args) =>
      run("add_card", args, async () => {
        const result = await addCard(args);
        const dupes = result.possible_duplicates.length;
        return {
          summary: `Added "${result.card.title}" to ${result.card.list}${dupes ? `, ${dupes} possible duplicate(s)` : ""}`,
          taskId: result.card.id,
          data: result,
        };
      }),
  );

  server.registerTool(
    "list_cards",
    {
      title: "List cards",
      description:
        "List open cards on Alex's board, optionally filtered by board, list, label or free text. " +
        "Returns at most 50, with the total count. Use it to find a card_id before moving, updating or completing.",
      inputSchema: {
        board: board.optional(),
        list: z.string().optional().describe(LIST_HELP),
        label: label.optional(),
        query: z.string().max(200).optional().describe("Words from the card's title or notes."),
      },
      annotations: { readOnlyHint: true },
    },
    (args) =>
      run("list_cards", args, async () => {
        const result = await listCards(args);
        return { summary: `${result.count} card(s)`, data: result };
      }),
  );

  server.registerTool(
    "move_card",
    {
      title: "Move card",
      description:
        "Move a card to another list, for example from inbox to today, or onto the Future board to park it. " +
        "The card goes to the bottom of the target list.",
      inputSchema: {
        card_id: cardId,
        target_list: z.string().describe(LIST_HELP),
        target_board: board.optional().describe("Only needed if a custom list name exists on both boards."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    (args) =>
      run("move_card", args, async () => {
        const card = await moveCard(args);
        return { summary: `Moved "${card.title}" to ${card.list}`, taskId: card.id, data: card };
      }),
  );

  server.registerTool(
    "update_card",
    {
      title: "Update card",
      description:
        "Change a card's title, notes, labels or due date. Labels replace the whole set, so include any to keep. " +
        "Pass null for notes or due_date to clear them.",
      inputSchema: {
        card_id: cardId,
        title: z.string().min(1).max(MAX_TITLE).optional(),
        notes: z.string().max(MAX_NOTES).nullable().optional(),
        labels: z.array(label).optional(),
        due_date: isoDate.nullable().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    (args) =>
      run("update_card", args, async () => {
        const card = await updateCard(args);
        return { summary: `Updated "${card.title}"`, taskId: card.id, data: card };
      }),
  );

  server.registerTool(
    "complete_card",
    {
      title: "Complete card",
      description: "Mark a card done. It stays on the board under completed and can be reopened there.",
      inputSchema: { card_id: cardId },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    (args) =>
      run("complete_card", args, async () => {
        const { card, already } = await completeCard(args);
        return {
          summary: `${already ? "Already complete" : "Completed"}: "${card.title}"`,
          taskId: card.id,
          data: { ...card, already_complete: already },
        };
      }),
  );

  server.registerTool(
    "get_today_summary",
    {
      title: "Today summary",
      description:
        "Counts and titles of open cards in Today and Urgent, plus a short 'spoken' line for a quick rundown read aloud.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      run("get_today_summary", {}, async () => {
        const result = await todaySummary();
        return { summary: `Today ${result.today.count}, Urgent ${result.urgent.count}`, data: result };
      }),
  );

  return server;
}

async function handle(request: Request): Promise<Response> {
  const token = process.env.MCP_TOKEN;
  if (!token) return Response.json({ error: "MCP_TOKEN is not set" }, { status: 503 });

  const reason = refusal(request, token);
  if (reason) {
    const { error } = await supabaseAdmin()
      .from("mcp_calls")
      .insert({ tool: "_refused", arguments: { method: request.method }, ok: false, result_summary: reason });
    if (error) console.error("[mcp:audit]", error.message);
    return Response.json({ error: "Unauthorised" }, { status: 401 });
  }

  // Stateless, so there is no server-to-client stream to open. 405 tells
  // the client to carry on with POST only, rather than leaving a GET open.
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST" } });
  }

  const server = buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export { handle as GET, handle as POST, handle as DELETE };
