"""Are the App Store listing's fields within Apple's limits? (Keywords: in bytes, and none that the name has already.)"""
import pathlib, re
s = (pathlib.Path(__file__).parent / "listing.md").read_text()
bad = 0
fields = {}
for name, limit, text in re.findall(r"^## (.+?) \((\d+)\)\n(.*?)(?=\n## )", s, re.S | re.M):
    text = fields[name] = text.strip()
    n = len(text.encode()) if name == "Keywords" else len(text)
    bad += n > int(limit)
    print(f"{'TOO LONG' if n > int(limit) else 'ok':8} {n:4} of {limit:4}  {name}")
words = set(re.findall(r"\w+", (fields["Name"] + " " + fields["Subtitle"]).lower()))
twice = [k for k in fields["Keywords"].split(",") if k in words]
if twice: print("keywords the name or subtitle has already:", ", ".join(twice))
raise SystemExit(bool(bad or twice))
