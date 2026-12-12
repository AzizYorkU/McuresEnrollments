const ALL_F = 'All fields';
const STEM_PRE = 'STEM: ';
const stemOn = (p) => p.stem === 'yes';
// Only the plain All fields rows carry international figures: a field of study, a one-file filter or STEM only takes them away.
const allStudents = (p) => fieldOf(p) === ALL_F && !stemOn(p);
dash.calc('totals', {
  inputs: ['status', 'cip2', 'gender', 'country', 'credential', 'studyyear', 'medical', 'stem'],
  title: 'Totals by institution, filter and year',
  description: 'Headcount per institution, level and year: for all students (domestic plus international), and for each field of study, gender, country of citizenship, credential and year of study (each from its own file, so they don’t combine), with international share (all students only), graduate share with and without medical students (all levels only), share of all Ontario students, and change from the previous year and from 2012-13.',
  fn: (status, cip2, gender, country, credential, studyyear, medical, stem) => {
    const by = new Map();
    // Medical students (MD and medical residents) per field|slice, All fields being their sum; the data counts them as undergraduates.
    const med = new Map();
    for (const r of medical) for (const f of [r.category, 'All fields']) med.set(f + '|' + r.slice, (med.get(f + '|' + r.slice) ?? 0) + Number(r.headcount));
    const add = (field, slice, n, intl) => {
      const key = field + '|' + slice;
      const t = by.get(key) ?? { key, field, slice, headcount: 0, international: field === 'All fields' ? 0 : null };
      t.headcount += n;
      if (intl) t.international += n;
      by.set(key, t);
    };
    for (const r of status) add('All fields', r.slice, Number(r.headcount), r.category === 'International');
    for (const r of cip2) add(r.category, r.slice, Number(r.headcount), false);
    // STEM students only (StatCan's STEM grouping): rows 'STEM: All fields' and 'STEM: <field>'. The STEM fields only
    // box shows these in place of the plain ones (see stemOn below).
    for (const r of stem) for (const f of [r.category, ALL_F]) add(STEM_PRE + f, r.slice, Number(r.headcount), false);
    for (const [prefix, rows] of [['Gender: ', gender], ['Citizenship: ', country], ['Credential: ', credential], ['Year of study: ', studyyear]])
      for (const r of rows) add(prefix + r.category, r.slice, Number(r.headcount), false);
    const rows = [...by.values()];
    for (const t of rows) {
      const [institution, level, year] = t.slice.split('|');
      const y = Number(year.slice(0, 4));
      const prev = by.get(`${t.field}|${institution}|${level}|${y - 1}-${y}`);
      const base = by.get(`${t.field}|${institution}|${level}|2012-2013`);
      const all = by.get(`${t.field}|All institutions|${level}|${year}`);
      Object.assign(t, {
        institution,
        level,
        year,
        intl_share: t.international == null ? null : t.international / t.headcount,
        ontario_share: all ? t.headcount / all.headcount : null,
        change_prev: prev ? t.headcount / prev.headcount - 1 : null,
        change_base: base && year !== '2012-2013' ? t.headcount / base.headcount - 1 : null,
      });
      // Graduate share: graduate students out of all levels, so only on the All levels rows. Medical students can be told
      // apart for all students or a field of study (plain). The data records nearly all of them as undergraduates; the few
      // recorded as graduates (McMaster, Queen's to 2017-18, Western) are counted as undergraduates too, so every
      // university follows one rule. The _xmd figures leave medical students out of both counts.
      const allLv = level === 'All levels';
      const plain = allLv && /^(STEM: )?(All fields|\d\d )/.test(t.field); // STEM rows have no medical students (health is not STEM)
      const mAll = med.get(`${t.field}|${institution}|All levels|${year}`) ?? 0, mGrad = med.get(`${t.field}|${institution}|Graduate|${year}`) ?? 0;
      t.graduate = allLv ? (by.get(`${t.field}|${institution}|Graduate|${year}`)?.headcount ?? 0) - (plain ? mGrad : 0) : null;
      t.grad_share = t.graduate == null || !t.headcount ? null : t.graduate / t.headcount;
      t.graduate_xmd = plain ? t.graduate : null;
      t.headcount_xmd = plain ? t.headcount - mAll : null;
      t.grad_share_xmd = t.graduate_xmd == null || !t.headcount_xmd ? null : t.graduate_xmd / t.headcount_xmd;
      // Domestic and international growth since 2012-13: the status file is the only one split that way, so all students only.
      growthByStatus(t, base, year);
      // STEM share: the STEM students out of all students, for all students or a field of study (not the STEM rows).
      t.stem = /^(All fields|\d\d )/.test(t.field) ? (by.get(`${STEM_PRE}${t.field}|${t.slice}`)?.headcount ?? 0) : null;
      t.stem_share = t.stem == null || !t.headcount ? null : t.stem / t.headcount;
    }
    return rows;
  },
});

// domestic = all students less international; dom_growth / intl_growth = change in each since 2012-13 (none in 2012-13).
function growthByStatus(t, base, year) {
  const dom = (r) => (r?.international == null ? null : r.headcount - r.international);
  const g = (now, then) => (now == null || !then || year === '2012-2013' ? null : now / then - 1);
  t.domestic = dom(t);
  t.dom_growth = g(t.domestic, dom(base));
  t.intl_growth = g(t.international, base?.international);
}

const CALC = {}; // calc id -> fn, so a narrowed group can be recomputed (see dash.data below)
const calcDef = (id, def) => { CALC[id] = def.fn; dash.calc(id, def); };
calcDef('group_totals', {
  inputs: ['totals', 'peer_groups'],
  title: 'Comparison groups combined',
  description: 'Each comparison group’s members added together, for all fields and each field of study: headcount, international share, graduate share, and change from the previous year and from 2012-13.',
  fn: (totals, peer_groups) => {
    const groupsOf = new Map();
    for (const g of peer_groups) groupsOf.set(g.institution, [...(groupsOf.get(g.institution) ?? []), g.group]);
    const by = new Map();
    for (const t of totals) {
      for (const group of groupsOf.get(t.institution) ?? []) {
        const key = `${group}|${t.field}|${t.level}|${t.year}`;
        const s = by.get(key) ?? { key, group, field: t.field, level: t.level, year: t.year, headcount: 0, international: t.international == null ? null : 0, graduate: t.graduate == null ? null : 0, stem: t.stem == null ? null : 0, graduate_xmd: t.graduate_xmd == null ? null : 0, headcount_xmd: t.headcount_xmd == null ? null : 0, ontario_share: t.ontario_share == null ? null : 0, members: 0 };
        s.headcount += t.headcount;
        if (s.international != null) s.international += t.international;
        for (const k of ['graduate', 'stem', 'graduate_xmd', 'headcount_xmd']) if (s[k] != null) s[k] = t[k] == null ? null : s[k] + t[k];
        if (s.ontario_share != null) s.ontario_share = t.ontario_share == null ? null : s.ontario_share + t.ontario_share;
        s.members += 1;
        by.set(key, s);
      }
    }
    const rows = [...by.values()];
    for (const s of rows) {
      const y = Number(s.year.slice(0, 4));
      const prev = by.get(`${s.group}|${s.field}|${s.level}|${y - 1}-${y}`);
      const base = by.get(`${s.group}|${s.field}|${s.level}|2012-2013`);
      s.intl_share = s.international == null ? null : s.international / s.headcount;
      s.grad_share = s.graduate == null || !s.headcount ? null : s.graduate / s.headcount;
      s.stem_share = s.stem == null || !s.headcount ? null : s.stem / s.headcount;
      s.grad_share_xmd = s.graduate_xmd == null || !s.headcount_xmd ? null : s.graduate_xmd / s.headcount_xmd;
      growthByStatus(s, base, s.year);
      s.change_prev = prev ? s.headcount / prev.headcount - 1 : null;
      s.change_base = base && s.year !== '2012-2013' ? s.headcount / base.headcount - 1 : null;
    }
    return rows;
  },
});

calcDef('york_standing', {
  inputs: ['totals', 'peer_groups'],
  title: 'York’s rank in each comparison group',
  description: 'York’s place among itself and the group’s members on headcount, growth, international share, graduate share and share of Ontario (1 = highest), for all fields and each field of study.',
  fn: (totals, peer_groups) => {
    const slices = new Map();
    for (const t of totals) {
      const k = `${t.field}|${t.level}|${t.year}`;
      if (!slices.has(k)) slices.set(k, []);
      slices.get(k).push(t);
    }
    const rows = [];
    for (const group of new Set(peer_groups.map((g) => g.group))) {
      const members = new Set(peer_groups.filter((g) => g.group === group).map((g) => g.institution));
      for (const [k, list] of slices) {
        const york = list.find((t) => t.institution === 'York');
        if (!york) continue;
        const pool = list.filter((t) => t.institution === 'York' || members.has(t.institution));
        const [field, level, year] = k.split('|');
        const r = { key: `${group}|${k}`, group, field, level, year };
        for (const f of ['headcount', 'change_prev', 'change_base', 'intl_share', 'grad_share', 'grad_share_xmd', 'dom_growth', 'intl_growth', 'ontario_share', 'stem_share']) {
          const vals = pool.filter((t) => t[f] != null);
          r['rank_' + f] = york[f] == null ? null : 1 + vals.filter((t) => t[f] > york[f]).length;
          r['n_' + f] = york[f] == null ? null : vals.length;
        }
        rows.push(r);
      }
    }
    return rows;
  },
});

dash.calc('york_ontario', {
  inputs: ['totals'],
  title: 'York’s share of Ontario',
  description: 'York’s headcount as a share of all Ontario institutions combined, for all fields and each field of study, and its change since 2012-13 in percentage points.',
  fn: (totals) => {
    const york = totals.filter((t) => t.institution === 'York' && t.ontario_share != null);
    const share = new Map(york.map((t) => [`${t.field}|${t.level}|${t.year}`, t.ontario_share]));
    return york.map((t) => {
      const base = share.get(`${t.field}|${t.level}|2012-2013`);
      return { key: `${t.field}|${t.level}|${t.year}`, field: t.field, level: t.level, year: t.year, share: t.ontario_share,
        change_base: t.year === '2012-2013' || base == null ? null : (t.ontario_share - base) * 100 };
    });
  },
});

// "All other Ontario universities" can be narrowed to the universities ticked in its submenu in Compare with
// (param excl: the unticked ones, comma-separated; empty = all). The group's members, its combined totals and
// York's rank in it then follow that pick; the other groups are untouched.
const OTHERS = 'All other Ontario universities';
const exclOf = (p) => new Set((p.excl || '').split(',').filter(Boolean));
const DATA = dash.data;
let narrowed = null; // { excl, src, tot, peer_groups, group_totals, york_standing }
dash.data = (id) => {
  const res = DATA(id);
  const excl = dash.params().excl || '';
  if (!excl || res.status !== 'ok' || !(id === 'peer_groups' || id in CALC)) return res;
  const pg = DATA('peer_groups'), tot = DATA('totals');
  if (!narrowed || narrowed.excl !== excl || narrowed.src !== pg.data || narrowed.tot !== tot.data) {
    const out = exclOf({ excl });
    narrowed = { excl, src: pg.data, tot: tot.data,
      peer_groups: { ...pg, data: pg.data.filter((r) => !(r.group === OTHERS && out.has(r.institution))) } };
  }
  if (!narrowed[id]) {
    const mine = narrowed.peer_groups.data.filter((r) => r.group === OTHERS);
    narrowed[id] = { ...res, data: [...res.data.filter((r) => r.group !== OTHERS), ...CALC[id](tot.data, mine)] };
  }
  return narrowed[id];
};

// Compare by group (2026-12-08, user request): a Compare with choice whose "universities" are three groups, each
// its members added up (York left out, as in every Peers figure): Top 5, GTA and All other (which follows the
// All other submenu). The groups overlap (Toronto is in all three), so the Peers (combined) figure for this choice
// is All other (combined), i.e. every Ontario university except York, never the three added together.
// They're added at the data layer: peer_groups gets the choice; with it picked, totals and cip get a row per group
// (from group_totals and the members' cip rows) and york_standing ranks York among the three.
// STEM fields only (2026-12-09, user request; param stem: yes | no): every page reads STEM students only. The
// totals calc carries 'STEM: <field>' rows next to the plain ones; with the box ticked, the totals-based datasets
// show those rows under the plain field names (and only those), cip2 becomes the STEM-only roll-up (stem.csv) and cip
// keeps the STEM programs (stem_codes.csv). With it unticked the STEM rows are dropped, so nothing else sees them.
// International figures aren't split by program, so they're empty with the box ticked, as with a field of study.
const DATA_X = dash.data; // with the All other narrowing
const STEM_IDS = ['totals', 'group_totals', 'york_standing', 'york_ontario'];
const stemC = new Map(); // id -> { src, on, res }
dash.data = (id) => {
  const res = DATA_X(id);
  if (res.status !== 'ok') return res;
  const on = stemOn(dash.params());
  const hit = stemC.get(id);
  if (hit && hit.src === res.data && hit.on === on) return hit.res;
  let out = res;
  if (STEM_IDS.includes(id)) {
    const rows = on
      ? res.data.filter((r) => r.field.startsWith(STEM_PRE)).map((r) => ({ ...r, field: r.field.slice(STEM_PRE.length), key: r.key.replace(STEM_PRE, '') }))
      : res.data.filter((r) => !r.field.startsWith(STEM_PRE));
    out = { ...res, data: rows };
  } else if (on && id === 'cip2') {
    const st = DATA_X('stem');
    if (st.status !== 'ok') return st;
    out = { ...res, data: st.data };
  } else if (on && id === 'cip') {
    const sc = DATA_X('stem_codes');
    if (sc.status !== 'ok') return sc;
    const keep = new Set(sc.data.map((r) => r.category));
    out = { ...res, data: res.data.filter((r) => keep.has(r.category)) };
  } else return res;
  stemC.set(id, { src: res.data, on, res: out });
  return out;
};

const BYG = 'By group: Top 5, GTA, All other';
const BYG_PARTS = [['Top 5 universities', 'Top 5 (combined)'], ['GTA universities', 'GTA (combined)'], [OTHERS, 'All other (combined)']];
const BYG_ALL = 'All other (combined)';
const DATA_N = dash.data; // with the All other narrowing
const byg = { pg: null, pgSrc: null };
dash.data = (id) => {
  const res = DATA_N(id);
  if (res.status !== 'ok') return res;
  if (id === 'peer_groups') {
    if (byg.pgSrc !== res.data) byg.pg = { ...res, data: [...res.data, ...BYG_PARTS.map(([, n]) => ({ order: '5', group: BYG, institution: n }))] }, byg.pgSrc = res.data;
    return byg.pg;
  }
  if (!['totals', 'group_totals', 'york_standing', 'cip'].includes(id) || dash.params().group !== BYG) return res;
  const pg = DATA_N('peer_groups'), tot = DATA_N('totals'), gt = DATA_N('group_totals');
  if (pg.status !== 'ok' || tot.status !== 'ok' || gt.status !== 'ok') return res;
  if (byg.tot !== tot.data || byg.gt !== gt.data || byg.pgd !== pg.data) {
    Object.assign(byg, { tot: tot.data, gt: gt.data, pgd: pg.data, cache: {} });
  }
  const c = byg.cache;
  if (c[id]) return c[id];
  const name = new Map(BYG_PARTS);
  if (id === 'totals') {
    const extra = gt.data.filter((r) => name.has(r.group)).map((r) => {
      const institution = name.get(r.group), slice = `${institution}|${r.level}|${r.year}`;
      const { group, members, ...rest } = r;
      return { ...rest, institution, slice, key: `${r.field}|${slice}` };
    });
    c.totals = { ...res, data: [...res.data, ...extra] };
  } else if (id === 'group_totals') {
    c.group_totals = { ...res, data: [...res.data, ...res.data.filter((r) => r.group === OTHERS).map((r) => ({ ...r, group: BYG, key: `${BYG}|${r.field}|${r.level}|${r.year}` }))] };
  } else if (id === 'york_standing') {
    const rows = BYG_PARTS.map(([, n]) => ({ group: BYG, institution: n }));
    c.york_standing = { ...res, data: [...res.data.filter((r) => r.group !== BYG), ...CALC.york_standing(dash.data('totals').data, rows)] };
  } else if (id === 'cip') {
    const inGroups = new Map(); // university -> pseudo names it adds to
    for (const r of pg.data) if (name.has(r.group)) inGroups.set(r.institution, [...(inGroups.get(r.institution) ?? []), name.get(r.group)]);
    const sum = new Map();
    for (const r of res.data) {
      const [inst, lv, yr] = r.slice.split('|');
      for (const g of inGroups.get(inst) ?? []) {
        const k = `${g}|${lv}|${yr}\t${r.category}`;
        sum.set(k, (sum.get(k) ?? 0) + Number(r.headcount));
      }
    }
    const extra = [...sum].map(([k, n]) => { const [slice, category] = k.split('\t'); return { slice, category, headcount: String(n) }; });
    c.cip = { ...res, data: [...res.data, ...extra] };
  }
  return c[id];
};

const FOCUS = 'York';
const FIRST = '2012-2013';
// Growth page panel: the institution whose line was clicked (see openFields).
const gpick = { kind: null, inst: null, field: null, prog: null, allProgs: false }; // allProgs: fields hidden, every program shown
// The Growth page's tabs: Institution by Study fields (inst) or Study fields by Institutions (field).
const gView = (p) => (p.gview === 'field' ? 'field' : 'inst');
const gHeads = (p) => p.gunit === 'heads'; // the Growth page's radio; up here because onData reads it
// Overview tabs: the compact three panels, or one panel with a 3D chart (the tab is the panel's field).
// ovcol is the single number column those panels show. Up here because onData reads them.
const OV_TABS = ['compact', 'headcount', 'grad_share', 'dom_growth', 'intl_share'];
// Graduate share's Include medical students box (param md): unticked, the card reads the figures without them.
// Domestic vs international growth's radio (param stu: dom | intl) picks which of the two the card shows.
const ovKey = (f, p = dash.params()) => (f === 'grad_share' && p.md === 'out' ? 'grad_share_xmd' : f === 'dom_growth' && p.stu === 'intl' ? 'intl_growth' : f);
const ovTab = (p) => (OV_TABS.includes(p.ovtab) ? p.ovtab : 'compact');
const OV_COLS = ['from', 'to', 'change', 'total', 'value'];
// total (All Students) exists only on lists whose spec names it (Graduate share), so other tabs fall back to value.
const OV_TOTAL = new Set(['grad_share', 'grad_share_xmd']); // up here, not read from LISTS: onData runs before LISTS exists
// rate lists (none at present; retention was one) have no heads: their columns are the 2012 rate, the change and the rate, so to/total fall back too.
const OV_RATE = new Set([]);
const ovColOk = (c, f) => (OV_COLS.includes(c) && (c !== 'total' || !f || OV_TOTAL.has(f)) && !(OV_RATE.has(f) && (c === 'to' || c === 'total')) ? c : 'value');
// Both (stu=both, 2026-12-08, user request): the Domestic vs international growth tab shows both growth rates, so its
// columns are the rates only.
// Charts are never combined: with Both, each chart is drawn twice, domestic above international (user, 2026-12-08).
const SHOW_STU_BOTH = true;
const stuBoth = (p) => SHOW_STU_BOTH && p.stu === 'both';
const ovCol = (p, f) => ovColOk(p.ovcol, f);
// The chart's Chart shows and the table's Column shown are one setting (user request, 2026-11-25): picking either sets both.
const ov3Col = (p, f) => ovCol(p, f);
const fmtN = d3.format(',');
const fmtP = d3.format('.1%');
const fmtD = d3.format('+.1%');
const fmtPt = (v) => d3.format('+.1f')(v) + ' pts';
const fmtI = d3.format('.0f');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const shortYear = (y) => y.slice(0, 5) + y.slice(7);
const enc = (s) => String(s).replace(/[%&=]/g, encodeURIComponent);
const P = () => dash.params();
// Filters taken off the page (2026-12-02): an old link that set one of them falls back to all students.
const HIDDEN_SUBSET_PREFIXES = ['Credential: ', 'Year of study: '];
const fieldOf = (p) => (!p.field || HIDDEN_SUBSET_PREFIXES.some((x) => p.field.startsWith(x)) ? ALL_F : p.field);
const isCip2 = (f) => /^\d\d /.test(f);
const fieldName = (f) => f; // shown with its 2-digit CIP code, e.g. "52 Business and management"
const fieldCode = (p) => (isCip2(fieldOf(p)) ? fieldOf(p).split(' ')[0] : null);
// One-file filters. The files aren't cross-tabulated, so one filter (these or field of study) applies at a time;
// the active one is stored in the field param as prefix + category.
const SUBSETS = [
  { id: 'gender', prefix: 'Gender: ', all: 'All genders', word: '' },
  { id: 'citizen', prefix: 'Citizenship: ', all: 'All countries', word: 'citizens of' },
  { id: 'credential', prefix: 'Credential: ', all: 'All credentials', word: '' },
  { id: 'studyyear', prefix: 'Year of study: ', all: 'All years of study', word: '' },
];
const subsetOf = (f) => SUBSETS.find((s) => f.startsWith(s.prefix));
const titleCase = (v) => v.toLowerCase().replace(/(^|[\s(\-/,])([a-z])/g, (m, a, b) => a + b.toUpperCase());
const catLabel = (s, v) => (s.id === 'citizen' ? titleCase(v) : v);
const instKey = (inst, p) => `${fieldOf(p)}|${inst}|${p.level}|${p.year}`;
const groupKey = (p) => `${p.group}|${fieldOf(p)}|${p.level}|${p.year}`;
const cmpKey = (p) => `${p.group}|${p.level}|${p.year}`;
const MUTED = 'var(--cds-chart-muted)';
const LOSS = 'var(--cds-chart-status-critical)';
const memo = (f) => {
  const m = new WeakMap();
  return (rows) => {
    if (!m.has(rows)) m.set(rows, f(rows));
    return m.get(rows);
  };
};
const byField = (field) => memo((rows) => new Map(rows.map((r) => [r[field], r])));
const byKeyRow = byField('key');
const bySel = memo((rows) => d3.group(rows, (r) => `${r.group}|${r.level}|${r.year}`));
const membersOf = (group) => {
  const g = dash.data('peer_groups');
  return g.status === 'ok' ? g.data.filter((r) => r.group === group).map((r) => r.institution) : [];
};
// What to add up for a Peers combined figure, and how many universities that is (for a per-university average):
// for By group, All other (combined) alone, since the three groups overlap.
const combOf = (group) => (group === BYG ? [BYG_ALL] : membersOf(group));
const nPeers = (group) => (group === BYG ? membersOf(OTHERS).length : membersOf(group).length);
// For By group the Peers (combined) row would repeat All other (combined), so tables and lists leave it out
// (2026-12-09, user request). The Peers avg. row (the average university) stays, since it's a different figure.
const peersRow = (p = dash.params()) => p.group !== BYG;
const FAILED = ['error', 'missing', 'declined'];

function failLine() {
  const f = document.createElement('span');
  f.className = 'ux-fail';
  f.textContent = 'Failed to load';
  return f;
}
// Shows loading or failure in el; true when every source is ready.
function gate(el, ids, box) {
  const st = ids.map((id) => dash.data(id).status);
  if (st.every((s) => s === 'ok')) {
    el.classList.remove('dash-skeleton');
    return true;
  }
  const failed = st.some((s) => FAILED.includes(s));
  el.classList.toggle('dash-skeleton', !failed);
  if (failed) el.replaceChildren(failLine());
  else if (box) el.replaceChildren();
  else el.replaceChildren('—');
  return false;
}
function gateRows(tb, ids, cols) {
  const st = ids.map((id) => dash.data(id).status);
  if (st.every((s) => s === 'ok')) return true;
  const cell = document.createElement('td');
  cell.colSpan = cols;
  if (st.some((s) => FAILED.includes(s))) cell.append(failLine());
  else {
    cell.className = 'dash-skeleton';
    cell.textContent = '—';
  }
  const tr = document.createElement('tr');
  tr.append(cell);
  tb.replaceChildren(tr);
  return false;
}
function cite(tag, text, source, field, where) {
  const e = document.createElement(tag);
  e.textContent = text;
  e.dataset.source = source;
  e.dataset.field = field;
  if (where) e.dataset.where = where;
  return e;
}
const tone = (v) => (v == null ? '' : v >= 0 ? 'ux-up' : 'ux-down');
const signed = (v) => ('ux-num ' + tone(v)).trim();
function td(text, cls) {
  const e = document.createElement('td');
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

// Table sorting, shared by every table on the page.
const sortBy = new Map();
// Compares rows on one field; a missing value always sorts last.
const cmpOn = (key, dir) => (a, b) => {
  const x = a[key], y = b[key];
  if (x == null) return y == null ? 0 : 1;
  if (y == null) return -1;
  return dir === 'asc' ? d3.ascending(x, y) : d3.descending(x, y);
};
function sortRows(list, table) {
  const s = sortBy.get(table.id) ?? { key: table.dataset.defaultSort || 'headcount', dir: table.dataset.defaultDir || 'desc' };
  list.sort(cmpOn(s.key, s.dir));
  table.querySelectorAll('th').forEach((th) => {
    const b = th.querySelector('.ux-sort');
    th.setAttribute('aria-sort', b && b.dataset.sort === s.key ? (s.dir === 'asc' ? 'ascending' : 'descending') : 'none');
  });
}

// Charts: an svg sized to its box, a tooltip, and text measuring.
function svgIn(el, W, H) {
  const svg = d3.create('svg').attr('width', '100%').attr('viewBox', `0 0 ${W} ${H}`).attr('class', 'ux-svg');
  const tip = document.createElement('div');
  tip.className = 'ux-tip';
  tip.hidden = true;
  el.replaceChildren(svg.node(), tip);
  return { svg, tip };
}
function measure(svg, texts, cls = 'ux-tick') {
  const g = svg.append('g').attr('class', cls);
  const w = d3.max(texts, (t) => g.append('text').text(t).node().getComputedTextLength()) || 0;
  g.remove();
  return w;
}
// Shortens a label until it fits in max px.
function fit(svg, text, max, cls = 'ux-tick') {
  const g = svg.append('g').attr('class', cls);
  const t = g.append('text').text(text);
  let s = text;
  while (s.length > 3 && t.node().getComputedTextLength() > max) {
    s = s.slice(0, -1);
    t.text(s.trimEnd() + '…');
  }
  const out = t.text();
  g.remove();
  return out;
}
function showTip(el, tip, event, head, lines) {
  const h = document.createElement('div');
  h.className = 'ux-tip-h';
  h.textContent = head;
  tip.replaceChildren(h, ...lines.map((l) => {
    const r = document.createElement('div');
    r.className = 'ux-tip-r';
    if (l.color) {
      const sw = document.createElement('i');
      sw.className = 'ux-sw';
      sw.style.background = l.color;
      r.append(sw);
    }
    const n = document.createElement('span');
    n.className = 'ux-tip-n';
    n.textContent = l.name;
    const v = document.createElement('span');
    v.className = 'ux-tip-v';
    v.textContent = l.value;
    r.append(n, v);
    return r;
  }));
  tip.hidden = false;
  const box = el.getBoundingClientRect();
  const x = event.clientX - box.left, y = event.clientY - box.top;
  const w = tip.offsetWidth, th = tip.offsetHeight;
  let left = x + 14;
  if (left + w > box.width) left = x - w - 14;
  tip.style.left = Math.max(0, Math.min(left, box.width - w)) + 'px';
  tip.style.top = Math.max(0, y - th - 10) + 'px';
}
function yearAxis(svg, years, x, H, selected) {
  const lw = measure(svg, ['2012-13']) + 10;
  const step = Math.max(1, Math.ceil(lw / x.step()));
  const shown = years.filter((y, i) => (years.length - 1 - i) % step === 0);
  const off = x.bandwidth ? x.bandwidth() / 2 : 0;
  svg.append('g').attr('class', 'ux-tick').selectAll('text').data(shown).join('text')
    .attr('x', (y) => x(y) + off).attr('y', H - 6).attr('text-anchor', 'middle')
    .attr('class', (y) => (y === selected ? 'is-on' : null)).text(shortYear);
}
function yGrid(svg, y, ticks, tf, left, W) {
  svg.append('g').selectAll('line').data(ticks).join('line').attr('class', 'ux-grid-line')
    .attr('x1', left).attr('x2', W).attr('y1', y).attr('y2', y);
  svg.append('g').attr('class', 'ux-tick').selectAll('text').data(ticks).join('text')
    .attr('x', left - 8).attr('y', y).attr('dy', '0.32em').attr('text-anchor', 'end').text(tf);
}
// Spreads end labels so they don't meet: items {y}, sorted, min gap px.
function spread(items, gap, lo, hi) {
  items.sort((a, b) => a.y - b.y);
  for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + gap);
  const over = items.length ? items[items.length - 1].y - hi : 0;
  if (over > 0) items.forEach((d) => { d.y -= over; });
  for (let i = items.length - 2; i >= 0; i--) items[i].y = Math.min(items[i].y, items[i + 1].y - gap);
  items.forEach((d) => { d.y = Math.max(lo, d.y); });
}

// Filters and controls.
document.addEventListener('click', (e) => {
  const sort = e.target.closest('.ux .ux-sort');
  if (sort) {
    const table = sort.closest('table');
    const cur = sortBy.get(table.id) ?? { key: table.dataset.defaultSort || 'headcount', dir: table.dataset.defaultDir || 'desc' };
    const key = sort.dataset.sort;
    const text = key === 'category' || key === 'institution';
    const dir = cur.key === key ? (cur.dir === 'asc' ? 'desc' : 'asc') : text ? 'asc' : 'desc';
    sortBy.set(table.id, { key, dir });
    dash.draw(table.dataset.rows);
    return;
  }
  const nav = e.target.closest('.ux .ux-navlink');
  if (nav) {
    dash.setParams({ page: nav.dataset.page });
    dash.setLink(nav.dataset.page);
    document.querySelector('.ux .ux-main')?.scrollIntoView({ block: 'start' });
    return;
  }
  const ovtab = e.target.closest('.ux .ux-ovtab');
  if (ovtab) {
    dash.setParams({ ovtab: ovtab.dataset.ovtab });
    return;
  }
  const rview = e.target.closest('.ux .ux-rviewtab');
  if (rview) {
    dash.setParams({ rview: rview.dataset.rview });
    return;
  }
  const runitTab = e.target.closest('.ux .ux-runittab');
  if (runitTab) {
    dash.setParams({ runit: runitTab.dataset.runit });
    return;
  }
  const metric = e.target.closest('.ux .ux-metric');
  if (metric) {
    dash.setParams({ metric: metric.dataset.metric });
    return;
  }
  const tab = e.target.closest('.ux .ux-dimtab');
  if (tab) {
    dash.setParams({ dim: tab.dataset.dim });
    dash.setLink(pageOf(P()));
    return;
  }
  const gv = e.target.closest('.ux .ux-gviewtab');
  if (gv) {
    if (gpick.inst) closeFields();
    dash.setParams({ gview: gv.dataset.gview });
    return;
  }
  if (e.target.matches('.ux .ux-rcall input')) { dash.setParams({ rcall: e.target.checked ? 'yes' : 'no' }); return; }
  if (e.target.closest('.ux .ux-rcswap')) { dash.setParams({ rorder: dash.params().rorder === 'change' ? 'chart' : 'change' }); return; }
  if (e.target.matches('.ux .ux-rcradio input')) { dash.setParams({ [e.target.name]: e.target.value }); return; }
  if (e.target.matches('.ux .ux-gunit input')) { dash.setParams({ gunit: e.target.value }); return; }
  if (e.target.closest('.ux .ux-gclose')) { closeFields(); return; }
  if (e.target.matches('.ux .ux-gfields')) { setAllProgs(!e.target.checked); return; }
  if (e.target.closest('.ux .ux-reset')) {
    if (gpick.inst) closeFields();
    Object.keys(LISTS).forEach((f) => { sortBy.delete('ov-' + f); sortBy.delete('ovd-' + f); });
    const { gorder, forder, fporder, rorder } = dash.params(); // card and chart/table order are layout choices, not filters: Reset keeps them
    dash.resetParams();
    if (gorder) dash.setParams({ gorder });
    if (forder) dash.setParams({ forder });
    if (fporder === 'table') dash.setParams({ fporder });
    if (rorder === 'change') dash.setParams({ rorder });
    dash.draw('ov-list');
  }
});
// Compact View: the cards can be moved up and down (2026-12-02, user request; a third card 2026-12-07), so any of
// them can sit right under the filters. gorder lists the cards top to bottom.
const G_CARDS = ['strips', 'table', 'trend'];
function gOrder(p) {
  if (p.gorder === 'table') return ['table', 'strips', 'trend']; // the old two-card setting
  const o = String(p.gorder ?? '').split(',').filter((c) => G_CARDS.includes(c));
  return o.length === G_CARDS.length && new Set(o).size === o.length ? o : [...G_CARDS];
}
document.addEventListener('click', (e) => {
  if (e.target.closest('.ux .ux-fpswap')) { dash.setParams({ fporder: dash.params().fporder === 'table' ? 'chart' : 'table' }); return; }
  const mv = e.target.closest('.ux .ux-gmove');
  if (mv) {
    const o = gOrder(dash.params());
    const i = o.indexOf(mv.closest('[data-gcard]').dataset.gcard);
    if (i < 0) return;
    if (mv.dataset.dir === 'top') o.unshift(...o.splice(i, 1));
    else {
      const j = i + Number(mv.dataset.dir);
      if (j < 0 || j >= o.length) return;
      [o[i], o[j]] = [o[j], o[i]];
    }
    dash.setParams({ gorder: o.join(',') });
  }
  // Forecast page: its chart and table cards move up and down the same way (2026-12-07, user request); forder.
  const fm = e.target.closest('.ux .ux-fmove');
  if (fm) {
    const o = fOrder(dash.params());
    const i = o.indexOf(fm.closest('[data-fcard]').dataset.fcard);
    const j = i + Number(fm.dataset.dir);
    if (i < 0 || j < 0 || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
    dash.setParams({ forder: o.join(',') });
  }
});
const F_CARDS = ['chart', 'table'];
function fOrder(p) {
  const o = String(p.forder ?? '').split(',').filter((c) => F_CARDS.includes(c));
  return o.length === F_CARDS.length && new Set(o).size === o.length ? o : [...F_CARDS];
}
document.addEventListener('change', (e) => {
  if (e.target.matches('.ux .ux-ovcol')) dash.setParams({ ovcol: e.target.value });
  if (e.target.matches('.ux .ux-md')) dash.setParams({ md: e.target.checked ? 'in' : 'out' });
  if (e.target.matches('.ux #f-stem')) {
    const on = e.target.checked, f = fieldOf(P());
    const st = DATA_X('stem');
    const keep = !on || f === ALL_F || (isCip2(f) && st.status === 'ok' && st.data.some((r) => r.category === f));
    dash.setParams(keep ? { stem: on ? 'yes' : 'no' } : { stem: 'yes', field: ALL_F });
  }
  if (e.target.matches('.ux .ux-stu input')) dash.setParams({ stu: e.target.value });
  if (e.target.matches('.ux .ux-ov3col')) dash.setParams({ ovcol: e.target.value });
  if (e.target.matches('.ux .ux-ovview input')) dash.setParams({ ovview: e.target.value });
  if (e.target.matches('.ux .ux-level')) {
    // Year of study is undergraduate-only, so moving to Graduate clears it.
    const clear = e.target.value === 'Graduate' && fieldOf(P()).startsWith('Year of study: ');
    dash.setParams(clear ? { level: e.target.value, field: ALL_F } : { level: e.target.value });
  }
});
document.addEventListener('input', (e) => {
  if (e.target.matches('.ux .ux-search')) dash.draw('dim-rows');
});

// Breakdown pages (York's mix, Gains and losses, Breakdown table) are hidden for now (user request,
// 2026-11-07). Set SHOW_BREAKDOWNS to true to bring them back; the code and data are untouched.
const SHOW_BREAKDOWNS = false;
const BREAKDOWN_PAGES = ['mix', 'gains', 'table'];
// 'share' (Share of Ontario) was removed at the user's request; old links fall back to the overview.
// The pages this build has: gen.py sets window.DASH_PAGES (the basic site has fewer than the advanced one).
const PAGES = [...(window.DASH_PAGES ?? ['overview', 'growth', 'ranking', 'institutions', 'forecast']), ...(SHOW_BREAKDOWNS ? BREAKDOWN_PAGES : [])];
const pageOf = (p) => (PAGES.includes(p.page) ? p.page : 'overview');
if (!SHOW_BREAKDOWNS) {
  document.querySelectorAll('.ux .ux-nav-breakdowns').forEach((el) => { el.hidden = true; });
}

// Filters that change nothing on the open page are disabled, with the reason as a tooltip.
// Pages added by other builds can name a reason the one-file filters don't apply to them.
const IDLE_SUBSETS = {};
function idleFilters(p) {
  const page = pageOf(p);
  const off = {};
  if (page === 'share') off['f-group'] = 'The share of Ontario chart compares York with all of Ontario, not with a comparison group.';
  // These charts show every year; the year only matters once the Growth panel is open (it ends the change).
  if (page === 'forecast') off['f-year'] = 'Forecasts always start from the latest year of data, so the year doesn’t change them.';
  if (page === 'share' || (page === 'growth' && !gpick.inst)) off['f-year'] = 'This chart shows every year from 2012-13 on, so the year doesn’t change it.' + (page === 'growth' ? ' Click a line: the year then sets the end of each field’s change.' : '');
  if (page === 'growth' && gView(p) === 'field') {
    delete off['f-year']; // the year ends the change in the lists and the table
    off['f-field'] = 'Pick the field in the list below.';
    for (const id of ['f-citizen', 'f-gender']) off[id] = 'Fields and programs aren’t cross-tabulated with this filter, so it doesn’t change this view.';
  }
  if (BREAKDOWN_PAGES.includes(page)) {
    for (const id of ['f-credential', 'f-studyyear', 'f-citizen', 'f-gender']) off[id] = 'The breakdowns aren’t cross-tabulated with this filter, so it doesn’t change them.';
    off['f-field'] = 'The breakdowns aren’t cross-tabulated with this filter. To see a field’s programs, open it in the Field of study tab.';
  }
  if (IDLE_SUBSETS[page])
    for (const id of ['f-credential', 'f-studyyear', 'f-citizen', 'f-gender']) off[id] = IDLE_SUBSETS[page];
  if (stemOn(p)) for (const id of ['f-citizen', 'f-gender']) off[id] ??= 'STEM fields only is ticked: the citizenship and gender files aren’t broken down by program, so they can’t be combined with it.';
  if (p.level === 'Graduate' && !off['f-studyyear']) off['f-studyyear'] = 'Year of study is reported for undergraduates only.';
  return off;
}

function greyFilters(p) {
  const off = idleFilters(p);
  document.querySelectorAll('.ux .ux-filters select').forEach((s) => {
    s.disabled = s.id in off;
    s.closest('.ux-field').title = off[s.id] ?? '';
  });
}
dash.onData(() => {
  const p = P();
  const page = pageOf(p);
  greyFilters(p);
  syncWide();
  document.querySelectorAll('.ux .ux-navlink').forEach((b) => {
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelectorAll('.ux .ux-page').forEach((s) => { s.hidden = !s.dataset.page.split(' ').includes(page); });
  document.querySelectorAll('.ux [data-view]').forEach((v) => { v.hidden = v.dataset.view !== page; });
  document.querySelectorAll('.ux .ux-level').forEach((s) => { s.value = p.level; });
  const unit = gHeads(p) ? 'heads' : 'pct';
  document.querySelectorAll('.ux .ux-gunit input').forEach((r) => { r.checked = r.value === unit; });
  document.querySelectorAll('.ux [data-gunit]').forEach((n) => { n.hidden = n.dataset.gunit !== unit; });
  const gv = gView(p);
  document.querySelectorAll('.ux .ux-gviewtab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gview === gv)));
  document.querySelectorAll('.ux [data-gpanel]').forEach((c) => { c.hidden = c.dataset.gpanel !== gv; });
  document.querySelectorAll('.ux .ux-sw[data-i]').forEach((s) => { s.style.background = dash.colors[Number(s.dataset.i)]; });
  document.querySelectorAll('.ux .ux-sw[data-muted]').forEach((s) => { s.style.background = MUTED; });
  document.querySelectorAll('.ux .ux-dimtab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dim === p.dim)));
  const mt = ['change_base', 'change_prev'].includes(p.metric) ? p.metric : 'change_base'; // same fallback as rkMetric (declared later)
  document.querySelectorAll('.ux .ux-metric').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.metric === mt)));
  // Ranking page tabs: the ranking bars or the 3D bars by year.
  const rv = p.rview === '3d' ? '3d' : 'bars';
  document.querySelectorAll('.ux .ux-rviewtab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rview === rv)));
  document.querySelectorAll('.ux [data-rview-panel]').forEach((c) => { c.hidden = c.dataset.rviewPanel !== rv; });
  // Overview tabs.
  const ot = ovTab(p);
  document.querySelectorAll('.ux .ux-ovtab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ovtab === ot)));
  document.querySelectorAll('.ux [data-ovpanel]').forEach((c) => { c.hidden = c.dataset.ovpanel !== ot; });
  const panelOf = (s) => s.closest('[data-ovpanel]')?.dataset.ovpanel;
  document.querySelectorAll('.ux .ux-ovcol').forEach((s) => { s.value = ovCol(p, panelOf(s)); });
  document.querySelectorAll('.ux .ux-ov3col').forEach((s) => { s.value = ov3Col(p, panelOf(s)); });
  // The chart type radio, and the note sentences for that type.
  const ovv = ['bar', 'heat', 'bump', 'small'].includes(p.ovview) ? p.ovview : 'heat';
  document.querySelectorAll('.ux .ux-ovview input').forEach((r) => { r.checked = r.value === ovv; });
  document.querySelectorAll('.ux [data-ovv]').forEach((n) => { n.hidden = !n.dataset.ovv.split(' ').includes(ovv); });
  document.querySelectorAll('.ux .ux-first-year').forEach((n) => { n.hidden = p.year !== FIRST; });
  const filtered = !allStudents(p);
  document.querySelectorAll('.ux .ux-no-intl').forEach((n) => { n.hidden = !filtered; });
  document.querySelectorAll('.ux .ux-no-grad').forEach((n) => { n.hidden = p.level === 'All levels'; });
  document.querySelectorAll('.ux .ux-no-fy').forEach((n) => { n.hidden = !(filtered || p.level === 'Graduate'); });
  document.querySelectorAll('.ux .ux-md').forEach((c) => { c.checked = p.md !== 'out'; });
  document.querySelectorAll('.ux #f-stem').forEach((c) => { c.checked = stemOn(p); });
  document.querySelectorAll('.ux .ux-stem-on').forEach((n) => { n.hidden = !stemOn(p); });
  document.querySelectorAll('.ux').forEach((n) => n.classList.toggle('is-stem', stemOn(p)));
  const go = gOrder(p);
  document.querySelectorAll('.ux [data-gcard]').forEach((c) => {
    const k = go.indexOf(c.dataset.gcard);
    c.style.order = k;
    c.querySelectorAll('.ux-gmove').forEach((b) => { b.hidden = b.dataset.dir === '1' ? k === go.length - 1 : k === 0; });
  });
  const fo = fOrder(p);
  document.querySelectorAll('.ux [data-fcard]').forEach((c) => {
    const k = fo.indexOf(c.dataset.fcard);
    c.style.order = k;
    c.querySelectorAll('.ux-fmove').forEach((b) => { b.hidden = b.dataset.dir === '1' ? k === fo.length - 1 : k === 0; });
  });
  document.querySelectorAll('.ux .ux-fpmain').forEach((g) => g.classList.toggle('is-table-first', p.fporder === 'table'));
  document.querySelectorAll('.ux #ranking').forEach((s) => s.classList.toggle('is-change-first', p.rorder === 'change'));
  const stu = p.stu === 'intl' || stuBoth(p) ? p.stu : 'dom';
  document.querySelectorAll('.ux .ux-stu input').forEach((r) => { r.checked = r.value === stu; });
  document.querySelectorAll('.ux .ux-stu-both').forEach((n) => { n.hidden = stu !== 'both'; });
  document.querySelectorAll('.ux .ux-no-md').forEach((n) => { n.hidden = !(p.md === 'out' && p.level === 'All levels' && subsetOf(fieldOf(p))); });
  document.querySelectorAll('.ux .ux-field-off').forEach((n) => { n.hidden = !filtered; });
  if (p.dim === 'cip') { dash.setParams({ dim: 'cip2' }); return; } // Detailed programs now open inside Field of study
  const d = dash.data('cmp_' + p.dim);
  const empty = d.status === 'ok' && !(bySel(d.data).get(cmpKey(p)) ?? []).some((r) => r.york > 0);
  document.querySelectorAll('.ux .ux-dim').forEach((s) => {
    const on = s.dataset.dim === p.dim;
    s.hidden = !on;
    s.querySelectorAll('.ux-empty').forEach((n) => { n.hidden = !(on && empty); });
    s.querySelectorAll('.ux-dim-body').forEach((b) => { b.hidden = !on || empty; });
  });
});

// Words that follow the filters.
dash.draw('sel-level', (el) => { el.textContent = P().level.toLowerCase(); });
dash.draw('sel-year', (el) => { el.textContent = shortYear(P().year); });
dash.draw('sel-group', (el) => { el.textContent = P().group; });
dash.draw('sel-field', (el) => {
  const f = fieldOf(P());
  const s = subsetOf(f);
  if (f === ALL_F) el.textContent = 'all students';
  else if (!s) el.textContent = f; // with its CIP code, like the field list
  else {
    const v = catLabel(s, f.slice(s.prefix.length));
    el.textContent = s.word ? `${s.word} ${s.id === 'citizen' ? v : v.toLowerCase()}` : v.toLowerCase();
  }
});
// Field list: fields with York students first, with York's headcount and York's growth in the field since 2012-13
// against the comparison group's combined growth, the same figures as the Growth list and chart
// (green when York grew faster, red when slower).
// Temporary (2026-11-11, user request): plain field list, just "52 Business and management", no York count,
// growth suffix or colour. Set to false to bring them back.
const FIELD_PLAIN = true;
dash.draw('field-select', (sel) => {
  const t = dash.data('totals');
  const g = dash.data('group_totals');
  const p = P();
  sel.onchange = () => dash.setParams({ field: sel.value });
  if (t.status !== 'ok' || g.status !== 'ok') {
    const cur = fieldCode(p) ? fieldOf(p) : ALL_F;
    sel.replaceChildren(...[ALL_F, cur].filter((f, i, a) => a.indexOf(f) === i).map((f) => new Option(fieldName(f), f)));
    sel.value = cur;
    return;
  }
  const fields = [...new Set(t.data.filter((r) => isCip2(r.field)).map((r) => r.field))].sort((a, b) => d3.ascending(fieldName(a), fieldName(b)));
  const york = new Map(t.data.filter((r) => r.institution === FOCUS && r.level === p.level && r.year === p.year && isCip2(r.field))
    .map((r) => [r.field, r]));
  const peers = new Map(g.data.filter((r) => r.group === p.group && r.level === p.level && r.year === p.year && isCip2(r.field))
    .map((r) => [r.field, r.change_base]));
  const growth = (f) => {
    const y = york.get(f)?.change_base, pc = peers.get(f);
    return y == null || pc == null ? null : { y, pc };
  };
  const tone = (f) => {
    const r = growth(f);
    if (!r || r.y === r.pc) return '';
    return r.y > r.pc ? 'is-above' : 'is-below';
  };
  const count = (f) => york.get(f)?.headcount ?? 0;
  const at = fields.filter((f) => count(f) > 0);
  const not = fields.filter((f) => !(count(f) > 0));
  const option = (f, withCount) => {
    if (FIELD_PLAIN) withCount = false;
    const r = growth(f);
    const chg = r ? `  ·  since 2012-13: York ${fmtD(r.y)} vs peers ${fmtD(r.pc)}` : '';
    const o = new Option(withCount ? `${fieldName(f)}  ·  York ${fmtN(count(f))}${chg}` : fieldName(f), f);
    o.className = withCount ? tone(f) : '';
    return o;
  };
  const group = (label, list, withCount) => {
    const og = document.createElement('optgroup');
    og.label = label;
    og.append(...list.map((f) => option(f, withCount)));
    return og;
  };
  const head = FIELD_PLAIN ? `Fields with York students (${at.length})` : p.year === FIRST ? `Fields with York students (${at.length})` : `Fields with York students (${at.length}): growth since 2012-13, York vs ${p.group}`;
  // Fields without York students (2026-12-07, user request): listed in their own section at the bottom, so the list is complete.
  // Overview (2026-12-02, user request): fields split by York's growth since 2012-13 against the median of the
  // other universities in the comparison group (same field, level and year). Ties count as above.
  let groups = [group(head, at, true)];
  if (pageOf(p) === 'overview' && p.year !== FIRST) {
    const others = new Set(membersOf(p.group).filter((u) => u !== FOCUS));
    const byField = d3.group(t.data.filter((r) => others.has(r.institution) && r.level === p.level && r.year === p.year
      && isCip2(r.field) && r.change_base != null && Number.isFinite(+r.change_base)), (r) => r.field);
    const side = (f) => {
      const y = york.get(f)?.change_base;
      const med = d3.median(byField.get(f) ?? [], (r) => +r.change_base);
      return y == null || !Number.isFinite(+y) || med == null ? 'none' : +y >= med ? 'above' : 'below';
    };
    const by = d3.group(at, side);
    const list = (k) => by.get(k) ?? [];
    groups = [['above', 'Above median'], ['below', 'Below median'], ['none', 'No growth figure (no students in 2012-13)']]
      .filter(([k]) => list(k).length).map(([k, label]) => group(`${label} (${list(k).length})`, list(k), true));
  }
  if (not.length) groups.push(group(`Fields with no York students (${not.length})`, not, false));
  sel.replaceChildren(new Option(ALL_F), ...groups);
  sel.value = fieldCode(p) ? fieldOf(p) : ALL_F;
  sel.classList.remove('is-above', 'is-below');
  const cur = !FIELD_PLAIN && fieldCode(p) && count(fieldOf(p)) > 0 ? tone(fieldOf(p)) : '';
  if (cur) sel.classList.add(cur);
});
dash.draw('members', (el) => {
  if (!gate(el, ['peer_groups'])) return;
  el.textContent = membersOf(P().group).join(', ') || '—';
});

dash.draw('group-select', (sel) => {
  const g = dash.data('peer_groups');
  const p = P();
  const names = g.status === 'ok'
    ? [...new Set(g.data.slice().sort((a, b) => Number(a.order) - Number(b.order)).map((r) => r.group))]
    : [p.group];
  // The last group opens a submenu of its universities (see the filter dropdowns); the count shows a partial pick.
  const all = g.status === 'ok' ? DATA('peer_groups').data.filter((r) => r.group === OTHERS).length : 0;
  const out = exclOf(p).size;
  sel.replaceChildren(...names.map((n) => {
    const o = new Option(n === OTHERS && out ? `${n} (${all - out} of ${all})` : n, n);
    if (n === OTHERS) o.dataset.sub = '1';
    return o;
  }));
  sel.value = p.group;
  sel.onchange = () => dash.setParams({ group: sel.value });
});
// Gender, citizenship, credential and year of study lists: categories with York students first, largest first,
// with York's headcount in the selected level and year. Picking one clears the other filters.
const subsetIndex = memo((rows) => {
  const m = new Map(); // prefix|level|year -> Map(field -> York headcount)
  for (const r of rows) {
    const s = subsetOf(r.field);
    if (!s) continue;
    const k = `${s.prefix}|${r.level}|${r.year}`;
    if (!m.has(k)) m.set(k, new Map());
    const cats = m.get(k);
    cats.set(r.field, (cats.get(r.field) ?? 0) + (r.institution === FOCUS ? r.headcount : 0));
  }
  return m;
});
dash.draw('subset-select', (sel) => {
  const s = SUBSETS.find((x) => x.id === sel.dataset.subset);
  const t = dash.data('totals');
  const p = P();
  const cur = fieldOf(p).startsWith(s.prefix) ? fieldOf(p) : '';
  sel.onchange = () => dash.setParams({ field: sel.value || ALL_F });
  const label = (f) => catLabel(s, f.slice(s.prefix.length));
  if (t.status !== 'ok') {
    sel.replaceChildren(new Option(s.all, ''), ...(cur ? [new Option(label(cur), cur)] : []));
    sel.value = cur;
    return;
  }
  const cats = subsetIndex(t.data).get(`${s.prefix}|${p.level}|${p.year}`) ?? new Map();
  const list = [...cats.keys()];
  if (s.id === 'studyyear') list.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  else list.sort((a, b) => d3.descending(cats.get(a), cats.get(b)) || d3.ascending(a, b));
  const at = list.filter((f) => cats.get(f) > 0);
  // The basic site lists citizenship by country name only, without York's count (2026-12-09, user request).
  const names = window.DASH_BASIC && s.id === 'citizen';
  const item = (f, withCount) => new Option(withCount && !names ? `${label(f)}  ·  York ${fmtN(cats.get(f))}` : label(f), f);
  const group = (lbl, fs, withCount) => {
    const og = document.createElement('optgroup');
    og.label = lbl;
    og.append(...fs.map((f) => item(f, withCount)));
    return og;
  };
  const opts = [new Option(s.all, '')];
  if (!list.length) opts.push(group('Not reported for this study level', [], false));
  else opts.push(...at.map((f) => item(f, true))); // categories without York students aren't listed
  if (cur && !(cats.get(cur) > 0)) opts.push(new Option(label(cur), cur));
  sel.replaceChildren(...opts);
  sel.value = cur;
});

dash.draw('year-select', (sel) => {
  const t = dash.data('totals');
  const p = P();
  const years = t.status === 'ok' ? [...new Set(t.data.map((r) => r.year))].sort(d3.descending) : [p.year];
  sel.replaceChildren(...years.map((y) => new Option(shortYear(y), y)));
  sel.value = p.year;
  sel.onchange = () => dash.setParams({ year: sel.value });
});

// Headline figures. Each reads one row of one source.
const SOURCES = {
  totals: { index: byKeyRow, key: (p) => instKey(FOCUS, p), col: 'key' },
  group_totals: { index: byKeyRow, key: groupKey, col: 'key' },
  york_standing: { index: byKeyRow, key: groupKey, col: 'key' },
  york_ontario: { index: byKeyRow, key: (p) => `${fieldOf(p)}|${p.level}|${p.year}`, col: 'key' },
};
const rowOf = (id, p = P()) => SOURCES[id].index(dash.data(id).data).get(SOURCES[id].key(p));
const figure = (id, field, fmt, colored) => (el) => {
  if (!gate(el, [id])) return;
  const r = rowOf(id);
  if (!r || r[field] == null) {
    el.replaceChildren('—');
    return;
  }
  const s = cite('span', fmt(r[field]), id, field, SOURCES[id].col + '=' + enc(r[SOURCES[id].col]));
  if (colored) s.className = tone(r[field]);
  el.replaceChildren(s);
};
dash.draw('lede-york', figure('totals', 'headcount', fmtN));
dash.draw('lede-york-chg', figure('totals', 'change_base', fmtD));
dash.draw('lede-peer-chg', figure('group_totals', 'change_base', fmtD));
dash.draw('o-base', figure('york_ontario', 'change_base', fmtPt, true));
// "2 of 10": York's rank and how many were ranked.
const rank = (f0) => (el) => {
  const f = ovKey(f0);
  if (!gate(el, ['york_standing'])) return;
  if (f0 === 'dom_growth' && stuBoth(P())) {
    const r = rowOf('york_standing', P());
    const one = (k) => (r?.['rank_' + k] == null ? '—' : `${r['rank_' + k]} of ${r['n_' + k]}`);
    el.replaceChildren(`${one('dom_growth')} domestic · ${one('intl_growth')} international`);
    return;
  }
  const r = rowOf('york_standing', ovP(f, P()));
  if (!r || r['rank_' + f] == null) {
    el.replaceChildren('—');
    return;
  }
  const where = 'key=' + enc(r.key);
  el.replaceChildren(cite('span', String(r['rank_' + f]), 'york_standing', 'rank_' + f, where), ' of ',
    cite('span', String(r['n_' + f]), 'york_standing', 'n_' + f, where));
};
['headcount', 'change_base', 'change_prev', 'intl_share', 'grad_share', 'dom_growth', 'ontario_share'].forEach((f) => dash.draw('r-' + f, rank(f)));

// Overview: one ranked list per measure, York highlighted, peers combined at the foot.
// heads: the count behind the measure, shown as initial, selected year and change.
// label: the % in the last column; value names its field and format when it isn't the list's own field.
const LISTS = {
  headcount: { fmt: fmtN, avg: true, peerRow: true, avgRow: true, heads: 'headcount', label: 'Univ\nShare', value: { field: 'ontario_share', fmt: fmtP } },
  grad_share: { fmt: fmtP, comb: true, heads: 'graduate', total: 'headcount', label: 'Grad\nShare' },
  grad_share_xmd: { fmt: fmtP, comb: true, heads: 'graduate_xmd', total: 'headcount_xmd', label: 'Grad\nShare' },
  dom_growth: { fmt: fmtD, comb: true, signed: true, heads: 'domestic', label: 'Domestic\nGrowth' },
  intl_growth: { fmt: fmtD, comb: true, signed: true, heads: 'international', label: 'Intl\nGrowth' },
  intl_share: { fmt: fmtP, comb: true, heads: 'international', label: 'Intl\nShare' },
};
const fmtHeadsChange = (v) => (v === 0 ? '0' : d3.format('+,')(v));
// Column headings sort their own table. # keeps each university's rank on the table's measure; Peers stays at the foot.
const OV_SORT_DEFAULT = { key: 'value', dir: 'desc' };
const OV_BOLD = new Set(['York', 'Ottawa', 'Western']);
const OV_LEFT_COLS = new Set(['rank', 'institution']); // lowest or A-Z on the first click
const OV_COL_NAMES = { from: 'Initial Heads', to: 'Selected Year Heads', change: 'Change in Heads', total: 'All Students' };
// A rate list shows the latest year at or before the Year filter (CUDO lags about two years) in which York and, when
// it's in the comparison, Toronto both have figures: without Toronto the comparison isn't worth showing (user's call;
// CUDO lists Toronto's fall 2021 and 2022 rates as 0.9, so they're dropped). Its charts stop at that year too.
const RATE_NEEDS = ['Toronto'];
const rateNeed = (p) => [FOCUS, ...RATE_NEEDS.filter((n) => membersOf(p.group).includes(n))];
const rateYear = (f, p) => {
  const need = rateNeed(p);
  const has = new Map();
  for (const r of dash.data('totals').data) {
    if (r.field !== ALL_F || r.level !== p.level || r[f] == null || r.year > p.year || !need.includes(r.institution)) continue;
    has.set(r.year, (has.get(r.year) ?? 0) + 1);
  }
  const ys = [...has].filter(([, n]) => n === need.length).map(([y]) => y).sort(d3.ascending);
  return ys.length ? ys[ys.length - 1] : p.year;
};
const ovP = (f, p) => (LISTS[f]?.rate ? { ...p, year: rateYear(f, p) } : p);
const fmtRatePts = (v) => fmtPt(v * 100);
const RATE_NAMES = { from: 'Fall 2012 retention', change: 'Change since fall 2012 (pts)' };
const ovColName = (f, col) => (LISTS[f].rate && RATE_NAMES[col] ? RATE_NAMES[col] : col === 'total' && LISTS[f].totalLabel ? LISTS[f].totalLabel.replace('\n', ' ') : OV_COL_NAMES[col] ?? LISTS[f].label.replace('\n', ' '));
// A tab's table shows one number column, so its sort falls back to that column when it sorted on one now hidden.
function ovDetailSort(f, p) {
  const col = ovCol(p, f);
  const s = sortBy.get('ovd-' + f);
  return s && (OV_LEFT_COLS.has(s.key) || s.key === col) ? s : { key: col, dir: 'desc' };
}
// One list's rows, sorted, plus the group's members added together (not ranked), for the table and its 3D chart.
function ovRecords(f, p, sort) {
  p = ovP(f, p);
  const spec = LISTS[f];
  const h = spec.heads;
  const vf = spec.value?.field ?? f;
  const pool = new Set([FOCUS, ...membersOf(p.group)]);
  const totals = dash.data('totals').data;
  const tBy = byKeyRow(totals);
  const record = (row, base, source, institution, rank) => {
    const from = base?.[h] ?? null, to = row[h] ?? null;
    return { row, base, source, institution, rank, from, to, change: from == null || to == null ? null : to - from,
      total: spec.total ? row[spec.total] ?? null : null, value: row[vf] ?? null };
  };
  const records = totals
    .filter((r) => r.field === fieldOf(p) && r.level === p.level && r.year === p.year && pool.has(r.institution) && r[f] != null)
    .sort((a, b) => b[f] - a[f])
    .map((r, i) => record(r, tBy.get(`${r.field}|${r.institution}|${r.level}|${FIRST}`), 'totals', r.institution, i + 1))
    .sort(cmpOn(sort.key, sort.dir));
  const gBy = byKeyRow(dash.data('group_totals').data);
  const comb = gBy.get(groupKey(p));
  const combined = (spec.comb || spec.peerRow) && comb && comb[f] != null
    ? record(comb, gBy.get(`${p.group}|${fieldOf(p)}|${p.level}|${FIRST}`), 'group_totals', spec.rate ? 'Peers avg.' : 'Peers', null) : null;
  // avgRow: the average university in the group too (each year's total over the members with figures that year).
  const per = (r, k) => (r?.[k] == null || !r.members ? null : r[k] / r.members);
  const average = spec.avgRow && combined ? (() => {
    const from = per(combined.base, h), to = per(combined.row, h);
    return { institution: 'Peers avg.', title: 'The average university in the group: each figure is the peers’ total divided by the number of universities.', rank: null, plain: true, from: from == null ? null : Math.round(from), to: to == null ? null : Math.round(to),
      change: from == null || to == null ? null : Math.round(to) - Math.round(from), value: per(combined.row, vf) };
  })() : null;
  return { records, combined, average };
}

// Domestic vs international growth with Both picked: one table with both growth rates, sorted on either.
const BOTH_SORT = { key: 'dvalue', dir: 'desc' };
function bothRows(p) {
  const by = { key: 'value', dir: 'desc' };
  const col = ovCol(p, 'dom_growth'); // the Column shown dropdown: both kinds show that column
  const d = ovRecords('dom_growth', p, by), i = ovRecords('intl_growth', p, by);
  const iBy = new Map(i.records.map((r) => [r.institution, r]));
  const names = [...new Set([...d.records, ...i.records].map((r) => r.institution))];
  const dBy = new Map(d.records.map((r) => [r.institution, r]));
  const rows = names.map((n) => ({ institution: n, dvalue: dBy.get(n)?.[col] ?? null, ivalue: iBy.get(n)?.[col] ?? null, d: dBy.get(n), i: iBy.get(n) }));
  for (const k of ['dvalue', 'ivalue']) rows.filter((r) => r[k] != null).sort((a, b) => b[k] - a[k]).forEach((r, n) => { r['rank_' + k] = n + 1; });
  const sort = sortBy.get('ovd-both') ?? BOTH_SORT;
  rows.sort(cmpOn(sort.key, sort.dir));
  const comb = d.combined || i.combined ? { institution: 'Peers', dvalue: d.combined?.[col] ?? null, ivalue: i.combined?.[col] ?? null, d: d.combined, i: i.combined } : null;
  return { rows, comb, sort, col };
}
function drawOvBoth(el, p) {
  const { rows, comb, sort, col } = bothRows(p);
  const COLW = { from: 'Initial Heads', to: 'Year Heads', change: 'Change in Heads', value: 'Growth' }[col];
  const fmt = col === 'value' ? fmtD : col === 'change' ? fmtHeadsChange : fmtN;
  const signedCol = col === 'value' || col === 'change';
  const rankKey = sort.key === 'ivalue' ? 'ivalue' : 'dvalue'; // # is the rank on the growth column sorted (domestic otherwise)
  const span = (text, cls) => {
    const s = document.createElement('span');
    s.textContent = text;
    if (cls) s.className = cls;
    return s;
  };
  const cols = [
    { key: 'rank', label: '#', name: 'Rank' },
    { key: 'institution', label: 'University', name: 'University', left: true },
    { key: 'dvalue', label: `Domestic\n${COLW}`, name: `Domestic ${COLW.toLowerCase()}` },
    { key: 'ivalue', label: `Intl\n${COLW}`, name: `International ${COLW.toLowerCase()}` },
  ];
  const head = document.createElement('li');
  head.className = 'ux-li is-head';
  head.append(...cols.map((c) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ux-li-sort' + (c.left ? ' is-left' : '');
    b.textContent = c.label;
    b.dataset.col = c.key;
    const on = sort.key === c.key || (c.key === 'rank' && false);
    if (on) b.dataset.dir = sort.dir;
    b.title = (c.key === 'rank' ? 'Rank on the growth column sorted (domestic otherwise). ' : '') + 'Click to sort.';
    b.setAttribute('aria-label', `${c.name}: ${on ? `sorted ${sort.dir === 'asc' ? 'ascending' : 'descending'}, click to reverse` : 'click to sort'}`);
    b.onclick = () => {
      const key = c.key === 'rank' ? rankKey : c.key;
      const dir = sort.key === key ? (sort.dir === 'asc' ? 'desc' : 'asc') : c.key === 'institution' ? 'asc' : 'desc';
      sortBy.set('ovd-both', { key, dir });
      drawOvBoth(el, P());
      dash.draw('ov-3d');
      el.querySelector(`.ux-li-sort[data-col="${c.key}"]`)?.focus();
    };
    return b;
  }));
  const val = (v, rec, f) => {
    const field = col === 'value' ? f : LISTS[f].heads;
    const src = col === 'from' ? rec?.base : rec?.row;
    const s = v == null ? span('—') : src && col !== 'change' ? cite('span', fmt(v), rec.source, field, 'key=' + enc(src.key)) : span(fmt(v));
    s.className = signedCol ? tone(v) : '';
    s.classList.add('ux-li-v');
    return s;
  };
  const item = (r, cls) => {
    const li = document.createElement('li');
    li.className = 'ux-li' + (cls ? ' ' + cls : '') + (OV_BOLD.has(r.institution) ? ' is-bold' : '');
    if (cls === 'is-york') li.style.setProperty('--york', dash.colors[0]);
    const rk = r['rank_' + rankKey];
    li.append(span(rk == null ? '' : String(rk), 'ux-li-rank'), span(r.institution, 'ux-li-name'), val(r.dvalue, r.d, 'dom_growth'), val(r.ivalue, r.i, 'intl_growth'));
    return li;
  };
  const items = rows.map((r) => item(r, r.institution === FOCUS ? 'is-york' : ''));
  if (comb && peersRow()) items.push(item(comb, 'is-comb'));
  el.classList.add('ux-list-both');
  el.replaceChildren(head, ...items);
}
function drawOvList(el) {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  el.classList.remove('ux-list-both');
  if ('one' in el.dataset && el.dataset.field === 'dom_growth' && stuBoth(p)) return drawOvBoth(el, p);
  const f = ovKey(el.dataset.field);
  const spec = LISTS[f];
  // data-one: a tab's table, showing only the column picked in its dropdown.
  const one = 'one' in el.dataset;
  const col = ovCol(p, f);
  const sortId = (one ? 'ovd-' : 'ov-') + f;
  const sort = one ? ovDetailSort(f, p) : sortBy.get(sortId) ?? OV_SORT_DEFAULT;
  const h = spec.heads;
  const vf = spec.value?.field ?? f;
  const vfmt = spec.value?.fmt ?? spec.fmt;
  const { records, combined, average } = ovRecords(f, p, sort);
  const span = (text, cls) => {
    const s = document.createElement('span');
    s.textContent = text;
    if (cls) s.className = cls;
    return s;
  };
  const heading = () => {
    const li = document.createElement('li');
    li.className = 'ux-li is-head';
    const cols = [
      { key: 'rank', label: '#', name: 'Rank' },
      { key: 'institution', label: 'University', name: 'University', left: true },
      { key: 'from', label: 'Initial\nHeads', name: 'Initial heads', title: `Heads in ${shortYear(FIRST)}. ` },
      { key: 'to', label: 'Selected\nYear Heads', name: 'Selected year heads', title: `Heads in ${shortYear(p.year)}. ` },
      { key: 'change', label: 'Change\nin Heads', name: 'Change in heads' },
      ...(spec.total ? [{ key: 'total', label: spec.totalLabel ?? 'All\nStudents', name: ovColName(f, 'total'), title: `${spec.totalTitle ? spec.totalTitle(shortYear(p.year)) : `Every student at the university in ${shortYear(p.year)}, all levels`}; the share's denominator. ` }] : []),
      { key: 'value', label: spec.label, name: spec.label.replace('\n', ' ') },
    ].filter((c) => !one || OV_LEFT_COLS.has(c.key) || c.key === col)
      .filter((c) => !spec.rate || (c.key !== 'to' && c.key !== 'total'))
      .map((c) => (!spec.rate ? c : { ...c, ...{
        from: { label: 'Fall\n2012', name: 'Fall 2012 retention', title: 'Share of fall 2012 entrants back the next fall. ' },
        change: { label: 'Change\n(pts)', name: 'Change since fall 2012', title: 'Percentage points since fall 2012. ' },
        value: { label: `Fall\n${rateYear(f, p).slice(0, 4)}`, name: 'Retention', title: `Share of fall ${rateYear(f, p).slice(0, 4)} entrants back the next fall. ` },
      }[c.key] }));
    li.append(...cols.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ux-li-sort' + (c.left ? ' is-left' : '');
      b.textContent = c.label;
      b.dataset.col = c.key;
      b.title = (c.title ?? '') + 'Click to sort.';
      const on = sort.key === c.key;
      if (on) b.dataset.dir = sort.dir;
      b.setAttribute('aria-label', `${c.name}: ${on ? `sorted ${sort.dir === 'asc' ? 'ascending' : 'descending'}, click to reverse` : 'click to sort'}`);
      b.onclick = () => {
        const dir = on ? (sort.dir === 'asc' ? 'desc' : 'asc') : OV_LEFT_COLS.has(c.key) ? 'asc' : 'desc';
        sortBy.set(sortId, { key: c.key, dir });
        drawOvList(el);
        if (one) dash.draw('ov-3d'); // the chart's bars follow the table's order
        el.querySelector(`.ux-li-sort[data-col="${c.key}"]`)?.focus();
      };
      return b;
    }));
    return li;
  };
  const item = (d, cls) => {
    const li = document.createElement('li');
    li.className = 'ux-li' + (cls ? ' ' + cls : '') + (OV_BOLD.has(d.institution) ? ' is-bold' : '');
    if (cls === 'is-york') li.style.setProperty('--york', dash.colors[0]);
    if (d.title) li.title = d.title;
    const v = d.value == null ? span('—') : d.plain ? span(vfmt(d.value)) : cite('span', vfmt(d.value), d.source, vf, 'key=' + enc(d.row.key));
    if (spec.signed) v.className = tone(d.value);
    const hf = spec.rate ? fmtP : fmtN; // a rate list's from/to are rates, its change percentage points
    const all = [
      d.from == null ? span('—') : d.plain ? span(hf(d.from)) : cite('span', hf(d.from), d.source, h, 'key=' + enc(d.base.key)),
      d.to == null ? span('—') : d.plain ? span(fmtN(d.to)) : cite('span', fmtN(d.to), d.source, h, 'key=' + enc(d.row.key)),
      span(d.change == null ? '—' : spec.rate ? fmtRatePts(d.change) : fmtHeadsChange(d.change), tone(d.change)),
      d.total == null ? span('—') : d.plain ? span(fmtN(d.total)) : cite('span', fmtN(d.total), d.source, spec.total, 'key=' + enc(d.row.key)),
      v,
    ];
    const keep = (k) => (k !== 'total' || spec.total) && (k !== 'to' || !spec.rate);
    const cells = one ? [all[OV_COLS.indexOf(col)]] : all.filter((c, i) => keep(OV_COLS[i]));
    cells.forEach((c) => c.classList.add('ux-li-v'));
    li.append(span(d.rank == null ? '' : String(d.rank), 'ux-li-rank'), span(d.institution, 'ux-li-name'), ...cells);
    return li;
  };
  const items = records.map((d) => item(d, d.institution === FOCUS ? 'is-york' : ''));
  if (combined && peersRow()) items.push(item(combined, 'is-comb'));
  if (average) items.push(item(average, 'is-comb is-avg'));
  el.classList.toggle('ux-list-total', !!spec.total && !one);
  el.classList.toggle('ux-list-rate', !!spec.rate && !one);
  el.replaceChildren(heading(), ...items);
}
dash.draw('ov-list', drawOvList);

// Overview: a small chart under each list, York (and peers combined) every year.
function drawSpark(el) {
  if (!gate(el, ['totals', 'group_totals'], true)) return;
  const p = P();
  // Both: two small charts, domestic above international (never on one chart).
  if (el.dataset.field === 'dom_growth' && stuBoth(p) && !el.dataset.part) {
    el.replaceChildren(...[['dom_growth', 'Domestic'], ['intl_growth', 'International']].map(([f, t]) => {
      const wrap = document.createElement('div');
      const h = document.createElement('p');
      h.className = 'ux-both-h ux-spark-h';
      h.textContent = t;
      const c = document.createElement('div');
      c.className = 'ux-spark-part';
      c.dataset.field = f;
      c.dataset.part = '1';
      wrap.append(h, c);
      return wrap;
    }));
    el.querySelectorAll('.ux-spark-part').forEach(drawSpark);
    return;
  }
  const f = ovKey(el.dataset.field);
  const spec = LISTS[f];
  const york = { name: 'York', color: dash.colors[0],
    pts: dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.institution === FOCUS && r.level === p.level && r[f] != null) };
  if (spec.rate) { const last = ovP(f, p).year; york.pts = york.pts.filter((r) => r.year <= last); }
  const series = [york];
  const gRows = () => dash.data('group_totals').data.filter((r) => r.group === p.group && r.field === fieldOf(p) && r.level === p.level && r[f] != null);
  if (spec.comb) series.push({ name: spec.rate ? 'Peers average' : 'Peers combined', color: dash.colors[1], pts: gRows().filter((r) => !spec.rate || r.year <= ovP(f, p).year) });
  // Headcount: the peers' total would flatten York's line, so plot the average university in the group instead.
  if (spec.avg) {
    series.push({ name: 'Peers average', color: dash.colors[1],
      pts: gRows().filter((r) => r.members > 0).map((r) => ({ year: r.year, [f]: Math.round(r[f] / r.members) })) });
  }
  series.forEach((s) => s.pts.sort((a, b) => d3.ascending(a.year, b.year)));
  const years = [...new Set(series.flatMap((s) => s.pts.map((r) => r.year)))].sort(d3.ascending);
  const W = Math.max(120, el.clientWidth), H = 120;
  const { svg, tip } = svgIn(el, W, H);
  if (years.length < 2) return;
  const vals = series.flatMap((s) => s.pts.map((r) => r[s.k ?? f]));
  const lo = d3.min(vals), hi = d3.max(vals);
  const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.05 || 1;
  const y = d3.scaleLinear([spec.signed ? Math.min(0, lo - pad) : lo - pad, spec.signed ? Math.max(0, hi + pad) : hi + pad], [H - 18, 6]);
  const x = d3.scalePoint(years, [4, W - 4]);
  if (spec.signed) svg.append('line').attr('class', 'ux-rule').attr('x1', 0).attr('x2', W).attr('y1', y(0)).attr('y2', y(0)).attr('stroke-dasharray', '3 3');
  svg.append('line').attr('class', 'ux-axis-line').attr('x1', 0).attr('x2', W).attr('y1', H - 18).attr('y2', H - 18);
  svg.append('g').attr('class', 'ux-tick').selectAll('text').data([years[0], years[years.length - 1]]).join('text')
    .attr('x', (yr, i) => (i ? W : 0)).attr('y', H - 4).attr('text-anchor', (yr, i) => (i ? 'end' : 'start')).text(shortYear);
  const line = (s) => d3.line().x((r) => x(r.year)).y((r) => y(r[s.k ?? f]))(s.pts);
  svg.append('g').selectAll('path').data(series.slice().reverse()).join('path').attr('d', line)
    .attr('stroke-dasharray', (s) => s.dash ?? null)
    .style('fill', 'none').style('stroke', (s) => s.color).attr('stroke-width', (s) => (s === york ? 2 : 1.5))
    .attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
  const selYear = ovP(f, p).year;
  const sel = york.pts.find((r) => r.year === selYear);
  if (sel) svg.append('circle').attr('r', 3).attr('cx', x(sel.year)).attr('cy', y(sel[f])).style('fill', york.color);
  const rule = svg.append('line').attr('class', 'ux-rule').attr('y1', 4).attr('y2', H - 18).attr('opacity', 0);
  svg.append('rect').attr('width', W).attr('height', H).style('fill', 'transparent')
    .on('mousemove', (e) => {
      const mx = d3.pointer(e, svg.node())[0];
      const yr = years[d3.leastIndex(years, (v) => Math.abs(x(v) - mx))];
      rule.attr('x1', x(yr)).attr('x2', x(yr)).attr('opacity', 1);
      showTip(el, tip, e, shortYear(yr), series.map((s) => {
        const r = s.pts.find((d) => d.year === yr);
        return { color: series.length > 1 ? s.color : null, name: s.name, value: r ? spec.fmt(r[s.k ?? f]) : '—' };
      }));
    })
    .on('mouseleave', () => { tip.hidden = true; rule.attr('opacity', 0); });
}
dash.draw('ov-spark', drawSpark);

// The Growth page's radio: plot % change since 2012-13 (from v, indexed to 100) or number of heads (n).
const fmtChg = (v) => (Math.round(v) === 100 ? '0%' : d3.format('+.0%')(v / 100 - 1));
const gVal = (heads) => (heads ? (d) => d.n : (d) => d.v);
const gFmt = (heads) => (heads ? fmtN : fmtChg);

// Growth since 2012-13: York, peers combined, and each peer. Peers combined isn't plotted as heads:
// its total would squash every university at the bottom of the scale, so it's named in the tooltip instead.
// Clicking a line opens that institution's fields of study beside the chart (gpick, below).
dash.draw('growth', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  const tot = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level);
  const years = [...new Set(tot.map((r) => r.year))].sort(d3.ascending);
  const heads = gHeads(p);
  const val = gVal(heads), fmtV = gFmt(heads);
  const index = (rows) => {
    const base = rows.find((r) => r.year === FIRST);
    if (!base && !heads) return null; // no 2012-13 headcount: no % change to plot
    return rows.filter((r) => years.includes(r.year)).sort((a, b) => d3.ascending(a.year, b.year))
      .map((r) => ({ year: r.year, n: r.headcount, v: base ? (r.headcount / base.headcount) * 100 : null }));
  };
  const byInst = d3.group(tot, (r) => r.institution);
  const peers = membersOf(p.group).map((m) => ({ name: m, pts: index(byInst.get(m) ?? []) })).filter((s) => s.pts && s.pts.length > 1);
  const york = { name: FOCUS, color: dash.colors[0], pts: index(byInst.get(FOCUS) ?? []) ?? [] };
  const comb = { name: 'Peers combined', color: dash.colors[1],
    pts: index(dash.data('group_totals').data.filter((r) => r.group === p.group && r.field === fieldOf(p) && r.level === p.level)) ?? [] };
  const W = Math.max(260, el.clientWidth);
  const H = gpick.inst ? gHeight(el) : Math.round(Math.min(520, Math.max(280, W * 0.45)));
  const { svg, tip } = svgIn(el, W, H);
  if (!york.pts.length || !years.length) return;
  const picked = gpick.kind === 'inst' ? peers.find((s) => s.name === gpick.inst) ?? null : null;
  const mains = (heads ? [york] : [york, comb]).filter((s) => s.pts.length);
  const plotted = [...mains, ...peers];
  const all = plotted.flatMap((s) => s.pts.map(val));
  const peerVals = peers.flatMap((s) => s.pts.map(val)).sort(d3.ascending);
  // Clip only outliers on the % plot: peers far above the rest (a small school growing from a low base).
  const q90 = d3.quantile(peerVals, 0.9) ?? 100, top = peerVals[peerVals.length - 1] ?? 100;
  const peerHi = top - 100 > 2.5 * Math.max(q90 - 100, 1) ? q90 : top;
  const hi = heads ? d3.max(all) : Math.max(d3.max([york, comb], (s) => d3.max(s.pts, (d) => d.v)) ?? 100, peerHi);
  const y = d3.scaleLinear([heads ? 0 : Math.min(100, d3.min(all)), hi * 1.03], [H - 26, 10]).nice();
  const ticks = y.ticks(5);
  const left = measure(svg, ticks.map(fmtV)) + 8;
  const last = (s) => s.pts[s.pts.length - 1];
  const ends = mains.map((s) => ({ s, text: `${s.name === FOCUS ? 'York' : 'Peers'} ${fmtV(val(last(s)))}` }));
  if (picked) ends.push({ s: { ...picked, color: 'var(--color-fg)' }, text: `${picked.name} ${fmtV(val(last(picked)))}` });
  const right = measure(svg, ends.map((e) => e.text), 'ux-lbl') + 12;
  const x = d3.scalePoint(years, [left + 6, W - right]);
  yGrid(svg, y, ticks, fmtV, left, W - right + 4);
  if (!heads) svg.append('line').attr('class', 'ux-rule').attr('x1', left).attr('x2', W - right + 4).attr('y1', y(100)).attr('y2', y(100)).attr('stroke-dasharray', '4 3');
  yearAxis(svg, years, x, H, p.year);
  const clip = 'clip-growth-' + Math.random().toString(36).slice(2, 8);
  svg.append('clipPath').attr('id', clip).append('rect').attr('x', 0).attr('y', 0).attr('width', W).attr('height', H - 24);
  const line = d3.line().x((d) => x(d.year)).y((d) => y(val(d)));
  const peerPaths = svg.append('g').attr('clip-path', `url(#${clip})`).selectAll('path').data(peers).join('path')
    .attr('d', (s) => line(s.pts)).style('fill', 'none').style('stroke', MUTED).attr('stroke-width', 1.25)
    .attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
  const peerStyle = (near) => peerPaths
    .style('stroke', (s) => (s === picked ? 'var(--color-fg)' : s === near ? 'var(--color-fg-muted)' : MUTED))
    .attr('stroke-width', (s) => (s === picked ? 2.5 : s === near ? 2 : 1.25));
  peerStyle(null);
  if (picked) peerPaths.filter((s) => s === picked).raise();
  const isPicked = (s) => (s === york ? gpick.kind === 'inst' && gpick.inst === FOCUS : gpick.kind === 'comb');
  svg.append('g').selectAll('path').data(mains.slice().reverse()).join('path')
    .attr('d', (s) => line(s.pts)).style('fill', 'none').style('stroke', (s) => s.color)
    .attr('stroke-width', (s) => (s === york ? 2.5 : 2) + (isPicked(s) ? 1.5 : 0))
    .attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
  const labels = ends.map((e) => ({ ...e, y: y(val(last(e.s))) }));
  spread(labels, 14, 8, H - 30);
  svg.append('g').selectAll('text').data(labels).join('text').attr('class', 'ux-lbl ux-lbl-strong')
    .attr('x', W - right + 8).attr('y', (d) => d.y).attr('dy', '0.32em').style('fill', (d) => d.s.color).text((d) => d.text);
  const rule = svg.append('line').attr('class', 'ux-rule').attr('y1', 10).attr('y2', H - 26).attr('opacity', 0);
  const dots = svg.append('g');
  // The line nearest the pointer, within 14px.
  const nearest = (e, list) => {
    const [mx, my] = d3.pointer(e, svg.node());
    const yr = years[d3.leastIndex(years, (v) => Math.abs(x(v) - mx))];
    let near = null, best = 14;
    for (const s of list) {
      const d = s.pts.find((q) => q.year === yr);
      if (d && Math.abs(y(val(d)) - my) < best) { near = s; best = Math.abs(y(val(d)) - my); }
    }
    return near;
  };
  svg.append('rect').attr('x', left).attr('width', W - left).attr('y', 0).attr('height', H).style('fill', 'transparent')
    .on('click', (e) => {
      const s = nearest(e, plotted);
      if (s) openFields(s === comb ? { kind: 'comb', inst: p.group } : { kind: 'inst', inst: s.name });
    })
    .on('mousemove', (e) => {
      const [mx] = d3.pointer(e, svg.node());
      const yr = years[d3.leastIndex(years, (v) => Math.abs(x(v) - mx))];
      const at = (s) => s.pts.find((d) => d.year === yr);
      const near = nearest(e, peers);
      e.currentTarget.style.cursor = nearest(e, plotted) ? 'pointer' : '';
      peerStyle(near);
      rule.attr('x1', x(yr)).attr('x2', x(yr)).attr('opacity', 1);
      const shown = mains.filter((s) => at(s));
      dots.selectAll('circle').data(shown).join('circle').attr('r', 3.5).attr('cx', x(yr)).attr('cy', (s) => y(val(at(s)))).style('fill', (s) => s.color);
      const lines = shown.map((s) => ({ color: s.color, name: s.name, value: fmtV(val(at(s))) }));
      if (heads && at(comb)) lines.push({ color: comb.color, name: comb.name, value: fmtN(at(comb).n) });
      if (near) lines.push({ color: 'var(--color-fg-muted)', name: near.name, value: fmtV(val(at(near))) });
      showTip(el, tip, e, shortYear(yr) + (heads ? ' · heads' : ' · change since 2012-13'), lines);
    })
    .on('mouseleave', () => {
      tip.hidden = true;
      rule.attr('opacity', 0);
      dots.selectAll('circle').remove();
      peerStyle(null);
    });
});

// Fields of study for the institution clicked on the Growth chart: % change since 2012-13 or heads (the radio),
// fields that grew (green) above, fields that dropped (red) below, and a list of every field with its change.
// gpick.kind is 'inst' (one institution) or 'comb' (the comparison group combined); gpick.field is the highlighted field.
// Panel height from the whole chart row's width, so the charts grow with the window.
const gHeight = (el) => Math.round(Math.min(720, Math.max(460, (el.closest('.ux-gwrap')?.clientWidth ?? 1000) * 0.38)));
const GDRAWS = ['growth', 'gf-title', 'gf-chart', 'gf-list', 'gf-warn'];
// The source files aren't cross-tabulated: fields and programs aren't split by gender, citizenship, credential
// or year of study, so with one of those filters on, the panel can only show all students.
// The draw target stays visible (hidden targets aren't drawn); the message inside it comes and goes.
dash.draw('gf-warn', (box) => {
  const p = P();
  const s = subsetOf(fieldOf(p));
  if (!gpick.inst || !s) { box.replaceChildren(); return; }
  const el = document.createElement('p');
  el.className = 'ux-msg ux-gwarn';
  box.replaceChildren(el);
  const what = s.prefix.replace(': ', '').toLowerCase();
  const b = document.createElement('b');
  b.textContent = `${s.prefix}${catLabel(s, fieldOf(p).slice(s.prefix.length))}`;
  el.replaceChildren('The chart on the left shows ', b, `. The fields of study and programs on the right show all students: the source data doesn’t split them by ${what}, so the ${what} filter can’t apply to them.`);
});
// While the Growth panel is open, the menu moves to one row across the top so the charts get its column.
function syncWide() {
  const wide = !!gpick.inst && pageOf(P()) === 'growth' && gView(P()) === 'inst';
  document.querySelectorAll('.ux .ux-app').forEach((a) => a.classList.toggle('is-wide', wide));
}
function syncGpick() {
  const open = !!gpick.inst;
  syncWide();
  document.querySelectorAll('.ux .ux-gwrap').forEach((w) => {
    w.classList.toggle('is-open', open);
    w.classList.toggle('no-fields', gpick.allProgs);
  });
  document.querySelectorAll('.ux .ux-gside').forEach((n) => { n.hidden = !open; });
  document.querySelectorAll('.ux .ux-gminis-fields').forEach((n) => { n.hidden = gpick.allProgs; });
  document.querySelectorAll('.ux .ux-gfields').forEach((c) => { c.checked = !gpick.allProgs; });
  greyFilters(P());
}
function openFields(pick) {
  const same = gpick.kind === pick.kind && gpick.inst === pick.inst;
  Object.assign(gpick, pick);
  const was = !!document.querySelector('.ux .ux-app.is-wide');
  if (!same) Object.assign(gpick, { field: null, prog: null });
  syncGpick();
  GDRAWS.forEach((n) => dash.draw(n));
  // Opening moves the menu above the page, which pushes the chart down: bring it back into view.
  if (!was) document.querySelector('.ux #growth-card')?.scrollIntoView({ block: 'start' });
}
// The Show fields of study box: unticked hides the fields charts, and the programs charts and list show
// every detailed program at the institution (not just one field's). Stays as set until the page reloads.
function setAllProgs(all) {
  gpick.allProgs = all;
  gpick.prog = null;
  syncGpick();
  GDRAWS.forEach((n) => dash.draw(n));
}
function closeFields() {
  Object.assign(gpick, { kind: null, inst: null, field: null, prog: null });
  syncGpick();
  GDRAWS.forEach((n) => dash.draw(n));
}
// Picking a field highlights it in its charts and the list and shows its programs; picking it again clears it.
function pickField(f) {
  gpick.field = gField() === f ? '' : f;
  gpick.prog = null;
  redrawPicks();
}
// Picking a program highlights it in the programs charts and the list.
function pickProg(c) {
  gpick.prog = gProg() === c ? null : c;
  redrawPicks();
}
function redrawPicks() {
  ['gf-chart', 'gf-list'].forEach((n) => dash.draw(n));
  const it = document.querySelector('.ux .ux-gli[aria-selected="true"]');
  if (it) it.scrollIntoView({ block: 'nearest' });
}
// Fields (cip2) always fill the first pair of charts; the highlighted field's detailed programs (6-digit CIP)
// fill the second pair. The Field of study filter's field is the default highlight.
const gWord = (prog, n) => (prog ? (n === 1 ? 'program' : 'programs') : (n === 1 ? 'field' : 'fields'));
const gSources = (prog) => ['totals', 'group_totals', ...(prog ? ['cip', 'peer_groups'] : [])];
// The highlighted field: the one picked here ('' = none), else the Field of study filter's.
const gField = () => gpick.field ?? (isCip2(fieldOf(P())) ? fieldOf(P()) : null);
const gProg = () => gpick.prog ?? null;
const gEnd = (years, p) => (p.year !== FIRST && years.includes(p.year) ? p.year : years[years.length - 1]);
// cip rows by institution|level, parsed once.
const cipIndex = memo((rows) => d3.group(rows.map((r) => {
  const [institution, level, year] = r.slice.split('|');
  return { institution, level, year, category: r.category, headcount: Number(r.headcount) };
}), (r) => r.institution + '|' + r.level));
function programRows(p, code) {
  const idx = cipIndex(dash.data('cip').data);
  const insts = gpick.kind === 'comb' ? combOf(p.group) : [gpick.inst];
  const by = new Map(); // category|year -> summed headcount
  for (const inst of insts)
    for (const r of idx.get(inst + '|' + p.level) ?? []) {
      if (code && !r.category.startsWith(code + '.')) continue; // no code: every program
      const k = r.category + '|' + r.year;
      by.set(k, (by.get(k) ?? 0) + r.headcount);
    }
  return [...by].map(([k, headcount]) => {
    const i = k.lastIndexOf('|');
    return { field: k.slice(0, i), year: k.slice(i + 1), headcount };
  });
}
// Series for the fields (prog false) or for the highlighted field's programs (prog true).
// Null while data loads; { years: [] } when there's nothing to show.
function gSeries(prog) {
  const p = P();
  if (!gpick.inst || gSources(prog).some((id) => dash.data(id).status !== 'ok')) return null;
  const f = gField();
  if (prog && !f && !gpick.allProgs) return { years: [], end: null, list: [], none: true };
  const rows = prog ? programRows(p, gpick.allProgs ? '' : f.split(' ')[0]) : gpick.kind === 'comb'
    ? dash.data('group_totals').data.filter((r) => r.group === p.group && r.level === p.level && isCip2(r.field))
    : dash.data('totals').data.filter((r) => r.institution === gpick.inst && r.level === p.level && isCip2(r.field));
  const years = [...new Set(rows.map((r) => r.year))].sort(d3.ascending);
  if (!years.length) return { years, end: null, list: [] };
  const end = gEnd(years, p);
  const list = [];
  for (const [field, rs] of d3.group(rows, (r) => r.field)) {
    const n = new Map(rs.map((r) => [r.year, r.headcount]));
    const at = (yr) => n.get(yr) ?? 0; // a year without a row: no students that year
    const base = at(FIRST), last = at(end);
    if (!base && !last) continue;
    list.push({
      field, name: prog ? programTitle(field) : fieldName(field), base, last,
      rate: base ? last / base - 1 : null, // null: no students in 2012-13 (new)
      up: !base || last >= base,
      pts: years.map((yr) => ({ year: yr, v: base ? (at(yr) / base) * 100 : null, n: at(yr) })),
    });
  }
  // A program title shared by more than one code keeps its code in brackets.
  const dup = d3.rollup(list, (v) => v.length, (d) => d.name);
  for (const d of list) if (dup.get(d.name) > 1) d.name += ` (${d.field.split(' ')[0]})`;
  return { years, end, list };
}
const fieldSeries = memoKey(() => gSeries(false));
const progSeries = memoKey(() => gSeries(true));
// Recomputed at most once per draw pass: the key changes with the params, the pick and the data status.
function memoKey(fn) {
  let key = null, val = null;
  return () => {
    const k = JSON.stringify([P(), gpick, gField(), ['totals', 'group_totals', 'cip', 'peer_groups'].map((id) => dash.data(id).status)]);
    if (k !== key) { key = k; val = fn(); }
    return val;
  };
}
const rateText = (d) => (d.rate == null ? 'new' : fmtD(d.rate));
dash.draw('gf-title', (el) => {
  if (!gpick.inst) return;
  const p = P();
  const fs = fieldSeries();
  const b = document.createElement('b');
  b.textContent = gpick.kind === 'comb' ? `${p.group} combined` : gpick.inst;
  const span = (fs && fs.end ? `, ${shortYear(FIRST)} to ${shortYear(fs.end)}` : '') + (subsetOf(fieldOf(p)) ? ' · all students' : '');
  el.replaceChildren(gpick.allProgs ? 'All detailed programs at ' : 'Fields of study and detailed programs at ', b, ` · ${p.level.toLowerCase()}${span}`);
});
dash.draw('gf-chart', (el) => {
  const prog = el.dataset.kind === 'prog';
  if (!gpick.inst || !gate(el, gSources(prog), true)) return;
  const up = el.dataset.dir === 'up';
  const total = gHeight(el);
  const W = Math.max(220, el.clientWidth), H = Math.max(180, Math.round((total - 8) / 2));
  const { svg, tip } = svgIn(el, W, H);
  const fs = prog ? progSeries() : fieldSeries();
  const color = up ? 'var(--color-ok)' : 'var(--color-bad)';
  // The programs pair names its field above the top chart, with the grew : dropped count.
  const head = prog && up ? 18 : 0;
  if (head) {
    const f = gField();
    const name = gpick.allProgs ? 'All detailed programs' : f ? `Programs in ${fieldName(f)}` : 'Detailed programs';
    const list = fs && !fs.none ? fs.list : null;
    const g = list ? list.filter((d) => d.up).length : 0;
    const dn = list ? list.length - g : 0;
    // #grew / #dropped; nothing dropped: no ratio to show.
    const rv = dn ? (g / dn).toFixed(2) : '—';
    const ratio = list ? `(${g} grew : ${dn} dropped = ${rv})` : '';
    const rw = ratio ? measure(svg, [ratio], 'ux-lbl ux-lbl-strong') + 8 : 0;
    const t = svg.append('text').attr('class', 'ux-lbl ux-lbl-strong').attr('x', 0).attr('y', 12).style('fill', 'var(--color-fg)');
    t.append('tspan').text(fit(svg, name, Math.max(60, W - 4 - rw), 'ux-lbl ux-lbl-strong'));
    if (ratio) {
      t.append('tspan').text(' (').style('fill', 'var(--color-fg)');
      t.append('tspan').text(`${g} grew`).style('fill', 'var(--color-ok)');
      t.append('tspan').text(' : ').style('fill', 'var(--color-fg)');
      t.append('tspan').text(`${dn} dropped`).style('fill', 'var(--color-bad)');
      t.append('tspan').text(` = ${rv})`).style('fill', 'var(--color-fg)');
      t.append('title').text(`Grew ÷ dropped: ${g} ÷ ${dn}` + (dn ? ` = ${rv}` : ' (nothing dropped)'));
    }
  }
  if (prog && fs && fs.none) {
    if (up) svg.append('text').attr('class', 'ux-tick').attr('x', 0).attr('y', 34 + head).text(fit(svg, 'Pick a field (a line or the list) to see its programs.', W - 4));
    return;
  }
  const heads = gHeads(P());
  const val = gVal(heads), fmtV = gFmt(heads);
  // A field with no 2012-13 headcount has no % change to plot, but it does have heads.
  const series = fs ? fs.list.filter((d) => d.up === up && d.pts.length > 1 && (heads || d.rate != null)) : [];
  const count = fs ? fs.list.filter((d) => d.up === up).length : 0;
  svg.append('text').attr('class', 'ux-lbl ux-lbl-strong').attr('x', 0).attr('y', 12 + head).style('fill', color)
    .text(`${up ? 'Grew' : 'Dropped'} · ${count} ${gWord(prog, count)}`);
  if (!series.length) {
    const none = count ? (heads ? `These ${gWord(prog, 2)} have one year of data, so there’s no line to draw.` : `Only new ${gWord(prog, 2)}: no 2012-13 headcount to index.`) : `No ${gWord(prog, 1)} ${up ? 'grew' : 'dropped'}.`;
    svg.append('text').attr('class', 'ux-tick').attr('x', 0).attr('y', 34 + head).text(fit(svg, none, W - 4));
    return;
  }
  const years = fs.years;
  const vals = series.flatMap((s) => s.pts.map(val)).sort(d3.ascending);
  // Clip only outliers on the % plot: lines far above the rest (a small field growing from a few students).
  const sel = prog ? gProg() : gField();
  const hit = series.find((s) => s.field === sel);
  const q90 = d3.quantile(vals, 0.9), top = vals[vals.length - 1];
  // The picked line always fits.
  const hi = heads ? Math.max(1, top * 1.03) : Math.max(105, top - 100 > 2.5 * Math.max(q90 - 100, 1) ? q90 * 1.08 : top * 1.03, hit ? d3.max(hit.pts, (d) => d.v) * 1.03 : 0);
  const y = d3.scaleLinear([heads ? 0 : Math.min(100, vals[0]), hi], [H - 24, 22 + head]).nice();
  const ticks = y.ticks(4);
  const left = measure(svg, ticks.map(fmtV)) + 8;
  const right = 10;
  const lblText = hit ? `${fit(svg, hit.name, Math.max(80, W - left - 120), 'ux-glbl')} ${heads ? fmtN(hit.last) : rateText(hit)}` : '';
  const x = d3.scalePoint(years, [left + 4, W - right]);
  yGrid(svg, y, ticks, fmtV, left, W - right + 4);
  if (!heads) svg.append('line').attr('class', 'ux-rule').attr('x1', left).attr('x2', W - right + 4).attr('y1', y(100)).attr('y2', y(100)).attr('stroke-dasharray', '4 3');
  yearAxis(svg, years, x, H, fs.end);
  const clip = 'clip-gf-' + Math.random().toString(36).slice(2, 8);
  svg.append('clipPath').attr('id', clip).append('rect').attr('x', 0).attr('y', 16 + head).attr('width', W).attr('height', H - 40 - head);
  const line = d3.line().x((d) => x(d.year)).y((d) => y(val(d)));
  const paths = svg.append('g').attr('clip-path', `url(#${clip})`).selectAll('path').data(series).join('path')
    .attr('d', (s) => line(s.pts)).style('fill', 'none').style('stroke', color)
    .attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
  const style = (hov) => paths
    .attr('stroke-width', (s) => (s === hit ? 3 : s === hov ? 2.25 : 1.25))
    .style('opacity', (s) => (s === hit || s === hov ? 1 : hit ? 0.22 : 0.5));
  style(null);
  if (hit) {
    paths.filter((s) => s === hit).raise();
    const e = hit.pts.find((d) => d.year === fs.end) ?? hit.pts[hit.pts.length - 1];
    const ly = y(val(e));
    svg.append('circle').attr('r', 3.5).attr('cx', x(e.year)).attr('cy', ly).style('fill', color);
    // Name and change just above the end point (below it when that would leave the chart).
    svg.append('text').attr('class', 'ux-glbl').attr('x', x(e.year)).attr('y', ly < 40 + head ? ly + 16 : ly - 9)
      .attr('text-anchor', 'end').style('fill', color).text(lblText);
  }
  const nearest = (e) => {
    const [mx, my] = d3.pointer(e, svg.node());
    const yr = years[d3.leastIndex(years, (v) => Math.abs(x(v) - mx))];
    let near = null, best = 12;
    for (const s of series) {
      const d = s.pts.find((q) => q.year === yr);
      const dy = d ? Math.abs(y(val(d)) - my) : Infinity;
      if (dy < best) { near = s; best = dy; }
    }
    return { yr, near };
  };
  svg.append('rect').attr('x', left).attr('width', W - left).attr('y', 0).attr('height', H).style('fill', 'transparent')
    .on('click', (e) => { const { near } = nearest(e); if (near) (prog ? pickProg : pickField)(near.field); })
    .on('mousemove', (e) => {
      const { yr, near } = nearest(e);
      style(near);
      e.currentTarget.style.cursor = near ? 'pointer' : '';
      const s = near ?? hit;
      if (!s) { tip.hidden = true; return; }
      const d = s.pts.find((q) => q.year === yr);
      showTip(el, tip, e, `${s.name} · ${shortYear(yr)}`, [
        { name: 'Headcount', value: fmtN(d ? d.n : 0) },
        { name: 'Change since 2012-13', value: d && d.v != null ? fmtChg(d.v) : '—' },
        { name: `Change to ${shortYear(fs.end)}`, value: rateText(s) },
      ]);
    })
    .on('mouseleave', () => { tip.hidden = true; style(null); });
});
// The list: fields that grew, then fields that dropped; the highlighted field opens into its programs.
dash.draw('gf-list', (el) => {
  if (!gpick.inst || !gate(el, gSources(true), true)) return;
  el.style.height = gHeight(el) + 'px';
  const fs = fieldSeries();
  const sel = gField();
  const item = (d, sub) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ux-gli ' + (d.up ? 'is-up' : 'is-down') + (sub ? ' ux-gli-sub' : '');
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(sub ? d.field === gProg() : d.field === sel));
    b.title = `${d.name}: ${fmtN(d.base)} in ${shortYear(FIRST)}, ${fmtN(d.last)} in ${shortYear(fs.end)}`;
    const n = document.createElement('span');
    n.className = 'ux-gli-n';
    n.textContent = (sub ? '' : d.field === sel ? '▾ ' : '▸ ') + d.name;
    const v = document.createElement('span');
    v.className = 'ux-gli-v';
    v.textContent = rateText(d);
    b.append(n, v);
    b.onclick = () => (sub ? pickProg : pickField)(d.field);
    return b;
  };
  const head = (text, cls) => {
    const h = document.createElement('div');
    h.className = 'ux-glist-h ' + cls;
    h.textContent = text;
    return h;
  };
  // Biggest change first in each group; new ones top the gains.
  const order = (list) => [
    ...list.filter((d) => d.up).sort((a, b) => (b.rate ?? Infinity) - (a.rate ?? Infinity) || d3.descending(a.last, b.last)),
    ...list.filter((d) => !d.up).sort((a, b) => a.rate - b.rate),
  ];
  const progs = order(progSeries()?.list ?? []);
  if (gpick.allProgs) {
    // Fields hidden: every program, flat.
    const ups = progs.filter((d) => d.up), downs = progs.filter((d) => !d.up);
    el.setAttribute('aria-label', 'Detailed programs by change');
    el.replaceChildren(head(`Grew (${ups.length} programs)`, 'is-up'), ...ups.map((d) => item(d, true)),
      head(`Dropped (${downs.length} programs)`, 'is-down'), ...downs.map((d) => item(d, true)));
    return;
  }
  el.setAttribute('aria-label', 'Fields of study by change');
  const rows = (ds) => ds.flatMap((d) => [item(d, false), ...(d.field === sel ? progs.map((q) => item(q, true)) : [])]);
  const list = fs ? order(fs.list) : [];
  const ups = list.filter((d) => d.up), downs = list.filter((d) => !d.up);
  el.replaceChildren(head(`Grew (${ups.length})`, 'is-up'), ...rows(ups), head(`Dropped (${downs.length})`, 'is-down'), ...rows(downs));
});

// ---- Growth page, second tab (gview=field, 2026-12-03, user request): Study fields by Institutions. ----
// 1. a field of study (gfld), 2. one of its detailed programs or the whole field (gprog, '' = whole field),
// 3. every university's line for it, % change since 2012-13 or heads (the gunit radio), and a table.
// Fields and programs come from the files without the one-file filters (not cross-tabulated), at the study level picked.
const FP_SRC = ['totals', 'cip', 'peer_groups'];
const fpPick = { inst: null }; // the university highlighted by a click (not kept in the link)
const fpReady = () => FP_SRC.every((id) => dash.data(id).status === 'ok');
// Recomputed when the params or the data status change.
function memoP(fn) {
  let key = null, val = null;
  return () => {
    const k = JSON.stringify([P(), FP_SRC.map((id) => dash.data(id).status)]);
    if (k !== key) { key = k; val = fn(); }
    return val;
  };
}
const fpYears = memoP(() => {
  const p = P();
  return [...new Set(dash.data('totals').data.filter((r) => r.level === p.level && r.field === ALL_F).map((r) => r.year))].sort(d3.ascending);
});
const fpEnd = (p) => gEnd(fpYears(), p);
// One item per field or program: York's figures, the group's (members combined) and how many members have it.
function fpItems(byKey, insts, p) {
  const end = fpEnd(p);
  const out = [];
  for (const [key, m] of byKey) { // m: Map inst -> Map year -> heads
    const at = (inst, yr) => m.get(inst)?.get(yr) ?? 0;
    const yb = at(FOCUS, FIRST), ye = at(FOCUS, end);
    const york = [...(m.get(FOCUS)?.values() ?? [])].some((n) => n > 0);
    const peersEnd = d3.sum(insts.filter((i) => i !== FOCUS), (i) => at(i, end));
    const peersBase = d3.sum(insts.filter((i) => i !== FOCUS), (i) => at(i, FIRST));
    const offer = insts.filter((i) => at(i, end) > 0).length;
    if (!york && !peersEnd && !d3.sum(insts, (i) => d3.sum([...(m.get(i)?.values() ?? [])]))) continue;
    out.push({ key, yb, ye, york, rate: yb ? ye / yb - 1 : null, peersBase, peersEnd, offer });
  }
  // York's biggest first; the ones York doesn't have after, biggest in the group first.
  return out.sort((a, b) => d3.descending(a.york, b.york) || d3.descending(a.ye, b.ye) || d3.descending(a.peersEnd, b.peersEnd) || d3.ascending(a.key, b.key));
}
const fpInsts = (p) => [FOCUS, ...membersOf(p.group)];
const fpFields = memoP(() => {
  const p = P();
  if (!fpReady()) return null;
  const insts = new Set(fpInsts(p));
  const by = new Map();
  for (const r of dash.data('totals').data) {
    if (r.level !== p.level || !isCip2(r.field) || !insts.has(r.institution)) continue;
    if (!by.has(r.field)) by.set(r.field, new Map());
    const m = by.get(r.field);
    if (!m.has(r.institution)) m.set(r.institution, new Map());
    m.get(r.institution).set(r.year, r.headcount);
  }
  return fpItems(by, [...insts], p);
});
// The field shown: the one picked here, else the Field of study filter's, else York's biggest.
function fpField() {
  const p = P(), list = fpFields() ?? [];
  const has = (f) => f && list.some((d) => d.key === f);
  return has(p.gfld) ? p.gfld : has(fieldOf(p)) ? fieldOf(p) : list[0]?.key ?? null;
}
const fpProgs = memoP(() => {
  const p = P(), f = fpField();
  if (!fpReady() || !f) return null;
  const code = f.split(' ')[0] + '.';
  const idx = cipIndex(dash.data('cip').data);
  const insts = fpInsts(p);
  const by = new Map();
  for (const inst of insts)
    for (const r of idx.get(inst + '|' + p.level) ?? []) {
      if (!r.category.startsWith(code)) continue;
      if (!by.has(r.category)) by.set(r.category, new Map());
      const m = by.get(r.category);
      if (!m.has(inst)) m.set(inst, new Map());
      m.get(inst).set(r.year, (m.get(inst).get(r.year) ?? 0) + r.headcount);
    }
  return fpItems(by, insts, p);
});
const fpProg = () => {
  const g = P().gprog;
  return g && (fpProgs() ?? []).some((d) => d.key === g) ? g : '';
};
// Each university's line for the field or program shown: pts {year, n, v} (v indexed to 2012-13 = 100).
const fpSeries = memoP(() => {
  const p = P(), f = fpField();
  if (!fpReady() || !f) return null;
  const prog = fpProg();
  const years = fpYears(), end = fpEnd(p);
  const heads = new Map(); // inst -> Map year -> heads
  const add = (inst, yr, n) => {
    if (!heads.has(inst)) heads.set(inst, new Map());
    heads.get(inst).set(yr, (heads.get(inst).get(yr) ?? 0) + n);
  };
  const insts = fpInsts(p);
  if (prog) {
    const idx = cipIndex(dash.data('cip').data);
    for (const inst of insts) for (const r of idx.get(inst + '|' + p.level) ?? []) if (r.category === prog) add(inst, r.year, r.headcount);
  } else {
    const set = new Set(insts);
    for (const r of dash.data('totals').data) if (r.level === p.level && r.field === f && set.has(r.institution)) add(r.institution, r.year, r.headcount);
  }
  const mk = (name, m) => {
    const at = (yr) => m?.get(yr) ?? 0; // no row: no students that year
    const base = at(FIRST), last = at(end);
    return { name, base, last, rate: base ? last / base - 1 : null, any: years.some((yr) => at(yr) > 0),
      pts: years.map((yr) => ({ year: yr, n: at(yr), v: base ? (at(yr) / base) * 100 : null })) };
  };
  const members = membersOf(p.group);
  const comb = new Map();
  for (const i of combOf(p.group)) for (const [yr, n] of heads.get(i) ?? []) comb.set(yr, (comb.get(yr) ?? 0) + n);
  return { years, end, prog, field: f,
    york: mk(FOCUS, heads.get(FOCUS)),
    comb: mk('Peers combined', comb),
    peers: members.map((i) => mk(i, heads.get(i))).filter((s) => s.any) };
});
const fpName = (k) => k; // codes kept: "52.0201 Business administration…"
function fpItem(d, selected, onPick) {
  const b = document.createElement('button');
  b.type = 'button';
  const up = d.york && (d.rate == null ? d.ye > 0 : d.rate >= 0);
  // Not at York: tone by the peers' combined change since the first year (the basic site colours the name).
  const pTone = d.peersEnd === (d.peersBase ?? 0) ? '' : d.peersEnd > (d.peersBase ?? 0) ? ' is-pup' : ' is-pdown';
  b.className = 'ux-gli ' + (!d.york ? 'is-none' + pTone : up ? 'is-up' : 'is-down');
  b.setAttribute('role', 'option');
  b.setAttribute('aria-selected', String(selected));
  const end = shortYear(fpEnd(P()));
  b.title = d.york
    ? `${d.label ?? d.key}\nYork: ${fmtN(d.yb)} in ${shortYear(FIRST)}, ${fmtN(d.ye)} in ${end}\nPeers combined: ${fmtN(d.peersEnd)} in ${end} · ${d.offer} of ${fpInsts(P()).length} universities have students`
    : `${d.label ?? d.key}\nNot at York in these years · peers: ${fmtN(d.peersBase ?? 0)} in ${shortYear(FIRST)}, ${fmtN(d.peersEnd)} in ${end}, ${d.offer} universities`;
  const n = document.createElement('span');
  n.className = 'ux-gli-n';
  n.textContent = d.label ?? fpName(d.key);
  const v = document.createElement('span');
  v.className = 'ux-gli-v';
  v.textContent = !d.york ? '—' : d.rate == null ? (d.ye ? 'new' : '—') : fmtD(d.rate);
  b.append(n, v);
  b.onclick = onPick;
  return b;
}
function fpHead(text) {
  const h = document.createElement('div');
  h.className = 'ux-glist-h';
  h.textContent = text;
  return h;
}
function fpFill(el, list, sel, pick, top) {
  const at = list.filter((d) => d.york), off = list.filter((d) => !d.york);
  el.replaceChildren(...(top ? [top] : []),
    fpHead(`At York (${at.length})`), ...at.map((d) => fpItem(d, d.key === sel, () => pick(d.key))),
    ...(off.length ? [fpHead(`Not at York (${off.length})`), ...off.map((d) => fpItem(d, d.key === sel, () => pick(d.key)))] : []));
  const it = el.querySelector('[aria-selected="true"]');
  if (it) {
    const r = it.getBoundingClientRect(), b = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) el.scrollTop += r.top - b.top - b.height / 3;
  }
}
dash.draw('fp-fields', (el) => {
  if (!gate(el, FP_SRC, true)) return;
  fpFill(el, fpFields() ?? [], fpField(), (k) => { fpPick.inst = null; dash.setParams({ gfld: k, gprog: '' }); });
});
dash.draw('fp-progs', (el) => {
  if (!gate(el, FP_SRC, true)) return;
  const f = fpField();
  if (!f) { el.replaceChildren(); return; }
  const p = P();
  const whole = (fpFields() ?? []).find((d) => d.key === f);
  const all = fpItem({ ...(whole ?? { key: f, yb: 0, ye: 0, york: false, rate: null, peersEnd: 0, offer: 0 }), label: 'Whole field (all its programs)' }, !fpProg(), () => dash.setParams({ gfld: f, gprog: '' }));
  all.classList.add('ux-fp-all');
  fpFill(el, fpProgs() ?? [], fpProg(), (k) => dash.setParams({ gfld: f, gprog: p.gprog === k ? '' : k }), all);
});
dash.draw('fp-title', (el) => {
  if (!fpReady()) { el.replaceChildren(); return; }
  const s = fpSeries();
  if (!s) { el.replaceChildren('No field of study to show.'); return; }
  const b = document.createElement('b');
  b.textContent = s.prog ? fpName(s.prog) : `${fieldName(s.field)} (whole field)`;
  el.replaceChildren('3. ', b, ` · ${P().level.toLowerCase()} · ${shortYear(FIRST)} to ${shortYear(s.years[s.years.length - 1])}`);
});
dash.draw('fp-chart', (el) => {
  if (!gate(el, FP_SRC, true)) return;
  const p = P();
  const s = fpSeries();
  const W = Math.max(260, el.clientWidth), H = Math.round(Math.min(480, Math.max(280, W * 0.5)));
  const { svg, tip } = svgIn(el, W, H);
  if (!s) return;
  const heads = gHeads(p);
  const val = gVal(heads), fmtV = gFmt(heads);
  const ok = (x) => x.any && (heads || x.base > 0);
  const york = { ...s.york, color: dash.colors[0] }, comb = { ...s.comb, color: dash.colors[1] };
  const peers = s.peers.filter(ok);
  const mains = (heads ? [york] : [york, comb]).filter(ok);
  const plotted = [...mains, ...peers];
  if (!plotted.length) {
    svg.append('text').attr('class', 'ux-tick').attr('x', 0).attr('y', 20)
      .text(fit(svg, heads ? 'No students in this program at these universities.' : 'No university had students in 2012-13, so there’s no % change. Try # of heads.', W - 4));
    return;
  }
  const years = s.years;
  const picked = peers.find((x) => x.name === fpPick.inst) ?? null;
  const all = plotted.flatMap((x) => x.pts.map(val));
  const peerVals = peers.flatMap((x) => x.pts.map(val)).sort(d3.ascending);
  // Clip only outliers on the % plot: a university growing from a handful of students.
  const q90 = d3.quantile(peerVals, 0.9) ?? 100, top = peerVals[peerVals.length - 1] ?? 100;
  const peerHi = top - 100 > 2.5 * Math.max(q90 - 100, 1) ? q90 : top;
  const hi = heads ? d3.max(all) : Math.max(d3.max(mains, (x) => d3.max(x.pts, (d) => d.v)) ?? 100, peerHi, picked ? d3.max(picked.pts, (d) => d.v) : 0, 105);
  const y = d3.scaleLinear([heads ? 0 : Math.min(100, d3.min(all)), Math.max(1, hi * 1.03)], [H - 26, 10]).nice();
  const ticks = y.ticks(5);
  const left = measure(svg, ticks.map(fmtV)) + 8;
  const at = (x, yr) => x.pts.find((d) => d.year === yr);
  const endOf = (x) => at(x, s.end) ?? x.pts[x.pts.length - 1];
  const ends = mains.map((x) => ({ s: x, text: `${x === york ? 'York' : 'Peers'} ${fmtV(val(endOf(x)))}` }));
  if (picked) ends.push({ s: { ...picked, color: 'var(--color-fg)' }, text: `${picked.name} ${fmtV(val(endOf(picked)))}` });
  const right = measure(svg, ends.map((e) => e.text), 'ux-lbl') + 12;
  const x = d3.scalePoint(years, [left + 6, W - right]);
  yGrid(svg, y, ticks, fmtV, left, W - right + 4);
  if (!heads) svg.append('line').attr('class', 'ux-rule').attr('x1', left).attr('x2', W - right + 4).attr('y1', y(100)).attr('y2', y(100)).attr('stroke-dasharray', '4 3');
  yearAxis(svg, years, x, H, s.end);
  const clip = 'clip-fp-' + Math.random().toString(36).slice(2, 8);
  svg.append('clipPath').attr('id', clip).append('rect').attr('x', 0).attr('y', 0).attr('width', W).attr('height', H - 24);
  const line = d3.line().defined((d) => val(d) != null).x((d) => x(d.year)).y((d) => y(val(d)));
  const peerPaths = svg.append('g').attr('clip-path', `url(#${clip})`).selectAll('path').data(peers).join('path')
    .attr('d', (d) => line(d.pts)).style('fill', 'none').attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
  const peerStyle = (near) => peerPaths
    .style('stroke', (d) => (d === picked ? 'var(--color-fg)' : d === near ? 'var(--color-fg-muted)' : MUTED))
    .attr('stroke-width', (d) => (d === picked ? 2.5 : d === near ? 2 : 1.25));
  peerStyle(null);
  if (picked) peerPaths.filter((d) => d === picked).raise();
  svg.append('g').attr('clip-path', `url(#${clip})`).selectAll('path').data(mains.slice().reverse()).join('path')
    .attr('d', (d) => line(d.pts)).style('fill', 'none').style('stroke', (d) => d.color)
    .attr('stroke-width', (d) => (d === york ? 2.5 : 2)).attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
  const sel = endOf(york);
  if (ok(york) && sel) svg.append('circle').attr('r', 3.5).attr('cx', x(sel.year)).attr('cy', y(val(sel))).style('fill', york.color);
  const labels = ends.map((e) => ({ ...e, y: Math.max(10, Math.min(H - 30, y(val(endOf(e.s))))) }));
  spread(labels, 14, 8, H - 30);
  svg.append('g').selectAll('text').data(labels).join('text').attr('class', 'ux-lbl ux-lbl-strong')
    .attr('x', W - right + 8).attr('y', (d) => d.y).attr('dy', '0.32em').style('fill', (d) => d.s.color).text((d) => d.text);
  const rule = svg.append('line').attr('class', 'ux-rule').attr('y1', 10).attr('y2', H - 26).attr('opacity', 0);
  const dots = svg.append('g');
  const nearest = (e, list) => {
    const [mx, my] = d3.pointer(e, svg.node());
    const yr = years[d3.leastIndex(years, (v) => Math.abs(x(v) - mx))];
    let near = null, best = 14;
    for (const q of list) {
      const d = at(q, yr);
      if (d && val(d) != null && Math.abs(y(val(d)) - my) < best) { near = q; best = Math.abs(y(val(d)) - my); }
    }
    return near;
  };
  svg.append('rect').attr('x', left).attr('width', W - left).attr('y', 0).attr('height', H).style('fill', 'transparent')
    .on('click', (e) => {
      const q = nearest(e, peers);
      fpPick.inst = q && q.name !== fpPick.inst ? q.name : null;
      ['fp-chart', 'fp-rank'].forEach((n) => dash.draw(n));
    })
    .on('mousemove', (e) => {
      const [mx] = d3.pointer(e, svg.node());
      const yr = years[d3.leastIndex(years, (v) => Math.abs(x(v) - mx))];
      const near = nearest(e, peers);
      e.currentTarget.style.cursor = near ? 'pointer' : '';
      peerStyle(near);
      rule.attr('x1', x(yr)).attr('x2', x(yr)).attr('opacity', 1);
      const shown = mains.filter((q) => at(q, yr) && val(at(q, yr)) != null);
      dots.selectAll('circle').data(shown).join('circle').attr('r', 3.5).attr('cx', x(yr)).attr('cy', (q) => y(val(at(q, yr)))).style('fill', (q) => q.color);
      const lines = shown.map((q) => ({ color: q.color, name: q.name, value: fmtV(val(at(q, yr))) }));
      if (heads) lines.push({ color: comb.color, name: comb.name, value: fmtN(at(comb, yr)?.n ?? 0) });
      for (const q of [picked, near]) if (q && !lines.some((l) => l.name === q.name)) lines.push({ color: 'var(--color-fg-muted)', name: q.name, value: fmtV(val(at(q, yr))) });
      showTip(el, tip, e, shortYear(yr) + (heads ? ' · heads' : ' · change since 2012-13'), lines);
    })
    .on('mouseleave', () => {
      tip.hidden = true;
      rule.attr('opacity', 0);
      dots.selectAll('circle').remove();
      peerStyle(null);
    });
});
// The table: York, peers combined, then each university by % change (new ones, then those with none now, last).
dash.draw('fp-rank', (el) => {
  if (!gate(el, FP_SRC, true)) return;
  const s = fpSeries();
  document.querySelectorAll('.ux [data-fp-col="end"]').forEach((th) => { th.textContent = s ? shortYear(s.end) : 'Selected year'; });
  if (!s) { el.replaceChildren(); return; }
  const rank = (q) => (q.rate != null ? q.rate : q.last ? Infinity : -Infinity);
  const rows = [s.york, ...(peersRow() ? [s.comb] : []), ...s.peers.slice().sort((a, b) => rank(b) - rank(a) || d3.descending(a.last, b.last))];
  el.replaceChildren(...rows.map((q) => {
    const tr = document.createElement('tr');
    if (q === s.york) tr.className = 'is-york';
    else if (q === s.comb) tr.className = 'is-comb';
    else {
      tr.className = 'is-peer' + (q.name === fpPick.inst ? ' is-picked' : '');
      tr.onclick = () => { fpPick.inst = fpPick.inst === q.name ? null : q.name; ['fp-chart', 'fp-rank'].forEach((n) => dash.draw(n)); };
    }
    const chg = q.last - q.base;
    const cells = [q.name, fmtN(q.base), fmtN(q.last), (chg > 0 ? '+' : '') + fmtN(chg), q.rate != null ? fmtD(q.rate) : q.last ? 'new' : '—'];
    cells.forEach((c, i) => {
      const td = document.createElement('td');
      if (i) td.className = 'ux-num';
      if (i === 4 && q.rate != null) td.classList.add(q.rate >= 0 ? 'is-up' : 'is-down');
      td.textContent = c;
      tr.append(td);
    });
    return tr;
  }));
});

// York's share of all Ontario students over time.
dash.draw('share', (el) => {
  if (!gate(el, ['york_ontario'], true)) return;
  const p = P();
  const rows = dash.data('york_ontario').data.filter((r) => r.field === fieldOf(p) && r.level === p.level).sort((a, b) => d3.ascending(a.year, b.year));
  const W = Math.max(260, el.clientWidth), H = Math.round(Math.min(520, Math.max(280, W * 0.45)));
  const { svg, tip } = svgIn(el, W, H);
  if (!rows.length) return;
  const years = rows.map((r) => r.year);
  const y = d3.scaleLinear([0, d3.max(rows, (r) => r.share)], [H - 26, 10]).nice();
  const ticks = y.ticks(4);
  const tf = y.tickFormat(4, '%');
  const left = measure(svg, ticks.map(tf)) + 8;
  const end = fmtP(rows[rows.length - 1].share);
  const right = measure(svg, [end], 'ux-lbl') + 12;
  const x = d3.scalePoint(years, [left + 6, W - right]);
  yGrid(svg, y, ticks, tf, left, W - right + 4);
  yearAxis(svg, years, x, H, p.year);
  const grad = 'grad-share-' + Math.random().toString(36).slice(2, 8);
  const lg = svg.append('defs').append('linearGradient').attr('id', grad).attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
  [[0, 0.26], [0.25, 0.16], [0.5, 0.08], [0.75, 0.03], [1, 0]].forEach(([o, a]) => {
    lg.append('stop').attr('offset', o).style('stop-color', dash.colors[0]).style('stop-opacity', a);
  });
  svg.append('path').attr('d', d3.area().x((r) => x(r.year)).y0(y(0)).y1((r) => y(r.share))(rows)).style('fill', `url(#${grad})`);
  svg.append('path').attr('d', d3.line().x((r) => x(r.year)).y((r) => y(r.share))(rows)).style('fill', 'none')
    .style('stroke', dash.colors[0]).attr('stroke-width', 2).attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
  svg.append('line').attr('class', 'ux-axis-line').attr('x1', left).attr('x2', W - right + 4).attr('y1', y(0)).attr('y2', y(0));
  const sel = rows.find((r) => r.year === p.year);
  if (sel) svg.append('circle').attr('r', 3.5).attr('cx', x(sel.year)).attr('cy', y(sel.share)).style('fill', dash.colors[0]);
  svg.append('text').attr('class', 'ux-lbl ux-lbl-strong').attr('x', W - right + 8).attr('y', y(rows[rows.length - 1].share))
    .attr('dy', '0.32em').style('fill', dash.colors[0]).text(end);
  const rule = svg.append('line').attr('class', 'ux-rule').attr('y1', 10).attr('y2', H - 26).attr('opacity', 0);
  svg.append('rect').attr('x', left).attr('width', W - left).attr('y', 0).attr('height', H).style('fill', 'transparent')
    .on('mousemove', (e) => {
      const mx = d3.pointer(e, svg.node())[0];
      const r = rows[d3.leastIndex(rows, (d) => Math.abs(x(d.year) - mx))];
      rule.attr('x1', x(r.year)).attr('x2', x(r.year)).attr('opacity', 1);
      showTip(el, tip, e, shortYear(r.year), [
        { name: 'York’s share', value: fmtP(r.share) },
        { name: 'Since 2012-13', value: r.change_base == null ? '—' : fmtPt(r.change_base) },
      ]);
    })
    .on('mouseleave', () => { tip.hidden = true; rule.attr('opacity', 0); });
});

// Ranking: York, peers combined and each peer on the chosen measure.
const METRICS = {
  change_base: { fmt: fmtD, signed: true },
  change_prev: { fmt: fmtD, signed: true },
  // headcount: { fmt: fmtN, signed: false }, // Actual Headcount taken off the Ranking page (2026-12-08, user request)
  // intl_share: { fmt: fmtP, signed: false }, // taken off the Ranking page for now (2026-12-08, user request); old links fall back to Since 2012-13
};
const METRIC_NAMES = { change_base: 'Growth since 2012-13', change_prev: 'Change from previous year', headcount: 'Actual headcount', intl_share: 'International share' };
// % change | Change in heads on the ranking charts (runit, 2026-12-08, user request); only the two change measures use it.
const rkMetric = (p) => (METRICS[p.metric] ? p.metric : 'change_base');
const rkHeads = (p) => p.runit === 'heads' && rkMetric(p).startsWith('change_');
const HEADS_NAMES = { change_base: 'Change in heads since 2012-13', change_prev: 'Change in heads from previous year' };
// (institution, year) -> heads change since 2012-13 or from the year before, for the selected field and level.
function rkHeadsFn(p) {
  const f = rkMetric(p);
  const rows = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level);
  const years = [...new Set(rows.map((r) => r.year))].sort(d3.ascending);
  const hc = new Map(rows.map((r) => [`${r.institution}|${r.year}`, r.headcount]));
  return (inst, y) => {
    const i = years.indexOf(y);
    if (i < 1) return null;
    const ref = f === 'change_prev' ? years[i - 1] : years[0];
    const a = hc.get(`${inst}|${y}`), b = hc.get(`${inst}|${ref}`);
    return a == null || b == null ? null : a - b;
  };
}
dash.draw('sel-metric', (el) => {
  const p = P();
  document.querySelectorAll('.ux .ux-runittab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.runit === (p.runit === 'heads' ? 'heads' : 'pct'))));
  el.textContent = rkHeads(p) ? HEADS_NAMES[rkMetric(p)] : METRIC_NAMES[rkMetric(p)];
});
dash.draw('rank-bars', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  const f = rkMetric(p);
  const hOn = rkHeads(p), hc = hOn ? rkHeadsFn(p) : null;
  const m = hOn ? { fmt: fmtHeadsChange, signed: true } : METRICS[f];
  const val = (r) => (hOn ? hc(r.institution, r.year) : r[f]);
  const pool = new Set([FOCUS, ...membersOf(p.group)]);
  const rows = dash.data('totals').data
    .filter((r) => r.field === fieldOf(p) && r.level === p.level && r.year === p.year && pool.has(r.institution) && val(r) != null)
    .map((r) => ({ name: r.institution, v: val(r), kind: r.institution === FOCUS ? 'york' : 'peer' }));
  const comb = byKeyRow(dash.data('group_totals').data).get(groupKey(p));
  if (hOn) {
    // The peers' combined heads change would dwarf every bar, so show their average per university.
    const years = [...new Set(dash.data('totals').data.map((r) => r.year))].sort(d3.ascending);
    const i = years.indexOf(p.year);
    const ref = i < 1 ? null : f === 'change_prev' ? years[i - 1] : years[0];
    const old = ref && byKeyRow(dash.data('group_totals').data).get(groupKey({ ...p, year: ref }));
    if (comb?.headcount != null && old?.headcount != null) {
      rows.push({ name: 'Peers average', v: Math.round((comb.headcount - old.headcount) / Math.max(1, nPeers(p.group))), kind: 'comb' });
    }
  } else if (comb && comb[f] != null && f !== 'headcount' && peersRow()) rows.push({ name: 'Peers combined', v: comb[f], kind: 'comb' });
  rows.sort((a, b) => b.v - a.v);
  const W = Math.max(260, el.clientWidth), rowH = 30, H = Math.max(rowH, rows.length * rowH) + 4;
  const { svg, tip } = svgIn(el, W, H);
  if (!rows.length) return;
  const vals = rows.map((r) => r.v).sort(d3.ascending);
  const q = d3.quantile(vals, 0.85);
  const keep = d3.max(rows.filter((r) => r.kind !== 'peer'), (r) => r.v) ?? 0;
  const max = vals[vals.length - 1];
  const cap = q > 0 && max > 2 * q ? Math.max(q * 1.4, keep) : max;
  const lo = Math.min(0, vals[0]);
  const labelW = Math.min(measure(svg, rows.map((r) => r.name), 'ux-lbl ux-lbl-strong') + 16, W * 0.38);
  const valW = measure(svg, rows.map((r) => m.fmt(r.v)), 'ux-lbl') + 8;
  const x = d3.scaleLinear([lo, Math.max(cap, 0)], [labelW + (lo < 0 ? valW : 0), W - valW]);
  const g = svg.append('g').selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rowH + 2})`);
  g.append('text').attr('class', (r) => (r.kind === 'peer' ? 'ux-lbl' : 'ux-lbl ux-lbl-strong')).attr('x', labelW - 10).attr('y', rowH / 2)
    .attr('dy', '0.32em').attr('text-anchor', 'end').text((r) => fit(svg, r.name, labelW - 12, 'ux-lbl ux-lbl-strong'));
  const fill = (r) => (r.kind === 'york' ? dash.colors[0] : r.kind === 'comb' ? dash.colors[1] : MUTED);
  g.append('rect').attr('y', 5).attr('height', rowH - 10).attr('rx', 2).style('fill', fill)
    .attr('x', (r) => x(Math.min(0, r.v))).attr('width', (r) => Math.max(1, Math.abs(x(Math.min(r.v, cap)) - x(0))));
  g.append('text').attr('class', 'ux-lbl').attr('y', rowH / 2).attr('dy', '0.32em')
    .attr('x', (r) => (r.v < 0 ? x(r.v) - 4 : x(Math.min(r.v, cap)) + 4)).attr('text-anchor', (r) => (r.v < 0 ? 'end' : 'start'))
    .text((r) => m.fmt(r.v) + (r.v > cap ? ' ›' : ''));
  svg.append('line').attr('class', 'ux-axis-line').attr('x1', x(0)).attr('x2', x(0)).attr('y1', 0).attr('y2', H);
  g.append('rect').attr('x', 0).attr('width', W).attr('height', rowH).style('fill', 'transparent')
    .on('mousemove', (e, r) => {
      const place = rows.filter((d) => d.kind !== 'comb').findIndex((d) => d.name === r.name) + 1;
      showTip(el, tip, e, r.name, [
        { name: 'Value', value: m.fmt(r.v) },
        ...(r.kind === 'comb' ? [] : [{ name: 'Rank', value: `${place} of ${rows.filter((d) => d.kind !== 'comb').length}` }]),
      ]);
    })
    .on('mouseleave', () => { tip.hidden = true; });
});

// Ranking: change each year as vertical bars, York beside the peers (2026-12-08, user request). Two radios:
// rcbase = since 2012-13 | from the previous year, rcunit = % change | change in heads. For % the peers bar is the
// peers combined; for heads it is the peers' average per university (combined change ÷ members), since the
// combined heads would dwarf York's bar.
// Since 2012-13 | from the previous year and % | heads come from the page's controls at the top (the metric buttons and
// runit; 2026-12-08, user request: no second set of radios on the card). With Headcount picked it shows since 2012-13.
const rcBase = (p) => (p.metric === 'change_prev' ? 'prev' : 'base');
const rcUnit = (p) => (p.runit === 'heads' ? 'heads' : 'pct');
const rcSeries = (p) => {
  const fld = fieldOf(p);
  const members = membersOf(p.group);
  const heads = new Map(); // institution -> year -> heads
  dash.data('totals').data.forEach((r) => {
    if (r.field !== fld || r.level !== p.level || r.headcount == null) return;
    if (!heads.has(r.institution)) heads.set(r.institution, new Map());
    heads.get(r.institution).set(r.year, r.headcount);
  });
  const gt = byKeyRow(dash.data('group_totals').data);
  const comb = (y) => gt.get(`${p.group}|${fld}|${p.level}|${y}`)?.headcount ?? null;
  const years = [...new Set(dash.data('totals').data.map((r) => r.year))].sort().filter((y) => y <= p.year);
  const base = rcBase(p), heads_ = rcUnit(p) === 'heads';
  const chg = (cur, ref) => (cur == null || ref == null ? null : heads_ ? cur - ref : ref > 0 ? cur / ref - 1 : null);
  const out = [];
  years.forEach((y, i) => {
    if (i === 0) return; // 2012-13 has no change either way
    const refY = base === 'prev' ? years[i - 1] : years[0];
    const val = (inst) => chg(heads.get(inst)?.get(y), heads.get(inst)?.get(refY));
    let peer = chg(comb(y), comb(refY));
    if (peer != null && heads_) peer = Math.round(peer / Math.max(1, nPeers(p.group)));
    const ranks = [FOCUS, ...members].map((n) => ({ n, v: val(n) })).filter((d) => d.v != null).sort((a, b) => b.v - a.v);
    out.push({ year: y, ref: refY, york: val(FOCUS), peer, rank: ranks.findIndex((d) => d.n === FOCUS) + 1, of: ranks.length, all: new Map(ranks.map((d) => [d.n, d.v])) });
  });
  return out;
};
const rcAll = (p) => p.rcall === 'yes';
const rcPeerName = (p) => (rcUnit(p) === 'heads' ? 'Peers average (per university)' : 'Peers combined');
// Bars in a year: York, the peers, then (Show each university) every member, A-Z so each keeps its colour.
const rcKeys = (p) => ['york', 'peer', ...(rcAll(p) ? membersOf(p.group).filter((n) => n !== FOCUS).sort(d3.ascending) : [])];
const rcColors = (el, p) => {
  const c = ovColors(el, [FOCUS, ...membersOf(p.group)]);
  return (k) => (k === 'york' ? dash.colors[0] : k === 'peer' ? (p.rview === '3d' ? MUTED : dash.colors[1]) : c.get(k));
};
dash.draw('rc-legend', (el) => {
  const p = P();
  const col = rcColors(el, p);
  el.replaceChildren(...rcKeys(p).map((k) => {
    const s = document.createElement('span');
    s.className = 'ux-key';
    const sw = document.createElement('i');
    sw.className = 'ux-sw';
    sw.style.background = col(k);
    s.append(sw, k === 'york' ? 'York' : k === 'peer' ? rcPeerName(p) : k);
    return s;
  }));
});
dash.draw('rc-note', (el) => {
  const p = P();
  document.querySelectorAll('.ux .ux-rcall input').forEach((c) => { c.checked = rcAll(p); });
  const from = rcBase(p) === 'prev' ? 'from the year before' : 'since 2012-13';
  const peer = rcUnit(p) === 'heads' ? 'the peers’ average change per university' : 'the peers combined';
  el.textContent = p.rview === '3d'
    ? `Each year to the Year filter, change ${from}, for the selected study level and filter; set by the buttons at the top of the page. The grey bars are ${peer}. Drag the chart or use the arrow keys to rotate it; hover a bar for its figures (York’s bars give its rank in the group).`
    : `Each year to the Year filter, change ${from}, for the selected study level and filter; set by the buttons at the top of the page. The blue bar is ${peer}. Hover a year for York’s rank in the group.`;
});
dash.draw('rank-change', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  const rows = rcSeries(p);
  const heads = rcUnit(p) === 'heads';
  const fmt = heads ? fmtHeadsChange : (v) => d3.format('+.1%')(v);
  if (p.rview === '3d') return rc3d(el, p, rows, heads, fmt);
  const W = Math.max(320, el.clientWidth), H = 340, top = 22, bottom = 30;
  const { svg, tip } = svgIn(el, W, H);
  if (!rows.length) { svg.append('text').attr('class', 'ux-tick').attr('x', 8).attr('y', 24).text('No change to show: pick a year after 2012-13.'); return; }
  const keys = rcKeys(p), col = rcColors(el, p);
  const v = (r, k) => (k === 'york' ? r.york : k === 'peer' ? r.peer : r.all.get(k) ?? null);
  const vals = rows.flatMap((r) => keys.map((k) => v(r, k))).filter((d) => d != null);
  const lo = Math.min(0, d3.min(vals)), hi = Math.max(0, d3.max(vals)), pad = (hi - lo) * 0.08; // room for the value labels
  const y = d3.scaleLinear([lo < 0 ? lo - pad : 0, hi > 0 ? hi + pad : 0], [H - bottom, top]).nice();
  const tickFmt = heads ? d3.format('+,~s') : d3.format('+.0%');
  const left = measure(svg, y.ticks(6).map(tickFmt)) + 14;
  const x0 = d3.scaleBand(rows.map((r) => r.year), [left, W - 6]).paddingInner(keys.length > 2 ? 0.14 : 0.22).paddingOuter(0.1);
  const x1 = d3.scaleBand(keys, [0, x0.bandwidth()]).padding(keys.length > 2 ? 0.04 : 0.06);
  const grid = svg.append('g');
  y.ticks(6).forEach((t) => {
    grid.append('line').attr('class', 'ux-grid-line').attr('x1', left).attr('x2', W - 6).attr('y1', y(t)).attr('y2', y(t));
    grid.append('text').attr('class', 'ux-tick').attr('x', left - 6).attr('y', y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text(t === 0 ? '0' : tickFmt(t));
  });
  const xt = svg.append('g').attr('class', 'ux-tick');
  const every = Math.ceil(rows.length / Math.max(1, Math.floor((W - left) / 52)));
  rows.forEach((r, i) => {
    if (i % every && i !== rows.length - 1) return;
    xt.append('text').attr('x', x0(r.year) + x0.bandwidth() / 2).attr('y', H - 10).attr('text-anchor', 'middle').attr('class', r.year === p.year ? 'is-on' : null).text(shortYear(r.year));
  });
  const showVals = x1.bandwidth() >= 30;
  const g = svg.append('g').selectAll('g').data(rows).join('g').attr('transform', (r) => `translate(${x0(r.year)},0)`);
  keys.forEach((k) => {
    const has = (r) => v(r, k) != null;
    g.filter(has).append('rect').attr('x', x1(k)).attr('width', x1.bandwidth()).attr('rx', x1.bandwidth() > 6 ? 2 : 0).style('fill', col(k))
      .attr('y', (r) => y(Math.max(0, v(r, k)))).attr('height', (r) => Math.max(1, Math.abs(y(v(r, k)) - y(0))));
    if (showVals) g.filter(has).append('text').attr('class', 'ux-tick').attr('text-anchor', 'middle')
      .attr('x', x1(k) + x1.bandwidth() / 2).attr('y', (r) => (v(r, k) < 0 ? y(v(r, k)) + 12 : y(v(r, k)) - 4)).text((r) => fmt(v(r, k)));
  });
  svg.append('line').attr('class', 'ux-axis-line').attr('x1', left).attr('x2', W - 6).attr('y1', y(0)).attr('y2', y(0));
  g.append('rect').attr('x', 0).attr('width', x0.bandwidth()).attr('y', top).attr('height', H - top - bottom).style('fill', 'transparent')
    .on('mousemove', (e, r) => showTip(el, tip, e, `${shortYear(r.year)} vs ${shortYear(r.ref)}`, [
      { name: 'York', value: r.york == null ? '—' : fmt(r.york), color: dash.colors[0] },
      { name: heads ? 'Peers average' : 'Peers combined', value: r.peer == null ? '—' : fmt(r.peer), color: dash.colors[1] },
      ...(r.rank ? [{ name: 'York’s rank', value: `${r.rank} of ${r.of}` }] : []),
      ...keys.slice(2).map((k) => ({ k, v: v(r, k) })).sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity))
        .map((d) => ({ name: d.k, value: d.v == null ? '—' : fmt(d.v), color: col(d.k) })),
    ]))
    .on('mouseleave', () => { tip.hidden = true; });
});

// York and its peers in a table for the selected year and level.
dash.draw('inst-rows', (tb) => {
  const table = tb.closest('table');
  if (!gateRows(tb, ['totals', 'peer_groups'], 5)) return;
  const p = P();
  const pool = new Set([FOCUS, ...membersOf(p.group)]);
  const list = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level && r.year === p.year && pool.has(r.institution));
  sortRows(list, table);
  const max = d3.max(list, (r) => r.headcount) || 1;
  tb.replaceChildren(...list.map((r) => {
    const tr = document.createElement('tr');
    tr.dataset.key = r.key;
    if (r.institution === FOCUS) tr.className = 'is-picked';
    const hc = document.createElement('td');
    hc.className = 'ux-num';
    const cell = document.createElement('div');
    cell.className = 'ux-cell';
    const num = document.createElement('span');
    num.textContent = fmtN(r.headcount);
    const bar = document.createElement('span');
    bar.className = 'ux-cellbar';
    bar.style.width = (r.headcount / max) * 100 + '%';
    bar.style.background = r.institution === FOCUS ? dash.colors[0] : MUTED;
    cell.append(num, bar);
    hc.append(cell);
    tr.append(
      td(r.institution),
      hc,
      td(r.change_prev == null ? '—' : fmtD(r.change_prev), signed(r.change_prev) + ' ux-hide-narrow'),
      td(r.change_base == null ? '—' : fmtD(r.change_base), signed(r.change_base)),
      td(r.intl_share == null ? '—' : fmtP(r.intl_share), 'ux-num'),
    );
    return tr;
  }));
});

// Breakdown rows for the selected group, level and year, largest first.
const TOP = 12;
const selRows = (id) => {
  const rows = (bySel(dash.data(id).data).get(cmpKey(P())) ?? []).filter((r) => r.york > 0); // only what York has students in
  if (id === 'cmp_cip2') return rows.map((r) => ({ ...r, code: r.category.slice(0, 2), category: fieldName(r.category), size: r.york + r.peers }));
  return rows;
};
// Programs are shown with their 6-digit CIP code, e.g. "52.0201 Business administration…".
const programTitle = (c) => c;
const programLabels = (rows) => rows;
const topRows = (id) => selRows(id).sort((a, b) => b.york + b.peers - (a.york + a.peers)).slice(0, TOP);

// Field of study opens into its programs. One count (a number or all), the open fields and each chart's sort
// are shared by the Mix, Gains and Table views; the table sorts by its headers.
const TREE = 'cmp_cip2';
const tree = { top: '12', open: new Set(), sort: { mix: { key: 'size', dir: 'desc' }, gains: { key: 'field_change', dir: 'desc' } } };
const srcIds = (el) => el.dataset.source.split(' ');
const bySize = (a, b) => b.size - a.size;
const largest = (list, limit) => (limit && tree.top !== 'all' ? [...list].sort(bySize).slice(0, Number(tree.top)) : list);
// A field's programs, with shares of all students like the field's own (cmp_cip's shares are within the field).
function programsOf(f) {
  const rows = (bySel(dash.data('cmp_cip').data).get(cmpKey(P())) ?? []).filter((r) => r.york > 0 && r.category.startsWith(f.code + '.'));
  return programLabels(rows).map((r) => {
    const ys = r.york_share == null || f.york_share == null ? null : r.york_share * f.york_share;
    const ps = r.peer_share == null || f.peer_share == null ? null : r.peer_share * f.peer_share;
    return { ...r, child: true, parent: f.code, size: r.york + r.peers, york_share: ys, peer_share: ps, gap: ys == null || ps == null ? null : (ys - ps) * 100 };
  });
}
// Fields in the given order, each open one followed by its programs in the same order.
// limit: the largest fields (and programs) up to the count. only: rows to keep at both levels.
// keep (a search): a field stays when it or one of its programs matches; matching programs open it.
// kids: programs to keep (the table leaves out programs with no York students).
function treeRows(cmp, { limit = false, keep = null, only = null, kids: kidOnly = null } = {}) {
  let fields = selRows(TREE);
  if (only) fields = fields.filter(only);
  const kidsOf = (f) => programsOf(f).filter((r) => (!only || only(r)) && (!kidOnly || kidOnly(r)));
  const sel = [];
  for (const f of fields) {
    if (!keep || keep(f)) { sel.push({ f, kids: null }); continue; }
    const kids = kidsOf(f).filter(keep);
    if (kids.length) sel.push({ f, kids });
  }
  const shown = new Set(largest(sel.map((x) => x.f), limit));
  const out = [];
  for (const x of sel.filter((x) => shown.has(x.f)).sort((a, b) => cmp(a.f, b.f))) {
    const open = tree.open.has(x.f.code) || Boolean(x.kids);
    out.push({ ...x.f, open });
    if (open) out.push(...largest(x.kids ?? kidsOf(x.f), limit).sort(cmp));
  }
  return out;
}
const chartCmp = (chart) => cmpOn(tree.sort[chart].key, tree.sort[chart].dir);
// The button that opens or closes a field.
function expBtn(r) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ux-exp';
  b.dataset.code = r.code;
  b.setAttribute('aria-expanded', String(r.open));
  b.setAttribute('aria-label', (r.open ? 'Close ' : 'Open ') + r.category);
  b.textContent = r.open ? '▾' : '▸';
  return b;
}
const redrawTree = () => ['mix-bars', 'field-bars', 'dim-rows'].forEach((n) => dash.draw(n));
const toggleField = (code) => {
  if (tree.open.has(code)) tree.open.delete(code); else tree.open.add(code);
  redrawTree();
};
// Brings the count boxes and sort controls in line with the tree state.
function syncTreeCtl() {
  document.querySelectorAll('.ux .ux-top').forEach((i) => { if (document.activeElement !== i) i.value = tree.top; i.dataset.last = i.value; });
  document.querySelectorAll('.ux .ux-sortby').forEach((s) => { s.value = tree.sort[s.dataset.chart].key; });
  document.querySelectorAll('.ux .ux-sortdir').forEach((b) => {
    const s = tree.sort[b.dataset.chart];
    const text = s.key === 'category';
    b.textContent = s.dir === 'desc' ? (text ? '↓ Z to A' : '↓ High to low') : (text ? '↑ A to Z' : '↑ Low to high');
  });
}
document.addEventListener('click', (e) => {
  const exp = e.target.closest('.ux .ux-exp');
  if (exp) { toggleField(exp.dataset.code); return; }
  const dir = e.target.closest('.ux .ux-sortdir');
  if (dir) {
    const s = tree.sort[dir.dataset.chart];
    s.dir = s.dir === 'desc' ? 'asc' : 'desc';
    syncTreeCtl();
    redrawTree();
  }
});
document.addEventListener('change', (e) => {
  if (!e.target.matches('.ux .ux-sortby')) return;
  const s = tree.sort[e.target.dataset.chart];
  s.key = e.target.value;
  s.dir = s.key === 'category' ? 'asc' : 'desc';
  syncTreeCtl();
  redrawTree();
});
// The count box takes digits or the word "all", nothing else, and applies as you type.
document.addEventListener('input', (e) => {
  const i = e.target;
  if (!i.matches('.ux .ux-top')) return;
  const v = i.value.trim().toLowerCase();
  if (!(/^\d*$/.test(v) || 'all'.startsWith(v))) { i.value = i.dataset.last ?? tree.top; return; }
  i.dataset.last = i.value;
  if (v === 'all' || /^0*[1-9]\d*$/.test(v)) {
    tree.top = v === 'all' ? 'all' : String(Number(v));
    document.querySelectorAll('.ux .ux-top').forEach((o) => { if (o !== i) o.value = tree.top; });
    redrawTree();
  }
});
document.addEventListener('focusout', (e) => { if (e.target.matches('.ux .ux-top')) syncTreeCtl(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.ux .ux-top')) { syncTreeCtl(); e.target.select(); } });

// York's mix against the group's: paired bars of share.
dash.draw('mix-bars', (el) => {
  const ids = srcIds(el), id = ids[0];
  if (!gate(el, ids, true)) return;
  const isTree = id === TREE;
  if (isTree) syncTreeCtl();
  const rows = isTree ? treeRows(chartCmp('mix'), { limit: true }) : topRows(id);
  const max = d3.max(rows, (r) => Math.max(r.york_share ?? 0, r.peer_share ?? 0)) || 1;
  el.replaceChildren(...rows.map((r) => {
    const row = document.createElement('div');
    row.className = 'ux-bar-row' + (r.child ? ' ux-child' : '');
    const head = document.createElement('div');
    head.className = 'ux-bar-head';
    const label = document.createElement('span');
    label.className = 'ux-bar-label';
    label.textContent = r.category;
    label.title = r.category;
    const val = document.createElement('span');
    val.className = 'ux-bar-val';
    val.textContent = `${fmtP(r.york_share ?? 0)} vs ${fmtP(r.peer_share ?? 0)}`;
    if (isTree && !r.child) head.append(expBtn(r));
    head.append(label, val);
    const yb = document.createElement('div');
    yb.className = 'ux-bar';
    yb.style.width = ((r.york_share ?? 0) / max) * 100 + '%';
    yb.style.background = dash.colors[0];
    const pb = document.createElement('div');
    pb.className = 'ux-bar ux-bar-thin';
    pb.style.width = ((r.peer_share ?? 0) / max) * 100 + '%';
    pb.style.background = dash.colors[1];
    row.append(head, yb, pb);
    return row;
  }));
});

// York's share of each category (York ÷ York + peers), change since 2012-13 in points.
dash.draw('field-bars', (el) => {
  const ids = srcIds(el), id = ids[0];
  if (!gate(el, ids, true)) return;
  const isTree = id === TREE;
  if (isTree) syncTreeCtl();
  const rows = isTree ? treeRows(chartCmp('gains'), { limit: true, only: (r) => r.field_change != null })
    : topRows(id).filter((r) => r.field_change != null).sort((a, b) => b.field_change - a.field_change);
  const W = Math.max(260, el.clientWidth), rowH = 30, H = Math.max(rowH, rows.length * rowH) + 4;
  const { svg, tip } = svgIn(el, W, H);
  if (!rows.length) return;
  const ext = d3.max(rows, (r) => Math.abs(r.field_change)) || 1;
  const IND = isTree ? 34 : 0; // room for the open/close mark and the programs' indent
  const labelW = Math.min(measure(svg, rows.map((r) => r.category), 'ux-lbl') + 16 + IND, W * 0.45);
  const valW = measure(svg, rows.map((r) => fmtPt(r.field_change)), 'ux-lbl') + 8;
  const x = d3.scaleLinear([-ext, ext], [labelW + valW, W - valW]);
  const g = svg.append('g').selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${i * rowH + 2})`);
  if (isTree) {
    const lx = (r) => (r.child ? IND : 18);
    g.append('text').attr('class', (r) => (r.child ? 'ux-lbl ux-lbl-child' : 'ux-lbl')).attr('x', lx).attr('y', rowH / 2).attr('dy', '0.32em')
      .text((r) => fit(svg, r.category, labelW - lx(r) - 10, 'ux-lbl'));
    g.filter((r) => !r.child).append('text').attr('class', 'ux-lbl').attr('x', 2).attr('y', rowH / 2).attr('dy', '0.32em').text((r) => (r.open ? '▾' : '▸'));
  } else {
    g.append('text').attr('class', 'ux-lbl').attr('x', labelW - 10).attr('y', rowH / 2).attr('dy', '0.32em').attr('text-anchor', 'end')
      .text((r) => fit(svg, r.category, labelW - 12, 'ux-lbl'));
  }
  g.append('rect').attr('y', 5).attr('height', rowH - 10).attr('rx', 2)
    .style('fill', (r) => (r.field_change >= 0 ? dash.colors[0] : LOSS))
    .attr('x', (r) => x(Math.min(0, r.field_change))).attr('width', (r) => Math.max(1, Math.abs(x(r.field_change) - x(0))));
  g.append('text').attr('class', 'ux-lbl').attr('y', rowH / 2).attr('dy', '0.32em')
    .attr('x', (r) => (r.field_change < 0 ? x(r.field_change) - 4 : x(r.field_change) + 4))
    .attr('text-anchor', (r) => (r.field_change < 0 ? 'end' : 'start')).text((r) => fmtPt(r.field_change));
  svg.append('line').attr('class', 'ux-axis-line').attr('x1', x(0)).attr('x2', x(0)).attr('y1', 0).attr('y2', H);
  const hit = g.append('rect').attr('x', 0).attr('width', W).attr('height', rowH).style('fill', 'transparent');
  if (isTree) hit.filter((r) => !r.child).style('cursor', 'pointer').on('click', (e, r) => toggleField(r.code));
  hit
    .on('mousemove', (e, r) => showTip(el, tip, e, r.category, [
      ...(isTree && !r.child ? [{ name: r.open ? 'Click to close the field' : 'Click to see its programs', value: '' }] : []),
      { name: 'York’s share now', value: fmtP(r.field_share) },
      { name: 'Change since 2012-13', value: fmtPt(r.field_change) },
      { color: dash.colors[0], name: 'York', value: fmtN(r.york) },
      { color: dash.colors[1], name: 'Peers combined', value: fmtN(r.peers) },
    ]))
    .on('mouseleave', () => { tip.hidden = true; });
});

// Every category, searchable and sortable.
dash.draw('dim-rows', (tb) => {
  const table = tb.closest('table');
  const ids = srcIds(table), id = ids[0];
  if (!gateRows(tb, ids, 9)) return;
  const search = table.closest('.ux-dim')?.querySelector('.ux-search');
  const q = (search?.value ?? '').trim().toLowerCase();
  const match = (r) => r.category.toLowerCase().includes(q);
  let list;
  if (id === TREE) {
    // Both levels sort by the chosen header; a search opens the fields whose programs match.
    sortRows([], table);
    const s = sortBy.get(table.id) ?? { key: table.dataset.defaultSort || 'headcount', dir: table.dataset.defaultDir || 'desc' };
    list = treeRows(cmpOn(s.key, s.dir), { keep: q ? match : null });
  } else {
    list = selRows(id);
    if (q) list = list.filter(match);
    sortRows(list, table);
  }
  const pct = (v) => (v == null ? '—' : fmtP(v));
  const chg = (v) => (v == null ? '—' : fmtD(v));
  tb.replaceChildren(...list.map((r) => {
    const tr = document.createElement('tr');
    tr.dataset.key = r.key;
    const name = td(r.category);
    if (id === TREE) {
      if (r.child) tr.className = 'ux-child';
      else name.prepend(expBtn(r));
    }
    tr.append(
      name,
      td(fmtN(r.york), 'ux-num'),
      td(pct(r.york_share), 'ux-num'),
      td(pct(r.peer_share), 'ux-num'),
      td(r.gap == null ? '—' : fmtPt(r.gap), 'ux-num ux-hide-narrow'),
      td(pct(r.field_share), 'ux-num'),
      td(r.field_change == null ? '—' : fmtPt(r.field_change), signed(r.field_change)),
      td(chg(r.york_change), signed(r.york_change) + ' ux-hide-narrow'),
      td(chg(r.peer_change), signed(r.peer_change) + ' ux-hide-narrow'),
    );
    return tr;
  }));
});

// A link names a page (#growth) or a breakdown (#by-age).
const link = location.hash.slice(1);
if (PAGES.includes(link)) dash.setParams({ page: link });
else if (!SHOW_BREAKDOWNS) { /* breakdowns hidden */ }
else if (link === 'by-cip') dash.setParams({ page: 'mix', dim: 'cip2' });
else if (link.startsWith('by-') && document.querySelector(`.ux-dim[data-dim="${link.slice(3)}"]`)) dash.setParams({ page: 'mix', dim: link.slice(3) });

// Ranking page: headcount for York and the group's members, each year, as 3D bars you can rotate.
// Drawn on a canvas with an orthographic projection (no perspective, so equal heights look equal).
// Drag or use the arrow keys to rotate; hover a bar for its figures.
const VIEW3D = { yaw: -0.62, pitch: 0.5 };
const DEFAULT3D = { ...VIEW3D };
let from3d = FIRST;
// A CSS colour (including var(...)) as [r, g, b], read back from a 1px canvas so any colour syntax works.
function rgbOf(el, css) {
  const s = document.createElement('span');
  s.style.color = css;
  el.append(s);
  const c = getComputedStyle(s).color;
  s.remove();
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const x = cv.getContext('2d');
  x.fillStyle = c;
  x.fillRect(0, 0, 1, 1);
  return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}
const shade = ([r, g, b], k, a = 1) => `rgba(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)},${a})`;

// view: the rotation this chart reads and changes; start: what Reset view returns it to; onFrom: adds a From year picker.
function build3d(el, view, start, onFrom) {
  const head = document.createElement('div');
  head.className = 'ux-3d-head';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'ux-btn';
  reset.textContent = 'Reset view';
  reset.onclick = () => { Object.assign(view, start); el._3d.paint(); };
  let from = null;
  if (onFrom) {
    const lab = document.createElement('label');
    lab.className = 'ux-3d-from';
    lab.textContent = 'From ';
    from = document.createElement('select');
    from.onchange = () => onFrom(from.value);
    lab.append(from);
    head.append(lab);
  }
  head.append(reset);
  const wrap = document.createElement('div');
  wrap.className = 'ux-3d-wrap';
  const canvas = document.createElement('canvas');
  canvas.className = 'ux-3d';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'img');
  const tip = document.createElement('div');
  tip.className = 'ux-tip';
  tip.hidden = true;
  wrap.append(canvas, tip);
  el.replaceChildren(head, wrap);
  const st = { canvas, tip, from, view, faces: [], hover: null, paint: () => {}, tipFor: () => ({ head: '', lines: [] }) };
  el._3d = st;

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    tip.hidden = true;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      view.yaw += (e.clientX - drag.x) * 0.008;
      view.pitch = Math.max(0.05, Math.min(1.5, view.pitch + (e.clientY - drag.y) * 0.008));
      drag = { x: e.clientX, y: e.clientY };
      st.paint();
      return;
    }
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const hit = [...st.faces].reverse().find((f) => inside(px, py, f.pts));
    const bar = hit?.bar ?? null;
    if (bar !== st.hover) {
      st.hover = bar;
      st.paint();
    }
    if (!bar) {
      tip.hidden = true;
      return;
    }
    const c = st.colorOf?.get(bar.name);
    const t = st.tipFor(bar, c ? `rgb(${c.join(',')})` : undefined);
    showTip(wrap, tip, e, t.head, t.lines);
  });
  const end = () => { drag = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => {
    tip.hidden = true;
    if (st.hover) {
      st.hover = null;
      st.paint();
    }
  });
  canvas.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
    if (!k) return;
    e.preventDefault();
    view.yaw += k[0];
    view.pitch = Math.max(0.05, Math.min(1.5, view.pitch + k[1]));
    st.paint();
  });
  return st;
}
function inside(x, y, pts) {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}

function draw3d(el) {
  if (!gate(el, ['totals', 'peer_groups'], true)) return;
  const st = el._3d && el.contains(el._3d.canvas) ? el._3d : build3d(el, VIEW3D, DEFAULT3D, (y) => { from3d = y; draw3d(el); });
  const p = P();
  const f = rkMetric(p);
  const hOn = rkHeads(p), hc = hOn ? rkHeadsFn(p) : null;
  const all = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level)
    .map((r) => (hOn ? { ...r, [f]: hc(r.institution, r.year) } : r));
  const mName = hOn ? HEADS_NAMES[f] : METRIC_NAMES[f], mFmt = hOn ? fmtHeadsChange : METRICS[f].fmt;
  const allYears = [...new Set(all.map((r) => r.year))].sort(d3.ascending).filter((y) => y <= p.year);
  st.from.replaceChildren(...allYears.map((y) => new Option(shortYear(y), y)));
  if (!allYears.includes(from3d)) from3d = allYears[0] ?? FIRST;
  st.from.value = from3d;
  const years = allYears.filter((y) => y >= from3d);
  const pool = new Set([FOCUS, ...membersOf(p.group)]);
  const rows = all.filter((r) => pool.has(r.institution) && years.includes(r.year) && r[f] != null);
  const last = new Map(rows.filter((r) => r.year === p.year).map((r) => [r.institution, r[f]]));
  // Smallest at the front, largest at the back, so tall bars don't hide the others in the starting view.
  const insts = [...new Set(rows.map((r) => r.institution))].sort((a, b) => d3.ascending(last.get(a) ?? 0, last.get(b) ?? 0) || d3.ascending(a, b));
  const bars = [];
  for (const y of years) {
    const yr = rows.filter((r) => r.year === y).sort((a, b) => b[f] - a[f]);
    yr.forEach((r, k) => bars.push({ name: r.institution, year: y, v: r[f], n: r.headcount, i: insts.indexOf(r.institution), j: years.indexOf(y), rank: k + 1, of: yr.length }));
  }
  const firstOf = new Map();
  for (const b of bars) if (!firstOf.has(b.name) || b.year < firstOf.get(b.name).year) firstOf.set(b.name, b);
  for (const b of bars) b.first = firstOf.get(b.name);
  st.canvas.setAttribute('aria-label', `3D bar chart of ${mName.toLowerCase()} for ${insts.join(', ')}, ${shortYear(years[0] ?? p.year)} to ${shortYear(p.year)}. Drag or use the arrow keys to rotate.`);
  st.tipFor = (bar, color) => ({
    head: `${bar.name} · ${shortYear(bar.year)}`,
    lines: [
      { name: mName, value: mFmt(bar.v), color },
      { name: 'Rank that year', value: `${bar.rank} of ${bar.of}` },
      ...(f !== 'headcount' ? [{ name: 'Headcount', value: fmtN(bar.n) }] : []),
      ...(f === 'headcount' && bar.first && bar.first.year !== bar.year
        ? [{ name: `Change since ${shortYear(bar.first.year)}`, value: fmtD(bar.v / bar.first.v - 1) }] : []),
    ],
  });
  scene3d(el, st, {
    bars, insts, years, heads: f === 'headcount' || hOn,
    emptyMsg: f === 'intl_share' ? 'International share is only available for all students.' : 'No figures for this measure and selection.',
  });
}
// Paints bars {name, v, i, j} on the institution (i) and year (j) axes. years: null leaves the year axis unlabelled.
function scene3d(el, st, { bars, insts, years, heads, emptyMsg, slantNames, pairs }) {
  const view = st.view;
  // The height scale runs from the lowest value (or 0) to the highest (or 0); bars rise or fall from the 0 level.
  let lo = Math.min(0, d3.min(bars, (b) => b.v) ?? 0), hi = Math.max(0, d3.max(bars, (b) => b.v) ?? 0);
  if (hi === lo) hi = lo + 1;
  const tickFmt = heads ? (t) => compact.format(t) : d3.format(hi - lo < 0.1 ? '.1%' : '.0%');
  const nI = Math.max(1, insts.length), nY = Math.max(1, years?.length ?? 1);
  const Hh = Math.max(nI, nY) * 0.55;

  st.paint = () => {
    const W = Math.max(280, st.canvas.parentElement.clientWidth);
    const H = Math.round(slantNames ? Math.min(640, Math.max(340, W * 0.72)) : Math.min(560, Math.max(340, W * 0.55)));
    const dpr = window.devicePixelRatio || 1;
    st.canvas.width = W * dpr;
    st.canvas.height = H * dpr;
    st.canvas.style.height = H + 'px';
    const ctx = st.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!bars.length) {
      ctx.font = `13px ${getComputedStyle(el).fontFamily}`;
      ctx.fillStyle = shade(rgbOf(el, 'var(--color-fg-muted)'), 1);
      ctx.textAlign = 'center';
      ctx.fillText(emptyMsg, W / 2, H / 2);
      st.faces = [];
      return;
    }
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const rot = (x, y, z) => {
      const x1 = x * cy - z * sy, z1 = x * sy + z * cy;
      return [x1, y * cp - z1 * sp, y * sp + z1 * cp];
    };
    const world = (x, y, z) => rot(x - nI / 2, y - Hh / 2, z - nY / 2);
    // Fit the whole box into the canvas, leaving room for labels.
    const corners = [];
    for (const x of [0, nI]) for (const y of [0, Hh]) for (const z of [0, nY]) corners.push(world(x, y, z));
    const [x0, x1] = d3.extent(corners, (c) => c[0]), [y0, y1] = d3.extent(corners, (c) => c[1]);
    const pad = 56;
    const k = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad + 20) / (y1 - y0));
    const ox = W / 2 - ((x0 + x1) / 2) * k, oy = H / 2 + ((y0 + y1) / 2) * k;
    const proj = (x, y, z) => {
      const [a, b, d] = world(x, y, z);
      return [ox + a * k, oy - b * k, d];
    };
    const fg = rgbOf(el, 'var(--color-fg)'), muted = rgbOf(el, 'var(--color-fg-muted)');
    const york = rgbOf(el, dash.colors[0]);
    // One colour per university: York keeps its orange; the others get evenly spaced hues that skip the oranges,
    // a little lighter in dark mode.
    const dark = fg[0] + fg[1] + fg[2] > 380;
    // Colours follow the names (alphabetical), so a university keeps its colour when the measure or order changes.
    // pairs (Both on the growth tab): rows are 'Name (D)' and 'Name (I)'; I is the same colour, lighter.
    const baseOf = (n) => (pairs ? n.replace(/ \((D|I)\)$/, '') : n);
    const others = [...new Set(insts.map(baseOf))].filter((n) => n !== FOCUS && n !== 'Peers').sort(d3.ascending);
    const baseColor = new Map([[FOCUS, york], ['Peers', muted], ...others.map((n, i) => {
      const c = d3.hcl(95 + (i * 255) / Math.max(1, others.length - (others.length > 1 ? 1 : 0)), 52, dark ? 70 : 58).rgb();
      return [n, [c.r, c.g, c.b]];
    })]);
    const pane = rgbOf(el, 'var(--color-panel)');
    const colorOf = !pairs ? baseColor : new Map(insts.map((n) => {
      const c = baseColor.get(baseOf(n));
      return [n, n.endsWith(' (I)') ? c.map((v, k) => v + (pane[k] - v) * 0.5) : c];
    }));
    st.colorOf = colorOf;
    const font = getComputedStyle(el).fontFamily;
    const poly = (pts, fill, stroke) => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
    };
    // Which sides face the viewer: labels go on the near edges, the height scale on the far walls.
    const nearZ = proj(nI / 2, 0, 0)[2] > proj(nI / 2, 0, nY)[2] ? 0 : nY;
    const nearX = proj(0, 0, nY / 2)[2] > proj(nI, 0, nY / 2)[2] ? 0 : nI;
    const farZ = nY - nearZ, farX = nI - nearX;
    const ticks = d3.ticks(lo, hi, 5);
    const hOf = (v) => ((v - lo) / (hi - lo)) * Hh;
    const base = hOf(0);
    // Back walls with grid lines, then the 0 level (the floor when nothing is negative).
    ctx.lineWidth = 1;
    poly([proj(0, 0, farZ), proj(nI, 0, farZ), proj(nI, Hh, farZ), proj(0, Hh, farZ)], shade(fg, 1, 0.02), shade(fg, 1, 0.12));
    poly([proj(farX, 0, 0), proj(farX, 0, nY), proj(farX, Hh, nY), proj(farX, Hh, 0)], shade(fg, 1, 0.02), shade(fg, 1, 0.12));
    if (lo < 0) poly([proj(0, 0, 0), proj(nI, 0, 0), proj(nI, 0, nY), proj(0, 0, nY)], null, shade(fg, 1, 0.1));
    poly([proj(0, base, 0), proj(nI, base, 0), proj(nI, base, nY), proj(0, base, nY)], shade(fg, 1, lo < 0 ? 0.06 : 0.035), shade(fg, 1, lo < 0 ? 0.35 : 0.18));
    ctx.strokeStyle = shade(fg, 1, 0.1);
    for (const t of ticks) {
      const h = hOf(t);
      ctx.beginPath();
      [[0, h, farZ], [nI, h, farZ]].map((q) => proj(...q)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      [[farX, h, 0], [farX, h, nY]].map((q) => proj(...q)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    ctx.font = `11px ${font}`;
    ctx.fillStyle = shade(muted, 1);
    ctx.textBaseline = 'middle';
    // Height labels up the far corner on the near-x side of the back wall.
    for (const t of ticks) {
      const [x, y] = proj(nearX, hOf(t), farZ);
      ctx.textAlign = nearX === 0 ? 'right' : 'left';
      ctx.fillText(tickFmt(t), x + (nearX === 0 ? -6 : 6), y);
    }
    // Institution labels along the near z edge, year labels along the near x edge.
    const out = (fromPt, toPt) => (toPt[0] >= fromPt[0] ? 'left' : 'right');
    // slantNames: names that wouldn't fit side by side on one row are drawn at an angle instead.
    ctx.font = `600 12px ${font}`;
    const slot = nI > 1 ? Math.abs(proj(1.5, 0, nearZ)[0] - proj(0.5, 0, nearZ)[0]) : Infinity;
    const slant = slantNames && d3.max(insts, (n) => ctx.measureText(pairs ? baseOf(n) : n).width) > (pairs ? 2 * slot : slot) - 6;
    insts.forEach((row, i) => {
      // pairs: one label per university, centred under its D and I rows.
      if (pairs && row.endsWith(' (I)')) return;
      const name = pairs ? baseOf(row) : row, at = pairs ? i + 1 : i + 0.5;
      const a = proj(at, 0, nearZ), b = proj(at, 0, nearZ + (nearZ === 0 ? -0.9 : 0.9));
      ctx.fillStyle = shade(colorOf.get(row), dark ? 1 : 0.85);
      ctx.font = `${name === FOCUS ? '600 ' : ''}12px ${font}`;
      if (slant) {
        ctx.save();
        ctx.translate(a[0], a[1] + 8);
        ctx.rotate(-Math.PI / 5);
        ctx.textAlign = 'right';
        ctx.fillText(name, 0, 0);
        ctx.restore();
        return;
      }
      ctx.textAlign = slantNames ? 'center' : Math.abs(b[0] - a[0]) < 4 ? 'center' : out(a, b);
      ctx.fillText(name, b[0], b[1]);
    });
    ctx.font = `11px ${font}`;
    ctx.fillStyle = shade(muted, 1);
    (years ?? []).forEach((y, j) => {
      const a = proj(nearX, 0, j + 0.5), b = proj(nearX + (nearX === 0 ? -0.7 : 0.7), 0, j + 0.5);
      ctx.textAlign = Math.abs(b[0] - a[0]) < 4 ? 'center' : out(a, b);
      if (nY <= 8 || j % 2 === (nY - 1) % 2) ctx.fillText(shortYear(y), b[0], b[1]);
    });
    // The hovered bar's height as a line across both back walls, so other bars can be read against it.
    if (st.hover) {
      const h = hOf(st.hover.v), c = colorOf.get(st.hover.name);
      ctx.save();
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = shade(c, 1, 0.9);
      ctx.beginPath();
      [[0, h, farZ], [nI, h, farZ]].map((q) => proj(...q)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      [[farX, h, 0], [farX, h, nY]].map((q) => proj(...q)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.restore();
    }
    // Bars, far to near; each visible face is kept for hover hit-testing.
    const g = 0.19, faces = [];
    const order = bars.map((b) => ({ b, d: proj(b.i + 0.5, (hOf(b.v) + base) / 2, b.j + 0.5)[2] })).sort((a, c) => a.d - c.d);
    const normals = { px: rot(1, 0, 0)[2], nx: rot(-1, 0, 0)[2], pz: rot(0, 0, 1)[2], nz: rot(0, 0, -1)[2], top: rot(0, 1, 0)[2] };
    for (const { b } of order) {
      // A bar spans from the 0 level to its value, up for positive values and down for negative ones.
      const y0 = Math.min(base, hOf(b.v)), h = Math.max(base, hOf(b.v), y0 + 0.001);
      const xa = b.i + g, xb = b.i + 1 - g, za = b.j + g, zb = b.j + 1 - g;
      const c = colorOf.get(b.name);
      const hi = st.hover === b;
      const P3 = (x, y, z) => proj(x, y, z);
      const sides = [
        ['px', [P3(xb, y0, za), P3(xb, y0, zb), P3(xb, h, zb), P3(xb, h, za)], 0.78],
        ['nx', [P3(xa, y0, za), P3(xa, y0, zb), P3(xa, h, zb), P3(xa, h, za)], 0.78],
        ['pz', [P3(xa, y0, zb), P3(xb, y0, zb), P3(xb, h, zb), P3(xa, h, zb)], 0.64],
        ['nz', [P3(xa, y0, za), P3(xb, y0, za), P3(xb, h, za), P3(xa, h, za)], 0.64],
        ['top', [P3(xa, h, za), P3(xb, h, za), P3(xb, h, zb), P3(xa, h, zb)], 1],
      ];
      for (const [n, pts, kk] of sides) {
        if (normals[n] <= 0) continue;
        poly(pts, shade(c, hi ? Math.min(1.15, kk + 0.15) : kk), hi ? shade(fg, 1, 0.9) : shade(c, kk * 0.8, 0.9));
        faces.push({ bar: b, pts });
      }
    }
    st.faces = faces;
  };
  st.paint();
}
dash.draw('bars3d', draw3d);

// Growth Ranking, Change each year card in 3D (2026-12-08, user request: follows the page's 2D / 3D tabs).
// Rows: York, the peers (combined for %, average per university for heads), then each member with Show each university.
const RC_VIEW3D = { yaw: -0.62, pitch: 0.5 };
const RC_START3D = { ...RC_VIEW3D };
function rc3d(el, p, rows, heads, fmt) {
  const st = el._3d && el.contains(el._3d.canvas) ? el._3d : build3d(el, RC_VIEW3D, RC_START3D);
  const keys = rcKeys(p);
  const nameOf = (k) => (k === 'york' ? FOCUS : k === 'peer' ? 'Peers' : k);
  const v = (r, k) => (k === 'york' ? r.york : k === 'peer' ? r.peer : r.all.get(k) ?? null);
  const years = rows.map((r) => r.year);
  const insts = keys.map(nameOf);
  const bars = [];
  rows.forEach((r, j) => keys.forEach((k, i) => {
    const val = v(r, k);
    if (val != null) bars.push({ name: nameOf(k), year: r.year, ref: r.ref, v: val, i, j, r });
  }));
  st.canvas.setAttribute('aria-label', `3D bar chart of the change each year for ${insts.join(', ')}. Drag or use the arrow keys to rotate.`);
  st.tipFor = (bar, color) => ({
    head: `${bar.name === 'Peers' ? rcPeerName(p) : bar.name} · ${shortYear(bar.year)} vs ${shortYear(bar.ref)}`,
    lines: [
      { name: heads ? 'Change in heads' : 'Change', value: fmt(bar.v), color },
      ...(bar.name === FOCUS && bar.r.rank ? [{ name: 'York’s rank', value: `${bar.r.rank} of ${bar.r.of}` }] : []),
    ],
  });
  scene3d(el, st, { bars, insts, years, heads, slantNames: keys.length > 2, emptyMsg: 'No change to show: pick a year after 2012-13.' });
}

// Overview tabs: the number picked beside the chart, universities (in the table's order, so sorting the table reorders
// them) by year (2012-13 to the selected year). Initial Heads doesn't change by year, so it has one year.
// Peers' heads are the group's total and would flatten every university, so Peers is shown only for the % column.
// ovview picks the view: heat (heatmap), bump (rank by year), small (small multiples) or bar (3D bars).
const OV_VIEW3D = { yaw: 2.6, pitch: 0.5 }; // the latest years at the back, so the tall recent bars don't hide the rest
const OV_START3D = { ...OV_VIEW3D };
function ovSeries(f, p) {
  p = ovP(f, p); // a rate list's charts stop at its year
  const col = ov3Col(p, f);
  const pct = col === 'value';
  const spec = LISTS[f];
  const h = spec.heads;
  const vf = spec.value?.field ?? f;
  const fmt = spec.rate ? (col === 'change' ? fmtRatePts : fmtP) : pct ? spec.value?.fmt ?? spec.fmt : col === 'change' ? fmtHeadsChange : fmtN;
  const signed = col === 'change' || (pct && !!spec.signed);
  const { records, combined } = ovRecords(f, p, ovDetailSort(f, p));
  const totals = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level);
  const years = col === 'from' ? [FIRST] : [...new Set(totals.map((r) => r.year))].filter((y) => y <= p.year).sort(d3.ascending);
  const tBy = new Map(totals.map((r) => [`${r.institution}|${r.year}`, r]));
  const gBy = new Map(dash.data('group_totals').data
    .filter((r) => r.group === p.group && r.field === fieldOf(p) && r.level === p.level).map((r) => [r.year, r]));
  const rowOf = (inst, y) => (inst === 'Peers' ? gBy.get(y) : tBy.get(`${inst}|${y}`));
  const valueOf = (inst, y) => {
    const r = rowOf(inst, y);
    if (!r) return null;
    if (pct) return r[vf] ?? null;
    if (col === 'total') return r[spec.total] ?? null;
    if (col === 'change') {
      const b = rowOf(inst, FIRST);
      return r[h] == null || b?.[h] == null ? null : r[h] - b[h];
    }
    return r[h] ?? null;
  };
  const all = [...records.map((d) => d.institution), ...(pct && combined && spec.comb && peersRow(p) ? ['Peers'] : [])];
  const bars = [];
  years.forEach((y, j) => {
    const yr = all.map((name) => ({ name, j, year: y, v: valueOf(name, y), n: rowOf(name, y)?.[h] })).filter((b) => b.v != null);
    const ranked = yr.filter((b) => b.name !== 'Peers').sort((a, c) => c.v - a.v);
    ranked.forEach((b, k) => { b.rank = k + 1; b.of = ranked.length; });
    bars.push(...yr);
  });
  // Only years and universities with a figure (growth has none in 2012-13 itself).
  const insts = all.filter((n) => bars.some((b) => b.name === n));
  const shownYears = years.filter((y) => bars.some((b) => b.year === y));
  bars.forEach((b) => { b.i = insts.indexOf(b.name); b.j = shownYears.indexOf(b.year); });
  const name = ovColName(f, col);
  const tipLines = (b, color) => [
    { name, value: fmt(b.v), color },
    ...(b.rank == null ? [] : [{ name: 'Rank that year', value: `${b.rank} of ${b.of}` }]),
    ...(pct && !spec.rate && b.n != null ? [{ name: h === 'international' ? 'International heads' : h === 'domestic' ? 'Domestic heads' : h.startsWith('graduate') ? 'Graduate heads' : 'Heads', value: fmtN(b.n) }] : []),
  ];
  const emptyMsg = f === 'intl_share' && !allStudents(p) ? 'International share is only available for all students' + (stemOn(p) ? ', not STEM only.' : '.')
    : f.startsWith('grad_share') && p.level !== 'All levels' ? 'Graduate share is only available for all levels.'
    : (f === 'dom_growth' || f === 'intl_growth') && !allStudents(p) ? 'Domestic and international growth are only available for all students' + (stemOn(p) ? ', not STEM only.' : '.')
    : (f === 'dom_growth' || f === 'intl_growth') && p.year === FIRST ? 'Growth starts in 2013-14; pick a later year.'
    : f === 'grad_share_xmd' && subsetOf(fieldOf(p)) ? 'Medical students can only be taken out for all students or a field of study.' : 'No figures for this selection.';
  return { col, pct, signed, fmt, years: shownYears, insts, bars, name, tipLines, emptyMsg, heads: !pct };
}
// One colour per university, the same as the 3D chart's: York orange, Peers muted, the others evenly spaced hues by name.
function ovColors(el, insts) {
  const fg = rgbOf(el, 'var(--color-fg)');
  const dark = fg[0] + fg[1] + fg[2] > 380;
  const others = insts.filter((n) => n !== FOCUS && n !== 'Peers').sort(d3.ascending);
  const css = (c) => `rgb(${c.map(Math.round).join(',')})`;
  return new Map([[FOCUS, css(rgbOf(el, dash.colors[0]))], ['Peers', css(rgbOf(el, 'var(--color-fg-muted)'))], ...others.map((n, i) => {
    const c = d3.hcl(95 + (i * 255) / Math.max(1, others.length - (others.length > 1 ? 1 : 0)), 52, dark ? 70 : 58).rgb();
    return [n, css([c.r, c.g, c.b])];
  })]);
}
const OV_VIEWS = ['bar', 'heat', 'bump', 'small'];
const ovView = (p) => (OV_VIEWS.includes(p.ovview) ? p.ovview : 'heat');
const ovMsg = (el, text) => {
  const m = document.createElement('p');
  m.className = 'ux-ovmsg';
  m.textContent = text;
  el.replaceChildren(m);
  el._3d = null;
};
const ovStrong = (n) => n === FOCUS || OV_BOLD.has(n);

dash.draw('ov-3d', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  if (el.dataset.field === 'dom_growth' && stuBoth(p)) return ovBoth(el, p, ovView(p));
  el._bothParts = null;
  const s = ovSeries(ovKey(el.dataset.field, p), p);
  const view = ovView(p);
  if (view === 'bar') return ovBars(el, s);
  el._3d = null;
  if (!s.bars.length) return ovMsg(el, s.emptyMsg);
  if (view !== 'heat' && s.years.length < 2) {
    return ovMsg(el, `${s.name} has one year only, so there's nothing to follow over time. Pick another number in Chart shows, or the Heatmap or 3D bars.`);
  }
  ({ heat: ovHeat, bump: ovBump, small: ovSmall })[view](el, s);
});

// Both: the domestic and international growth series in the table's order (bothRows). Never plotted together: each
// view is drawn twice, domestic above international, each on its own scale (user, 2026-12-08).
function ovBoth(el, p, view) {
  const order = bothRows(p).rows.map((r) => r.institution);
  const prep = (f) => {
    const s = ovSeries(f, p);
    const ins = [...order.filter((n) => s.insts.includes(n)), ...s.insts.filter((n) => !order.includes(n))];
    s.bars.forEach((b) => { b.i = ins.indexOf(b.name); });
    s.insts = ins;
    return s;
  };
  const sD = prep('dom_growth'), sI = prep('intl_growth');
  el._3d = null;
  if (!sD.bars.length && !sI.bars.length) return ovMsg(el, sD.emptyMsg);
  if (view !== 'heat' && view !== 'bar' && Math.max(sD.years.length, sI.years.length) < 2) {
    return ovMsg(el, `${sD.name} has one year only, so there's nothing to follow over time. Pick another number in Chart shows, or the Heatmap or 3D bars.`);
  }
  // Keep the 3D charts' rotation across redraws: reuse the two parts when they're already there.
  let parts = el._bothParts;
  if (!parts || !el.contains(parts[0].wrap)) {
    parts = [['dom_growth', 'Domestic students'], ['intl_growth', 'International students']].map(([f, title]) => {
      const wrap = document.createElement('div');
      wrap.className = 'ux-both-part';
      const h = document.createElement('p');
      h.className = 'ux-both-h';
      h.textContent = title;
      const c = document.createElement('div');
      c.className = 'ux-both-chart';
      c.dataset.field = f;
      wrap.append(h, c);
      return { wrap, c };
    });
    el.replaceChildren(...parts.map((d) => d.wrap));
    el._bothParts = parts;
  }
  const fn = { heat: ovHeat, bump: ovBump, small: ovSmall, bar: ovBars }[view];
  [[parts[0].c, sD], [parts[1].c, sI]].forEach(([c, s]) => {
    if (view !== 'bar') c._3d = null;
    if (s.bars.length) fn(c, s); else ovMsg(c, s.emptyMsg);
  });
}
function ovBars(el, s) {
  const st = el._3d && el.contains(el._3d.canvas) ? el._3d : build3d(el, OV_VIEW3D, OV_START3D);
  st.canvas.setAttribute('aria-label', `3D bar chart of ${s.name} for ${s.insts.join(', ')}, ${shortYear(s.years[0] ?? FIRST)} to ${shortYear(s.years.at(-1) ?? FIRST)}. Drag or use the arrow keys to rotate.`);
  st.tipFor = (bar, color) => ({ head: `${bar.name} · ${shortYear(bar.year)}`, lines: s.tipLines(bar, color) });
  scene3d(el, st, { bars: s.bars, insts: s.insts, years: s.years, heads: s.heads, slantNames: true, emptyMsg: s.emptyMsg });
}

// Heatmap: a row per university, a column per year; the colour is the value (green up / red down for changes,
// one blue scale otherwise). Every cell shows its figure when there's room.
function ovHeat(el, s) {
  const W = Math.max(320, el.clientWidth);
  const top = 26, rowH = 30, legendH = 46;
  const H = top + s.insts.length * rowH + legendH;
  const { svg, tip } = svgIn(el, W, H);
  const nameW = Math.max(104, Math.min(W * 0.32, measure(svg, s.insts) + 16)); // room for the longest name
  svg.attr('role', 'img').attr('aria-label', `Heatmap of ${s.name}: ${s.insts.join(', ')} by year.`);
  const cw = (W - nameW) / s.years.length;
  const css = (c) => `rgb(${c.map(Math.round).join(',')})`;
  const panel = css(rgbOf(el, 'var(--color-panel)')), fg = css(rgbOf(el, 'var(--color-fg)'));
  const [lo, hi] = d3.extent(s.bars, (b) => b.v);
  let color, ticks;
  if (s.signed) {
    const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    const down = d3.interpolateLab(panel, css(rgbOf(el, 'var(--color-bad)')));
    const up = d3.interpolateLab(panel, css(rgbOf(el, 'var(--color-ok)')));
    color = (v) => (v < 0 ? down(Math.min(1, -v / m) * 0.9) : up(Math.min(1, v / m) * 0.9));
    ticks = [-m, 0, m];
  } else {
    const blue = d3.interpolateLab(panel, css(rgbOf(el, dash.colors[1])));
    const span = hi - lo || 1;
    color = (v) => blue(0.06 + ((v - lo) / span) * 0.9);
    ticks = [lo, (lo + hi) / 2, hi];
  }
  const ink = (bg) => {
    const c = d3.rgb(bg);
    return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b > 150 ? '#1f1e1b' : '#f5f4ef';
  };
  const short = s.heads
    ? (v) => (Math.abs(v) < 1000 ? d3.format(s.signed ? '+,' : ',')(v) : (v > 0 && s.signed ? '+' : '') + compact.format(v))
    : (v) => d3.format(s.signed ? '+.0%' : hi < 0.1 ? '.1%' : '.0%')(v);
  // Year labels across the top; every other one when they'd crowd.
  const every = cw < 44 ? 2 : 1;
  svg.append('g').attr('class', 'ux-tick').selectAll('text').data(s.years).join('text')
    .attr('x', (y, j) => nameW + j * cw + cw / 2).attr('y', top - 9).attr('text-anchor', 'middle')
    .attr('class', (y) => (y === s.years.at(-1) ? 'is-on' : null))
    .text((y, j) => ((s.years.length - 1 - j) % every === 0 ? shortYear(y) : ''));
  const colors = ovColors(el, s.insts);
  s.insts.forEach((n, i) => {
    svg.append('text').attr('x', nameW - 8).attr('y', top + i * rowH + rowH / 2).attr('dy', '0.35em').attr('text-anchor', 'end')
      .attr('fill', n === 'Peers' ? 'var(--color-fg-muted)' : 'var(--color-fg)')
      .attr('font-weight', ovStrong(n) ? 600 : 400).attr('font-size', 13).text(n);
  });
  const cells = svg.append('g').selectAll('g').data(s.bars).join('g')
    .attr('transform', (b) => `translate(${nameW + b.j * cw},${top + b.i * rowH})`);
  cells.append('rect').attr('width', Math.max(1, cw - 2)).attr('height', rowH - 2).attr('rx', 3).attr('fill', (b) => color(b.v));
  if (cw >= 30) {
    cells.append('text').attr('x', (cw - 2) / 2).attr('y', (rowH - 2) / 2).attr('dy', '0.35em').attr('text-anchor', 'middle')
      .attr('font-size', 11).attr('fill', (b) => ink(color(b.v))).attr('pointer-events', 'none').text((b) => short(b.v));
  }
  // York's row outlined, so it's easy to find.
  const yi = s.insts.indexOf(FOCUS);
  if (yi >= 0) {
    svg.append('rect').attr('x', nameW - 2).attr('y', top + yi * rowH - 2).attr('width', W - nameW + 2).attr('height', rowH + 2)
      .attr('rx', 4).attr('fill', 'none').attr('stroke', colors.get(FOCUS)).attr('stroke-width', 2).attr('pointer-events', 'none');
  }
  cells.on('pointermove', (e, b) => {
    cells.select('rect').attr('stroke', (d) => (d === b ? fg : null)).attr('stroke-width', 1.5);
    showTip(el, tip, e, `${b.name} · ${shortYear(b.year)}`, s.tipLines(b, colors.get(b.name)));
  }).on('pointerleave', () => {
    cells.select('rect').attr('stroke', null);
    tip.hidden = true;
  });
  // Legend: the colour scale with its ends (and 0 for changes).
  const lw = Math.min(260, W - nameW), lx = nameW, ly = top + s.insts.length * rowH + 12;
  const gid = 'ovheat-' + el.dataset.field;
  const grad = svg.append('defs').append('linearGradient').attr('id', gid);
  d3.range(21).forEach((k) => grad.append('stop').attr('offset', k / 20).attr('stop-color', color(ticks[0] + (k / 20) * (ticks[2] - ticks[0]))));
  svg.append('rect').attr('x', lx).attr('y', ly).attr('width', lw).attr('height', 10).attr('rx', 2).attr('fill', `url(#${gid})`);
  const tf = s.heads ? (v) => (s.signed ? d3.format('+,')(Math.round(v)) : fmtN(Math.round(v))) : s.fmt;
  svg.append('g').attr('class', 'ux-tick').selectAll('text').data(ticks).join('text')
    .attr('x', (t, k) => lx + (k * lw) / 2).attr('y', ly + 24).attr('text-anchor', (t, k) => ['start', 'middle', 'end'][k]).text((t) => tf(t));
}

// Bump chart: each university's rank on the number, year by year (1 at the top). Years where every value is the same
// (the 2012-13 change, which is 0 for all) are left out, since they rank nobody.
function ovBump(el, s) {
  const bars = s.bars.filter((b) => b.rank != null);
  const years = s.years.filter((y) => new Set(bars.filter((b) => b.year === y).map((b) => b.v)).size > 1);
  const insts = s.insts.filter((n) => n !== 'Peers');
  if (years.length < 2) return ovMsg(el, 'Not enough years to rank.');
  const nR = d3.max(bars, (b) => b.of);
  const W = Math.max(320, el.clientWidth), rowH = 30, top = 14, bottom = 30;
  const H = top + (nR - 1) * rowH + bottom + 10;
  const { svg, tip } = svgIn(el, W, H);
  svg.attr('role', 'img').attr('aria-label', `Rank of each university on ${s.name}, ${shortYear(years[0])} to ${shortYear(years.at(-1))}. 1 is the highest.`);
  const colors = ovColors(el, insts);
  const lastOf = new Map(bars.filter((b) => b.year === years.at(-1)).map((b) => [b.name, b]));
  const firstOf = new Map(bars.filter((b) => b.year === years[0]).map((b) => [b.name, b]));
  const lw = measure(svg, insts.map((n) => `${n} 10`)) + 16;
  const x = d3.scalePoint(years, [lw, W - lw]);
  const y = (r) => top + (r - 1) * rowH;
  // Faint guide per rank.
  svg.append('g').selectAll('line').data(d3.range(1, nR + 1)).join('line')
    .attr('x1', lw).attr('x2', W - lw).attr('y1', y).attr('y2', y).attr('stroke', 'var(--color-border-line)').attr('stroke-dasharray', '2 4');
  svg.append('g').attr('class', 'ux-tick').selectAll('text').data(years).join('text')
    .attr('x', (d) => x(d)).attr('y', H - 8).attr('text-anchor', 'middle')
    .attr('class', (d) => (d === years.at(-1) ? 'is-on' : null))
    .text((d, j) => (x.step() >= 44 || (years.length - 1 - j) % 2 === 0 ? shortYear(d) : ''));
  const series = insts.map((n) => ({ n, pts: years.map((yy) => bars.find((b) => b.name === n && b.year === yy)).filter(Boolean) }));
  series.sort((a, b) => (a.n === FOCUS) - (b.n === FOCUS)); // York drawn last, on top
  const line = d3.line().x((b) => x(b.year)).y((b) => y(b.rank)).curve(d3.curveMonotoneX);
  const groups = svg.append('g').selectAll('g').data(series).join('g').style('cursor', 'pointer');
  groups.append('path').attr('d', (d) => line(d.pts)).attr('fill', 'none').attr('stroke', (d) => colors.get(d.n))
    .attr('stroke-width', (d) => (d.n === FOCUS ? 4 : 2.5));
  // A wide invisible stroke so the line is easy to hover.
  groups.append('path').attr('d', (d) => line(d.pts)).attr('fill', 'none').attr('stroke', 'transparent').attr('stroke-width', 14);
  groups.selectAll('circle').data((d) => d.pts.map((b) => ({ b, n: d.n }))).join('circle')
    .attr('cx', (d) => x(d.b.year)).attr('cy', (d) => y(d.b.rank)).attr('r', (d) => (d.n === FOCUS ? 5 : 3.5)).attr('fill', (d) => colors.get(d.n));
  for (const side of ['l', 'r']) {
    const at = side === 'r' ? lastOf : firstOf;
    groups.append('text')
      .attr('x', side === 'r' ? W - lw + 10 : lw - 10).attr('y', (d) => y(at.get(d.n)?.rank ?? 0)).attr('dy', '0.35em')
      .attr('text-anchor', side === 'r' ? 'start' : 'end').attr('font-size', 12).attr('fill', (d) => colors.get(d.n))
      .attr('font-weight', (d) => (ovStrong(d.n) ? 600 : 400))
      .text((d) => { const b = at.get(d.n); return !b ? '' : side === 'r' ? `${b.rank} ${d.n}` : `${d.n} ${b.rank}`; });
  }
  // Hover a line to bring it forward and read its figures at the nearest year.
  groups.on('pointermove', (e, d) => {
    groups.attr('opacity', (o) => (o === d ? 1 : 0.15));
    const [mx] = d3.pointer(e, svg.node());
    const near = d3.least(d.pts, (b) => Math.abs(x(b.year) - mx));
    showTip(el, tip, e, `${d.n} · ${shortYear(near.year)}`, s.tipLines(near, colors.get(d.n)));
  }).on('pointerleave', () => {
    groups.attr('opacity', 1);
    tip.hidden = true;
  });
}

// Small multiples: one small line chart per university on a shared scale, with York's line dashed grey behind each
// for reference. Each panel's heading gives the latest figure.
function ovSmall(el, s, s2) {
  const W = Math.max(320, el.clientWidth);
  const cols = Math.max(1, Math.min(4, Math.floor(W / 190)));
  const pw = W / cols, ph = 150, gap = 16;
  const padT = 6; // room above the first row for York's frame
  const H = Math.ceil(s.insts.length / cols) * ph + padT;
  const { svg, tip } = svgIn(el, W, H);
  svg.attr('role', 'img').attr('aria-label', `Small charts of ${s.name}, one per university, ${shortYear(s.years[0])} to ${shortYear(s.years.at(-1))}.`);
  const colors = ovColors(el, s.insts);
  let [lo, hi] = d3.extent([...s.bars, ...(s2?.bars ?? [])], (b) => b.v);
  if (s.signed || s.heads) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  const innerL = 48, innerT = s2 ? 34 : 22, innerB = 40; // 48: the axis labels clear York's frame; Both has a second heading line
  const x = d3.scalePoint(s.years, [innerL, pw - gap]);
  const y = d3.scaleLinear([lo, hi || 1], [ph - innerB, innerT]).nice(3);
  if (s2) y.domain([Math.min(lo, 0), y.domain()[1]]); // Both: keep the top round but don't stretch a small fall to −200%
  const tf = s.heads ? (v) => compact.format(v) : d3.format(hi - lo < 0.1 ? '.1%' : '.0%');
  const yorkPts = s.bars.filter((b) => b.name === FOCUS);
  const line = d3.line().x((b) => x(b.year)).y((b) => y(b.v));
  s.insts.forEach((n, k) => {
    const g = svg.append('g').attr('transform', `translate(${(k % cols) * pw},${Math.floor(k / cols) * ph + padT})`);
    const pts = s.bars.filter((b) => b.name === n);
    const pts2 = s2 ? s2.bars.filter((b) => b.name === n) : [];
    // York's chart always has a frame in its colour, so it stands out wherever the sort puts it.
    if (n === FOCUS) {
      g.append('rect').attr('class', 'ux-small-york').attr('x', 1).attr('y', 1 - padT).attr('width', pw - gap / 2 - 2).attr('height', ph - 9)
        .attr('rx', 6).attr('fill', 'none').attr('stroke', colors.get(n)).attr('stroke-width', 1.5);
    }
    const last = pts.at(-1);
    g.append('text').attr('x', innerL).attr('y', 12).attr('font-size', 12).attr('fill', colors.get(n))
      .attr('font-weight', ovStrong(n) ? 600 : 500).text(fit(svg, n, pw - gap - innerL - (s2 ? 0 : 52))).append('title').text(n);
    if (s2) {
      // Both: the latest domestic / international figures.
      const t = g.append('text').attr('x', innerL).attr('y', 26).attr('font-size', 11.5);
      t.append('tspan').attr('fill', 'var(--color-fg-muted)').text('Dom. ');
      const sh = d3.format('+.0%');
      [[last, ''], [pts2.at(-1), ' / ']].forEach(([b, sep]) => {
        if (sep) t.append('tspan').attr('fill', 'var(--color-fg-muted)').text(' · Intl ');
        t.append('tspan').attr('fill', !b ? 'var(--color-fg-muted)' : b.v < 0 ? 'var(--color-bad)' : 'var(--color-ok)').text(b ? sh(b.v) : '—');
      });
    } else if (last) {
      g.append('text').attr('x', pw - gap).attr('y', 12).attr('text-anchor', 'end').attr('font-size', 12)
        .attr('fill', s.signed ? (last.v < 0 ? 'var(--color-bad)' : 'var(--color-ok)') : 'var(--color-fg)').text(s.fmt(last.v));
    }
    const ax = g.append('g').attr('class', 'ux-tick');
    y.ticks(3).forEach((t) => {
      ax.append('line').attr('x1', innerL).attr('x2', pw - gap).attr('y1', y(t)).attr('y2', y(t))
        .attr('stroke', 'var(--color-border-line)').attr('stroke-width', t === 0 && lo < 0 ? 1.5 : 1);
      ax.append('text').attr('x', innerL - 5).attr('y', y(t)).attr('dy', '0.35em').attr('text-anchor', 'end').text(tf(t));
    });
    ax.append('text').attr('x', innerL).attr('y', ph - 24).text(shortYear(s.years[0]));
    ax.append('text').attr('x', pw - gap).attr('y', ph - 24).attr('text-anchor', 'end').text(shortYear(s.years.at(-1)));
    if (!s2 && n !== FOCUS && yorkPts.length) {
      g.append('path').attr('d', line(yorkPts)).attr('fill', 'none').attr('stroke', 'var(--color-fg-muted)')
        .attr('stroke-opacity', 0.55).attr('stroke-width', 1.5).attr('stroke-dasharray', '3 2');
    }
    g.append('path').attr('d', line(pts)).attr('fill', 'none').attr('stroke', colors.get(n)).attr('stroke-width', n === FOCUS ? 2.6 : 2);
    if (pts2.length) g.append('path').attr('d', line(pts2)).attr('fill', 'none').attr('stroke', colors.get(n)).attr('stroke-width', 1.8).attr('stroke-dasharray', '4 3');
    const dot = g.append('circle').attr('r', 3.5).attr('fill', colors.get(n)).attr('visibility', 'hidden');
    g.append('rect').attr('x', innerL).attr('y', innerT).attr('width', pw - gap - innerL).attr('height', ph - innerB - innerT)
      .attr('fill', 'transparent')
      .on('pointermove', (e) => {
        const [mx] = d3.pointer(e, g.node());
        const b = d3.least(pts.length ? pts : pts2, (q) => Math.abs(x(q.year) - mx));
        if (!b) return;
        dot.attr('cx', x(b.year)).attr('cy', y(b.v)).attr('visibility', 'visible');
        if (s2) {
          const d = pts.find((q) => q.year === b.year), i = pts2.find((q) => q.year === b.year);
          showTip(el, tip, e, `${n} · ${shortYear(b.year)}`, [
            { name: 'Domestic growth', value: d ? fmtD(d.v) : '—', color: colors.get(n) },
            ...(d?.rank ? [{ name: 'Domestic rank', value: `${d.rank} of ${d.of}` }] : []),
            { name: 'International growth', value: i ? fmtD(i.v) : '—', color: colors.get(n) },
            ...(i?.rank ? [{ name: 'International rank', value: `${i.rank} of ${i.of}` }] : []),
          ]);
          return;
        }
        const yb = yorkPts.find((q) => q.year === b.year);
        showTip(el, tip, e, `${n} · ${shortYear(b.year)}`, [...s.tipLines(b, colors.get(n)),
          ...(n !== FOCUS && yb ? [{ name: 'York (dashed)', value: s.fmt(yb.v), color: colors.get(FOCUS) }] : [])]);
      })
      .on('pointerleave', () => {
        dot.attr('visibility', 'hidden');
        tip.hidden = true;
      });
  });
}
// Compact View: "Where York stands". One dot strip per measure (every university in the comparison is a dot, York
// orange, the median marked) and one table with all five measures side by side, so the view stays the same height
// whatever the comparison group. The graduate share follows the medical box (md), as on its own tab.
const GLANCE = [
  { key: 'headcount', f: () => 'headcount', name: () => 'Headcount', log: true },
  // Univ share (2026-12-08, user request): the university's share of all Ontario university students (York included
  // in the total), the 10.8% → 8.7% of the presentation. Peers (combined) is the group's share, its members added up.
  { key: 'ushare', f: () => 'ontario_share', name: () => 'Univ share (of all Ontario students)' },
  { key: 'grad', f: (p) => ovKey('grad_share', p), name: (p) => 'Graduate share' + (p.md === 'out' ? '' : ' (incl. medical)') },
  // STEM share (2026-12-09, user request): students in STEM programs (StatCan's STEM grouping) out of all students.
  // Left out while STEM fields only is ticked (it would be 100%).
  { key: 'stem', f: () => 'stem_share', name: () => 'STEM share (StatCan STEM programs)', hideStem: true },
  { key: 'intl', f: () => 'intl_share', name: () => 'International share' },
  // Both growth strips at once (2026-12-02, user request), instead of the Domestic | International switch.
  // Total growth (2026-12-09, user request): all students, change in headcount since 2012-13.
  { key: 'tgrowth', f: () => 'change_base', name: () => 'Total growth since 2012-13', signed: true },
  { key: 'dgrowth', f: () => 'dom_growth', name: () => 'Domestic growth since 2012-13', signed: true },
  { key: 'igrowth', f: () => 'intl_growth', name: () => 'International growth since 2012-13', signed: true },
];
const glanceFmt = (f) => (f === 'headcount' ? fmtN : f === 'ontario_share' || f === 'stem_share' ? fmtP : f === 'change_base' ? fmtD : LISTS[f].fmt);
// The measures shown: all of them, less STEM share while STEM fields only is ticked.
const glanceOn = (p) => GLANCE.filter((m) => !(m.hideStem && stemOn(p)));
// The comparison's rows (York and the group's members) for the selected filters, and each measure's rank.
function glanceData(p) {
  const pool = new Set([FOCUS, ...membersOf(p.group)]);
  const rows = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level && r.year === p.year && pool.has(r.institution));
  const out = rows.map((r) => ({ institution: r.institution, row: r }));
  for (const m of GLANCE) {
    const f = m.f(p);
    const has = out.filter((d) => d.row[f] != null);
    for (const d of out) {
      d[m.key] = d.row[f] ?? null;
      d['rank_' + m.key] = d[m.key] == null ? null : 1 + has.filter((o) => o.row[f] > d[m.key]).length;
      d['n_' + m.key] = has.length;
    }
  }
  return out;
}
dash.draw('ov-strips', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  const data = glanceData(p);
  const york = data.find((d) => d.institution === FOCUS);
  const W = Math.max(320, el.clientWidth);
  const narrow = W < 640;
  const labelW = narrow ? 0 : 230, rankW = narrow ? 0 : 90, rowH = narrow ? 92 : 70;
  const G = glanceOn(p);
  const H = G.length * rowH;
  const { svg, tip } = svgIn(el, W, H);
  svg.attr('role', 'img').attr('aria-label', `York against each university in the comparison on ${G.length} measures: ` + G.map((m) => {
    const y = york?.[m.key];
    return `${m.name(p)}: ${y == null ? 'not available' : glanceFmt(m.f(p))(y) + `, ${york['rank_' + m.key]} of ${york['n_' + m.key]}`}`;
  }).join('; ') + '.');
  const x0 = labelW + 14, x1 = W - rankW - 14;
  const orange = dash.colors[0];
  G.forEach((m, i) => {
    const f = m.f(p), fmt = glanceFmt(f);
    const g = svg.append('g').attr('transform', `translate(0,${i * rowH})`);
    const top = narrow ? 20 : 0, mid = top + (rowH - top) / 2 + 2;
    const pts = data.filter((d) => d[m.key] != null);
    if (i) g.append('line').attr('x1', 0).attr('x2', W).attr('y1', 0.5).attr('y2', 0.5).attr('stroke', 'var(--color-border-line)');
    // Label, and York's rank (red when in the bottom half).
    g.append('text').attr('x', 0).attr('y', narrow ? 14 : mid + 4).attr('font-size', 13).attr('font-weight', 600).attr('fill', 'var(--color-fg)').text(m.name(p));
    if (m.log && !narrow) g.append('text').attr('x', 0).attr('y', mid + 20).attr('font-size', 11).attr('fill', 'var(--color-fg-muted)').text('log scale');
    const rk = york?.['rank_' + m.key], n = york?.['n_' + m.key];
    g.append('text').attr('x', W).attr('y', narrow ? 14 : mid + 4).attr('text-anchor', 'end').attr('font-size', 13).attr('font-weight', 600)
      .attr('fill', rk == null ? 'var(--color-fg-muted)' : rk > n / 2 ? 'var(--color-bad)' : 'var(--color-ok)')
      .text(rk == null ? '—' : `#${rk} of ${n}`);
    if (pts.length < 2) {
      g.append('text').attr('x', (x0 + x1) / 2).attr('y', mid + 4).attr('text-anchor', 'middle').attr('font-size', 12).attr('fill', 'var(--color-fg-muted)')
        .text(stemOn(p) && m.key === 'stem' ? 'Not shown with STEM fields only' : !allStudents(p) ? (stemOn(p) && fieldOf(p) === ALL_F ? 'Not available with STEM fields only' : 'Not available with this filter') : p.year === FIRST && m.signed ? 'Growth starts in 2013-14' : 'Not available for this selection');
      return;
    }
    let [lo, hi] = d3.extent(pts, (d) => d[m.key]);
    if (m.signed) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
    const x = m.log ? d3.scaleLog([Math.max(1, lo), Math.max(2, hi)], [x0, x1]) : d3.scaleLinear([lo, hi === lo ? lo + 1 : hi], [x0, x1]);
    g.append('line').attr('x1', x0).attr('x2', x1).attr('y1', mid).attr('y2', mid).attr('stroke', 'var(--color-border-line)');
    if (m.signed && lo < 0) g.append('line').attr('x1', x(0)).attr('x2', x(0)).attr('y1', mid - 10).attr('y2', mid + 10)
      .attr('stroke', 'var(--color-fg-muted)').attr('stroke-dasharray', '2 2');
    // Ends of the scale, unless York's label sits there.
    const yx0 = york?.[m.key] == null ? null : x(york[m.key]);
    if (yx0 == null || yx0 > x0 + 110) g.append('text').attr('class', 'ux-tick').attr('x', x0).attr('y', mid + 24).text(fmt(x.domain()[0]));
    if (yx0 == null || yx0 < x1 - 110) g.append('text').attr('class', 'ux-tick').attr('x', x1).attr('y', mid + 24).attr('text-anchor', 'end').text(fmt(x.domain()[1]));
    // Median of the comparison (York included).
    const med = d3.median(pts, (d) => d[m.key]);
    g.append('line').attr('x1', x(med)).attr('x2', x(med)).attr('y1', mid - 12).attr('y2', mid + 12).attr('stroke', 'var(--color-fg)').attr('stroke-width', 2);
    g.append('text').attr('class', 'ux-tick').attr('x', x(med)).attr('y', mid - 16).attr('text-anchor', 'middle').text('median ' + fmt(med));
    const dots = g.append('g');
    pts.filter((d) => d.institution !== FOCUS).forEach((d) => {
      dots.append('circle').attr('cx', x(d[m.key])).attr('cy', mid).attr('r', 5).attr('fill', MUTED).attr('fill-opacity', 0.75)
        .attr('stroke', 'var(--color-panel)').attr('stroke-width', 1);
    });
    if (york?.[m.key] != null) {
      const yx = x(york[m.key]);
      dots.append('circle').attr('cx', yx).attr('cy', mid).attr('r', 7).attr('fill', orange).attr('stroke', 'var(--color-panel)').attr('stroke-width', 1.5);
      g.append('text').attr('x', yx).attr('y', mid + 24).attr('text-anchor', yx < x0 + 60 ? 'start' : yx > x1 - 60 ? 'end' : 'middle')
        .attr('font-size', 12).attr('font-weight', 600).attr('fill', orange).text('York ' + fmt(york[m.key]));
    }
    const ring = g.append('circle').attr('r', 8).attr('fill', 'none').attr('stroke', 'var(--color-fg)').attr('stroke-width', 1.5).attr('visibility', 'hidden');
    g.append('rect').attr('x', x0 - 8).attr('y', top).attr('width', x1 - x0 + 16).attr('height', rowH - top).attr('fill', 'transparent')
      .on('pointermove', (e) => {
        const [mx] = d3.pointer(e, g.node());
        const d = d3.least(pts, (q) => Math.abs(x(q[m.key]) - mx));
        ring.attr('cx', x(d[m.key])).attr('cy', mid).attr('visibility', 'visible');
        showTip(el, tip, e, d.institution, [{ name: m.name(p), value: fmt(d[m.key]), color: d.institution === FOCUS ? orange : MUTED },
          { name: 'Rank', value: `${d['rank_' + m.key]} of ${d['n_' + m.key]}` }]);
      })
      .on('pointerleave', () => { ring.attr('visibility', 'hidden'); tip.hidden = true; });
  });
});
// Compact View: "Five measures over time" (2026-12-07, user request). A small line chart per measure, every year:
// York orange, the comparison's median (York included) dashed black, each other university a thin grey line.
// Headcount is on a log scale, as in the dot strips, so the smaller universities don't sit flat on the floor.
// Clicking a chart shows that measure on its own, full width, until Back to all five (2026-12-07, user request).
// It's a passing view, so it's kept here rather than in the params (a reload shows all five).
let trendPick = null;
// In the chart on its own, universities can be picked (click a line or its button) to colour and label them; the
// pick is kept while switching charts, and the small charts colour them too (2026-12-07, user request).
const trendSel = new Set();
// The line charts show their figures, or each one's % change since 2012-13 (hcmode, 2026-12-07, user request: first
// for headcount, then all five). The growth charts are a change since 2012-13 already, so they're the same either way.
const hcMode = (p) => (p.hcmode === 'pct' ? 'pct' : 'heads');
function hcRadios(p) {
  const box = document.createElement('div');
  box.className = 'ux-trend-hc';
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', 'Line charts show');
  const l = document.createElement('span');
  l.className = 'ux-trend-l';
  l.textContent = 'Line charts:';
  box.append(l, ...[['heads', 'Heads'], ['pct', '% change']].map(([v, n]) => {
    const lab = document.createElement('label');
    lab.className = 'ux-gtoggle';
    const r = document.createElement('input');
    r.type = 'radio';
    r.name = 'hcmode';
    r.value = v;
    r.checked = hcMode(p) === v;
    r.addEventListener('change', () => dash.setParams({ hcmode: v }));
    lab.append(r, ' ' + n);
    return lab;
  }));
  return box;
}
dash.draw('ov-trends', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  const G = glanceOn(p);
  el.closest('.ux-card')?.querySelectorAll('.ux-nmeasures').forEach((n) => { n.textContent = ['Six', 'Seven', 'Eight', 'Nine'][G.length - 6] ?? String(G.length); });
  const picked = G.find((m) => m.key === trendPick);
  const shown = picked ? [picked] : G;
  const pool = new Set([FOCUS, ...membersOf(p.group)]);
  const raw = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level && pool.has(r.institution));
  const rows = raw.map((r) => ({ ...r }));
  // Each university's change since its own 2012-13 figure, as field pct_<f>.
  const addPct = (f) => {
    const base = new Map(rows.filter((r) => r.year === FIRST && r[f] > 0).map((r) => [r.institution, r[f]]));
    rows.forEach((r) => { r['pct_' + f] = base.has(r.institution) && r[f] != null ? r[f] / base.get(r.institution) - 1 : null; });
  };
  const years = [...new Set(rows.map((r) => r.year))].sort(d3.ascending);
  const W = Math.max(320, el.clientWidth);
  const cols = picked ? 1 : Math.max(1, Math.min(G.length, Math.floor(W / 300)));
  const pw = W / cols, ph = picked ? 400 : 210, gap = 22;
  const H = Math.ceil(shown.length / cols) * ph;
  const { svg, tip } = svgIn(el, W, H);
  svg.attr('role', 'img').attr('aria-label', `York and the comparison on ${picked ? picked.name(p) : G.length + ' measures'}, ${shortYear(years[0] ?? FIRST)} to ${shortYear(years.at(-1) ?? FIRST)}`
    + (picked ? '.' : ': ' + G.map((m) => m.name(p)).join(', ') + '. Click a chart to see it on its own.'));
  if (picked) {
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'ux-btn ux-trend-back';
    back.textContent = '← Back to all seven';
    back.addEventListener('click', () => { trendPick = null; dash.draw('ov-trends'); });
    const bar = document.createElement('div');
    bar.className = 'ux-trend-bar';
    const lab = document.createElement('span');
    lab.className = 'ux-trend-l';
    lab.textContent = 'Pick universities (or click a line):';
    const colorsB = ovColors(el, [...pool]);
    const chips = [...pool].filter((n) => n !== FOCUS).sort(d3.ascending).map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ux-btn ux-trend-chip';
      b.setAttribute('aria-pressed', String(trendSel.has(n)));
      if (trendSel.has(n)) b.style.setProperty('--chip', colorsB.get(n));
      b.textContent = n;
      b.addEventListener('click', () => { trendSel.has(n) ? trendSel.delete(n) : trendSel.add(n); dash.draw('ov-trends'); });
      return b;
    });
    const sel = [...trendSel].filter((n) => pool.has(n));
    if (sel.length) {
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'ux-btn ux-trend-clear';
      clr.textContent = 'Clear';
      clr.addEventListener('click', () => { trendSel.clear(); dash.draw('ov-trends'); });
      chips.push(clr);
    }
    bar.append(back, lab, ...chips);
    el.prepend(bar);
    bar.after(hcRadios(p));
  } else el.prepend(hcRadios(p));
  const colors = ovColors(el, [...pool]);
  const orange = dash.colors[0];
  const innerL = 52, innerT = 34, innerB = 30;
  shown.forEach((m0, k) => {
    const asPct = hcMode(p) === 'pct' && !m0.signed; // growth (signed) is a change since 2012-13 already
    if (asPct) addPct(m0.f(p));
    const m = asPct ? { ...m0, log: false, signed: true, name: () => `${m0.name(p)}, % change${picked ? ' since 2012-13' : ''}` } : m0;
    const f = asPct ? 'pct_' + m0.f(p) : m.f(p), fmt = asPct ? fmtD : glanceFmt(f);
    const g = svg.append('g').attr('transform', `translate(${(k % cols) * pw},${Math.floor(k / cols) * ph})`);
    const x1 = pw - gap - (picked ? 120 : 0); // room for the line labels on the right
    // Hover anywhere on a small chart for a hand cursor; clicking it opens it on its own.
    if (!picked) {
      g.style('cursor', 'pointer').on('click', () => { trendPick = m.key; tip.hidden = true; dash.draw('ov-trends'); });
      g.append('rect').attr('width', pw - 4).attr('height', ph - 4).attr('fill', 'transparent');
    }
    // Each year's figures, its median and York's rank.
    const byYear = years.map((y) => {
      const pts = rows.filter((r) => r.year === y && r[f] != null && !(m.log && r[f] <= 0));
      const york = pts.find((r) => r.institution === FOCUS)?.[f] ?? null;
      return { year: y, pts, york, med: pts.length ? d3.median(pts, (r) => r[f]) : null,
        rank: york == null ? null : 1 + pts.filter((r) => r[f] > york).length, n: pts.length };
    }).filter((d) => d.pts.length);
    g.append('text').attr('x', innerL).attr('y', 14).attr('font-size', 13).attr('font-weight', 600).attr('fill', 'var(--color-fg)')
      .text(fit(svg, m.name(p), x1 - innerL - 70, 'ux-tick'));
    if (m.log) g.append('text').attr('x', innerL).attr('y', 28).attr('font-size', 11).attr('fill', 'var(--color-fg-muted)').text('log scale');
    if (byYear.length < 2) {
      g.append('text').attr('x', (innerL + x1) / 2).attr('y', ph / 2).attr('text-anchor', 'middle').attr('font-size', 12).attr('fill', 'var(--color-fg-muted)')
        .text(stemOn(p) && m.key === 'stem' ? 'Not shown with STEM fields only' : !allStudents(p) ? (stemOn(p) && fieldOf(p) === ALL_F ? 'Not available with STEM fields only' : 'Not available with this filter') : 'Not available for this selection');
      return;
    }
    const last = byYear.at(-1);
    if (last.york != null) {
      g.append('text').attr('x', picked ? pw - gap : x1).attr('y', 14).attr('text-anchor', 'end').attr('font-size', 12).attr('font-weight', 600).attr('fill', orange)
        .text('York ' + fmt(last.york));
    }
    const ys = byYear.map((d) => d.year);
    const x = d3.scalePoint(ys, picked ? [innerL + 30, x1 - 30] : [innerL, x1]); // room for centred full-year labels
    const vals = byYear.flatMap((d) => d.pts.map((r) => r[f]));
    let [lo, hi] = d3.extent(vals);
    if (m.signed) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
    const y = m.log ? d3.scaleLog([Math.max(1, lo), Math.max(2, hi)], [ph - innerB, innerT]).nice()
      : d3.scaleLinear([lo, hi === lo ? lo + 1 : hi], [ph - innerB, innerT]).nice(4);
    const tf = m.log ? (v) => compact.format(v) : (v) => fmt(v);
    const ax = g.append('g').attr('class', 'ux-tick');
    const ticks = m.log ? y.ticks(4).filter((t) => [1, 2, 5].includes(+String(t)[0]) && String(t).replace(/^\d/, '').match(/^0*$/)) : y.ticks(4);
    ticks.forEach((t) => {
      ax.append('line').attr('x1', innerL).attr('x2', x1).attr('y1', y(t)).attr('y2', y(t))
        .attr('stroke', 'var(--color-border-line)').attr('stroke-width', m.signed && t === 0 ? 1.5 : 1);
      ax.append('text').attr('x', innerL - 6).attr('y', y(t)).attr('dy', '0.35em').attr('text-anchor', 'end').text(tf(t));
    });
    const step = picked ? 1 : Math.ceil(ys.length / Math.max(2, Math.floor((x1 - innerL) / 46)));
    ys.forEach((yr, i) => {
      if (i !== ys.length - 1 && (i % step || ys.length - 1 - i < step)) return; // the last year always, so skip one too close to it
      ax.append('text').attr('x', x(yr)).attr('y', ph - innerB + 16).attr('text-anchor', picked ? 'middle' : i === 0 ? 'start' : i === ys.length - 1 ? 'end' : 'middle').text(picked ? shortYear(yr) : "'" + yr.slice(2, 4));
    });
    // The selected year.
    if (ys.includes(p.year)) {
      g.append('line').attr('x1', x(p.year)).attr('x2', x(p.year)).attr('y1', innerT - 4).attr('y2', ph - innerB)
        .attr('stroke', 'var(--color-fg-muted)').attr('stroke-dasharray', '1 3');
    }
    const line = (get) => d3.line().defined((d) => get(d) != null).x((d) => x(d.year)).y((d) => y(get(d)));
    const others = [...pool].filter((n) => n !== FOCUS).sort(d3.ascending);
    const valOf = (n, d) => d.pts.find((r) => r.institution === n)?.[f] ?? null;
    const sel = others.filter((n) => trendSel.has(n));
    // The hover area sits under the lines, so in the chart on its own a line can be hovered and clicked.
    const area = g.append('rect').attr('x', innerL - 6).attr('y', innerT - 6).attr('width', x1 - innerL + 12).attr('height', ph - innerB - innerT + 6).attr('fill', 'transparent');
    const lines = g.append('g').style('pointer-events', 'none');
    const paths = new Map();
    others.filter((n) => !trendSel.has(n)).forEach((n) => {
      paths.set(n, lines.append('path').attr('d', line((d) => valOf(n, d))(byYear)).attr('fill', 'none').attr('stroke', MUTED).attr('stroke-opacity', 0.55).attr('stroke-width', 1.2));
    });
    lines.append('path').attr('d', line((d) => d.med)(byYear)).attr('fill', 'none').attr('stroke', 'var(--color-fg)').attr('stroke-width', 1.8).attr('stroke-dasharray', '5 3');
    sel.forEach((n) => {
      paths.set(n, lines.append('path').attr('d', line((d) => valOf(n, d))(byYear)).attr('fill', 'none').attr('stroke', colors.get(n)).attr('stroke-width', picked ? 2.4 : 1.8));
    });
    lines.append('path').attr('d', line((d) => d.york)(byYear)).attr('fill', 'none').attr('stroke', orange).attr('stroke-width', 2.8);
    // Names at the right end of York's, the median's and the picked lines, pushed apart so they don't overlap.
    if (picked) {
      const lastOf = (get) => [...byYear].reverse().find((d) => get(d) != null);
      const labs = [[FOCUS, (d) => d.york, orange, 600], ['Median', (d) => d.med, 'var(--color-fg)', 500],
        ...sel.map((n) => [n, (d) => valOf(n, d), colors.get(n), 600])]
        .map(([name, get, color, w]) => { const d = lastOf(get); return d && { name, color, w, x: x(d.year), y0: y(get(d)) }; }).filter(Boolean)
        .sort((a, b) => a.y0 - b.y0);
      labs.forEach((l, i) => { l.y = Math.max(l.y0, i ? labs[i - 1].y + 14 : -Infinity); });
      const over = labs.length ? labs.at(-1).y - (ph - innerB) : 0;
      if (over > 0) labs.forEach((l) => { l.y -= over; });
      labs.forEach((l) => {
        g.append('text').attr('x', x1 + 8).attr('y', l.y).attr('dy', '0.35em').attr('font-size', 12).attr('font-weight', l.w).attr('fill', l.color)
          .text(fit(svg, l.name, pw - gap - x1 - 10));
      });
    }
    const guide = g.append('line').attr('y1', innerT - 4).attr('y2', ph - innerB).attr('stroke', 'var(--color-fg)').attr('stroke-opacity', 0.35).attr('visibility', 'hidden').style('pointer-events', 'none');
    const dot = g.append('circle').attr('r', 4.5).attr('fill', orange).attr('stroke', 'var(--color-panel)').attr('stroke-width', 1.5).attr('visibility', 'hidden').style('pointer-events', 'none');
    const hdot = g.append('circle').attr('r', 4.5).attr('stroke', 'var(--color-panel)').attr('stroke-width', 1.5).attr('visibility', 'hidden').style('pointer-events', 'none');
    let hov = null;
    const unhover = () => {
      if (hov && !trendSel.has(hov)) paths.get(hov)?.attr('stroke', MUTED).attr('stroke-opacity', 0.55).attr('stroke-width', 1.2);
      hov = null;
      hdot.attr('visibility', 'hidden');
    };
    const move = (e, inst) => {
      const [mx] = d3.pointer(e, g.node());
      const d = d3.least(byYear, (q) => Math.abs(x(q.year) - mx));
      if (!d) return;
      if (inst !== hov) {
        unhover();
        hov = inst;
        if (inst && !trendSel.has(inst)) paths.get(inst)?.attr('stroke', 'var(--color-fg)').attr('stroke-opacity', 0.85).attr('stroke-width', 2).raise();
      }
      guide.attr('x1', x(d.year)).attr('x2', x(d.year)).attr('visibility', 'visible');
      if (d.york != null) dot.attr('cx', x(d.year)).attr('cy', y(d.york)).attr('visibility', 'visible');
      else dot.attr('visibility', 'hidden');
      const iv = inst ? valOf(inst, d) : null;
      if (iv != null) hdot.attr('cx', x(d.year)).attr('cy', y(iv)).attr('fill', trendSel.has(inst) ? colors.get(inst) : 'var(--color-fg)').attr('visibility', 'visible');
      else hdot.attr('visibility', 'hidden');
      const rankOf = (v) => 1 + d.pts.filter((r) => r[f] > v).length;
      const top = d3.greatest(d.pts, (r) => r[f]);
      showTip(el, tip, e, `${m.name(p)} · ${shortYear(d.year)}`, [
        ...(inst ? [{ name: inst + (iv == null ? '' : ` (#${rankOf(iv)} of ${d.n})`), value: iv == null ? '—' : fmt(iv), color: trendSel.has(inst) ? colors.get(inst) : 'var(--color-fg)' },
          { name: trendSel.has(inst) ? 'Click to unpick' : 'Click to pick', value: '' }] : []),
        { name: 'York', value: d.york == null ? '—' : fmt(d.york), color: orange },
        { name: 'Median', value: fmt(d.med), color: 'var(--color-fg)' },
        ...(d.rank == null ? [] : [{ name: 'York’s rank', value: `${d.rank} of ${d.n}` }]),
        ...(picked ? sel.filter((n) => n !== inst).map((n) => ({ name: n, value: valOf(n, d) == null ? '—' : fmt(valOf(n, d)), color: colors.get(n) }))
          : top ? [{ name: 'Highest', value: `${top.institution} ${fmt(top[f])}`, color: MUTED }] : []),
      ]);
    };
    const leave = () => { unhover(); guide.attr('visibility', 'hidden'); dot.attr('visibility', 'hidden'); tip.hidden = true; };
    area.on('pointermove', (e) => move(e, null)).on('pointerleave', leave);
    // Wide invisible strokes over each university's line catch hovers and clicks.
    if (picked) {
      const hits = g.insert('g', () => guide.node());
      others.forEach((n) => {
        hits.append('path').attr('d', line((d) => valOf(n, d))(byYear)).attr('fill', 'none').attr('stroke', 'transparent').attr('stroke-width', 10)
          .style('pointer-events', 'stroke').style('cursor', 'pointer')
          .on('pointermove', (e) => move(e, n)).on('pointerleave', leave)
          .on('click', () => { trendSel.has(n) ? trendSel.delete(n) : trendSel.add(n); tip.hidden = true; dash.draw('ov-trends'); });
      });
    }
  });
});
dash.draw('glance-rows', (tb) => {
  const table = tb.closest('table');
  if (!gateRows(tb, ['totals', 'group_totals', 'peer_groups'], 5)) return;
  const p = P();
  table.querySelectorAll('th[data-glance]').forEach((th) => {
    th.querySelector('.ux-sort').textContent = th.dataset.label;
  });
  // Column sets (2026-12-07, user request): the selected year's figures, then growth since 2012-13.
  const yr = table.querySelector('.ux-colgroup-yr');
  if (yr) yr.textContent = `(${shortYear(p.year)})`;
  const list = glanceData(p);
  // Gap (2026-12-09, user request): each university's headcount less York's in the selected year (York: none).
  // Table only, and hidden for By group, where the rows are whole groups.
  const gapOn = p.group !== BYG;
  table.querySelectorAll('th[data-glance="gap"]').forEach((th) => { th.hidden = !gapOn; });
  const stemCol = !stemOn(p); // STEM share: not shown while STEM fields only is ticked
  table.querySelectorAll('th[data-glance="stem"]').forEach((th) => { th.hidden = !stemCol; });
  const yr1 = table.querySelector('.ux-colgroups .ux-colgroup:not(.ux-colgroup-start)');
  if (yr1) yr1.colSpan = 4 + (gapOn ? 1 : 0) + (stemCol ? 1 : 0);
  const yorkN = list.find((d) => d.institution === FOCUS)?.headcount ?? null;
  list.forEach((d) => { d.gap = d.institution === FOCUS || yorkN == null || d.headcount == null ? null : d.headcount - yorkN; });
  sortRows(list, table);
  const cell = (d, m) => {
    const v = d[m.key];
    const c = td('', 'ux-num' + (m.signed ? ' ' + tone(v) : '') + (m.key === 'tgrowth' ? ' ux-colgroup-start' : ''));
    if (v == null) { c.textContent = '—'; return c; }
    c.append(cite('span', glanceFmt(m.f(p))(v), d.source ?? 'totals', m.f(p), 'key=' + enc(d.row.key)));
    if (d['rank_' + m.key] != null) {
      const r = document.createElement('span');
      r.className = 'ux-rk';
      r.textContent = '#' + d['rank_' + m.key];
      c.append(r);
    }
    return c;
  };
  const rowEl = (d, cls) => {
    const tr = document.createElement('tr');
    if (cls) tr.className = cls;
    if (cls === 'is-picked') tr.style.setProperty('--york', dash.colors[0]);
    const gapTd = () => {
      const c = td(d.gap == null ? '—' : fmtHeadsChange(d.gap), 'ux-num'); // no green/red: bigger than York isn't good or bad here
      if (d.gap != null) c.title = `${d.institution} ${fmtN(d.headcount)} − York ${fmtN(d.headcount - d.gap)}`;
      return c;
    };
    const cells = glanceOn(p).map((m) => cell(d, m));
    tr.append(td(d.institution), cells[0], ...(gapOn ? [gapTd()] : []), ...cells.slice(1));
    return tr;
  };
  const trs = list.map((d) => rowEl(d, d.institution === FOCUS ? 'is-picked' : OV_BOLD.has(d.institution) ? 'is-bold' : ''));
  const comb = byKeyRow(dash.data('group_totals').data).get(groupKey(p));
  if (comb && peersRow()) {
    const d = { institution: 'Peers (combined)', row: comb, source: 'group_totals' };
    for (const m of GLANCE) d[m.key] = comb[m.f(p)] ?? null;
    trs.push(rowEl(d, 'is-comb'));
  }
  tb.replaceChildren(...trs);
});
// The chart's heading: the number and the years it covers.
dash.draw('ov-3d-title', (el) => {
  let p = P();
  const f = ovKey(el.dataset.field);
  const col = ov3Col(p, f);
  p = ovP(f, p);
  const span = p.year === FIRST ? shortYear(FIRST) : `${shortYear(FIRST)} to ${shortYear(p.year)}`;
  if (el.dataset.field === 'dom_growth' && stuBoth(p)) {
    const what = col === 'value' ? 'growth' : ovColName(f, col).toLowerCase();
    el.textContent = `Domestic and international ${what} by university and year, ${col === 'from' ? shortYear(FIRST) : span}`;
    return;
  }
  el.textContent = `${ovColName(f, col)} by university and year, ${col === 'from' ? shortYear(FIRST) : span}`;
});

// Forecast page: each university's headcount 5 years past the last year of data, from its own 2012-13 on history.
// Domestic and international students are forecast separately and added up, because international numbers turned
// with the 2024 study-permit cap; fhold keeps international at its last level instead (a scenario, not a forecast).
// Models (fmodel): damped trend (Holt's linear method with a damped trend, fitted by least squares; the default),
// linear trend (straight line through all the years) or drift (the average yearly change carried forward).
// Every model is backtested: fitted on the years up to 3 before the last, then checked against the 3 it didn't see.
const FC_H = 5;
const FC_BACK = 3;
const FC_Z = 1.2816; // 80% range
// Only the damped trend is offered (2026-12-07, user request: model selection removed); linear and drift stay in the code.
const FC_MODELS = { damped: 'Damped trend' };
const FC_MEASURES = { total: 'All students', dom: 'Domestic students', intl: 'International students' };
const fcModel = () => 'damped';
const fcMeasure = (p, hasIntl) => (hasIntl && FC_MEASURES[p.fmeasure] ? p.fmeasure : 'total');
const fcState = { inst: FOCUS };
const fcCache = new Map();

// Each model takes the history y (oldest first) and returns { mean: [h values], sd: [h values] } for h = 1..H.
function fcDamped(y, H) {
  const n = y.length;
  if (n < 4) return fcDrift(y, H);
  let best = null;
  for (let a = 0.1; a <= 1.0001; a += 0.05) {
    for (const bs of [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5]) {
      for (const phi of [0.8, 0.85, 0.9, 0.95, 0.98]) {
        let l = y[0], b = y[1] - y[0], sse = 0;
        for (let t = 1; t < n; t++) {
          const f = l + phi * b;
          const e = y[t] - f;
          sse += e * e;
          const l1 = f + a * e;
          b = phi * b + a * bs * e;
          l = l1;
        }
        if (!best || sse < best.sse) best = { a, bs, phi, l, b, sse };
      }
    }
  }
  const { a, bs, phi, l, b, sse } = best;
  const s2 = sse / Math.max(1, n - 1 - 3);
  const mean = [], sd = [];
  let damp = 0, acc = 1;
  for (let h = 1; h <= H; h++) {
    damp += phi ** h;
    mean.push(l + damp * b);
    sd.push(Math.sqrt(s2 * acc));
    const c = a * (1 + (bs * phi * (1 - phi ** h)) / (1 - phi));
    acc += c * c;
  }
  return { mean, sd };
}
function fcLinear(y, H) {
  const n = y.length;
  const xs = y.map((_, i) => i);
  const mx = d3.mean(xs), my = d3.mean(y);
  const sxx = d3.sum(xs, (x) => (x - mx) ** 2);
  const slope = d3.sum(xs, (x, i) => (x - mx) * (y[i] - my)) / sxx;
  const icpt = my - slope * mx;
  const s2 = d3.sum(y, (v, i) => (v - icpt - slope * i) ** 2) / Math.max(1, n - 2);
  const mean = [], sd = [];
  for (let h = 1; h <= H; h++) {
    const x = n - 1 + h;
    mean.push(icpt + slope * x);
    sd.push(Math.sqrt(s2 * (1 + 1 / n + (x - mx) ** 2 / sxx)));
  }
  return { mean, sd };
}
function fcDrift(y, H) {
  const n = y.length;
  const d = (y[n - 1] - y[0]) / (n - 1);
  const s2 = n > 2 ? d3.sum(d3.range(1, n), (t) => (y[t] - y[t - 1] - d) ** 2) / (n - 2) : 0;
  const mean = [], sd = [];
  for (let h = 1; h <= H; h++) {
    mean.push(y[n - 1] + h * d);
    sd.push(Math.sqrt(s2 * h * (1 + h / (n - 1))));
  }
  return { mean, sd };
}
const FC_FN = { damped: fcDamped, linear: fcLinear, drift: fcDrift };

// Forecast one university's (or the group's) history: { dom, intl, total } rows by year.
// measure picks the series; total = domestic + international (independent errors) when international is known.
function fcRun(hist, model, measure, hold, H) {
  const fn = FC_FN[model];
  const flat = (v) => ({ mean: Array(H).fill(v), sd: Array(H).fill(0) });
  const part = (key) => {
    const y = hist.map((r) => r[key]);
    if (key === 'intl' && hold) return flat(y.at(-1));
    return fn(y, H);
  };
  const hasIntl = hist.every((r) => r.intl != null);
  if (!hasIntl) return fn(hist.map((r) => r.total), H);
  if (measure === 'dom') return part('dom');
  if (measure === 'intl') return part('intl');
  const d = part('dom'), i = part('intl');
  return { mean: d.mean.map((v, k) => v + i.mean[k]), sd: d.sd.map((v, k) => Math.hypot(v, i.sd[k])) };
}
const fcClamp = (f) => ({ mean: f.mean.map((v) => Math.max(0, v)), sd: f.sd });

// Histories for York, each group member and the group combined, for the level and field (Year filter not used).
function fcData(p) {
  const key = [p.group, p.excl, p.level, fieldOf(p), p.stem, fcModel(p), p.fmeasure, p.fhold].join('|');
  if (fcCache.has(key)) return fcCache.get(key);
  const totals = dash.data('totals').data.filter((r) => r.field === fieldOf(p) && r.level === p.level);
  const years = [...new Set(totals.map((r) => r.year))].sort(d3.ascending);
  const pool = [FOCUS, ...membersOf(p.group).filter((n) => n !== FOCUS)];
  const row = (r) => (r ? { total: r.headcount, intl: r.international, dom: r.international == null ? null : r.headcount - r.international } : null);
  const series = new Map();
  for (const inst of pool) {
    const by = new Map(totals.filter((r) => r.institution === inst).map((r) => [r.year, r]));
    const hist = years.map((y) => row(by.get(y)));
    if (hist.every(Boolean) && hist.at(-1).total > 0) series.set(inst, hist);
  }
  const members = [...series.keys()].filter((n) => n !== FOCUS);
  if (members.length) {
    series.set('Peers', years.map((_, j) => {
      const rs = (p.group === BYG ? members.filter((n) => n === BYG_ALL) : members).map((n) => series.get(n)[j]);
      const intl = rs.some((r) => r.intl == null) ? null : d3.sum(rs, (r) => r.intl);
      const total = d3.sum(rs, (r) => r.total);
      return { total, intl, dom: intl == null ? null : total - intl };
    }));
  }
  const hasIntl = [...series.values()].every((h) => h.every((r) => r.intl != null));
  const measure = fcMeasure(p, hasIntl);
  const hold = false; // Hold option hidden and off (2026-12-07, user request); was p.fhold === 'yes'.
  const last = years.at(-1);
  const y0 = Number(last.slice(0, 4));
  const fYears = d3.range(1, FC_H + 1).map((h) => `${y0 + h}-${y0 + h + 1}`);
  const out = [];
  for (const [inst, hist] of series) {
    const actual = hist.map((r) => (measure === 'total' ? r.total : r[measure]));
    const f = fcClamp(fcRun(hist, fcModel(p), measure, hold, FC_H));
    // Backtest every model on the last FC_BACK years: mean absolute % error.
    const back = {};
    for (const m of Object.keys(FC_MODELS)) {
      const fb = fcRun(hist.slice(0, -FC_BACK), m, measure, false, FC_BACK);
      const errs = fb.mean.map((v, k) => Math.abs(v - actual[actual.length - FC_BACK + k]) / Math.max(1, actual[actual.length - FC_BACK + k]));
      back[m] = { err: d3.mean(errs), pred: fb.mean };
    }
    out.push({ inst, actual, f, back, lastV: actual.at(-1), endV: f.mean.at(-1) });
  }
  const res = { years, fYears, measure, hasIntl, hold, out, model: fcModel(p) };
  fcCache.set(key, res);
  return res;
}
dash.onData(() => fcCache.clear());

// The chart: every university's history (solid) and forecast (dashed); the picked one (York at first) gets its
// 80% range and, when asked, the backtest line.
dash.draw('fc-chart', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const p = P();
  const d = fcData(p);
  fcSync(p, d);
  if (!d.out.length) { el.textContent = 'No figures for this selection.'; return; }
  if (!d.out.some((o) => o.inst === fcState.inst)) fcState.inst = d.out[0].inst;
  const allYears = [...d.years, ...d.fYears];
  const W = Math.max(320, el.clientWidth), H = Math.min(520, Math.max(320, W * 0.48));
  const { svg, tip } = svgIn(el, W, H);
  const colors = ovColors(el, d.out.map((o) => o.inst));
  const showPeers = fcState.inst === 'Peers';
  const lines = d.out.filter((o) => o.inst !== 'Peers' || showPeers);
  const hiV = d3.max(lines, (o) => Math.max(d3.max(o.actual), d3.max(o.f.mean.map((m, k) => (o.inst === fcState.inst ? m + FC_Z * o.f.sd[k] : m)))));
  const labelW = measure(svg, lines.map((o) => o.inst)) + 12;
  const m = { l: 52, r: labelW + 8, t: 14, b: 30 };
  const x = d3.scalePoint(allYears, [m.l, W - m.r]);
  const y = d3.scaleLinear([0, hiV * 1.05], [H - m.b, m.t]).nice();
  const ax = svg.append('g').attr('class', 'ux-tick');
  y.ticks(5).forEach((t) => {
    ax.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).attr('stroke', 'var(--color-border-line)');
    ax.append('text').attr('x', m.l - 6).attr('y', y(t)).attr('dy', '0.35em').attr('text-anchor', 'end').text(compact.format(t));
  });
  allYears.forEach((yr, j) => {
    if (x.step() < 48 && j % 2 !== (allYears.length - 1) % 2) return;
    ax.append('text').attr('x', x(yr)).attr('y', H - 8).attr('text-anchor', 'middle')
      .attr('class', d.fYears.includes(yr) ? 'is-on' : null).text(shortYear(yr));
  });
  // The forecast years shaded, with a label.
  const fx0 = (x(d.years.at(-1)) + x(d.fYears[0])) / 2;
  svg.append('rect').attr('x', fx0).attr('y', m.t).attr('width', W - m.r - fx0 + 4).attr('height', H - m.b - m.t)
    .attr('fill', 'var(--color-fg)').attr('opacity', 0.035);
  svg.append('text').attr('class', 'ux-tick').attr('x', fx0 + 6).attr('y', m.t + 12).text('Forecast');
  const sel = d.out.find((o) => o.inst === fcState.inst);
  const fPts = (o) => [[d.years.at(-1), o.lastV], ...d.fYears.map((yr, k) => [yr, o.f.mean[k]])];
  // The picked university's 80% range.
  const band = d3.area().x((q) => x(q[0])).y0((q) => y(q[1])).y1((q) => y(q[2]));
  svg.append('path').attr('fill', colors.get(sel.inst)).attr('opacity', 0.16)
    .attr('d', band([[d.years.at(-1), sel.lastV, sel.lastV], ...d.fYears.map((yr, k) => [yr, Math.max(0, sel.f.mean[k] - FC_Z * sel.f.sd[k]), sel.f.mean[k] + FC_Z * sel.f.sd[k]])]));
  const line = d3.line().x((q) => x(q[0])).y((q) => y(q[1]));
  const order = [...lines].sort((a, b) => (a.inst === sel.inst) - (b.inst === sel.inst) || (a.inst === FOCUS) - (b.inst === FOCUS));
  const g = svg.append('g').selectAll('g').data(order).join('g').style('cursor', 'pointer');
  const on = (o) => o.inst === sel.inst || o.inst === FOCUS;
  g.append('path').attr('fill', 'none').attr('stroke', (o) => colors.get(o.inst)).attr('stroke-width', (o) => (o.inst === sel.inst ? 3 : on(o) ? 2.4 : 1.4))
    .attr('opacity', (o) => (on(o) ? 1 : 0.6)).attr('d', (o) => line(d.years.map((yr, j) => [yr, o.actual[j]])));
  g.append('path').attr('fill', 'none').attr('stroke', (o) => colors.get(o.inst)).attr('stroke-dasharray', '5 4')
    .attr('stroke-width', (o) => (o.inst === sel.inst ? 3 : on(o) ? 2.4 : 1.4)).attr('opacity', (o) => (on(o) ? 1 : 0.6)).attr('d', (o) => line(fPts(o)));
  g.append('path').attr('fill', 'none').attr('stroke', 'transparent').attr('stroke-width', 12)
    .attr('d', (o) => line([...d.years.map((yr, j) => [yr, o.actual[j]]), ...fPts(o).slice(1)]));
  // Names at the right end, nudged apart so they don't overlap.
  const labs = order.map((o) => ({ o, y: y(o.endV) })).sort((a, b) => a.y - b.y);
  for (let k = 1; k < labs.length; k++) labs[k].y = Math.max(labs[k].y, labs[k - 1].y + 13);
  const over = labs.length ? labs.at(-1).y - (H - m.b) : 0;
  if (over > 0) labs.forEach((l) => { l.y -= over; });
  svg.append('g').selectAll('text').data(labs).join('text').attr('x', W - m.r + 6).attr('y', (l) => l.y).attr('dy', '0.35em')
    .attr('font-size', 12).attr('fill', (l) => colors.get(l.o.inst)).attr('font-weight', (l) => (on(l.o) ? 600 : 400))
    .attr('opacity', (l) => (on(l.o) ? 1 : 0.7)).style('cursor', 'pointer').text((l) => l.o.inst)
    .on('click', (e, l) => fcPick(l.o.inst));
  g.on('click', (e, o) => fcPick(o.inst));
  // Hover: figures at the nearest year.
  g.on('pointermove', (e, o) => {
    const [mx] = d3.pointer(e, svg.node());
    const j = d3.leastIndex(allYears, (yr) => Math.abs(x(yr) - mx));
    const yr = allYears[j];
    const k = j - d.years.length;
    const lines = k < 0 ? [{ name: 'Actual', value: fmtN(o.actual[j]), color: colors.get(o.inst) }]
      : [{ name: 'Forecast', value: fmtN(Math.round(o.f.mean[k])), color: colors.get(o.inst) },
        { name: '80% range', value: `${fmtN(Math.max(0, Math.round(o.f.mean[k] - FC_Z * o.f.sd[k])))} – ${fmtN(Math.round(o.f.mean[k] + FC_Z * o.f.sd[k]))}` },
        { name: `vs ${shortYear(d.years.at(-1))}`, value: fmtD(o.f.mean[k] / o.lastV - 1) }];
    showTip(el, tip, e, `${o.inst} · ${shortYear(yr)}`, lines);
  }).on('pointerleave', () => { tip.hidden = true; });
  svg.attr('role', 'img').attr('aria-label', `${FC_MEASURES[d.measure]}: history from ${shortYear(d.years[0])} and ${FC_MODELS[d.model].toLowerCase()} forecast to ${shortYear(d.fYears.at(-1))} for ${lines.map((o) => o.inst).join(', ')}.`);
});
function fcPick(inst) {
  fcState.inst = inst;
  dash.draw('fc-chart');
  dash.draw('fc-table');
  dash.draw('fc-title');
}
// Radio and checkbox states, and the measure choice greyed out where international isn't known.
function fcSync(p, d) {
  document.querySelectorAll('.ux .ux-fmeasure input').forEach((r) => {
    r.checked = r.value === d.measure;
    r.disabled = !d.hasIntl && r.value !== 'total';
    r.closest('label').title = r.disabled ? 'Domestic and international numbers are only known for all students; clear the filters' + (stemOn(P()) ? ' and untick STEM fields only' : '') + ' to use them.' : '';
  });
  document.querySelectorAll('.ux .ux-fhold').forEach((c) => {
    c.checked = d.hold;
    c.disabled = !d.hasIntl || d.measure === 'dom';
    c.closest('label').title = c.disabled ? (d.hasIntl ? 'Domestic students don’t include international ones.' : 'Only for all students.') : '';
  });
}
dash.draw('fc-title', (el) => {
  if (!gate(el, ['totals', 'peer_groups'], true)) return;
  const d = fcData(P());
  el.textContent = `${d.measure === 'total' && stemOn(P()) ? 'STEM students' : FC_MEASURES[d.measure]}: forecast to ${shortYear(d.fYears.at(-1))}${d.hold && d.measure !== 'dom' ? ', international held at its ' + shortYear(d.years.at(-1)) + ' level' : ''}`;
});
// The table: last actual, forecast in the last year, change and 80% range, and the backtest error of the chosen model.
dash.draw('fc-table', (el) => {
  if (!gate(el, ['totals', 'group_totals', 'peer_groups'], true)) return;
  const d = fcData(P());
  const lastY = shortYear(d.years.at(-1)), endY = shortYear(d.fYears.at(-1));
  const rows = d.out.filter((o) => o.inst !== 'Peers').sort((a, b) => b.endV - a.endV);
  const peers = d.out.find((o) => o.inst === 'Peers');
  const t = document.createElement('table');
  t.className = 'ux-table ux-fc-table';
  t.innerHTML = `<thead><tr><th>#</th><th>University</th><th class="ux-num">${lastY}<br>actual</th><th class="ux-num">${endY}<br>forecast</th>`
    + `<th class="ux-num">Change</th><th class="ux-num">80% range ${endY}</th><th class="ux-num" title="How far off this model was when fitted without the last ${FC_BACK} years and asked to forecast them (mean absolute % error).">Backtest<br>error</th></tr></thead>`;
  const tb = document.createElement('tbody');
  const tr = (o, rank) => {
    const r = document.createElement('tr');
    if (o.inst === FOCUS) r.className = 'is-york';
    if (o.inst === 'Peers') r.className = 'is-comb';
    if (o.inst === fcState.inst) r.classList.add('is-picked');
    if (OV_BOLD.has(o.inst)) r.classList.add('is-bold');
    const chg = o.endV / o.lastV - 1;
    const sd = o.f.sd.at(-1);
    r.append(td(rank ?? ''), td(o.inst), td(fmtN(o.lastV), 'ux-num'), td(fmtN(Math.round(o.endV)), 'ux-num'), td(fmtD(chg), signed(chg)),
      td(`${compact.format(Math.max(0, o.endV - FC_Z * sd))} – ${compact.format(o.endV + FC_Z * sd)}`, 'ux-num'),
      td(fmtP(o.back[d.model].err), 'ux-num'));
    r.style.cursor = 'pointer';
    r.title = 'Show this one’s range on the chart';
    r.onclick = () => fcPick(o.inst);
    return r;
  };
  rows.forEach((o, k) => tb.append(tr(o, k + 1)));
  if (peers && peersRow()) tb.append(tr(peers, null));
  t.append(tb);
  // The damped trend's backtest error, averaged across the universities shown.
  const avg = d3.mean(rows, (o) => o.back.damped.err);
  const note = document.createElement('p');
  note.className = 'ux-note';
  note.textContent = `Backtest (fitted on ${shortYear(d.years[0])} to ${shortYear(d.years.at(-1 - FC_BACK))}, checked against the next ${FC_BACK} years), average error across these universities: ${fmtP(avg)}.`;
  el.replaceChildren(t, note);
});
document.addEventListener('change', (e) => {
  if (e.target.matches('.ux .ux-fmeasure input')) dash.setParams({ fmeasure: e.target.value });
  if (e.target.matches('.ux .ux-fmodel')) dash.setParams({ fmodel: e.target.value });
  if (e.target.matches('.ux .ux-fhold')) dash.setParams({ fhold: e.target.checked ? 'yes' : 'no' });
});

// Filter dropdowns: the page's own list replaces the browser's, so moving through it with the arrow keys applies
// each choice straight away (the browser's list only reports a choice when it closes). The <select> stays the
// source of truth: the list is drawn from its options, and choosing sets its value and fires its change event.
(() => {
  const FILTER = '.ux .ux-filters select, .ux .ux-ovcol, .ux .ux-ov3col, .ux .ux-fmodel';
  let dd = null; // the open list: { sel, box, start, obs, sub, pending }
  let typed = '', typedAt = 0;

  function row(o, inGroup) {
    const d = document.createElement('div');
    d.className = 'ux-dd-o' + (inGroup ? ' ux-dd-in' : '') + (o.className ? ' ' + o.className : '');
    d.setAttribute('role', 'option');
    d.dataset.value = o.value;
    d.textContent = o.text;
    if (o.dataset.sub) {
      // Opens the submenu of the group's universities (hover, click or the right arrow key).
      d.classList.add('ux-dd-hassub');
      d.setAttribute('aria-haspopup', 'true');
      const arrow = document.createElement('span');
      arrow.className = 'ux-dd-arrow';
      arrow.textContent = '›';
      d.append(arrow);
    }
    return d;
  }
  function render() {
    const { sel, box } = dd;
    const out = [];
    for (const c of sel.children) {
      if (c.tagName === 'OPTGROUP') {
        const h = document.createElement('div');
        h.className = 'ux-dd-g';
        h.textContent = c.label;
        out.push(h, ...[...c.children].map((o) => row(o, true)));
      } else out.push(row(c, false));
    }
    box.replaceChildren(...out);
    mark();
    if (dd.sub) placeSub();
  }
  function mark() {
    for (const d of dd.box.querySelectorAll('.ux-dd-o')) {
      const on = d.dataset.value === dd.sel.value;
      d.classList.toggle('is-hi', on);
      d.setAttribute('aria-selected', String(on));
      if (on) d.scrollIntoView({ block: 'nearest' });
    }
  }
  function place() {
    const { sel, box } = dd;
    const r = sel.getBoundingClientRect();
    const below = innerHeight - r.bottom - 8, above = r.top - 8;
    const up = below < 180 && above > below;
    box.style.minWidth = r.width + 'px';
    box.style.maxHeight = Math.min(352, up ? above : below) + 'px';
    box.style.top = up ? '' : r.bottom + 2 + 'px';
    box.style.bottom = up ? innerHeight - r.top + 2 + 'px' : '';
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - 8 - box.offsetWidth)) + 'px';
    if (dd.sub) placeSub();
  }

  // Submenu of "All other Ontario universities": a checkbox per university (all ticked by default), seven rows
  // tall with a scroll bar. Each tick applies straight away; with none ticked nothing is applied until one is.
  function subNames() {
    // The raw dataset: the narrowed one leaves out the unticked universities.
    const g = DATA('peer_groups');
    const rows = g.status === 'ok' ? g.data : [];
    return rows.filter((r) => r.group === OTHERS).map((r) => r.institution).sort((a, b) => a.localeCompare(b));
  }
  function openSub(focus) {
    if (!dd.sub) {
      const names = subNames();
      if (!names.length) return;
      const box = document.createElement('div');
      box.className = 'ux-dd ux-dd-sub';
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', 'Universities in ' + OTHERS);
      const item = (text, value) => {
        const l = document.createElement('label');
        l.className = 'ux-dd-c';
        const c = document.createElement('input');
        c.type = 'checkbox';
        if (value == null) c.dataset.all = '1';
        else c.value = value;
        l.append(c, text);
        return l;
      };
      const head = item('All universities', null);
      head.classList.add('ux-dd-call');
      const list = document.createElement('div');
      list.className = 'ux-dd-cl';
      list.append(...names.map((n) => item(n, n)));
      const hint = document.createElement('div');
      hint.className = 'ux-dd-hint';
      hint.textContent = 'Tick at least one university';
      hint.hidden = true;
      box.append(head, list, hint);
      box.addEventListener('change', onTick);
      box.addEventListener('keydown', onSubKey);
      box.addEventListener('focusout', (e) => {
        if (dd && !box.contains(e.relatedTarget) && e.relatedTarget !== dd.sel) close();
      });
      dd.box.parentNode.append(box);
      dd.sub = box;
      dd.pending = false;
      syncSub();
    }
    placeSub();
    if (focus) dd.sub.querySelector('.ux-dd-cl input')?.focus();
  }
  function closeSub() {
    if (!dd?.sub) return;
    dd.sub.remove();
    dd.sub = null;
    dd.box.querySelector('.ux-dd-hassub')?.classList.remove('is-open');
  }
  function syncSub() {
    const box = dd.sub;
    const boxes = [...box.querySelectorAll('.ux-dd-cl input')];
    if (!dd.pending) {
      const out = exclOf(P());
      for (const c of boxes) c.checked = !out.has(c.value);
    }
    const n = boxes.filter((c) => c.checked).length;
    const all = box.querySelector('[data-all]');
    all.checked = n === boxes.length;
    all.indeterminate = n > 0 && n < boxes.length;
    box.querySelector('.ux-dd-hint').hidden = n > 0;
  }
  function onTick(e) {
    const boxes = [...dd.sub.querySelectorAll('.ux-dd-cl input')];
    if (e.target.dataset.all) for (const c of boxes) c.checked = e.target.checked;
    const out = boxes.filter((c) => !c.checked).map((c) => c.value);
    dd.pending = out.length === boxes.length;
    if (!dd.pending) {
      dd.start = OTHERS; // Esc keeps the pick
      dash.setParams({ group: OTHERS, excl: out.join(',') });
    }
    syncSub();
  }
  function onSubKey(e) {
    const boxes = [...dd.sub.querySelectorAll('input')];
    const i = boxes.indexOf(e.target);
    const go = (j) => { e.preventDefault(); boxes[Math.max(0, Math.min(boxes.length - 1, j))].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(boxes.length - 1);
    else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      e.preventDefault();
      dd.sel.focus();
      closeSub();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      dd.sel.focus();
      close();
    }
  }
  function placeSub() {
    const box = dd.sub, row = dd.box.querySelector('.ux-dd-hassub');
    if (!row) return closeSub();
    const m = dd.box.getBoundingClientRect(), r = row.getBoundingClientRect();
    const w = box.offsetWidth, h = box.offsetHeight;
    const right = m.right - 2;
    box.style.left = (right + w <= innerWidth - 8 ? right : Math.max(8, m.left - w + 2)) + 'px';
    box.style.top = Math.max(8, Math.min(r.top - 5, innerHeight - 8 - h)) + 'px';
    row.classList.add('is-open');
  }
  function open(sel) {
    if (sel.disabled) return;
    close();
    const box = document.createElement('div');
    box.className = 'ux-dd';
    box.setAttribute('role', 'listbox');
    (sel.closest('.ux') ?? document.body).append(box);
    // The page redraws the options after each choice; redraw the list with them.
    const obs = new MutationObserver(() => dd && render());
    obs.observe(sel, { childList: true, subtree: true, characterData: true });
    dd = { sel, box, start: sel.value, obs };
    sel.setAttribute('aria-expanded', 'true');
    render();
    place();
    mark();
  }
  function close() {
    if (!dd) return;
    closeSub();
    dd.obs.disconnect();
    dd.box.remove();
    dd.sel.setAttribute('aria-expanded', 'false');
    dd = null;
  }
  function choose(value) {
    const sel = dd.sel;
    if (sel.value === value) return;
    sel.value = value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    if (value !== OTHERS) closeSub();
    mark();
  }
  function step(n) {
    const opts = [...dd.sel.options].filter((o) => !o.disabled);
    const i = opts.findIndex((o) => o.value === dd.sel.value);
    const next = opts[Math.max(0, Math.min(opts.length - 1, (i < 0 ? 0 : i) + n))];
    if (next) choose(next.value);
  }
  function seek(ch) {
    const now = Date.now();
    typed = now - typedAt < 700 ? typed + ch : ch;
    typedAt = now;
    const opts = [...dd.sel.options].filter((o) => !o.disabled);
    const i = opts.findIndex((o) => o.value === dd.sel.value);
    const order = typed.length > 1 ? [...opts.slice(i), ...opts.slice(0, i)] : [...opts.slice(i + 1), ...opts.slice(0, i + 1)];
    const hit = order.find((o) => o.text.toLowerCase().startsWith(typed));
    if (hit) choose(hit.value);
  }

  document.addEventListener('mousedown', (e) => {
    const sel = e.target.closest?.(FILTER);
    if (sel) {
      e.preventDefault(); // keeps the browser's own list shut
      if (sel.disabled) return;
      sel.focus();
      if (dd?.sel === sel) close();
      else open(sel);
      return;
    }
    if (dd && e.target.closest?.('.ux-dd')) {
      e.preventDefault(); // keep focus on the select (a click still ticks a checkbox)
      const o = e.target.closest('.ux-dd-o');
      if (o?.classList.contains('ux-dd-hassub')) {
        choose(o.dataset.value);
        openSub(false);
      } else if (o) {
        choose(o.dataset.value);
        close();
      }
      return;
    }
    close();
  }, true);

  document.addEventListener('keydown', (e) => {
    const sel = e.target.closest?.(FILTER);
    if (!sel) return;
    if (!dd || dd.sel !== sel) {
      // Closed: the arrow keys already change the select one step at a time; these keys open the list.
      if (e.key === ' ' || e.key === 'Enter' || e.key === 'F4' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))) {
        e.preventDefault();
        open(sel);
      }
      return;
    }
    const keys = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -1e6, End: 1e6 };
    if (e.key === 'ArrowRight' && sel.selectedOptions[0]?.dataset.sub) openSub(true);
    else if (e.key in keys && !e.altKey) step(keys[e.key]);
    else if (e.key === 'Enter' || e.key === ' ' || e.key === 'F4' || (e.altKey && e.key === 'ArrowUp')) close();
    else if (e.key === 'Escape') {
      choose(dd.start);
      close();
    } else if (e.key === 'Tab') {
      close();
      return;
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) seek(e.key.toLowerCase());
    else return;
    e.preventDefault();
  }, true);

  // Hovering the submenu's row opens it; hovering another row closes it.
  document.addEventListener('mouseover', (e) => {
    const o = dd && e.target.closest?.('.ux-dd-o');
    if (!o || !dd.box.contains(o)) return;
    if (o.classList.contains('ux-dd-hassub')) openSub(false);
    else closeSub();
  });
  document.addEventListener('focusout', (e) => { if (dd && e.target === dd.sel && !dd.sub?.contains(e.relatedTarget)) close(); });
  addEventListener('resize', () => dd && place());
  addEventListener('scroll', (e) => { if (dd && !dd.box.contains(e.target) && !dd.sub?.contains(e.target)) place(); }, true);
})();

// Summary bar: once the filters scroll out of view, a slim bar at the top lists the current selection
// (greyed-out filters left out; anything other than the default in bold) with a button back to the filters.
(() => {
  const f = document.querySelector('.ux #filters');
  const bar = document.querySelector('.ux .ux-fbar');
  if (!f || !bar || !('IntersectionObserver' in window)) return;
  const fill = () => {
    const items = [...f.querySelectorAll('select')].filter((s) => !s.disabled).map((s) => {
      const lab = s.closest('label')?.firstChild?.textContent.trim() ?? '';
      const val = (s.selectedOptions[0]?.textContent ?? '').split('  ·  ')[0];
      const set = s.id === 'f-year' || s.id === 'f-group' ? false : s.selectedIndex > 0;
      const sp = document.createElement('span');
      sp.className = 'ux-fbar-i' + (set ? ' is-set' : '');
      const sm = document.createElement('small');
      sm.textContent = lab;
      sp.append(sm, val);
      return sp;
    });
    if (stemOn(P())) {
      const sp = document.createElement('span');
      sp.className = 'ux-fbar-i is-set';
      const sm = document.createElement('small');
      sm.textContent = 'Students';
      sp.append(sm, 'STEM fields only');
      items.push(sp);
    }
    bar.querySelector('.ux-fbar-t').replaceChildren(...items);
  };
  new IntersectionObserver(([e]) => {
    const show = !e.isIntersecting && e.boundingClientRect.top < 0;
    if (show) fill();
    bar.hidden = !show;
  }).observe(f);
  bar.querySelector('.ux-fbar-go').addEventListener('click', () => {
    f.scrollIntoView({ block: 'start', behavior: 'smooth' });
    f.querySelector('select:not(:disabled)')?.focus({ preventScroll: true });
  });
})();
