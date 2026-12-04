package detect

import (
	"reflect"
	"testing"
)

func TestParseModelList(t *testing.T) {
	output := "claude-agent/opus\n\nopenai/gpt-5\nopenai/gpt-5\nWARN something happened\nnot-a-model\n/bad\nbad/\n  ollama/qwen3:8b  \n"
	got := ParseModelList(output)
	want := []string{"claude-agent/opus", "openai/gpt-5", "ollama/qwen3:8b"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestProviders(t *testing.T) {
	got := Providers([]string{"openai/gpt-5", "claude-agent/opus", "openai/o4", "claude-agent/sonnet"})
	want := []string{"claude-agent", "openai"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}
