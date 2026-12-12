"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

const threshold = 120;
const overscan = 8;

// Keep small lists fully searchable in the browser. Only very large groups
// use fixed-height rows and spacers, measured against the current font size.
export function ScrollList<T>({
  items,
  label,
  activeIndex = -1,
  children,
}: {
  items: T[];
  label: string;
  activeIndex?: number;
  children: (item: T, index: number) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const virtual = items.length > threshold;
  const [range, setRange] = useState({ first: 0, last: 32 });

  useLayoutEffect(() => {
    const element = list.current!;
    let positioned = false;
    function measure() {
      const row = element.querySelector("li");
      if (!row || !element.clientHeight) return;
      const height = row.getBoundingClientRect().height;
      if (!height) return;
      if (!positioned && activeIndex >= 0) {
        const active = element.children[activeIndex];
        const top = virtual
          ? activeIndex * height
          : active.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
        element.scrollTop = top - (element.clientHeight - height) / 2;
        positioned = true;
      }
      if (!virtual) return;
      const first = Math.max(0, Math.floor(element.scrollTop / height) - overscan);
      const last = Math.min(
        items.length,
        Math.ceil((element.scrollTop + element.clientHeight) / height) + overscan,
      );
      setRange((old) => (old.first === first && old.last === last ? old : { first, last }));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (virtual) element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [activeIndex, items.length, virtual]);

  const { first, last } = virtual ? range : { first: 0, last: items.length };
  return (
    <ul
      className="scroll-list"
      data-virtual={virtual}
      ref={list}
      aria-label={label}
      style={
        virtual
          ? ({ "--before": first, "--after": Math.max(0, items.length - last) } as CSSProperties)
          : undefined
      }
    >
      {items.slice(first, last).map((item, offset) => {
        const index = first + offset;
        return (
          <li key={index} aria-posinset={index + 1} aria-setsize={items.length}>
            {children(item, index)}
          </li>
        );
      })}
    </ul>
  );
}
