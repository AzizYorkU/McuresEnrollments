"""STEM or not for each 6-digit CIP code in the data, by Statistics Canada's official
Variant of CIP Canada 2021 - STEM and BHASE groupings (data/statcan/cip2021_stem_bhase.csv).
Older CIP 2016 codes (used in the earlier years) are first moved to their 2021 code with
StatCan's CIP 2016 - CIP 2021 correspondence (data/statcan/cip2016_cip2021_correspondence.csv)."""
import os, re, pandas as pd

DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "statcan")

def _variant():
    v = pd.read_csv(os.path.join(DIR, "cip2021_stem_bhase.csv"), dtype=str, encoding="utf-8-sig")
    v.columns = [c.strip() for c in v.columns]
    code = v.Code.str.strip()
    par = dict(zip(code, v.Parent.fillna("").str.strip()))
    def root(c):
        while par.get(c): c = par[c]
        return c
    isc = v["Hierarchical structure"].str.strip() == "Class"
    stem = {c: root(c) == "a" for c in code[isc]}  # a = STEM, b = BHASE
    titles = {}
    for c, t in zip(code[isc], v["Class title"][isc]):
        titles.setdefault(_norm(t), set()).add(stem[c])
    return stem, {t: k.pop() for t, k in titles.items() if len(k) == 1}

def _norm(t):
    return re.sub(r"[^a-z0-9]+", " ", str(t).lower().replace("(", " ").split(" (")[0]).strip()

def _correspondence():
    c = pd.read_csv(os.path.join(DIR, "cip2016_cip2021_correspondence.csv"), dtype=str, encoding="utf-8-sig", header=None, skiprows=1)
    old, new = c[2].str.strip().str.rstrip("."), c[8].str.strip().str.rstrip(".")
    m = {}
    for o, n in zip(old, new):
        m.setdefault(o, n)  # a split keeps its first (main) destination
    return m

# Codes the data uses in earlier years that are in neither CIP 2021 nor the 2016-2021 correspondence (mostly US-style
# CIP 2010 codes) and whose title doesn't match a 2021 class: placed by where CIP 2021 put them.
OLD = {"51.16": False,   # nursing -> 51.38 Registered nursing (BHASE, health care)
       "60.": False,     # medical residency -> 61. (BHASE, health care)
       "30.2401": True,  # neuroscience -> 26.1501 (STEM)
       "23.11": False,   # technical and business writing -> 23.13 (BHASE)
       "42.0201": False, "42.2601": False}  # clinical, forensic psychology -> 42.28 (BHASE)

def classify(cats):
    """cats: '<code> <title>' strings. dict cat -> True (STEM) / False (BHASE) / None (not classifiable, e.g. 89 not reported)."""
    (stem, by_title), corr = _variant(), _correspondence()
    by4, by2 = {}, {}
    for c, s in stem.items():
        by4.setdefault(c[:5], []).append(s)
        by2.setdefault(c[:2], set()).add(s)
    out = {}
    for cat in cats:
        code, _, title = cat.partition(" ")
        c = code
        if c not in stem and c in corr:  # class-level change
            c = corr[c]
        if c not in stem and c[:5] in corr:  # whole subseries moved (e.g. 51.16 nursing -> 51.38)
            c = corr[c[:5]] + c[5:]
        old = next((v for k, v in OLD.items() if code.startswith(k)), None)
        if c in stem:
            out[cat] = stem[c]
        elif _norm(title) in by_title:
            out[cat] = by_title[_norm(title)]
        elif old is not None:
            out[cat] = old
        elif c[:5] in by4:  # unknown class: follow its subseries when the subseries is all one kind
            k = set(by4[c[:5]])
            out[cat] = k.pop() if len(k) == 1 else None
        elif len(by2.get(c[:2], ())) == 1:  # series-level code (e.g. "26."): its series when the series is all one kind
            out[cat] = next(iter(by2[c[:2]]))
        else:
            out[cat] = None
    return out

if __name__ == "__main__":
    import sys
    cip = pd.read_csv(sys.argv[1])
    cip = cip[cip.slice.str.contains(r"\|All levels\|")]
    m = classify(cip.category.unique())
    cip["s"] = cip.category.map(m)
    u = cip[cip.s.isna()].groupby("category").headcount.sum().sort_values(ascending=False)
    print("unclassified heads by code (all years, incl. All institutions):"); print(u.head(25).to_string())
    print("total unclassified share:", round(u.sum() / cip.headcount.sum() * 100, 2), "%")
    cip[["inst", "lv", "year"]] = cip.slice.str.split("|", expand=True)
    t = cip.assign(st=cip.headcount * cip.s.fillna(False).astype(bool)).groupby(["inst", "year"])[["st", "headcount"]].sum()
    t = (100 * t.st / t.headcount).round(1).unstack()
    print(t[["2012-2013", "2016-2017", "2020-2021", "2023-2024", "2024-2025"]].sort_values("2024-2025").to_string())
