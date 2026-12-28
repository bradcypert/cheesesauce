import { useId } from "react";
export function Logo() {
  return (
    <svg width="30" height="29" viewBox="0 0 32 30" aria-hidden="true">
      <path
        fill="#ffca57"
        d="M2 12 20 2q8 2 10 10v5q-5 2 0 6v4H2v-6q6-3 0-5Z"
      />
      <path fill="#fff19a" d="M2 12 20 2q8 2 10 10Z" />
      <path fill="#ed912f" d="M2 25h28v2H2z" />
      <ellipse cx="19" cy="8" rx="3" ry="1.6" fill="#f8ae39" />
      <circle cx="12" cy="21" r="3" fill="#d77b2e" />
      <circle cx="22" cy="17" r="2" fill="#d77b2e" />
    </svg>
  );
}
export function Mascot({
  mood = "welcome",
}: {
  mood?: "welcome" | "empty" | "complete";
}) {
  const dots = useId();
  return (
    <svg
      className="mascot"
      data-mood={mood}
      viewBox="0 0 204 108"
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <defs>
        <pattern id={dots} width="8" height="8" patternUnits="userSpaceOnUse">
          <path d="M0 0h2v2H0z" fill="#444553" />
        </pattern>
      </defs>
      <path fill={`url(#${dots})`} d="M30 20h144v68H30z" />
      <path fill="#101117" d="M43 93h116v6H43z" />
      <path
        fill="#0c0d15"
        d="M61 13h8V9h63v4h8v5h4v55h-4v6h-8v3h13v4h7v5h4v5H48v-5h4v-5h6v-4h16v-4H61v-5h-5V18h5z"
      />
      <path
        fill="#c97239"
        d="M65 17h67v3h7v51h-5v4h-12v8H83v-8H64v-4h-4V21h5z"
      />
      <path fill="#f7ab3f" d="M65 14h64v4h5v52h-5v4H65v-4h-5V19h5z" />
      <path fill="#ffdb68" d="M65 14h62v4h4v45h-4v5H65v-4h-5V19h5z" />
      <path fill="#fff29d" d="M65 14h62v4H65v6h-5v-6h5z" />
      <path fill="#ce8138" d="M71 22h49v4h4v33h-4v4H71v-4h-4V26h4z" />
      <path fill="#262639" d="M72 24h48v4h3v28h-4v4H72v-4h-3V28h3z" />
      <path fill="#45415c" d="M72 27h34l-4 4H75v6h-4z" />
      <path
        fill={mood === "complete" ? "#93dfc2" : "#ffdf73"}
        d={
          mood === "complete"
            ? "M80 42h5v4h5v4h4v-4h4v-4h4v-4h4v-4h6v6h-4v4h-4v4h-4v4h-4v4H88v-4h-4v-4h-4z"
            : mood === "empty"
              ? "M79 41h10v4H79zM103 41h10v4h-10zM92 48h8v3h-8z"
              : "M80 35h5v4h5v4h4v4h-4v4h-5v4h-5v-5h4v-4h4v-2h-4v-4h-4zM96 50h15v5H96z"
        }
      />
      <path
        fill="#8e522f"
        d="M133 27h6v6h-6zM135 51h4v5h-4zM112 68h11v3h-11zM90 76h23v4H90z"
      />
      <path fill="#ffd969" d="M84 75h5v7h-5zM60 85h80v3h5v4H54v-4h6z" />
      <path fill="#bea0ef" d="M59 84h81v4h6v4H54v-4h5z" />
      <path
        fill="#78739f"
        d="M54 92h94v3H54zM62 87h8v2h-8zm12 0h8v2h-8zm12 0h19v2H86zm24 0h9v2h-9zm13 0h10v2h-10z"
      />
      <path
        fill="#ae9be5"
        d="M144 63h14v-6h5V45h-5v-5h-9v-4h11v4h6v19h-4v7h-18z"
      />
      <path
        fill="#fcd976"
        d="M33 30h4v7h6v4h-6v7h-4v-7h-6v-4h6zm124-20h3v5h5v3h-5v6h-3v-6h-6v-3h6z"
      />
      <path
        fill="#b89af5"
        d="M171 68h4v5h5v4h-5v5h-4v-5h-5v-4h5zM40 70h5v5h-5zM19 55h3v3h-3zm163-24h4v4h-4z"
      />
    </svg>
  );
}

export function FeatureFinish() {
  return (
    <div className="feature-finish" role="status">
      <Mascot mood="complete" />
      All pull requests merged
    </div>
  );
}
