"use client";

import { buttonVariants } from "@grain/ui/components/button";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

export function HeroActions() {
  return (
    <div className="actions">
      <Link href="/quickstart" className={buttonVariants({ size: "lg" })}>
        Quickstart <ArrowRight size={16} />
      </Link>
      <Link
        href="/api"
        className={buttonVariants({ variant: "outline", size: "lg" })}
      >
        API reference
      </Link>
    </div>
  );
}
