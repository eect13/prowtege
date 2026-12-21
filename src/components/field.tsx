import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type ReactElement,
  type ReactNode,
} from "react";
import { Label } from "@/components/ui/label";

function existingId(node: ReactNode): string | undefined {
  if (!isValidElement(node)) return undefined;
  const id = (node.props as { id?: unknown }).id;
  return typeof id === "string" && id ? id : undefined;
}

export function Field({
  label,
  htmlFor,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  children: ReactNode;
}) {
  const autoId = useId();
  const errId = useId();
  const kids = Children.toArray(children);
  const first = kids[0];
  const given = htmlFor || existingId(first);
  const id = given || autoId;
  const wired = isValidElement(first)
    ? [
        cloneElement(
          first as ReactElement<{
            id?: string;
            "aria-invalid"?: boolean;
            "aria-describedby"?: string;
          }>,
          {
            ...(!given ? { id } : {}),
            ...(error ? { "aria-invalid": true, "aria-describedby": errId } : {}),
          },
        ),
        ...kids.slice(1),
      ]
    : children;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label
        htmlFor={id}
        onClick={(event) => {
          const wrap = event.currentTarget.parentElement;
          if (!wrap) return;
          const control = wrap.querySelector<HTMLElement>(
            `#${CSS.escape(id)}, input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button[role="combobox"], [role="combobox"]`,
          );
          control?.focus();
        }}
      >
        {label}
      </Label>
      {wired}
      {error ? (
        <p id={errId} role="alert" className="text-xs font-medium text-debit">
          {error}
        </p>
      ) : null}
    </div>
  );
}
