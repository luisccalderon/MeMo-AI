package install

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/luisccalderon/MeMo-AI/internal/config"
	"github.com/luisccalderon/MeMo-AI/internal/opencode"
	"github.com/luisccalderon/MeMo-AI/internal/state"
)

func testPaths(t *testing.T) opencode.Paths {
	t.Helper()
	root := t.TempDir()
	return opencode.Paths{
		ConfigDir:   root,
		ConfigFile:  filepath.Join(root, "opencode.json"),
		AgentsDir:   filepath.Join(root, "agents"),
		SkillsDir:   filepath.Join(root, "skills"),
		CommandsDir: filepath.Join(root, "commands"),
		PluginsDir:  filepath.Join(root, "plugins"),
		PluginDir:   filepath.Join(root, "plugins", "memo-ai"),
		MemoDir:     filepath.Join(root, "memo-ai"),
		StateFile:   filepath.Join(root, "memo-ai", "state.json"),
		BackupDir:   filepath.Join(root, "memo-ai", "backups"),
	}
}

func options() Options {
	return Options{
		Lang:          "en",
		PrimaryAgent:  "memo-orchestrator",
		PrimaryModel:  "ollama/qwen3:8b",
		SubagentModel: "",
		Subagents:     append([]string(nil), MemoSubagents...),
		EnableEngram:  true,
		EngramPath:    "/usr/bin/engram",
		InstallPlugin: true,
	}
}

func TestInstallWritesStackAndConfig(t *testing.T) {
	paths := testPaths(t)
	res, err := Run(paths, options())
	if err != nil {
		t.Fatal(err)
	}
	if res.ConfigPath != paths.ConfigFile {
		t.Fatalf("config path = %s", res.ConfigPath)
	}
	for _, file := range []string{
		filepath.Join(paths.AgentsDir, "memo-orchestrator.md"),
		filepath.Join(paths.SkillsDir, "memo-memory", "SKILL.md"),
		filepath.Join(paths.CommandsDir, "memo.md"),
		filepath.Join(paths.PluginDir, "tui.tsx"),
		paths.StateFile,
	} {
		if !opencode.Exists(file) {
			t.Errorf("missing %s", file)
		}
	}

	doc, err := config.Load(paths.ConfigFile)
	if err != nil {
		t.Fatal(err)
	}
	if got := config.GetString(doc.Data, "default_agent"); got != "memo-orchestrator" {
		t.Errorf("default_agent = %q", got)
	}
	if got := config.GetString(doc.Data, "model"); got != "ollama/qwen3:8b" {
		t.Errorf("model = %q", got)
	}
	if got := config.GetString(doc.Data, "mcp", "servers", "engram", "type"); got != "local" {
		t.Errorf("engram type = %q", got)
	}
	if got, ok := config.Get(doc.Data, "experimental", "subagent_depth"); !ok || got != float64(1) {
		t.Errorf("subagent_depth = %v, ok = %v", got, ok)
	}
	allowed := permissionEffects(t, doc, "memo-orchestrator")
	if allowed["*"] != "deny" {
		t.Errorf("wildcard subagent effect = %q", allowed["*"])
	}
	for _, name := range MemoSubagents {
		if allowed[name] != "allow" {
			t.Errorf("%s effect = %q", name, allowed[name])
		}
	}

	st, err := state.Load(paths.StateFile)
	if err != nil {
		t.Fatal(err)
	}
	if st.PrimaryAgent != "memo-orchestrator" || st.PrimaryModel != "ollama/qwen3:8b" {
		t.Errorf("unexpected state: %#v", st)
	}
	if !st.EngramMCP || !st.Plugin || len(st.Files) < 15 {
		t.Errorf("unexpected state flags/files: %#v", st)
	}
}

func TestInstallIsIdempotent(t *testing.T) {
	paths := testPaths(t)
	if _, err := Run(paths, options()); err != nil {
		t.Fatal(err)
	}
	first, err := os.ReadFile(paths.StateFile)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Run(paths, options()); err != nil {
		t.Fatal(err)
	}
	second, err := os.ReadFile(paths.StateFile)
	if err != nil {
		t.Fatal(err)
	}
	if string(first) == string(second) {
		t.Fatal("state timestamps should change on re-run")
	}
	backups, err := os.ReadDir(paths.BackupDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(backups) > 1 {
		t.Fatalf("expected one backup directory, got %d", len(backups))
	}
}

func TestInstallDisablesSubagentsAndPlugin(t *testing.T) {
	paths := testPaths(t)
	opts := options()
	opts.Subagents = nil
	opts.InstallPlugin = false
	if _, err := Run(paths, opts); err != nil {
		t.Fatal(err)
	}
	doc, err := config.Load(paths.ConfigFile)
	if err != nil {
		t.Fatal(err)
	}
	allowed := permissionEffects(t, doc, "memo-orchestrator")
	if allowed["*"] != "deny" {
		t.Errorf("wildcard effect = %q", allowed["*"])
	}
	for _, name := range MemoSubagents {
		if _, ok := allowed[name]; ok {
			t.Errorf("unexpected allow rule for %s", name)
		}
	}
	if opencode.Exists(filepath.Join(paths.PluginDir, "tui.tsx")) {
		t.Error("plugin should not be installed")
	}
	st, err := state.Load(paths.StateFile)
	if err != nil {
		t.Fatal(err)
	}
	for _, record := range st.Files {
		if record.Kind == "plugin" {
			t.Errorf("plugin file still recorded: %s", record.Path)
		}
	}
}

func TestDryRunWritesNothing(t *testing.T) {
	paths := testPaths(t)
	opts := options()
	opts.DryRun = true
	res, err := Run(paths, opts)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Writes) == 0 {
		t.Fatal("dry run should report planned writes")
	}
	if opencode.Exists(paths.ConfigFile) || opencode.Exists(paths.StateFile) {
		t.Fatal("dry run wrote files")
	}
	if opencode.Exists(filepath.Join(paths.AgentsDir, "memo-orchestrator.md")) {
		t.Fatal("dry run wrote agent files")
	}
}

func permissionEffects(t *testing.T, doc *config.Document, agent string) map[string]string {
	t.Helper()
	value, ok := config.Get(doc.Data, "agents", agent, "permissions")
	if !ok {
		t.Fatalf("missing permissions for %s", agent)
	}
	rules, ok := value.([]any)
	if !ok {
		t.Fatalf("permissions for %s are not an array", agent)
	}
	out := map[string]string{}
	for _, rule := range rules {
		m, ok := rule.(map[string]any)
		if !ok {
			continue
		}
		action, _ := m["action"].(string)
		if action != "subagent" {
			continue
		}
		resource, _ := m["resource"].(string)
		effect, _ := m["effect"].(string)
		out[resource] = effect
	}
	return out
}

func editEffect(t *testing.T, doc *config.Document, agent string) string {
	t.Helper()
	value, _ := config.Get(doc.Data, "agents", agent, "permissions")
	rules, _ := value.([]any)
	effect := ""
	count := 0
	for _, rule := range rules {
		m, ok := rule.(map[string]any)
		if !ok || m["action"] != "edit" || m["resource"] != "*" {
			continue
		}
		effect, _ = m["effect"].(string)
		count++
	}
	if count > 1 {
		t.Fatalf("%s has %d edit rules, want at most one", agent, count)
	}
	return effect
}

func loadDoc(t *testing.T, paths opencode.Paths) *config.Document {
	t.Helper()
	doc, err := config.Load(paths.ConfigFile)
	if err != nil {
		t.Fatal(err)
	}
	return doc
}

func TestOrchestratorEditLockedWhenWriterEnabled(t *testing.T) {
	paths := testPaths(t)
	if _, err := Run(paths, options()); err != nil {
		t.Fatal(err)
	}
	if got := editEffect(t, loadDoc(t, paths), "memo-orchestrator"); got != "deny" {
		t.Fatalf("edit effect = %q, want deny", got)
	}
	// Re-running must not duplicate the rule.
	if _, err := Run(paths, options()); err != nil {
		t.Fatal(err)
	}
	editEffect(t, loadDoc(t, paths), "memo-orchestrator")
}

func TestOrchestratorEditsWithoutWriter(t *testing.T) {
	paths := testPaths(t)
	if _, err := Run(paths, options()); err != nil {
		t.Fatal(err)
	}
	opts := options()
	opts.Subagents = []string{"memo-explorer", "memo-reviewer"}
	if _, err := Run(paths, opts); err != nil {
		t.Fatal(err)
	}
	if got := editEffect(t, loadDoc(t, paths), "memo-orchestrator"); got != "" {
		t.Fatalf("edit effect = %q, want no rule without memo-writer", got)
	}
	opts.Subagents = nil
	if _, err := Run(paths, opts); err != nil {
		t.Fatal(err)
	}
	if got := editEffect(t, loadDoc(t, paths), "memo-orchestrator"); got != "" {
		t.Fatalf("edit effect = %q, want no rule without subagents", got)
	}
}

func TestEditLockOnlyAppliesToOrchestrator(t *testing.T) {
	paths := testPaths(t)
	opts := options()
	opts.PrimaryAgent = "build"
	if _, err := Run(paths, opts); err != nil {
		t.Fatal(err)
	}
	doc := loadDoc(t, paths)
	if got := editEffect(t, doc, "build"); got != "" {
		t.Fatalf("build edit effect = %q, want untouched", got)
	}
	if got := editEffect(t, doc, "memo-orchestrator"); got != "deny" {
		t.Fatalf("orchestrator edit effect = %q, want deny", got)
	}
}

func TestPerSubagentModels(t *testing.T) {
	paths := testPaths(t)
	opts := options()
	opts.PrimaryModel = "claude-agent/opus"
	opts.SubagentModel = "openai/gpt-5"
	opts.SubagentModels = map[string]string{"memo-reviewer": "claude-agent/sonnet"}
	if _, err := Run(paths, opts); err != nil {
		t.Fatal(err)
	}
	doc := loadDoc(t, paths)
	want := map[string]string{
		"memo-explorer": "openai/gpt-5",
		"memo-writer":   "openai/gpt-5",
		"memo-reviewer": "claude-agent/sonnet",
		"memo-curator":  "openai/gpt-5",
	}
	for name, model := range want {
		if got := config.GetString(doc.Data, "agents", name, "model"); got != model {
			t.Errorf("%s model = %q, want %q", name, got, model)
		}
	}
	if got := config.GetString(doc.Data, "agents", "memo-orchestrator", "model"); got != "claude-agent/opus" {
		t.Errorf("orchestrator model = %q", got)
	}
	st, err := state.Load(paths.StateFile)
	if err != nil {
		t.Fatal(err)
	}
	if st.SubagentModels["memo-reviewer"] != "claude-agent/sonnet" || st.SubagentModel != "openai/gpt-5" {
		t.Errorf("state = %#v / %q", st.SubagentModels, st.SubagentModel)
	}
}

// Previous behavior: a single --subagent-model still applies to every subagent.
func TestSingleSubagentModelUnchanged(t *testing.T) {
	paths := testPaths(t)
	opts := options()
	opts.SubagentModel = "openai/gpt-5"
	if _, err := Run(paths, opts); err != nil {
		t.Fatal(err)
	}
	doc := loadDoc(t, paths)
	for _, name := range MemoSubagents {
		if got := config.GetString(doc.Data, "agents", name, "model"); got != "openai/gpt-5" {
			t.Errorf("%s model = %q", name, got)
		}
	}
}
