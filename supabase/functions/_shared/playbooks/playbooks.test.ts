import { assert, assertEquals, assertThrows } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { parsePlaybook, renderGenerated } from "./build.ts";
import { playbook } from "./index.ts";

Deno.test("generated.ts is up to date with the markdown (run build.ts if this fails)", async () => {
  const dir = new URL("./", import.meta.url);
  const onDisk = await Deno.readTextFile(new URL("generated.ts", dir));
  assertEquals(onDisk, await renderGenerated(dir));
});

Deno.test("parsePlaybook enforces front matter", () => {
  assertThrows(() => parsePlaybook("x", "no front matter"));
  assertThrows(() => parsePlaybook("x", "---\nname: y\nversion: 1\nuse: u\n---\nbody"));
  assertThrows(() => parsePlaybook("x", "---\nname: x\nversion: 0\nuse: u\n---\nbody"));
  assertThrows(() => parsePlaybook("x", "---\nname: x\nversion: 1\nuse: u\n---\n\n"));
  assertEquals(parsePlaybook("x", "---\nname: x\nversion: 2\nuse: u\n---\nbody\n"), { version: 2, use: "u", body: "body" });
});

Deno.test("outreach playbook stays short enough to send four times per prospect", () => {
  const words = playbook("outreach-email").split(/\s+/).length;
  assert(words < 300, `outreach-email playbook is ${words} words`);
});
