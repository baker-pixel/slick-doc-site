import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { notificationFields } from "./notificationFields.ts";

Deno.test("notificationFields: markup a caller types cannot reach the email HTML", () => {
  const f = notificationFields({
    title: 'Signed <a href="https://evil.example">click</a>\nBcc: x@y.z',
    description: "<script>alert(1)</script> & more",
    details: { signer_name: '"><img src=x onerror=alert(1)>', amount: 120 },
  });
  assertEquals(f.title.includes("<"), false);
  assertStringIncludes(f.title, "&lt;a href=&quot;https://evil.example&quot;&gt;");
  assertEquals(f.description, "&lt;script&gt;alert(1)&lt;/script&gt; &amp; more");
  assertEquals(f.details.signer_name.includes("<"), false);
  assertEquals(f.details.amount, "120");
});

Deno.test("notificationFields: the subject is one plain line", () => {
  const f = notificationFields({ title: "Invoice 42\r\nBcc: a@b.c" });
  assertEquals(f.rawTitle.includes("\n") || f.rawTitle.includes("\r"), false);
  assertEquals(f.rawTitle.startsWith("Invoice 42"), true);
});

Deno.test("notificationFields: nothing supplied is nothing rendered", () => {
  const f = notificationFields({});
  assertEquals([f.rawTitle, f.title, f.description, f.details], ["", "", undefined, {}]);
});
