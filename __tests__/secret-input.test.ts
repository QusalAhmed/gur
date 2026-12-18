import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NO_AUTOFILL_PROPS, SecretInput } from "@/components/ui/secret-input";

describe("SecretInput & NO_AUTOFILL_PROPS", () => {
  it("exposes autofill and password-manager ignore attributes", () => {
    expect(NO_AUTOFILL_PROPS).toMatchObject({
      autoComplete: "off",
      autoCorrect: "off",
      autoCapitalize: "none",
      spellCheck: false,
      "data-1p-ignore": "true",
      "data-lpignore": "true",
      "data-bwignore": "true",
      "data-form-type": "other",
    });
  });

  it("renders a masked text input instead of type='password' so browsers do not autofill saved passwords", () => {
    const html = renderToStaticMarkup(
      React.createElement(SecretInput, {
        value: "xkeysib-secret",
        onChange: () => {},
        placeholder: "Enter API key",
      })
    );

    expect(html).toContain('type="text"');
    expect(html).not.toContain('type="password"');
    expect(html.toLowerCase()).toContain('autocomplete="off"');
    expect(html).toContain('data-secret-masked="true"');
    expect(html).toContain('data-1p-ignore="true"');
    expect(html).toContain('data-lpignore="true"');
    expect(html).toContain('data-bwignore="true"');
    expect(html).toContain('aria-label="Show value"');
  });
});
