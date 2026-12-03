// Server-only monday.com GraphQL client. The token is a personal API
// token kept in MONDAY_API_TOKEN, never sent to the browser.
import "server-only";

const ENDPOINT = "https://api.monday.com/v2";
const TIMEOUT_MS = 30_000;

export function isMondayConfigured(): boolean {
  return Boolean(process.env.MONDAY_API_TOKEN);
}

export class MondayError extends Error {}

export async function mondayQuery<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const token = process.env.MONDAY_API_TOKEN;
  if (!token) throw new MondayError("MONDAY_API_TOKEN is not set.");

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: token },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });

  // Never include the response body verbatim in errors: it can echo the query.
  if (!res.ok) throw new MondayError(`monday.com returned ${res.status}.`);
  const json = (await res.json()) as { data?: T; errors?: { message: string }[]; error_message?: string };
  if (json.errors?.length || json.error_message) {
    const message = json.errors?.map((e) => e.message).join("; ") ?? json.error_message;
    throw new MondayError(`monday.com query failed: ${message}`);
  }
  if (!json.data) throw new MondayError("monday.com returned no data.");
  return json.data;
}

// Follows items_page cursors until every page is read. `fields` is the
// same item selection used for the first page.
export async function mondayAllItems<Item>(
  first: { cursor: string | null; items: Item[] },
  fields: string,
  limit = 500,
): Promise<Item[]> {
  const items = [...first.items];
  let cursor = first.cursor;
  while (cursor) {
    const data = await mondayQuery<{ next_items_page: { cursor: string | null; items: Item[] } }>(
      `query ($cursor: String!, $limit: Int!) {
        next_items_page(cursor: $cursor, limit: $limit) { cursor items { ${fields} } }
      }`,
      { cursor, limit },
    );
    items.push(...data.next_items_page.items);
    cursor = data.next_items_page.cursor;
  }
  return items;
}

export function mondayItemUrl(boardId: number | string, itemId: number | string): string {
  return `https://unity-online.monday.com/boards/${boardId}/pulses/${itemId}`;
}
