package engine

import (
	"context"
	"io"
	"net/http"
	"os/exec"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Request struct {
	Target   Target   `json:"target"`
	Settings Settings `json:"settings"`
	Route    string   `json:"route"`
	Mirrors  bool     `json:"mirrors"`
	Workers  int      `json:"workers"`
}

func (q Request) validate() error {
	if q.Route != "auto" && routes[q.Route] == "" {
		return fault("route")
	}
	if q.Route != "" && q.Route != "direct" && q.Route != "auto" && !q.Mirrors {
		return fault("consent")
	}
	if q.Mirrors && q.Target.Digest == "" {
		return fault("unsigned")
	}
	switch q.Workers {
	case 1, 2, 4, 8:
	default:
		return fault("workers")
	}
	return nil
}

type Probe struct {
	Route   string  `json:"route"`
	Host    string  `json:"host"`
	Latency int64   `json:"latency"`
	Ping    float64 `json:"ping"`
	Elapsed int64   `json:"elapsed"`
	Speed   int64   `json:"speed"`
	Range   bool    `json:"range"`
	Error   string  `json:"error,omitempty"`
}

const sampleSize = 256 << 10

// Only one echo request to each of the hard-coded route endpoints.
// ICMP doesn't go through proxies, so suppress it when that could mislead the user.
var pingTime = regexp.MustCompile(`(?i)[=<]\s*([0-9]+(?:[.,][0-9]+)?)\s*ms`)

func parsePing(raw []byte) float64 {
	m := pingTime.FindSubmatch(raw)
	if len(m) != 2 {
		return -1
	}
	n, e := strconv.ParseFloat(strings.ReplaceAll(string(m[1]), ",", "."), 64)
	if e != nil {
		return -1
	}
	return n
}
func pingHost(ctx context.Context, host string, s Settings) float64 {
	if s.Proxy != "" || s.IP != "" {
		return -1
	}
	if !githubHosts[host] && host != routes["net"] && host != routes["ghproxy"] {
		return -1
	}
	count := "-c"
	if runtime.GOOS == "windows" {
		count = "-n"
	}
	ctx, cancel := context.WithTimeout(ctx, 2400*time.Millisecond)
	defer cancel()
	raw, e := exec.CommandContext(ctx, "ping", count, "1", host).Output()
	if e != nil {
		return -1
	}
	return parsePing(raw)
}
func (c *connection) sample(ctx context.Context, t Target, route string) (p Probe) {
	p = Probe{Host: routes[route], Route: route, Ping: -1}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	n := min(int64(sampleSize), t.Size)
	start := time.Now()
	r, e := c.getAsset(ctx, t, route, "bytes=0-"+strconv.FormatInt(n-1, 10))
	if e == nil && rangeRejected(r, t.Size) {
		r.Body.Close()
		r, e = c.getAsset(ctx, t, route, "")
	}
	if route == "direct" && c.fallback.active.Load() {
		p.Host = "api.github.com"
	}
	p.Latency = max(1, time.Since(start).Milliseconds())
	if e != nil {
		p.Error = Code(e)
		return
	}
	defer r.Body.Close()
	if validSpan(r, 0, n-1, t.Size) {
		p.Range = true
	} else if !fullResponse(r, t.Size) {
		p.Error = "response"
		return
	}
	if route != "direct" && strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "text/html") {
		p.Error = "response"
		return
	}
	read, e := io.Copy(io.Discard, io.LimitReader(r.Body, n))
	if e != nil || read != n {
		p.Error = "incomplete"
		return
	}
	p.Elapsed = max(1, time.Since(start).Milliseconds())
	p.Speed = read * 1000 / p.Elapsed
	return
}
func fullResponse(r *http.Response, size int64) bool {
	return r.StatusCode == http.StatusOK && identity(r) && (r.ContentLength < 0 || r.ContentLength == size) && r.Header.Get("Content-Range") == ""
}
func (c *connection) benchmark(ctx context.Context, t Target, mirrors, echo bool) []Probe {
	list := []string{"direct"}
	if mirrors && t.Digest != "" {
		list = append(list, "net", "ghproxy")
	}
	out := make([]Probe, len(list))
	var wg sync.WaitGroup
	for i, key := range list {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ch := make(chan float64, 1)
			if echo {
				go func() { ch <- pingHost(ctx, routes[key], c.settings) }()
			} else {
				ch <- -1
			}
			p := c.sample(ctx, t, key)
			p.Ping = <-ch
			if p.Host != routes[key] {
				p.Ping = -1
			}
			out[i] = p
		}()
	}
	wg.Wait()
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if (a.Error == "") != (b.Error == "") {
			return a.Error == ""
		}
		return a.Speed > b.Speed
	})
	return out
}
func Benchmark(ctx context.Context, q Request) ([]Probe, error) {
	if e := q.validate(); e != nil {
		return nil, e
	}
	c, e := connect(q.Settings)
	if e != nil {
		return nil, e
	}
	defer c.close()
	t, e := c.resolve(ctx, q.Target)
	if e != nil {
		return nil, e
	}
	return c.benchmark(ctx, t, q.Mirrors, true), nil
}

// A connectivity check is useful even if the public release API cannot be reached.
// An HTTP status here means TLS and HTTP worked, not that any asset is available.
type Check struct {
	Host  string  `json:"host"`
	Ping  float64 `json:"ping"`
	HTTPS int64   `json:"https"`
	HTTP  int     `json:"http"`
}

func Diagnose(ctx context.Context, s Settings, mirrors bool) ([]Check, error) {
	c, e := connect(s)
	if e != nil {
		return nil, e
	}
	defer c.close()
	return c.diagnose(ctx, mirrors), nil
}
func (c *connection) diagnose(ctx context.Context, mirrors bool) []Check {
	hosts := []string{"github.com", "api.github.com", "release-assets.githubusercontent.com"}
	if c.settings.Host != "" && c.settings.Host != "github.com" && c.settings.Host != "api.github.com" && c.settings.Host != "release-assets.githubusercontent.com" && githubHosts[c.settings.Host] {
		hosts = append(hosts, c.settings.Host)
	}
	if mirrors {
		hosts = append(hosts, routes["net"], routes["ghproxy"])
	}
	client := &http.Client{Transport: c.transport, Timeout: 9 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	out := make([]Check, len(hosts))
	var wg sync.WaitGroup
	for i, h := range hosts {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ch := make(chan float64, 1)
			go func() { ch <- pingHost(ctx, h, c.settings) }()
			r, _ := http.NewRequestWithContext(ctx, http.MethodHead, "https://"+h+"/", nil)
			r.Header.Set("User-Agent", "ArchReceipt/"+Version)
			start := time.Now()
			response, e := client.Do(r)
			row := Check{Host: h}
			if e == nil {
				row.HTTPS = max(1, time.Since(start).Milliseconds())
				row.HTTP = response.StatusCode
				response.Body.Close()
			}
			row.Ping = <-ch
			out[i] = row
		}()
	}
	wg.Wait()
	return out
}
