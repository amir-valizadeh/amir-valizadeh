import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.argv[2] || 'dist-assets';
const TOKEN = process.env.GITHUB_TOKEN || '';
const OSS_USER = 'amir-valizadeh';
const WORK_USER = 'amir-valizadeh-work';

if (!TOKEN) {
  throw new Error('GITHUB_TOKEN is required to query GitHub GraphQL contributionCalendar');
}

const QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
  }
}`;

async function fetchCalendar(login) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
      'User-Agent': 'amir-valizadeh-profile-heatmap',
    },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
  });
  if (!res.ok) {
    throw new Error(`GraphQL failed for ${login}: HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GraphQL error for ${login}: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  const cal = json.data?.user?.contributionsCollection?.contributionCalendar;
  if (!cal) {
    throw new Error(`No contributionCalendar returned for ${login}`);
  }
  return cal;
}

function levelOf(count) {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  if (count <= 9) return 3;
  return 4;
}

function buildHeatmapSvg(theme, weeks, totals) {
  const isDark = theme === 'dark';
  const palette = isDark
    ? {
        bg: '#0d1117',
        border: '#30363d',
        text: '#e6edf3',
        muted: '#8b949e',
        empty: '#161b22',
        oss: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'],
        work: ['#161b22', '#0c2d6b', '#1158c7', '#388bfd', '#79c0ff'],
        both: ['#161b22', '#0b4f4a', '#0f766e', '#14b8a6', '#5eead4'],
      }
    : {
        bg: '#ffffff',
        border: '#d0d7de',
        text: '#1f2328',
        muted: '#57606a',
        empty: '#ebedf0',
        oss: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'],
        work: ['#ebedf0', '#b6e3ff', '#54aeff', '#0969da', '#0550ae'],
        both: ['#ebedf0', '#99f6e4', '#2dd4bf', '#0d9488', '#115e59'],
      };

  const cell = 11;
  const gap = 3;
  const step = cell + gap;
  const startX = 24;
  const startY = 44;

  const rects = [];
  const monthLabels = [];
  let lastMonth = -1;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  weeks.forEach((week, wi) => {
    const x = startX + wi * step;
    const firstDay = week[0];
    if (firstDay) {
      const m = Number(firstDay.date.slice(5, 7)) - 1;
      if (m !== lastMonth && wi > 0 && wi < weeks.length - 1) {
        monthLabels.push(`<text x="${x}" y="${startY - 8}" font-size="10" fill="${palette.muted}">${MONTHS[m]}</text>`);
        lastMonth = m;
      } else if (lastMonth === -1) {
        lastMonth = m;
      }
    }

    week.forEach((day, di) => {
      const y = startY + di * step;
      const total = day.oss + day.work;
      const lvl = levelOf(total);
      let fill = palette.empty;
      if (lvl > 0) {
        if (day.oss > 0 && day.work > 0) fill = palette.both[lvl];
        else if (day.work > 0) fill = palette.work[lvl];
        else fill = palette.oss[lvl];
      }
      const title = `${day.date}: ${day.oss} oss, ${day.work} work`;
      rects.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${fill}"><title>${title}</title></rect>`);
    });
  });

  const gridWidth = weeks.length * step - gap;
  const width = Math.max(780, startX * 2 + gridWidth);
  const height = 166;
  const totalAll = totals.oss + totals.work;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Combined GitHub contributions for ${OSS_USER} and ${WORK_USER}">
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="12" fill="${palette.bg}" stroke="${palette.border}"/>
  <g font-family="ui-monospace, SFMono-Regular, SF Mono, Menlo, Consolas, Liberation Mono, monospace">
    <text x="24" y="24" font-size="12" font-weight="600" fill="${palette.text}">${totalAll.toLocaleString('en-US')} contributions <tspan font-weight="400" fill="${palette.muted}">in the last year</tspan></text>
    <text x="${width - 24}" y="24" font-size="11" text-anchor="end" fill="${palette.muted}">
      <tspan fill="${palette.oss[3]}">●</tspan> oss (${totals.oss}) · <tspan fill="${palette.work[3]}">●</tspan> work (${totals.work}) · <tspan fill="${palette.both[3]}">●</tspan> both
    </text>
    ${monthLabels.join('\n    ')}
    ${rects.join('\n    ')}
    <text x="24" y="${height - 12}" font-size="10" fill="${palette.muted}">@${OSS_USER} + @${WORK_USER}</text>
  </g>
</svg>
`;
}

const [ossCal, workCal] = await Promise.all([fetchCalendar(OSS_USER), fetchCalendar(WORK_USER)]);

const workByDate = new Map();
for (const week of workCal.weeks) {
  for (const day of week.contributionDays) {
    workByDate.set(day.date, day.contributionCount);
  }
}

const mergedWeeks = ossCal.weeks.map((week) =>
  week.contributionDays.map((day) => ({
    date: day.date,
    oss: day.contributionCount,
    work: workByDate.get(day.date) || 0,
  }))
);

const totals = {
  oss: ossCal.totalContributions,
  work: workCal.totalContributions,
};

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const theme of ['dark', 'light']) {
  const svg = buildHeatmapSvg(theme, mergedWeeks, totals);
  const outPath = path.join(OUT_DIR, `${theme}-heatmap.svg`);
  fs.writeFileSync(outPath, svg, 'utf8');
  console.log(`Wrote ${outPath} (${(svg.length / 1024).toFixed(1)} KB)`);
}
