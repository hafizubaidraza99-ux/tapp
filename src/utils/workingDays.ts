/**
 * Unified parser & formatter for teacher/school working_days across all formats:
 * - Numeric ISO 1-7 (Mon=1 .. Sun=7)
 * - Numeric JS/PG DOW 0-6 (Sun=0, Mon=1 .. Sat=6)
 * - Short names (Mon, Tue, Wed, Thu, Fri, Sat, Sun) & variants (Tues, Thur, Thurs, Weds)
 * - Full names (Monday, Tuesday, ..., Saturday, Sunday)
 * - JSON arrays ("[1,2,3,4,5,6]", '["Mon","Sat"]'), PG array literals ("{1,2,3,4,5,6}")
 * - Ranges ("1-6", "Mon-Sat", "Monday - Saturday", "Mon to Sat", "0-5")
 * - Comma/semicolon/pipe/space-separated strings
 * - Boolean/numeric map objects ({ mon: true, ... }, { "1": true, ... })
 */

const DAY_NAME_TO_JS_INDEX: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const JS_TO_SHORT_NAME: Record<number, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
};

const ISO_ORDER = [1, 2, 3, 4, 5, 6, 7];

function jsDayToIsoDay(jsDay: number): number {
  return jsDay === 0 ? 7 : jsDay;
}

function isoDayToJsDay(isoDay: number): number {
  return isoDay === 7 ? 0 : isoDay;
}

function numberTokenToJsDay(n: number): number | null {
  if (!Number.isInteger(n)) return null;
  if (n === 0 || n === 7) return 0; // Sunday in 0-6 and 1-7
  if (n >= 1 && n <= 6) return n; // Mon=1 .. Sat=6 in both 0-6 and 1-7
  return null;
}

function parseSingleDayToken(token: string): number | null {
  const clean = token.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, '');
  if (!clean) return null;
  if (/^\d+$/.test(clean)) {
    return numberTokenToJsDay(Number(clean));
  }
  if (DAY_NAME_TO_JS_INDEX[clean] !== undefined) {
    return DAY_NAME_TO_JS_INDEX[clean];
  }
  const short3 = clean.slice(0, 3);
  if (clean.length >= 3 && DAY_NAME_TO_JS_INDEX[short3] !== undefined) {
    return DAY_NAME_TO_JS_INDEX[short3];
  }
  return null;
}

function addRangeTokens(startTok: string, endTok: string, out: Set<number>): boolean {
  const cleanStart = startTok.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, '');
  const cleanEnd = endTok.trim().toLowerCase().replace(/^["'`]+|["'`]+$/g, '');
  const isNumericRange = /^\d+$/.test(cleanStart) && /^\d+$/.test(cleanEnd);

  if (isNumericRange) {
    const startNum = Number(cleanStart);
    const endNum = Number(cleanEnd);
    const startJs = numberTokenToJsDay(startNum);
    const endJs = numberTokenToJsDay(endNum);
    if (startJs === null || endJs === null) return false;
    // Walk numerically if straightforward (e.g. 1..6, 0..5, 1..7)
    if (startNum <= endNum && startNum >= 0 && endNum <= 7) {
      for (let i = startNum; i <= endNum; i += 1) {
        const mapped = numberTokenToJsDay(i);
        if (mapped !== null) out.add(mapped);
      }
      return true;
    }
    let cur = startJs;
    for (let i = 0; i < 7; i += 1) {
      out.add(cur);
      if (cur === endJs) break;
      cur = (cur + 1) % 7;
    }
    return true;
  }

  const startJs = parseSingleDayToken(cleanStart);
  const endJs = parseSingleDayToken(cleanEnd);
  if (startJs === null || endJs === null) return false;
  let cur = startJs;
  for (let i = 0; i < 7; i += 1) {
    out.add(cur);
    if (cur === endJs) break;
    cur = (cur + 1) % 7;
  }
  return true;
}

function addRawToken(token: unknown, out: Set<number>): void {
  if (token === null || token === undefined || token === '') return;

  if (typeof token === 'number') {
    const mapped = numberTokenToJsDay(token);
    if (mapped !== null) out.add(mapped);
    return;
  }

  if (Array.isArray(token)) {
    for (const item of token) addRawToken(item, out);
    return;
  }

  if (typeof token === 'object') {
    Object.entries(token as Record<string, unknown>).forEach(([k, v]) => {
      if (v === true || v === 1 || v === 'true' || v === '1' || v === 'yes') {
        addRawToken(k, out);
      }
    });
    return;
  }

  if (typeof token !== 'string') return;

  const trimmed = token.trim();
  if (!trimmed) return;
  const lower = trimmed.toLowerCase();

  if (lower === 'all' || lower === 'daily' || lower === 'everyday' || lower === '7 days') {
    [0, 1, 2, 3, 4, 5, 6].forEach((d) => out.add(d));
    return;
  }

  // Try JSON array / object parsing first (handles '["Mon","Sat"]', "[1,2,3,4,5,6]")
  if (
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}'))
  ) {
    try {
      const parsedJson = JSON.parse(trimmed);
      if (Array.isArray(parsedJson) || (parsedJson && typeof parsedJson === 'object')) {
        addRawToken(parsedJson, out);
        if (out.size > 0) return;
      }
    } catch {
      // Continue to Postgres array literal / delimiter splitting below
    }
  }

  // Strip enclosing brackets/braces/quotes (e.g. Postgres "{1,2,3,4,5,6}" or "{Mon,Sat}")
  const unwrapped = trimmed.replace(/^[\[{]+|[\]}]+$/g, '').trim();
  if (!unwrapped) return;

  // Check if whole string is a single range like "1-6", "Mon-Sat", "Monday to Saturday"
  const wholeRange = unwrapped.match(/^([a-z0-9"'`\s]+?)\s*(?:-|–|—|\bto\b)\s*([a-z0-9"'`\s]+)$/i);
  if (wholeRange && addRangeTokens(wholeRange[1], wholeRange[2], out)) {
    return;
  }

  // Split by comma, semicolon, pipe, or slash first; then space if needed
  const primaryParts = unwrapped
    .split(/[,;|/]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of primaryParts) {
    const partRange = part.match(/^([a-z0-9"'`]+)\s*(?:-|–|—|\bto\b)\s*([a-z0-9"'`]+)$/i);
    if (partRange && addRangeTokens(partRange[1], partRange[2], out)) {
      continue;
    }
    const single = parseSingleDayToken(part);
    if (single !== null) {
      out.add(single);
      continue;
    }
    // Fallback: whitespace-separated items like "Mon Tue Wed" or "1 2 3 4 5 6"
    const wsParts = part.split(/\s+/).filter(Boolean);
    if (wsParts.length > 1) {
      for (const wp of wsParts) {
        const wSingle = parseSingleDayToken(wp);
        if (wSingle !== null) out.add(wSingle);
      }
    }
  }
}

/**
 * Parses working_days in ANY format into a Set of JS weekday indexes (0=Sun .. 6=Sat).
 * Returns null if the input is empty or contains no recognizable days (never fakes Mon-Fri).
 */
export function parseWorkingDayIndexes(raw: unknown): Set<number> | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && !raw.trim()) return null;
  if (Array.isArray(raw) && raw.length === 0) return null;

  const out = new Set<number>();
  addRawToken(raw, out);
  return out.size > 0 ? out : null;
}

/**
 * Converts a JS weekday Set (0=Sun .. 6=Sat) into sorted ISO weekdays (1=Mon .. 7=Sun).
 */
export function toIsoWorkingDays(daySet: Set<number>): number[] {
  const iso = new Set<number>();
  daySet.forEach((jsDay) => {
    iso.add(jsDayToIsoDay(jsDay));
  });
  return Array.from(iso).sort((a, b) => a - b);
}

function isContiguousSequence(nums: number[]): boolean {
  if (nums.length <= 1) return true;
  for (let i = 1; i < nums.length; i += 1) {
    if (nums[i] !== nums[i - 1] + 1) return false;
  }
  return true;
}

/**
 * Formats any raw working_days value into a clean human-readable label (e.g. "Mon-Sat").
 * Returns undefined if empty/unparseable.
 */
export function formatWorkingDaysLabel(raw: unknown): string | undefined {
  const parsed = parseWorkingDayIndexes(raw);
  if (!parsed || parsed.size === 0) return undefined;

  if (parsed.size === 7) {
    return 'Mon-Sun';
  }

  const isoDays = ISO_ORDER.filter((d) => parsed.has(isoDayToJsDay(d)));
  if (isoDays.length >= 3 && isContiguousSequence(isoDays)) {
    const first = JS_TO_SHORT_NAME[isoDayToJsDay(isoDays[0])];
    const last = JS_TO_SHORT_NAME[isoDayToJsDay(isoDays[isoDays.length - 1])];
    return `${first}-${last}`;
  }

  // Also check Sun..Sat contiguous sequences (e.g. Sun-Thu = 0,1,2,3,4)
  const sunDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => parsed.has(d));
  if (sunDays.length >= 3 && isContiguousSequence(sunDays)) {
    return `${JS_TO_SHORT_NAME[sunDays[0]]}-${JS_TO_SHORT_NAME[sunDays[sunDays.length - 1]]}`;
  }

  return isoDays.map((d) => JS_TO_SHORT_NAME[isoDayToJsDay(d)]).join(', ');
}

/**
 * Extracts and formats working_days from any raw server object or primitive.
 */
export function extractFormattedWorkingDays(source: unknown): string | undefined {
  if (source === null || source === undefined) return undefined;
  if (typeof source !== 'object' || Array.isArray(source)) {
    return formatWorkingDaysLabel(source);
  }
  const obj = source as Record<string, unknown>;
  const candidates = [
    obj.out_working_days,
    obj.working_days,
    obj.out_work_days,
    obj.work_days,
    obj.out_workingDays,
    obj.workingDays,
    obj.out_teacher_working_days,
    obj.teacher_working_days,
    obj.working_day_list,
    obj.days,
    obj.out_days,
  ];
  for (const cand of candidates) {
    const formatted = formatWorkingDaysLabel(cand);
    if (formatted) return formatted;
  }
  return undefined;
}

/**
 * Checks whether a given ISO date ("YYYY-MM-DD") or JS day index (0=Sun..6=Sat)
 * falls within a teacher's working_days across all legacy/canonical formats.
 * Returns true if working_days is unset/unparseable so valid schedules are never hidden.
 */
export function isWorkingDayOnDate(
  workingDays: unknown,
  dateIsoOrJsDow: string | number
): boolean {
  const daySet = parseWorkingDayIndexes(workingDays);
  if (!daySet || daySet.size === 0) return true;

  let jsDow: number | null = null;
  if (typeof dateIsoOrJsDow === 'number' && Number.isFinite(dateIsoOrJsDow)) {
    const rounded = Math.round(dateIsoOrJsDow);
    if (rounded === 7) jsDow = 0;
    else if (rounded >= 0 && rounded <= 6) jsDow = rounded;
  } else if (typeof dateIsoOrJsDow === 'string') {
    const clean = dateIsoOrJsDow.trim().slice(0, 10);
    const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
      if (!Number.isNaN(dt.getTime())) {
        jsDow = dt.getUTCDay();
      }
    } else {
      jsDow = parseSingleDayToken(clean);
    }
  }

  if (jsDow === null) return true;
  return daySet.has(jsDow);
}
