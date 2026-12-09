import { describe, expect, it } from "vitest";
import { extractZIndexClass } from "@/components/ui/responsive-dialog";

describe("extractZIndexClass", () => {
  it("extracts arbitrary bracket z-index classes used by stacked mobile dialogs", () => {
    expect(
      extractZIndexClass(
        "z-[60] w-screen h-[100dvh] max-w-none p-0 gap-0 overflow-hidden flex flex-col bg-background"
      )
    ).toBe("z-[60]");
  });

  it("extracts standard numeric and important z-index classes", () => {
    expect(extractZIndexClass("relative z-50 flex")).toBe("z-50");
    expect(extractZIndexClass("z-40 !z-[70] flex")).toBe("!z-[70]");
  });

  it("picks the last unprefixed z-index class and ignores responsive desktop-only prefixes", () => {
    expect(extractZIndexClass("z-[55] md:z-[80] z-[60]")).toBe("z-[60]");
    expect(extractZIndexClass("md:z-[80] flex flex-col")).toBeUndefined();
  });

  it("returns undefined when no z-index class is present", () => {
    expect(extractZIndexClass(undefined)).toBeUndefined();
    expect(extractZIndexClass("w-full h-[94dvh] p-0")).toBeUndefined();
  });
});
