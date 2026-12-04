//go:build !windows

package term

import "os"

// enableVT is a no-op outside Windows: Unix terminals process ANSI natively.
func enableVT(*os.File) bool { return true }
