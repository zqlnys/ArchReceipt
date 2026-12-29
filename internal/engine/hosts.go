package engine

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

const begin = "# >>> ArchReceipt managed v1"
const end = "# <<< ArchReceipt managed v1"
const hostsLimit = 4 << 20

var hostsMu sync.Mutex

type HostsRequest struct {
	Host     string `json:"host"`
	IP       string `json:"ip"`
	Remove   bool   `json:"remove"`
	Revision string `json:"revision"`
}
type Preview struct {
	Before   string `json:"before"`
	After    string `json:"after"`
	Revision string `json:"revision"`
	Path     string `json:"path"`
	Backup   string `json:"backup,omitempty"`
	Command  string `json:"command,omitempty"`
	Changed  bool   `json:"changed"`
}

func SystemHosts() string {
	if runtime.GOOS == "windows" {
		return windowsHosts()
	}
	if runtime.GOOS == "darwin" {
		return "/private/etc/hosts"
	}
	return "/etc/hosts"
}
func (q HostsRequest) parameter() string {
	if q.Remove {
		return "remove"
	}
	return q.Host + "=" + q.IP
}
func ParseUpdate(rev, param string) (HostsRequest, error) {
	var q HostsRequest
	if _, e := hex.DecodeString(rev); e != nil || len(rev) != 64 {
		return q, fault("stale")
	}
	q.Revision = rev
	if param == "remove" {
		q.Remove = true
		return q, nil
	}
	host, ip, ok := strings.Cut(param, "=")
	if !ok {
		return q, fault("mapping")
	}
	if _, e := ParseIP(host, ip); e != nil {
		return q, e
	}
	q.Host, q.IP = host, ip
	return q, nil
}
func hostsPlan(raw []byte, q HostsRequest) (p Preview, next []byte, err error) {
	if len(raw) > hostsLimit || bytes.IndexByte(raw, 0) >= 0 || len(raw) > 0 && raw[0] == 0xff {
		return p, nil, fault("hosts-format")
	}
	text := string(raw)
	nl := "\n"
	if strings.Contains(text, "\r\n") || runtime.GOOS == "windows" && !strings.Contains(text, "\n") {
		nl = "\r\n"
	}
	base := text
	// The newline before the marker belongs to this block. Remove exactly those bytes.
	marker := strings.Index(text, begin)
	if marker >= 0 || strings.Contains(text, end) {
		if marker < 0 || strings.Count(text, begin) != 1 || strings.Count(text, end) != 1 {
			return p, nil, fault("hosts-edited")
		}
		eol := "\n"
		if strings.HasPrefix(text[marker:], begin+"\r\n") {
			eol = "\r\n"
		}
		start := marker - len(eol)
		if start < 0 || text[start:marker] != eol || !strings.HasPrefix(text[marker:], begin+eol) {
			return p, nil, fault("hosts-edited")
		}
		from := marker + len(begin) + len(eol)
		to := strings.Index(text, eol+end+eol)
		if to <= from {
			return p, nil, fault("hosts-edited")
		}
		managed := text[from:to]
		ip, host, ok := strings.Cut(managed, "\t")
		if !ok {
			return p, nil, fault("hosts-edited")
		}
		a, e := ParseIP(host, ip)
		if e != nil || ip != a.String() {
			return p, nil, fault("hosts-edited")
		}
		p.Before = managed
		base = text[:start] + text[to+len(eol+end+eol):]
	}
	output := base
	if !q.Remove {
		a, e := ParseIP(q.Host, q.IP)
		if e != nil {
			return p, nil, e
		}
		for _, line := range strings.Split(strings.TrimPrefix(base, "\ufeff"), "\n") {
			entry, _, _ := strings.Cut(line, "#")
			columns := strings.Fields(entry)
			for i := 1; i < len(columns); i++ {
				if strings.EqualFold(strings.TrimSuffix(columns[i], "."), q.Host) {
					return p, nil, fault("hosts-conflict")
				}
			}
		}
		p.After = a.String() + "\t" + q.Host
		output += nl + begin + nl + p.After + nl + end + nl
	}
	if len(output) > hostsLimit {
		return p, nil, fault("hosts-format")
	}
	p.Changed = output != text
	p.Revision = fmt.Sprintf("%x", sha256.Sum256([]byte(text+"\x00"+q.parameter())))
	if q.Revision != "" && p.Revision != q.Revision {
		return p, nil, fault("stale")
	}
	return p, []byte(output), nil
}
func readHosts(path string) ([]byte, os.FileInfo, error) {
	st, e := os.Lstat(path)
	if e != nil || !st.Mode().IsRegular() || st.Size() > hostsLimit {
		return nil, nil, fault("hosts-format")
	}
	f, e := os.Open(path)
	if e != nil {
		return nil, nil, fault("hosts-permission")
	}
	defer f.Close()
	actual, e := f.Stat()
	if e != nil || !os.SameFile(st, actual) {
		return nil, nil, fault("stale")
	}
	data, e := io.ReadAll(io.LimitReader(f, hostsLimit+1))
	if e != nil || int64(len(data)) != st.Size() {
		return nil, nil, fault("stale")
	}
	return data, st, nil
}

// Neither the local API nor the elevated command accepts a filesystem path.
func PreviewHosts(q HostsRequest) (Preview, error) {
	path := SystemHosts()
	raw, _, err := readHosts(path)
	if err != nil {
		return Preview{}, err
	}
	p, _, err := hostsPlan(raw, q)
	if err != nil {
		return Preview{}, err
	}
	p.Path = path
	if p.Changed && runtime.GOOS != "windows" {
		if exe, e := os.Executable(); e == nil {
			p.Command = "sudo '" + strings.ReplaceAll(exe, "'", "'\\''") + "' --hosts-update " + p.Revision + " " + q.parameter()
		}
	}
	return p, nil
}
func ApplyHosts(q HostsRequest, canPrompt bool) (Preview, error) {
	p, e := commitHosts(SystemHosts(), q)
	if e == fault("hosts-permission") && canPrompt && runtime.GOOS == "windows" {
		if _, err := ParseUpdate(q.Revision, q.parameter()); err != nil {
			return Preview{}, err
		}
		return elevate(q)
	}
	return p, e
}
func commitHosts(path string, q HostsRequest) (Preview, error) {
	hostsMu.Lock()
	defer hostsMu.Unlock()
	var p Preview
	if q.Revision == "" {
		return p, fault("stale")
	}
	raw, st, e := readHosts(path)
	if e != nil {
		return p, e
	}
	p, next, e := hostsPlan(raw, q)
	if e != nil {
		return Preview{}, e
	}
	p.Path = path
	if !p.Changed {
		return p, nil
	}
	// Back up in the same directory, never via a caller-specified filename.
	dir := filepath.Dir(path)
	backup, err := os.CreateTemp(dir, "hosts.ArchReceipt.*.bak")
	if err != nil {
		return Preview{}, fault("hosts-permission")
	}
	p.Backup = backup.Name()
	_, err = backup.Write(raw)
	if err == nil {
		err = backup.Sync()
	}
	if backup.Close() != nil || err != nil {
		os.Remove(p.Backup)
		return Preview{}, fault("hosts-write")
	}
	temp, err := os.CreateTemp(dir, ".ArchReceipt-*")
	if err != nil {
		return Preview{}, fault("hosts-write")
	}
	defer os.Remove(temp.Name())
	_, err = temp.Write(next)
	if err == nil {
		err = temp.Chmod(st.Mode().Perm())
	}
	if err == nil {
		err = temp.Sync()
	}
	if temp.Close() != nil || err != nil {
		return Preview{}, fault("hosts-write")
	}
	check, now, err := readHosts(path)
	if err != nil || !os.SameFile(st, now) || !bytes.Equal(raw, check) {
		return Preview{}, fault("stale")
	}
	if os.Rename(temp.Name(), path) != nil {
		return Preview{}, fault("hosts-write")
	}
	return p, nil
}
