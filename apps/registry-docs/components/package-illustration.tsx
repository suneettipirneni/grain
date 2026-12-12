import { GrainMark } from "@grain/ui/components/grain-mark";

const layer = "M28 51 102 14Q110 10 118 14L192 51Q200 55 192 59L118 96Q110 100 102 96L28 59Q20 55 28 51Z";

export function PackageIllustration() {
  return (
    <svg className="package-illustration" aria-hidden="true" viewBox="0 0 220 174" fill="none">
      <g stroke="currentColor" strokeWidth="1.5">
        <path d={layer} transform="translate(0 62)" fill="var(--accent)" opacity=".38" />
        <path d={layer} transform="translate(0 31)" fill="var(--paper)" strokeOpacity=".65" />
        <path d={layer} fill="var(--accent)" />
      </g>
      <GrainMark x="74" y="35" width="72" height="40" preserveAspectRatio="none" />
    </svg>
  );
}
