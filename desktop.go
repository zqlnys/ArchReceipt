// Desktop entry point. No browser extensions or elevated web server are required.
package main

import (
	"archreceipt.local/desktop/internal/engine"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

//go:embed index.html src/*.css src/*.js docs/GO-LICENSE.txt
var assets embed.FS
var localFile = regexp.MustCompile(`<script src="(src/[\w.-]+\.js)"></script>|<link rel="stylesheet" href="(src/[\w.-]+\.css)"\s*/?>`)

func page() []byte {
	data, e := assets.ReadFile("index.html")
	if e != nil {
		panic(e)
	}
	data = bytes.Replace(data, []byte("connect-src https://api.github.com"), []byte("connect-src 'self'"), 1)
	data = bytes.Replace(data, []byte("<head>"), []byte(`<head><meta name="arch-desktop" content="local">`), 1)
	return localFile.ReplaceAllFunc(data, func(tag []byte) []byte {
		m := localFile.FindSubmatch(tag)
		name := string(m[1]) + string(m[2])
		raw, e := assets.ReadFile(name)
		if e != nil {
			panic(e)
		}
		if strings.HasSuffix(name, ".css") {
			return []byte("<style>\n" + string(raw) + "\n</style>")
		}
		attr := ""
		switch name {
		case "src/core.js", "src/native.js", "src/archives.js", "src/labels.js":
			attr = " data-inspector"
		}
		return []byte("<script" + attr + ">\n" + string(raw) + "\n</script>")
	})
}

type server struct {
	host, secret string
	home         []byte
	jobs         *engine.Manager
	gate         chan struct{}
}
type input struct {
	engine.Request
	AllowPreview bool                `json:"allowPreview"`
	Hosts        engine.HostsRequest `json:"hosts"`
	ID           uint64              `json:"id"`
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if r.Host != s.host || r.URL.RawQuery != "" || r.URL.RawPath != "" {
		http.NotFound(w, r)
		return
	}
	if r.URL.Path == "/" && r.Method == http.MethodGet {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(s.home)
		return
	}
	if r.Method != http.MethodPost || r.Header.Get("Origin") != "http://"+s.host || r.Header.Get("Content-Type") != "application/json" || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-ArchReceipt")), []byte(s.secret)) != 1 {
		http.Error(w, "Access denied", http.StatusForbidden)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	var q input
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	d.DisallowUnknownFields()
	if d.Decode(&q) != nil || d.Decode(new(any)) != io.EOF {
		http.Error(w, `{"error":"input"}`, 400)
		return
	}
	var result any
	var err error
	ctx := r.Context()
	if r.URL.Path == "/api/read" || r.URL.Path == "/api/probe" || r.URL.Path == "/api/diagnose" || r.URL.Path == "/api/apply" {
		select {
		case s.gate <- struct{}{}:
			defer func() { <-s.gate }()
		default:
			http.Error(w, `{"error":"busy"}`, 409)
			return
		}
	}
	switch r.URL.Path {
	case "/api/read":
		result, err = engine.Lookup(ctx, q.Settings, q.Target.Repo, q.Target.Tag, q.AllowPreview)
	case "/api/diagnose":
		result, err = engine.Diagnose(ctx, q.Settings, q.Mirrors)
	case "/api/probe":
		result, err = engine.Benchmark(ctx, q.Request)
	case "/api/start":
		result, err = s.jobs.Start(q.Request)
	case "/api/pause":
		result = s.jobs.Pause(q.ID)
	case "/api/status":
		result = s.jobs.Status()
	case "/api/hosts":
		result, err = engine.PreviewHosts(q.Hosts)
	case "/api/apply":
		result, err = engine.ApplyHosts(q.Hosts, true)
	case "/api/folder":
		status := s.jobs.Status()
		if status.State != "done" || status.ID != q.ID {
			http.Error(w, `{"error":"folder"}`, 409)
			return
		}
		if open(s.jobs.Directory) != nil {
			http.Error(w, `{"error":"folder"}`, 400)
			return
		}
		result = map[string]bool{"opened": true}
	default:
		http.NotFound(w, r)
		return
	}
	if err != nil {
		w.WriteHeader(400)
		result = map[string]string{"error": engine.Code(err)}
	}
	_ = json.NewEncoder(w).Encode(result)
}
func open(item string) error {
	var c *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		c = exec.Command("open", item)
	case "windows":
		c = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", item)
	default:
		c = exec.Command("xdg-open", item)
	}
	if e := c.Start(); e != nil {
		return e
	}
	go c.Wait()
	return nil
}
func main() {
	// Administrative mode is a separate one-shot process. Never run a privileged HTTP helper in that mode.
	if len(os.Args) >= 2 && os.Args[1] == "--hosts-update" {
		if len(os.Args) != 4 {
			os.Exit(2)
		}
		q, e := engine.ParseUpdate(os.Args[2], os.Args[3])
		if e == nil {
			var p engine.Preview
			p, e = engine.ApplyHosts(q, false)
			if e == nil {
				fmt.Println("Hosts backup", p.Backup)
				return
			}
		}
		fmt.Fprintln(os.Stderr, "Hosts update failed", engine.Code(e))
		os.Exit(1)
	}
	headless := flag.Bool("no-open", false, "print the private loopback URL without launching a browser")
	dir := flag.String("dir", "", "download directory (default is Downloads/ArchReceipt in your home folder)")
	version := flag.Bool("version", false, "print the version")
	notices := flag.Bool("notices", false, "show the Go runtime license")
	flag.Parse()
	if *notices {
		data, _ := assets.ReadFile("docs/GO-LICENSE.txt")
		os.Stdout.Write(data)
		return
	}
	if *version {
		fmt.Println("ArchReceipt", engine.Version)
		return
	}
	if *dir == "" {
		home, e := os.UserHomeDir()
		if e != nil {
			fmt.Fprintln(os.Stderr, "Choose a folder with -dir")
			os.Exit(1)
		}
		*dir = filepath.Join(home, "Downloads", "ArchReceipt")
	}
	folder, e := filepath.Abs(*dir)
	if e != nil {
		fmt.Fprintln(os.Stderr, "Invalid directory")
		os.Exit(1)
	}
	ln, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		fmt.Fprintln(os.Stderr, "Cannot listen on loopback")
		os.Exit(1)
	}
	app := &server{ln.Addr().String(), rand.Text(), page(), &engine.Manager{Directory: folder}, make(chan struct{}, 1)}
	url := "http://" + app.host + "/#session=" + app.secret
	fmt.Println("ArchReceipt", engine.Version, "· Keep this window open. Press Ctrl+C to stop.\nDownloads →", folder, "\nPrivate local link (do not share)\n"+url)
	srv := &http.Server{Handler: app, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 2 * time.Minute, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	go func() { <-ctx.Done(); app.jobs.Pause(app.jobs.Status().ID); _ = srv.Close() }()
	if !*headless {
		_ = open(url)
	}
	if e = srv.Serve(ln); e != nil && !errors.Is(e, http.ErrServerClosed) {
		fmt.Fprintln(os.Stderr, "Local server stopped")
		os.Exit(1)
	}
}
