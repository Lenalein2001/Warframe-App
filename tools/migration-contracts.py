"""Check preserved interface and route contracts without the retired backend."""
import hashlib, json, pathlib, re
root = pathlib.Path(__file__).resolve().parents[1]
manifest = json.loads((root / 'tests/ui-contracts.json').read_text(encoding='utf-8'))

# Valid UTF-8 can still contain text that was decoded incorrectly and saved again.
broken_text = re.compile(r'[\u0080-\u009f\ufffd]|[\u00c2\u00c3][\u00a0-\u00bf]|\u00e2[\u20ac\u2020]|\u00f0\u0178')
ui_text = [p for p in (root / 'web').rglob('*') if p.suffix in {'.html', '.js', '.mjs', '.css'}]
ui_text.extend((root / 'src').glob('*/*.cs'))
ui_text.extend((root / 'docs').rglob('*.md'))
ui_text.append(root / 'README.md')
errors = [f'{path.relative_to(root)}:{number}' for path in sorted(ui_text)
          for number, line in enumerate(path.read_text(encoding='utf-8').split('\n'), 1)
          if broken_text.search(line)]
assert not errors, 'Corrupted display text in ' + ', '.join(errors)
def digest(path):
    data = path.read_bytes()
    if path.suffix in {'.js','.mjs','.css','.html','.txt'}: data = data.replace(b'\r\n', b'\n')
    return hashlib.sha256(data).hexdigest()
actual = {p.relative_to(root).as_posix(): digest(p) for p in sorted((root/'web').rglob('*')) if p.is_file()}
assert actual == manifest['web'], 'Preserved frontend changed; review the contract.'
s = (root/'src/Services/CompanionRuntime.cs').read_text(encoding='utf-8')
g = s[s.index('public JsonNode Get('):s.index('public async Task<JsonNode> Post(')]
p = s[s.index('public async Task<JsonNode> Post('):]
routes = {'GET': set(re.findall(r'"([a-z/-]+)"\s*=>',g)) | set(re.findall(r'path == "([a-z/-]+)"',g)) | {'art'}, 'POST': set(re.findall(r'case "([a-z/-]+)":',p))}
for method, handlers in routes.items():
    expected = set(manifest['routes'][method])
    missing = expected - handlers
    assert not missing, f'Missing {method} handlers: {sorted(missing)}'
    unlisted = handlers - expected
    assert not unlisted, f'Unlisted {method} handlers: {sorted(unlisted)}'
assert not list((root/'src').rglob('*.rs')), 'Retired source still present.'
print(f'Preserved {len(actual)} frontend files and {sum(map(len,manifest["routes"].values()))} API routes.')
