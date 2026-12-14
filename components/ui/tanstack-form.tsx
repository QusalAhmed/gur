import * as React from "react";
import { AlertCircle } from "lucide-react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function FormFieldItem({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("space-y-1.5", className)} {...props} />;
}

export function FormFieldLabel({
  className,
  required,
  children,
  ...props
}: React.ComponentProps<typeof Label> & { required?: boolean }) {
  return (
    <Label
      className={cn(
        "text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5",
        className
      )}
      {...props}
    >
      {children}
      {required && <span className="text-destructive font-bold">*</span>}
    </Label>
  );
}

export function FormFieldDescription({
  className,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn("text-[11px] text-muted-foreground leading-normal", className)}
      {...props}
    />
  );
}

export function getFieldErrorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (
    typeof err === "object" &&
    err !== null &&
    "message" in err &&
    typeof (err as { message?: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return JSON.stringify(err);
}

export function FormFieldError({
  field,
  errors: directErrors,
  className,
}: {
  field?: {
    state: {
      meta: {
        errors?: unknown[];
        isTouched?: boolean;
      };
    };
  };
  errors?: unknown[];
  className?: string;
}) {
  const errList = directErrors || field?.state?.meta?.errors;
  if (!errList || errList.length === 0) return null;

  const validErrors = errList.filter(Boolean);
  if (validErrors.length === 0) return null;

  const messages = Array.from(new Set(validErrors.map(getFieldErrorMessage).filter(Boolean)));
  if (messages.length === 0) return null;

  return (
    <p
      role="alert"
      className={cn("text-xs font-medium text-rose-500 dark:text-rose-400 mt-1 flex items-center gap-1", className)}
    >
      <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{messages.join(", ")}</span>
    </p>
  );
}

export interface ErrorSummaryItem {
  id: string;
  label: string;
  message: string;
}

/**
 * Accessible, focusable validation summary banner for forms.
 * Placed at the top of a form and focused when submit fails so keyboard and
 * screen-reader users can jump directly to any invalid field.
 */
export const FormErrorSummary = React.forwardRef<
  HTMLDivElement,
  {
    items: ErrorSummaryItem[];
    className?: string;
  }
>(function FormErrorSummary({ items, className }, ref) {
  const headingId = React.useId();
  if (items.length === 0) return null;

  return (
    <div
      ref={ref}
      role="alert"
      aria-labelledby={headingId}
      tabIndex={-1}
      className={cn(
        "rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive outline-none focus-visible:ring-2 focus-visible:ring-destructive/50",
        className
      )}
    >
      <div className="flex items-center gap-1.5 font-semibold" id={headingId}>
        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Please fix {items.length} {items.length === 1 ? "issue" : "issues"} before submitting
        </span>
      </div>
      <ul className="mt-1.5 space-y-1 pl-5 list-disc">
        {items.map((item) => (
          <li key={`${item.id}-${item.message}`}>
            <button
              type="button"
              onClick={() => {
                const target = document.getElementById(item.id);
                if (target) {
                  target.focus();
                  target.scrollIntoView({ block: "nearest", behavior: "smooth" });
                }
              }}
              className="text-left underline underline-offset-2 hover:opacity-80 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-destructive rounded-xs"
            >
              <span className="font-medium">{item.label}:</span> {item.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
});

/**
 * Creates a shallow-equality memoized selector for TanStack Form's form.Subscribe / useSelector.
 * Prevents unnecessary sub-tree re-renders when returning multi-field object literals.
 */
export function createShallowSelector<T, R extends Record<string, any>>(fn: (state: T) => R) {
  let prev: R | null = null;
  return (state: T): R => {
    const next = fn(state);
    if (!prev) {
      prev = next;
      return next;
    }
    const prevKeys = Object.keys(prev);
    const nextKeys = Object.keys(next);
    if (prevKeys.length !== nextKeys.length) {
      prev = next;
      return next;
    }
    for (const key of prevKeys) {
      if (prev[key] !== next[key]) {
        prev = next;
        return next;
      }
    }
    return prev;
  };
}

