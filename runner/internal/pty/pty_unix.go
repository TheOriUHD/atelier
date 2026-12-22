//go:build unix

package pty

import (
	"os/exec"
	"path/filepath"
	"slices"
	"syscall"
	"time"

	"github.com/charmbracelet/x/xpty"
	"golang.org/x/sys/unix"

	"atelier.dev/runner/internal/rpc"
)

const killDelay = 2 * time.Second

// prepare makes the shell a session leader with the PTY as its controlling terminal.
func prepare(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
}

// release closes the runner's copy of the PTY's slave side, so reads end once the session does.
func release(pt xpty.Pty) {
	if u, ok := pt.(*xpty.UnixPty); ok {
		_ = u.Slave().Close()
	}
}

// status reads the terminal itself: which process group is in front, and how it takes input. A shell's own line editor
// also turns echo off, but reads key by key; a password prompt reads a whole line unseen.
func status(pt xpty.Pty, cmd *exec.Cmd) rpc.PtyStatusResult {
	u, ok := pt.(*xpty.UnixPty)
	if !ok {
		return rpc.PtyStatusResult{}
	}
	var res rpc.PtyStatusResult
	_ = u.Control(func(fd uintptr) {
		front, err := unix.IoctlGetInt(int(fd), unix.TIOCGPGRP)
		if err != nil {
			return
		}
		mode, err := unix.IoctlGetTermios(int(fd), getTermios)
		if err != nil {
			return
		}
		res = rpc.PtyStatusResult{
			Known:  true,
			Busy:   front != cmd.Process.Pid,
			Secret: mode.Lflag&unix.ECHO == 0 && mode.Lflag&unix.ICANON != 0,
		}
	})
	return res
}

func hangup(cmd *exec.Cmd) {
	_ = syscall.Kill(-cmd.Process.Pid, syscall.SIGHUP)
}

func loginArgs(shell string) []string {
	if slices.Contains([]string{"bash", "zsh", "sh", "ksh", "dash", "fish", "tcsh", "csh"}, filepath.Base(shell)) {
		return []string{"-l"}
	}
	return nil
}
