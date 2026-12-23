"use client";

import { usePathname } from "next/navigation";
import { useReexports } from "../client/preferences";
import { SiteHeader } from "../components/library";
import { ReferencePage, type ReferencePageProps } from "../components/reference-page";

export function RegistryHeader() {
  return <SiteHeader pathname={usePathname()} showReexports={false} />;
}

export function RegistryPage(props: Omit<ReferencePageProps, "showReexports">) {
  return <ReferencePage {...props} showReexports={useReexports(false)} />;
}
