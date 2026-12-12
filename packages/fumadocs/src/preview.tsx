"use client";

import {
  createContext,
  useContext,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { PreviewCard } from "@base-ui/react/preview-card";

export interface Definition {
  title: string;
  kind: string;
  signature: string;
  summary: string;
}
const Preview = createContext<ReturnType<
  typeof PreviewCard.createHandle<Definition>
> | null>(null);

/** Mount once around the article or docs layout for portalled definition previews. */
export function GrainReferencePreviews({ children }: { children: ReactNode }) {
  const [handle] = useState(() => PreviewCard.createHandle<Definition>());
  return (
    <Preview.Provider value={handle}>
      {children}
      <PreviewCard.Root handle={handle}>
        {({ payload }) => (
          <PreviewCard.Portal>
            <PreviewCard.Positioner
              side="top"
              align="start"
              sideOffset={7}
              collisionPadding={12}
              className="grain-preview-positioner"
            >
              <PreviewCard.Popup className="grain-definition-preview">
                {payload && (
                  <>
                    <strong>{payload.title}</strong>{" "}
                    <small>{payload.kind}</small>
                    {payload.signature && (
                      <pre>
                        <code>{payload.signature}</code>
                      </pre>
                    )}
                    {payload.summary && <p>{payload.summary}</p>}
                  </>
                )}
              </PreviewCard.Popup>
            </PreviewCard.Positioner>
          </PreviewCard.Portal>
        )}
      </PreviewCard.Root>
    </Preview.Provider>
  );
}

export function DefinitionLink({
  definition,
  children,
}: {
  definition: Definition;
  children: ReactElement;
}) {
  const handle = useContext(Preview);
  return (
    <span className="grain-code-ref">
      {handle ? (
        <PreviewCard.Trigger
          handle={handle}
          payload={definition}
          render={children}
          delay={220}
          closeDelay={160}
        />
      ) : (
        children
      )}
    </span>
  );
}
