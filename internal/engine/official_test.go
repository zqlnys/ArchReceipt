package engine

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

func TestOfficialAssetRecovery(t *testing.T) {
	for _, route := range []string{"direct", "auto"} {
		t.Run(route, func(t *testing.T) {
			data, target := fixture()
			target.ID = 42
			var calls, ranges atomic.Int32
			c := simulated(data, target, nil)
			base := c.transport
			c.transport = rtFunc(func(req *http.Request) (*http.Response, error) {
				if req.Header.Get("Authorization") != "" || req.Header.Get("Referer") != "" {
					t.Error("unexpected credentials or referrer")
				}
				switch req.URL.Host {
				case "github.com":
					return nil, io.ErrUnexpectedEOF
				case "api.github.com":
					if strings.Contains(req.URL.Path, "/releases/tags/") {
						return base.RoundTrip(req)
					}
					calls.Add(1)
					if req.URL.Path != "/repos/team/app/releases/assets/42" ||
						req.Header.Get("Accept") != "application/octet-stream" {
						t.Error("expected pinned official asset request")
					}
					r := response(302, nil)
					r.Header.Set("Location", "https://release-assets.githubusercontent.com/fixture?temporary=local")
					return r, nil
				case "release-assets.githubusercontent.com":
					if req.Header.Get("Range") == "" || req.URL.RawQuery != "temporary=local" {
						t.Error("lost range or redirected URL")
					}
					ranges.Add(1)
					r, e := base.RoundTrip(req)
					r.Request = req
					return r, e
				default:
					t.Error("unexpected network host")
					return nil, fault("address")
				}
			})
			target.ID = 777 // Caller-supplied IDs must be ignored in favor of refreshed metadata.
			m := &Manager{Directory: t.TempDir()}
			if err := m.run(t.Context(), Request{Target: target, Workers: 4, Route: route}, c); err != nil {
				t.Fatal(err)
			}
			s := verify(t, m, data)
			status, _ := json.Marshal(s)
			if !s.ViaAPI || calls.Load() != 1 || ranges.Load() < 2 || strings.Contains(string(status), "temporary=") {
				t.Fatal(s, calls.Load(), ranges.Load())
			}
		})
	}
}

func TestOfficialAssetRecoveryLimits(t *testing.T) {
	for _, tc := range []string{"unsigned", "no-id", "denied", "unsafe-redirect", "api-rate", "api-redirect", "api-direct", "cancelled"} {
		t.Run(tc, func(t *testing.T) {
			data, target := fixture()
			target.ID = 42
			var apiCalls atomic.Int32
			if tc == "unsigned" {
				target.Digest = ""
			}
			if tc == "no-id" {
				target.ID = 0
			}
			c := &connection{transport: rtFunc(func(req *http.Request) (*http.Response, error) {
				switch req.URL.Host {
				case "github.com":
					if tc == "denied" {
						return response(403, nil), nil
					}
					if tc == "unsafe-redirect" {
						r := response(302, nil)
						r.Header.Set("Location", "https://example.invalid/unapproved")
						return r, nil
					}
					if tc == "cancelled" {
						return nil, context.Canceled
					}
					return nil, io.EOF
				case "api.github.com":
					apiCalls.Add(1)
					if tc == "api-rate" {
						return response(429, nil), nil
					}
					if tc == "api-redirect" {
						r := response(302, nil)
						r.Header.Set("Location", "https://ghproxy.net/unapproved")
						return r, nil
					}
					return response(200, data), nil
				default:
					t.Error("unexpected host")
					return nil, fault("address")
				}
			})}
			m := &Manager{Directory: t.TempDir()}
			err := m.transfer(t.Context(), c, target, "direct", 1)
			if tc == "api-direct" {
				if err != nil {
					t.Fatal(err)
				}
				verify(t, m, data)
			} else if err == nil || m.Status().Path != "" {
				t.Fatal("unexpected publication")
			}
			if strings.HasPrefix(tc, "api-") {
				if apiCalls.Load() != 1 {
					t.Fatal("expected one official asset request")
				}
			} else if apiCalls.Load() != 0 {
				t.Fatal("unexpected retry")
			}
			if tc == "api-redirect" && Code(err) != "redirect" || tc == "api-rate" && Code(err) != "rate" {
				t.Fatal(err)
			}
		})
	}
}
