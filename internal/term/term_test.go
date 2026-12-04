package term

import (
	"bufio"
	"bytes"
	"errors"
	"reflect"
	"strings"
	"testing"
)

const (
	up    = "\x1b[A"
	down  = "\x1b[B"
	enter = "\r"
)

func interactiveUI(input string) (*UI, *bytes.Buffer, *bool) {
	out := &bytes.Buffer{}
	restored := false
	ui := &UI{
		In:          bufio.NewReader(strings.NewReader(input)),
		Out:         out,
		Lang:        "en",
		Interactive: true,
		raw:         func() (func(), error) { return func() { restored = true }, nil },
		width:       func() int { return 80 },
	}
	return ui, out, &restored
}

func lineUI(input string) *UI {
	return &UI{In: bufio.NewReader(strings.NewReader(input)), Out: &bytes.Buffer{}, Lang: "en"}
}

func opts(n int) []Option {
	out := make([]Option, n)
	for i := range out {
		out[i] = Option{Label: string(rune('a' + i)), Description: "desc"}
	}
	return out
}

func TestSelectArrowKeys(t *testing.T) {
	ui, _, restored := interactiveUI(down + down + up + enter)
	idx, err := ui.Select("pick", opts(3), 0)
	if err != nil || idx != 1 {
		t.Fatalf("idx = %d, err = %v", idx, err)
	}
	if !*restored {
		t.Fatal("terminal mode was not restored")
	}
}

func TestSelectWrapsAndUsesDefault(t *testing.T) {
	ui, _, _ := interactiveUI(up + enter)
	if idx, _ := ui.Select("pick", opts(3), 0); idx != 2 {
		t.Fatalf("wrap up from 0 = %d, want 2", idx)
	}
	ui, _, _ = interactiveUI(enter)
	if idx, _ := ui.Select("pick", opts(3), 2); idx != 2 {
		t.Fatalf("default = %d, want 2", idx)
	}
}

func TestSelectVimAndSS3Keys(t *testing.T) {
	ui, _, _ := interactiveUI("j" + "\x1bOB" + "k" + enter)
	if idx, _ := ui.Select("pick", opts(4), 0); idx != 1 {
		t.Fatalf("idx = %d, want 1", idx)
	}
}

func TestSelectScrollsLongLists(t *testing.T) {
	input := strings.Repeat(down, 14) + enter
	ui, out, _ := interactiveUI(input)
	idx, _ := ui.Select("pick", opts(20), 0)
	if idx != 14 {
		t.Fatalf("idx = %d, want 14", idx)
	}
	if !strings.Contains(out.String(), "↑ …") {
		t.Fatal("scroll indicator missing")
	}
}

func TestMultiSelectToggle(t *testing.T) {
	// Defaults 0 and 2; untoggle 0, move to 1 and toggle it.
	ui, _, _ := interactiveUI(" " + down + " " + enter)
	got, err := ui.MultiSelect("pick", opts(3), []int{0, 2})
	if err != nil || !reflect.DeepEqual(got, []int{1, 2}) {
		t.Fatalf("got %v, err = %v", got, err)
	}
}

func TestMultiSelectToggleAll(t *testing.T) {
	ui, _, _ := interactiveUI("a" + enter)
	got, _ := ui.MultiSelect("pick", opts(3), []int{1})
	if !reflect.DeepEqual(got, []int{0, 1, 2}) {
		t.Fatalf("select all = %v", got)
	}
	ui, _, _ = interactiveUI("a" + enter)
	got, _ = ui.MultiSelect("pick", opts(3), []int{0, 1, 2})
	if len(got) != 0 {
		t.Fatalf("clear all = %v", got)
	}
}

func TestConfirmInteractive(t *testing.T) {
	ui, _, _ := interactiveUI(enter)
	if ok, _ := ui.Confirm("sure?", true); !ok {
		t.Fatal("default yes not kept")
	}
	ui, _, _ = interactiveUI(down + enter)
	if ok, _ := ui.Confirm("sure?", true); ok {
		t.Fatal("arrow to No ignored")
	}
	ui, _, _ = interactiveUI("y")
	if ok, _ := ui.Confirm("sure?", false); !ok {
		t.Fatal("y shortcut ignored")
	}
}

func TestCtrlCInterrupts(t *testing.T) {
	ui, _, restored := interactiveUI(down + "\x03")
	aborted := false
	ui.Abort = func() { aborted = true }
	_, err := ui.Select("pick", opts(3), 0)
	if !errors.Is(err, ErrInterrupted) || !aborted || !*restored {
		t.Fatalf("err = %v, aborted = %v, restored = %v", err, aborted, *restored)
	}
}

func TestRawFailureFallsBackToLinePrompts(t *testing.T) {
	ui, _, _ := interactiveUI("2\n")
	ui.raw = func() (func(), error) { return nil, errors.New("no tty") }
	idx, err := ui.Select("pick", opts(3), 0)
	if err != nil || idx != 1 || ui.Interactive {
		t.Fatalf("idx = %d, err = %v, interactive = %v", idx, err, ui.Interactive)
	}
}

// Previous behavior: without a terminal the numbered prompts still work.
func TestLineBasedFallbackUnchanged(t *testing.T) {
	if idx, _ := lineUI("2\n").Select("pick", opts(3), 0); idx != 1 {
		t.Fatalf("select = %d", idx)
	}
	if idx, _ := lineUI("\n").Select("pick", opts(3), 2); idx != 2 {
		t.Fatalf("select default = %d", idx)
	}
	if got, _ := lineUI("1,3\n").MultiSelect("pick", opts(3), nil); !reflect.DeepEqual(got, []int{0, 2}) {
		t.Fatalf("multi = %v", got)
	}
	if got, _ := lineUI("all\n").MultiSelect("pick", opts(2), nil); !reflect.DeepEqual(got, []int{0, 1}) {
		t.Fatalf("multi all = %v", got)
	}
	if ok, _ := lineUI("n\n").Confirm("sure?", true); ok {
		t.Fatal("confirm n")
	}
}
