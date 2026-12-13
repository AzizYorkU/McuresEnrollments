"""Data for the "York at a glance" page (docs/glance.html): York and the other top 5 Ontario universities.

Students: scripts/out (status = totals, cip = fields and programs, stem_codes = STEM list).
Resources: StatCan UCASS full-time faculty, COFO salaries, COU space inventory (data/cou_space), York OIPA / Fact Book staff.
Writes scripts/out/glance.json, which gen_glance.py inlines into the page.
Run from the repo root: python scripts/glance_data.py
"""
import json
import pandas as pd
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "scripts/out"
ENT = ["York", "Toronto", "Western", "Ottawa", "Waterloo", "All institutions"]
LEVELS = ["All levels", "Undergraduate", "Graduate"]


def split(df):
    df[["inst", "level", "year"]] = df.slice.str.split("|", expand=True)
    return df[df.inst.isin(ENT)]


st = split(pd.read_csv(OUT / "status.csv"))
cip = split(pd.read_csv(OUT / "cip.csv"))
YEARS = sorted(st.year.unique())
stem_codes = set(pd.read_csv(OUT / "stem_codes.csv").category.str[:7])
cip["code"] = cip.category.str[:7]
cip["name"] = cip.category.str[8:]
cip["c2"] = cip.code.str[:2]
cip["stem"] = cip.code.isin(stem_codes)
c2names = pd.read_csv(OUT / "cip2.csv").category.drop_duplicates()
c2names = {c[:2]: c[3:] for c in c2names}


def series(df, key):
    """{key value: {level: {entity: [per year]}}} with empty entities left out."""
    g = df.groupby([key, "level", "inst", "year"]).headcount.sum()
    out = {}
    for (k, lv, inst), s in g.groupby(level=[0, 1, 2]):
        arr = [int(s.get((k, lv, inst, y), 0)) for y in YEARS]
        if any(arr):
            out.setdefault(k, {}).setdefault(lv, {})[inst] = arr
    return out


tot = series(st.assign(k="all"), "k")["all"]
stem = series(cip[cip.stem].assign(k="s"), "k")["s"]
# Keep fields and programs where York has (had) students: this page is about York.
york_codes = set(cip[(cip.inst == "York") & (cip.headcount > 0)].code)
cy = cip[cip.code.isin(york_codes)]
york_c2 = {c[:2] for c in york_codes}
cf = cip[cip.c2.isin(york_c2)]  # fields York teaches, counting every program in them at each university
fields = series(cf, "c2")
fields_stem = series(cf[cf.stem], "c2")
progs = series(cy, "code")
prog_meta = cy.drop_duplicates("code").set_index("code")[["name", "c2", "stem"]]
prog_meta = {c: [r["name"], r["c2"], bool(r["stem"])] for c, r in prog_meta.iterrows()}
field_meta = {c: [c2names.get(c, c), bool(cf[cf.c2 == c].stem.any()), bool((~cf[cf.c2 == c].stem).any())]
              for c in sorted(fields)}

# ---------------- resources ----------------
NAMES = {"York": "York University", "Toronto": "University of Toronto", "Western": "Western University",
         "Ottawa": "University of Ottawa", "Waterloo": "University of Waterloo"}
UC_NAMES = {"York": "York University", "Toronto": "University of Toronto - Excluding medical and dental",
            "Western": "University of Western Ontario - Excluding medical and dental",
            "Ottawa": "University of Ottawa - Excluding medical and dental", "Waterloo": "University of Waterloo"}
FY = list(range(2012, 2025))  # 2012 = 2012-13

uc = pd.read_csv(ROOT / "data/ucass_ontario_fulltime_faculty.csv")
uc = uc[(uc["rank"] == "All ranks combined (including deans)") & (uc.statistic == "Total teaching staff")]
uc["y"] = uc.year.str[:4].astype(int)
faculty = {}
for k, n in UC_NAMES.items():
    s = uc[uc.institution == n].set_index("y").value
    faculty[k] = [None if pd.isna(s.get(y)) else int(s.get(y)) for y in FY]

co = pd.read_csv(ROOT / "data/cofo_ontario_salaries_by_category.csv")
co = co[co.function == "Total"]
co["y"] = co.year.str[:4].astype(int)
# Ontario CPI, all items (StatCan 18-10-0005-01); fiscal year ~ mean of its two calendar years
cpi = {2012: 121.8, 2013: 123.0, 2014: 125.9, 2015: 127.4, 2016: 129.7, 2017: 131.9, 2018: 135.0,
       2019: 137.5, 2020: 138.4, 2021: 143.2, 2022: 152.9, 2023: 158.7, 2024: 162.5, 2025: 165.6}
defl = {y: (cpi[y] + cpi[y + 1]) / 2 / ((cpi[2024] + cpi[2025]) / 2) for y in FY}  # 2024-25 dollars
ACA = ["ft_faculty", "pt_faculty", "other_instr_ft", "other_instr_pt"]
SUP = ["support_ft", "support_pt"]
salaries = {}
for k, n in NAMES.items():
    p = co[co.institution == n].pivot_table(index="y", columns="category", values="value_thousands", aggfunc="sum")
    salaries[k] = {
        "academic": [round(p.loc[y, ACA].sum() / defl[y] / 1000, 1) if y in p.index else None for y in FY],
        "support": [round(p.loc[y, SUP].sum() / defl[y] / 1000, 1) if y in p.index else None for y in FY],
        "nominal_total": [round(p.loc[y, ACA + SUP].sum() / 1000, 1) if y in p.index else None for y in FY],
    }

# COU Inventory of Physical Facilities, Table 1 / 15 "Inventory of University Space", gross square metres, Nov 1.
space = {  # year of the Nov 1 snapshot -> gross m2 (campuses summed)
    "York": {2013: 771893.31 + 46866.95, 2016: 765349.70 + 46866.05, 2019: 832399.18 + 50230.53, 2022: 847573.92 + 46916.17},
    "Toronto": {2013: 1372305.97 + 185551.86 + 129989.40, 2016: 1395750.52 + 197176.86 + 172275.04,
                2019: 1384353.60 + 218336.39 + 186035.05, 2022: 1440173.92 + 219052.44 + 185300.20},
    "Western": {2013: 869960.45, 2016: 900854.33, 2019: 946779.40, 2022: 946904.65},
    "Ottawa": {2013: 594246.32, 2016: 678964.66, 2019: 755778.79, 2022: 803860.90},
    "Waterloo": {2013: 745196.31, 2016: 840723.96, 2019: 889505.61, 2022: 879537.00},
}
space = {k: {str(y): round(v) for y, v in d.items()} for k, d in space.items()}

# York-only headcounts (methods change across the gaps; see presentation/staff_charts.py and data/york_oipa/README.md)
york_staff = {
    "contract_faculty": {2012: 1616, 2013: 1774, 2014: 1663, 2018: 1872, 2019: 1917, 2020: 1799, 2021: 1948,
                         2022: 2115, 2023: 2068, 2024: 2232},
    "admin_staff": {2012: 2014, 2013: 2244, 2014: 2225, 2021: 2605, 2022: 2699, 2023: 2802, 2024: 2755},
}

data = {"years": YEARS, "entities": ENT, "levels": LEVELS, "tot": tot, "stem": stem,
        "fields": fields, "fields_stem": fields_stem, "field_meta": field_meta, "progs": progs, "prog_meta": prog_meta,
        "res": {"fy": FY, "faculty": faculty, "salaries": salaries, "space": space, "york_staff": york_staff}}
(OUT / "glance.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
print("glance.json", round((OUT / "glance.json").stat().st_size / 1024), "KB,", len(fields), "fields,", len(progs), "programs")

# quick facts for the write-up
def pc(a, b): return f"{(b / a - 1) * 100:+.1f}%"
for k in ENT:
    a = tot["All levels"][k]
    print(f"{k:16s} {a[0]:>7,} -> {a[-1]:>7,} {pc(a[0], a[-1])}")
on = tot["All levels"]["All institutions"]
y = tot["All levels"]["York"]
print("York share", round(y[0] / on[0] * 100, 2), "->", round(y[-1] / on[-1] * 100, 2),
      "| at 2012 share York would have", round(y[0] / on[0] * on[-1]))
for k in NAMES:
    f, s, sp = faculty[k], salaries[k], space[k]
    print(k, "faculty", f[0], "->", f[-1], pc(f[0], f[-1]), "| aca sal", pc(s["academic"][0], s["academic"][-1]),
          "| sup sal", pc(s["support"][0], s["support"][-1]), "| space 2013-2022", pc(sp["2013"], sp["2022"]))
