import subprocess

# 1. Get original content from c688cba
content = subprocess.check_output(['git', 'show', 'c688cba:src/components/rent-roll/PropertyHierarchyModal.tsx'], encoding='utf-8')

# 2. Apply the 3 good fixes to content
fix1_old = """      if (hasDraftData && draft) {
        if (draft.activeTab) setActiveTabState(draft.activeTab);"""

fix1_new = """      if (hasDraftData && draft) {
        if (!initialTab || initialTab === "property") {
          if (draft.activeTab) setActiveTabState(draft.activeTab);
        } else {
          setActiveTabState(initialTab);
        }"""

assert fix1_old in content, "fix1 not found"
content = content.replace(fix1_old, fix1_new, 1)

fix2_old = """  const handleModalClose = () => {"""
fix2_new = """  // Ensure unmounting (module switch, tab navigation) marks draft as closed
  useEffect(() => {
    return () => {
      setWizardDraftOpen(false);
    };
  }, []);

  const handleModalClose = () => {"""

assert fix2_old in content, "fix2 not found"
content = content.replace(fix2_old, fix2_new, 1)

fix3_old = """      const nextEmail =
        d.tenantEmail ||
        prev.email ||
        (nextOccupant
          ? `${nextOccupant.toLowerCase().replace(/[^a-z0-9]/g, "")}@corp.com`
          : prev.email);"""

fix3_new = """      const nextEmail = d.tenantEmail || prev.email || "";"""

assert fix3_old in content, "fix3 not found"
content = content.replace(fix3_old, fix3_new, 1)

with open('src/components/rent-roll/PropertyHierarchyModal.tsx', 'w', encoding='utf-8') as f:
    f.write(content)

print(f"Successfully restored full PropertyHierarchyModal.tsx: {len(content.splitlines())} lines written.")
