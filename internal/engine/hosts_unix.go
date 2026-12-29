//go:build !windows

package engine

func windowsHosts() string                    { return "" }
func elevate(q HostsRequest) (Preview, error) { return Preview{}, fault("hosts-permission") }
