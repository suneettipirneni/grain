"use client";

import { buttonVariants } from "@grain/ui/components/button";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

export function HeroActions() {
  return (
    <div className="actions">
      <Link href="/hosting" className={buttonVariants({ size: "lg" })}>
        Host API docs <ArrowRight size={16} />
      </Link>
      <Link
        href="/react"
        className={buttonVariants({ variant: "outline", size: "lg" })}
      >
        Render in React
      </Link>
    </div>
  );
}
