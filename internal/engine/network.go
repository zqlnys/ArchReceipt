// Package engine only handles public GitHub Releases. It is not a generic URL fetcher.
package engine

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const Version = "0.2.0-beta.2"

type fault string

func (f fault) Error() string { return string(f) }
func Code(err error) string {
	var f fault
	if errors.As(err, &f) {
		return string(f)
	}
	if errors.Is(err, context.Canceled) {
		return "paused"
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "timeout"
	}
	return "network"
}

// The user may enable third parties explicitly. Never send authentication to a mirror.
var routes = map[string]string{"direct": "github.com", "net": "ghproxy.net", "ghproxy": "gh-proxy.com"}
var githubHosts = map[string]bool{"github.com": true, "api.github.com": true, "release-assets.githubusercontent.com": true, "objects.githubusercontent.com": true, "github-releases.githubusercontent.com": true}

type Settings struct {
	Proxy string `json:"proxy"`
	Host  string `json:"host"`
	IP    string `json:"ip"`
}
type Asset struct {
	ID     int64  `json:"id,omitempty"`
	Name   string `json:"name"`
	Size   int64  `json:"size"`
	Digest string `json:"digest"`
	State  string `json:"state,omitempty"`
}
type Target struct {
	Repo string `json:"repo"`
	Tag  string `json:"tag"`
	Asset
}
type Release struct {
	Tag        string  `json:"tag_name"`
	Assets     []Asset `json:"assets"`
	Prerelease bool    `json:"prerelease"`
	Draft      bool    `json:"draft,omitempty"`
}

var repoPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$`)
var digestPattern = regexp.MustCompile(`^sha256:[a-f0-9]{64}$`)

const maxSize = 64 << 30

func validSegment(s string) bool {
	if s == "" || s == "." || s == ".." || len(s) > 255 || strings.ContainsAny(s, "/\\") || !utf8.ValidString(s) {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.In(r, unicode.Cf) {
			return false
		}
	}
	return true
}
func validRepoTag(repo, tag string) bool {
	if !repoPattern.MatchString(repo) || !validSegment(strings.Split(repo, "/")[1]) || len(tag) > 255 {
		return false
	}
	if tag != "" {
		for _, p := range strings.Split(tag, "/") {
			if !validSegment(p) {
				return false
			}
		}
	}
	return true
}

func ParseIP(host, ip string) (netip.Addr, error) {
	a, e := netip.ParseAddr(ip)
	a = a.Unmap()
	if e != nil || !githubHosts[host] || a.Zone() != "" || !a.IsGlobalUnicast() || a.IsPrivate() || a.IsLinkLocalUnicast() || a.IsLoopback() {
		return netip.Addr{}, fault("mapping")
	}
	for _, p := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.2.0/24", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4", "2001:db8::/32", "64:ff9b::/96", "2002::/16"} {
		if netip.MustParsePrefix(p).Contains(a) {
			return netip.Addr{}, fault("mapping")
		}
	}
	return a, nil
}
func proxyAddress(s string) (*url.URL, error) {
	p, e := url.Parse(s)
	if e != nil || len(s) > 1024 || p.Hostname() == "" || strings.ContainsAny(p.Hostname(), " %\\/?#@") || p.RawQuery != "" || p.ForceQuery || p.Fragment != "" || p.Path != "" && p.Path != "/" {
		return nil, fault("proxy")
	}
	switch p.Scheme {
	case "http", "https", "socks5", "socks5h":
	default:
		return nil, fault("proxy")
	}
	port, err := strconv.ParseUint(p.Port(), 10, 16)
	if err != nil || port == 0 {
		return nil, fault("proxy")
	}
	return p, nil
}

type connection struct {
	transport http.RoundTripper
	settings  Settings
	fallback  officialFallback
}

func connect(s Settings) (*connection, error) {
	d := &net.Dialer{Timeout: 8 * time.Second, KeepAlive: 20 * time.Second}
	t := &http.Transport{DialContext: d.DialContext, ForceAttemptHTTP2: true, DisableCompression: true,
		TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}, TLSHandshakeTimeout: 9 * time.Second, ResponseHeaderTimeout: 16 * time.Second, IdleConnTimeout: 30 * time.Second, MaxIdleConns: 16, MaxIdleConnsPerHost: 8, MaxConnsPerHost: 10, MaxResponseHeaderBytes: 128 << 10}
	if s.Proxy != "" {
		if s.IP != "" || s.Host != "" {
			return nil, fault("proxy-map")
		}
		if s.Proxy == "env" {
			t.Proxy = http.ProxyFromEnvironment
		} else {
			p, err := proxyAddress(s.Proxy)
			if err != nil {
				return nil, err
			}
			t.Proxy = http.ProxyURL(p)
		}
	} else if s.IP != "" || s.Host != "" {
		ip, err := ParseIP(s.Host, s.IP)
		if err != nil {
			return nil, err
		}
		t.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			if h, p, e := net.SplitHostPort(addr); e == nil && h == s.Host {
				addr = net.JoinHostPort(ip.String(), p)
			}
			return d.DialContext(ctx, network, addr)
		}
	}
	return &connection{transport: t, settings: s}, nil
}
func (c *connection) close() {
	if t, ok := c.transport.(interface{ CloseIdleConnections() }); ok {
		t.CloseIdleConnections()
	}
}
func allowed(u *url.URL, route string) bool {
	if u == nil || u.Scheme != "https" || u.User != nil || u.Port() != "" && u.Port() != "443" || u.Opaque != "" || u.Fragment != "" {
		return false
	}
	h := strings.ToLower(u.Hostname())
	if route == "api" || route == "asset-api" {
		return h == "api.github.com"
	}
	return routes[route] != "" && ((h != "api.github.com" && githubHosts[h]) || h == routes[route])
}
func (c *connection) get(ctx context.Context, link, route, span string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil || !allowed(req.URL, route) {
		return nil, fault("address")
	}
	redirectRoute := route
	if route == "asset-api" {
		redirectRoute = "direct"
	}
	client := &http.Client{Transport: c.transport, CheckRedirect: func(next *http.Request, via []*http.Request) error {
		if len(via) > 5 || route == "api" || !allowed(next.URL, redirectRoute) {
			return fault("redirect")
		}
		next.Header.Del("Referer")
		return nil
	}}
	req.Header.Set("User-Agent", "ArchReceipt/"+Version)
	req.Header.Set("Accept-Encoding", "identity")
	if route == "api" {
		req.Header.Set("Accept", "application/vnd.github+json")
	} else {
		req.Header.Set("Accept", "application/octet-stream")
	}
	if span != "" {
		req.Header.Set("Range", span)
	}
	return client.Do(req)
}
func (c *connection) readJSON(ctx context.Context, link string, result any) error {
	resp, e := c.get(ctx, link, "api", "")
	if e != nil {
		return e
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 200:
	case 404:
		return fault("not-found")
	case 403, 429:
		return fault("rate")
	default:
		return fault("network")
	}
	const limit = 5 << 20
	data, e := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if e != nil || len(data) > limit || json.Unmarshal(data, result) != nil {
		return fault("metadata")
	}
	return nil
}

func (c *connection) release(ctx context.Context, repo, tag string, allowPreview bool) (Release, error) {
	var r Release
	if !validRepoTag(repo, tag) {
		return r, fault("address")
	}
	base := "https://api.github.com/repos/" + repo + "/releases"
	link := base + "/latest"
	if tag != "" {
		link = base + "/tags/" + url.PathEscape(tag)
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	err := c.readJSON(ctx, link, &r)
	if err != nil {
		// Only repository lookups can opt into a preview. Transfers always use an exact tag.
		if !allowPreview || tag != "" || !errors.Is(err, fault("not-found")) {
			return Release{}, err
		}
		var list []Release
		if e := c.readJSON(ctx, base+"?per_page=1", &list); e != nil {
			return Release{}, e
		}
		if len(list) != 1 || !list[0].Prerelease || list[0].Draft {
			return Release{}, err
		}
		r = list[0]
	}
	if r.Draft || r.Tag == "" || !validRepoTag(repo, r.Tag) || tag != "" && r.Tag != tag || r.Assets == nil || len(r.Assets) > 1000 {
		return Release{}, fault("metadata")
	}
	out := r.Assets[:0]
	for _, a := range r.Assets {
		if a.State != "uploaded" || !validSegment(a.Name) {
			continue
		}
		a.Digest = strings.ToLower(a.Digest)
		if !digestPattern.MatchString(a.Digest) {
			a.Digest = ""
		}
		out = append(out, a)
	}
	r.Assets = out
	return r, nil
}
func Lookup(ctx context.Context, s Settings, repo, tag string, allowPreview bool) (Release, error) {
	c, e := connect(s)
	if e != nil {
		return Release{}, e
	}
	defer c.close()
	return c.release(ctx, repo, tag, allowPreview)
}
func (c *connection) resolve(ctx context.Context, t Target) (Target, error) {
	if !validSegment(t.Name) || t.Tag == "" || !validRepoTag(t.Repo, t.Tag) {
		return t, fault("address")
	}
	r, e := c.release(ctx, t.Repo, t.Tag, false)
	if e != nil {
		return t, e
	}
	for _, a := range r.Assets {
		if a.Name != t.Name {
			continue
		}
		// The previously displayed asset must still be the one GitHub describes.
		if t.Size != a.Size || t.Digest != a.Digest {
			return t, fault("changed")
		}
		if a.Size <= 0 || a.Size > maxSize {
			return t, fault("size")
		}
		t.Asset = a
		if !safeFilename(t.Name) {
			return t, fault("filename")
		}
		return t, nil
	}
	return t, fault("changed")
}
func (t Target) link(route string) string {
	direct := "https://github.com/" + t.Repo + "/releases/download/" + url.PathEscape(t.Tag) + "/" + url.PathEscape(t.Name)
	if route == "direct" {
		return direct
	}
	return "https://" + routes[route] + "/" + direct
}
func validSpan(r *http.Response, start, end, total int64) bool {
	return r.StatusCode == http.StatusPartialContent && r.Header.Get("Content-Range") == fmt.Sprintf("bytes %d-%d/%d", start, end, total) && (r.ContentLength < 0 || r.ContentLength == end-start+1) && identity(r)
}

// A rejected range can be retried as a full GET unless the server contradicts the pinned size.
func rangeRejected(r *http.Response, total int64) bool {
	value := r.Header.Get("Content-Range")
	return r.StatusCode == http.StatusRequestedRangeNotSatisfiable &&
		(value == "" || value == fmt.Sprintf("bytes */%d", total))
}
func identity(r *http.Response) bool {
	v := r.Header.Get("Content-Encoding")
	return v == "" || strings.EqualFold(v, "identity")
}
