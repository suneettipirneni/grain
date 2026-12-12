"use client";

import { type Action, pendingProps, useValueAction } from "@grain/ui/hooks/use-action";
import * as React from "react";
import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";

type NativeSelectProps = Omit<React.ComponentProps<"select">, "size"> & {
  size?: "sm" | "default";
} & (
    | { changeAction?: undefined }
    | { multiple?: false; value: string; changeAction: Action<[string]> }
    | { multiple: true; value: readonly string[]; changeAction: Action<[string[]]> }
  );

function NativeSelect({ className, size = "default", onChange, value, ...props }: NativeSelectProps) {
  const { changeAction, ...rest } = props;
  const control = useValueAction(
    value,
    changeAction
      ? (next: string | string[]) => {
          if (props.multiple && Array.isArray(next)) return props.changeAction?.(next);
          if (!props.multiple && typeof next === "string") return props.changeAction?.(next);
        }
      : undefined,
  );
  return (
    <div
      className={cn("group/native-select relative w-fit has-[select:disabled]:opacity-50", className)}
      data-slot="native-select-wrapper"
      data-size={size}
    >
      <select
        data-slot="native-select"
        data-size={size}
        className="h-9 w-full min-w-0 appearance-none rounded-lg border border-input shadow-control bg-transparent py-1 pr-8 pl-2.5 text-sm transition-colors outline-none select-none selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-[size=sm]:h-8 data-[size=sm]:rounded-[min(var(--radius-md),10px)] data-[size=sm]:py-0.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40"
        {...rest}
        {...pendingProps(control.pending)}
        value={control.value}
        onChange={
          changeAction
            ? (event) => {
                onChange?.(event);
                if (!event.defaultPrevented)
                  control.change(
                    props.multiple
                      ? Array.from(event.currentTarget.selectedOptions, (option) => option.value)
                      : event.currentTarget.value,
                  );
              }
            : onChange
        }
      />
      <ChevronDownIcon
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground select-none"
        aria-hidden="true"
        data-slot="native-select-icon"
      />
    </div>
  );
}

function NativeSelectOption({ className, ...props }: React.ComponentProps<"option">) {
  return (
    <option
      data-slot="native-select-option"
      className={cn("bg-[Canvas] text-[CanvasText]", className)}
      {...props}
    />
  );
}

function NativeSelectOptGroup({ className, ...props }: React.ComponentProps<"optgroup">) {
  return (
    <optgroup
      data-slot="native-select-optgroup"
      className={cn("bg-[Canvas] text-[CanvasText]", className)}
      {...props}
    />
  );
}

export { NativeSelect, NativeSelectOptGroup, NativeSelectOption };
