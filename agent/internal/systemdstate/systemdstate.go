package systemdstate

import (
	"context"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// State captures the runtime status and restart count of a systemd service unit.
type State struct {
	Active   string
	Restarts int
	// Job is true for units that are not always running: one-shot units, units started by a timer,
	// and units that only a socket or path starts (not enabled at boot themselves).
	Job bool
}

// Parse parses blank-line-separated blocks produced by systemctl show.
func Parse(out string) map[string]State {
	result := make(map[string]State)
	blocks := strings.Split(strings.TrimSpace(out), "\n\n")
	for _, block := range blocks {
		block = strings.TrimSpace(block)
		if block == "" {
			continue
		}
		var id, loadState, activeState, unitType, triggeredBy, unitFileState string
		var restarts int
		for _, line := range strings.Split(block, "\n") {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			switch k {
			case "Id":
				id = v
			case "LoadState":
				loadState = v
			case "ActiveState":
				activeState = v
			case "Type":
				unitType = v
			case "TriggeredBy":
				triggeredBy = v
			case "UnitFileState":
				unitFileState = v
			case "NRestarts":
				n, err := strconv.Atoi(v)
				if err == nil && n >= 0 {
					restarts = n
				}
			}
		}
		if id == "" || loadState == "not-found" {
			continue
		}
		result[id] = State{
			Active:   mapActiveState(activeState),
			Restarts: restarts,
			Job:      unitType == "oneshot" || strings.Contains(triggeredBy, ".timer") || (triggeredBy != "" && unitFileState != "enabled"),
		}
	}
	return result
}

func mapActiveState(s string) string {
	switch s {
	case "active", "reloading", "activating":
		return "running"
	case "failed":
		return "failed"
	default:
		return "stopped"
	}
}

// Read asks systemd about the named services and about every failed one, with a 5-second timeout.
// Asking about all units would take seconds at the agent's CPU limit, and leaves finished jobs out unless told not to.
func Read(ctx context.Context, names []string) (map[string]State, error) {
	runCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	out, err := show(runCtx, "--type=service", "--state=failed")
	if err != nil {
		return nil, err
	}
	if len(names) > 0 {
		named, err := show(runCtx, append([]string{"--"}, names...)...)
		if err != nil {
			return nil, err
		}
		out += "\n\n" + named
	}
	return Parse(out), nil
}

func show(ctx context.Context, args ...string) (string, error) {
	base := []string{
		"show",
		"--property=Id,LoadState,ActiveState,NRestarts,Type,TriggeredBy,UnitFileState",
		"--no-pager",
	}
	out, err := exec.CommandContext(ctx, "systemctl", append(base, args...)...).Output()
	return string(out), err
}
