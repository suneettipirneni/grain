"use client";

import { pendingProps, useChangeAction, type WithChangeAction } from "@grain/ui/hooks/use-action";

import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";

function Collapsible({
  open,
  onOpenChange,
  changeAction,
  ...props
}: WithChangeAction<CollapsiblePrimitive.Root.Props, "open", "onOpenChange">) {
  const change = useChangeAction(open, changeAction, onOpenChange);
  return (
    <CollapsiblePrimitive.Root
      data-slot="collapsible"
      open={change.value}
      onOpenChange={change.onChange}
      {...pendingProps(change.pending)}
      {...props}
    />
  );
}

function CollapsibleTrigger({ ...props }: CollapsiblePrimitive.Trigger.Props) {
  return <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" {...props} />;
}

function CollapsibleContent({ ...props }: CollapsiblePrimitive.Panel.Props) {
  return <CollapsiblePrimitive.Panel data-slot="collapsible-content" {...props} />;
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
