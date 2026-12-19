// Rebuild the offline profile portraits with node mobile/scripts/student-avatars.cjs.
// Sharp is part of the existing server development toolchain, never the mobile bundle.
const sharp = require("../../server/node_modules/sharp");
const fs = require("node:fs");
const path = require("node:path");
const tones = ["#f9c99d", "#e8a56e", "#bd7447", "#8b4b32", "#5c3229"];
const backgrounds = ["#ef9c67", "#9ecec2", "#e5acaf", "#8ebfdf", "#efcd73", "#adc088"];
const outfits = ["#24505a", "#a4343e", "#fef6e9", "#2a334b", "#975025", "#372a32", "#315695", "#305e48"];
const moods = ["Creative", "Focused", "Sporty", "Easygoing", "Bold"];
const rows = [
  // name, hair, skin, accessory, outfit, expression
  ["Amara", "puff", 3, "gold", "tee", 0],
  ["Tobi", "fade", 4, "glasses", "collar", 1],
  ["Bisi", "braids", 2, "phones", "hood", 2],
  ["Alex", "wave", 0, "", "tee", 3],
  ["Mimi", "bob", 1, "round", "blazer", 4],
  ["Ken", "locks", 3, "shades", "hood", 4],
  ["Zara", "scarf", 4, "round", "hood", 1],
  ["Noah", "cap", 1, "", "tee", 2],
  ["Jade", "curls", 0, "gold", "tee", 3],
  ["Femi", "fro", 2, "phones", "tee", 0],
  ["Rose", "bun", 1, "round", "blazer", 1],
  ["Dayo", "curl", 3, "beard", "tee", 3],
  ["Lola", "twins", 4, "phones", "hood", 0],
  ["Leo", "wave", 0, "glasses", "collar", 1],
  ["Sade", "locks", 3, "gold", "blazer", 4],
  ["Bayo", "fade", 2, "phones", "hood", 2],
  ["Tess", "cap", 0, "gold", "hood", 2],
  ["Ife", "twist", 4, "round", "tee", 0],
  ["Ada", "fro", 2, "round", "tee", 3],
  ["Remi", "cap", 1, "shades", "tee", 4],
  ["Nneka", "bob", 4, "gold", "collar", 0],
  ["Daniel", "curl", 0, "round", "blazer", 1],
  ["Iman", "scarf", 2, "", "tee", 3],
  ["Chidi", "fade", 3, "beard", "blazer", 4],
  ["Kiki", "braids", 3, "gold", "hood", 2],
  ["Andre", "locks", 1, "glasses", "hood", 0],
  ["Lina", "wave", 0, "phones", "tee", 4],
  ["Dami", "fro", 4, "", "collar", 3],
  ["Efe", "twins", 1, "glasses", "blazer", 1],
  ["Sam", "twist", 2, "", "hood", 2],
];
function portrait([name, hair, tone, extra, style, mood], i) {
  const female = i % 2 === 0;
  const bg = backgrounds[i % 6],
    ink = "#211922",
    skin = tones[tone],
    shade = "#5c201d",
    cloth = outfits[(i * 3 + 4) % 8];
  const locks = tone < 2 && i % 3 === 0 ? "#693524" : i % 6 === 4 ? "#3d2230" : "#201b25";
  const accent = ["#d9804d", "#2c756f", "#ab3945", "#275880", "#bb551e"][mood];
  const path = (d, fill = ink, other = "") => `<path d="${d}" fill="${fill}" ${other}/>`;
  const line = (d, c = ink, w = 1.5, opacity = 1) =>
    path(d, "none", `stroke="${c}" stroke-width="${w}" opacity="${opacity}"`);
  const circle = (x, y, r, c = ink, other = "") =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" ${other}/>`;
  const cloud = (x, y, r, n) =>
    circle(x, y, r, locks) +
    Array.from({ length: n }, (_, j) => {
      const a = (2 * Math.PI * j) / n;
      return circle(x + r * Math.sin(a), y + r * Math.cos(a), r * (0.25 + (j % 3) / 26), locks);
    }).join("");
  const both = (fn) =>
    [1, -1]
      .map((sign) => `<g transform="translate(60,0) scale(${sign} 1) translate(-60 0)">${fn()}</g>`)
      .join("");
  const braid = both(() =>
    Array.from({ length: 3 }, (_, k) => {
      const x = 31 + k * 5;
      return (
        line(`M${x} 48q-4 19 ${k - 3} 43`, locks, 6) +
        line(`M${x} 48q-4 19 ${k - 3} 43`, "#675061", 1, 0.45) +
        line(`M${x + k - 3} 84v4`, "#f5b549", 4)
      );
    }).join(""),
  );
  const tail =
    hair === "scarf"
      ? path("M24 90Q32 79 27 55C22 1 96 2 93 55Q88 74 98 93L60 113Z", accent)
      : hair === "braids"
        ? braid
        : hair === "curls"
          ? cloud(37, 63, 19, 12) + cloud(82, 63, 19, 12)
          : hair === "bob" || (hair === "locks" && female) || (hair === "wave" && female)
            ? path("M28 39Q33 10 61 14Q96 9 93 59L99 88Q59 96 21 86Z", locks)
            : hair === "puff"
              ? cloud(66, 22, 17, 12)
              : hair === "twins"
                ? cloud(32, 28, 13, 12) + cloud(88, 28, 13, 12)
                : hair === "bun"
                  ? circle(59, 21, 16, locks) + line("M48 27Q61 20 72 27", accent, 4)
                  : hair === "fro"
                    ? cloud(60, 45, 30, 17)
                    : "";
  const top =
    {
      wave:
        path(
          "M32 54Q19 33 38 24Q47 10 72 17Q90 19 93 38Q98 43 101 41Q98 53 77 47Q57 42 53 33Q33 37 35 55Z",
          locks,
        ) + line("M38 29Q52 17 75 24", "#fff", 3, 0.12),
      cap:
        path("M31 43Q32 14 60 15Q89 15 91 43Q54 36 31 43", accent) +
        path("M28 43Q71 31 99 45L99 49Q53 41 29 47Z", cloth) +
        line("M60 17Q47 21 45 39", "#fff", 1.4, 0.42) +
        circle(60, 16, 3, cloth),
      fade:
        path("M33 53Q21 14 60 17Q96 14 87 53L82 36Q60 39 38 36Z", locks) +
        line("M38 32L46 28", "#fff", 1.5, 0.52),
      bob:
        path("M32 61Q18 35 41 21Q75 0 90 41L87 65Q78 52 71 32Q54 51 35 50Z", locks) +
        line("M35 40Q45 25 65 23", "#fff", 2.5, 0.15),
      scarf: path("M31 62C17 2 101 0 90 59L83 46Q76 32 60 32Q43 32 36 50Z", accent),
      locks: Array.from({ length: 10 }, (_, j) =>
        line(
          `M${47 + j * 2.8} 25Q${29 + j * 5.5} 29 ${27 + j * 6.7} ${44 + 6 * Math.cos(j * 1.4)}`,
          locks,
          7,
        ),
      ).join(""),
      twist: Array.from({ length: 10 }, (_, j) =>
        line(`M${35 + j * 5.1} ${35 + 3 * Math.cos(j)}l-3 -10 6 -5`, locks, 7),
      ).join(""),
      braids: Array.from({ length: 8 }, (_, j) =>
        line(
          `M${60 + (j - 4) * 3} 23Q${24 + j * 10} 23 ${30 + j * 8.5} ${33 + Math.abs(j - 4) * 3}`,
          locks,
          5,
        ),
      ).join(""),
    }[hair] ||
    (["fro", "curls", "curl"].includes(hair)
      ? Array.from({ length: 8 }, (_, j) =>
          circle(35 + j * 7, 36 - Math.sin((j / 7) * Math.PI) * 9, 7 + (j % 2) * 3, locks),
        ).join("")
      : path("M32 51Q21 17 60 18Q99 17 88 53Q69 34 60 31Q42 41 32 51Z", locks));
  const shoulders =
    path("M8 125Q11 98 33 94L51 87H69L87 94Q109 98 112 125Z", cloth) +
    both(() => line("M26 106L24 121", ink, 2, 0.2)) +
    path("M49 73L71 73L72 91Q60 104 48 91Z", skin) +
    path("M49 73L71 73L71 86Q61 92 49 84Z", shade, 'opacity=".25"');
  const shirt =
    style === "hood"
      ? path("M33 94Q21 76 45 86L60 98L76 86Q99 79 87 96L59 107Z", cloth) +
        line("M32 91L58 105L87 89", ink, 2, 0.27) +
        both(() => line("M52 103L51 116", "#fff", 1.6, 0.7))
      : style === "tee"
        ? line("M45 90Q60 105 75 90", ink, 2.2, 0.24)
        : both(() => path("M47 85L60 97L48 104L39 93Z", "#fff8ed")) +
          line("M60 98V122", ink, 1, 0.34) +
          (style === "blazer" ? both(() => path("M40 91L49 123H60L45 90Z", ink, 'opacity=".45"')) : "");
  const face = path(
    female
      ? "M33 50Q32 22 60 23Q88 22 87 50L84 66Q81 80 65 85Q60 87 55 85Q39 80 36 66Z"
      : "M32 48Q31 23 60 23Q89 23 88 48L84 69Q83 77 67 84Q60 87 53 84Q37 77 36 69Z",
    skin,
  );
  const eyes = both(
    () =>
      line(mood === 4 ? "M40 49Q44 46 52 50" : "M40 50Q46 46 52 49", locks, 2.3) +
      (mood === 3
        ? line("M41 57Q46 52 51 57", ink, 2)
        : path("M40 57Q46 50 52 56Q47 64 40 57", "#fff7e8") +
          circle(47, 56.8, 3.1) +
          circle(48, 55.8, 0.95, "#fff") +
          line("M40 57Q46 51 52 56", ink, 1.25)) +
      line("M39 64L45 65", "#d24a45", 2.7, 0.28),
  );
  const mouth =
    mood === 0 || mood === 3
      ? path("M51 71Q60 73 69 71Q65 82 56 78Q53 77 51 71Z", "#712d2d") +
        path("M53 72Q60 73 67 72Q60 79 53 72Z", "#fff")
      : line(
          mood === 4 ? "M54 73Q62 75 67 70" : mood === 1 ? "M55 73Q60 74 65 73" : "M53 71Q60 77 67 71",
          "#582725",
          1.8,
        );
  const beard =
    extra === "beard"
      ? path("M34 57Q46 91 59 75Q74 90 86 57Q85 89 60 89Q36 89 34 57Z", locks) +
        line("M53 70Q60 66 67 70", locks, 3)
      : "";
  const frames =
    extra === "round" || extra === "glasses" || extra === "shades"
      ? line("M56 55Q60 53 64 55", ink, 1.9) +
        both(
          () =>
            line("M36 54L32 53", ink, 2) +
            (extra === "round"
              ? circle(46, 56, 10, "none", 'stroke="#231923" stroke-width="2"')
              : path(
                  "M36 52Q46 50 56 52Q57 64 46 64Q36 64 36 52Z",
                  extra === "shades" ? ink : "none",
                  'stroke="#211922" stroke-width="2.1"',
                )),
        )
      : "";
  const accessory =
    extra === "phones"
      ? line("M28 59C20 4 100 4 92 59", "#35303d", 4) +
        both(() => line("M28 55V67", "#181724", 11) + line("M26 55V65", accent, 5))
      : extra === "gold"
        ? both(() => circle(31, 67, 4, "none", 'stroke="#ffd473" stroke-width="2"'))
        : "";
  const wrap =
    hair === "scarf"
      ? path("M31 38Q32 80 60 86Q91 74 89 38L97 81L79 110L36 99L24 74Z", accent) +
        line("M39 82L79 99Q89 84 88 81", ink, 2, 0.26)
      : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="768" viewBox="0 0 120 120" stroke-linejoin="round" stroke-linecap="round">
  <rect width="120" height="120" fill="${bg}"/>${circle(84, 32, 65, "white", 'opacity=".11"')}
  ${tail}${shoulders}${shirt}<g transform="rotate(${[0, -4, 5, -2][i % 4]} 60 65)">
  ${circle(60, 46, 30, locks)}${both(() => circle(33, 58, 7, skin) + circle(33, 58, 3, shade, 'opacity=".27"'))}
  ${face}${top}${eyes}${line("M59 57L57 65L61 66", shade, 1.4, 0.54)}${mouth}${beard}${frames}${accessory}</g>${wrap}</svg>`;
}
async function build() {
  const records = [];
  for (const [index, row] of rows.entries()) {
    const id = index + 1;
    const png = await sharp(Buffer.from(portrait(row, index)))
      .resize(256)
      .png({ palette: true, quality: 93 })
      .toBuffer();
    records.push(
      `  { id: ${id}, name: "${row[0]}", gender: "${index % 2 ? "Male" : "Female"}", tone: "${["Light", "Warm", "Tan", "Brown", "Deep"][row[2]]}", personality: "${moods[row[5]]}", source: {uri:"data:image/png;base64,${png.toString("base64")}"} },`,
    );
  }
  // Optional hand-picked portraits come after the stable generated IDs.
  const ink = fs.readFileSync(path.resolve(__dirname, "../assets/avatars/ink.png"));
  records.push(`  { id: 31, name: "Ink", gender: "Male", tone: "Brown", personality: "Calm", source: {uri:"data:image/png;base64,${ink.toString("base64")}"} },`);
  fs.writeFileSync(
    path.resolve(__dirname, "../src/lib/student-portraits.ts"),
    "// Generated by scripts/student-avatars.cjs. Keep existing IDs stable.\nexport const portraits = [\n" +
      records.join("\n") +
      "\n] as const;\n",
  );
}
build().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
