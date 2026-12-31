package engine

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"sync"
	"sync/atomic"
)

// Each connection belongs to one lookup, probe or download. Keep a redirected
// asset URL in memory only for this operation, so ranges share one API request.
type officialFallback struct {
	active atomic.Bool
	once   sync.Once
	id     int64
	link   string
	err    error
}

func transportFailure(err error) bool {
	var op *net.OpError
	var n net.Error
	return errors.As(err, &op) || (errors.As(err, &n) && n.Timeout()) ||
		errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
}

func (c *connection) getAsset(ctx context.Context, t Target, route, span string) (*http.Response, error) {
	// resolve replaces the request's Asset (including ID) with the GitHub record.
	// Neither an HTTP error nor a rejected redirect can trigger the alternate path.
	if route != "direct" || t.ID <= 0 || t.Digest == "" {
		return c.get(ctx, t.link(route), route, span)
	}
	f := &c.fallback
	if !f.active.Load() {
		resp, err := c.get(ctx, t.link(route), route, span)
		if err == nil || ctx.Err() != nil || !transportFailure(err) {
			return resp, err
		}
		f.active.Store(true)
	}
	link := "https://api.github.com/repos/" + t.Repo + "/releases/assets/" + strconv.FormatInt(t.ID, 10)
	var first *http.Response
	f.once.Do(func() {
		f.id = t.ID
		first, f.err = c.get(ctx, link, "asset-api", span)
		if f.err != nil {
			return
		}
		if first.StatusCode == 403 || first.StatusCode == 429 {
			first.Body.Close()
			f.err = fault("rate")
			return
		}
		if first.Request != nil && allowed(first.Request.URL, "direct") {
			f.link = first.Request.URL.String()
		}
	})
	if ctx.Err() != nil {
		if first != nil && f.err == nil {
			first.Body.Close()
		}
		return nil, ctx.Err()
	}
	if f.id != t.ID {
		return nil, fault("changed")
	}
	if f.err != nil {
		return nil, f.err
	}
	if first != nil {
		return first, nil
	}
	if f.link != "" {
		return c.get(ctx, f.link, "direct", span)
	}
	// GitHub can also stream the bytes directly without a redirect.
	return c.get(ctx, link, "asset-api", span)
}
