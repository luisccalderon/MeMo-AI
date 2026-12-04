package detect

import (
	"context"
	"os/exec"
	"sort"
	"strings"
	"time"
)

// ProviderModels lists the provider/model references OpenCode can use with
// the accounts registered through `opencode auth login`. It returns nil when
// OpenCode is missing or the command fails.
func ProviderModels(ctx context.Context, openCodePath string) []string {
	if openCodePath == "" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, openCodePath, "models").Output()
	if err != nil {
		return nil
	}
	return ParseModelList(string(out))
}

// ParseModelList extracts unique provider/model references from the output
// of `opencode models`, ignoring blank lines and anything that is not a
// single provider/model token.
func ParseModelList(output string) []string {
	seen := map[string]bool{}
	var refs []string
	for _, line := range strings.Split(output, "\n") {
		ref := strings.TrimSpace(line)
		if ref == "" || strings.ContainsAny(ref, " \t") {
			continue
		}
		slash := strings.IndexByte(ref, '/')
		if slash <= 0 || slash == len(ref)-1 || seen[ref] {
			continue
		}
		seen[ref] = true
		refs = append(refs, ref)
	}
	return refs
}

// Providers returns the sorted, unique provider prefixes of model references.
func Providers(refs []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, ref := range refs {
		provider, _, ok := strings.Cut(ref, "/")
		if !ok || seen[provider] {
			continue
		}
		seen[provider] = true
		out = append(out, provider)
	}
	sort.Strings(out)
	return out
}
