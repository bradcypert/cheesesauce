import { Coast, City, Peaks } from "./Scenery";
import { memo, useEffect, useId, useState } from "react";
import {
  phaseAt,
  projectMark,
  type Phase,
  landscapeFor,
  type Landscape,
} from "./scene";

export function ProjectMark({ id }: { id: string }) {
  const { path, color } = projectMark(id);
  return (
    <svg
      width="16"
      height="16"
      aria-hidden="true"
      viewBox="0 0 5 5"
      shapeRendering="crispEdges"
      className="project-mark"
    >
      <path d={path} fill={color} />
    </svg>
  );
}

const palettes = {
  Dawn: {
    top: "#373355",
    sky: "#946791",
    cloud: "#ffb394",
    haze: "#ffbe99",
    light: "#ffe3aa",
    ridge: "#a47790",
    lake: "#866f99",
    water: "#e6a492",
  },
  Day: {
    top: "#27446e",
    sky: "#558dc1",
    cloud: "#c1d9eb",
    haze: "#89c5da",
    light: "#ffebc7",
    ridge: "#577ca1",
    lake: "#4d83ac",
    water: "#8ac5dc",
  },
  Dusk: {
    top: "#28283f",
    sky: "#745b91",
    cloud: "#e7a8a2",
    haze: "#e78c88",
    light: "#ffd280",
    ridge: "#926792",
    lake: "#6b6094",
    water: "#d0889c",
  },
  Night: {
    top: "#161932",
    sky: "#283665",
    cloud: "#525589",
    haze: "#575891",
    light: "#a190bb",
    ridge: "#3e4277",
    lake: "#323969",
    water: "#60679e",
  },
};

// Only the small header scene follows local time. The workspace stays dark.
export const Horizon = memo(function Horizon({
  project,
  phase,
  landscape = landscapeFor(project),
}: {
  landscape?: Landscape;
  project?: string;
  phase?: Phase;
}) {
  const [now, set] = useState(() => phaseAt(new Date().getHours()));
  useEffect(() => {
    if (phase) return;
    const timer = setInterval(() => set(phaseAt(new Date().getHours())), 60000);
    return () => clearInterval(timer);
  }, [phase]);
  const id = useId();
  const current = phase ?? now;
  const night = current === "Night",
    day = current === "Day";
  const palette = palettes[current];
  const near = night
    ? "#252647"
    : ["#392f60", "#283a62", "#3c3056"][
        (project
          ? [...project].reduce((a, c) => a + c.codePointAt(0)!, 0)
          : 0) % 3
      ];
  const light = night ? "#cfdeff" : "#ffb95d";
  return (
    <svg
      className="horizon"
      data-landscape={landscape}
      aria-hidden="true"
      viewBox="0 0 260 60"
      preserveAspectRatio="xMaxYMax slice"
      shapeRendering="crispEdges"
    >
      <defs>
        <linearGradient id={id + "-dusk"} x2="0" y2="1">
          <stop stopColor={palette.top} />
          <stop offset=".38" stopColor={palette.sky} />
          <stop offset=".63" stopColor={palette.haze} />
          <stop offset=".79" stopColor={palette.light} />
        </linearGradient>
        <radialGradient id={id + "-afterglow"}>
          <stop stopColor={light} />
          <stop offset="1" stopColor={light} stopOpacity="0" />
        </radialGradient>
        <path
          id={id + "-pine"}
          d="M0 0h1v3h1v2h1v1H2v2h2v2H2v1h1v1h2v2H1v3H0v-3h-4v-2h2v-1h1v-1h-2V8h2V6h-1V5h1V3h1Z"
        />
        <path id={id + "-spark"} d="M0 0h1v2h2v1H1v2H0V3h-2V2h2Z" />
      </defs>
      <path fill={"url(#" + id + "-dusk)"} d="M0 0h260v60H0z" />
      <g transform={night || day ? "translate(0 -13)" : undefined}>
        <ellipse
          fill={"url(#" + id + "-afterglow)"}
          cx="152"
          cy="38"
          rx="52"
          ry="27"
        />
        <path
          fill={night ? "#dceaff" : "#fff0cb"}
          d="M148 22h8v1h2v1h2v2h1v2h1v8h-1v2h-2v2h-14v-2h-2v-2h-1v-8h1v-2h1v-2h2v-1h2Z"
        />
        {night && (
          <path
            fill={palette.sky}
            d="M148 22h8v1h2v1h2v2h1v2h1v7h-6v-1h-3v-2h-2v-2h-2v-4h-1Z"
          />
        )}
      </g>
      <g fill="#fae2bb" opacity={day ? 0 : 1}>
        <path d="M89 10h1v1h-1zM115 17h1v1h-1zM134 5h1v1h-1zM151 14h1v1h-1zM164 6h1v1h-1zM192 16h1v1h-1zM206 9h1v1h-1zM236 8h1v1h-1zM252 16h1v1h-1zM179 17h1v1h-1z" />
        <use href={"#" + id + "-spark"} x="177" y="8" />
        <use href={"#" + id + "-spark"} x="105" y="5" />
      </g>
      <path
        className="scene-clouds"
        fill={palette.cloud}
        d="M69 20h26v-2h18v2h11v1H69zM128 26h17v1h-17zM158 31h34v1h-34zM167 24h15v-2h6v1h9v2h-30zM214 14h11v-2h12v2h11v1h-34z"
      />
      <path
        fill={palette.ridge}
        d="M0 24h93v4h11v-3h7v3h5v2h4v3h5v2h6v-3h4v2h4v2h5v2h8v2h7v-3h4v-1h4v-2h4v-3h4v-3h3v2h3v2h5v2h7v-3h9v-4h58v21H0z"
      />
      <path
        fill={near}
        d="M0 25h58v-4h10v-4h7v4h6v3h7v4h5v-3h4v-2h3v3h4v3h4v2h3v2h5v3h8v3h6v2h7v2h9v3H0zM163 44h7v-3h4v-2h6v-3h5v-2h5v-3h5v-3h4v-2h5v-3h4v2h8v3h9v-5h5v-3h5v-2h4v-4h6v3h7v4h8v26h-97Z"
      />
      {landscape === "Peaks" && <Peaks night={night} />}
      <path fill={palette.lake} d="M0 44h260v16H0z" />
      <path
        fill={palette.water}
        d="M107 44h85v2h-85zM120 47h42v1h-42zM154 49h24v1h-24zM128 52h20v1h-20zM141 55h39v1h-39z"
      />
      <path
        fill={night ? "#c7d7ff" : "#ffd797"}
        d="M141 44h24v1h-24zM146 46h12v1h-12zM142 48h12v1h-12zM151 50h8v1h-8zM148 52h7v1h-7zM142 54h8v1h-8zM152 57h7v1h-7z"
      />
      {landscape === "City" ? (
        <City night={night} />
      ) : landscape === "Coast" ? (
        <Coast night={night} />
      ) : (
        <>
          <g fill="#29263f">
            <path d="M0 32h78v3h15v2h8v3h9v2h9v2h6v2H0Z M172 46v-2h10v-3h8v-2h16v-3h54v10z" />
            {[
              76, 83, 90, 99, 104, 110, 185, 191, 195, 206, 219, 225, 232, 240,
            ].map((x, i) => (
              <use
                key={x}
                href={"#" + id + "-pine"}
                transform={`translate(${x} ${i % 3 === 0 ? 31 : 35}) scale(.62)`}
              />
            ))}
          </g>
          <path
            fill="#39315a"
            d="M95 49h38v1H95zM100 51h16v1h-16zM109 55h23v1h-23zM162 53h20v1h-20zM172 48h34v1h-34zM132 58h21v1h-21z"
          />
          <path
            fill="#191925"
            d="M0 43h84v2h8v2h10v2h7v3h10v2h6v3h11v3H0zM158 60v-2h10v-2h10v-3h10v-2h-7v-2h6v-2h8v-2h22v-2h26v-3h17v20Z"
          />
          <g fill="#171824">
            {[69, 81, 85, 95, 103, 198, 230, 239, 247, 256].map((x, i) => {
              const size = [2, 1.3, 1.6, 1, 0.75, 0.82, 1.25, 1.8, 1.42, 2.45][
                i
              ];
              return (
                <use
                  key={x}
                  href={"#" + id + "-pine"}
                  transform={`translate(${x} ${49 - 17 * size}) scale(${size})`}
                />
              );
            })}
          </g>
          <g className="cabin-smoke" fill="#ddd0e0" opacity=".65">
            <path d="M218 28v-3h2v-2h3v-2h2v3h-3v2h-2v2zM226 19h3v1h-3z" />
          </g>
          <path
            fill="#171523"
            d="M201 45V34h-2v-1h2v-2h2v-2h2v-2h2v-2h11v2h3v3h2v3h2v2h-2v11z"
          />
          <path
            fill="#b85d42"
            d="M203 43v-9h2v-2h2v-2h2v2h2v2h2v9zM214 36h8v7h-8z"
          />
          <path
            fill="#ed9960"
            d="M201 33v-2h2v-2h2v-2h2v-1h11v2h2v2h2v2h2v2h-11v-2h-2v-2h-2v-2h-2v2h-2v2h-2v1z"
          />
          <path
            fill="#512c3c"
            d="M212 29h7v1h-7zM215 32h7v1h-7zM217 25h3v5h-3zM206 36h4v8h-4z"
          />
          <path
            fill={day ? "#cddcff" : "#ffec93"}
            d="M207 32h2v2h-2zM207 37h2v6h-2zM215 37h2v3h-2zM218 37h2v3h-2zM203 37h2v3h-2z"
          />
          <path
            fill="#eb995b"
            d="M205 44h6v1h-6zM201 46h7v1h-7zM196 48h6v1h-6zM192 52h4v1h-4zM191 55h2v1h-2z"
          />
        </>
      )}
    </svg>
  );
});
