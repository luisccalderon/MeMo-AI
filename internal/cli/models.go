package cli

import (
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"sort"
	"strings"
	"unicode"

	"github.com/luisccalderon/MeMo-AI/internal/detect"
	"github.com/luisccalderon/MeMo-AI/internal/i18n"
	"github.com/luisccalderon/MeMo-AI/internal/state"
	"github.com/luisccalderon/MeMo-AI/internal/term"
)

// catalog groups every selectable model reference by provider: the models of
// the accounts registered in OpenCode plus the detected local runtimes.
type catalog struct {
	providers []string
	models    map[string][]string
	detail    map[string]string
}

func newCatalog(local []detect.LocalModel, providerRefs []string) catalog {
	c := catalog{models: map[string][]string{}, detail: map[string]string{}}
	seen := map[string]bool{}
	add := func(ref, detail string) {
		provider, _, ok := strings.Cut(ref, "/")
		if !ok || provider == "" || seen[ref] {
			return
		}
		seen[ref] = true
		if _, known := c.models[provider]; !known {
			c.providers = append(c.providers, provider)
		}
		c.models[provider] = append(c.models[provider], ref)
		if detail != "" {
			c.detail[ref] = detail
		}
	}
	for _, ref := range providerRefs {
		add(ref, "")
	}
	for _, model := range uniqueModels(local) {
		add(model.Ref(), model.Detail)
	}
	sort.Strings(c.providers)
	return c
}

// isModelAlias recognizes a digitless ref only when this provider also offers
// a versioned model containing that model name.
func isModelAlias(ref string, providerModels []string) bool {
	provider, model, ok := strings.Cut(ref, "/")
	if !ok || provider == "" || model == "" || strings.IndexFunc(model, unicode.IsDigit) >= 0 {
		return false
	}
	for _, other := range providerModels {
		otherProvider, otherModel, valid := strings.Cut(other, "/")
		if valid && other != ref && otherProvider == provider &&
			strings.Contains(otherModel, model) && strings.IndexFunc(otherModel, unicode.IsDigit) >= 0 {
			return true
		}
	}
	return false
}

// ensureAccounts shows the providers registered in OpenCode and lets the
// user register more before any model is chosen. It returns the available
// model references and false when the user decides to quit.
func ensureAccounts(ui *term.UI, env detect.Environment, lang string, list func() []string, login func(string) error) ([]string, bool) {
	if env.OpenCodePath == "" {
		return nil, true
	}
	for {
		refs := list()
		providers := detect.Providers(refs)
		ui.Title(i18n.T(lang, "wizard.accounts"))
		ui.Muted("%s", i18n.T(lang, "wizard.accounts_hint"))
		defaultIdx := 1
		if len(providers) > 0 {
			ui.Info("%s: %s", i18n.T(lang, "wizard.accounts_found"), strings.Join(providers, ", "))
			defaultIdx = 0
		} else {
			ui.Warn("%s", i18n.T(lang, "wizard.accounts_none"))
		}
		idx, err := ui.Select(i18n.T(lang, "wizard.accounts_action"), []term.Option{
			{Label: i18n.T(lang, "wizard.accounts_continue")},
			{Label: i18n.T(lang, "wizard.accounts_login"), Description: i18n.T(lang, "wizard.accounts_login_d")},
			{Label: i18n.T(lang, "wizard.accounts_quit"), Description: i18n.T(lang, "wizard.accounts_quit_d")},
		}, defaultIdx)
		if err != nil {
			return refs, true
		}
		switch idx {
		case 1:
			if err := login(env.OpenCodePath); err != nil {
				ui.Warn("%s: %v", i18n.T(lang, "wizard.accounts_failed"), err)
			}
		case 2:
			ui.Muted("%s", i18n.T(lang, "wizard.accounts_quit_d"))
			return nil, false
		default:
			return refs, true
		}
	}
}

func runAuthLogin(openCodePath string) error {
	cmd := exec.Command(openCodePath, "auth", "login")
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	// Ctrl+C should cancel the login only, then return to the wizard. Catch
	// the signal here instead of ignoring it: an ignored signal would be
	// inherited by the child, while a handler is reset on exec.
	caught := make(chan os.Signal, 1)
	signal.Notify(caught, os.Interrupt)
	defer signal.Stop(caught)
	return cmd.Run()
}

// pickModel asks for a provider and then one of its models. It returns ""
// when the user picks the inherit option.
func pickModel(ui *term.UI, cat catalog, prompt, current, inheritDesc, lang string) (string, error) {
	for {
		var options []term.Option
		for _, provider := range cat.providers {
			options = append(options, term.Option{
				Label:       provider,
				Description: fmt.Sprintf("%d models", len(cat.models[provider])),
			})
		}
		currentIdx := -1
		if current != "" {
			currentIdx = len(options)
			options = append(options, term.Option{Label: current, Description: i18n.T(lang, "common.current")})
		}
		manualIdx := len(options)
		options = append(options, term.Option{Label: i18n.T(lang, "common.manual"), Description: "provider/model"})
		inheritIdx := len(options)
		options = append(options, term.Option{Label: i18n.T(lang, "common.inherit"), Description: inheritDesc})

		defaultIdx := manualIdx
		switch {
		case currentIdx >= 0:
			defaultIdx = currentIdx
		case len(cat.providers) > 0:
			defaultIdx = 0
		}
		idx, err := ui.Select(prompt, options, defaultIdx)
		if err != nil {
			return current, err
		}
		switch {
		case idx == currentIdx:
			return current, nil
		case idx == manualIdx:
			return promptModel(ui, current, lang), nil
		case idx == inheritIdx:
			return "", nil
		}

		provider := cat.providers[idx]
		models := cat.models[provider]
		modelOptions := make([]term.Option, 0, len(models)+1)
		modelDefault := 0
		for i, ref := range models {
			detail := cat.detail[ref]
			if detail == "" && isModelAlias(ref, models) {
				detail = i18n.T(lang, "model.alias")
			}
			modelOptions = append(modelOptions, term.Option{Label: ref, Description: detail})
			if ref == current {
				modelDefault = i
			}
		}
		backIdx := len(modelOptions)
		modelOptions = append(modelOptions, term.Option{Label: "← " + i18n.T(lang, "common.back")})
		choice, err := ui.Select(prompt+" › "+provider, modelOptions, modelDefault)
		if err != nil {
			return current, err
		}
		if choice != backIdx {
			return models[choice], nil
		}
	}
}

func chooseModel(ui *term.UI, cat catalog, st *state.State, current string, interactive bool, lang string) string {
	if !interactive {
		if st.PrimaryModel != "" {
			return st.PrimaryModel
		}
		return current
	}
	def := current
	if st.PrimaryModel != "" {
		def = st.PrimaryModel
	}
	ui.Muted("%s", i18n.T(lang, "wizard.model_hint"))
	model, err := pickModel(ui, cat, i18n.T(lang, "wizard.primary_model"), def, "No root model override", lang)
	if err != nil {
		return current
	}
	return model
}

// chooseSubagentModels returns either one model for every subagent or a
// per-subagent map. Empty values inherit the primary agent model.
func chooseSubagentModels(ui *term.UI, cat catalog, st *state.State, primaryModel string, subagents []string, lang string) (string, map[string]string) {
	modes := []term.Option{
		{Label: i18n.T(lang, "wizard.sub_mode_inherit"), Description: primaryModel},
		{Label: i18n.T(lang, "wizard.sub_mode_same"), Description: i18n.T(lang, "wizard.sub_mode_same_d")},
	}
	if len(subagents) > 1 {
		modes = append(modes, term.Option{Label: i18n.T(lang, "wizard.sub_mode_each"), Description: i18n.T(lang, "wizard.sub_mode_each_d")})
	}
	defaultMode := 0
	switch {
	case len(st.SubagentModels) > 0 && len(modes) > 2:
		defaultMode = 2
	case st.SubagentModel != "":
		defaultMode = 1
	}
	mode, err := ui.Select(i18n.T(lang, "wizard.sub_mode"), modes, defaultMode)
	if err != nil {
		return "", nil
	}
	inheritDesc := "Use the primary agent model"
	switch mode {
	case 1:
		def := st.SubagentModel
		if def == "" {
			def = primaryModel
		}
		model, err := pickModel(ui, cat, i18n.T(lang, "wizard.subagent_model"), def, inheritDesc, lang)
		if err != nil {
			return "", nil
		}
		return model, nil
	case 2:
		out := map[string]string{}
		for _, name := range subagents {
			def := st.SubagentModels[name]
			if def == "" {
				def = st.SubagentModel
			}
			if def == "" {
				def = primaryModel
			}
			model, err := pickModel(ui, cat, i18n.Tf(lang, "wizard.model_for", name), def, inheritDesc, lang)
			if err != nil {
				return "", nil
			}
			if model != "" {
				out[name] = model
			}
		}
		return "", out
	}
	return "", nil
}
