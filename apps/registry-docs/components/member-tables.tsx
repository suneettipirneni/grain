import { DocSection } from "./doc-section";
import type { Event, InheritedMember } from "@graindocs/model";
import type { ReferenceProps } from "../lib/types.ts";
import { TypeLink } from "./type-link";
import { ApiTable } from "./api-table";
import { Identifier } from "./identifier";
import { LinkedType, ParameterName, ParameterType } from "./signature-tables";

export function EventsTable({ events, view, hrefFor }: ReferenceProps & { events?: Event[] }) {
  if (!events?.length) return null;
  return (
    <DocSection id="events" title="Events">
      <ApiTable
        caption="Events and payloads"
        headings={["Event", "Parameter", "Type"]}
        className="events-table"
      >
        {events.map((event) => {
          const href = hrefFor(event.target);
          const name = (
            <code>
              <Identifier text={event.name} />
            </code>
          );
          const title = href ? <TypeLink href={href}>{name}</TypeLink> : name;
          const parameters = event.parameters ?? [];
          return (
            <tbody key={event.name}>
              {parameters.length ? (
                parameters.map((parameter, index) => (
                  <tr key={index}>
                    {index === 0 ? (
                      <th scope="rowgroup" rowSpan={parameters.length}>
                        {title}
                      </th>
                    ) : null}
                    <th scope="row">
                      <ParameterName parameter={parameter} />
                    </th>
                    <td>
                      <ParameterType parameter={parameter} view={view} hrefFor={hrefFor} />
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <th scope="row">{title}</th>
                  <td colSpan={2} className="field-note-text">
                    No parameters
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </ApiTable>
    </DocSection>
  );
}

export function InheritedTable({ members, view, hrefFor }: ReferenceProps & { members?: InheritedMember[] }) {
  if (!members?.length) return null;
  return (
    <DocSection id="inherited-members" title="Inherited members">
      <ApiTable caption="Inherited members" headings={["Source", "Signature"]} className="fields-table">
        <tbody>
          {members.map((member, index) => {
            const target = member.target.target && view.summary(member.target.target);
            const title = member.target.path?.at(-1) ?? (target && target.name) ?? "Declaration";
            const signature = member.signature;
            const inline =
              signature &&
              signature.text.startsWith(title) &&
              !/[\w$]/.test(signature.text.charAt(title.length));
            const owner = inline && target && target.parent ? view.summary(target.parent) : undefined;
            const href = hrefFor(owner ? { target: owner.id } : member.target);
            const name = <Identifier text={owner?.name ?? title} />;
            const expression =
              signature &&
              view.resolveSignature(
                inline
                  ? {
                      ...signature,
                      excerpt_references: [
                        { spelling: title, span: [0, Buffer.byteLength(title)], reference: member.target },
                        ...(signature.excerpt_references ?? []),
                      ],
                    }
                  : signature,
              );
            return (
              <tr key={index} className={inline ? "inline-member" : undefined}>
                <th scope="row">{href ? <TypeLink href={href}>{name}</TypeLink> : name}</th>
                <td>
                  {expression ? (
                    <code>
                      <LinkedType singleLine expression={expression} hrefFor={hrefFor} />
                    </code>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </ApiTable>
    </DocSection>
  );
}
