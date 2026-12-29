package engine

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

func safeFilename(s string) bool {
	if !validSegment(s) || !filepath.IsLocal(s) || len(s) > 200 || strings.HasPrefix(s, ".") || strings.TrimSpace(s) != s || strings.HasSuffix(s, ".") || strings.ContainsAny(s, "<>:\"|?*") {
		return false
	}
	prefix := strings.ToUpper(strings.TrimSpace(strings.SplitN(s, ".", 2)[0]))
	switch prefix {
	case "CON", "NUL", "PRN", "AUX", "CONIN$", "CONOUT$":
		return false
	}
	if len(prefix) == 4 && (strings.HasPrefix(prefix, "COM") || strings.HasPrefix(prefix, "LPT")) && prefix[3] >= '0' && prefix[3] <= '9' {
		return false
	}
	return true
}
func temp(root *os.Root) (*os.File, string, error) {
	var b [16]byte
	rand.Read(b[:])
	name := ".arch-" + hex.EncodeToString(b[:]) + ".tmp"
	f, e := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return nil, "", fault("disk")
	}
	return f, name, nil
}

type block struct {
	number     int
	start, end int64
}

func (b block) name() string  { return fmt.Sprintf("%05d.part", b.number) }
func (b block) length() int64 { return b.end - b.start + 1 }
func blocks(size int64) []block {
	// Bound the manifest to 4,096 entries and make parallelism useful on medium assets.
	chunk := max(int64(256<<10), min(int64(4<<20), size/8))
	chunk = max(chunk, (size+4095)/4096)
	var out []block
	for i := int64(0); i < size; i += chunk {
		out = append(out, block{len(out), i, min(size, i+chunk) - 1})
	}
	return out
}
func (b block) complete(parts *os.Root) bool {
	f, e := parts.Lstat(b.name())
	return e == nil && f.Mode().IsRegular() && f.Size() == b.length()
}
func (m *Manager) transfer(ctx context.Context, c *connection, t Target, route string, workers int) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if e := os.MkdirAll(m.Directory, 0700); e != nil {
		return fault("disk")
	}
	root, e := os.OpenRoot(m.Directory)
	if e != nil {
		return fault("disk")
	}
	defer root.Close()
	key := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%s\x00%s\x00%d\x00%s", t.Repo, t.Tag, t.Name, t.Size, t.Digest)))
	folder := ".parts-" + hex.EncodeToString(key[:16])
	if e = root.Mkdir(folder, 0700); e != nil && !os.IsExist(e) {
		return fault("disk")
	}
	st, e := root.Lstat(folder)
	if e != nil || !st.IsDir() {
		return fault("disk")
	}
	parts, e := root.OpenRoot(folder)
	if e != nil {
		return fault("disk")
	}
	defer func() { parts.Close(); _ = root.Remove(folder) }()
	chunks := blocks(t.Size)
	clearParts := func() {
		for _, b := range chunks {
			_ = parts.Remove(b.name())
		}
	}
	// Only a pinned digest can authenticate independently downloaded or reused byte ranges.
	split := workers > 1 && len(chunks) > 1 && t.Digest != ""
	if !split {
		workers = 1
	}
	m.change(func(s *Status) { s.State = "downloading"; s.Route = route; s.Workers = workers })
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		f, tmp, err := temp(root)
		if err != nil {
			return err
		}
		if split {
			err = m.parallel(ctx, c, t, parts, chunks, route, workers)
			if err == nil {
				m.change(func(s *Status) { s.State = "verifying" })
				err = m.assemble(ctx, parts, f, chunks, t)
			}
		} else {
			err = m.whole(ctx, c, t, f, route)
		}
		if err == nil && f.Sync() != nil {
			err = fault("disk")
		}
		if f.Close() != nil && err == nil {
			err = fault("disk")
		}
		if ctx.Err() != nil {
			_ = root.Remove(tmp)
			return ctx.Err()
		}
		if err == nil {
			defer root.Remove(tmp)
			saved, err := publish(root, tmp, t.Name)
			if err != nil {
				return err
			}
			clearParts()
			m.change(func(s *Status) {
				s.Path = filepath.Join(m.Directory, saved)
				s.Verified = t.Digest != ""
				s.Received = t.Size
			})
			return nil
		}
		_ = root.Remove(tmp)
		if errors.Is(err, fault("checksum")) {
			clearParts()
			return err
		}
		if errors.Is(err, fault("disk")) {
			return err
		}
		if split && errors.Is(err, fault("no-range")) {
			split = false
			m.change(func(s *Status) {
				s.Fallback = "single"
				s.Workers = 1
				s.Received = 0
				s.Reused = 0
				s.State = "downloading"
			})
			continue
		}
		if route != "direct" {
			route = "direct"
			m.change(func(s *Status) {
				s.Fallback = "direct"
				s.Route = route
				s.Received = 0
				s.Reused = 0
				s.State = "downloading"
			})
			continue
		}
		return err
	}
}

// Hard-linking a complete file publishes it atomically without ever replacing a user's file.
func publish(root *os.Root, tmp, name string) (string, error) {
	ext := filepath.Ext(name)
	for i := 0; i <= 999; i++ {
		candidate := name
		if i > 0 {
			candidate = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), i, ext)
		}
		e := root.Link(tmp, candidate)
		if e == nil {
			return candidate, nil
		}
		if !os.IsExist(e) {
			return "", fault("publish")
		}
	}
	return "", fault("publish")
}
func (m *Manager) parallel(ctx context.Context, c *connection, t Target, parts *os.Root, chunks []block, route string, n int) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	queue := make(chan block, len(chunks))
	var reused int64
	for _, b := range chunks {
		if b.complete(parts) {
			reused += b.length()
		} else {
			queue <- b
		}
	}
	close(queue)
	n = min(n, len(queue))
	m.change(func(s *Status) { s.Workers = n; s.Reused = reused; s.Received = reused })
	var wg sync.WaitGroup
	var first sync.Once
	var failure error
	for range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for b := range queue {
				if ctx.Err() != nil {
					return
				}
				if e := m.fetchPart(ctx, c, t, b, parts, route); e != nil {
					first.Do(func() { failure = e; cancel() })
					return
				}
			}
		}()
	}
	wg.Wait()
	if failure != nil {
		return failure
	}
	return ctx.Err()
}
func (m *Manager) fetchPart(ctx context.Context, c *connection, t Target, b block, parts *os.Root, route string) error {
	var last error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt != 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(time.Duration(attempt) * 350 * time.Millisecond):
			}
		}
		f, tmp, e := temp(parts)
		if e != nil {
			return e
		}
		span := fmt.Sprintf("bytes=%d-%d", b.start, b.end)
		req, stop := context.WithTimeout(ctx, 3*time.Minute)
		r, e := c.get(req, t.link(route), route, span)
		var written int64
		if e == nil {
			switch {
			case r.StatusCode == 200 && fullResponse(r, t.Size):
				e = fault("no-range")
			case !validSpan(r, b.start, b.end, t.Size):
				e = fault("response")
			default:
				written, e = m.stream(req, f, r.Body, b.length(), stop)
			}
			r.Body.Close()
		}
		stop()
		if e == nil && f.Sync() != nil {
			e = fault("disk")
		}
		if f.Close() != nil && e == nil {
			e = fault("disk")
		}
		if e == nil {
			if parts.Rename(tmp, b.name()) == nil {
				return nil
			}
			e = fault("disk")
		}
		_ = parts.Remove(tmp)
		m.change(func(s *Status) { s.Received -= written })
		switch Code(e) {
		case "no-range", "disk", "redirect", "response":
			return e
		}
		last = e
	}
	return last
}
func (m *Manager) whole(ctx context.Context, c *connection, t Target, f *os.File, route string) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	r, e := c.get(ctx, t.link(route), route, "")
	if e != nil {
		return e
	}
	defer r.Body.Close()
	if !fullResponse(r, t.Size) {
		return fault("response")
	}
	h := sha256.New()
	_, e = m.stream(ctx, io.MultiWriter(f, h), r.Body, t.Size, stop)
	if e != nil {
		return e
	}
	return m.validate(t, h.Sum(nil))
}
func (m *Manager) stream(ctx context.Context, dst io.Writer, src io.Reader, n int64, stop context.CancelFunc) (int64, error) {
	timer := time.AfterFunc(40*time.Second, stop)
	defer timer.Stop()
	var count int64
	buf := make([]byte, 64<<10)
	for count <= n {
		if ctx.Err() != nil {
			return count, ctx.Err()
		}
		nr, e := src.Read(buf[:min(int64(len(buf)), n-count+1)])
		if nr > 0 {
			timer.Reset(40 * time.Second)
			if count+int64(nr) > n {
				return count, fault("response")
			}
			if nw, werr := dst.Write(buf[:nr]); werr != nil || nw != nr {
				return count, fault("disk")
			}
			count += int64(nr)
			m.change(func(s *Status) { s.Received += int64(nr) })
		}
		if e == io.EOF && count == n {
			return count, nil
		}
		if e != nil {
			return count, fault("incomplete")
		}
	}
	return count, fault("incomplete")
}
func (m *Manager) assemble(ctx context.Context, parts *os.Root, f *os.File, chunks []block, t Target) error {
	h := sha256.New()
	for _, b := range chunks {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if !b.complete(parts) {
			return fault("disk")
		}
		p, e := parts.Open(b.name())
		if e != nil {
			return fault("disk")
		}
		n, e := io.Copy(io.MultiWriter(h, f), io.LimitReader(p, b.length()+1))
		p.Close()
		if e != nil || n != b.length() {
			return fault("disk")
		}
	}
	return m.validate(t, h.Sum(nil))
}
func (m *Manager) validate(t Target, actual []byte) error {
	digest := "sha256:" + hex.EncodeToString(actual)
	if t.Digest != "" && t.Digest != digest {
		return fault("checksum")
	}
	m.change(func(s *Status) { s.Digest = digest })
	return nil
}
