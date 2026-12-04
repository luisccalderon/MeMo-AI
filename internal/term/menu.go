package term

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/luisccalderon/MeMo-AI/internal/banner"
	"github.com/luisccalderon/MeMo-AI/internal/i18n"
)

// ErrInterrupted is returned when the user presses Ctrl+C inside a menu.
var ErrInterrupted = errors.New("interrupted")

// errRawUnavailable makes the caller fall back to line-based prompts.
var errRawUnavailable = errors.New("raw mode unavailable")

// maxVisible is the number of options rendered at once; longer lists scroll.
const maxVisible = 10

type key int

const (
	keyOther key = iota
	keyUp
	keyDown
	keyHome
	keyEnd
	keyEnter
	keySpace
	keyAll
	keyInterrupt
	keyYes
	keyNo
)

// readKey decodes one keypress from the raw input stream.
func (u *UI) readKey() (key, error) {
	b, err := u.In.ReadByte()
	if err != nil {
		return keyOther, err
	}
	switch b {
	case 3: // Ctrl+C
		return keyInterrupt, nil
	case '\r', '\n':
		return keyEnter, nil
	case ' ':
		return keySpace, nil
	case 'k', 'K':
		return keyUp, nil
	case 'j', 'J':
		return keyDown, nil
	case 'a', 'A':
		return keyAll, nil
	case 'y', 'Y', 's', 'S':
		return keyYes, nil
	case 'n', 'N':
		return keyNo, nil
	case 0x1b:
		next, err := u.In.ReadByte()
		if err != nil {
			return keyOther, err
		}
		if next != '[' && next != 'O' {
			return keyOther, nil
		}
		code, err := u.In.ReadByte()
		if err != nil {
			return keyOther, err
		}
		switch code {
		case 'A', 'D':
			return keyUp, nil
		case 'B', 'C':
			return keyDown, nil
		case 'H':
			return keyHome, nil
		case 'F':
			return keyEnd, nil
		case '1', '4', '7', '8':
			// Home/End variants such as ESC [ 1 ~ and ESC [ 4 ~.
			if tail, err := u.In.ReadByte(); err == nil && tail == '~' {
				if code == '1' || code == '7' {
					return keyHome, nil
				}
				return keyEnd, nil
			}
		}
		return keyOther, nil
	}
	return keyOther, nil
}

// menu is the pure state of an interactive list.
type menu struct {
	options  []Option
	multi    bool
	cursor   int
	offset   int
	selected []bool
}

func newMenu(options []Option, multi bool, cursor int, defaults []int) *menu {
	m := &menu{options: options, multi: multi, cursor: cursor, selected: make([]bool, len(options))}
	for _, d := range defaults {
		if d >= 0 && d < len(options) {
			m.selected[d] = true
		}
	}
	m.scroll()
	return m
}

func (m *menu) scroll() {
	if m.cursor < m.offset {
		m.offset = m.cursor
	}
	if m.cursor >= m.offset+maxVisible {
		m.offset = m.cursor - maxVisible + 1
	}
}

// handle applies one key and reports whether the menu is finished.
func (m *menu) handle(k key) bool {
	n := len(m.options)
	switch k {
	case keyUp:
		m.cursor = (m.cursor - 1 + n) % n
	case keyDown:
		m.cursor = (m.cursor + 1) % n
	case keyHome:
		m.cursor = 0
	case keyEnd:
		m.cursor = n - 1
	case keySpace:
		if m.multi {
			m.selected[m.cursor] = !m.selected[m.cursor]
		}
	case keyAll:
		if m.multi {
			all := true
			for _, s := range m.selected {
				all = all && s
			}
			for i := range m.selected {
				m.selected[i] = !all
			}
		}
	case keyEnter:
		return true
	}
	m.scroll()
	return false
}

func (m *menu) chosen() []int {
	var out []int
	for i, s := range m.selected {
		if s {
			out = append(out, i)
		}
	}
	return out
}

func truncate(text string, width int) string {
	if width <= 1 || utf8.RuneCountInString(text) <= width {
		return text
	}
	runes := []rune(text)
	return string(runes[:width-1]) + "…"
}

// lines renders the visible window of the menu without trailing newlines.
func (u *UI) menuLines(prompt string, m *menu, width int) []string {
	lines := []string{fmt.Sprintf("%s %s", u.paint(banner.Bold+banner.Cream, "›"), u.paint(banner.Bold, truncate(prompt, width-2)))}
	end := m.offset + maxVisible
	if end > len(m.options) {
		end = len(m.options)
	}
	if m.offset > 0 {
		lines = append(lines, "    "+u.paint(banner.Muted, "↑ …"))
	}
	for i := m.offset; i < end; i++ {
		opt := m.options[i]
		pointer := "  "
		if i == m.cursor {
			pointer = u.paint(banner.Peach, "❯ ")
		}
		box := ""
		if m.multi {
			box = "○ "
			if m.selected[i] {
				box = u.paint(banner.Mint, "●") + " "
			}
		}
		room := width - 6
		label := truncate(opt.Label, room)
		desc := ""
		if left := room - utf8.RuneCountInString(label) - 3; opt.Description != "" && left > 8 {
			desc = "  " + u.paint(banner.Muted, truncate(opt.Description, left))
		}
		if i == m.cursor {
			label = u.paint(banner.Bold, label)
		}
		lines = append(lines, "  "+pointer+box+label+desc)
	}
	if end < len(m.options) {
		lines = append(lines, "    "+u.paint(banner.Muted, "↓ …"))
	}
	hint := i18n.T(u.Lang, "term.hint_select")
	if m.multi {
		hint = i18n.T(u.Lang, "term.hint_multi")
	}
	lines = append(lines, "  "+u.paint(banner.Muted, truncate(hint, width-2)))
	return lines
}

// runMenu drives an interactive menu in raw mode.
func (u *UI) runMenu(prompt string, m *menu) error {
	restore, err := u.raw()
	if err != nil {
		return errRawUnavailable
	}
	defer restore()

	width := u.width()
	drawn := 0
	draw := func(lines []string) {
		if drawn > 1 {
			fmt.Fprintf(u.Out, "\x1b[%dA", drawn-1)
		}
		if drawn > 0 {
			fmt.Fprint(u.Out, "\r\x1b[J")
		}
		fmt.Fprint(u.Out, strings.Join(lines, "\r\n"))
		drawn = len(lines)
	}

	fmt.Fprint(u.Out, "\r\n\x1b[?25l")
	defer fmt.Fprint(u.Out, "\x1b[?25h")
	for {
		width = u.width()
		draw(u.menuLines(prompt, m, width))
		k, err := u.readKey()
		if err != nil {
			return err
		}
		if u.keyHook != nil {
			k = u.keyHook(k)
		}
		if k == keyInterrupt {
			draw(nil)
			fmt.Fprint(u.Out, "\x1b[?25h\r\n")
			return ErrInterrupted
		}
		if m.handle(k) {
			var labels []string
			if m.multi {
				for _, idx := range m.chosen() {
					labels = append(labels, m.options[idx].Label)
				}
				if len(labels) == 0 {
					labels = append(labels, i18n.T(u.Lang, "common.none"))
				}
			} else {
				labels = append(labels, m.options[m.cursor].Label)
			}
			summary := fmt.Sprintf("%s %s %s", u.paint(banner.Mint, "✓"), u.paint(banner.Bold, prompt),
				u.paint(banner.Muted, truncate(strings.Join(labels, ", "), width/2)))
			draw([]string{summary})
			fmt.Fprint(u.Out, "\r\n")
			return nil
		}
	}
}

func (u *UI) selectInteractive(prompt string, options []Option, defaultIdx int) (int, error) {
	m := newMenu(options, false, defaultIdx, nil)
	if err := u.runMenu(prompt, m); err != nil {
		return defaultIdx, u.interrupted(err)
	}
	return m.cursor, nil
}

func (u *UI) multiSelectInteractive(prompt string, options []Option, defaults []int) ([]int, error) {
	m := newMenu(options, true, 0, defaults)
	if err := u.runMenu(prompt, m); err != nil {
		return append([]int(nil), defaults...), u.interrupted(err)
	}
	return m.chosen(), nil
}

func (u *UI) confirmInteractive(prompt string, def bool) (bool, error) {
	options := []Option{{Label: i18n.T(u.Lang, "common.yes")}, {Label: i18n.T(u.Lang, "common.no")}}
	cursor := 1
	if def {
		cursor = 0
	}
	m := newMenu(options, false, cursor, nil)
	// y/n answer immediately, like the line-based prompt.
	restoreKeys := u.keyHook
	u.keyHook = func(k key) key {
		switch k {
		case keyYes:
			m.cursor = 0
			return keyEnter
		case keyNo:
			m.cursor = 1
			return keyEnter
		}
		return k
	}
	defer func() { u.keyHook = restoreKeys }()
	if err := u.runMenu(prompt, m); err != nil {
		return def, u.interrupted(err)
	}
	return m.cursor == 0, nil
}

// interrupted runs the abort handler for Ctrl+C and passes other errors through.
// When raw mode cannot be enabled, it switches the UI to line-based prompts.
func (u *UI) interrupted(err error) error {
	if errors.Is(err, errRawUnavailable) {
		u.Interactive = false
		return err
	}
	if errors.Is(err, ErrInterrupted) && u.Abort != nil {
		u.Abort()
	}
	return err
}
