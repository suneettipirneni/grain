// Loaded only by packages/conformance/browser-ui-actions.mjs.
import "./preview.css";
import { startTransition, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@grain/ui/components/button";
import { Switch } from "@grain/ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@grain/ui/components/toggle-group";

function Fixture() {
  const [value, setValue] = useState("a");
  const [log, setLog] = useState<string[]>([]);
  const finish = useRef<((accept: boolean) => void) | undefined>(undefined);

  async function save(next: string) {
    const accept = await new Promise<boolean>((resolve) => {
      finish.current = resolve;
      queueMicrotask(() => setLog((history) => [...history, next]));
    });
    if (accept) startTransition(() => setValue(next));
  }

  return (
    <>
      <ToggleGroup value={[value]} changeAction={([next]) => save(next)}>
        {["a", "b", "c"].map((name) => (
          <ToggleGroupItem key={name} value={name}>
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Switch
        aria-label="Cancelled"
        checked={false}
        onCheckedChange={(_, event) => event.cancel()}
        changeAction={() => save("cancelled")}
      />
      <Button action={() => save("button")}>Run</Button>
      <Button action={() => save("prevented")} onClick={(event) => event.preventDefault()}>
        Prevent
      </Button>
      <form action={() => save("form")}>
        <Button type="submit">Send</Button>
      </form>
      <button onClick={() => finish.current?.(true)}>Confirm</button>
      <button onClick={() => finish.current?.(false)}>Decline</button>
      <output>{value}</output>
      <code>{log.join(",")}</code>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
