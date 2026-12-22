//go:build windows

package pty

import (
	"os/exec"
	"path/filepath"
	"strings"
	"unsafe"

	"github.com/charmbracelet/x/xpty"
	"golang.org/x/sys/windows"

	"atelier.dev/runner/internal/rpc"
)

// Windows has no hangup signal, so Close kills the process tree right away.
const killDelay = 0

func prepare(*exec.Cmd) {}

func release(xpty.Pty) {}

func hangup(*exec.Cmd) {}

// status looks for programs the shell started. Git Bash runs as a child of its own launcher, so it can't be told there;
// neither can a password prompt.
func status(_ xpty.Pty, cmd *exec.Cmd) rpc.PtyStatusResult {
	if strings.EqualFold(filepath.Base(cmd.Path), "bash.exe") {
		return rpc.PtyStatusResult{}
	}
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return rpc.PtyStatusResult{}
	}
	defer func() { _ = windows.CloseHandle(snap) }()
	entry := windows.ProcessEntry32{Size: uint32(unsafe.Sizeof(windows.ProcessEntry32{}))}
	for err = windows.Process32First(snap, &entry); err == nil; err = windows.Process32Next(snap, &entry) {
		if int(entry.ParentProcessID) == cmd.Process.Pid && !strings.EqualFold(windows.UTF16ToString(entry.ExeFile[:]), "conhost.exe") {
			return rpc.PtyStatusResult{Known: true, Busy: true}
		}
	}
	return rpc.PtyStatusResult{Known: true}
}

func loginArgs(shell string) []string {
	switch strings.ToLower(filepath.Base(shell)) {
	case "bash.exe":
		return []string{"--login", "-i"}
	case "pwsh.exe", "powershell.exe":
		return []string{"-NoLogo"}
	}
	return nil
}
