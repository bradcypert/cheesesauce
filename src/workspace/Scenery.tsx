// Drawn on the same 260 × 60 pixel grid as the horizon and water.
export function Peaks({ night }: { night: boolean }) {
  return (
    <g>
      <path
        fill={night ? "#484573" : "#77649a"}
        d="M62 43 106 9l15 14 7-6 21 26zm100 1 34-35 15 16 8-7 33 26Z"
      />
      <path
        fill={night ? "#302f59" : "#4b426f"}
        d="m106 9 3 13-4 5 15 16h16zm90 0-2 12 6 10-4 13h36zm23 9-4 15 17 11h20z"
      />
      <path
        fill={night ? "#b6bddf" : "#ffe2c7"}
        d="m89 22 17-13 12 11-8-3-1 5-4-7-7 8 2-5zm31 2 8-7 6 7-6-3-1 3-2-2zm61 1 15-16 14 15-10-5 3 7-8-10-3 7-2-3zm29 1 9-8 9 8-9-4-2 3-2-2z"
      />
    </g>
  );
}

export function Coast({ night }: { night: boolean }) {
  return (
    <>
      <path
        fill="#343052"
        d="M173 60v-3h10v-3h7v-5h6v-5h3v-6h6v-3h28v3h9v-4h18v26z"
      />
      <path
        fill="#1a192c"
        d="M182 60v-3h15v-4h6v-8h5v-5h11v3h9v-5h16v-4h9v-5h7v31zM0 42h87v3h22v4h8v4h15v4h6v3H0z"
      />
      <path
        fill="#e29265"
        d="M194 46h5v2h-5zM201 39h4v4h-4zM205 35h22v2h-22z"
      />
      {night && (
        <path fill="#ffe9ac" opacity=".19" d="M217 15 158 9v13l59-5z" />
      )}
      <path fill="#ffdfac" d="M211 19h10v8h1v6h1v2h-14v-3h1v-7h1z" />
      <path
        fill="#c65447"
        d="M210 26h12v5h-12zM211 19h10v3h-10zM210 13v-2h3V9h2V6h2v3h2v2h3v2z"
      />
      <path
        fill="#262541"
        d="M208 17h16v2h-16zM210 13h12v4h-12zM215 23h2v2h-2zM215 32h3v3h-3z"
      />
      <path fill="#fff6ac" d="M212 14h3v3h-3zm5 0h3v3h-3z" />
      <path
        fill="#f8d293"
        d="M168 47h6v-8zm7 0h3l-3-5zM169 51h6v1h-6zm10 2h5v1h-5z"
      />
      <path
        fill="#25213a"
        d="M167 48h13l-3 2h-8zM122 12h3v1h2v-1h3v1h-2v1h-4v-1h-2zm11 4h2v1h2v-1h2v1h-2v1h-2v-1h-2z"
      />
    </>
  );
}

const towers = [
  [181, 33, 9],
  [190, 23, 10],
  [200, 30, 7],
  [207, 15, 10],
  [217, 27, 8],
  [225, 22, 7],
  [232, 9, 12],
  [244, 18, 8],
  [252, 25, 8],
];
export function City({ night }: { night: boolean }) {
  return (
    <>
      <path
        fill="#403963"
        d="M0 44V21h97v10h6v-7h7v10h5v-5h9v7h4v-4h9v8h4v4zm163 0v-7h7v-8h5v6h3V23h7v5h8V16h4v10h7v-8h12v18h3V16h3v8h9v-8h17v15h12v13Z"
      />
      <path fill="#24233f" d="M209 15v-3h2V6h1v6h3v3zm25-6V7h3V2h1v5h4v2z" />
      {towers.map(([x, y, w], i) => (
        <g key={x}>
          <rect
            x={x}
            y={y}
            width={w}
            height={45 - y}
            fill={i % 2 ? "#28243e" : "#19192e"}
          />
          <rect x={x} y={y} width={2} height={44 - y} fill="#66577e" />
          {Array.from({ length: Math.floor((44 - y) / 3) }, (_, j) => (
            <path
              key={j}
              fill={(i + j) % 4 ? "#ffbf69" : "#bdaeff"}
              opacity={night ? 1 : 0.65}
              d={`M${x + 3} ${y + 2 + j * 3}h${(j * i + j) % 3 ? 1 : w - 5}v1h-${(j * i + j) % 3 ? 1 : w - 5}z`}
            />
          ))}
          <path
            fill="#9a7c9d"
            opacity=".5"
            d={`M${x + 1} 46h${w - 3}v1h-${w - 3}zm1 3h3v1h-3zm-1 3h4v1h-4z`}
          />
        </g>
      ))}
      <path
        fill="none"
        stroke="#2c2746"
        d="M74 42q26 0 42-17 22 29 62 5 11 10 36 11"
      />
      <path
        fill="#211d34"
        d="M0 41h224v2H0zM114 24h4v23h-4zm62 5h4v18h-4zM0 43h107v4h-7v4h19v5h13v4H0zm260 3h-15v4h-17v4h-25v3h-19v3h76z"
      />
      <path
        fill="#ffe2a1"
        d="M115 23h2v2h-2zm62 5h2v2h-2zm34-23h1v1h-1zm26-4h1v1h-1z"
      />
      {Array.from({ length: 17 }, (_, j) => (
        <rect
          key={j}
          x={102 + j * 6}
          y={40}
          width={2}
          height={1}
          fill="#ffcc80"
        />
      ))}
    </>
  );
}
