import { categories } from "../../backend/claimRules.ts";
const paths: Record<string, string> = {
  plus: "M5 12h14M12 5v14",
  back: "M20 12H4m7-7-7 7 7 7",
  right: "m9 5 7 7-7 7",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
  refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  exit: "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
  eye: "M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  hide: "M3 3l18 18M4 8l-2 4q6 9 14 6M9 6q7-2 13 6l-2 3",
  photo: "M3 4h18v16H3zM3 17l5-5 4 4 4-5 5 6M11 9a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
  close: "m6 6 12 12M18 6 6 18",
  check: "M4 12l5 5L20 6",
  receipt: "M5 21V3h14v18l-3-2-4 2-4-2zM9 8h6M9 12h4",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
  wallet: "M20 8H4a2 2 0 0 1 0-4h13v4M2 6v12q0 2 2 2h16V8M20 12h-5v4h5",
  "高速费": "M3 21 8 3m8 0 5 18M12 4v2m0 4v3m0 4v4",
  "停车费": "M4 4h16v16H4zM10 16V8h3a2.5 2.5 0 0 1 0 5h-3",
  "油费/电费": "M3 21h12M5 20V4h9v16M5 10h9m0 3h2q1 0 1 2v2a2 2 0 0 0 4 0V9l-4-4m1 2v3h3",
  "维修费": "M21 5l-4 4-3-3 4-4a6 6 0 0 0-8 7L3 16a3 3 0 0 0 5 5l7-7q8 1 6-9Z",
  "住宿费": "M2 5v15m20 0v-8q0-4-4-4h-6v7M2 15h20M9 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  "餐费": "M4 3v6a3 3 0 0 0 6 0V3M7 3v18M19 21V3q-5 3-5 11h5",
  "其他费用": "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Category({ name }: { name: string }) {
  return (
    <span className={"cat c" + categories.indexOf(name)}>
      <Icon name={name} size={21} />
    </span>
  );
}
export function Brand() {
  return (
    <h1>
      <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
        <rect width="36" height="36" rx="11" fill="#275afa" />
        <path fill="#fff" d="M5 26 16 9h6L12 26zm11 0 8-13 7 13h-6l-2-4-2.5 4z" />
      </svg>行途报销
    </h1>
  );
}
export function Landscape() {
  return (
    <svg
      className="land"
      viewBox="0 0 820 840"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#bcdfff" />
          <stop offset=".56" stopColor="#fff0d8" />
        </linearGradient>
        <linearGradient id="hill" x2="0" y2="1">
          <stop stopColor="#678ee5" />
          <stop offset="1" stopColor="#243c91" />
        </linearGradient>
        <linearGradient id="paint" x2="0" y2="1">
          <stop stopColor="#ff8759" />
          <stop offset="1" stopColor="#ed4329" />
        </linearGradient>
        <pattern id="ribs" width="9" height="10" patternUnits="userSpaceOnUse">
          <path d="M1 0v10" stroke="#cbd7f4" strokeWidth="2" />
        </pattern>
      </defs>
      <path fill="url(#sky)" d="M0 0h820v840H0z" />
      <circle fill="#ffb363" cx="562" cy="331" r="108" />
      <g fill="#ffffff" opacity=".78">
        <path d="M0 238h323l-61-8q-16-23-44-14-14-50-79-26-22-42-91-6L0 180zM443 288h326l-64-9q-34-34-69-14-46-25-83 13zM368 164h178l-27-5q-17-30-42-13-38-20-68 10z" />
      </g>
      <path
        fill="#aec5ef"
        d="M0 312 99 271l76 54 42-17 109 69 73-42 23 11 60-37 50 43 34-5 51 38 113-89 90 28v210H0"
      />
      <path
        fill="#7a9fed"
        d="M0 310 142 398l97-40 25 10 40-13 119 79 72-33 39 7 60-37 29 9 197-112v276H0"
      />
      <path fill="#547bdd" d="M0 405 73 370l104 52 93 29 100-27 94 29 216-57 140-58v219H0" />
      <path fill="#ffdfb2" d="M0 465h820v120H0z" />
      <path fill="url(#hill)" d="M0 361q172 113 449 145L0 590zM820 390q-85 72-323 124l323 88z" />
      <g fill="#234797">
        {Array.from({ length: 44 }, (_, i) => {
          const x = i * 20, y = 520 - 105 * Math.pow((x - 410) / 410, 2);
          return (
            <path
              key={i}
              transform={"translate(" + x + " " + y + ") scale(" + (.4 + (i * 13 % 9) / 9) + ")"}
              d="M0-58l-11 32h5L-18 4h36L6-26h5z"
            />
          );
        })}
      </g>
      <path fill="#203a80" d="M0 424q173 97 441 115L0 789zm820 0-211 98 211 155z" />
      <path fill="#101f51" d="M0 650 820 520v320H0z" />
      <path fill="#879cc6" d="M0 574q227-65 553-69 223-4 267 39v190L0 810z" />
      <path fill="#31416a" d="M0 583q214-61 553-72 195-4 267 41v146L0 782z" />
      <path
        fill="none"
        stroke="#e7ebff"
        strokeWidth="5"
        d="M-30 605Q352 500 760 525M-20 768 845 678"
      />
      <path
        fill="none"
        stroke="#fff7da"
        strokeWidth="9"
        strokeDasharray="78 63"
        d="M-90 710Q450 608 880 590"
      />
      <g transform="translate(183 481) rotate(-6)">
        <ellipse cx="211" cy="184" rx="252" ry="13" fill="#0e1c47" />
        <path fill="#101d40" d="M8 118h414v47H8z" />
        <rect width="306" height="139" y="-8" rx="5" fill="#e9efff" />
        <rect x="6" width="294" height="122" fill="url(#ribs)" />
        <path fill="#49577b" d="M0 126h306v9H0zM296-8h10v139h-10z" />
        <path fill="url(#paint)" d="M320 156V19q1-17 15-17h44q16 0 24 18l32 67v70z" />
        <path fill="#162e59" d="M338 39h62l23 49h-85z" />
        <path fill="#6ba2d2" d="M345 43h28l-28 39zm55 1 18 40h-15l-16-40z" />
        <path fill="#bd3226" d="M330 30h72l-4-8h-65zM338 98h16v6h-16zM323 126h38v7h-38z" />
        <rect x="421" y="118" width="16" height="13" rx="3" fill="#fff5b8" />
        <path stroke="#132342" strokeWidth="8" d="M412 153h29M10 151H-4" />
        {[38, 93, 266, 386].map((x) => (
          <g key={x}>
            <circle cx={x} cy="161" r="28" fill="#0c1633" />
            <circle cx={x} cy="161" r="16" fill="#a1aec9" />
            <circle cx={x} cy="161" r="8" fill="#334465" />
          </g>
        ))}
      </g>
      <path fill="#3c5991" d="M0 789 820 699v28L0 827z" />
      <g stroke="#657fae" strokeWidth="10">
        {Array.from(
          { length: 10 },
          (_, i) => <path key={i} d={"M" + i * 94 + " " + (815 - i * 11) + "v-60"} />,
        )}
      </g>
      <path stroke="#aebee0" strokeWidth="14" d="M0 763 820 673" />
      <path fill="#142956" d="m0 798 350 42H0zm820-73L309 840h511z" />
      <g stroke="#445581" strokeWidth="3" fill="none">
        <path d="M331 248q12 1 16 9 6-12 21-14m-61 29q8-2 13 5 4-9 12-9m37-48q8 0 12 6 4-7 13-8" />
      </g>
    </svg>
  );
}
