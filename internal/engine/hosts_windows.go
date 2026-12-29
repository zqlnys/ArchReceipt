//go:build windows

package engine

import (
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"
)

func windowsHosts() string {
	var buf [32768]uint16
	n, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetSystemDirectoryW").Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if n == 0 || n >= uintptr(len(buf)) {
		return ""
	}
	return filepath.Join(syscall.UTF16ToString(buf[:n]), "drivers", "etc", "hosts")
}

type shellExecute struct {
	Size, Mask                  uint32
	Hwnd                        uintptr
	Verb, File, Args, Directory *uint16
	Show                        int32
	Instance, List              uintptr
	Class                       *uint16
	Registry                    uintptr
	HotKey                      uint32
	Icon                        uintptr
	Process                     syscall.Handle
}

func elevate(q HostsRequest) (Preview, error) {
	p, e := PreviewHosts(q)
	if e != nil || !p.Changed {
		return p, e
	}
	path, e := os.Executable()
	if e != nil {
		return Preview{}, fault("hosts-permission")
	}
	verb, _ := syscall.UTF16PtrFromString("runas")
	exe, _ := syscall.UTF16PtrFromString(path)
	args, _ := syscall.UTF16PtrFromString("--hosts-update " + q.Revision + " " + q.parameter())
	op := shellExecute{Mask: 0x40 | 0x100, Verb: verb, File: exe, Args: args, Show: 1}
	op.Size = uint32(unsafe.Sizeof(op))
	ok, _, _ := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteExW").Call(uintptr(unsafe.Pointer(&op)))
	runtime.KeepAlive(op)
	if ok == 0 || op.Process == 0 {
		return Preview{}, fault("hosts-permission")
	}
	defer syscall.CloseHandle(op.Process)
	done, e := syscall.WaitForSingleObject(op.Process, 90000)
	var exit uint32
	if e != nil || done != syscall.WAIT_OBJECT_0 || syscall.GetExitCodeProcess(op.Process, &exit) != nil || exit != 0 {
		return Preview{}, fault("hosts-write")
	}
	p.Backup = filepath.Join(filepath.Dir(p.Path), "hosts.ArchReceipt.*.bak")
	return p, nil
}
