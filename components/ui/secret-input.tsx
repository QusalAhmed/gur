"use client"

import * as React from "react"
import { Eye, EyeOff } from "lucide-react"
import { cn } from "cn"
import { Input } from "@/components/ui/input"

/**
 * Attributes that prevent browsers and password managers (Chrome, Safari,
 * 1Password, LastPass, Bitwarden, Dashlane) from autofilling non-login fields
 * with saved credentials.
 */
export const NO_AUTOFILL_PROPS = {
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "none",
  spellCheck: false,
  "data-1p-ignore": "true",
  "data-lpignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const

/**
 * Masked text input for API keys, access tokens, and third-party gateway
 * credentials. Uses `type="text"` with `-webkit-text-security: disc` instead of
 * `type="password"` so browser password managers do not treat the surrounding
 * fields as a login form or autofill the site's saved admin password.
 */
function SecretInput({
  className,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "type">) {
  const [revealed, setRevealed] = React.useState(false)

  return (
    <div className="relative">
      <Input
        {...NO_AUTOFILL_PROPS}
        {...props}
        type="text"
        data-secret-masked={revealed ? "false" : "true"}
        className={cn("pr-9", className)}
      />
      <button
        type="button"
        onClick={() => setRevealed((prev) => !prev)}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
        aria-label={revealed ? "Hide value" : "Show value"}
      >
        {revealed ? (
          <EyeOff className="h-3.5 w-3.5" />
        ) : (
          <Eye className="h-3.5 w-3.5" />
        )}
      </button>
    </div>
  )
}

export { SecretInput }
