package engine

import (
	"context"
	"sync"
	"time"
)

type Status struct {
	ID       uint64 `json:"id"`
	State    string `json:"state"`
	Repo     string `json:"repo"`
	Tag      string `json:"tag"`
	Name     string `json:"name"`
	Route    string `json:"route"`
	Size     int64  `json:"size"`
	Received int64  `json:"received"`
	Reused   int64  `json:"reused"`
	Workers  int    `json:"workers"`
	Fallback string `json:"fallback,omitempty"`
	ViaAPI   bool   `json:"viaAPI,omitempty"`
	Digest   string `json:"digest,omitempty"`
	Verified bool   `json:"verified"`
	Path     string `json:"path,omitempty"`
	Error    string `json:"error,omitempty"`
	Started  int64  `json:"started"`
}
type Manager struct {
	Directory string
	mu        sync.Mutex
	info      Status
	cancel    context.CancelFunc
}

func (m *Manager) Start(q Request) (Status, error) {
	if e := q.validate(); e != nil {
		return Status{}, e
	}
	c, e := connect(q.Settings)
	if e != nil {
		return Status{}, e
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cancel != nil {
		c.close()
		return Status{}, fault("busy")
	}
	m.info = Status{ID: m.info.ID + 1, State: "resolving", Name: q.Target.Name, Repo: q.Target.Repo, Tag: q.Target.Tag, Size: q.Target.Size, Route: q.Route, Started: time.Now().UnixMilli()}
	ctx, cancel := context.WithCancel(context.Background())
	m.cancel = cancel
	go func() {
		defer c.close()
		defer cancel()
		err := m.run(ctx, q, c)
		m.mu.Lock()
		defer m.mu.Unlock()
		m.cancel = nil
		switch {
		case err == nil:
			m.info.State = "done"
		case ctx.Err() != nil:
			m.info.State = "paused"
		default:
			m.info.State = "failed"
			m.info.Error = Code(err)
		}
	}()
	return m.info, nil
}
func (m *Manager) Status() Status { m.mu.Lock(); defer m.mu.Unlock(); return m.info }
func (m *Manager) Pause(id uint64) Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cancel != nil && m.info.ID == id {
		m.cancel()
	}
	return m.info
}
func (m *Manager) change(f func(*Status)) { m.mu.Lock(); defer m.mu.Unlock(); f(&m.info) }
func (m *Manager) run(ctx context.Context, q Request, c *connection) error {
	t, e := c.resolve(ctx, q.Target)
	if e != nil {
		return e
	}
	route := q.Route
	if route == "auto" {
		m.change(func(s *Status) { s.State = "probing" })
		probes := c.benchmark(ctx, t, q.Mirrors, false)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if len(probes) == 0 || probes[0].Error != "" {
			return fault("unreachable")
		}
		route = probes[0].Route
		if !probes[0].Range && q.Workers > 1 && t.Digest != "" && t.Size > sampleSize {
			q.Workers = 1
			m.change(func(s *Status) { s.Fallback = "single" })
		}
	}
	err := m.transfer(ctx, c, t, route, q.Workers)
	if c.fallback.active.Load() {
		m.change(func(s *Status) { s.ViaAPI = s.Route == "direct" })
	}
	return err
}
