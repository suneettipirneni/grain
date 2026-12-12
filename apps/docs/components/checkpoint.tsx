import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export function Checkpoint({
  question,
  children,
}: {
  question: string;
  children: ReactNode;
}) {
  return (
    <details className="checkpoint">
      <summary>
        <span>{question}</span>
        <span className="checkpoint-action">
          <span>Check your answer</span>
          <ChevronDown size={15} aria-hidden="true" />
        </span>
      </summary>
      <div>{children}</div>
    </details>
  );
}
