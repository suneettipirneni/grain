import { ToggleGroup, ToggleGroupItem } from "@grain/ui/components/toggle-group";
import { Box } from "lucide-react";
import { registries, type Registry } from "../lib/address.ts";

function RegistryMark({ registry }: { registry: Registry }) {
  if (registry === "cargo") return <Box aria-hidden="true" color="light-dark(#bc571d, #ffa970)" />;
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20">
      {registry === "npm" ? (
        <>
          <rect x="1" y="1" width="18" height="18" rx="2" fill="#cc3534" />
          <path fill="white" d="M5 15V5h10v10h-3V8H8v7z" />
        </>
      ) : (
        <>
          <path
            fill="#3776ab"
            d="M5.5 4Q5.5.5 10 .5T14.5 4v2.5q0 3-3 3H8q-3.5 0-3.5 3.5v1.5Q.5 14.5.5 10T4 5.5h6v-1H5.5z"
          />
          <path
            fill="#ffca38"
            d="M14.5 16q0 3.5-4.5 3.5T5.5 16v-2.5q0-3 3-3H12q3.5 0 3.5-3.5V5.5q4 0 4 4.5t-3.5 4.5h-6v1h4.5z"
          />
          <circle cx="8" cy="2.9" r=".95" fill="white" />
          <circle cx="12" cy="17.1" r=".95" fill="white" />
        </>
      )}
    </svg>
  );
}

export function RegistryPicker({
  value,
  changeAction,
  compact = false,
}: {
  value: Registry;
  compact?: boolean;
  changeAction: (registry: Registry) => void | Promise<void>;
}) {
  return (
    <ToggleGroup
      className="registry-picker"
      aria-label="Package registry"
      variant="joined"
      size={compact ? "default" : "lg"}
      value={[value]}
      changeAction={([key]) => {
        if (key && Object.hasOwn(registries, key)) return changeAction(key as Registry);
      }}
    >
      {(Object.keys(registries) as Registry[]).map((key) => (
        <ToggleGroupItem key={key} value={key}>
          <RegistryMark registry={key} />
          {registries[key]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
