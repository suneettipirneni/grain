"use client";

import { useRef } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { ListTree, X } from "lucide-react";

export function MobileExports({ children }: { children: React.ReactNode }) {
  const drawer = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root>
      <Dialog.Trigger className="secondary-button mobile-export-trigger">
        <ListTree aria-hidden="true" />
        Exports
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="drawer-backdrop" />
        <Dialog.Popup
          className="export-drawer"
          ref={drawer}
          initialFocus={(interaction) =>
            interaction === "keyboard"
              ? (drawer.current?.querySelector<HTMLInputElement>("input[name=q]") ?? true)
              : true
          }
        >
          <div className="drawer-heading">
            <Dialog.Title>Exports</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="Close exports">
              <X aria-hidden="true" />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
