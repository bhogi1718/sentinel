import { describe, expect, it } from "vitest";
import { contentDisposition } from "./file.controller";

describe("contentDisposition", () => {
  it("keeps a plain name as is", () => {
    expect(contentDisposition("report.pdf")).toBe(`attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`);
  });

  it("carries a non-ASCII name in the encoded form and masks it in the fallback", () => {
    const header = contentDisposition("résumé.pdf");
    expect(header).toContain(`filename="r_sum_.pdf"`);
    expect(header).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9.pdf");
  });

  it("cannot be broken out of by quotes in the name", () => {
    const header = contentDisposition('a"b.txt');
    expect(header).toContain(`filename="a_b.txt"`);
    expect(header).toContain("a%22b.txt");
  });
});
