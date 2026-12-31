package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type rtFunc func(*http.Request) (*http.Response, error)

func (fn rtFunc) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func response(code int, data []byte) *http.Response {
	return &http.Response{StatusCode: code, Header: make(http.Header), ContentLength: int64(len(data)), Body: io.NopCloser(bytes.NewReader(data))}
}
func fixture() ([]byte, Target) {
	data := bytes.Repeat([]byte("ArchReceipt-fixture"), 120123)
	return data, Target{"team/app", "v1.2", Asset{Name: "app-windows-x64.zip", Size: int64(len(data)), Digest: fmt.Sprintf("sha256:%x", sha256.Sum256(data)), State: "uploaded"}}
}
func simulated(data []byte, t Target, fn func(*http.Request) *http.Response) *connection {
	return &connection{transport: rtFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == "api.github.com" {
			body, _ := json.Marshal(Release{Tag: t.Tag, Assets: []Asset{t.Asset}})
			return response(200, body), nil
		}
		if fn != nil {
			if d := fn(r); d != nil {
				return d, nil
			}
		}
		span := r.Header.Get("Range")
		if span == "" {
			return response(200, data), nil
		}
		var a, b int
		if _, e := fmt.Sscanf(span, "bytes=%d-%d", &a, &b); e != nil || a < 0 || b >= len(data) || a > b {
			return response(416, nil), nil
		}
		resp := response(206, data[a:b+1])
		resp.Header.Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", a, b, len(data)))
		return resp, nil
	}), settings: Settings{Proxy: "env"}}
}
func verify(t *testing.T, m *Manager, data []byte) Status {
	t.Helper()
	s := m.Status()
	actual, e := os.ReadFile(s.Path)
	if e != nil || !bytes.Equal(actual, data) || !s.Verified || s.Received != int64(len(data)) {
		t.Fatalf("unexpected saved file %+v %v", s, e)
	}
	return s
}
func TestTransferConcurrentAndCollision(t *testing.T) {
	data, target := fixture()
	m := &Manager{Directory: t.TempDir()}
	path := filepath.Join(m.Directory, target.Name)
	os.WriteFile(path, []byte("before"), 0600)
	var active, highest atomic.Int32
	c := simulated(data, target, func(r *http.Request) *http.Response {
		run := active.Add(1)
		defer active.Add(-1)
		for i := highest.Load(); i < run; i = highest.Load() {
			if highest.CompareAndSwap(i, run) {
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
		if r.Header.Get("Accept-Encoding") != "identity" || r.Header.Get("Authorization") != "" {
			t.Error("unexpected header")
		}
		return nil
	})
	if e := m.run(t.Context(), Request{Target: target, Workers: 4, Route: "direct"}, c); e != nil {
		t.Fatal(e)
	}
	s := verify(t, m, data)
	if s.Workers != 4 || highest.Load() != 4 || s.Path == path {
		t.Fatal("parallel work / collision", s, highest.Load())
	}
	old, _ := os.ReadFile(path)
	if string(old) != "before" {
		t.Fatal("overwrote file")
	}
}
func TestPauseAndResumeAcrossRoutes(t *testing.T) {
	data, target := fixture()
	m := &Manager{Directory: t.TempDir()}
	var calls atomic.Int32
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	c := simulated(data, target, func(r *http.Request) *http.Response {
		if calls.Add(1) > 2 {
			cancel()
		}
		return nil
	})
	err := m.transfer(ctx, c, target, "net", 2)
	if err == nil {
		t.Fatal("expected pause")
	}
	if _, err := os.Stat(filepath.Join(m.Directory, target.Name)); !os.IsNotExist(err) {
		t.Fatal("incomplete file was published")
	}
	var hits atomic.Int32
	c = simulated(data, target, func(r *http.Request) *http.Response { hits.Add(1); return nil })
	if err = m.transfer(t.Context(), c, target, "direct", 4); err != nil {
		t.Fatal(err)
	}
	s := verify(t, m, data)
	if s.Reused <= 0 || int(hits.Load()) >= len(blocks(target.Size)) {
		t.Fatal("no complete parts reused", s)
	}
}
func TestRangeFallbackAndNoDigest(t *testing.T) {
	for _, digest := range []bool{true, false} {
		data, target := fixture()
		m := &Manager{Directory: t.TempDir()}
		if !digest {
			target.Digest = ""
		}
		var whole atomic.Int32
		c := simulated(data, target, func(r *http.Request) *http.Response {
			if r.Header.Get("Range") == "" {
				whole.Add(1)
			} else if !digest {
				t.Error("range request on unpinned asset")
			}
			return response(200, data)
		})
		if err := m.transfer(t.Context(), c, target, "direct", 4); err != nil {
			t.Fatal(err)
		}
		s := m.Status()
		if s.Verified != digest || s.Workers != 1 || whole.Load() != 1 || digest && s.Fallback != "single" {
			t.Fatal(s)
		}
		b, _ := os.ReadFile(s.Path)
		if !bytes.Equal(b, data) {
			t.Fatal("file mismatch")
		}
	}
}
func TestRangeRejectedFallsBackToVerifiedWhole(t *testing.T) {
	for _, route := range []string{"direct", "auto"} {
		t.Run(route, func(t *testing.T) {
			data, target := fixture()
			m := &Manager{Directory: t.TempDir()}
			var whole atomic.Int32
			c := simulated(data, target, func(r *http.Request) *http.Response {
				if r.Header.Get("Range") != "" {
					resp := response(416, nil)
					resp.Header.Set("Content-Range", fmt.Sprintf("bytes */%d", target.Size))
					return resp
				}
				whole.Add(1)
				return nil
			})
			if e := m.run(t.Context(), Request{Target: target, Route: route, Workers: 4}, c); e != nil {
				t.Fatal(e)
			}
			if s := verify(t, m, data); s.Workers != 1 || whole.Load() > 2 || s.Fallback != "single" {
				t.Fatal("expected a verified single-stream fallback", s)
			}
		})
	}
}

func TestRangeRejectionDoesNotHideChangedSize(t *testing.T) {
	data, target := fixture()
	c := simulated(data, target, func(r *http.Request) *http.Response {
		if r.Header.Get("Range") == "" {
			t.Error("conflicting length should stop download")
		}
		resp := response(416, nil)
		resp.Header.Set("Content-Range", "bytes */1")
		return resp
	})
	m := &Manager{Directory: t.TempDir()}
	if e := m.transfer(t.Context(), c, target, "direct", 4); Code(e) != "response" || m.Status().Path != "" {
		t.Fatal("invalid range response accepted", e)
	}
}

func TestMismatchesNeverPublish(t *testing.T) {
	for _, kind := range []string{"checksum", "mismatch-range", "html", "too-many", "short"} {
		t.Run(kind, func(t *testing.T) {
			data, target := fixture()
			m := &Manager{Directory: t.TempDir()}
			if kind == "checksum" {
				data[2] ^= 0xff
			}
			c := simulated(data, target, func(r *http.Request) *http.Response {
				switch kind {
				case "mismatch-range":
					a := response(206, data[:80])
					a.Header.Set("Content-Range", "bytes 0-79/80")
					return a
				case "html":
					return response(200, []byte("please log in"))
				case "too-many":
					a := response(200, append(data, 0))
					a.ContentLength = -1
					return a
				case "short":
					a := response(200, data[:20])
					a.ContentLength = -1
					return a
				}
				return nil
			})
			if err := m.transfer(t.Context(), c, target, "direct", 4); err == nil {
				t.Fatal("expected error")
			}
			if m.Status().Verified {
				t.Fatal("false verification")
			}
			if _, e := os.Stat(filepath.Join(m.Directory, target.Name)); !os.IsNotExist(e) {
				t.Fatal("published invalid result")
			}
			if kind == "checksum" {
				files, _ := os.ReadDir(m.Directory)
				if len(files) != 0 {
					t.Fatal("corrupt parts retained")
				}
			}
		})
	}
}
func TestMirrorFailureFallsBack(t *testing.T) {
	data, target := fixture()
	m := &Manager{Directory: t.TempDir()}
	c := simulated(data, target, func(r *http.Request) *http.Response {
		if r.URL.Host != "github.com" {
			return response(502, nil)
		}
		return nil
	})
	if err := m.transfer(t.Context(), c, target, "net", 4); err != nil {
		t.Fatal(err)
	}
	if s := verify(t, m, data); s.Fallback != "direct" || s.Route != "direct" {
		t.Fatal(s)
	}
}
func TestBenchmarkAndAutomaticSelection(t *testing.T) {
	data, target := fixture()
	m := &Manager{Directory: t.TempDir()}
	var mu sync.Mutex
	hosts := map[string]int{}
	c := simulated(data, target, func(r *http.Request) *http.Response {
		mu.Lock()
		hosts[r.URL.Host]++
		mu.Unlock()
		if r.URL.Host != "ghproxy.net" {
			time.Sleep(25 * time.Millisecond)
		}
		return nil
	})
	a := c.benchmark(t.Context(), target, false, true)
	if len(a) != 1 || a[0].Route != "direct" || !a[0].Range || a[0].Ping != -1 || len(hosts) != 1 {
		t.Fatal(a, hosts)
	}
	if err := m.run(t.Context(), Request{Route: "auto", Target: target, Workers: 2, Mirrors: true}, c); err != nil {
		t.Fatal(err)
	}
	if s := verify(t, m, data); s.Route != "net" || len(hosts) != 3 {
		t.Fatal(s, hosts)
	}
}
func TestReleaseVerificationRequired(t *testing.T) {
	data, target := fixture()
	c := simulated(data, target, nil)
	changed := target
	changed.Size++
	if _, err := c.resolve(t.Context(), changed); Code(err) != "changed" {
		t.Fatal("accepted changed release")
	}
	changed = target
	changed.Digest = "sha256:" + strings.Repeat("0", 64)
	if _, err := c.resolve(t.Context(), changed); Code(err) != "changed" {
		t.Fatal("accepted wrong pinned hash")
	}
	changed = target
	changed.Name = "nope"
	if _, err := c.resolve(t.Context(), changed); Code(err) != "changed" {
		t.Fatal("accepted missing attachment")
	}
}
