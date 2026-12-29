package engine

import (
	"bytes"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const testIP = "140.82.112.4"

func TestControlledEndpointsAndMappings(t *testing.T) {
	for _, s := range []string{"http://github.com/", "https://evil.example/", "https://127.0.0.1/", "https://github.com.evil.test/", "https://github.com:8000/", "https://a@github.com/", "https://api.github.com/", "https://ghproxy.net/"} {
		u, _ := url.Parse(s)
		if allowed(u, "direct") {
			t.Fatal("permitted", s)
		}
	}
	for _, s := range []string{"https://release-assets.githubusercontent.com/signed?x=y", "https://github.com/a/b/releases/download/v1/a.exe"} {
		u, _ := url.Parse(s)
		if !allowed(u, "direct") {
			t.Fatal("rejected", s)
		}
	}
	for _, s := range []string{"localhost", "10.0.0.1", "127.0.0.1", "::ffff:127.0.0.1", "::1", "192.168.0.1", "8.8.8.8\nexample", "100.64.0.1", "fe80::1", "0.0.0.0", "198.51.100.1", "::"} {
		if _, e := ParseIP("github.com", s); e == nil {
			t.Fatal("bad IP", s)
		}
	}
	if _, e := ParseIP("other.com", testIP); e == nil {
		t.Fatal("hostname")
	}
	if _, e := connect(Settings{Host: "github.com", IP: testIP, Proxy: "env"}); e == nil {
		t.Fatal("ambiguous proxy")
	}
	if _, e := connect(Settings{Host: "github.com", IP: testIP}); e != nil {
		t.Fatal(e)
	}
	for _, s := range []string{"https://user:key@proxy.example:1234", "socks5://127.0.0.1:7890", "http://[::1]:8080", "socks5h://localhost:9999"} {
		if _, e := proxyAddress(s); e != nil {
			t.Fatal(e)
		}
	}
	for _, s := range []string{"file:///tmp/x", "http://127.0.0.1", "ftp://proxy:80", "https://proxy:1/a", "socks5://proxy:0", "http://user@proxy:99000"} {
		if _, e := proxyAddress(s); e == nil {
			t.Fatal("proxy", s)
		}
	}
	for _, s := range []string{"../a", "a/b", "a\\b", "test:zone", "CON.exe", "NUL", "com1.zip", "back\u202eexe", "ab.", "abc ", ".env"} {
		if safeFilename(s) {
			t.Fatal("name", s)
		}
	}
	for _, s := range []string{"a/..", "evil.org/a", "a/b/c", "a/b\n/foo", "a:b/abc"} {
		if validRepoTag(s, "") {
			t.Fatal("repo", s)
		}
	}
	for _, s := range []string{"..", "../a", "a/../b", "foo\\bar", "a\nb"} {
		if validRepoTag("owner/repo", s) {
			t.Fatal("tag", s)
		}
	}
}
func TestNoImplicitMirrorUse(t *testing.T) {
	_, a := fixture()
	for _, q := range []Request{{Target: a, Workers: 4, Route: "ghproxy"}, {Workers: 4, Route: "auto", Mirrors: true}, {Target: a, Route: "direct", Workers: 9}, {Target: a, Workers: 2, Route: "https://evil.test"}} {
		if q.validate() == nil {
			t.Fatal(q)
		}
	}
	if parsePing([]byte("time=12.3 ms")) != 12.3 || parsePing([]byte("failure")) != -1 {
		t.Fatal("ping parsing")
	}
	c := &connection{transport: rtFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "github.com" {
			t.Fatal("third party contacted")
		}
		d := response(302, nil)
		d.Header.Set("Location", "https://ghproxy.net/private")
		return d, nil
	})}
	if _, e := c.get(t.Context(), a.link("direct"), "direct", ""); Code(e) != "redirect" {
		t.Fatal(e)
	}
}
func TestHostsWriteUpdateUndoOnlyInTempDir(t *testing.T) {
	for _, original := range []string{"", "# café\n127.0.0.1 localhost", "# café\r\n127.0.0.1 localhost\r\n", "\ufeff# example\n\n\n"} {
		path := filepath.Join(t.TempDir(), "hosts")
		err := os.WriteFile(path, []byte(original), 0640)
		if err != nil {
			t.Fatal(err)
		}
		q := HostsRequest{Host: "github.com", IP: testIP}
		for i := 0; i < 3; i++ {
			raw, _ := os.ReadFile(path)
			if i == 1 {
				q = HostsRequest{Host: "api.github.com", IP: testIP}
			}
			if i == 2 {
				q = HostsRequest{Remove: true}
			}
			plan, expected, e := hostsPlan(raw, q)
			if e != nil || !plan.Changed {
				t.Fatal(e, plan)
			}
			if _, e := commitHosts(path, q); Code(e) != "stale" {
				t.Fatal("preview bypass")
			}
			q.Revision = plan.Revision
			got, e := commitHosts(path, q)
			if e != nil {
				t.Fatal(e)
			}
			backup, e := os.ReadFile(got.Backup)
			if e != nil || !bytes.Equal(backup, raw) {
				t.Fatal("backup")
			}
			written, _ := os.ReadFile(path)
			if !bytes.Equal(written, expected) {
				t.Fatal("unexpected bytes")
			}
			if _, e := commitHosts(path, q); Code(e) != "stale" {
				t.Fatal("reused stale revision")
			}
		}
		restored, _ := os.ReadFile(path)
		if string(restored) != original {
			t.Fatalf("not exact: %q", restored)
		}
	}
}
func TestHostsRejectChangesConflictsAndSymlinks(t *testing.T) {
	q := HostsRequest{Host: "github.com", IP: testIP}
	for _, s := range []string{"127.0.0.1 localhost GitHub.COM. # mine\n", begin + "\n", end + "\n", begin + "\n1.1.1.1\tgithub.com\njunk\n" + end + "\n", "x\x00y"} {
		if _, _, e := hostsPlan([]byte(s), q); e == nil {
			t.Fatal("accepted malformed hosts")
		}
	}
	if _, e := ParseUpdate(strings.Repeat("a", 64), "github.com="+testIP+" extra"); e == nil {
		t.Fatal("malformed update")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "hosts")
	os.WriteFile(path, []byte("# mine"), 0600)
	p, _, _ := hostsPlan([]byte("# mine"), q)
	q.Revision = p.Revision
	os.WriteFile(path, []byte("# now changed"), 0600)
	if _, e := commitHosts(path, q); Code(e) != "stale" {
		t.Fatal("external change overwritten")
	}
	if os.Symlink(path, path+".link") == nil {
		if _, _, e := readHosts(path + ".link"); e == nil {
			t.Fatal("followed symlink")
		}
	}
}
func TestDiagnosticsDoNotRequireAnyAsset(t *testing.T) {
	c := &connection{settings: Settings{Proxy: "env"}, transport: rtFunc(func(r *http.Request) (*http.Response, error) {
		if r.Method != "HEAD" || r.URL.Path != "/" {
			t.Error("diagnostics must not download an asset")
		}
		return response(404, nil), nil
	})}
	rows := c.diagnose(t.Context(), false)
	if len(rows) != 3 || rows[0].Ping != -1 || rows[0].HTTPS == 0 || rows[0].HTTP != 404 {
		t.Fatal(rows)
	}
	for _, row := range rows {
		if !githubHosts[row.Host] {
			t.Fatal(row)
		}
	}
	if n := len(c.diagnose(t.Context(), true)); n != 5 {
		t.Fatal(n)
	}
}
