"use client";

import { buttonVariants } from "@grain/ui/components/button";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

export function HeroActions() {
  return (
    <div className="actions">
      <Link href="/start" className={buttonVariants({ size: "lg" })}>
        Start with TypeScript <ArrowRight size={16} />
      </Link>
      <Link
        href="/your-package"
        className={buttonVariants({ variant: "outline", size: "lg" })}
      >
        Use your package
      </Link>
    </div>
  );
}
