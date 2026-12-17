import assert from "node:assert/strict";
import { test } from "node:test";
import { safePath } from "@/components/alamat";

test("?ke= setelah masuk: hanya jalur di situs ini", () => {
  for (const ok of ["/saya", "/saya/RN-MPQG-XVQX-3BE", "/petugas?q=1", "/kata-sandi#x"]) assert.equal(safePath(ok), ok);
  for (const tolak of [undefined, "", "saya", "//contoh.com", "/\\contoh.com", "https://contoh.com", "/https://contoh.com",
    "javascript:alert(1)", "/\t/contoh.com", "/\n/contoh.com", "/ /contoh.com", "/a\\b", "/x?u=data:text/html,1"]) {
    assert.equal(safePath(tolak), undefined, String(JSON.stringify(tolak)));
  }
});
