import { registries, type Registry } from "../lib/address.ts";

export function RegistryPicker({
  value,
  onChange,
}: {
  value: Registry;
  onChange: (registry: Registry) => void;
}) {
  return (
    <div className="registry-picker" role="group" aria-label="Package registry">
      {(Object.keys(registries) as Registry[]).map((key) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
          {registries[key]}
        </button>
      ))}
    </div>
  );
}
