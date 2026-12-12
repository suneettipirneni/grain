// Isometric package graph. Both edges follow the same 2:1 projection.
function Cube({
  x,
  y,
  size = 46,
  solid = false,
}: {
  x: number;
  y: number;
  size?: number;
  solid?: boolean;
}) {
  const a = size,
    b = size / 2;
  return (
    <g transform={`translate(${x} ${y})`} className={solid ? "voxel solid" : "voxel"}>
      <path className="top" d={`M0 ${-a} ${a} ${-b} 0 0 ${-a} ${-b}Z`} />
      <path className="left" d={`M${-a} ${-b} 0 0 0 ${a} ${-a} ${b}Z`} />
      <path className="right" d={`M0 0 ${a} ${-b} ${a} ${b} 0 ${a}Z`} />
      <path fill="url(#hatch)" stroke="none" d={`M0 0 ${a} ${-b} ${a} ${b} 0 ${a}Z`} />
    </g>
  );
}
function Edge({ right }: { right?: boolean }) {
  const points = right
    ? [
        [14, 206],
        [116, 155],
        [216, 105],
        [316, 155],
        [216, 255],
        [116, 55],
        [316, 55],
        [116, 255],
      ]
    : [
        [80, 107],
        [180, 157],
        [280, 207],
        [380, 157],
        [80, 207],
        [280, 107],
        [180, 257],
        [380, 257],
      ];
  return (
    <svg
      viewBox="0 0 400 330"
      preserveAspectRatio={right ? "xMaxYMid slice" : "xMinYMid slice"}
      className={right ? "graph east" : "graph west"}
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeWidth=".8">
        {Array.from({ length: 13 }, (_, i) => {
          const p = right ? 47 : 17;
          return (
            <path
              key={i}
              opacity=".29"
              d={`M-20 ${i * 50 + p - 210}l460 230M-20 ${i * 50 + p - 90}l460 -230`}
            />
          );
        })}
        <path
          className="wire"
          d={
            right
              ? "M-20 223 116 155 216 205 316 155 420 207M216 205V105L116 55 16 105M216 105 316 55 424 109M116 155V255L216 305"
              : "M-20 157 80 107 180 157 280 107 430 182M180 157V257L80 207 -20 257M180 157 280 207 380 157M80 107V7M280 207V307"
          }
        />
        {points.map(([x, y]) => (
          <circle key={x + ":" + y} cx={x} cy={y} r="2.8" className="joint" />
        ))}
        {right ? (
          <>
            <Cube x={316} y={55} size={28} />
            <Cube x={116} y={155} size={23} />
            <Cube x={216} y={105} size={49} solid />
            <Cube x={316} y={205} size={49} />
            <Cube x={116} y={255} size={36} />
            <Cube x={387} y={154} size={20} solid />
          </>
        ) : (
          <>
            <Cube x={80} y={107} size={49} />
            <Cube x={180} y={157} size={46} solid />
            <Cube x={280} y={107} size={27} />
            <Cube x={80} y={207} size={25} solid />
            <Cube x={280} y={253} size={38} />
            <Cube x={-20} y={257} size={49} />
          </>
        )}
      </g>
    </svg>
  );
}
export function Network() {
  return (
    <div className="network" aria-hidden="true">
      <svg width="0" height="0">
        <defs>
          <pattern
            id="hatch"
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(30)"
          >
            <path d="M0 0V4" stroke="currentColor" strokeWidth=".85" opacity=".5" />
          </pattern>
        </defs>
      </svg>
      <Edge />
      <Edge right />
    </div>
  );
}
