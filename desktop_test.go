package main

import (
	"archreceipt.local/desktop/internal/engine"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOnlyAuthenticatedLocalRequests(t *testing.T) {
	host := "127.0.0.1:10000"
	s := &server{host, "not-a-real-session", page(), &engine.Manager{Directory: t.TempDir()}, make(chan struct{}, 1)}
	makeReq := func(body string) *http.Request {
		r := httptest.NewRequest(http.MethodPost, "http://"+host+"/api/status", strings.NewReader(body))
		r.Header.Set("Origin", "http://"+host)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-ArchReceipt", s.secret)
		return r
	}
	for _, key := range []string{"Origin", "X-ArchReceipt", "Content-Type", "Host", "method"} {
		r := makeReq("{}")
		if key == "Host" {
			r.Host = "external.test"
		} else if key == "method" {
			r.Method = "GET"
		} else {
			r.Header.Set(key, "bad")
		}
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code < 400 {
			t.Fatal("unprotected", key)
		}
	}
	for _, body := range []string{`{"url":"https://x.example"}`, `{} {}`, strings.Repeat(" ", 8194) + "{}"} {
		w := httptest.NewRecorder()
		s.ServeHTTP(w, makeReq(body))
		if w.Code != 400 {
			t.Fatal("bad input", w.Code)
		}
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, makeReq("{}"))
	if w.Code != 200 || w.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("status", w.Code)
	}
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("GET", "http://"+host+"/", nil))
	html := w.Body.String()
	if strings.Contains(html, s.secret) || strings.Contains(html, `<script src="`) || !strings.Contains(html, `connect-src 'self'`) || strings.Count(html, "<script data-inspector>") != 4 {
		t.Fatal("bad embedded shell")
	}
}
