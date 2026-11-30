import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { workflowBelongsToClient } from "./workflowOwnership.ts";

const db = (row: { client_id: string } | null) => ({
  from: (_t: string) => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row }) }) }) }),
});

Deno.test("workflowBelongsToClient: only the owning client; a missing workflow belongs to nobody", async () => {
  assertEquals(await workflowBelongsToClient(db({ client_id: "A" }), "w1", "A"), true);
  assertEquals(await workflowBelongsToClient(db({ client_id: "B" }), "w1", "A"), false); // another company's workflow
  assertEquals(await workflowBelongsToClient(db(null), "nope", "A"), false);
});
