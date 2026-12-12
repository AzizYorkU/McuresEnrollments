"""Builds the dashboard page (docs/index.json) and the store writes (docs/writes.json) for the York-vs-peers dashboard.

Usage: python gen.py '{"dash/meta": 1, "files/index.html": 3, ...}'
The optional JSON maps store documents to the version last read, so each write is pinned (if_version).
"""
import json, os, sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "docs")
os.makedirs(OUT, exist_ok=True)
VERSIONS = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}

# Uploaded asset ids, one per CSV in scripts/out
BLOBS = {
    "status": "d43b798f47ec029d5fabe0465965bc65", "age": "660ebe85ec35434adf86a0949da38afc",
    "country": "ef6338b961b6e6ea21305c69cbcd94f1", "credential": "5ee8bd0601319ac7a231fa765715a66f",
    "gender": "24e8d17d4190003e50eeed89426b30bd", "studyyear": "95f2dc413de6f94aac44102b5dacde38",
    "tongue": "ad69eec14c41ca8ad6ec1a02b8e8d0d1", "cip2": "a1f6ae4b1aa9d56d7a31b24e7bcbf724",
    "peer_groups": "7faded20eef6fb6fee7bac811118c8ff", "cip": "e640b3f10b687ffd4b22d4cb6d315782",
}
REMOVED = ["program", "campus"]  # datasets the York-vs-peers page no longer uses (files kept in the repo)

# id, tab label, column header, note under the table
DIMS = [
    ("cip2", "Field of study", "Field of study and program", "Open a field (▸) to see its programs with York students (6-digit CIP). Program shares are of all students, like the fields’, so a field’s programs add up to it."),
    ("cip", "Detailed programs", "Program (6-digit CIP)", "York share and Peer share are shares of the program’s field of study, not of all students."),
    ("country", "Citizenship", "Country of citizenship", ""),
    ("age", "Age", "Age group", ""),
    ("gender", "Gender", "Gender group", ""),
    ("tongue", "Mother tongue", "Mother tongue", ""),
    ("credential", "Credential", "Credential", ""),
    ("studyyear", "Year of study", "Year of study", "Reported for undergraduates only."),
]

now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def w(op, collection, doc_id, **kw):
    e = {"op": op, "collection": collection, "doc_id": doc_id, **kw}
    v = VERSIONS.get(f"{collection}/{doc_id}")
    if v:
        e["if_version"] = v
    return e


writes = [
    w("update", "dash", "meta", data={"title": "York University vs Ontario Peers"}),
    w("set", "dash", "params", data={"group": "Large universities", "level": "All levels", "year": "2024-2025", "dim": "cip2", "metric": "change_base", "page": "overview", "field": "All fields", "rview": "bars", "gunit": "pct", "ovtab": "compact", "md": "out", "stu": "dom", "ovcol": "value", "ovview": "heat", "fmeasure": "total", "fmodel": "damped", "fhold": "no", "excl": "", "gorder": "strips,table,trend", "forder": "chart,table", "hcmode": "heads", "gview": "inst", "gfld": "", "gprog": "", "fporder": "chart", "rcall": "no", "rorder": "chart", "runit": "pct", "stem": "no"}),
    w("set", "datasets", "cip2", data={
        "title": "Headcount by field of study",
        "description": "Headcount for each institution, study level and fiscal year (2012-13 to 2024-25) by 2-digit CIP series, rolled up from cip.sas7bdat's "
                       "detailed codes. The slice column is institution|level|year; All institutions and All levels totals added; zero counts dropped.",
        "source": {"kind": "file", "url": f"/_blob/{BLOBS['cip2']}", "name": "cip2.csv", "format": "csv"},
        "updated": {"at": now, "by": "Claude, rolled up from cip.sas7bdat"}, "fixed": True}),
    w("set", "datasets", "peer_groups", data={
        "title": "Comparison groups",
        "description": "Which institutions make up each group York is compared with: Top 5 universities (the largest by 2024-25 headcount, York among them), Large universities (over 20,000 students in 2024-25), "
                       "GTA universities, and all other Ontario universities. Edit this file to change a group.",
        "source": {"kind": "file", "url": f"/_blob/{BLOBS['peer_groups']}", "name": "peer_groups.csv", "format": "csv"},
        "updated": {"at": now, "by": "Claude, chosen from 2024-25 headcounts"}}),
    w("set", "datasets", "cip", data={
        "title": "Headcount by detailed program",
        "description": "Headcount for each institution, study level and fiscal year (2012-13 to 2024-25) by 6-digit CIP code and title, from cip.sas7bdat. "
                       "The slice column is institution|level|year; All institutions and All levels totals added; zero counts dropped.",
        "source": {"kind": "file", "url": f"/_blob/{BLOBS['cip']}", "name": "cip.csv", "format": "csv"},
        "updated": {"at": now, "by": "Claude, converted from cip.sas7bdat"}, "fixed": True}),
] + [w("delete", "datasets", d) for d in REMOVED]

CMP_FN = """dash.calc('cmp___D__', {
  inputs: ['__D__', 'peer_groups'],
  title: 'York vs comparison groups, __LOW__',
  description: 'For each comparison group: York’s and the group’s headcount and share by category, York’s share of York plus the group, and change since 2012-13.',
  fn: (__D__, peer_groups) => {
    const groupsOf = new Map();
    for (const g of peer_groups) groupsOf.set(g.institution, [...(groupsOf.get(g.institution) ?? []), g.group]);
    const york = new Map(), peers = new Map(), yorkTotal = new Map(), peerTotal = new Map();
    const add = (m, k, n) => m.set(k, (m.get(k) ?? 0) + n);
    const tk = (ly, category) => (__WITHIN__ ? ly + '|' + category.slice(0, 2) : ly);
    for (const r of __D__) {
      const [inst, level, year] = r.slice.split('|');
      const n = Number(r.headcount);
      const ly = level + '|' + year;
      if (inst === 'York') {
        add(york, ly + '|' + r.category, n);
        add(yorkTotal, tk(ly, r.category), n);
      } else {
        for (const g of groupsOf.get(inst) ?? []) {
          add(peers, g + '|' + ly + '|' + r.category, n);
          add(peerTotal, g + '|' + tk(ly, r.category), n);
        }
      }
    }
    const rows = [];
    for (const group of new Set(peer_groups.map((g) => g.group))) {
      const keys = new Set(york.keys());
      for (const k of peers.keys()) if (k.startsWith(group + '|')) keys.add(k.slice(group.length + 1));
      for (const k of keys) {
        const parts = k.split('|');
        const [level, year] = parts;
        const category = parts.slice(2).join('|');
        const yt = yorkTotal.get(tk(level + '|' + year, category)), pt = peerTotal.get(group + '|' + tk(level + '|' + year, category));
        const y = york.get(k) ?? 0, p = peers.get(group + '|' + k) ?? 0;
        const bk = level + '|2012-2013|' + category;
        const yb = york.get(bk) ?? 0, pb = peers.get(group + '|' + bk) ?? 0;
        const field = y + p ? y / (y + p) : null;
        const fieldBase = yb + pb ? yb / (yb + pb) : null;
        const later = year !== '2012-2013';
        rows.push({
          key: group + '|' + k, group, level, year, category, york: y, peers: p,
          york_share: yt ? y / yt : null,
          peer_share: pt ? p / pt : null,
          gap: yt && pt ? (y / yt - p / pt) * 100 : null,
          field_share: field,
          field_change: later && field != null && fieldBase != null ? (field - fieldBase) * 100 : null,
          york_change: later && yb ? y / yb - 1 : null,
          peer_change: later && pb ? p / pb - 1 : null,
        });
      }
    }
    return rows;
  },
});
"""


def section(d, tab, col, note):
    note_html = f'\n          <p class="ux-note">{note}</p>' if note else ""
    low = col.lower()
    tree = d == "cip2"  # fields open into their programs, with a count and sort controls
    src = "cmp_cip2 cmp_cip" if tree else f"cmp_{d}"
    if tree:
        mixnote = ('Share of each one’s students in each field, selected year: the largest fields, as many as you choose. '
                   'Open a field (▸) to see its largest programs; their shares are of all students too.')
        gainnote = ('York’s share of the students in each field (York ÷ York + peers), change since 2012-13 in percentage points. '
                    'The largest fields, as many as you choose; open a field (▸) to see its programs.')
    else:
        mixnote = 'Share of each one’s students in the 12 largest groups, selected year.'
        gainnote = 'York’s share of the students in each group (York ÷ York + peers), change since 2012-13 in percentage points. The 12 largest groups.'

    def ctl(chart, opts):
        if not tree:
            return ""
        o = "".join(f'<option value="{v}">{t}</option>' for v, t in opts)
        return f"""
          <div class="ux-ctl">
            <label class="ux-ctl-f">Show <input class="ux-top" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" value="12" aria-label="How many fields and programs to show: a number, or all" title="Type a number, or all"></label>
            <label class="ux-ctl-f">Sort by <select class="ux-sortby" data-chart="{chart}">{o}</select></label>
            <button class="ux-btn ux-sortdir" type="button" data-chart="{chart}" aria-label="Sort order">↓ High to low</button>
          </div>"""
    mixctl = ctl("mix", [("size", "Size (York + peers)"), ("york_share", "York share"), ("peer_share", "Peer share"), ("gap", "Gap"), ("category", "Name")])
    gainctl = ctl("gains", [("field_change", "Change"), ("field_share", "York’s share of group"), ("size", "Size (York + peers)"), ("category", "Name")])
    return f"""
    <div class="ux-dim" data-dim="{d}" id="by-{d}" hidden>
      <p class="ux-empty ux-msg" hidden>No {low} headcounts are reported for York in this selection.</p>
      <div class="ux-dim-body">
        <div class="ux-card" id="{d}-mix" data-view="mix">
          <h3>{tab}: York against <span data-draw="sel-group">—</span></h3>
          <p class="ux-note">{mixnote}</p>{mixctl}
          <div class="ux-legend-static"><span class="ux-key"><i class="ux-sw" data-i="0"></i>York</span><span class="ux-key"><i class="ux-sw" data-i="1"></i>Peers combined</span></div>
          <div class="ux-bars dash-skeleton" data-draw="mix-bars" data-source="{src}"></div>
        </div>
        <div class="ux-card" id="{d}-field" data-view="gains">
          <h3>{tab}: change in York’s share since 2012-13</h3>
          <p class="ux-note">{gainnote}</p>{gainctl}
          <p class="ux-note ux-first-year" hidden>Pick a year after 2012-13 to see the change.</p>
          <div class="ux-hbars dash-skeleton" data-draw="field-bars" data-source="{src}"></div>
        </div>
        <div class="ux-card" id="{d}-table" data-view="table">
          <div class="ux-card-head">
            <h3>{tab}: {'all fields and programs' if tree else 'all groups'}</h3>
            <input class="ux-search" id="search-{d}" type="search" placeholder="Search" aria-label="Search {low}">
          </div>
          <p class="ux-note">Only groups with York students are listed. Gap: York’s share minus the peers’ share, in points. York’s share of group: York ÷ York + peers.</p>{note_html}
          <div class="ux-scroll ux-scroll-tall">
            <table class="ux-table" id="table-{d}" data-rows="dim-rows" data-source="{src}" data-row-key="key" data-default-sort="york">
              <thead><tr>
                <th data-field="category"><button class="ux-sort" data-sort="category">{col}</button></th>
                <th class="ux-num" data-field="york"><button class="ux-sort" data-sort="york">York</button></th>
                <th class="ux-num" data-field="york_share"><button class="ux-sort" data-sort="york_share">York share</button></th>
                <th class="ux-num" data-field="peer_share"><button class="ux-sort" data-sort="peer_share">Peer share</button></th>
                <th class="ux-num ux-hide-narrow" data-field="gap"><button class="ux-sort" data-sort="gap">Gap</button></th>
                <th class="ux-num" data-field="field_share"><button class="ux-sort" data-sort="field_share">York’s share of group</button></th>
                <th class="ux-num" data-field="field_change"><button class="ux-sort" data-sort="field_change">Change</button></th>
                <th class="ux-num ux-hide-narrow" data-field="york_change"><button class="ux-sort" data-sort="york_change">York since 2012-13</button></th>
                <th class="ux-num ux-hide-narrow" data-field="peer_change"><button class="ux-sort" data-sort="peer_change">Peers since 2012-13</button></th>
              </tr></thead>
              <tbody data-draw="dim-rows"></tbody>
            </table>
          </div>
          <p class="ux-note ux-note-below"><b>pts</b> = percentage points, the plain difference between two percentages. For example, a York share of 20.7% against a peer share of 13.8% is a gap of +6.9 pts. A share that falls from 17.9% to 15.5% changes by −2.4 pts (a 13% drop in relative terms). The “since 2012-13” columns are percent changes in headcount.</p>
        </div>
      </div>
    </div>"""


css = open(os.path.join(HERE, "page.css"), encoding="utf-8").read()
js = open(os.path.join(HERE, "page.js"), encoding="utf-8").read()
calcs = "".join(CMP_FN.replace("__D__", d).replace("__LOW__", tab.lower()).replace("__WITHIN__", "true" if d == "cip" else "false")
                .replace("York’s and the group’s headcount and share by category", "York’s and the group’s headcount and share of the field of study by program" if d == "cip" else "York’s and the group’s headcount and share by category")
                for d, tab, *_ in DIMS)
SHOWN = [x for x in DIMS if x[0] != "cip"]  # programs open inside the Field of study tab, so cip has no tab of its own
tabs = "\n".join(f'          <button class="ux-tab ux-dimtab" data-dim="{d}" aria-pressed="false">{tab}</button>' for d, tab, *_ in SHOWN)
sections = "".join(section(*x) for x in SHOWN)

GRAD_CTL = ('\n          <p class="ux-note ux-no-grad" hidden>Only available for all levels. Set Study level to All levels to see it.</p>'
            '\n          <label class="ux-gtoggle ux-md-field" title="MD students and medical residents, which this data counts as undergraduates"><input type="checkbox" class="ux-md"> Include medical students (MD and residents)</label>'
            '\n          <p class="ux-note ux-no-md" hidden>Medical students can only be taken out for all students or a field of study, not with this filter.</p>')

STU_CTL = ('\n          <div class="ux-stu" role="radiogroup" aria-label="Students">'
           '<label class="ux-gtoggle"><input type="radio" name="stu-{n}" value="dom" checked> Domestic</label>'
           '<label class="ux-gtoggle"><input type="radio" name="stu-{n}" value="intl"> International</label>'
           '<label class="ux-gtoggle"><input type="radio" name="stu-{n}" value="both"> Both</label></div>'
           '\n          <p class="ux-note ux-no-intl" hidden>Only available for all students. Clear the filters to see it.</p>'
           '\n          <p class="ux-note ux-first-year" hidden>Growth starts in 2013-14. Pick a later year to see it.</p>')

def ov_detail(f, title, last, extra):
    """An Overview tab: one panel showing a single number column, with that column as 3D bars beside it."""
    options = [("from", "Initial Heads"), ("to", "Selected Year Heads"), ("change", "Change in Heads")] + ([("total", "All Students")] if f == "grad_share" else []) + [("value", last)]
    opts = "".join(f'<option value="{v}">{n}</option>' for v, n in options)
    views = "".join(f'<label class="ux-gtoggle"><input type="radio" name="ovview-{f}" value="{v}"{" checked" if v == "heat" else ""}> {n}</label>'
                    for v, n in [("bar", "3D bars"), ("heat", "Heatmap"), ("bump", "Bump (rank)"), ("small", "Small multiples")])
    no_intl = '\n          <p class="ux-note ux-no-intl" hidden>Only available for all students. Clear the filters to see it.</p>' if f == "intl_share" else GRAD_CTL if f == "grad_share" else STU_CTL.format(n="tab") if f == "dom_growth" else ""
    return f"""
      <div class="ux-ovd" data-ovpanel="{f}" hidden>
        <div class="ux-card ux-list-card" id="detail-{f}">
          <p class="ux-list-l">{title}</p>
          <h3 class="ux-rank">York ranks <b data-draw="r-{f}" data-source="york_standing">—</b></h3>{no_intl}
          <label class="ux-field ux-ovcol-field">Column shown <select class="ux-ovcol">{opts}</select></label>
          <ol class="ux-list ux-list-one dash-skeleton" data-draw="ov-list" data-one data-field="{f}" data-source="totals group_totals peer_groups"></ol>
          <div class="ux-spark dash-skeleton" data-draw="ov-spark" data-field="{f}" data-source="totals group_totals"></div>
        </div>
        <div class="ux-card ux-ovd-chart" id="chart-{f}">
          <h3 data-draw="ov-3d-title" data-field="{f}">—</h3>
          <div class="ux-ovchart-ctl">
            <label class="ux-field ux-ovcol-field">Chart shows <select class="ux-ov3col">{opts}</select></label>
            <div class="ux-ovview" role="radiogroup" aria-label="Chart type">{views}</div>
          </div>
          <p class="ux-note"><span data-ovv="heat">A row per university and a column per year; the colour shows the number, and York's row is outlined. </span><span data-ovv="bump">Each university's rank on the number, year by year (1 is the highest). Hover a line to pick it out. </span><span data-ovv="small">One small chart per university, all on the same scale; the dashed grey line is York, for comparison. </span><span data-ovv="bar">One row of bars per year. Drag the chart or use the arrow keys to rotate it. </span><span data-ovv="heat bar small">Universities are in the table's order: sort the table and the chart follows. </span>Initial Heads has only 2012-13, since it doesn't change by year. Hover for figures.{extra}</p>
          <div class="ux-3d-box dash-skeleton" data-draw="ov-3d" data-field="{f}" data-source="totals group_totals peer_groups"></div>
        </div>
      </div>"""


PEERS_NOTE = " Peers is shown only for the % column, because its heads are the whole group’s total."
ov_details = (ov_detail("headcount", "Headcount", "Univ Share", "")
              + ov_detail("grad_share", "Graduate share", "Grad Share", " Heads count graduate students only." + PEERS_NOTE)
              + ov_detail("intl_share", "International share", "Intl Share", " Heads count international students only." + PEERS_NOTE)
              + ov_detail("dom_growth", "Domestic vs international growth", "Growth Rate", " Heads count domestic or international students, as picked. Peers is shown only for the Growth Rate column.<span class=\"ux-stu-both\" hidden> With Both, each chart is drawn twice: domestic above international, each on its own scale.</span>"))

# Advanced pages live outside this repo's published code (advanced/src, git-ignored); here they're placeholders.
adv_nav, adv_sections = "@@ADV_NAV@@", "@@ADV_SECTIONS@@"
html = f"""<meta name="dash-one-writer">
<style>
{css}
</style>
<div class="ux">
<div class="ux-app">
  <nav class="ux-nav" aria-label="Pages">
    <p class="ux-nav-h">York overall</p>
    <button class="ux-navlink" type="button" data-page="overview">Overview</button>
    <button class="ux-navlink" type="button" data-page="growth">Growth since 2012-13</button>
    <button class="ux-navlink" type="button" data-page="ranking">Growth Ranking</button>
    <button class="ux-navlink" type="button" data-page="institutions">Institutions</button>
{adv_nav}    <button class="ux-navlink" type="button" data-page="forecast">Forecast</button>
    <p class="ux-nav-h ux-nav-breakdowns">Breakdowns</p>
    <button class="ux-navlink ux-nav-breakdowns" type="button" data-page="mix">York’s mix</button>
    <button class="ux-navlink ux-nav-breakdowns" type="button" data-page="gains">Gains and losses</button>
    <button class="ux-navlink ux-nav-breakdowns" type="button" data-page="table">Breakdown table</button>
  </nav>

  <div class="ux-main">
    <header class="ux-head">
      <h1>York University against its Ontario peers</h1>
    </header>

    <div class="ux-filters" id="filters">
      <label class="ux-field">Year <select id="f-year" data-draw="year-select" data-source="totals"></select></label>
      <label class="ux-field">Compare with <select id="f-group" data-draw="group-select" data-source="peer_groups"></select></label>
      <label class="ux-field" style="display:none">Study level
        <select id="f-level" class="ux-level">
          <option>All levels</option>
          <option>Undergraduate</option>
          <option>Graduate</option>
        </select>
      </label>
      <label class="ux-field ux-field-wide">Field of study <select id="f-field" class="ux-field-select" data-draw="field-select" data-source="totals group_totals"></select></label>
      <label class="ux-field">Citizenship <select id="f-citizen" class="ux-subset" data-draw="subset-select" data-subset="citizen" data-source="totals"></select></label>
      <label class="ux-field" style="display:none">Gender <select id="f-gender" class="ux-subset" data-draw="subset-select" data-subset="gender" data-source="totals"></select></label>
      <div class="ux-field ux-stem-cell" title="Count only students in STEM programs (Statistics Canada’s STEM grouping of programs) on every page"><span class="ux-stem-lab">Programs</span><label class="ux-gtoggle"><input type="checkbox" id="f-stem"> STEM fields only</label></div>
      <div class="ux-field ux-reset-cell"><button class="ux-btn ux-reset" type="button">Reset</button></div>
    </div>
    <p class="ux-note ux-stem-on" hidden><b>STEM fields only:</b> every figure counts only students in STEM programs (science, technology, engineering, mathematics and computer science), as Statistics Canada’s STEM and BHASE grouping of programs defines them. Health, psychology, business and the social sciences are not STEM there. Univ share is then the share of Ontario’s STEM students. International share and domestic and international growth aren’t available, since the data on international students isn’t broken down by program.</p>
    <!-- Slim bar that stays at the top once the filters scroll out of view: the current selection + a way back. -->
    <div class="ux-fbar-wrap"><div class="ux-fbar" hidden><p class="ux-fbar-t"></p><button class="ux-btn ux-fbar-go" type="button">Change filters ↑</button></div></div>

    <section class="ux-page" data-page="overview" id="overview" hidden>
      <div class="ux-tabs ux-ovtabs" role="group" aria-label="Overview view">
        <button class="ux-tab ux-ovtab" type="button" data-ovtab="compact" aria-pressed="true">Compact View</button>
        <button class="ux-tab ux-ovtab" type="button" data-ovtab="headcount" aria-pressed="false">Headcount</button>
        <button class="ux-tab ux-ovtab" type="button" data-ovtab="grad_share" aria-pressed="false">Graduate share</button>
        <button class="ux-tab ux-ovtab" type="button" data-ovtab="intl_share" aria-pressed="false">International share</button>
        <button class="ux-tab ux-ovtab" type="button" data-ovtab="dom_growth" aria-pressed="false">Domestic vs international growth</button>
      </div>
      <div class="ux-ovcompact" data-ovpanel="compact">
      <div class="ux-glance" id="figures">
        <div class="ux-card" id="glance-card" data-gcard="strips">
          <div class="ux-ghead"><h2>Where York stands</h2><span class="ux-gmoves"><button class="ux-btn ux-gmove" type="button" data-dir="top" title="Move this card to the top">⤒ Move to top</button><button class="ux-btn ux-gmove" type="button" data-dir="-1" title="Move this card up">↑ Move up</button><button class="ux-btn ux-gmove" type="button" data-dir="1" title="Move this card down">↓ Move down</button></span></div>
          <div class="ux-glance-ctl">
            <label class="ux-gtoggle ux-md-field" title="MD students and medical residents, which this data counts as undergraduates"><input type="checkbox" class="ux-md"> Include medical students in graduate share</label>
          </div>
          <p class="ux-note">Each dot is a university in the comparison; York is orange and the black tick is the median (York included). York’s rank is on the right, red when it’s in the bottom half. Hover a dot for its university. Selected year and study level.</p>
          <div class="ux-strips dash-skeleton" data-draw="ov-strips" data-source="totals group_totals peer_groups"></div>
        </div>
        <div class="ux-card" id="glance-table-card" data-gcard="table">
          <div class="ux-ghead"><h2>All measures by university</h2><span class="ux-gmoves"><button class="ux-btn ux-gmove" type="button" data-dir="top" title="Move this card to the top">⤒ Move to top</button><button class="ux-btn ux-gmove" type="button" data-dir="-1" title="Move this card up">↑ Move up</button><button class="ux-btn ux-gmove" type="button" data-dir="1" title="Move this card down">↓ Move down</button></span></div>
          <div class="ux-scroll ux-scroll-tall">
            <table class="ux-table ux-glance-table" id="table-glance" data-rows="glance-rows" data-default-sort="headcount" data-source="totals group_totals peer_groups">
              <thead><tr class="ux-colgroups">
                <th></th>
                <th class="ux-colgroup" colspan="6">For the selected year <span class="ux-colgroup-yr"></span></th>
                <th class="ux-colgroup ux-colgroup-start" colspan="3">Since 2012-13</th>
              </tr><tr>
                <th data-field="institution"><button class="ux-sort" data-sort="institution">University</button></th>
                <th class="ux-num" data-glance="headcount" data-label="Headcount"><button class="ux-sort" data-sort="headcount">Headcount</button></th>
                <th class="ux-num" data-glance="gap" data-label="Gap" title="The university’s headcount less York’s, in the selected year"><button class="ux-sort" data-sort="gap">Gap</button></th>
                <th class="ux-num" data-glance="ushare" data-label="Univ share"><button class="ux-sort" data-sort="ushare">Univ share</button></th>
                <th class="ux-num" data-glance="grad" data-label="Grad share"><button class="ux-sort" data-sort="grad">Grad share</button></th>
                <th class="ux-num" data-glance="stem" data-label="STEM share" title="Students in STEM programs (Statistics Canada’s STEM grouping) out of all students"><button class="ux-sort" data-sort="stem">STEM share</button></th>
                <th class="ux-num" data-glance="intl" data-label="Intl share"><button class="ux-sort" data-sort="intl">Intl share</button></th>
                <th class="ux-num ux-colgroup-start" data-glance="tgrowth" data-label="Total growth"><button class="ux-sort" data-sort="tgrowth">Total growth</button></th>
                <th class="ux-num" data-glance="dgrowth" data-label="Domestic growth"><button class="ux-sort" data-sort="dgrowth">Domestic growth</button></th>
                <th class="ux-num" data-glance="igrowth" data-label="Intl growth"><button class="ux-sort" data-sort="igrowth">Intl growth</button></th>
              </tr></thead>
              <tbody data-draw="glance-rows"></tbody>
            </table>
          </div>
        </div>
        <div class="ux-card" id="glance-trend-card" data-gcard="trend">
          <div class="ux-ghead"><h2><span class="ux-nmeasures">Eight</span> measures over time</h2><span class="ux-gmoves"><button class="ux-btn ux-gmove" type="button" data-dir="top" title="Move this card to the top">⤒ Move to top</button><button class="ux-btn ux-gmove" type="button" data-dir="-1" title="Move this card up">↑ Move up</button><button class="ux-btn ux-gmove" type="button" data-dir="1" title="Move this card down">↓ Move down</button></span></div>
          <div class="ux-trends dash-skeleton" data-draw="ov-trends" data-source="totals group_totals peer_groups"></div>
        </div>
      </div>
      </div>{ov_details}
    </section>

    <section class="ux-page" data-page="growth" id="growth" hidden>
      <div class="ux-tabs ux-gviewtabs" role="group" aria-label="Growth view">
        <button class="ux-tab ux-gviewtab" type="button" data-gview="inst" aria-pressed="true">Institution by Study fields</button>
        <button class="ux-tab ux-gviewtab" type="button" data-gview="field" aria-pressed="false">Study fields by Institutions</button>
      </div>
      <div class="ux-card" id="growth-card" data-gpanel="inst">
        <h2>Growth since 2012-13</h2>
        <p class="ux-note"><span data-gunit="pct">Percentage change in headcount since 2012-13, so institutions of any size compare.</span><span data-gunit="heads" hidden>Number of students each year. Peers combined isn’t plotted because its total would flatten the other lines; hover the chart to see it.</span> Hover a grey line to name the peer; click any line to see how that institution’s fields of study grew or dropped, and pick a field to see its detailed programs (untick Show fields of study to see all its programs at once).</p>
        <div class="ux-card-head">
          <div class="ux-legend-static"><span class="ux-key"><i class="ux-sw" data-i="0"></i>York</span><span class="ux-key" data-gunit="pct"><i class="ux-sw" data-i="1"></i>Peers combined</span><span class="ux-key"><i class="ux-sw" data-muted></i>Each peer</span></div>
          <div class="ux-gunit" role="radiogroup" aria-label="Plot growth as"><label class="ux-gtoggle"><input type="radio" name="gunit" value="pct" checked> %</label><label class="ux-gtoggle"><input type="radio" name="gunit" value="heads"> # of heads</label></div>
        </div>
        <div data-draw="gf-warn" data-source="totals"></div>
        <div class="ux-gwrap">
          <div class="ux-chart ux-chart-big dash-skeleton" data-draw="growth" data-source="totals group_totals peer_groups"></div>
          <div class="ux-gside" hidden>
            <div class="ux-gpick"><span data-draw="gf-title" data-source="totals group_totals cip peer_groups"></span><label class="ux-gtoggle"><input type="checkbox" class="ux-gfields" checked> Show fields of study</label><button class="ux-btn ux-gclose" type="button" aria-label="Close the fields of study">Close ✕</button></div>
            <div class="ux-gminis ux-gminis-fields">
              <div class="ux-gmini" data-draw="gf-chart" data-kind="field" data-dir="up" data-source="totals group_totals"></div>
              <div class="ux-gmini" data-draw="gf-chart" data-kind="field" data-dir="down" data-source="totals group_totals"></div>
            </div>
            <div class="ux-gminis">
              <div class="ux-gmini" data-draw="gf-chart" data-kind="prog" data-dir="up" data-source="totals group_totals cip peer_groups"></div>
              <div class="ux-gmini" data-draw="gf-chart" data-kind="prog" data-dir="down" data-source="totals group_totals cip peer_groups"></div>
            </div>
            <div class="ux-glist" data-draw="gf-list" data-source="totals group_totals cip peer_groups" role="listbox" aria-label="Fields of study by change"></div>
          </div>
        </div>
        <p class="ux-note" data-gunit="pct">The scale stops near the fastest-growing peers; a small institution growing from a low base can run off the top.</p>
      </div>
      <div class="ux-card" id="gfield-card" data-gpanel="field" hidden>
        <h2>Study fields by Institutions</h2>
        <p class="ux-note">Pick a field of study, then one of its detailed programs (or the whole field), to see how each university’s enrolment in it changed since 2012-13. The lists show York’s change to the selected year; fields and programs York doesn’t have are listed last. <span data-gunit="pct">Universities with no students in 2012-13 have no % change, so they’re only in the # of heads view.</span><span data-gunit="heads" hidden>Peers combined isn’t plotted as heads, as its total would flatten the other lines; it’s in the table.</span> Hover a grey line to name the university; click a line or a table row to highlight it.</p>
        <div class="ux-card-head">
          <div class="ux-legend-static"><span class="ux-key"><i class="ux-sw" data-i="0"></i>York</span><span class="ux-key" data-gunit="pct"><i class="ux-sw" data-i="1"></i>Peers combined</span><span class="ux-key"><i class="ux-sw" data-muted></i>Each peer</span></div>
          <div class="ux-gunit" role="radiogroup" aria-label="Plot growth as"><label class="ux-gtoggle"><input type="radio" name="gunit-f" value="pct" checked> %</label><label class="ux-gtoggle"><input type="radio" name="gunit-f" value="heads"> # of heads</label></div>
        </div>
        <div class="ux-fpwrap">
          <div class="ux-fpcol"><p class="ux-fp-h">1. Field of study</p><div class="ux-glist ux-fplist" data-draw="fp-fields" data-source="totals peer_groups" role="listbox" aria-label="Fields of study"></div></div>
          <div class="ux-fpcol"><p class="ux-fp-h">2. Program</p><div class="ux-glist ux-fplist" data-draw="fp-progs" data-source="totals cip peer_groups" role="listbox" aria-label="Detailed programs"></div></div>
          <div class="ux-fpcol ux-fpmain">
            <div class="ux-fpblock ux-fpblock-chart">
              <div class="ux-ghead"><p class="ux-fp-h" data-draw="fp-title" data-source="totals cip peer_groups"></p><span class="ux-gmoves"><button class="ux-btn ux-gswap ux-fpswap" type="button" data-dir="up" title="Move this block up">↑ Move up</button><button class="ux-btn ux-gswap ux-fpswap" type="button" data-dir="down" title="Move this block down">↓ Move down</button></span></div>
              <div class="ux-chart ux-chart-big dash-skeleton" data-draw="fp-chart" data-source="totals cip peer_groups"></div>
            </div>
            <div class="ux-fpblock ux-fpblock-table">
            <div class="ux-ghead"><p class="ux-fp-h">By university</p><span class="ux-gmoves"><button class="ux-btn ux-gswap ux-fpswap" type="button" data-dir="up" title="Move this block up">↑ Move up</button><button class="ux-btn ux-gswap ux-fpswap" type="button" data-dir="down" title="Move this block down">↓ Move down</button></span></div>
            <div class="ux-scroll ux-scroll-short"><table class="ux-table ux-fp-table"><thead><tr><th class="ux-fp-th">University</th><th class="ux-num ux-fp-th" data-fp-col="base">2012-13</th><th class="ux-num ux-fp-th" data-fp-col="end">Selected year</th><th class="ux-num ux-fp-th">Change</th><th class="ux-num ux-fp-th">Change %</th></tr></thead><tbody data-draw="fp-rank" data-source="totals cip peer_groups"></tbody></table></div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="ux-page" data-page="ranking" id="ranking" hidden>
      <div class="ux-rank-controls">
        <div class="ux-tabs ux-rview-tabs" role="group" aria-label="Chart">
          <button class="ux-tab ux-rviewtab" data-rview="bars" aria-pressed="true">2D</button>
          <button class="ux-tab ux-rviewtab" data-rview="3d" aria-pressed="false">3D</button>
        </div>
        <div class="ux-tabs ux-rgroup" role="group" aria-label="Change since">
          <button class="ux-tab ux-metric" data-metric="change_base" aria-pressed="false">Since 2012-13</button>
          <button class="ux-tab ux-metric" data-metric="change_prev" aria-pressed="false">Previous year</button>
        </div>
        <div class="ux-tabs" role="group" aria-label="Show change as">
          <button class="ux-tab ux-runittab" data-runit="pct" aria-pressed="true">% change</button>
          <button class="ux-tab ux-runittab" data-runit="heads" aria-pressed="false" title="Change in heads" aria-label="Change in heads">Δ Heads</button>
        </div>
      </div>
      <div class="ux-card" id="rank-card" data-rview-panel="bars">
        <div class="ux-ghead"><h2>How York ranks against <span data-draw="sel-group">—</span>: <span data-draw="sel-metric">—</span></h2><span class="ux-gmoves"><button class="ux-btn ux-gswap ux-rcswap" type="button" data-dir="up" title="Move this chart up">↑ Move up</button><button class="ux-btn ux-gswap ux-rcswap" type="button" data-dir="down" title="Move this chart down">↓ Move down</button></span></div>
        <p class="ux-note">Selected year and study level. A › marks a bar cut short to keep the others readable.</p>
        <div class="ux-hbars dash-skeleton" data-draw="rank-bars" data-source="totals group_totals peer_groups"></div>
      </div>
      <div class="ux-card" id="rank3d-card" data-rview-panel="3d" hidden>
        <div class="ux-ghead"><h2><span data-draw="sel-metric">—</span> by year, in 3D</h2><span class="ux-gmoves"><button class="ux-btn ux-gswap ux-rcswap" type="button" data-dir="up" title="Move this chart up">↑ Move up</button><button class="ux-btn ux-gswap ux-rcswap" type="button" data-dir="down" title="Move this chart down">↓ Move down</button></span></div>
        <p class="ux-note">York and each member of <span data-draw="sel-group">—</span>, from the year you pick here to the Year filter, for the selected study level and filter. Drag the chart or use the arrow keys to rotate it; hover a bar for its figures and a dashed line at its height on the back walls. Bars rise from the 0 level, or drop below it for a fall. Bars further back start higher on the screen, so their tops can look taller than they are; compare them against the dashed line. Growth since 2012-13 starts in 2013-14. Each university has its own colour, matching its name; York is orange and in bold.</p>
        <div class="ux-3d-box dash-skeleton" data-draw="bars3d" data-source="totals peer_groups"></div>
      </div>
      <div class="ux-card" id="rankchg-card">
        <div class="ux-ghead"><h2>Change each year: York and <span data-draw="sel-group">—</span></h2><span class="ux-gmoves"><button class="ux-btn ux-gswap ux-rcswap" type="button" data-dir="up" title="Move this chart up">↑ Move up</button><button class="ux-btn ux-gswap ux-rcswap" type="button" data-dir="down" title="Move this chart down">↓ Move down</button></span></div>
        <div class="ux-rc-controls">
          <label class="ux-gtoggle ux-rcall"><input type="checkbox" name="rcall"> Show each university</label>
        </div>
        <p class="ux-note" data-draw="rc-note">—</p>
        <div class="ux-vbars dash-skeleton" data-draw="rank-change" data-source="totals group_totals peer_groups"></div>
        <div class="ux-legend-static" data-draw="rc-legend" data-source="peer_groups"></div>
      </div>
    </section>

    <section class="ux-page" data-page="institutions" id="institutions" hidden>
      <div class="ux-card" id="inst-card">
        <h2>Institutions in the comparison</h2>
        <p class="ux-note">Selected year and study level. York is highlighted.</p>
        <div class="ux-scroll ux-scroll-tall">
          <table class="ux-table ux-inst-table" id="table-inst" data-rows="inst-rows" data-source="totals peer_groups" data-row-key="slice">
            <thead><tr>
              <th data-field="institution"><button class="ux-sort" data-sort="institution">Institution</button></th>
              <th class="ux-num" data-field="headcount"><button class="ux-sort" data-sort="headcount">Headcount</button></th>
              <th class="ux-num ux-hide-narrow" data-field="change_prev"><button class="ux-sort" data-sort="change_prev">1 yr</button></th>
              <th class="ux-num" data-field="change_base"><button class="ux-sort" data-sort="change_base">Since 2012-13</button></th>
              <th class="ux-num" data-field="intl_share"><button class="ux-sort" data-sort="intl_share">Intl</button></th>
            </tr></thead>
            <tbody data-draw="inst-rows"></tbody>
          </table>
        </div>
      </div>
    </section>
{adv_sections}
    <section class="ux-page" data-page="forecast" id="forecast" hidden>
      <div class="ux-card" id="fc-card" data-fcard="chart">
        <div class="ux-ghead"><h2 data-draw="fc-title" data-source="totals peer_groups">Forecast</h2><span class="ux-gmoves"><button class="ux-btn ux-fmove" type="button" data-dir="-1" title="Move this card up">↑ Move up</button><button class="ux-btn ux-fmove" type="button" data-dir="1" title="Move this card down">↓ Move down</button></span></div>
        <div class="ux-fc-ctl">
          <div class="ux-fmeasure" role="radiogroup" aria-label="Students"><label class="ux-gtoggle"><input type="radio" name="fmeasure" value="total" checked> All students</label><label class="ux-gtoggle"><input type="radio" name="fmeasure" value="dom"> Domestic</label><label class="ux-gtoggle"><input type="radio" name="fmeasure" value="intl"> International</label></div>
          <label class="ux-gtoggle ux-fhold-l" style="display:none"><input type="checkbox" class="ux-fhold"> Hold international students at their latest level (study-permit cap scenario)</label>
        </div>
        <p class="ux-note">Solid lines are actual headcounts, dashed lines the forecast; the shaded band is the 80% range for the highlighted university (click a line, name or table row to pick another). Each university is forecast from its own history only, with domestic and international students forecast separately and added up. The model (a damped trend) can’t see policy changes, such as the 2024 cap on international study permits, or the recent fall in international numbers beyond what the trend shows. With 13 years of data, treat the forecast as “if recent trends continue”, not a prediction.</p>
        <div class="ux-chart ux-chart-big dash-skeleton" data-draw="fc-chart" data-source="totals group_totals peer_groups"></div>
      </div>
      <div class="ux-card" id="fc-table-card" data-fcard="table">
        <div class="ux-ghead"><h2>Forecast by university</h2><span class="ux-gmoves"><button class="ux-btn ux-fmove" type="button" data-dir="-1" title="Move this card up">↑ Move up</button><button class="ux-btn ux-fmove" type="button" data-dir="1" title="Move this card down">↓ Move down</button></span></div>
        <div class="ux-scroll dash-skeleton" data-draw="fc-table" data-source="totals group_totals peer_groups"></div>
      </div>
    </section>

    <section class="ux-page" data-page="mix gains table" id="breakdown" hidden>
      <div class="ux-break">
        <p class="ux-msg ux-field-off" hidden>The filters above (other than year, study level and comparison group) don’t apply to the breakdowns, which aren’t cross-tabulated. To see a field’s programs, open it in the Field of study tab.</p>
        <div class="ux-tabs" role="group" aria-label="Break down by">
{tabs}
        </div>
      </div>
{sections}
    </section>

  </div>
</div>
</div>
<script>
{calcs}
{js}
</script>
"""
# Two builds from the same page:
#   basic    -> repo-root docs/ (GitHub Pages): Overview, Growth, Ranking, Forecast
#   advanced -> advanced/site/ (git-ignored, for a separate repo later): every page, plus the pages in advanced/src
BASIC_PAGES = ["overview", "growth", "ranking", "forecast"]
ALL_PAGES = ["overview", "growth", "ranking", "institutions", "forecast"]
ROOT = os.path.dirname(HERE)
ADV = os.path.join(ROOT, "advanced", "src")


def strip_pages(h, keep):
    """Drops the nav buttons and page sections of pages not in keep (the hidden breakdown pages stay)."""
    import re
    for pg in re.findall(r'<section class="ux-page" data-page="([a-z]+)"', h):
        if pg in keep:
            continue
        h = re.sub(r'\n    <button class="ux-navlink" type="button" data-page="%s">[^<]*</button>' % pg, "", h)
        h = re.sub(r'\n    <section class="ux-page" data-page="%s".*?\n    </section>\n' % pg, "\n", h, flags=re.S)
    return h


basic_html = strip_pages(html.replace(adv_nav, "").replace(adv_sections, ""), BASIC_PAGES)
# Basic only (2026-12-05, user request): field and program lists drop the change figure after each name;
# the name itself is green when it grew, red when it dropped. The advanced site keeps the figures.
BASIC_CSS = """.ux-gli-v { display: none; }
.ux-gli.is-up .ux-gli-n { color: var(--color-ok); }
.ux-gli.is-down .ux-gli-n { color: var(--color-bad); }
.ux-gli.is-none.is-pup .ux-gli-n { color: var(--color-ok); }
.ux-gli.is-none.is-pdown .ux-gli-n { color: var(--color-bad); }"""
basic_html = basic_html.replace("\n</style>", "\n" + BASIC_CSS + "\n</style>", 1)
with open(os.path.join(OUT, "index.json"), "w", encoding="utf-8") as f:
    json.dump({"text": basic_html}, f, ensure_ascii=False)
writes.append(w("set", "files", "index.html", file_path=os.path.abspath(os.path.join(OUT, "index.json"))))
with open(os.path.join(OUT, "writes.json"), "w", encoding="utf-8") as f:
    json.dump(writes, f, ensure_ascii=False, indent=1)
print("page bytes:", len(basic_html.encode()), "writes:", len(writes))

import shutil
ids = ["status", "peer_groups", "medical", "stem", "stem_codes"] + [d for d, *_ in DIMS]
params = next(e["data"] for e in writes if e["collection"] == "dash" and e["doc_id"] == "params")


def write_site(site, h, pages, prm, title):
    """A static site: the page, a small runtime stand-in (site/dash.js), CSVs alongside."""
    os.makedirs(os.path.join(site, "data"), exist_ok=True)
    for i in ids:
        shutil.copyfile(os.path.join(HERE, "out", f"{i}.csv"), os.path.join(site, "data", f"{i}.csv"))
    for f in ["dash.js", "theme.css", "d3.min.js"]:
        shutil.copyfile(os.path.join(HERE, "site", f), os.path.join(site, f))
    open(os.path.join(site, ".nojekyll"), "w").close()
    body = h.replace('<meta name="dash-one-writer">\n', "")
    page = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="How York University's enrolment compares with other Ontario universities, 2012-13 to 2024-25.">
<link rel="stylesheet" href="theme.css">
<script src="d3.min.js"></script>
<script>
window.DASH_SOURCES = {json.dumps({i: f"data/{i}.csv" for i in ids})};
window.DASH_PARAMS = {json.dumps(prm)};
window.DASH_PAGES = {json.dumps(pages)};
window.DASH_BASIC = {'true' if pages == BASIC_PAGES else 'false'};
</script>
<script src="dash.js"></script>
</head>
<body>
<main class="site">
{body}
</main>
</body>
</html>
"""
    with open(os.path.join(site, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    print("site:", site, "pages:", ", ".join(pages))


write_site(os.path.join(ROOT, "docs"), basic_html, BASIC_PAGES, params, "York University vs Ontario Peers")

# Advanced: only when its source is here (advanced/src: advanced.js, advanced.css, sections.py).
if os.path.isdir(ADV):
    import importlib.util
    spec = importlib.util.spec_from_file_location("adv_sections", os.path.join(ADV, "sections.py"))
    adv = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(adv)
    a_css = open(os.path.join(ADV, "advanced.css"), encoding="utf-8").read()
    a_js = open(os.path.join(ADV, "advanced.js"), encoding="utf-8").read()
    h = html.replace(adv_nav, adv.NAV).replace(adv_sections, adv.SECTIONS)
    h = h.replace("\n</style>", "\n" + a_css + "\n</style>", 1)
    k = h.rindex("\n</script>")
    h = h[:k] + "\n" + a_js + h[k:]
    pages = ALL_PAGES[:4] + adv.PAGES + ALL_PAGES[4:]
    write_site(os.path.join(ROOT, "advanced", "site"), h, pages, {**params, **adv.PARAMS}, "York University vs Ontario Peers (advanced)")
