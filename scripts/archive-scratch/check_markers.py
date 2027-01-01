import re

with open('src/app/admin/page.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

start_marker = '{activeTab === "pricing" && ('
end_marker = '{/* =========================================================================\n          TAB: OFFICE MARKETPLACE MANAGER & MODERATION'

start_idx = content.find(start_marker)
end_idx = content.find(end_marker)

print(f"Start index: {start_idx}, End index: {end_idx}")
assert start_idx != -1, "start_marker not found"
assert end_idx != -1, "end_marker not found"

# Check what comes just before end_marker
prev_slice = content[end_idx-50:end_idx]
print(f"Slice before end_marker:\n{prev_slice}")
