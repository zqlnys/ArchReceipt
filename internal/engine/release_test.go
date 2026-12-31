package engine

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestReleasePreviewOnlyForUnpinnedRepository(t *testing.T) {
	preview := Release{
		Tag: "v1-beta", Prerelease: true,
		Assets: []Asset{{Name: "app.exe", State: "uploaded"}, {Name: "pending.exe", State: "new"}},
	}
	for _, tc := range []struct {
		name, tag string
		allow     bool
		status    int
		list      []Release
		wantCode  string
		wantCalls int
	}{
		{"preview", "", true, 404, []Release{preview}, "", 2},
		{"explicit-latest", "", false, 404, nil, "not-found", 1},
		{"tag", "v1", true, 404, nil, "not-found", 1},
		{"rate-limit", "", true, 429, nil, "rate", 1},
		{"empty", "", true, 404, []Release{}, "not-found", 2},
		{"draft", "", true, 404, []Release{{Draft: true, Prerelease: true}}, "not-found", 2},
		{"not-preview", "", true, 404, []Release{{Tag: "v1", Assets: []Asset{}}}, "not-found", 2},
		{"malformed", "", true, 404, []Release{{Tag: "..", Prerelease: true}}, "metadata", 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			c := &connection{transport: rtFunc(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.URL.Host != "api.github.com" || req.Header.Get("Authorization") != "" {
					t.Fatal("expected anonymous GitHub request")
				}
				if calls == 1 {
					return response(tc.status, nil), nil
				}
				if req.URL.RequestURI() != "/repos/team/app/releases?per_page=1" {
					t.Fatal(req.URL)
				}
				data, _ := json.Marshal(tc.list)
				return response(200, data), nil
			})}
			r, err := c.release(t.Context(), "team/app", tc.tag, tc.allow)
			if calls != tc.wantCalls || (tc.wantCode == "" && err != nil) || (tc.wantCode != "" && (err == nil || Code(err) != tc.wantCode)) {
				t.Fatalf("calls=%d error=%v", calls, err)
			}
			if err == nil && (!r.Prerelease || r.Tag != preview.Tag || len(r.Assets) != 1 || r.Assets[0].Name != "app.exe") {
				t.Fatal(r)
			}
		})
	}
}
