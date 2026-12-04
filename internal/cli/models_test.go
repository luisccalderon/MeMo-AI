package cli

import (
	"bufio"
	"bytes"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/luisccalderon/MeMo-AI/internal/detect"
	"github.com/luisccalderon/MeMo-AI/internal/state"
	"github.com/luisccalderon/MeMo-AI/internal/term"
)

func scriptedUI(lines ...string) *term.UI {
	input := strings.Join(lines, "\n") + "\n"
	return &term.UI{In: bufio.NewReader(strings.NewReader(input)), Out: &bytes.Buffer{}, Lang: "en"}
}

func testCatalog() catalog {
	return newCatalog(
		[]detect.LocalModel{{Provider: "ollama", ID: "qwen3:8b", Detail: "8B"}},
		[]string{"openai/gpt-5", "claude-agent/opus", "claude-agent/sonnet"},
	)
}

func TestCatalogGroupsByProvider(t *testing.T) {
	cat := testCatalog()
	if want := []string{"claude-agent", "ollama", "openai"}; !reflect.DeepEqual(cat.providers, want) {
		t.Fatalf("providers = %v", cat.providers)
	}
	if want := []string{"claude-agent/opus", "claude-agent/sonnet"}; !reflect.DeepEqual(cat.models["claude-agent"], want) {
		t.Fatalf("claude models = %v", cat.models["claude-agent"])
	}
	if cat.detail["ollama/qwen3:8b"] != "8B" {
		t.Fatalf("local detail lost: %v", cat.detail)
	}
}

func TestPickModelProviderThenModel(t *testing.T) {
	// Providers: 1 claude-agent, 2 ollama, 3 openai, 4 manual, 5 inherit.
	ui := scriptedUI("1", "2")
	got, err := pickModel(ui, testCatalog(), "Primary model", "", "", "en")
	if err != nil || got != "claude-agent/sonnet" {
		t.Fatalf("got %q, err = %v", got, err)
	}
}

func TestIsModelAlias(t *testing.T) {
	models := []string{"claude-agent/opus", "claude-agent/claude-opus-5", "claude-agent/sonnet"}
	if !isModelAlias("claude-agent/opus", models) {
		t.Fatal("opus should be recognized beside its versioned sibling")
	}
	if isModelAlias("claude-agent/claude-opus-5", models) {
		t.Fatal("versioned ID is not an alias")
	}
	if isModelAlias("openrouter/auto", []string{"openrouter/auto", "openrouter/gpt-5"}) {
		t.Fatal("unrelated digitless ID is not an alias")
	}
	if isModelAlias("claude-agent/opus", []string{"other/claude-opus-5"}) {
		t.Fatal("a versioned model from another provider is not a sibling")
	}
}

func TestPickModelLabelsAlias(t *testing.T) {
	cat := newCatalog(nil, []string{"claude-agent/opus", "claude-agent/claude-opus-5"})
	ui := scriptedUI("1", "1")
	got, err := pickModel(ui, cat, "Primary model", "", "", "en")
	if err != nil || got != "claude-agent/opus" {
		t.Fatalf("got %q, err = %v", got, err)
	}
	if output := ui.Out.(*bytes.Buffer).String(); !strings.Contains(output, "alias · always the latest version") {
		t.Fatalf("alias description missing from model menu: %s", output)
	}
}

func TestPickModelBackAndInherit(t *testing.T) {
	// openai -> back (option 2) -> inherit (option 5).
	ui := scriptedUI("3", "2", "5")
	got, _ := pickModel(ui, testCatalog(), "Primary model", "", "", "en")
	if got != "" {
		t.Fatalf("got %q, want inherit", got)
	}
}

func TestPickModelKeepsCurrentByDefault(t *testing.T) {
	ui := scriptedUI("")
	got, _ := pickModel(ui, testCatalog(), "Primary model", "anthropic/old", "", "en")
	if got != "anthropic/old" {
		t.Fatalf("got %q", got)
	}
}

func TestChooseSubagentModelsPerSubagent(t *testing.T) {
	subs := []string{"memo-explorer", "memo-writer"}
	// Mode 3 (per subagent). Explorer: provider 3 (openai), model 1.
	// Writer: Enter keeps the default, the primary model listed as current.
	ui := scriptedUI("3", "3", "1", "")
	all, each := chooseSubagentModels(ui, testCatalog(), &state.State{}, "claude-agent/opus", subs, "en")
	want := map[string]string{"memo-explorer": "openai/gpt-5", "memo-writer": "claude-agent/opus"}
	if all != "" || !reflect.DeepEqual(each, want) {
		t.Fatalf("all = %q, per-subagent = %v, want %v", all, each, want)
	}
}

func TestChooseSubagentModelsSame(t *testing.T) {
	ui := scriptedUI("2", "3", "1")
	all, each := chooseSubagentModels(ui, testCatalog(), &state.State{}, "", []string{"memo-explorer", "memo-writer"}, "en")
	if all != "openai/gpt-5" || each != nil {
		t.Fatalf("all = %q, each = %v", all, each)
	}
}

func TestChooseSubagentModelsInheritDefault(t *testing.T) {
	ui := scriptedUI("")
	all, each := chooseSubagentModels(ui, testCatalog(), &state.State{}, "claude-agent/opus", []string{"memo-writer"}, "en")
	if all != "" || each != nil {
		t.Fatalf("all = %q, each = %v", all, each)
	}
}

func TestEnsureAccountsLoginThenContinue(t *testing.T) {
	calls := 0
	list := func() []string {
		calls++
		if calls == 1 {
			return []string{"claude-agent/opus"}
		}
		return []string{"claude-agent/opus", "openai/gpt-5"}
	}
	logins := 0
	login := func(string) error { logins++; return nil }
	ui := scriptedUI("2", "1")
	refs, ok := ensureAccounts(ui, detect.Environment{OpenCodePath: "/bin/opencode"}, "en", list, login)
	if !ok || logins != 1 || len(refs) != 2 {
		t.Fatalf("ok = %v, logins = %d, refs = %v", ok, logins, refs)
	}
}

func TestEnsureAccountsDefaultsToLoginWhenEmpty(t *testing.T) {
	logins := 0
	login := func(string) error { logins++; return errors.New("cancelled") }
	// Enter (default = login, which fails), then quit.
	ui := scriptedUI("", "3")
	_, ok := ensureAccounts(ui, detect.Environment{OpenCodePath: "/bin/opencode"}, "en", func() []string { return nil }, login)
	if ok || logins != 1 {
		t.Fatalf("ok = %v, logins = %d", ok, logins)
	}
}

func TestEnsureAccountsSkipsWithoutOpenCode(t *testing.T) {
	ui := scriptedUI()
	_, ok := ensureAccounts(ui, detect.Environment{}, "en", func() []string { t.Fatal("listed"); return nil }, nil)
	if !ok {
		t.Fatal("should continue when OpenCode is missing")
	}
}
