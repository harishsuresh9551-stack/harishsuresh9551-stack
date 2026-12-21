import { mkdir, writeFile } from 'node:fs/promises';

const login = 'harishsuresh9551-stack';
const token = process.env.GH_TOKEN;
const output = new URL('../../assets/activity/', import.meta.url);
const gold = '#ecca92';
const muted = '#d0aa8c';
const colors = ['#291821', '#673047', '#a74e65', '#cf825b', '#f4ce8c'];
const formatNumber = new Intl.NumberFormat('en-US');
const formatDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const monthAndYear = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });

async function github(path, body) {
  const response = await fetch(`https://api.github.com${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': `${login}-profile`,
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`GitHub ${path} returned HTTP ${response.status}`);
  const json = await response.json();
  if (json.errors?.length) throw new Error(json.errors.map(({ message }) => message).join('\n'));
  return json;
}

async function getCalendar() {
  const result = await github('/graphql', {
    query: `query($login: String!) {
      user(login: $login) {
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks { contributionDays { date weekday contributionCount } }
          }
        }
      }
    }`,
    variables: { login },
  });
  const calendar = result.data.user.contributionsCollection.contributionCalendar;
  const { weeks, totalContributions } = calendar;
  if (weeks.length < 52 || weeks.length > 54 || weeks.some(({ contributionDays }) => !contributionDays.length)) {
    throw new Error('GitHub returned an incomplete contribution calendar');
  }
  const days = weeks.flatMap(({ contributionDays }, week) => contributionDays.map(day => ({ ...day, week })));
  for (const [index, day] of days.entries()) {
    const date = new Date(day.date);
    const prior = days[index - 1];
    if (Number.isNaN(+date) || date.getUTCDay() !== day.weekday ||
      !Number.isSafeInteger(day.contributionCount) || day.contributionCount < 0 ||
      (prior && +date - +new Date(prior.date) !== 86_400_000)) {
      throw new Error(`GitHub returned an invalid contribution day at index ${index}`);
    }
  }
  if (days.reduce((total, day) => total + day.contributionCount, 0) !== totalContributions) {
    throw new Error('The daily contribution counts do not add up to GitHub’s total');
  }
  return { days, totalContributions, weekCount: weeks.length };
}

async function getRepositoryStats() {
  const repositories = [];
  for (let page = 1; ; page++) {
    const batch = await github(`/users/${login}/repos?type=owner&sort=full_name&per_page=100&page=${page}`);
    repositories.push(...batch);
    if (batch.length < 100) break;
  }
  const publicRepositories = repositories.filter(repo => repo.private === false);
  return {
    count: publicRepositories.length,
    stars: publicRepositories.reduce((total, repo) => total + repo.stargazers_count, 0),
  };
}

function panel(title, description, height, content, definitions = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 ${height}" role="img" aria-labelledby="title description">
  <title id="title">${title}</title>
  <desc id="description">${description}</desc>
  <defs>
    <linearGradient id="ground" x2="1" y2="1"><stop stop-color="#281321"/><stop offset="1" stop-color="#100a10"/></linearGradient>
    <linearGradient id="rule"><stop stop-color="#4c2837"/><stop offset=".5" stop-color="#b37f51"/><stop offset="1" stop-color="#4c2837"/></linearGradient>
    <linearGradient id="metal" x2="0" y2="1"><stop stop-color="#fff0c4"/><stop offset="1" stop-color="#c59459"/></linearGradient>${definitions ? `\n    ${definitions}` : ''}
  </defs>
  <rect x="1" y="1" width="898" height="${height - 2}" rx="16" fill="url(#ground)" stroke="url(#rule)"/>
  <g font-family="Arial, sans-serif" fill="${gold}">
${content}
  </g>
</svg>
`;
}

function statsGraphic(calendar, repositories, range) {
  const activeDays = calendar.days.filter(day => day.contributionCount > 0).length;
  const metrics = [
    ['Public repositories', repositories.count],
    ['Stars on public repositories', repositories.stars],
    ['Contributions', calendar.totalContributions],
    ['Active days', activeDays],
  ];
  const tiles = metrics.map(([label, value], index) => {
    const x = 23 + (index % 2) * 433;
    const y = 21 + Math.floor(index / 2) * 101;
    return `    <g transform="translate(${x} ${y})">
      <rect width="421" height="91" rx="10" fill="#140e15" stroke="#684038"/>
      <path d="M18 65h64" stroke="#9f613f"/>
      <text x="20" y="61" font-size="46" font-weight="700" fill="url(#metal)">${formatNumber.format(value)}</text>
      <text x="20" y="83" font-size="22" fill="${muted}">${label}</text>
      <path d="m391 19 6-6 6 6-6 6Z" fill="#c39462"/>
    </g>`;
  }).join('\n');
  const description = `${metrics.map(([label, value]) => `${label}: ${formatNumber.format(value)}`).join('. ')}. Activity period ${range}.`;
  return panel('GitHub statistics', description, 263, `${tiles}
    <text x="450" y="242" text-anchor="middle" font-size="20" fill="${muted}">Contribution period · ${range}</text>`);
}

function activityColor(count, maximum) {
  if (count === 0) return colors[0];
  return colors[Math.ceil(4 * Math.sqrt(count / maximum))];
}

function monthMarkers(days) {
  return days.filter(({ date, week }) => date.endsWith('-01') && week >= 3 && week <= 48 && Number(date.slice(5, 7)) % 2 === 1);
}

function snakeGraphic(calendar, maximum, range) {
  const { days, weekCount } = calendar;
  const pitch = 15;
  const x = week => (900 - (weekCount - 1) * pitch) / 2 + week * pitch;
  const y = day => 57 + day * pitch;
  const center = (week, day) => `${x(week)} ${y(day)}`;
  // Follow a continuous serpentine route down and up alternating weeks.
  const waypoints = [`M${center(-1, 0)}`, `H${x(0)}`];
  for (let week = 0; week < weekCount; week++) {
    waypoints.push(`V${y(week % 2 === 0 ? 6 : 0)}`, `H${x(week + 1)}`);
  }
  const route = waypoints.join('');
  const length = (7 * weekCount + 1) * pitch;
  const endOfSweep = 0.94;
  const duration = '35s';
  const tiles = days.map(({ week, weekday, contributionCount }) => {
    const position = `x="${x(week) - 6}" y="${y(weekday) - 6}" width="12" height="12" rx="2.7"`;
    const base = `    <rect ${position} fill="${colors[0]}"/>`;
    if (contributionCount === 0) return base;
    const step = 1 + week * 7 + (week % 2 === 0 ? weekday : 6 - weekday);
    const arrival = (step * pitch / length * endOfSweep).toFixed(5);
    const tile = `${position} fill="${activityColor(contributionCount, maximum)}"`;
    return `${base}
    <rect ${tile} class="still"/>
    <rect ${tile} class="motion"><animate attributeName="opacity" calcMode="discrete" values="1;.18;.18" keyTimes="0;${arrival};1" dur="${duration}" repeatCount="indefinite"/></rect>`;
  }).join('\n');
  const labels = monthMarkers(days).map(({ date, week }) => `    <text x="${x(week)}" y="32">${monthAndYear.format(new Date(date))}</text>`).join('\n');
  return panel('Contribution snake', `A gold snake sweeps through the GitHub activity grid for ${range}.`, 204, `    <g fill="${muted}" font-size="18" text-anchor="middle">
${labels}
    </g>
${tiles}
    <g class="motion">
      <path d="${route}" fill="none" stroke="#f2b872" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="29 ${length + 35}" stroke-dashoffset="29">
        <animate attributeName="stroke-dashoffset" values="29;${29 - length};${29 - length}" keyTimes="0;${endOfSweep};1" dur="${duration}" repeatCount="indefinite"/>
      </path>
      <g>
        <animateMotion path="${route}" rotate="auto" calcMode="linear" keyPoints="0;1;1" keyTimes="0;${endOfSweep};1" dur="${duration}" repeatCount="indefinite"/>
        <rect x="-7" y="-6" width="14" height="12" rx="5" fill="#ffe8ac"/>
        <path d="M3-3h1m-1 6h1" stroke="#4b2030" stroke-width="1.7" stroke-linecap="round"/>
      </g>
    </g>
    <text x="450" y="183" text-anchor="middle" font-size="20" fill="${muted}">${range}</text>`,
  `<style>.still { display: none; }
  @media (prefers-reduced-motion: reduce), print { .motion { display: none; } .still { display: inline; } }</style>`);
}

function point(x, y) {
  return `${x.toFixed(1)},${y.toFixed(1)}`;
}

function graphGraphic(calendar, maximum, range) {
  const project = (week, weekday) => [
    102 + week * (748 / (calendar.weekCount - 1)) - weekday * 8.8,
    135 + week * 0.55 + weekday * 10.8,
  ];
  // Draw from rear to front so nearer faces cover the bars behind them.
  const ordered = [...calendar.days].sort((a, b) => project(a.week, a.weekday)[1] - project(b.week, b.weekday)[1]);
  const blocks = ordered.map(({ week, weekday, contributionCount }) => {
    const [x, y] = project(week, weekday);
    const height = contributionCount > 0 ? 3 + 63 * Math.sqrt(contributionCount / maximum) : 0;
    const top = y - height;
    const back = point(x, top);
    const right = point(x + 11.5, top + 0.45);
    const front = point(x + 4.3, top + 9.3);
    const left = point(x - 7.2, top + 8.85);
    const topFace = `<polygon points="${back} ${right} ${front} ${left}" fill="${activityColor(contributionCount, maximum)}"/>`;
    if (!height) return `    ${topFace}`;
    return `    <g>
      <polygon points="${left} ${front} ${point(x + 4.3, y + 9.3)} ${point(x - 7.2, y + 8.85)}" fill="#71384c"/>
      <polygon points="${front} ${right} ${point(x + 11.5, y + 0.45)} ${point(x + 4.3, y + 9.3)}" fill="#41202e"/>
      ${topFace}
    </g>`;
  }).join('\n');
  const labels = monthMarkers(calendar.days).map(({ week, date }) => {
    const [x, y] = project(week, 0);
    return `      <path d="M${point(x, 40)}V${(y - 68).toFixed(1)}" stroke="#734658" stroke-dasharray="2 4"/><text x="${x.toFixed(1)}" y="32">${monthAndYear.format(new Date(date))}</text>`;
  }).join('\n');
  const legend = colors.map((color, index) => `<rect x="${411 + index * 16}" y="251" width="12" height="12" rx="2" fill="${color}"/>`).join('');
  return panel('3D contribution graph', `Daily GitHub contributions for ${range}. Bar height and color increase with daily activity.`, 282, `    <g fill="${muted}" font-size="18" text-anchor="middle">
${labels}
    </g>
${blocks}
    <g font-size="20" fill="${muted}">
      <text x="385" y="264" text-anchor="end">Less</text>${legend}<text x="515" y="264">More</text>
    </g>`);
}

if (!token) throw new Error('GH_TOKEN is required to read GitHub’s contribution calendar');
const [calendar, repositories] = await Promise.all([getCalendar(), getRepositoryStats()]);
const maximum = Math.max(1, ...calendar.days.map(day => day.contributionCount));
const range = `${formatDate.format(new Date(calendar.days[0].date))} – ${formatDate.format(new Date(calendar.days.at(-1).date))}`;
const graphics = {
  'stats.svg': statsGraphic(calendar, repositories, range),
  'snake.svg': snakeGraphic(calendar, maximum, range),
  'contributions-3d.svg': graphGraphic(calendar, maximum, range),
};

await mkdir(output, { recursive: true });
await Promise.all(Object.entries(graphics).map(([name, graphic]) => writeFile(new URL(name, output), graphic)));
console.log(`Rendered ${Object.keys(graphics).length} SVGs for ${range} from GitHub data.`);
