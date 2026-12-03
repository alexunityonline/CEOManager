// Smoke test for the Claude connector. Runs add, list, move, update,
// complete and the Today summary against /api/mcp with the token from
// .env, and checks that a request without the token is refused.
//
//   npm run mcp:test                         (local dev, port 3000)
//   npm run mcp:test -- https://your-app.vercel.app
//
// Leaves one completed "[MCP test]" card, visible under "Show completed"
// for a week.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { requireEnv } from "./env";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const url = new URL(`${base}/api/mcp`);
const token = requireEnv("MCP_TOKEN");

function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    console.error(`FAIL  ${message}`);
    process.exit(1);
  }
  console.log(`ok    ${message}`);
}

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };

async function main() {
  console.log(`Testing ${url.href}\n`);

  const noToken = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  check(noToken.status === 401, `no token is refused (${noToken.status})`);

  const wrongToken = await fetch(url, {
    method: "POST",
    headers: { authorization: "Bearer wrong", "content-type": "application/json" },
    body: "{}",
  });
  check(wrongToken.status === 401, `wrong token is refused (${wrongToken.status})`);

  const get = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" } });
  check(get.status === 405, `GET answers 405 straight away (${get.status})`);

  const discovery = await fetch(`${base}/.well-known/oauth-protected-resource`, { redirect: "manual" });
  check(discovery.status === 404, `OAuth discovery is 404, so Claude does not offer sign-in (${discovery.status})`);

  const client = new Client({ name: "ceo-manager-mcp-test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );

  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  check(
    ["add_card", "complete_card", "get_today_summary", "list_cards", "move_card", "update_card"].every((n) => tools.includes(n)),
    `tools listed: ${tools.join(", ")}`,
  );

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as ToolResult;
    const text = result.content.map((c) => c.text).join("\n");
    if (result.isError) throw new Error(`${name} failed: ${text}`);
    return JSON.parse(text);
  };

  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const title = `[MCP test] Connector smoke test ${stamp}`;

  const added = await call("add_card", { title, notes: "Made by scripts/mcp-test.ts", labels: ["partly_complete"] });
  const id = added.card.id as string;
  check(added.card.list_key === "inbox" && added.card.board === "day_to_day", `add_card lands in Inbox (${id})`);
  check(Array.isArray(added.possible_duplicates), `add_card returns possible_duplicates (${added.possible_duplicates.length})`);

  const again = await call("add_card", { title, list: "inbox" });
  check(
    again.possible_duplicates.some((d: { id: string }) => d.id === id),
    "a second card with the same title is created and flags the first",
  );

  const listed = await call("list_cards", { list: "inbox", query: "Connector smoke test" });
  check(listed.cards.some((c: { id: string }) => c.id === id), `list_cards finds it (${listed.count} match)`);

  const moved = await call("move_card", { card_id: id, target_list: "today" });
  check(moved.list_key === "today", "move_card moves it to Today");

  const updated = await call("update_card", { card_id: id, due_date: "2026-12-01", labels: ["urgent"] });
  check(updated.due_date === "2026-12-01" && updated.labels.join() === "urgent", "update_card sets due date and labels");

  const summary = await call("get_today_summary");
  check(summary.today.titles.includes(title), `get_today_summary includes it: "${summary.spoken.slice(0, 80)}..."`);

  const done = await call("complete_card", { card_id: id });
  check(done.completed_at && !done.already_complete, "complete_card completes it");
  const doneDupe = await call("complete_card", { card_id: again.card.id });
  check(doneDupe.completed_at, "duplicate test card completed too");

  const bad = (await client.callTool({ name: "move_card", arguments: { card_id: id, target_list: "nowhere" } })) as ToolResult;
  check(bad.isError === true, "an unknown list comes back as a tool error");

  await client.close();
  console.log("\nAll checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
